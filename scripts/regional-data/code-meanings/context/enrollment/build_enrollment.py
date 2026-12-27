"""Build payer weights for the code-meanings negotiated rates.

Reads the pinned raw files listed in sources.json (checking bytes and SHA-256), and writes
out/ma-enrollment.json, out/medicaid-enrollment.json and out/payer-map.json.

Run with an isolated interpreter that has PyMuPDF (for the state PDF reports), for example
  /workspace/cache/builderbob/medsci-runtime/20261111/pdf/bin/python -I build_enrollment.py [--check]
--check rebuilds in memory and compares with the files in out/ without writing.
"""
import csv
import hashlib
import io
import json
import re
import sys
import zipfile
from collections import Counter, defaultdict
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import payer_rules as rules  # noqa: E402
import xlsx_rows  # noqa: E402

RAW = Path("/workspace/build/builderbob/tvd-code-meanings-20261215/raw")
OUT = HERE / "out"
RATIOS = HERE.parent.parent / "drugs" / "hospital-drug-ratios.jsonl"
AGGREGATE_PAYER = "Aggregate of reported contracts"

COUNTIES = {
    "42017": ("PA", "Bucks"), "42029": ("PA", "Chester"), "42045": ("PA", "Delaware"),
    "42091": ("PA", "Montgomery"), "42101": ("PA", "Philadelphia"),
    "34005": ("NJ", "Burlington"), "34007": ("NJ", "Camden"), "34015": ("NJ", "Gloucester"),
    "34021": ("NJ", "Mercer"),
}
FIPS_BY_NAME = {(st, name): fips for fips, (st, name) in COUNTIES.items()}
SNP_TYPES = {"Dual-Eligible": "D-SNP", "Chronic or Disabling Condition": "C-SNP", "Institutional": "I-SNP"}


# ---------------------------------------------------------------- shared helpers

def parse_count(text):
    """'1,234' -> 1234; '-' -> 0; '*', '***' or '' -> None (suppressed or missing)."""
    text = (text or "").strip()
    if text in ("", "*", "***"):
        return None
    if text == "-":
        return 0
    if not re.fullmatch(r"[0-9]{1,3}(,[0-9]{3})*|[0-9]+", text):
        raise ValueError("not a count: %r" % text)
    return int(text.replace(",", ""))


def parse_percent(text):
    m = re.fullmatch(r"([0-9]+(?:\.[0-9]+)?)%(?: New Plan)?", (text or "").strip())
    if not m:
        raise ValueError("not a percentage: %r" % text)
    return m.group(1)


def load_sources():
    entries = json.loads((HERE / "sources.json").read_text())
    data = {}
    for e in entries:
        if "reused_from" in e:
            continue
        blob = (RAW / e["path"]).read_bytes()
        if len(blob) != e["bytes"] or hashlib.sha256(blob).hexdigest() != e["sha256"]:
            raise SystemExit("raw file does not match sources.json: " + e["id"])
        data[e["id"]] = blob
    return entries, data


def pdf_pages(blob, sort):
    import pymupdf  # only the PDF sources need it
    with pymupdf.open(stream=blob, filetype="pdf") as doc:
        return [page.get_text(sort=sort) for page in doc]


def numbers_after(line, label):
    rest = line.strip()[len(label):].split()
    return [parse_count(x) for x in rest]


# ---------------------------------------------------------------- Medicare Advantage

def ma_product(org_type, plan_type, snp, eghp, snp_type):
    """Plan-type label used for roll-ups: SNP type first, then employer group, then HMO/PPO/..."""
    if org_type == "National PACE":
        base = "PACE"
    elif plan_type == "HMO/HMOPOS":
        base = "HMO"
    elif plan_type == "Local PPO":
        base = "PPO"
    elif "Cost" in plan_type:
        base = "Cost"
    else:
        base = plan_type
    if snp == "Yes":
        return snp_type or "SNP (type not reported)"
    if eghp == "Yes":
        return "Employer group " + base
    return base


def is_ma(org_type, plan_type):
    return "PDP" not in org_type and "Prescription Drug" not in plan_type


def snp_map(blob):
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        name, = [n for n in z.namelist() if n.lower().endswith(".xlsx")]
        book = z.read(name)
    rows = xlsx_rows.sheet_rows(book, "SNP_REPORT_PART_17")
    head_idx = next(i for i, r in enumerate(rows) if r[:1] == ["Contract Number"])
    head = rows[head_idx]
    col = {h: i for i, h in enumerate(head)}
    out = defaultdict(lambda: {"types": set(), "integration": set()})
    for r in rows[head_idx + 1:]:
        r = r + [""] * (len(head) - len(r))
        contract, plan = r[col["Contract Number"]].strip(), r[col["Plan ID"]].strip()
        if not re.fullmatch(r"[A-Z][0-9]{4}", contract):
            continue
        out[(contract, plan.zfill(3))]["types"].add(SNP_TYPES[r[col["Special Needs Plan Type"]].strip()])
        status = r[col["Integration Status"]].strip()
        if status:
            out[(contract, plan.zfill(3))]["integration"].add(status)
    return out


