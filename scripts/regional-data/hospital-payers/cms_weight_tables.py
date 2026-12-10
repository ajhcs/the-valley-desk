"""Load the pinned CMS Table 5 weights and verify their archive derivation."""

import argparse
from collections import Counter
import csv
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
import posixpath
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
WEIGHTS = HERE / "cms-ms-drg-weights.csv"
SOURCES = HERE / "cms-ms-drg-sources.json"
COLUMNS = ("version", "ms_drg", "relative_weight")
XML = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def positive_weight(text):
    try:
        weight = Decimal(text)
    except InvalidOperation:
        return None
    return weight if weight.is_finite() and weight > 0 else None


def load_weight_tables(weights=WEIGHTS, sources=SOURCES):
    """Read exact decimal weights after checking the locked derivative and row counts."""
    manifest = json.loads(sources.read_bytes())
    raw = weights.read_bytes()
    if sha256(raw).hexdigest() != manifest["weights_sha256"]:
        raise ValueError("CMS weight-table CSV SHA-256 differs from its source manifest")
    rows = csv.reader(StringIO(raw.decode("ascii")))
    if tuple(next(rows)) != COLUMNS:
        raise ValueError("Unexpected CMS weight-table columns")
    counts = {str(row["version"]): row["rows"]["emitted"] for row in manifest["versions"]}
    tables = {version: {} for version in counts}
    for version, code, text in rows:
        weight = positive_weight(text)
        if version not in tables or not re.fullmatch(r"[1-9][0-9]{0,2}", code) or weight is None:
            raise ValueError("Invalid CMS weight-table row")
        key = f"MS-DRG:{code}"
        if key in tables[version]:
            raise ValueError("Repeated CMS weight-table code")
        tables[version][key] = weight
    if {version: len(table) for version, table in tables.items()} != counts:
        raise ValueError("CMS weight-table counts do not close against the manifest")
    return tables


def column_number(reference):
    letters = re.match(r"[A-Z]+", reference)[0]
    index = 0
    for letter in letters:
        index = 26 * index + ord(letter) - ord("A") + 1
    return index


def worksheet_rows(workbook, worksheet):
    root = ET.fromstring(workbook.read("xl/workbook.xml"))
    sheet, = [sheet for sheet in root.findall("s:sheets/s:sheet", XML) if sheet.get("name") == worksheet]
    relation = sheet.attrib[f"{{{OFFICE_REL}}}id"]
    links = ET.fromstring(workbook.read("xl/_rels/workbook.xml.rels"))
    target, = [link.attrib["Target"] for link in links if link.get("Id") == relation]
    path = target.lstrip("/") if target.startswith("/") else posixpath.normpath(f"xl/{target}")
    if not re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml", path):
        raise ValueError("Unexpected CMS workbook worksheet relationship")

    strings = []
    if "xl/sharedStrings.xml" in workbook.namelist():
        for item in ET.fromstring(workbook.read("xl/sharedStrings.xml")).findall("s:si", XML):
            strings.append("".join(text.text or "" for text in item.findall(".//s:t", XML)))
    rows = []
    for row in ET.fromstring(workbook.read(path)).findall("s:sheetData/s:row", XML):
        cells = {}
        for cell in row.findall("s:c", XML):
            text = cell.findtext("s:v", namespaces=XML)
            if cell.get("t") == "inlineStr":
                text = "".join(value.text or "" for value in cell.findall("s:is//s:t", XML))
            if text is not None:
                cells[column_number(cell.attrib["r"])] = strings[int(text)] if cell.get("t") == "s" else text
        rows.append(cells)
    return rows


def extract_table5(archive, worksheet):
    """Use the Table 5 weight immediately before geometric mean LOS."""
    with ZipFile(BytesIO(archive)) as package:
        member, = [name for name in package.namelist() if name.lower().endswith(".xlsx")]
        with ZipFile(BytesIO(package.read(member))) as workbook:
            rows = worksheet_rows(workbook, worksheet)
    header_idx, = [i for i, row in enumerate(rows)
                   if any(value.strip().casefold() == "ms-drg title" for value in row.values())]
    header = rows[header_idx]
    drg_col, = [column for column, value in header.items()
                if re.sub(r"[\s-]+", "", value).casefold() in {"msdrg", "drg"}]
    los_col, = [column for column, value in header.items() if value.strip().casefold().startswith("geometric")]
    weight_col = los_col - 1

    values, aside = {}, Counter()
    for row in rows[header_idx + 1:]:
        code = row.get(drg_col, "").strip()
        if not re.fullmatch(r"[0-9]{1,3}", code) or int(code) == 0:
            aside["non_drg_row"] += 1
            continue
        key = int(code)
        weight = positive_weight(row.get(weight_col, "").strip())
        if weight is None:
            aside["missing_or_unusable_weight"] += 1
        elif key in values:
            raise ValueError("Duplicate code in CMS worksheet")
        else:
            values[key] = weight
    total = len(rows) - header_idx - 1
    if total != len(values) + sum(aside.values()):
        raise ValueError("CMS worksheet row accounting failed")
    return values, {"workbook": member, "worksheet": worksheet, "weight_column": weight_col,
                    "weight_header": header.get(weight_col, "").strip(),
                    "rows": {"input": total, "emitted": len(values), "set_aside": dict(aside)}}


def encode_weight_tables(tables):
    buffer = StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(COLUMNS)
    for version, table in sorted(tables.items()):
        for code, weight in sorted(table.items()):
            writer.writerow((version, code, format(weight.normalize(), "f")))
    return buffer.getvalue().encode("ascii")


def verify_archives(archives):
    manifest = json.loads(SOURCES.read_bytes())
    tables = {}
    for source in manifest["versions"]:
        version = source["version"]
        archive = (archives / f"v{version}" / "t5.zip").read_bytes()
        if len(archive) != source["bytes"] or sha256(archive).hexdigest() != source["sha256"]:
            raise ValueError(f"CMS Table 5 archive hash or size differs for v{version}")
        table, observed = extract_table5(archive, source["worksheet"])
        if any(source[key] != value for key, value in observed.items()):
            raise ValueError(f"CMS workbook extraction receipt differs for v{version}")
        tables[version] = table
    if encode_weight_tables(tables) != WEIGHTS.read_bytes():
        raise ValueError("Rebuilt CMS weight-table CSV differs from the pinned derivative")
    return load_weight_tables()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", type=Path, required=True, help="Directory containing v35/t5.zip through v43/t5.zip")
    args = parser.parse_args()
    verified = verify_archives(args.archives)
    print(f"Verified {len(verified)} CMS tables and {sum(map(len, verified.values()))} weights")
