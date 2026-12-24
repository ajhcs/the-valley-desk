#!/usr/bin/env python3
"""Shared code for the three County Health Rankings reviewed tables (standard library only).

RAW_FOLDER layout (as downloaded; see the manifest): chr/analytic_data{2020..2024}.csv, chr/analytic_data2025_v3.csv,
chr/analytic_supplement_20260325.csv, chr/chr_trends_csv_2025.csv.
Inputs kept in the repository beside this file and commons/: county-health-rankings-release-years.json (source years per release,
read from the publisher's national workbooks) and county-health-rankings-measures.json (reviewed measure attributes).
"""
import csv
import gzip
import io
import json
import re
import statistics
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

HERE = Path(__file__).resolve().parent
COMMONS = HERE.parent / "commons"
COLUMNS = ["geo_type", "geo_code", "geo_name", "county_fips", "measure", "measure_label", "unit", "topic", "period", "sex", "race",
           "age", "other", "value", "low", "high", "status"]
REGION = ("42017", "42029", "42045", "42091", "42101", "34005", "34007", "34015", "34021")
AREAS = {"42000": ("state", "42", "Pennsylvania"), "34000": ("state", "34", "New Jersey"), "00000": ("nation", "US", "United States")}
# supplement of 2026-03-25: years of data from the publisher's codebook table (Years of Data column)
SUPPLEMENT_YEARS = {
    "v001": "2021-2023", "v147": "2021-2023", "v127": "2021-2023", "v128": "2020-2023", "v129": "2017-2023", "v036": "2023",
    "v037": "2018-2024", "v144": "2023", "v060": "2023", "v061": "2023", "v011": "2023", "v042": "2023", "v145": "2023",
    "v161": "2019-2023", "v002": "2023", "v183": "2023", "v155": "2023", "v133": "2019 & 2023", "v139": "2023", "v014": "2018-2024",
    "v045": "2023", "v049": "2023", "v134": "2019-2023", "v138": "2021-2023", "v009": "2023", "v070": "2023", "v004": "2022",
    "v062": "2025", "v088": "2023", "v005": "2023", "v050": "2023", "v085": "2023", "v003": "2023", "v122": "2023", "v131": "2025",
    "v154": "2020-2024", "v124": "2024", "v166": "2020-2024", "v181": "2023", "v023": "2024", "v044": "2020-2024",
    "v065": "2023-2024", "v151": "2020-2024", "v170": "2025", "v135": "2019-2023", "v140": "2023", "v015": "2017-2023",
    "v039": "2017-2023", "v148": "2019-2023", "v184": "2023"}


def unit_text(u):
    return "percent" if u == "%" else u


def measures():
    return json.loads((HERE / "county-health-rankings-measures.json").read_text(encoding="utf-8"))["measures"]


def release_years():
    return json.loads((HERE / "county-health-rankings-release-years.json").read_text(encoding="utf-8"))


def norm_years(text):
    """(period, note): a compound such as '2023 & 2019-2023' becomes its span with the inputs named in `other`."""
    text = str(text).replace("\u2013", "-").strip()
    nums = [int(n) for n in re.findall(r"\d{4}", text)]
    if re.fullmatch(r"\d{4}(-\d{4})?", text):
        return text, ""
    return f"{min(nums)}-{max(nums)}" if min(nums) != max(nums) else str(min(nums)), f"inputs: {text}"


def scaled(text, factor):
    if text is None or text.strip() == "" or text.strip() == ".":
        return None
    d = Decimal(text.replace(",", ""))
    if factor == 100000:
        return (d * 100000).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    return d * factor


def fmt(d):
    if d is None:
        return ""
    s = format(d.normalize(), "f")
    return s if "." not in s else s.rstrip("0").rstrip(".")


def read_analytic(path):
    reader = csv.reader(open(path, encoding="utf-8-sig", newline=""))
    first = next(reader)
    header = first if first[0] == "statecode" else next(reader)
    index = {v: i for i, v in enumerate(header)}
    rows = {}
    for x in reader:
        code = x[index["fipscode"]]
        if code in REGION or code in AREAS:
            rows[code] = x
    return index, rows


def geo(code, row, index):
    if code in AREAS:
        kind, gcode, name = AREAS[code]
        return kind, gcode, name, ""
    return "county", code, row[index["county"]], code


def make_row(g, measure, label, unit, topic, period, other, value, low, high, status):
    return dict(zip(COLUMNS, [g[0], g[1], g[2], g[3], measure, label, unit, topic, period, "", "", "", other,
                              value, low, high, status]))


def measure_rows(path, meta, years, period_note_prefix="", extra_other="", release=None):
    """Rows for one analytic file. `years` maps code -> publisher source years for that file."""
    index, rows = read_analytic(path)
    out, skipped = [], []
    for code, m in sorted(meta.items()):
        if code not in years or f"{code}_rawvalue" not in index or not re.search(r"\d{4}", str(years[code])):
            skipped.append(code)
            continue
        period, note = norm_years(years[code])
        factor = m["scale_factor"]
        for area, row in sorted(rows.items()):
            g = geo(area, row, index)
            value = scaled(row[index[f"{code}_rawvalue"]], factor)
            low = scaled(row[index[f"{code}_cilow"]], factor) if f"{code}_cilow" in index else None
            high = scaled(row[index[f"{code}_cihigh"]], factor) if f"{code}_cihigh" in index else None
            flag = row[index[f"{code}_flag"]].strip() if f"{code}_flag" in index else ""
            marks = [x for x in (extra_other, note, "modeled" if m["method"] == "model" else "",
                                 "unreliable" if flag == "1" else "",
                                 "flag or category count: keep out of rankings and scores" if m["keep_out_of_rankings_and_scores"] else "") if x]
            status = "suppressed" if flag == "2" else "reported" if value is not None else "missing"
            if status == "missing" and code == "v170":
                marks.append("not published in the downloadable file")
            out.append(make_row(g, code, m["name"], unit_text(m["unit"]), "County health", period, " · ".join(marks),
                                fmt(value) if status == "reported" else "", fmt(low) if status == "reported" else "",
                                fmt(high) if status == "reported" else "", status))
    return out, skipped


