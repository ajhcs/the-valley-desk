"""Rebuild and verify the CDC PLACES 2025 workbook, without network access."""
import csv
import hashlib
import io
import json
from collections import Counter
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from zipfile import ZipFile

import openpyxl
import xlsxwriter
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "places.xlsx"
ANSWER = ROOT / "answer.json"
answer = json.loads(ANSWER.read_text(encoding='utf-8'))
assert answer["source_id"] == "swc5-untb"
if not __debug__:
    raise RuntimeError("Run with assertions enabled")
files = ("grid", "observations", "coverage", "sleep")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(name):
    data = (ROOT / (name + ".csv")).read_bytes()
    assert sha(data) == answer["outputs"][name + ".csv"]
    return list(csv.DictReader(io.StringIO(data.decode("utf-8"), newline="")))


def key(row):
    return tuple(row[k] for k in ("indicator", "form", "survey_year", "county_fips"))


grid, observations, coverage, sleep = map(read, files)
reported = {key(row): row for row in observations}
assert len(reported) == len(observations) == answer["rows_reported"] == 370
assert len(grid) == len(set(map(key, grid))) == 720
assert len(sleep) == len(answer["scope"]) == 9 and len(coverage) == 40
extras = {**answer["guidance"],"source_notice":answer["notice"]}
assert all(row == {**reported[key(row)],**extras} for row in sleep)
assert [r["county_fips"] for r in sleep] == answer["scope"]
assert answer["example"] == {k: (int(v) if k == "survey_year" else float(v)
                              if k in ("estimate", "low95", "high95") else v)
                             for k, v in sleep[0].items() if k not in extras}
assert len([r for r in coverage if r["survey_year"] == "2023"]) == 35
assert [r["indicator"] for r in coverage if r["counties_both_forms"] == "9"] == answer["indicators_full"]
def tags(r):
    return {x:r[x] for x in ("description","estimate_type","source")}
metadata = {row["measure_id"]:tags(row) for row in observations}
assert len(metadata)==80 and all(tags(row)==metadata[row["measure_id"]] for row in observations)
grid_rows = [reported.get(key(row), {**row,**metadata[row["measure_id"]]}) for row in grid]
counties = []
for county in sleep:
    matches = [r for r in grid if r["county_fips"] == county["county_fips"]]
    assert len(matches) == 80
    present = [r for r in matches if r["coverage"] == "reported"]
    pairs = Counter((r["indicator"], r["survey_year"]) for r in present)
    assert set(pairs.values()) == {2}
    counties.append({k: county[k] for k in ("county", "state", "county_fips")} |
                    {"paired": len(pairs), "missing": 40 - len(pairs),
                     "present": len(present), "absent": 80 - len(present)})

# The nine values common to all sleep observations live once on Sources.
sleep_cols = ["county", "state", "county_fips", "survey_year", "estimate",
              "low95", "high95", "native_row", "desk_trace"]
constant = [k for k in sleep[0] if k not in sleep_cols]
assert all(len({row[k] for row in sleep}) == 1 for k in constant)
amounts = {"estimate", "low95", "high95"}
integers = {"survey_year", "pa_counties", "nj_counties", "counties_both_forms",
            "paired", "missing", "present", "absent"}
urls = {"native_row": "CDC row", "desk_trace": "Desk trace"}
navy, teal, pale, rust = "#102F42", "#00685F", "#E4F3EF", "#863915"
stamp = datetime.fromisoformat(answer["as_checked"]).replace(tzinfo=None)
book = xlsxwriter.Workbook(OUT, {"in_memory": True, "strings_to_urls": False, "strings_to_formulas": False})
book.set_properties({"title": "CDC PLACES 2025 | Nine counties", "author": "The Valley Desk", "created": stamp})
styles = {}


