#!/usr/bin/env python3
"""Build economy-trends.csv.gz: county, state and nation jobs, pay, output, income and business applications, 2015-2025.

usage: economy-trends.py RAW_FOLDER [OUT_FILE]
RAW_FOLDER is laid out as described in waves/business-economy/trends_source.py. Standard library only; same bytes every run.
"""
import csv
import gzip
import io
import sys
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "waves" / "business-economy"))
import trends_source as t  # noqa: E402

COLUMNS = ["geo_type", "geo_code", "geo_name", "county_fips", "measure", "measure_label", "unit", "topic", "period",
           "sex", "race", "age", "other", "value", "low", "high", "status"]
COUNTY_NAMES = {"42017": "Bucks County, PA", "42029": "Chester County, PA", "42045": "Delaware County, PA",
                "42091": "Montgomery County, PA", "42101": "Philadelphia County, PA", "34005": "Burlington County, NJ",
                "34007": "Camden County, NJ", "34015": "Gloucester County, NJ", "34021": "Mercer County, NJ"}
# (QCEW area code, geo_type, geo_code, geo_name, county_fips)
AREAS = [(c, "county", c, n, c) for c, n in COUNTY_NAMES.items()] + [
    ("42000", "state", "42", "Pennsylvania", ""), ("34000", "state", "34", "New Jersey", ""),
    ("US000", "nation", "US", "United States", "")]
BEA_AREA = {"42000": "42000", "34000": "34000", "US000": "00000"}
INDUSTRY = {"10": "all industries", "62": "health care and social assistance together", "621": "ambulatory health care (clinics, offices)",
            "622": "hospital", "623": "nursing and residential care", "624": "social assistance (such as child day care)"}
OWNER = {"0": "all employers", "5": "private employers"}
SCOPES = {("0", "10")} | {("5", i) for i in INDUSTRY}
METRICS = [("establishments", "annual_avg_estabs", "workplaces", "workplaces (annual average)"),
           ("jobs", "annual_avg_emplvl", "jobs", "jobs (annual average, counted where the work is)"),
           ("wages", "total_annual_wages", "current dollars", "total wages paid (current dollars)"),
           ("pay", "avg_annual_pay", "current dollars per job", "average annual pay per job (current dollars)")]


def number(value):
    d = Decimal(value)
    return format(d.normalize(), "f") if d != d.to_integral() else str(int(d))


def row(area, measure, label, unit, period, other, value, status):
    geo = area[1:]
    return dict(zip(COLUMNS, [geo[0], geo[1], geo[2], geo[3], measure, label, unit, "Economy", period, "", "", "",
                              other, value if status == "reported" else "", "", "", status]))


def build(raw):
    rows = []
    qcew = t.read_qcew(raw, [a[0] for a in AREAS], SCOPES)
    for area in AREAS:
        for year in t.YEARS:
            for owner, industry in sorted(SCOPES):
                src = qcew.get((area[0], year, owner, industry))
                if src is None:
                    continue
                for slug, column, unit, label in METRICS:
                    flag = src["disclosure_code"].strip()
                    suppressed = flag == "N" and column != "annual_avg_estabs"
                    rows.append(row(area, f"qcew-{slug}-{industry}-{'private' if owner == '5' else 'all'}",
                                    f"{OWNER[owner].capitalize()}: {INDUSTRY[industry]}, {label}", unit, str(year),
                                    "withheld by the publisher" if suppressed else "",
                                    number(src[column]) if not suppressed else "", "suppressed" if suppressed else "reported"))
    for table, lines in (("CAGDP1", (("1", "gdp-real", "County output (real GDP, chained 2017 dollars)", "thousands of chained 2017 dollars"),
                                     ("2", "gdp-quantity-index", "County output, chain-type quantity index (2017 = 100)", "index, 2017 = 100"),
                                     ("3", "gdp-current", "County output (GDP, current dollars)", "thousands of current dollars"))),
                         ("CAINC1", (("1", "personal-income", "Personal income (current dollars)", "thousands of current dollars"),
                                     ("2", "population", "Population used by BEA (midyear estimate)", "people"),
                                     ("3", "per-capita-income", "Per capita personal income (current dollars)", "current dollars per person")))):
        data, _ = t.read_bea(raw, table)
        for area in AREAS:
            fips = BEA_AREA.get(area[0], area[0])
            for line, measure, label, unit in lines:
                for year in t.YEARS:
                    text = data[(fips, line)][year]
                    status = "reported" if text.replace(".", "", 1).isdigit() else "suppressed" if text == "(D)" else "missing"
                    other = "" if status == "reported" else f"publisher shows {text}"
                    rows.append(row(area, measure, label, unit, str(year), other, number(text) if status == "reported" else "", status))
    weeks = t.bfs_weeks(raw)
    county = t.read_bfs_county(raw)
    states, nation = t.read_bfs_weekly(raw)
    for area in AREAS:
        for year in t.YEARS:
            start, end, count = weeks[year]
            period, conflict = f"{start}/{end}", t.week_conflict(start, end, count)
            noted = lambda text: " · ".join(filter(None, (text, conflict)))
            if area[1] == "county":
                text = county[area[0]][year][0]
                value, other = (int(float(text)) if text else None), "annual count with added statistical noise"
            else:
                total, counted = (states[{"42000": "PA", "34000": "NJ"}[area[0]]] if area[1] == "state" else nation)[year]
                if counted != count:
                    raise ValueError(f"weekly counts for {area[0]} {year}: {counted} of {count}")
                value, other = total, "calculated · sum of weekly counts, each published rounded to the nearest 10"
            status = "reported" if value is not None else "missing"
            rows.append(row(area, "bfs-applications", "New business applications in the BFS year (52 or 53 weeks)", "applications", period, noted(other), str(value) if value is not None else "", status))
            rows.append(row(area, "bfs-weeks", "Weeks in the BFS year", "weeks", period, conflict, str(count), "reported"))
            if value is not None:
                per_week = (Decimal(value) / count).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
                rows.append(row(area, "bfs-applications-per-week", "New business applications per week", "applications per week", period, noted("calculated"), number(per_week), "reported"))
    key = lambda r: tuple(r[c] for c in COLUMNS[:5] + COLUMNS[8:13])
    rows.sort(key=key)
    if len({key(r) for r in rows}) != len(rows):
        raise ValueError("duplicate key")
    buf = io.StringIO(newline="")
    w = csv.DictWriter(buf, COLUMNS, lineterminator="\n")
    w.writeheader(); w.writerows(rows)
    return buf.getvalue().encode("utf-8"), len(rows)


def main():
    raw = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).with_name("economy-trends.csv.gz")
    body, n = build(raw)
    with open(out, "wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0, compresslevel=9) as z:
        z.write(body)
    print(n, "rows", out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
