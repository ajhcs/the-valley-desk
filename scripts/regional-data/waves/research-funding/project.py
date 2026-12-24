#!/usr/bin/env python3
"""Rebuild the research-funding records from the retained raw downloads.

usage: project.py RAW_DIR OUT_DIR

RAW_DIR holds (see README.md):
  reporter-projects-FY<year>-<PA|NJ>.json.gz   NIH RePORTER project search, one file per fiscal year and state
  herd/nsf27308-tab006.xlsx, nsf26304-tab006.xlsx   NSF NCSES HERD Table 6 (FY2022-25 and FY2021-24 editions)
  usaspending-assistance.json.gz                USAspending assistance obligations by awarding sub-agency
  pubmed-links.json                            PubMed title/date for the linked PMIDs (optional)
OUT_DIR receives records.jsonl and one records-<source_id>.jsonl per award year.

Standard library only. A RePORTER organisation is accepted only when its organisation id (IPF code)
and UEI are in the reviewed table below; an unlisted organisation is never matched by name.
"""
import gzip
import json
import re
import sys
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from xml.etree import ElementTree

HERE = Path(__file__).resolve().parent
INSTITUTIONS = HERE.parents[3] / "src/content/public-directory-institutions.json"
REPORTER_URL = "https://reporter.nih.gov/project-details/{}"

# RePORTER organisation id (IPF code) -> (directory institution id, UEI RePORTER publishes for it, review note)
ORGS = {
    "6463801": ("upenn", {"GM1XX56LEP58", "Z75RRBRSNRW4"}, "University of Pennsylvania incl. Perelman School; Penn Medicine has no RePORTER organisation"),
    "1499101": ("chop", {"G7MQPLSUX1L4"}, ""),
    "8240301": ("temple-university", {"QD4MGHFDJKU1"}, "Temple University incl. Lewis Katz School of Medicine"),
    "4050801": ("thomas-jefferson-university", {"R8JEVL4ULGB7"}, "Thomas Jefferson University incl. Sidney Kimmel Medical College"),
    "2205901": ("drexel", {"XF3XM9642N96"}, ""),
    "6661401": ("princeton-university", {"NJ1YPQXQG7U5"}, ""),
    "9340401": ("wistar", {"DW1XZMGNFBL4"}, ""),
    "1190002": ("fox-chase", {"FF1XVJMDYVR1"}, "Research Institute of Fox Chase Cancer Center (Temple Health member, kept apart from Temple University)"),
    "481078": ("philadelphia-va-medical-center", {"SUDELFB4VGM7"}, ""),
    "7603801": ("coriell", {"XQJNZNQZAFP3"}, ""),
    "3873001": ("rowan-university", {"DMDEQP66JL85"}, "Rowan University incl. Cooper Medical School"),
    "10034303": ("rowan-virtua-som", {"R7VKMAJ32JD3"}, ""),
    "8943301": ("villanova-university", {"EYNYSU6L8ZX6"}, ""),
    "1196202": ("rutgers-camden", {"MPJFHQ7SMNH1"}, "Camden campus only; other Rutgers organisations are outside the nine counties"),
    "1380701": ("monell", {"DJCTQA1PR7Q4"}, ""),
    "2970905": ("limr", {"X7Y6RNVA4NR6"}, ""),
    "10005877": ("blumberg-institute", {"NAYCKSJB7F68"}, ""),
    "8166201": ("swarthmore-college", {"KPALJZQMJAX6"}, ""),
    "3228101": ("haverford-college", None, ""),
    "1010801": ("bryn-mawr-college", None, ""),
    "55301": ("salus", None, ""),
    "6501801": ("pcom", None, ""),
    "7862501": ("saint-josephs-university", None, ""),
    "1809715": ("west-chester-university", None, ""),
    "8082601": ("the-college-of-new-jersey", None, ""),
    "6503701": ("university-of-the-sciences", None, ""),
    "15201": ("academy-of-natural-sciences", None, "RePORTER name is The Academy of Natural Sciences of Philadelphia"),
    "9296701": ("wills-eye-hospital", None, "RePORTER name is Wills Eye Health System"),
}
# HERD Table 6 row label -> directory institution id (reviewed one by one)
HERD = {
    "U. Pennsylvania": "upenn",
    "Temple U.": "temple-university",
    "Rowan U.": "rowan-university",
    "Thomas Jefferson U.": "thomas-jefferson-university",
    "Drexel U.": "drexel",
    "Princeton U.": "princeton-university",
    "Villanova U.": "villanova-university",
    "Bryn Mawr C.": "bryn-mawr-college",
    "Haverford C.": "haverford-college",
    "Swarthmore C.": "swarthmore-college",
    "Saint Joseph's U.": "saint-josephs-university",
    "Philadelphia C. of Osteopathic Medicine": "pcom",
    "West Chester U. Pennsylvania": "west-chester-university",
    "C. New Jersey": "the-college-of-new-jersey",
    "Rutgers, State U. New Jersey, Camden": "rutgers-camden",
    "Pennsylvania State U., Abington": "penn-state-abington",
}
FIPS = {"Bucks": "42017", "Chester": "42029", "Delaware": "42045", "Montgomery": "42091", "Philadelphia": "42101",
        "Burlington": "34005", "Camden": "34007", "Gloucester": "34015", "Mercer": "34021"}