def fmt(**props):
    index = tuple(sorted(props.items()))
    if index not in styles:
        styles[index] = book.add_format(dict(font_name="Calibri", font_size=11, valign="vcenter",
                                             font_color=navy) | props)
    return styles[index]


def tab(name, color=teal):
    sheet = book.add_worksheet(name)
    sheet.hide_gridlines(2)
    sheet.set_tab_color(color)
    sheet.set_zoom(90)
    sheet.set_landscape()
    sheet.set_margins(.3, .3, .4, .5)
    sheet.fit_to_pages(1, 0)
    sheet.set_footer("&LThe Valley Desk   /   CDC PLACES 2025     •     Review copy&R&P")
    return sheet


def band(sheet, r, n, message, kind=2, height=None):
    bg, fg, size, weight, h = [
        (teal, "#FFFFFF", 10, True, 22), (navy, "#FFFFFF", 18, True, 37),
        ("#EFF5F7", navy, 11, False, 29), (pale, teal, 11, True, 28),
        ("#FFF1E5", rust, 11, False, 32)][kind]
    sheet.set_row(r, height or h)
    sheet.merge_range(r, 0, r, n-1, message, fmt(bg_color=bg, font_color=fg, font_size=size,
                                                 bold=weight, indent=1, text_wrap=True))


tables = {}


def table(name, rows, cols, labels, widths, title=None, intro="", split=0):
    sheet = tab(name, navy if name in {"Sleep", "Grid"} else teal)
    n, h = len(cols), 3 if title else 0
    assert n == len(labels) == len(widths)
    tables[name] = (cols, labels, h, len(rows), split)
    for j, w in enumerate(widths):
        sheet.set_column(j, j, w)
    if title:
        band(sheet, 0, n, "THE VALLEY DESK     /     CDC PLACES 2025     /     LOCAL REVIEW     /     25 DEC 2026", 0)
        band(sheet, 1, n, title, 1)
        band(sheet, 2, n, intro, 2, 34)
    sheet.freeze_panes(h+1, split)
    sheet.repeat_rows(0, h)
    sheet.autofilter(h, 0, h+len(rows), n-1)
    sheet.set_row(h, 34)
    sheet.write_row(h, 0, labels, fmt(font_color="#FFFFFF", bg_color=navy,
                                     bold=True, text_wrap=True, align="center"))
    for i, row in enumerate(rows, h+1):
        sheet.set_row(i, {"Grid": 31, "Indicators": 34}.get(name, 26))
        for j, field in enumerate(cols):
            v = row.get(field, "")
            style = {"bg_color": "#FFFFFF" if i % 2 == 0 else "#F3F7F9"}
            if field in integers | amounts | {"state", "unit", "county_fips", "form"}:
                style.update(align="center")
            if field == "county_fips":
                style.update(num_format="@")
            if field == "description":
                style.update(text_wrap=True)
            if field in amounts:
                style.update(num_format="0.0")
            if field in {"estimate", "paired", "counties_both_forms"}:
                style.update(bg_color=pale, font_color=teal, bold=True)
            if (field == "coverage" or field in amounts) and row.get("coverage") == "unavailable_pa_2023":
                style.update(bg_color="#FFF1E5", font_color=rust)
            if field == "counties_both_forms" and v == "4":
                style.update(bg_color="#F3F7F9", font_color=navy, bold=False)
            if v == "":
                sheet.write_blank(i, j, None, fmt(**style))
            elif field in urls:
                style.update(font_color="#005E94", underline=True, align="center" if name == "Sleep" else "left")
                assert sheet.write_url(i, j, v, fmt(**style), urls[field] if name == "Sleep" else v) == 0
            elif field in amounts | integers:
                sheet.write_number(i, j, float(v) if field in amounts else int(v), fmt(**style))
            else:
                sheet.write_string(i, j, v, fmt(**style))
    return sheet