def to_bytes(rows):
    key = lambda r: tuple(r[c] for c in COLUMNS[:5] + COLUMNS[8:13])
    rows = sorted(rows, key=key)
    if len({key(r) for r in rows}) != len(rows):
        raise ValueError("duplicate key")
    buf = io.StringIO(newline="")
    w = csv.DictWriter(buf, COLUMNS, lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue().encode("utf-8"), len(rows)


def write(body, out):
    with open(out, "wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0, compresslevel=9) as z:
        z.write(body)


def build_2025(raw):
    meta = measures()
    years = {c: v["years"] for c, v in release_years()["2025"].items()}
    rows, skipped = measure_rows(Path(raw) / "chr" / "analytic_data2025_v3.csv", meta, years)
    return to_bytes(rows)


def build_supplement(raw):
    meta = measures()
    rows, skipped = measure_rows(Path(raw) / "chr" / "analytic_supplement_20260325.csv", meta, SUPPLEMENT_YEARS, extra_other="supplement of 2026-03-25")
    return to_bytes(rows)


def trend_rows(raw, meta):
    out = []
    by_id = {int(c[1:]): c for c in meta}
    for r in csv.DictReader(open(Path(raw) / "chr" / "chr_trends_csv_2025.csv", encoding="utf-8-sig", newline="")):
        code = r["statecode"] + r["countycode"]
        fips = code if code in REGION else code if code in AREAS else None
        if r["statecode"] == "00":
            fips = "00000"
        if fips is None or int(r["measureid"]) not in by_id:
            continue
        c = by_id[int(r["measureid"])]
        m = meta[c]
        g = ("county", fips, r["county"], fips) if fips in REGION else (AREAS[fips][0], AREAS[fips][1], AREAS[fips][2], "")
        ratio = c in ("v004", "v088")
        factor = 1 if ratio else m["scale_factor"]
        period, _ = norm_years(r["yearspan"])
        marks = ["trend file (publisher's consistent series)", f"first used in release {r['chrreleaseyear']}" if r["chrreleaseyear"] else "",
                 "differs from the annual release" if r["differflag"] == "1" else "",
                 "new trend starts here: do not join to earlier years" if r["trendbreak"] == "1" else "",
                 "ratio of residents to providers" if ratio else "value rounded by the publisher to 2 decimals" if m["unit"] == "%" else "",
                 "modeled" if m["method"] == "model" else ""]
        value, low, high = (scaled(r[k], factor) for k in ("rawvalue", "cilow", "cihigh"))
        status = "reported" if value is not None else "missing"
        out.append(make_row(g, c + ("-ratio" if ratio else ""), m["name"] + (" (residents per provider)" if ratio else ""),
                            "residents per provider" if ratio else unit_text(m["unit"]), "County health", period,
                            " · ".join(x for x in marks if x), fmt(value) if status == "reported" else "",
                            fmt(low) if status == "reported" else "", fmt(high) if status == "reported" else "", status))
    return out


def build_history(raw):
    meta = measures()
    ry = release_years()
    rows, report = [], {}
    trend = trend_rows(raw, meta)
    trend_codes = {r["measure"].replace("-ratio", "") for r in trend}
    # earlier releases: keep a measure only when its values sit on the same scale as the 2025 release
    base_index, base_rows = read_analytic(Path(raw) / "chr" / "analytic_data2025_v3.csv")
    for release in ("2020", "2021", "2022", "2023", "2024"):
        path = Path(raw) / "chr" / f"analytic_data{release}.csv"
        index, data = read_analytic(path)
        years = {c: v["years"] for c, v in ry[release].items() if c in meta}
        keep = {}
        for code in years:
            if f"{code}_rawvalue" not in index:
                continue
            old = [Decimal(x[index[f"{code}_rawvalue"]]) for k, x in data.items() if k in REGION and x[index[f"{code}_rawvalue"]].strip() not in ("", ".")]
            new = [Decimal(x[base_index[f"{code}_rawvalue"]]) for k, x in base_rows.items() if k in REGION and x[base_index[f"{code}_rawvalue"]].strip() not in ("", ".")]
            if not old or not new:
                continue
            a, b = statistics.median(old), statistics.median(new)
            if b != 0 and a != 0 and not (Decimal("0.1") < a / b < 10):
                report.setdefault(release, []).append(code)
                continue
            keep[code] = m = meta[code]
        sub = {c: meta[c] for c in keep if c not in trend_codes}
        change = {c: v for c, v in meta.items() if release in map(str, v["named_in_publisher_measure_change_notes"])}
        part, skipped = measure_rows(path, sub, years, extra_other=f"release {release}")
        for r in part:
            if r["measure"] in change:
                r["other"] += " · named in the publisher's measure-change notes for this release"
        rows.extend(part)
    rows.extend(trend)
    return to_bytes(rows)