AWARD_SOURCES = {2022: "nih-reporter-awards-fy2022", 2023: "nih-reporter-awards-fy2023",
                 2024: "nih-reporter-awards-fy2024", 2025: "nih-reporter-awards",
                 2026: "nih-reporter-awards-fy2026"}
AWARD_FIELDS = (
    "application_id", "core_project_number", "project_number", "fiscal_year", "subproject_id", "is_subproject",
    "counts_toward_totals", "activity_code", "award_type", "agency_code", "administering_ic", "project_title",
    "contact_pi_name", "award_amount_usd", "direct_cost_usd", "indirect_cost_usd", "dollars_basis",
    "award_notice_date", "project_start_date", "project_end_date", "is_active", "recipient_name", "recipient_city",
    "recipient_state", "recipient_primary_uei", "recipient_rePORTER_org_id", "recipient_county_evidence_url",
    "geography_basis",
)
NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def date10(value):
    return value[:10] if value else None


def institution_sites():
    rows = {row["id"]: row for row in json.loads(INSTITUTIONS.read_text(encoding="utf-8"))}
    return rows


def county_of(rows, subject, city):
    """County and evidence URL from the directory site whose place equals the organisation's city."""
    for site in rows[subject]["sites"]:
        if site["place"].lower() == (city or "").lower():
            return FIPS[site["county"]], site["source"]
    raise ValueError(f"{subject}: no directory site in {city!r}")


def load_reporter(raw):
    rows = []
    for path in sorted(raw.glob("reporter-projects-FY*-*.json.gz")):
        with gzip.open(path, "rt", encoding="utf-8") as stream:
            data = json.load(stream)
        if data["total"] != len(data["results"]):
            raise ValueError(f"{path.name}: {data['total']} advertised, {len(data['results'])} held")
        rows.extend(data["results"])
    keys = Counter((r["appl_id"], r["subproject_id"]) for r in rows)
    if any(count > 1 for count in keys.values()):
        raise ValueError("duplicate application rows")
    return rows


def award_records(raw, rows_by_id):
    selected = defaultdict(list)
    seen_org = {}
    for row in load_reporter(raw):
        org = row["organization"]
        code = str(org["org_ipf_code"])
        if code not in ORGS:
            continue
        subject, ueis, _ = ORGS[code]
        have = {u.strip() for u in (org.get("org_ueis") or [])}
        if ueis is not None and not have <= ueis:
            raise ValueError(f"{code}: UEI {have} not in reviewed set {ueis}")
        seen_org.setdefault(code, (org["org_name"], org["org_city"], org["org_state"], sorted(have)))
        county, evidence = county_of(rows_by_id, subject, org["org_city"])
        sub = row["subproject_id"]
        fy = row["fiscal_year"]
        fields = {
            "application_id": row["appl_id"], "core_project_number": row["core_project_num"],
            "project_number": row["project_num"], "fiscal_year": fy, "subproject_id": sub,
            "is_subproject": sub is not None, "counts_toward_totals": sub is None,
            "activity_code": row.get("activity_code") or (row["core_project_num"] or "")[1:3] or None,
            "award_type": row.get("award_type"), "agency_code": row["agency_code"],
            "administering_ic": row["agency_ic_admin"]["code"] if row.get("agency_ic_admin") else None,
            "project_title": row.get("project_title"), "contact_pi_name": row.get("contact_pi_name"),
            "award_amount_usd": row["award_amount"], "direct_cost_usd": row["direct_cost_amt"],
            "indirect_cost_usd": row["indirect_cost_amt"], "dollars_basis": "NIH RePORTER Award Amount",
            "award_notice_date": date10(row["award_notice_date"]), "project_start_date": date10(row["project_start_date"]),
            "project_end_date": date10(row["project_end_date"]), "is_active": row.get("is_active"),
            "recipient_name": org["org_name"], "recipient_city": org["org_city"], "recipient_state": org["org_state"],
            "recipient_primary_uei": (org.get("primary_uei") or (sorted(have)[0] if have else None)),
            "recipient_rePORTER_org_id": int(code), "recipient_county_evidence_url": evidence,
            "geography_basis": "recipient-office-city",
        }
        record = {
            "id": f"research-funding:award:{row['appl_id']}", "source_id": AWARD_SOURCES[fy], "subject_id": subject,
            "subject_type": "institution", "record_type": "research-award",
            "period_start": date10(row["budget_start"]), "period_end": date10(row["budget_end"]),
            "county_fips": county, "status": "reported", "source_record_id": str(row["appl_id"]),
            "source_url": REPORTER_URL.format(row["appl_id"]),
            "source_locator": f"Application ID {row['appl_id']}, fiscal year {fy}"
                              + (f", subproject {sub}" if sub else ""),
            "fields": {k: fields[k] for k in AWARD_FIELDS},
        }
        selected[fy].append(record)
    for fy in selected:
        selected[fy].sort(key=lambda r: r["id"])
    return selected, seen_org


