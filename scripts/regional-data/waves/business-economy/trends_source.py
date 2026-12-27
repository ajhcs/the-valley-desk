#!/usr/bin/env python3
"""Read the raw QCEW, BEA and Census BFS downloads of the 2015-2025 trend build (standard library only).

Shared by build_trends.py (county wave records) and tables/economy-trends.py (county, state and nation table).
The raw folder holds: qcew/<year>_<area>.csv, bea/CAGDP1.zip, bea/CAINC1.zip, bfs/bfs_county_apps_annual.xlsx,
bfs/date_table.csv, bfs/bfs_state_apps_weekly_nsa.csv, bfs/bfs_us_apps_weekly_nsa.csv, manifest.jsonl.
"""
import csv
import io
import json
import re
import zipfile
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import NamedTuple
from xml.etree import ElementTree as ET

COUNTIES = ("42017", "42029", "42045", "42091", "42101", "34005", "34007", "34015", "34021")
STATES = {"42000": "Pennsylvania", "34000": "New Jersey"}
QCEW_NATION = "US000"
YEARS = tuple(range(2015, 2026))
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def manifest(raw):
    entries = {}
    for line in (Path(raw) / "manifest.jsonl").read_text().splitlines():
        item = json.loads(line)
        entries[item["file"]] = item
    return entries


def read_qcew(raw, areas, scopes, years=YEARS):
    """{(area, year, own, industry): row} for the requested scopes from the area slices."""
    out = {}
    for year in years:
        for area in areas:
            data = (Path(raw) / "qcew" / f"{year}_{area}.csv").read_text(encoding="utf-8-sig")
            for row in csv.DictReader(io.StringIO(data)):
                if row["size_code"] != "0" or (row["own_code"], row["industry_code"]) not in scopes:
                    continue
                if row["qtr"] != "A" or row["year"] != str(year) or row["area_fips"] != area:
                    raise ValueError(f"Unexpected QCEW row in {year}_{area}")
                key = area, year, row["own_code"], row["industry_code"]
                if key in out:
                    raise ValueError(f"Duplicate QCEW series {key}")
                out[key] = row
    return out


def read_bea(raw, table):
    """{(geofips, linecode): {year: raw text}} with descriptions and units from the all-areas file."""
    z = zipfile.ZipFile(Path(raw) / "bea" / f"{table}.zip")
    name = next(n for n in z.namelist() if "__ALL_AREAS_" in n)
    rows = list(csv.reader(io.TextIOWrapper(z.open(name), encoding="latin-1")))
    header = next(i for i, r in enumerate(rows) if r and r[0] == "GeoFIPS")
    columns = rows[header]
    out, meta = {}, {}
    for r in rows[header + 1:]:
        if len(r) < len(columns) or not r[0].strip():
            continue
        fips = r[0].strip().strip('"').strip()
        out[(fips, r[4].strip())] = {int(c): r[i].strip() for i, c in enumerate(columns) if c.isdigit() for i in [columns.index(c)]}
        meta[r[4].strip()] = (r[6].strip(), r[7].strip())
    return out, meta


def read_xlsx(path):
    z = zipfile.ZipFile(path)
    strings = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            strings.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
    sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    for row in sheet.find("m:sheetData", NS).findall("m:row", NS):
        cells = {}
        for c in row.findall("m:c", NS):
            col = re.match(r"[A-Z]+", c.get("r")).group()
            v = c.find("m:v", NS)
            inline = c.find("m:is", NS)
            if inline is not None:
                value = "".join(t.text or "" for t in inline.iter("{%s}t" % NS["m"]))
            elif v is None:
                value = None
            elif c.get("t") == "s":
                value = strings[int(v.text)]
            else:
                value = v.text
            cells[col] = value
        yield int(row.get("r")), cells


def read_bfs_county(raw):
    """({county: {year: (text, cell)}}, header years). Cells are kept as published text."""
    header, out = None, {}
    for number, cells in read_xlsx(Path(raw) / "bfs" / "bfs_county_apps_annual.xlsx"):
        if cells.get("A") == "State" and cells.get("C") == "County Code":
            header = {col: int(v[2:]) for col, v in cells.items() if v and v.startswith("BA")}
            continue
        if header is None or not cells.get("C"):
            continue
        code = cells["C"].strip()
        if code in COUNTIES:
            out[code] = {year: (cells.get(col), f"{col}{number}") for col, year in header.items()}
    return out


class BfsYear(NamedTuple):
    start: str
    end: str
    weeks: int
    reports: int

    @property
    def note(self):
        return ("Census combined weeks 52 and 53 in the final 2020 report. The weekly average uses all 53 weeks."
                if self.reports != self.weeks else "")


# Year Calendar Date Guide, p. 2 of the June 2026 Census county data dictionary.
BFS_CALENDAR = json.loads(Path(__file__).with_name("bfs-calendar.json").read_text(encoding="utf-8"))


def bfs_weeks(raw):
    """Verify the reporting intervals against the county calendar before using either series."""
    rows = {year: {} for year in YEARS}
    with (Path(raw) / "bfs" / "date_table.csv").open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            year, week = int(row["Year"]), int(row["Week"])
            if year not in rows:
                continue
            if week in rows[year]:
                raise ValueError(f"Duplicate BFS calendar row {year}/{week}")
            rows[year][week] = tuple(datetime.strptime(row[k], "%m/%d/%Y").date() for k in ("Start date", "End date"))
    calendar = {}
    for year, reports in rows.items():
        window = BFS_CALENDAR[str(year)]
        start = date.fromisoformat(window["start"])
        stop = date.fromisoformat(window["end"]) + timedelta(days=1)
        cursor = start
        for number, week in enumerate(sorted(reports), 1):
            # Census's December 2020 notice combines the final two weeks under label 52.
            days = 14 if (year, week) == (2020, 52) else 7
            expected = cursor, cursor + timedelta(days=days - 1)
            if week != number or reports[week] != expected:
                raise ValueError(f"Unexpected BFS calendar interval {year}/{week}")
            cursor += timedelta(days=days)
        if cursor != stop:
            raise ValueError(f"Incomplete or excess BFS calendar coverage for {year}")
        calendar[year] = BfsYear(window["start"], window["end"], (stop - start).days // 7, len(reports))
    return calendar


def read_bfs_weekly(raw, calendar):
    """Sum the published observations once each, including a combined observation only once."""
    totals = {key: {year: {} for year in YEARS} for key in ("PA", "NJ", "US")}
    for level in ("state", "us"):
        path = Path(raw) / "bfs" / f"bfs_{level}_apps_weekly_nsa.csv"
        with path.open(encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                area = row["State"] if level == "state" else "US"
                year = int(row["Year"])
                if year not in calendar or (level == "state" and area not in ("PA", "NJ")):
                    continue
                week = int(row["Week"])
                series = totals[area][year]
                if week in series or not re.fullmatch(r"[0-9]+", row["BA_NSA"] or ""):
                    raise ValueError(f"Duplicate or invalid BFS count for {area}/{year}/{week}")
                series[week] = int(row["BA_NSA"])
    result = {}
    for area, years in totals.items():
        result[area] = {}
        for year, series in years.items():
            if set(series) != set(range(1, calendar[year].reports + 1)):
                raise ValueError(f"Unexpected BFS reporting weeks for {area}/{year}")
            result[area][year] = sum(series.values())
    return result