s = table("Sleep", sleep, sleep_cols,
          ["County", "State", "FIPS", "Survey year", "Estimate (%)", "95% low (%)", "95% high (%)", "CDC", "Desk"],
          [19, 10, 11, 14, 15, 14, 15, 14, 15], "Short sleep duration among adults",
          "Adults averaging less than seven hours per 24 hours. Modeled, age-adjusted percentages using BRFSS 2022. See Sources for definition and limits.")
band(s, 14, 9, "Which measures cover all nine counties?", 3)
band(s, 15, 9, "Five of 40 have both estimates everywhere. Filter Indicators to 9 in the last column. Counties shows how many measures each county has.", 2, 36)
band(s, 16, 9, "Pennsylvania’s 2023 estimates are unavailable in this release. Grid leaves those values blank. A blank does not mean 0%.", 4, 35)
band(s, 17, 9, "2025 edition. Google Sheets import is unverified. See Sources for the citation and checks.", 2)
s.fit_to_pages(1, 1)

s = table("Counties", counties, list(counties[0]),
          ["County", "State", "FIPS", "Indicators with both forms", "Indicators missing", "Rows reported", "Rows unavailable"],
          [20, 11, 12, 23, 20, 18, 20], "How much can each county report?",
          "Each county has 40 indicators and two forms per indicator. A complete pair has crude and age-adjusted estimates for the same survey year.")
band(s, 14, 7, "Across nine counties, 370 rows have estimates. The remaining 350 are the five Pennsylvania counties × 35 indicators × two forms.", 4, 37)
band(s, 15, 7, "CDC’s 2025 release includes five 2022 measures for Pennsylvania. All 35 measures from 2023 cover only the four New Jersey counties here.", 2, 37)
s.fit_to_pages(1, 1)

table("Indicators", coverage, list(coverage[0]),
      ["Indicator", "What CDC measured", "Survey year", "PA of 5", "NJ of 4", "Total of 9"],
      [20, 62, 14, 13, 13, 13], "Which indicators cover all nine counties?",
      "Counts show counties with both forms for the same survey year. A PA count of 0 means no Pennsylvania estimates are available. Filter Total of 9 to 9.")

grid_cols = list(observations[0])
table("Grid", grid_rows, grid_cols, grid_cols,
      [19, 15, 17, 17, 18, 11, 9, 14, 12, 12, 26, 42, 57, 62, 28, 30, 32, 34], split=2)

sources = tab("Sources")
sources.set_column("A:A", 25)
sources.set_column("B:B", 100)
band(sources, 0, 2, "THE VALLEY DESK     /     CDC PLACES 2025     /     LOCAL REVIEW", 0)
band(sources, 1, 2, "Sources and checks for a spreadsheet copy", 1)
sources.freeze_panes(2, 0)
source_cells = {}
source_links = {}
cursor = 2


def line(label, value, height=26, link=None):
    global cursor
    sources.set_row(cursor, height)
    sources.write_string(cursor, 0, label, fmt(bold=True, bg_color="#E8F0F3", indent=1))
    if link:
        assert sources.write_url(cursor, 1, link, fmt(font_color="#005E94", underline=True, indent=1), value) == 0
        source_links[cursor+1] = link
    else:
        sources.write_string(cursor, 1, value, fmt(text_wrap=True, indent=1))
    source_cells[label] = (cursor+1, value)
    cursor += 1


line("Status", "2025 edition. Google Sheets import is unverified. The workbook does not refresh.")
line("Desk checked (UTC)", answer["as_checked"])
line("CDC dataset", answer["source_id"], link=answer["inputs"]["cdc"]["url"])
line("CDC notes", "Current CDC PLACES release notes", link=answer["release_notes"])
line("Desk data", "Download observations as CSV", link=answer["inputs"]["desk-export"]["url"])
line("Desk definitions", "Open measure definitions", link=answer["inputs"]["desk-measures"]["url"])
line("Citation", answer["citation"], 58)
line("Rights", answer["rights"])
line("Source notice", answer["notice"], 105)
band(sources, cursor, 2, "What the nine Sleep rows have in common", 3)
cursor += 1
for field in constant:
    line(field, sleep[0][field], 105 if field=="source_notice" else 48 if field in extras else 26)
