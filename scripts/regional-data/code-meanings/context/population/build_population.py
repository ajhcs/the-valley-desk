#!/usr/bin/env python3
"""County denominators for the nine-county Philadelphia region.

Reads the pinned raw files listed in sources.json (checking bytes and SHA-256),
and writes out/county-population.json:

- ACS 2020-2024 5-year: total population, people 65 and over, civilian
  noninstitutionalized population, people with Medicare, with Medicaid or
  other means-tested coverage, with any public coverage, and uninsured.
- CMS Medicare Monthly Enrollment: total, Original Medicare and Medicare
  Advantage and other health plan beneficiaries for the latest month and the
  same month a year earlier.

Every figure names the source id it came from. Output is deterministic:
sorted keys, sorted rows, no timestamps. --check rebuilds in memory and
compares with the published file.

Run with python3 -I (the inputs are untrusted downloads).
"""

import argparse
import csv
import hashlib
import json
import math
import os
import sys
from decimal import Decimal, ROUND_HALF_UP

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = "/workspace/build/builderbob/tvd-code-meanings-20261215/raw"
OUT = os.path.join(HERE, "out", "county-population.json")

COUNTIES = {
    "42017": ("Bucks", "PA"),
    "42029": ("Chester", "PA"),
    "42045": ("Delaware", "PA"),
    "42091": ("Montgomery", "PA"),
    "42101": ("Philadelphia", "PA"),
    "34005": ("Burlington", "NJ"),
    "34007": ("Camden", "NJ"),
    "34015": ("Gloucester", "NJ"),
    "34021": ("Mercer", "NJ"),
}

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]


def lines(table, nums):
    return ["%s_%03d" % (table, n) for n in nums]


# Each ACS figure: source id, table lines summed, and the label every line must
# carry in the table shells (checked at build time).
ACS_FIGURES = {
    "total_population": {
        "source": "acs-2024-b01003", "lines": lines("B01003", [1]),
        "labels": ["Total"], "universe": "Total population"},
    "population_65_and_over": {
        "source": "acs-2024-b01001",
        "lines": lines("B01001", list(range(20, 26)) + list(range(44, 50))),
        "labels": ["65 and 66 years", "67 to 69 years", "70 to 74 years",
                   "75 to 79 years", "80 to 84 years", "85 years and over"],
        "universe": "Total population"},
    "civilian_noninstitutionalized_population": {
        "source": "acs-2024-b27010", "lines": lines("B27010", [1]),
        "labels": ["Total:"], "universe": "Civilian noninstitutionalized population"},
    "civilian_noninstitutionalized_65_and_over": {
        "source": "acs-2024-b27010", "lines": lines("B27010", [51]),
        "labels": ["65 years and over:"], "universe": "Civilian noninstitutionalized population"},
    "with_medicare": {
        "source": "acs-2024-c27006", "lines": lines("C27006", [4, 7, 10, 14, 17, 20]),
        "labels": ["With Medicare coverage"], "universe": "Civilian noninstitutionalized population"},
    "with_medicare_65_and_over": {
        "source": "acs-2024-c27006", "lines": lines("C27006", [10, 20]),
        "labels": ["With Medicare coverage"], "universe": "Civilian noninstitutionalized population"},
    "with_medicaid_means_tested": {
        "source": "acs-2024-c27007", "lines": lines("C27007", [4, 7, 10, 14, 17, 20]),
        "labels": ["With Medicaid/means-tested public coverage"],
        "universe": "Civilian noninstitutionalized population"},
    "with_public_coverage": {
        "source": "acs-2024-b27003",
        "lines": lines("B27003", list(range(4, 29, 3)) + list(range(32, 57, 3))),
        "labels": ["With public coverage"], "universe": "Civilian noninstitutionalized population"},
    "uninsured": {
        "source": "acs-2024-b27010", "lines": lines("B27010", [17, 33, 50, 66]),
        "labels": ["No health insurance coverage"], "universe": "Civilian noninstitutionalized population"},
}

# Shares: numerator figure / denominator figure, in percent.
ACS_SHARES = {
    "population_65_and_over_pct": ("population_65_and_over", "total_population"),
    "with_medicare_pct": ("with_medicare", "civilian_noninstitutionalized_population"),
    "with_medicaid_means_tested_pct": ("with_medicaid_means_tested", "civilian_noninstitutionalized_population"),
    "with_public_coverage_pct": ("with_public_coverage", "civilian_noninstitutionalized_population"),
    "uninsured_pct": ("uninsured", "civilian_noninstitutionalized_population"),
}