def read_xlsx(path):
    with zipfile.ZipFile(path) as z:
        strings = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ElementTree.fromstring(z.read("xl/sharedStrings.xml"))
            strings = ["".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])) for si in root.findall("m:si", NS)]
        sheet = ElementTree.fromstring(z.read("xl/worksheets/sheet1.xml"))
    for row in sheet.iter("{%s}row" % NS["m"]):
        cells = {}
        for c in row.findall("m:c", NS):
            col = re.match(r"[A-Z]+", c.get("r")).group()
            v = c.find("m:v", NS)
            if v is None:
                continue
            cells[col] = strings[int(v.text)] if c.get("t") == "s" else v.text
        yield int(row.get("r")), cells


HERD_EDITIONS = (
    # file, publication URL, {fiscal year: (total column, federally financed column)}
    ("nsf27308-tab006.xlsx", "https://ncses.nsf.gov/pubs/nsf27308/assets/data-tables/tables/nsf27308-tab006.xlsx",
     {2022: ("C", "K"), 2023: ("E", "M"), 2024: ("G", "O"), 2025: ("I", "Q")}),
    # FY2021 exists only in the previous edition (FY2025 edition starts at FY2022)
    ("nsf26304-tab006.xlsx", "https://ncses.nsf.gov/pubs/nsf26304/assets/data-tables/tables/nsf26304-tab006.xlsx",
     {2021: ("C", "K")}),
)


def herd_records(raw, rows_by_id):
    """FY2021-25 total and federally financed R&D expenditure from HERD Table 6 (thousand dollars).
    FY2022-25 come from the latest edition (the publisher says to use only the latest); FY2021 from the one before."""
    out = []
    for filename, url, years in HERD_EDITIONS:
        found = set()
        for number, cells in read_xlsx(raw / "herd" / filename):
            label = cells.get("A", "")
            if label not in HERD:
                continue
            subject = HERD[label]
            if subject not in rows_by_id:
                raise ValueError(subject)
            if label in found:
                raise ValueError(f"duplicate HERD row {label} in {filename}")
            found.add(label)
            for year, (total_col, fed_col) in years.items():
                total, fed = cells.get(total_col), cells.get(fed_col)
                try:
                    total, fed = int(float(total)), int(float(fed))
                    status = "reported"
                except (TypeError, ValueError):
                    total = fed = None
                    status = "unavailable"
                slug = f"{year}-{subject}"
                out.append({
                    "id": f"research-funding:herd:{slug}", "source_id": "nsf-ncses-herd", "subject_id": subject,
                    "subject_type": "institution", "record_type": "research-expenditures", "period_start": None,
                    "period_end": None, "county_fips": None, "status": status, "source_record_id": slug, "source_url": url,
                    "source_locator": f"Table 6 cells A{number}, {total_col}{number}, {fed_col}{number}, FY{year}",
                    "fields": {
                        "institution_as_reported": label, "institution_fiscal_year": year, "source_unit": "thousand USD",
                        "total_rd_expenditures_thousand_usd": total,
                        "federally_financed_rd_expenditures_thousand_usd": fed,
                        "total_rd_expenditures_usd": total * 1000 if total is not None else None,
                        "federally_financed_rd_expenditures_usd": fed * 1000 if fed is not None else None,
                    },
                })
        missing = set(HERD) - found
        # an institution may be absent from an edition (it did not report that year): say so, never fill it
        if missing:
            print(f"HERD {filename}: no row for {sorted(missing)}")
    ids = [r["id"] for r in out]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate HERD record ids")
    out.sort(key=lambda r: r["id"])
    return out


