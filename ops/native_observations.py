"""Offline projection of the fixed, reviewed observation CSV contract."""
import csv
import gzip
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

import polars as pl

import regional_commons as commons

HERE = Path(__file__).resolve().parents[1] / "scripts/regional-data/tables/native"
KEY = ["measure", "geo_type", "geo_code", "period", "sex", "race", "age", "other"]
GEO = ["geo_type", "geo_code", "geo_name", "county_fips"]
DIMENSIONS = ["period", "sex", "race", "age", "other"]


def read_table(raw):
    # Never infer identifiers or parse the projected file as a different CSV
    # dialect. The producer writes LF, UTF-8 and unquoted empty cells.
    frame = pl.read_csv(raw, infer_schema=False, empty_string_is_null=True)
    if tuple(frame.columns) != commons.TABLE_VALUES or frame.write_csv().encode() != raw:
        raise ValueError("expected a canonical, lossless reviewed observation table")
    if not 0 < frame.height <= commons.MAX_ROWS:
        raise ValueError("reviewed table is empty or exceeds the row limit")
    if frame.n_unique(subset=KEY) != frame.height:
        raise ValueError("repeated source key in reviewed table")
    if any(frame[col].null_count() for col in ("measure", "measure_label", "unit")):
        raise ValueError("a measure needs a key, label and unit")
    if frame.n_unique(subset=["measure", "measure_label", "unit"]) != frame["measure"].n_unique():
        raise ValueError("a measure has more than one label or unit")
    return frame.fill_null("")


def cells(frame, large):
    # Cast only the three numeric columns in the Rust engine. Identifiers,
    # including county and tract codes with leading zeros, stay strings.
    columns = ["value", "low", "high"]
    data = frame.select(pl.col(*columns).replace("", None).cast(pl.Float64), "status")
    status = pl.col("status")
    number = pl.col("value").is_not_null() | pl.col("low").is_not_null()
    valid = ((status == "reported") & number) | (
        status.is_in(["suppressed", "missing"]) & ~number & pl.col("high").is_null())
    invalid = [~pl.col(c).is_finite() for c in columns]
    if not large:
        invalid.extend(pl.col(c) <= -100_000_000 for c in columns)
    if data.select((~valid.fill_null(False) | pl.any_horizontal(invalid).fill_null(False)).any()).item():
        raise ValueError("invalid reviewed value, large negative sentinel or inconsistent status")
    return data.select(*columns, (status == "suppressed").cast(pl.UInt8)).iter_rows()


def indexed(frame, columns, name):
    # Normalize each distinct combination once using the ordinary loader rules.
    index = frame.select(columns).unique(maintain_order=True).with_row_index(name)
    linked = frame.select(columns).join(index, on=columns, how="left", validate="m:1", maintain_order="left")
    return index, linked[name]


def statistic_count(name, rows, measures):
    # Bind the R response to the actual release, including checks for
    # withheld percentages and uncomputable margins.
    if name.startswith("acs-"):
        intervals = sum(r["low"] is not None for r in rows)
        identities = {"acs-2024-health-insurance.csv.gz": 13, "acs-2024-poverty.csv.gz": 7}.get(name)
        if identities:
            intervals += identities * len({(r["geo"][0], r["period"]) for r in rows})
        return intervals
    if name == "cms-hospital-cost-report-history.csv.gz":
        return 2 * sum(measures[r["measure_id"]]["source_field"] == "days-covered" for r in rows)
    if name == "pa-vitals-births-deaths.csv.gz":
        numerators = {"births-low-weight", "births-prenatal-first-trimester"}
        return sum(measures[r["measure_id"]]["source_field"] in numerators
                   and (r["sex"], r["race"], r["age"]) == ("", "", "") for r in rows)
    return 0


def audit(path, compressed, rows, measures):
    with TemporaryDirectory(prefix="reviewed-observations-") as tmp:
        # R must see exactly the snapshot used by Polars even if another build
        # replaces the on-disk table during projection.
        snapshot = Path(tmp) / path.name
        snapshot.write_bytes(compressed)
        expected = Path(tmp) / "projected.csv"
        with expected.open("w", newline="", encoding="utf-8") as output:
            writer = csv.writer(output, lineterminator="\n")
            writer.writerow(["measure", "geo_type", "geo_code", "period", "value", "low", "high", "suppressed"])
            for row in rows:
                writer.writerow([measures[row["measure_id"]]["source_field"], row["geo"][1], row["geo"][2],
                                 row["period"], row["value"], row["low"], row["high"], row["suppressed"]])
        result = subprocess.run([os.environ.get("RSCRIPT", "Rscript"), "--vanilla", str(HERE / "check.R"),
                                 str(snapshot), str(expected)], text=True, stdout=subprocess.PIPE, check=True)
    proof = result.stdout.split()
    counts = [len(rows), sum(r["suppressed"] for r in rows), sum(r["value"] is not None for r in rows),
              statistic_count(path.name, rows, measures)]
    if proof != ["verified", *map(str, counts)]:
        raise ValueError("R did not confirm the observations, suppression, points and statistical checks")


def project(path, mapping, dataset_id, *, check_r):
    compressed = path.read_bytes()
    frame = read_table(gzip.decompress(compressed))
    geo_index, geo_ids = indexed(frame, GEO, "_geo")
    geos = [commons.geography(mapping["geography"], r) for r in geo_index.iter_rows(named=True)]
    if None in geos:
        raise ValueError("reviewed table has a geography outside the approved mapping")
    dimensions, dim_ids = indexed(frame, DIMENSIONS, "_dimensions")
    strata = []
    for row in dimensions.iter_rows(named=True):
        row = commons.split_marks(mapping, row)
        strata.append((commons.period(mapping["period"], row), *commons.strata(mapping["strata"], row),
                       commons.value_marks(mapping, row)))

    # Use the same metadata and provenance as the general long-form loader.
    # The first row supplies a measure's topic, and order is part of the digest.
    measures, keys = {}, {}
    for row in frame.unique(subset="measure", maintain_order=True).iter_rows(named=True):
        metadata, _ = commons.observations(mapping, [commons.split_marks(mapping, row)], dataset_id)
        if len(metadata) != 1 or metadata[0]["id"] in measures:
            raise ValueError("invalid or ambiguous reviewed measure")
        measure = metadata[0]
        measure["n"] = 0
        measures[measure["id"]] = keys[row["measure"]] = measure

    records, seen = [], set()
    values = cells(frame, mapping.get("allow_large_negative_values", False))
    for source, g, d, (point, low, high, suppressed) in zip(frame["measure"], geo_ids, dim_ids, values, strict=True):
        measure, geo = keys[source], geos[g]
        period, sex, race, age, other, marks = strata[d]
        key = (measure["id"], geo[0], period, sex, race, age, other)
        if key in seen:
            raise ValueError("repeated observation key after normalizing dimensions")
        seen.add(key)
        measure["geo_types"].add(geo[1])
        if period:
            measure["periods"].add(period)
        measure["n"] += 1
        record = {"measure_id": measure["id"], "geo": geo, "period": period, "sex": sex, "race": race,
                  "age": age, "other": other, "value": point, "low": low, "high": high, "suppressed": suppressed}
        if marks:
            record["marks"] = marks
        records.append(record)
    if check_r:
        audit(path, compressed, records, measures)
    return list(measures.values()), records
