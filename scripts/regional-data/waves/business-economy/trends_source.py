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
from pathlib import Path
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


def bfs_weeks(raw):
    """{bfs year: (first start 'YYYY-MM-DD', last end, number of weeks)} and {(year, week): year}."""
    from datetime import datetime
    weeks = {}
    for r in csv.DictReader(open(Path(raw) / "bfs" / "date_table.csv", encoding="utf-8-sig")):
        year = int(r["Year"])
        start = datetime.strptime(r["Start date"], "%m/%d/%Y").date().isoformat()
        end = datetime.strptime(r["End date"], "%m/%d/%Y").date().isoformat()
        entry = weeks.setdefault(year, [start, end, 0, 0])
        entry[0] = min(entry[0], start)
        entry[1] = max(entry[1], end)
        entry[2] += 1
        entry[3] = max(entry[3], int(r["Week"]))
    return {y: (v[0], v[1], v[2]) for y, v in weeks.items()}


def week_conflict(start, end, count):
    """What to say when the calendar's dates and its number of weekly counts disagree, as they do for 2020."""
    from datetime import date
    spanned = ((date.fromisoformat(end) - date.fromisoformat(start)).days + 1) / 7
    return "" if spanned == count else f"Census lists {count} weekly counts for dates that span {spanned:g} weeks"


def read_bfs_weekly(raw):
    """Sums of weekly applications by BFS year: ({state abbreviation: {year: (sum, weeks counted)}}, {year: ...} for the nation)."""
    states, nation = {}, {}
    for r in csv.DictReader(open(Path(raw) / "bfs" / "bfs_state_apps_weekly_nsa.csv", encoding="utf-8-sig")):
        if r["State"] in ("PA", "NJ") and r["BA_NSA"] != "":
            slot = states.setdefault(r["State"], {}).setdefault(int(r["Year"]), [0, 0])
            slot[0] += int(r["BA_NSA"]); slot[1] += 1
    for r in csv.DictReader(open(Path(raw) / "bfs" / "bfs_us_apps_weekly_nsa.csv", encoding="utf-8-sig")):
        if r["BA_NSA"] != "":
            slot = nation.setdefault(int(r["Year"]), [0, 0])
            slot[0] += int(r["BA_NSA"]); slot[1] += 1
    return states, nation