def usaspending_records(raw, rows_by_id, orgs):
    """Federal grant and cooperative-agreement obligations by awarding sub-agency, per recipient UEI and fiscal year."""
    path = raw / "usaspending-assistance.json.gz"
    if not path.exists():
        return []
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        data = json.load(stream)
    out = []
    for row in data["rows"]:
        ipf, uei, fy = row["ipf"], row["uei"], row["fy"]
        if fy >= 2026:
            continue  # USAspending holds about a tenth of a normal year for FY2026 (no NIH rows yet): left out, see README
        subject, _, _ = ORGS[ipf]
        recipients = row["recipients"]
        if recipients and (len(recipients) != 1 or recipients[0]["uei"] != uei):
            raise ValueError(f"{ipf} {uei} FY{fy}: USAspending recipient does not match the UEI: {recipients}")
        if not recipients:
            if row["subagencies"]:
                raise ValueError(f"{ipf} {uei} FY{fy}: sub-agencies without a recipient")
            continue
        _, city, _, _ = orgs[ipf]
        county, evidence = county_of(rows_by_id, subject, city)
        merged = {}
        for agency in row["subagencies"]:  # USAspending can list one sub-agency twice (e.g. IMLS): add them
            key = agency["code"] or agency["name"]
            if key in merged:
                merged[key] = {**merged[key], "amount": merged[key]["amount"] + agency["amount"]}
            else:
                merged[key] = dict(agency)
        for agency in merged.values():
            label = agency["code"] or agency["name"]
            code = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")
            slug = f"{fy}-{subject}-{uei.lower()}-{code}"
            nih = agency["code"] == "NIH"
            code_text = agency["code"]
            out.append({
                "id": f"research-funding:usaspending:{slug}", "source_id": "usaspending-assistance-obligations",
                "subject_id": subject, "subject_type": "institution", "record_type": "federal-assistance-obligations",
                "period_start": f"{fy - 1}-10-01", "period_end": f"{fy}-09-30", "county_fips": county,
                "status": "reported", "source_record_id": slug,
                "source_url": "https://api.usaspending.gov/api/v2/search/spending_by_category/awarding_subagency/",
                "source_locator": f"Recipient UEI {uei} ({recipients[0]['name']}), federal fiscal year {fy}, awarding sub-agency {agency['code'] or agency['name']}",
                "fields": {
                    "fiscal_year": fy, "recipient_uei": uei, "recipient_name_usaspending": recipients[0]["name"],
                    "recipient_rePORTER_org_id": int(ipf), "awarding_agency": agency["agency_name"],
                    "awarding_agency_abbreviation": agency["agency_abbreviation"],
                    "awarding_subagency": agency["name"], "awarding_subagency_code": code_text,
                    "obligations_usd": round(agency["amount"]),
                    "obligations_basis": "Sum of federal action obligations booked in the fiscal year (new awards, increments and deobligations)",
                    "award_types": "Grants and cooperative agreements (assistance types 02, 03, 04, 05); no contracts, loans or direct payments",
                    "overlaps_nih_reporter_awards": nih,
                                        "recipient_county_evidence_url": evidence, "geography_basis": "recipient-office-city",
                },
            })
    out.sort(key=lambda r: r["id"])
    return out


def link_records(raw):
    """The reviewed link and trial records, with PubMed title and publication date added where retained."""
    pubmed = {}
    path = raw / "pubmed-links.json"
    if path.exists():
        pubmed = json.loads(path.read_text(encoding="utf-8"))
    out = []
    with (HERE / "pilot-records.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["source_id"] not in ("nih-reporter-publication-links", "nih-exporter-clinical-study-links"):
                continue
            if row["source_id"] == "nih-reporter-publication-links":
                entry = pubmed.get(row["fields"]["pmid"])
                if entry:
                    row["fields"].update(entry)
            out.append(row)
    return out


def write(path, records):
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        for record in records:
            stream.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")


def main():
    raw, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    institutions = institution_sites()
    awards, orgs = award_records(raw, institutions)
    for fy, source in AWARD_SOURCES.items():
        write(out / f"records-{source}.jsonl", awards[fy])
        print(source, len(awards[fy]))
    rest = link_records(raw) + herd_records(raw, institutions) + usaspending_records(raw, institutions, orgs)
    write(out / "records.jsonl", rest)
    print("records.jsonl", len(rest), dict(Counter(r["source_id"] for r in rest)))
    print(f"organisations used: {len(orgs)}")


if __name__ == "__main__":
    main()