# Tables whose line 1 is the civilian noninstitutionalized total; they must agree.
UNIVERSE_LINES = ["B27010_001", "C27006_001", "C27007_001", "B27003_001"]

MEDICARE_SOURCE = "cms-medicare-monthly-enrollment-2026-08"
MEDICARE_FIELDS = {
    "total_beneficiaries": "TOT_BENES",
    "original_medicare": "ORGNL_MDCR_BENES",
    "medicare_advantage_and_other": "MA_AND_OTH_BENES",
    "original_medicare_part_b": "B_ORGNL_MDCR_BENES",
    "dual_eligible": "DUAL_TOT_BENES",
}

# ACS annotation codes stored in place of a margin of error.
MOE_CONTROLLED = -555555555  # estimate is controlled: no sampling error


# ---------------------------------------------------------------- parsing rules

def parse_acs_int(text):
    """An ACS cell: an integer, or None for a negative annotation code."""
    text = text.strip()
    if text == "":
        return None
    value = int(text)
    return None if value < 0 else value


def parse_acs_moe(text):
    """A margin of error, or None. A controlled estimate (code -555555555) has no sampling error,
    and Census means 'not applicable' by it, so it is None rather than zero."""
    text = text.strip()
    if text == "":
        return None
    value = int(text)
    if value == MOE_CONTROLLED:
        return None
    if value < 0:
        return None
    return value


def sum_moe(moes):
    """Census approximation for the MOE of a sum: root of the sum of squares,
    rounded half up to a whole person. None if any part is unavailable."""
    if any(m is None for m in moes):
        return None
    total = sum(m * m for m in moes)
    # isqrt floors; round up exactly when (r + 0.5)^2 <= total.
    r = math.isqrt(total)
    if 4 * total >= (2 * r + 1) ** 2:
        r += 1
    return r


def parse_count(text):
    """A CMS enrollment cell: '106983.0' -> 106983; '*' (suppressed) -> None."""
    text = text.strip()
    if text in ("", "*"):
        return None
    value = Decimal(text)
    if value != value.to_integral_value() or value < 0:
        raise ValueError("not a whole count: %r" % text)
    return int(value)