band(sources, cursor, 2, "Checks after opening or importing a copy", 3)
cursor += 1
line("1   Units", "Sleep shows Bucks at 38.6%, with limits of 32.5% and 44.3%. The cells store 38.6, 32.5 and 44.3. Use number formatting.", 42)
line("2   Types", "Bucks FIPS is text 42017. Survey year is the number 2022. The release year is 2025.", 34)
line("3   Coverage", "Filter Indicators to 9 in the last column. The five results are COLON_SCREEN, DENTAL, MAMMOUSE, SLEEP and TEETHLOST.", 42)
line("4   Empty cells", "Filter Grid to unavailable_pa_2023. All 350 rows have blank estimate, low95 and high95. Clear the filter to restore 720 rows.", 42)
line("5   Row links", "Filter Grid to reported. All 370 rows have two source links. Check that Bucks on Sleep links to SLEEP, AgeAdjPrv, 42017 and 2022.", 42)
line("Grid codes", "AgeAdjPrv means age-adjusted prevalence. CrdPrv means crude prevalence. Each row refers to one county, indicator, form and survey year.", 42)
sources.set_portrait()
sources.fit_to_pages(1, 1)
book.close()

# Reopen the file from disk with a different library. Check source values, not Zip/XML counts alone.
work = openpyxl.load_workbook(OUT, data_only=False)
assert work.sheetnames == ["Sleep", "Counties", "Indicators", "Grid", "Sources"]
checks = {}
for title, (cols, labels, h, count, split) in tables.items():
    ws = work[title]
    ref = f"A{h+1}:{get_column_letter(len(cols))}{h+1+count}"
    assert ws.auto_filter.ref == ref
    assert ws.freeze_panes == f"{get_column_letter(split+1)}{h+2}"
    assert [ws.cell(h+1, j+1).value for j in range(len(cols))] == labels
    checks[title] = {"rows": count, "autofilter": ref, "frozen_at": ws.freeze_panes}
for label, (i, v) in source_cells.items():
    assert work["Sources"].cell(i, 1).value == label and work["Sources"].cell(i, 2).value == v
for i, target in source_links.items():
    assert work["Sources"].cell(i, 2).hyperlink.target == target
assert work["Sources"].cell(source_cells["release_id"][0], 2).value == answer["release"]


def data_rows(name):
    cols, _, h, count, _ = tables[name]
    return [dict(zip(cols, row)) for row in work[name].iter_rows(min_row=h+2, max_row=h+count+1)]


def check_value(field, cell, source):
    here = (cell.parent.title, cell.coordinate, field, source, cell.value)
    if source == "":
        assert cell.value is None and cell.hyperlink is None, here
    elif field in amounts | integers:
        assert cell.data_type == "n" and Decimal(str(cell.value)) == Decimal(str(source)), here
        if field in amounts:
            assert cell.number_format == "0.0", here
    elif field in urls:
        assert cell.hyperlink is not None and cell.hyperlink.target == source, here
        assert cell.value == (urls[field] if cell.parent.title == "Sleep" else source), here
    else:
        assert cell.value == source and cell.data_type == "s", here
        if field == "county_fips":
            assert cell.number_format == "@" and len(source) == 5, here


grid_read = data_rows("Grid")
index = {key({k: str(c.value) for k, c in r.items()}): r for r in grid_read}
assert len(index) == 720
sleep_read = [{**r, **{k: work["Sources"].cell(source_cells[k][0], 2) for k in constant}}
              for r in data_rows("Sleep")]
