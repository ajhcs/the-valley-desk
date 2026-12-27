"""Offline common-service prefilter and independent checks of grouped dollar amounts."""

from collections import Counter
import csv
from decimal import Decimal
import gzip
from itertools import batched
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from archive import ROWS_PER_SHARD

HERE = Path(__file__).resolve().parent


def build_filter():
    built = subprocess.run(["cargo", "build", "--quiet", "--offline", "--locked", "--release",
                            "--manifest-path", str(HERE / "Cargo.toml"), "--message-format=json"],
                           stdout=subprocess.PIPE, check=True, text=True)
    artifacts = [json.loads(line) for line in built.stdout.splitlines()]
    binaries = [Path(a["executable"]) for a in artifacts if a["reason"] == "compiler-artifact"
                and a["target"]["name"] == "common-filter" and a.get("executable")]
    if len(binaries) != 1 or not binaries[0].is_file():
        raise ValueError("Cargo did not identify the common-service filter")
    return binaries[0]


def candidate_rows(executable, paths, codes, expected):
    """Read a few bounded archive shards at a time. Count every indexed code once per source row."""
    matched = Counter()
    for batch in batched(paths, 4):
        raw = [gzip.decompress(p.read_bytes()).strip() for p in batch]
        result = subprocess.run([executable, *sorted(codes)], input=b"".join(raw), check=True,
                                stdout=subprocess.PIPE, timeout=60)
        receipts = json.loads(result.stdout)
        if not isinstance(receipts, list) or len(receipts) != len(raw):
            raise ValueError("missing common-service shard receipt")
        offset = 0
        for data, (end, count, kept, rows) in zip(raw, receipts, strict=True):
            offset += len(data)
            if (any(type(x) is not int for x in (end, count, kept)) or end != offset
                    or not 1 <= count <= ROWS_PER_SHARD or not isinstance(rows, list)
                    or kept != len(rows) or not 0 <= kept <= count):
                raise ValueError("invalid common-service shard receipt")
            for row in rows:
                found = {str(c if isinstance(c, str) else c[0]).strip() for c in row["c"] or ()}
                matched.update(found & expected.keys())
                yield row
    if matched != expected:
        raise ValueError("filtered common-service rows disagree with the archive code counts")


def table_cells(file):
    """Read the completed table back in filing, service, setting, amount kind and plan-group order."""
    for service in file["codes"]:
        for setting, rates in service["settings"].items():
            for kind, value in rates.items():
                for group, summary in (value.items() if kind == "negotiated" else [(None, value)]):
                    yield (service["code"], service["code_system"], setting, kind, group), summary


def verify_polars(path, summaries):
    import polars as pl
    if not summaries:
        if path.stat().st_size:
            raise ValueError("unexpected amounts for an empty common-service table")
        return
    amounts = pl.read_csv(path, separator="\t", has_header=False, schema={"cell": pl.UInt32, "amount": pl.String})
    # Select both middle observations before rounding. A floating-point median could change half-cent ties.
    amounts = amounts.with_columns(pl.col("amount").cast(pl.Decimal(precision=30, scale=9)))
    groups = amounts.group_by("cell").agg(pl.col("amount").sort(), pl.len().alias("n")).sort("cell")
    values = pl.col("amount").list
    stats = groups.select("cell", "n", values.first().alias("lo"), values.last().alias("hi"),
                          values.get((pl.col("n") - 1) // 2).alias("a"), values.get(pl.col("n") // 2).alias("b"))
    for i, (fields, expected) in enumerate(zip(stats.iter_rows(), summaries, strict=True)):
        cell, n, lo, hi, a, b = fields
        cents = [str(x.quantize(Decimal("0.01"))) for x in (lo, (a + b) / 2, hi)]
        if cell != i or (n, *cents) != expected:
            raise ValueError("Polars found a common-service price discrepancy")


def audited_files(scans):
    """Compare all cells against their original unrounded amounts without writing payer names."""
    files, summaries = [], []
    with TemporaryDirectory(prefix="common-services-") as tmp:
        amounts = Path(tmp) / "money.tsv"
        with amounts.open("w") as stream, (Path(tmp) / "cells.tsv").open("w", newline="") as targets:
            writer = csv.writer(targets, delimiter="\t", lineterminator="\n")
            for file, cells in scans:
                files.append(file)
                for key, summary in table_cells(file):
                    i = len(summaries)
                    values = cells.pop(key)
                    if summary["n"] != len(values) or not values:
                        raise ValueError("incorrect common-service amount count")
                    for value in values:
                        if value.as_tuple().exponent < -9 or value.adjusted() > 13:
                            raise ValueError("amount outside the exact common-service audit range")
                        stream.write(f"{i}\t{value:f}\n")
                    row = (summary["n"], summary["min"], summary["median"], summary["max"])
                    summaries.append(row)
                    writer.writerow([i, *row])
                if cells:
                    raise ValueError("unreported common-service cells")
        verify_polars(amounts, summaries)
        result = subprocess.run([os.environ.get("RSCRIPT", "Rscript"), "--vanilla", str(HERE / "check.R"), tmp],
                                check=True, stdout=subprocess.PIPE, text=True, timeout=300)
        if result.stdout.split() != ["verified", str(len(summaries)), str(sum(r[0] for r in summaries))]:
            raise ValueError("R did not confirm the common-service cells and amount counts")
    return sorted(files, key=lambda f: f["file"])