def pct(numerator, denominator):
    """Percent to one decimal, half up. None when either side is missing or 0."""
    if numerator is None or not denominator:
        return None
    q = (Decimal(numerator) * 100 / Decimal(denominator)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    return float(q)


def pct_change(new, old):
    if new is None or not old:
        return None
    q = (Decimal(new - old) * 100 / Decimal(old)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return float(q)


def month_key(year, month):
    return int(year) * 12 + MONTHS.index(month)


# ---------------------------------------------------------------- inputs

def load_sources():
    with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as f:
        data = json.load(f)
    return {s["id"]: s for s in data["sources"]}


def verify(source):
    path = os.path.join(RAW, source["path"])
    size = os.path.getsize(path)
    if size != source["bytes"]:
        raise SystemExit("%s: %d bytes, expected %d" % (source["id"], size, source["bytes"]))
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    if h.hexdigest() != source["sha256"]:
        raise SystemExit("%s: sha256 mismatch" % source["id"])
    return path


def read_shell_labels(path, wanted):
    labels = {}
    with open(path, encoding="utf-8", errors="strict") as f:
        header = f.readline().rstrip("\n").split("|")
        uid, lab = header.index("Unique ID"), header.index("Label")
        for line in f:
            parts = line.rstrip("\n").split("|")
            if len(parts) > max(uid, lab) and parts[uid] in wanted:
                labels[parts[uid]] = parts[lab]
    return labels


def read_acs_counties(path, geoids):
    """Rows for the wanted county GEO_IDs: {geoid: {column: text}}."""
    rows = {}
    with open(path, encoding="utf-8") as f:
        header = f.readline().rstrip("\r\n").split("|")
        for line in f:
            if not line.startswith("0500000US"):
                continue
            parts = line.rstrip("\r\n").split("|")
            if parts[0] in geoids:
                if parts[0] in rows:
                    raise SystemExit("duplicate row %s in %s" % (parts[0], path))
                if len(parts) != len(header):
                    raise SystemExit("bad width for %s in %s" % (parts[0], path))
                rows[parts[0]] = dict(zip(header, parts))
    missing = sorted(set(geoids) - set(rows))
    if missing:
        raise SystemExit("missing counties %s in %s" % (missing, path))
    return rows


def acs_cell(row, line_id):
    table, num = line_id.split("_")
    return (parse_acs_int(row["%s_E%s" % (table, num)]),
            parse_acs_moe(row["%s_M%s" % (table, num)]))


def read_medicare(path, fips):
    """{fips: {(year, month): row}} for county-level monthly rows."""
    out = {f: {} for f in fips}
    with open(path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            if row["BENE_GEO_LVL"] != "County" or row["MONTH"] not in MONTHS:
                continue
            code = row["BENE_FIPS_CD"].strip()
            if code not in out:
                continue
            key = (int(row["YEAR"]), row["MONTH"])
            if key in out[code]:
                raise SystemExit("duplicate Medicare row %s %s" % (code, key))
            out[code][key] = row
    return out


# ---------------------------------------------------------------- build

def build():
    sources = load_sources()
    paths = {sid: verify(s) for sid, s in sources.items()}

    # Line labels must match the table shells.
    wanted = {l for fig in ACS_FIGURES.values() for l in fig["lines"]} | set(UNIVERSE_LINES)
    shell = read_shell_labels(paths["acs-2024-table-shells"], wanted)
    for name, fig in ACS_FIGURES.items():
        for l in fig["lines"]:
            if shell.get(l) not in fig["labels"]:
                raise SystemExit("%s: line %s is %r in the table shells" % (name, l, shell.get(l)))

    geoids = {"0500000US" + f: f for f in COUNTIES}
    acs_rows = {}
    for sid in sorted({fig["source"] for fig in ACS_FIGURES.values()} |
                      {"acs-2024-c27006", "acs-2024-c27007", "acs-2024-b27003", "acs-2024-b27010"}):
        acs_rows[sources[sid]["table"]] = read_acs_counties(paths[sid], set(geoids))

    medicare = read_medicare(paths[MEDICARE_SOURCE], set(COUNTIES))
    common = set.intersection(*(set(m) for m in medicare.values()))
    latest = max(common, key=lambda k: month_key(*k))
    earlier = (latest[0] - 1, latest[1])
    if earlier not in common:
        raise SystemExit("no year-earlier month %s" % (earlier,))

    counties = []
    region_acs = {name: ([], []) for name in ACS_FIGURES}
    region_mc = {p: {k: [] for k in MEDICARE_FIELDS} for p in ("latest", "year_earlier")}
    for geoid in sorted(geoids):
        fips = geoids[geoid]
        name, state = COUNTIES[fips]
        acs = {}
        # Universe check: all coverage tables share one civilian total.
        universe = {acs_cell(acs_rows[l.split("_")[0]][geoid], l)[0] for l in UNIVERSE_LINES}
        if len(universe) != 1:
            raise SystemExit("%s: coverage universes differ %s" % (fips, sorted(universe)))
        # B27010 age groups add to the total.
        b = acs_rows["B27010"][geoid]
        parts = sum(acs_cell(b, l)[0] for l in lines("B27010", [2, 18, 34, 51]))
        if parts != acs_cell(b, "B27010_001")[0]:
            raise SystemExit("%s: B27010 age groups do not add up" % fips)
        for fname, fig in sorted(ACS_FIGURES.items()):
            cells = [acs_cell(acs_rows[l.split("_")[0]][geoid], l) for l in fig["lines"]]
            if any(e is None for e, _ in cells):
                raise SystemExit("%s %s: missing estimate" % (fips, fname))
            est = sum(e for e, _ in cells)
            moes = [m for _, m in cells]
            acs[fname] = {"value": est, "moe_90": sum_moe(moes), "source": fig["source"],
                          "lines": fig["lines"], "universe": fig["universe"]}
            region_acs[fname][0].append(est)
            region_acs[fname][1].append(sum_moe(moes))
        shares = {k: pct(acs[n]["value"], acs[d]["value"]) for k, (n, d) in sorted(ACS_SHARES.items())}

        mc = {}
        for label, key in (("latest", latest), ("year_earlier", earlier)):
            row = medicare[fips][key]
            figs = {}
            for out_name, col in sorted(MEDICARE_FIELDS.items()):
                v = parse_count(row[col])
                figs[out_name] = v
                region_mc[label][out_name].append(v)
            if None not in (figs["original_medicare"], figs["medicare_advantage_and_other"], figs["total_beneficiaries"]):
                if figs["original_medicare"] + figs["medicare_advantage_and_other"] != figs["total_beneficiaries"]:
                    raise SystemExit("%s %s: Original + MA != total" % (fips, key))
            figs["medicare_advantage_and_other_pct"] = pct(figs["medicare_advantage_and_other"], figs["total_beneficiaries"])
            figs["year"] = key[0]
            figs["month"] = key[1]
            figs["source"] = MEDICARE_SOURCE
            mc[label] = figs
        mc["change_pct"] = {k: pct_change(mc["latest"][k], mc["year_earlier"][k]) for k in sorted(MEDICARE_FIELDS)}

        counties.append({
            "fips": fips, "county": name, "state": state,
            "acs_2020_2024": acs, "acs_shares_pct": shares,
            "medicare_enrollment": mc,
        })

    region = {"acs_2020_2024": {}, "medicare_enrollment": {}}
    for fname in sorted(ACS_FIGURES):
        vals, moes = region_acs[fname]
        region["acs_2020_2024"][fname] = {"value": sum(vals), "moe_90": sum_moe(moes),
                                          "source": ACS_FIGURES[fname]["source"]}
    region["acs_shares_pct"] = {k: pct(region["acs_2020_2024"][n]["value"], region["acs_2020_2024"][d]["value"])
                                for k, (n, d) in sorted(ACS_SHARES.items())}
    for label, key in (("latest", latest), ("year_earlier", earlier)):
        figs = {k: (None if None in v else sum(v)) for k, v in sorted(region_mc[label].items())}
        figs["medicare_advantage_and_other_pct"] = pct(figs["medicare_advantage_and_other"], figs["total_beneficiaries"])
        figs.update({"year": key[0], "month": key[1], "source": MEDICARE_SOURCE})
        region["medicare_enrollment"][label] = figs
    region["medicare_enrollment"]["change_pct"] = {
        k: pct_change(region["medicare_enrollment"]["latest"][k], region["medicare_enrollment"]["year_earlier"][k])
        for k in sorted(MEDICARE_FIELDS)}

    doc = {
        "version": 1,
        "about": ("County denominators for the nine-county Philadelphia region. ACS figures are "
                  "2020-2024 5-year estimates with 90% margins of error (moe_90; sums use the Census "
                  "root-sum-of-squares approximation; 0 means a controlled estimate). Coverage figures "
                  "count the civilian noninstitutionalized population and a person can hold more than "
                  "one type. Medicare enrollment is CMS Medicare Monthly Enrollment for the latest month "
                  "and the same month a year earlier; medicare_advantage_and_other includes other health "
                  "plans as CMS reports them."),
        "notices": sorted({s["notice"] for s in sources.values()}),
        "sources": {sid: {"url": s["url"], "sha256": s["sha256"], "data_year": s["data_year"],
                          "publisher": s["publisher"]}
                    for sid, s in sorted(sources.items()) if sid != "acs-2024-table-shells"},
        "medicare_months": {"latest": "%d-%02d" % (latest[0], MONTHS.index(latest[1]) + 1),
                            "year_earlier": "%d-%02d" % (earlier[0], MONTHS.index(earlier[1]) + 1)},
        "counties": counties,
        "region": region,
    }
    return json.dumps(doc, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="compare a fresh build with out/")
    args = ap.parse_args(argv)
    text = build()
    if args.check:
        try:
            with open(OUT, encoding="utf-8") as f:
                current = f.read()
        except FileNotFoundError:
            print("missing %s" % OUT)
            return 1
        if current != text:
            print("out/county-population.json differs from a fresh build")
            return 1
        print("ok: out/county-population.json matches a fresh build")
        return 0
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write(text)
    print("wrote %s (%d bytes)" % (OUT, len(text.encode("utf-8"))))
    return 0


if __name__ == "__main__":
    sys.exit(main())
