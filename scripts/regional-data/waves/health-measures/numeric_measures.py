"""Map the pinned CMS HAI groups to ordinary Commons observations."""
import argparse
import json
import sqlite3
import sys
from collections import Counter
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent

IDENTIFIER = "regional:cms-hospital-hai-2026-11"


def check(conn):
    rows = conn.execute(
        "SELECT m.source_field,o.value,o.low,o.high,o.suppressed,o.county_fips,o.geo_id,o.period"
        " FROM observations o JOIN measures m ON m.id=o.measure_id ORDER BY m.source_field"
    ).fetchall()
    measures = {row[0] for row in rows}
    facilities = {row[6] for row in rows}
    counties = {row[5] for row in rows}
    sir = [row for row in rows if row[0].endswith("_SIR")]
    predicted = [row for row in rows if row[0].endswith("_ELIGCASES")]
    counts = Counter("unavailable" if row[1] is None else "reported" for row in rows)
    assert len(rows) == 1248 and len(measures) == 24 and len(facilities) == 52 and len(counties) == 8
    assert counts == {"reported": 893, "unavailable": 355}
    assert sum(row[1] is None for row in sir) == 127
    assert sum(row[1] is None for row in predicted) == 76
    assert sum(row[1] is not None and row[1] < 1 for row in predicted) == 51
    assert sum(row[1] == 0 and row[2] is None and row[3] is not None for row in sir) == 30
    assert all(not row[4] and row[7] == "2025-01-01/2025-12-31" for row in rows)
    assert all(row[2:4] == (None, None) for row in rows if not row[0].endswith("_SIR"))
    return {"observations": len(rows), "measures": len(measures), "facilities": len(facilities), "county_count": len(counties), **counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sql", action="store_true", help="Write validated local staging SQL to stdout")
    args = parser.parse_args()

    repo = HERE.parents[3]
    sys.path.insert(0, str(repo / "ops"))
    import regional_commons as commons

    seed = json.loads((repo / "scripts/regional-data/seed.json").read_text())
    record = next(row for row in seed if row["id"] == IDENTIFIER)
    configs = json.loads((repo / "scripts/regional-data/profiles.json").read_text())
    mapping = commons.mappings()[IDENTIFIER]
    today = date.today().isoformat()
    dataset, measures, observations, sites = commons.build(IDENTIFIER, mapping, configs[IDENTIFIER],
        record, None, None, today)
    sql = commons.dataset_sql(dataset, measures, observations, sites, today, preserve_geography_names=True)
    with sqlite3.connect(":memory:") as conn:
        conn.executescript((repo / "migrations-data/0001_valley_data_commons.sql").read_text())
        conn.executescript(sql)
        summary = check(conn)
    print(sql if args.sql else json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