comparisons = {}
for name, cells in [("grid", grid_read), ("observations", [index[key(r)] for r in read("observations")]),
                    ("sleep", sleep_read), ("coverage", data_rows("Indicators"))]:
    rows = read(name)
    for record, original in zip(cells, rows, strict=True):
        for field, value in original.items():
            check_value(field, record[field], value)
    comparisons[name + ".csv"] = {"rows": len(rows), "fields": len(rows[0]),
                                  "comparisons": sum(map(len, rows)), "sha256": answer["outputs"][name + ".csv"]}

unavailable = 0
for row in grid_read:
    assert all(row[k].value==v for k,v in metadata[row["measure_id"].value].items())
    if row["coverage"].value == "unavailable_pa_2023":
        assert row["state"].value == "PA" and row["survey_year"].value == 2023
        assert all(row[k].value is None for k in amounts | set(urls))
        unavailable += 1
    else:
        assert row["coverage"].value == "reported"
        assert row["low95"].value <= row["estimate"].value <= row["high95"].value
    assert row["release_id"].value == answer["release"]
assert unavailable == answer["rows_unavailable"] == 350
for row in data_rows("Counties"):
    matches = [r for r in observations if r["county_fips"] == row["county_fips"].value]
    paired = len({r["indicator"] for r in matches if r["form"] == "AgeAdjPrv"} &
                 {r["indicator"] for r in matches if r["form"] == "CrdPrv"})
    for k in ("county_fips", "county", "state"):
        check_value(k, row[k], matches[0][k])
    for k, v in {"present": len(matches), "absent": 80-len(matches),
                 "paired": paired, "missing": 40-paired}.items():
        check_value(k, row[k], v)
for row in data_rows("Indicators"):
    for state, col in (("PA", "pa_counties"), ("NJ", "nj_counties")):
        met = Counter(r["county_fips"] for r in observations if r["indicator"] == row["indicator"].value
                      and r["state"] == state and int(r["survey_year"]) == row["survey_year"].value)
        assert row[col].value == sum(v == 2 for v in met.values())
    assert row["counties_both_forms"].value == row["pa_counties"].value + row["nj_counties"].value
links = 0
for ws in work:
    for cells in ws:
        for cell in cells:
            assert cell.data_type not in {"f", "e"}
            links += bool(cell.hyperlink)
assert links == 2*(370+9)+len(source_links)
with ZipFile(OUT) as z:
    assert z.testzip() is None
    assert not any(n.startswith(("xl/externalLinks/", "xl/connections", "xl/vbaProject")) for n in z.namelist())
work.close()
report = {
    "result": "PASS", "method": "Offline XLSX readback against local CSV files. No network requests.",
    "google_sheets_import": "unverified", "excel_application": "unverified",
    "writer": "XlsxWriter " + xlsxwriter.__version__, "reader": "openpyxl " + openpyxl.__version__,
    "workbook": OUT.name, "sha256": sha(OUT.read_bytes()), "answer_sha256": sha(ANSWER.read_bytes()),
    "tabs": checks | {"Sources": {"metadata_fields": len(source_cells), "links": len(source_links)}},
    "csv": comparisons, "total_field_comparisons": sum(c["comparisons"] for c in comparisons.values()),
    "method_detail": "Grid contains all reported observation fields. Sleep has nine displayed fields with fourteen shared fields on Sources. Fields reused across CSV files are checked against each file.",
    "grid_metadata_checks": len(grid_read)*3, "county_summary_cells_checked": 9*7, "reported_grid_rows": 370, "unavailable_pa_2023": unavailable,
    "verified_empty_numeric_cells": 3*unavailable, "fips": "five-character text", "survey_year": "numeric",
    "percent_values": "unscaled numeric, format 0.0", "links_checked_locally": links,
    "link_destinations_opened": 0, "formula_cells": 0, "macro_or_data_connections": False,
}
(ROOT / "sheet-check.json").write_text(json.dumps(report, indent=2) + "\n",encoding='utf-8',newline='\n')
print(json.dumps(report, indent=2))