def penetration(blob):
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        name, = [n for n in z.namelist() if n.lower().endswith(".csv")]
        text = z.read(name).decode("latin-1")
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        if r["FIPS"] in COUNTIES:
            out[r["FIPS"]] = {"medicare_eligibles": parse_count(r["Eligibles"]),
                              "ma_enrolled": parse_count(r["Enrolled"]),
                              "penetration_pct": r["Penetration"].strip().rstrip("%")}
    if set(out) != set(COUNTIES):
        raise SystemExit("penetration file lacks a region county")
    return out


def build_ma(data):
    snps = snp_map(data["cms-snp-2026-12"])
    pen = penetration(data["cms-ma-penetration-2026-12"])
    with zipfile.ZipFile(io.BytesIO(data["cms-cpsc-2026-12"])) as z:
        info_name, = [n for n in z.namelist() if n.endswith("_Contract_Info_2026_12.csv")]
        enr_name, = [n for n in z.namelist() if n.endswith("_Enrollment_Info_2026_12.csv")]
        info = {}
        for r in csv.DictReader(io.TextIOWrapper(z.open(info_name), encoding="latin-1")):
            info[(r["Contract ID"], r["Plan ID"])] = r
        cells = []
        for r in csv.DictReader(io.TextIOWrapper(z.open(enr_name), encoding="latin-1")):
            if r["FIPS State County Code"] in COUNTIES:
                cells.append(r)

    plans = {}
    county_tot = {f: {"published": 0, "suppressed_cells": 0} for f in COUNTIES}
    org_types = Counter()
    for c in cells:
        key = (c["Contract Number"], c["Plan ID"])
        i = info[key]
        if not is_ma(i["Organization Type"], i["Plan Type"]):
            continue
        n = parse_count(c["Enrollment"])
        fips = c["FIPS State County Code"]
        snp = snps.get((key[0], key[1].zfill(3)))
        snp_type = None
        if i["SNP Plan"] == "Yes" and snp and len(snp["types"]) == 1:
            snp_type, = snp["types"]
        p = plans.setdefault(key, {
            "contract_id": key[0], "plan_id": key[1], "plan_name": i["Plan Name"],
            "parent_organization": i["Parent Organization"],
            "organization_marketing_name": i["Organization Marketing Name"],
            "organization_type": i["Organization Type"], "plan_type": i["Plan Type"],
            "product": ma_product(i["Organization Type"], i["Plan Type"], i["SNP Plan"], i["EGHP"], snp_type),
            "snp_type": snp_type if i["SNP Plan"] == "Yes" else None,
            "dsnp_integration": sorted(snp["integration"]) if (snp and snp_type == "D-SNP") else [],
            "eghp": i["EGHP"] == "Yes", "offers_part_d": i["Offers Part D"] == "Yes",
            "by_county": {}, "suppressed_counties": [], "published_total": 0})
        org_types[i["Organization Type"]] += n or 0
        if n is None:
            p["suppressed_counties"].append(fips)
            county_tot[fips]["suppressed_cells"] += 1
        else:
            p["by_county"][fips] = n
            p["published_total"] += n
            county_tot[fips]["published"] += n

    def roll(keyfn):
        acc = {}
        for p in plans.values():
            k = keyfn(p)
            a = acc.setdefault(k, {"by_county": Counter(), "published_total": 0, "suppressed_cells": 0,
                                   "plans": 0})
            a["by_county"].update(p["by_county"])
            a["published_total"] += p["published_total"]
            a["suppressed_cells"] += len(p["suppressed_counties"])
            a["plans"] += 1
        return acc

    region_pub = sum(v["published"] for v in county_tot.values())
    parents = []
    by_parent = roll(lambda p: p["parent_organization"])
    by_parent_product = roll(lambda p: (p["parent_organization"], p["product"]))
    for parent, a in by_parent.items():
        if a["published_total"] == 0:
            continue
        by_state = Counter()
        for fips, n in a["by_county"].items():
            by_state[COUNTIES[fips][0]] += n
        parents.append({
            "parent_organization": parent,
            "published_total": a["published_total"],
            "share_of_region_published": share(a["published_total"], region_pub),
            "suppressed_cells": a["suppressed_cells"],
            "by_state": dict(sorted(by_state.items())),
            "by_county": dict(sorted(a["by_county"].items())),
            "by_product": {prod: b["published_total"] for (par, prod), b in sorted(by_parent_product.items())
                           if par == parent and b["published_total"]},
            "marketing_names": sorted({p["organization_marketing_name"] for p in plans.values()
                                       if p["parent_organization"] == parent and p["published_total"]}),
            "contracts": sorted({p["contract_id"] for p in plans.values()
                                 if p["parent_organization"] == parent and p["published_total"]}),
        })
    parents.sort(key=lambda x: (-x["published_total"], x["parent_organization"]))

    groups = []
    for (parent, prod), a in sorted(by_parent_product.items()):
        if a["published_total"]:
            groups.append({"parent_organization": parent, "product": prod, "plans": a["plans"],
                           "published_total": a["published_total"], "suppressed_cells": a["suppressed_cells"],
                           "by_county": dict(sorted(a["by_county"].items()))})
    products = defaultdict(int)
    for p in plans.values():
        products[p["product"]] += p["published_total"]

    counties = []
    for fips, (st, name) in sorted(COUNTIES.items()):
        pe = pen[fips]
        counties.append({
            "fips": fips, "state": st, "county": name,
            "medicare_eligibles": pe["medicare_eligibles"],
            "ma_enrolled_penetration_file": pe["ma_enrolled"],
            "ma_penetration_pct": pe["penetration_pct"],
            "original_medicare_estimate": pe["medicare_eligibles"] - pe["ma_enrolled"],
            "cpsc_published": county_tot[fips]["published"],
            "cpsc_suppressed_cells": county_tot[fips]["suppressed_cells"],
        })
    totals = {
        "medicare_eligibles": sum(c["medicare_eligibles"] for c in counties),
        "ma_enrolled_penetration_file": sum(c["ma_enrolled_penetration_file"] for c in counties),
        "original_medicare_estimate": sum(c["original_medicare_estimate"] for c in counties),
        "cpsc_published": region_pub,
        "cpsc_suppressed_cells": sum(c["cpsc_suppressed_cells"] for c in counties),
    }
    plan_rows = sorted((p for p in plans.values() if p["published_total"] or p["suppressed_counties"]),
                       key=lambda p: (p["contract_id"], p["plan_id"]))
    for p in plan_rows:
        p["by_county"] = dict(sorted(p["by_county"].items()))
        p["suppressed_counties"] = sorted(p["suppressed_counties"])
    return {
        "about": ("Medicare Advantage enrollment (CMS monthly contract/plan/state/county file, December 2026) "
                  "for the nine Valley Desk counties, by parent organisation and plan type. Part D-only "
                  "plans (PDPs) are excluded. CMS prints '*' for 1-10 enrollees; those cells are counted in "
                  "suppressed_cells and are not in any total."),
        "as_of": "2026-12",
        "sources": ["cms-cpsc-2026-12", "cms-snp-2026-12", "cms-ma-penetration-2026-12"],
        "product_rule": ("SNP plans take their SNP type from the CMS SNP report (D-SNP, C-SNP, I-SNP); "
                         "other employer-only plans are 'Employer group' + type; otherwise HMO (HMO/HMOPOS), "
                         "PPO (Local PPO), Regional PPO, PFFS, MSA, Cost or PACE."),
        "region_totals": totals,
        "organization_types": dict(sorted((k, v) for k, v in org_types.items())),
        "products": dict(sorted(products.items())),
        "counties": counties,
        "parents": parents,
        "groups": groups,
        "plans": plan_rows,
    }


