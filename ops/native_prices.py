"""Offline price staging. Membership, filing reviews and release gates stay in code_meanings_d1."""
import csv
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory

import polars as pl

HERE = Path(__file__).resolve().parents[1] / "scripts/regional-data/code-meanings/native"
RATIOS = ("min_ratio", "median_ratio", "max_ratio")
FIELDS = ("drug", "file", "kind", "plan_type", "plan_group", "amounts", *RATIOS)
SCHEMA = {key: pl.Int64 if key == "amounts" else pl.String for key in sorted((*FIELDS, "payer", "plan"))}
FIXED = r"^(0|[1-9][0-9]*)\.[0-9]{4}$"


def decimal(ticks):
    return f"{ticks // 10000}.{ticks % 10000:04d}"


class NativePrices:
    def __init__(self, path, plan_groups, excluded, check_r):
        self.check_r = check_r
        # No unknown field, missing key, lossy coercion or reordered source line
        # may enter the new path. The producer writes canonical sorted JSONL.
        raw = path.read_bytes()
        try:
            source = pl.read_ndjson(raw, schema=SCHEMA)
        except pl.exceptions.PolarsError as error:
            raise ValueError("invalid ratio file") from error
        if source.is_empty() or source.write_ndjson().encode() != raw:
            raise ValueError("expected canonical, lossless drug ratio JSONL")
        self.source = source
        self.lines = source.select(FIELDS)
        negotiated = pl.col("kind") == "negotiated"
        plan = pl.col("plan_type")
        expected = plan.replace_strict(plan_groups, default=None, return_dtype=pl.String)
        valid = (
            pl.col("drug").str.len_bytes().gt(0) & pl.col("file").str.len_bytes().gt(0)
            & pl.col("amounts").is_between(1, 2**31 - 1)
            & pl.col("kind").is_in(["cash", "gross", "negotiated"])
            & pl.when(negotiated).then(expected == pl.col("plan_group"))
              .otherwise(plan.is_null() & pl.col("plan_group").is_null())
            & pl.all_horizontal(pl.col(k).str.contains(FIXED)
                                & pl.col(k).str.replace(".", "", literal=True).cast(pl.Int32, strict=False).is_not_null()
                                for k in RATIOS)
        )
        if not self.lines.select(valid.fill_null(False).all()).item():
            raise ValueError("invalid price line, plan group or four-place ratio")
        # The source uses four places. Int32 ticks and half-tick midpoints are
        # exactly representable in the Float64 median. Check the range on cast.
        data = self.lines.with_columns(pl.col(k).str.replace(".", "", literal=True).cast(pl.Int32) for k in RATIOS)
        if data.filter(~pl.col("median_ratio").is_between(pl.col("min_ratio"), pl.col("max_ratio"))).height:
            raise ValueError("price ratio outside published bounds")
        pooled = data.filter(negotiated & (pl.col("plan_group") != excluded))
        self.eligible = pooled.select("drug", "file", "median_ratio")
        specific = data.with_columns(pl.when(negotiated).then(pl.lit("negotiated_") + plan)
                                     .otherwise(pl.col("kind")).alias("kind"))
        stats = pl.concat([specific, pooled]).group_by("drug", "file", "kind").agg(
            pl.len(), pl.col("amounts").sum(), pl.col("min_ratio").min(),
            pl.col("median_ratio").median().round(0, mode="half_to_even").cast(pl.Int32),
            pl.col("max_ratio").max())
        self.rollups = {}
        for drug, file, kind, n, amounts, low, center, high in stats.iter_rows():
            self.rollups.setdefault((drug, file), {})[kind] = {
                "lines": n, "amounts": amounts, "min_ratio": decimal(low),
                "median_of_line_medians": decimal(center), "max_ratio": decimal(high)}

    def list_rows(self):
        # Keep the existing list identity contract, including the complete
        # payer text. The only excluded key is the source file identifier.
        rows = self.source.drop("file").write_ndjson().removesuffix("\n").split("\n")
        return zip(self.source["file"], rows, strict=True)

    def medians(self, cases, minimum):
        publishers = {}
        rows = [(i, drug, fid, publishers.setdefault(pub, len(publishers)))
                for i, (drug, members) in enumerate(cases) for fid, pub in members.items()]
        groups = pl.DataFrame(rows, orient="row",
                              schema={"id": pl.UInt32, "drug": pl.String, "file": pl.String, "publisher": pl.UInt32})
        # One source line can be eligible in several counties and sensitivity calculations.
        selected = groups.join(self.eligible, on=["drug", "file"], how="left").select("id", "publisher", "median_ratio")
        if selected["median_ratio"].null_count():
            raise ValueError("missing eligible prices for a selected file")
        bounds = {i: (lo, hi) for i, lo, hi in selected.group_by("id").agg(
            pl.col("median_ratio").min().alias("lo"), pl.col("median_ratio").max().alias("hi")).iter_rows()}
        run = subprocess.run(["cargo", "run", "--quiet", "--locked", "--offline", "--release",
                              "--manifest-path", str(HERE / "Cargo.toml"), "--", str(len(cases)), str(minimum)],
                             input=selected.write_csv(include_header=False).encode(), stdout=subprocess.PIPE, check=True)
        values = []
        for line, (_, members) in zip(run.stdout.decode("ascii").splitlines(), cases, strict=True):
            i, count, value = line.split(",")
            n = len(set(members.values()))
            if i != str(len(values)) or count != str(n) or not (re.fullmatch(FIXED, value) if n >= minimum else value == ""):
                raise ValueError("invalid number of publishers, median, or selection order")
            if value:
                lo, hi = bounds[len(values)]
                if not lo <= int(value.replace(".", "")) <= hi:
                    raise ValueError("county median outside the selected line ratios")
            values.append([value or None, n])
        if self.check_r:
            with TemporaryDirectory(prefix="price-check-") as tmp:
                path = Path(tmp)
                self.lines.write_csv(path / "lines.csv")
                groups.write_csv(path / "groups.csv")
                with (path / "medians.csv").open("w", newline="") as f:
                    writer = csv.writer(f)
                    writer.writerow(("id", "publishers", "median"))
                    writer.writerows((i, n, value) for i, (value, n) in enumerate(values))
                checked = subprocess.run([os.environ.get("RSCRIPT", "Rscript"), "--vanilla", str(HERE / "check.R"), tmp],
                                         check=True, text=True, stdout=subprocess.PIPE)
                expected = [len(values), sum(n for _, n in values), sum(n < minimum for _, n in values)]
                if checked.stdout.split() != ["verified", *map(str, expected)]:
                    raise ValueError("R did not confirm the expected selections, publishers and withheld results")
                print(f"R verified {expected[0]} county selections and {expected[1]} publisher medians "
                      f"with {expected[2]} withheld or empty results.", file=sys.stderr)
        return values
