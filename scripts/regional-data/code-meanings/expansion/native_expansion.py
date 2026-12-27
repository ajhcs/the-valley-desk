"""Regional price summaries for the reviewed expansion. Ratios have four decimal places."""
import os
import re
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import orjson
import polars as pl

from drug_prices import OUTSIDE_REGION, PLAN_GROUPS

CHECK = Path(__file__).with_name("check-regional.R")
decode = orjson.loads
ID = re.compile(r"[^\s\x00]+")


def ratio_line(row):
    return orjson.dumps(row, option=orjson.OPT_SORT_KEYS | orjson.OPT_APPEND_NEWLINE)


def decimal(ticks):
    return f"{ticks // 10000}.{ticks % 10000:04d}"


def verify(lines, files, summary):
    with TemporaryDirectory(prefix="regional-prices-") as folder:
        lines.write_csv(Path(folder) / "lines.csv")
        files.write_csv(Path(folder) / "files.csv")
        summary.write_csv(Path(folder) / "summary.csv")
        result = subprocess.run([os.environ.get("RSCRIPT", "Rscript"), "--vanilla", str(CHECK), folder],
                                text=True, check=True, stdout=subprocess.PIPE)
    counts = [lines.height, summary.height, summary["publishers"].sum()]
    if result.stdout.split() != ["verified", *map(str, counts)]:
        raise ValueError("R did not confirm the price lines, regional summaries and publisher counts")


def identifier(value):
    return isinstance(value, str) and ID.fullmatch(value)


def summarize(rows, files, *, check_r):
    # Check IDs before Polars can coerce an integer key to a string and
    # silently match it to a different filing. R sees the projected strings.
    for key, info in files.items():
        publisher = info.get("publisher")
        if (not identifier(key) or not isinstance(publisher, str) or not publisher
                or publisher != publisher.strip() or "\x00" in publisher):
            raise ValueError("invalid filing ID or publisher")
    for row in rows:
        if (not identifier(row.get("file")) or not identifier(row.get("drug"))
                or not isinstance(row.get("kind"), str) or not isinstance(row.get("median_ratio"), str)
                or (row.get("plan_type") is not None and not isinstance(row["plan_type"], str))):
            raise ValueError("invalid price line identifier or type")
    # Retain the input lines for the independent R check, including filings
    # excluded from the regional comparison. Do not export payer or plan names.
    lines = pl.from_dicts(rows, schema={c: pl.String for c in ("drug", "file", "kind", "plan_type", "median_ratio")})
    membership = pl.DataFrame([(k, v["publisher"], int(k not in OUTSIDE_REGION)) for k, v in files.items()],
                              orient="row", schema={"file": pl.String, "publisher": pl.String, "in_region": pl.UInt8})
    data = lines.join(membership, on="file", how="left", validate="m:1")
    plan, kind = pl.col("plan_type"), pl.col("kind")
    valid = (
        pl.col("publisher").is_not_null()
        & pl.col("median_ratio").str.contains(r"^(0|[1-9][0-9]*)\.[0-9]{4}$")
        & (((kind == "negotiated") & plan.is_in(list(PLAN_GROUPS)))
           | (kind.is_in(["cash", "gross"]) & plan.is_null()))
    )
    if data.is_empty() or not data.select(valid.fill_null(False).all()).item():
        raise ValueError("invalid filing, drug, plan or four-place ratio")
    # Enforce the same per-unit bands on every input, even excluded filings.
    data = data.with_columns(pl.col("median_ratio").str.replace(".", "", literal=True)
                             .cast(pl.Int32, strict=False).alias("ticks"))
    floor = pl.when(kind == "gross").then(8_000).otherwise(2_500)
    if not data.select(pl.col("ticks").is_between(floor, 400_000).fill_null(False).all()).item():
        raise ValueError("ratio outside the approved price band")
    region = data.filter(pl.col("in_region") == 1)
    by_plan = region.filter(kind == "negotiated").with_columns((pl.lit("negotiated_") + plan).alias("kind"))
    excluded = [key for key, group in PLAN_GROUPS.items() if group == "self_pay_supplemental"]
    pooled = region.filter(plan.is_null() | ~plan.is_in(excluded))
    # No rounding between the two medians in this regional statistic. Int32
    # ticks and the resulting half and quarter ticks are exact in Float64.
    publishers = pl.concat([by_plan, pooled]).group_by("drug", "kind", "publisher").agg(pl.col("ticks").median())
    ticks = pl.col("ticks")
    summary = publishers.group_by("drug", "kind").agg(
        pl.len().alias("publishers"), ticks.min().alias("min_ratio"),
        ticks.median().alias("median_ratio"), ticks.max().alias("max_ratio"))
    ratios = ("min_ratio", "median_ratio", "max_ratio")
    summary = summary.with_columns(pl.col(*ratios).round(0, mode="half_to_even").cast(pl.Int32))
    for col in ratios:
        summary = summary.with_columns(pl.Series(col, [decimal(v) for v in summary[col]]))
    if check_r:
        verify(lines, membership, summary)
    return {(drug, label): {"publishers": n, "min_ratio": lo, "median_ratio": mid, "max_ratio": hi}
            for drug, label, n, lo, mid, hi in summary.iter_rows()}