def share(n, d):
    return "%.4f" % (n / d) if d else None


# ---------------------------------------------------------------- Medicaid

SE_COLUMNS = [("42", "United"), ("45", "Jefferson Health Plans EverWell"), ("47", "Keystone"),
              ("3D", "Geisinger"), ("3E", "UPMC")]
SE_SHARE_LABELS = {"United": "United", "Jefferson Health Plans EverWell": "Jefferson HPE",
                   "Keystone": "Keystone", "Geisinger": "Geisinger", "UPMC": "UPMC"}


def parse_pa_southeast(sorted_text, plain_text):
    """County rows of the HealthChoices Southeast table: 5 MCO columns and TOTAL."""
    block = sorted_text.split("SOUTHEAST", 1)[1].split("SOUTHWEST", 1)[0]
    # Column order from the unsorted header text: codes must appear in this order.
    header = plain_text.split("SOUTHEAST", 1)[1].split("TOTAL", 1)[0]
    positions = [header.find(code + " " + label.split()[0]) for code, label in SE_COLUMNS]
    if min(positions) < 0 or positions != sorted(positions):
        raise ValueError("Southeast header order changed")
    rows, total = {}, None
    for line in block.splitlines():
        m = re.match(r"\s*([0-9]{2}) (Bucks|Chester|Delaware|Montgomery|Philadelphia)\s+(.*)$", line)
        if m:
            nums = [parse_count(x) for x in m.group(3).split()]
            if len(nums) != 6 or sum(nums[:5]) != nums[5]:
                raise ValueError("Southeast row does not add up: " + line)
            rows[m.group(2)] = nums
        elif re.match(r"\s*TOTAL\s", line):
            total = [parse_count(x) for x in line.split()[1:]]
    if len(rows) != 5 or total is None:
        raise ValueError("Southeast table incomplete")
    for j in range(6):
        if sum(r[j] for r in rows.values()) != total[j]:
            raise ValueError("Southeast column total mismatch")
    return rows, total


def parse_named_rows(text, names, width):
    """Lines that start with one of the names and carry `width` counts."""
    out = {}
    for line in text.splitlines():
        s = line.strip()
        for name in names:
            if s.startswith(name + " ") and name not in out:
                nums = numbers_after(s, name)
                if len(nums) == width:
                    out[name] = nums
    return out


