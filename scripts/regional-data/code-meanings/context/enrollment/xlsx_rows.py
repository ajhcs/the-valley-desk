"""Minimal standard-library reader for .xlsx worksheets (values only, no formulas or styles)."""
import posixpath
import re
import xml.etree.ElementTree as ET
from io import BytesIO
from zipfile import ZipFile

NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "p": "http://schemas.openxmlformats.org/package/2006/relationships"}


def column_number(ref):
    letters = re.match(r"[A-Z]+", ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n


def sheet_names(data):
    with ZipFile(BytesIO(data)) as book:
        root = ET.fromstring(book.read("xl/workbook.xml"))
        return [s.get("name") for s in root.findall("s:sheets/s:sheet", NS)]


def sheet_rows(data, name):
    """Rows of the named sheet as lists of strings (missing cells are '')."""
    with ZipFile(BytesIO(data)) as book:
        root = ET.fromstring(book.read("xl/workbook.xml"))
        rid = None
        for s in root.findall("s:sheets/s:sheet", NS):
            if s.get("name") == name:
                rid = s.get("{%s}id" % NS["r"])
        if rid is None:
            raise KeyError(name)
        rels = ET.fromstring(book.read("xl/_rels/workbook.xml.rels"))
        target, = [r.get("Target") for r in rels.findall("p:Relationship", NS) if r.get("Id") == rid]
        path = target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)
        if not re.fullmatch(r"xl/worksheets/sheet[0-9]+\.xml", path):
            raise ValueError("unexpected worksheet path")
        strings = []
        if "xl/sharedStrings.xml" in book.namelist():
            for si in ET.fromstring(book.read("xl/sharedStrings.xml")).findall("s:si", NS):
                strings.append("".join(t.text or "" for t in si.findall(".//s:t", NS)))
        rows = []
        for row in ET.fromstring(book.read(path)).findall("s:sheetData/s:row", NS):
            cells = {}
            for c in row.findall("s:c", NS):
                v = c.findtext("s:v", namespaces=NS)
                if c.get("t") == "inlineStr":
                    v = "".join(t.text or "" for t in c.findall("s:is//s:t", NS))
                elif v is not None and c.get("t") == "s":
                    v = strings[int(v)]
                if v is not None:
                    cells[column_number(c.get("r"))] = v
            width = max(cells) if cells else 0
            rows.append([cells.get(i, "") for i in range(1, width + 1)])
        return rows