def build_medicaid(data):
    # Pennsylvania HealthChoices physical health, Southeast zone, October 2026.
    pa_blob = data["pa-dhs-healthchoices-enrollment-2026-10"]
    sorted_pages = pdf_pages(pa_blob, sort=True)
    plain_pages = pdf_pages(pa_blob, sort=False)
    page = next(i for i, t in enumerate(plain_pages)
                if "ENROLLMENT BY PLAN AND BY COUNTY" in t and "SOUTHEAST" in t)
    rows, total = parse_pa_southeast(sorted_pages[page], plain_pages[page])
    share_page = next(t for t in plain_pages if "MARKET SHARE BY ZONE AND BY PLAN" in t)
    flat = " ".join(share_page.split())
    for j, (_, label) in enumerate(SE_COLUMNS):
        if "%s %s " % (SE_SHARE_LABELS[label], format(total[j], ",")) not in flat + " ":
            raise ValueError("Southeast total for %s not confirmed by the market share page" % label)
    statewide = re.search(r"Total Enrollment = ([0-9,]+)", " ".join(plain_pages[page + 3].split()))
    se_mcos = []
    for j, (code, label) in enumerate(SE_COLUMNS):
        se_mcos.append({
            "mco": label, "plan_code": code,
            "by_county": {FIPS_BY_NAME[("PA", c)]: rows[c][j] for c in sorted(rows)},
            "total": total[j], "share_of_zone": share(total[j], total[5])})
    se_counties = [{"fips": FIPS_BY_NAME[("PA", c)], "county": c, "total": rows[c][5]} for c in sorted(rows)]

    # Pennsylvania Community HealthChoices, unique participants July-September 2026.
    chc_text = "\n".join(pdf_pages(data["pa-dhs-chc-life-act54-2026-q3"], sort=True))
    chc_block = chc_text.split("LIFE Enrollment", 1)[0]
    all_names = re.findall(r"^\s*([A-Z][A-Za-z]+)\s+[0-9,]+\s*$", chc_block, re.M)
    chc_rows = parse_named_rows(chc_block, all_names + ["Grand Total"], 1)
    chc_sum = sum(v[0] for k, v in chc_rows.items() if k != "Grand Total")
    if len(chc_rows) != 68 or chc_sum != chc_rows["Grand Total"][0]:
        raise ValueError("CHC county table does not add up (%d rows)" % len(chc_rows))
    life_block = chc_text.split("LIFE Enrollment", 1)[1].split("ACT 54", 1)[0]
    life = {}
    for line in life_block.splitlines():
        m = re.match(r"\s*(Bucks|Chester|Delaware|Montgomery|Philadelphia)\s+([0-9,]+|\*\*\*)\s*$", line)
        if m:
            life[m.group(1)] = parse_count(m.group(2))
    chc_counties = [{"fips": FIPS_BY_NAME[("PA", c)], "county": c, "chc_participants": chc_rows[c][0],
                     "life_participants": life.get(c)}
                    for c in ("Bucks", "Chester", "Delaware", "Montgomery", "Philadelphia")]

    # New Jersey FamilyCare, November 2026, by county and eligibility group.
    nj_pages = pdf_pages(data["nj-dmahs-enrollment-2026-11"], sort=True)
    nj_names = ["Burlington", "Camden", "Gloucester", "Mercer", "Total"]
    groups = {}
    for title, width, key in (("Non-ABD Children", 7, "children"), ("Non-ABD Adults", 4, "adults"),
                              ("ABD Eligibles", 4, "aged_blind_disabled")):
        text = next(t for t in nj_pages if title in t and "County" in t)
        got = parse_named_rows(text, nj_names, width)
        for name, nums in got.items():
            if sum(nums[:-1]) != nums[-1]:
                raise ValueError("NJ row does not add up: %s %s" % (title, name))
        groups[key] = {n: got[n][-1] for n in nj_names}
    grand = parse_named_rows(nj_pages[0], ["Total"], 3)["Total"][2]
    if sum(groups[k]["Total"] for k in groups) != grand:
        raise ValueError("NJ statewide groups do not add to the summary total")
    nj_counties = []
    for name in nj_names[:-1]:
        row = {k: groups[k][name] for k in groups}
        nj_counties.append({"fips": FIPS_BY_NAME[("NJ", name)], "county": name, **row,
                            "total": sum(row.values())})

    # CMS 2024 managed care enrollment by plan, Pennsylvania and New Jersey.
    text = data["cms-medicaid-managed-care-by-plan-2024"].decode("utf-8-sig")
    plans = []
    for r in csv.DictReader(io.StringIO(text)):
        if r["Year"].strip() != "2024" or r["State"].strip() not in ("Pennsylvania", "New Jersey"):
            continue
        program = r["Program Name"].strip()
        if re.search(r"Transportation|Autism", program):
            continue
        plans.append({
            "state": "PA" if r["State"].strip() == "Pennsylvania" else "NJ",
            "program": program, "plan": r["Plan Name"].strip(),
            "region": r["Geographic Region"].strip(),
            "parent_organization": r["Parent Organization"].strip(),
            "medicaid_only": count_or_text(r["Medicaid-Only Enrollment "]),
            "dual": count_or_text(r["Dual Enrollment"]),
            "total": count_or_text(r["Total Enrollment"])})
    plans.sort(key=lambda p: (p["state"], p["program"], p["plan"], p["region"]))

    return {
        "about": ("Medicaid managed care enrollment for the nine Valley Desk counties: Pennsylvania "
                  "HealthChoices Southeast by MCO and county, Community HealthChoices and LIFE by county, "
                  "NJ FamilyCare by county and eligibility group, and CMS's July 2024 plan-level counts "
                  "for both states. NJ does not publish FamilyCare enrollment by plan and county."),
        "sources": ["pa-dhs-healthchoices-enrollment-2026-10", "pa-dhs-chc-life-act54-2026-q3",
                    "nj-dmahs-enrollment-2026-11", "cms-medicaid-managed-care-by-plan-2024"],
        "pa_healthchoices_southeast": {
            "as_of": "2026-10", "program": "HealthChoices Physical Health, mandatory (DHS monthly report)",
            "zone_total": total[5],
            "pa_statewide_total": parse_count(statewide.group(1)) if statewide else None,
            "mcos": se_mcos, "counties": se_counties,
            "note": "Health Partners Plans became Jefferson Health Plans EverWell on 2026-06-01."},
        "pa_community_healthchoices": {
            "as_of": "2026-07/2026-09", "counties": chc_counties,
            "pa_statewide_total": chc_rows["Grand Total"][0],
            "note": ("Unique participants in the quarter. No public CHC count by MCO and county; "
                     "plan totals are in cms_2024_plans (Keystone First, Pennsylvania Health & Wellness "
                     "and UPMC Community HealthChoices serve the southeast). LIFE counts of 1-10 are "
                     "suppressed (null).")},
        "nj_familycare": {
            "as_of": "2026-11", "counties": nj_counties, "nj_statewide_total": grand,
            "note": ("All NJ FamilyCare enrollees, managed care and fee-for-service. Plan shares are only "
                     "published statewide (cms_2024_plans).")},
        "cms_2024_plans": {"as_of": "2024-07-01", "rows": plans,
                           "note": ("Plan totals are statewide or for the plan's listed region, not the "
                                    "nine counties. Enrollees can be in more than one programme; do not "
                                    "add across programmes.")},
    }


def count_or_text(text):
    text = (text or "").strip()
    if re.fullmatch(r"[0-9,]+", text):
        return int(text.replace(",", ""))
    return None if text in ("", "--") else text


# ---------------------------------------------------------------- commercial

class _Tables(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables, self.row, self.cell, self.heading, self.headings = [], None, None, None, []

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.tables.append({"heading": self.headings[-1] if self.headings else "", "rows": []})
        elif tag == "tr" and self.tables:
            self.row = []
        elif tag in ("td", "th") and self.row is not None:
            self.cell = ""
        elif tag in ("h2", "h3", "h4"):
            self.heading = ""

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self.cell is not None:
            self.row.append(" ".join(self.cell.replace("​", "").split()))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.tables[-1]["rows"].append(self.row)
            self.row = None
        elif tag in ("h2", "h3", "h4") and self.heading is not None:
            self.headings.append(" ".join(self.heading.replace("​", "").split()))
            self.heading = None

    def handle_data(self, d):
        if self.cell is not None:
            self.cell += d
        if self.heading is not None:
            self.heading += d


def parse_pid_shares(html_text):
    p = _Tables()
    p.feed(html_text)
    out = {}
    for t in p.tables:
        head = t["rows"][0] if t["rows"] else []
        if "2026 Market Share" not in head:
            continue
        market = ("individual" if "Individual" in t["heading"]
                  else "small_group" if "Small Group" in t["heading"] else None)
        if market is None or market in out:
            raise ValueError("unexpected PID table: " + t["heading"])
        idx = head.index("2026 Market Share")
        rows = []
        for r in t["rows"][1:]:
            rows.append({"company": r[0], "share_pct": parse_percent(r[idx])})
        out[market] = sorted(rows, key=lambda x: x["company"])
    if set(out) != {"individual", "small_group"}:
        raise ValueError("PID market share tables not found")
    return out


NJ_IHC_CARRIERS = ["Ambetter from WellCare of New Jersey", "AmeriHealth HMO and Ins Company",
                   "Horizon Blue Cross Blue Shield of New Jersey", "Oscar Garden State Ins Corporation",
                   "UnitedHealthcare Insurance Company", "Total Individual Market Enrollment"]
NJ_SEH_CARRIERS = ["AmeriHealth HMO", "AmeriHealth Ins Co", "Horizon Health Services",
                   "Oscar Garden State Ins Corp.", "Oxford Health Ins Co", "Oxford Health Plans of NJ",
                   "Total Plans & Covered Lives"]


def parse_nj_ihc_summary(sorted_text):
    """Carrier -> on-exchange, off-exchange and total individual enrollment."""
    lines = [l.strip() for l in sorted_text.splitlines() if l.strip()]
    out = {}
    for i, l in enumerate(lines):
        for name in NJ_IHC_CARRIERS:
            if l.startswith(name):
                on = re.search(r"Get Covered New Jersey Enrollment\s+([0-9,]+)$", lines[i - 1])
                off = re.search(r"Off-Exchange Enrollment\s+([0-9,]+)$", l)
                tot = re.search(r"Total Enrollment\s+([0-9,]+)$", lines[i + 1])
                vals = [parse_count(m.group(1)) for m in (on, off, tot)]
                if vals[0] + vals[1] != vals[2]:
                    raise ValueError("NJ individual row does not add up: " + name)
                out[name] = {"marketplace": vals[0], "off_exchange": vals[1], "total": vals[2]}
    if len(out) != len(NJ_IHC_CARRIERS):
        raise ValueError("NJ individual summary incomplete")
    if sum(v["total"] for k, v in out.items() if k != NJ_IHC_CARRIERS[-1]) != out[NJ_IHC_CARRIERS[-1]]["total"]:
        raise ValueError("NJ individual carriers do not add to the total")
    return out


def parse_nj_seh(sorted_text):
    """Carrier -> covered lives in force, current quarter (last column of the Total block)."""
    block = sorted_text.split("CURRENT QUARTER", 1)[1].split("PREVIOUS QUARTER", 1)[0]
    out = {}
    for line in block.splitlines():
        s = line.strip()
        for name in NJ_SEH_CARRIERS:
            if s.startswith(name + " "):
                last = s.split()[-1]
                out[name] = parse_count(last)
    if len(out) != len(NJ_SEH_CARRIERS):
        raise ValueError("NJ small employer table incomplete")
    if sum(v for k, v in out.items() if k != NJ_SEH_CARRIERS[-1]) != out[NJ_SEH_CARRIERS[-1]]:
        raise ValueError("NJ small employer carriers do not add to the total")
    return out


def parse_nj_off_marketplace_members(plain_text):
    flat = " ".join(plain_text.split("|")) if "|" in plain_text else plain_text
    flat = " ".join(flat.split())
    seg = flat.split("Members/Covered Lives", 1)[1]
    out = {}
    for name in NJ_IHC_CARRIERS[:-1]:
        m = re.search(re.escape(name) + r"\*? ([0-9,]+)", seg)
        out[name] = parse_count(m.group(1))
    last = NJ_IHC_CARRIERS[-2]
    total = parse_count(re.search(re.escape(last) + r"\*? [0-9,]+ Grand Total ([0-9,]+)", seg).group(1))
    if sum(out.values()) != total:
        raise ValueError("NJ off-marketplace members do not add up")
    return out, total


def build_commercial(data):
    pid = parse_pid_shares(data["pa-pid-aca-rate-filings-2027"].decode("utf-8"))
    ihc = parse_nj_ihc_summary(pdf_pages(data["nj-dobi-ihc-marketplace-summary-2026q1"], sort=True)[0])
    off, off_total = parse_nj_off_marketplace_members(pdf_pages(data["nj-dobi-ihc-off-marketplace-2026q1"],
                                                                sort=False)[0])
    seh = parse_nj_seh(pdf_pages(data["nj-dobi-seh-by-carrier-2026q1"], sort=True)[0])
    return {
        "about": ("What state insurance departments publish about commercial market shares. Only the "
                  "ACA-regulated individual and small-group markets are covered, statewide. Large-group "
                  "and self-funded employer plans (most commercial lives) have no public carrier counts "
                  "by state or county in these sources; none were purchased."),
        "pa_aca_market_share_2026": {"source": "pa-pid-aca-rate-filings-2027", "unit": "percent of members",
                                     **pid},
        "nj_individual_2026q1": {
            "source": "nj-dobi-ihc-marketplace-summary-2026q1",
            "carriers": {k: v for k, v in sorted(ihc.items()) if k != NJ_IHC_CARRIERS[-1]},
            "total": ihc[NJ_IHC_CARRIERS[-1]],
            "off_exchange_members_corrected": {"source": "nj-dobi-ihc-off-marketplace-2026q1",
                                               "carriers": dict(sorted(off.items())), "total": off_total},
            "note": ("The summary's off-exchange counts predate DOBI's October 2026 correction to Horizon "
                     "(55,296 in the summary; 44,228 corrected).")},
        "nj_small_employer_2026q1": {"source": "nj-dobi-seh-by-carrier-2026q1", "unit": "covered lives",
                                     "carriers": {k: v for k, v in sorted(seh.items()) if k != NJ_SEH_CARRIERS[-1]},
                                     "total": seh[NJ_SEH_CARRIERS[-1]]},
    }


# ---------------------------------------------------------------- payer map

def build_payer_map(ma, medicaid, commercial, ratios_bytes):
    names = Counter()
    files = defaultdict(set)
    aggregated = 0
    for line in ratios_bytes.decode("utf-8").splitlines():
        r = json.loads(line)
        if r["kind"] != "negotiated":
            continue
        if r["payer"] == AGGREGATE_PAYER:  # look-up-only files name a plan type, not an insurer
            aggregated += 1
            continue
        key = (r["payer"], r["plan"], r["plan_type"])
        names[key] += 1
        files[key].add(r["file"])

    parents = {p["parent_organization"]: p for p in ma["parents"]}
    se = {m["mco"]: m for m in medicaid["pa_healthchoices_southeast"]["mcos"]}
    cms_plans = {(p["state"], p["plan"]): p for p in medicaid["cms_2024_plans"]["rows"]}
    pa_comm = {r["company"] for m in ("individual", "small_group")
               for r in commercial["pa_aca_market_share_2026"][m]}
    nj_comm = set(commercial["nj_individual_2026q1"]["carriers"]) | set(commercial["nj_small_employer_2026q1"]["carriers"])
    original = ma["region_totals"]["original_medicare_estimate"]

    entries = []
    for (payer, plan, ptype), n in names.items():
        e = map_one(payer, plan, ptype, parents, se, cms_plans, pa_comm, nj_comm, original)
        e.update({"payer": payer, "plan": plan, "ratios_plan_type": ptype, "ratio_rows": n,
                  "files": len(files[(payer, plan, ptype)])})
        entries.append(e)
    entries.sort(key=lambda e: (e["payer"] or "", e["plan"] or "", e["ratios_plan_type"] or ""))

    status_rows = Counter()
    status_names = Counter()
    by_line = defaultdict(Counter)
    for e in entries:
        status_rows[e["status"]] += e["ratio_rows"]
        status_names[e["status"]] += 1
        by_line[e["line"]][e["status"]] += e["ratio_rows"]
    total_rows = sum(status_rows.values())
    unclear = sorted(({"payer": e["payer"], "plan": e["plan"], "ratio_rows": e["ratio_rows"], "reason": e["reason"]}
                      for e in entries if e["status"] == "unclear"),
                     key=lambda x: (-x["ratio_rows"], x["payer"] or "", x["plan"] or ""))
    return {
        "about": ("Each distinct payer, plan and plan_type among the negotiated rows of "
                  "drugs/hospital-drug-ratios.jsonl, mapped to a public enrollment group where the name makes "
                  "the match clear. A match compares names only. It does not identify the people covered by a "
                  "specific contract. 'clear' links an insurer and a coverage line to a public comparison group. "
                  "'no_public_enrollment' means these sources have no suitable comparison group. 'unclear' "
                  "includes filed names without a supported product. HMO or PPO alone does not identify one. "
                  "Self-pay, charity, unadjusted-charge, Medigap, military, VA and other federal program lines (ratio plan group "
                  "'self_pay_supplemental') get line 'self_pay_supplemental': they are not negotiated plan "
                  "contracts and are left out of negotiated medians."),
        "ratios_sha256": hashlib.sha256(ratios_bytes).hexdigest(),
        "summary": {
            "names": len(entries), "negotiated_rows": total_rows, "lookup_only_aggregate_rows": aggregated,
            "names_by_status": dict(sorted(status_names.items())),
            "rows_by_status": dict(sorted(status_rows.items())),
            "row_share_by_status": {k: share(v, total_rows) for k, v in sorted(status_rows.items())},
            "rows_by_line_and_status": {k: dict(sorted(v.items())) for k, v in sorted(by_line.items())},
            "line_differs_from_ratios_plan_type": sum(1 for e in entries if e["line_differs_from_ratios"]),
        },
        "unclear": unclear,
        "commercial_public_data": commercial,
        "names": entries,
    }


def line_differs(line, payer, plan, ptype, ratios_group):
    """The map's line of business puts the name in another plan group than the ratio file does.

    'unknown' is a plan type that no text states, so there is nothing to differ from. Line 'other' means the map
    has no line for the insurer (transplant, correctional and behavioral networks): the ratio group stands only
    where the payer or plan text itself states that plan type."""
    if ratios_group == "unknown":
        return False
    if rules.ratios_group_for(line) == ratios_group:
        return False
    if line == "other":
        return rules.stated_type(payer, plan)[0] != (ptype or "other")
    return True


def map_one(payer, plan, ptype, parents, se, cms_plans, pa_comm, nj_comm, original_medicare):
    pid = rules.payer_id(payer, plan)
    line = rules.line_of_business(pid, payer, plan, ptype)
    text = rules.norm(payer) + " | " + rules.norm(plan)
    ratios_group = rules.RATIOS_PLAN_GROUPS[ptype or "other"]
    out = {"payer_id": pid, "line": line, "ratios_plan_group": ratios_group,
           "line_differs_from_ratios": line_differs(line, payer, plan, ptype, ratios_group),
           "status": "unclear", "group": None, "reason": None}

    def clear(group, reason=None):
        out.update(status="clear", group=group, reason=reason)
        return out

    def no_public(reason):
        out.update(status="no_public_enrollment", reason=reason)
        return out

    def unclear(reason):
        out.update(status="unclear", reason=reason)
        return out

    if line == rules.SELF_PAY_SUPPLEMENTAL:
        return no_public(rules.SELF_PAY_SUPPLEMENTAL_REASONS[ptype])
    if pid is None:
        if re.fullmatch(r"[a-z]+ \| [a-z]+", text):
            return unclear("Payer and plan look like one name split in two; not matched")
        return unclear("Name does not identify an insurer")
    if pid == "blue-plan-out-of-area" and rules.stated_type(payer, plan)[0] is None:
        # The same words ("HMO/PPO") are unclear under Independence, so another state's Blue plan is no clearer.
        return unclear("Another state's Blue plan; the filed name does not identify which type of coverage the rate applies to")
    if pid in rules.NO_PUBLIC_ENROLLMENT:
        return no_public(rules.NO_PUBLIC_ENROLLMENT[pid])
    if line == "other":
        return unclear("The filed name does not identify which type of coverage the rate applies to")
    if pid == "blue-plan-unspecified":
        return unclear("Blue Cross or Blue Shield plan not otherwise identified (often out-of-area BlueCard)")

    if line == "medicare_ffs":
        return clear({"source": "ma-enrollment", "key": "original_medicare_estimate",
                      "region_count": original_medicare})
    if line in ("medicare_advantage", "pace"):
        if pid in ("medicare-generic", "pace-other"):
            return unclear("Generic Medicare Advantage or PACE label; insurer not named")
        if pid == "todays-options":
            return unclear("Today's Options was a Medicare Advantage private fee-for-service plan (source from about 2007); "
                           "no enrollment count is matched to it")
        parent = rules.MA_PARENT.get(pid)
        if parent is None:
            return unclear("No Medicare Advantage parent organisation known for this insurer")
        if parent not in parents:
            return no_public("Parent organisation has no published MA enrollment in the nine counties")
        note = None
        if pid == "cigna":
            note = "Cigna's Medicare Advantage plans (HealthSpring) report Health Care Service Corporation as parent"
        if pid == "amerihealth-caritas":
            note = "Keystone First VIP Choice is VISTA Health Plan (H4227), parent Independence Health Group"
        if re.search(r"dual|total care|assure premier|vip", text):
            note = (note + "; " if note else "") + "dual-eligible plan (D-SNP); see the D-SNP product row"
        return clear({"source": "ma-enrollment", "key": parent,
                      "region_count": parents[parent]["published_total"]}, note)

    if line == "medicaid":
        if pid == "medicaid-generic":
            return unclear("Generic Medicaid label; plan not named")
        if re.search(r"\bchip\b", text) and not re.search(r"medicaid|medical assistance|\bcaid\b", text):
            return no_public("CHIP: Pennsylvania publishes CHIP counts by county but not by insurer")
        state = rules.state_hint(payer, plan)
        is_chc = bool(re.search(r"\bchc\b|community healthchoices", text))
        if pid == "centene" and re.search(r"pa health|pennsylvania health", text):
            state, is_chc = "PA", True
        if pid == "centene" and re.search(r"fidelis|wellcare", text):
            state = "NJ"
        if pid in ("horizon", "elevance"):
            state = "NJ"
        if pid in ("amerihealth-caritas", "jefferson-health-plans", "geisinger", "upmc"):
            state = "PA"
        if state == "PA" and is_chc and pid in rules.PA_CHC_PLAN:
            name = rules.PA_CHC_PLAN[pid]
            row = cms_plans.get(("PA", name))
            return clear({"source": "medicaid-enrollment", "key": "pa_community_healthchoices:" + name,
                          "statewide_2024": row["total"] if row else None})
        if pid in rules.PA_BEHAVIORAL_PLAN:
            name = rules.PA_BEHAVIORAL_PLAN[pid]
            row = cms_plans.get(("PA", name))
            return clear({"source": "medicaid-enrollment", "key": "pa_behavioral_healthchoices:" + name,
                          "county_2024": row["total"] if row else None})
        if state == "PA" and pid in rules.PA_SE_MCO:
            mco = rules.PA_SE_MCO[pid]
            return clear({"source": "medicaid-enrollment", "key": "pa_healthchoices_southeast:" + mco,
                          "region_count": se[mco]["total"]})
        if state == "NJ" and pid in rules.NJ_FC_PLAN:
            name = rules.NJ_FC_PLAN[pid]
            row = cms_plans.get(("NJ", name))
            return clear({"source": "medicaid-enrollment", "key": "nj_familycare:" + name,
                          "statewide_2024": row["total"] if row else None})
        if state is None and pid == "aetna":
            return unclear("Aetna Better Health has no PA HealthChoices plan in the October 2026 or July 2024 "
                           "counts, so this is NJ FamilyCare or PA CHIP; the name does not say which")
        if state is None and pid in rules.NJ_FC_PLAN:
            return unclear("Insurer runs Medicaid plans in both states; the name does not say which")
        return unclear("No Medicaid managed care plan for this insurer in the region's public counts")

    if line == "commercial":
        if "gateway" in text:
            return unclear("Gateway Health (now Highmark Wholecare) sells Medicare and Medicaid plans; "
                           "line of business not named")
        pa = [c for c in rules.PA_COMMERCIAL.get(pid, []) if c in pa_comm]
        nj = [c for c in rules.NJ_COMMERCIAL.get(pid, []) if c in nj_comm]
        if pa or nj:
            return clear({"source": "payer-map:commercial_public_data", "pa_companies": sorted(set(pa)),
                          "nj_carriers": sorted(set(nj))},
                         "ACA individual and small-group shares only; large-group and self-funded lives are not public")
        return no_public("No public commercial enrollment for this insurer in PA or NJ state reports "
                         "(large-group and self-funded business is not published)")
    return unclear("Line of business not identified")


# ---------------------------------------------------------------- main

def dumps(obj):
    return json.dumps(obj, sort_keys=True, indent=1, ensure_ascii=False) + "\n"


def build():
    _, data = load_sources()
    ma = build_ma(data)
    medicaid = build_medicaid(data)
    commercial = build_commercial(data)
    payer_map = build_payer_map(ma, medicaid, commercial, RATIOS.read_bytes())
    return {"ma-enrollment.json": dumps(ma), "medicaid-enrollment.json": dumps(medicaid),
            "payer-map.json": dumps(payer_map)}


def main(argv):
    outputs = build()
    if "--check" in argv:
        bad = [n for n, text in outputs.items()
               if not (OUT / n).exists() or (OUT / n).read_text(encoding="utf-8") != text]
        if bad:
            raise SystemExit("out of date: " + ", ".join(sorted(bad)))
        print("check ok: " + ", ".join(sorted(outputs)))
        return
    OUT.mkdir(exist_ok=True)
    for name, text in sorted(outputs.items()):
        (OUT / name).write_text(text, encoding="utf-8")
        print("wrote out/%s (%d bytes)" % (name, len(text.encode("utf-8"))))


if __name__ == "__main__":
    main(sys.argv[1:])
