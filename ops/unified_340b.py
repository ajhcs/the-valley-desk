"""340B part of the Commons unified API loader.

`build(root)` reads the committed 340B wave files under `scripts/regional-data/waves/drug-pricing-340b*`
and the county population file, and returns the precomputed rows that `ops/commons_unified_d1.py` loads:

- entities: the overview (`340b`, ''), the DSH lanes (`340b`, 'dsh') and one card per covered entity
  (`340b-entity`, `facility:<CCN>` for hospitals, `hrsa-340b:<ID>` for others);
- items: the dated ledger (`340b`, '', 'events') and each entity's contracts ('contract-pharmacies');
- aliases, search names for non-hospital entities, and `by_ccn`, the `program_340b` summary for hospital cards.

The overview figures follow the design team's `340b/tools/analyze.py` and its snapshot rules: counts are as of
the OPAIS export date, by-year and monthly series are rebuilt from the current registry, and a contract whose
termination date precedes its begin date is left out of network counts and series.

Contact names, telephone numbers and shipping addresses are not in the wave records and are never added.
"""

import collections
import json
import re
from pathlib import Path

WAVES = Path("scripts/regional-data/waves")
POPULATION = Path("scripts/regional-data/code-meanings/context/population/out/county-population.json")

COUNTIES = {
    "34005": "Burlington", "34007": "Camden", "34015": "Gloucester", "34021": "Mercer",
    "42017": "Bucks", "42029": "Chester", "42045": "Delaware", "42091": "Montgomery", "42101": "Philadelphia",
}
OUTSIDE = "Outside region"
EVENT_KINDS = ("audit", "disclosure", "policy", "remedy")
# Below hospitals (1.0, set by the hospital module): a covered entity ranks by its registration status.
SEARCH_WEIGHTS = {"participating": 0.7, "future": 0.6, "ended": 0.5}
RRC_SCH = ("RRC", "SCH")
DSH_RULES = [
    {"test": "DSH", "applies_to": "Disproportionate share hospitals", "threshold_pct": 11.75, "comparison": "greater than",
     "source_url": "https://www.hrsa.gov/opa/registration/hospital-registration-instructions"},
    {"test": "RRC or SCH", "applies_to": "Rural referral centers and sole community hospitals", "threshold_pct": 8.0,
     "comparison": "at least", "source_url": "https://www.hrsa.gov/opa/registration/hospital-registration-instructions"},
]
DSH_CAP_PCT = 12.0
NEAR_LOW, NEAR_HIGH = 7.5, 12.5
CAUTION = [
    "340B ceiling prices are confidential by statute. Nothing here shows what a covered entity paid for a drug.",
    "By-year and monthly series are rebuilt from the current OPAIS registry. A registration shows only its latest start, "
    "so a re-registered site counts once, and entities OPAIS dropped from its export are missing.",
    "The overview's contracts_active, contracts_ended and contracts_future count all records by date status. "
    "The contract_network counts and the series exclude records whose end precedes their start. "
    "These records stay in the list marked dates_out_of_order. Equal dates count as a start and an end, with no active days.",
    "Regional contracts follow the registration county. Outside contracts count outside registrations at regional pharmacies. "
    "Earlier years can be incomplete. Zeros before the first recorded end mean no ends appear in the export.",
    "A Medicaid Exclusion File listing is a fee-for-service carve-in listing for a quarter. An absent listing does not "
    "establish a carve-out or a managed-care designation.",
    "A DSH percentage is one eligibility test; ownership and classification also count.",
    "A missing audit carries no compliance inference.",
    "The Medicare remedy is a one-time published amount, and a published $0 is a payment result. System-reported "
    "disclosure amounts can overlap it; never add them together.",
    "The registry alone cannot tie a contract change to a policy.",
]


# ---------------------------------------------------------------- reading

def _jsonl(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def _read(root):
    waves = Path(root) / WAVES
    base = waves / "drug-pricing-340b"
    outside_hospitals = _jsonl(base / "records-hrsa-340b-outside-hospitals.jsonl")
    data = {
        "reg": _jsonl(base / "records.jsonl"),
        "con": _jsonl(base / "records-hrsa-340b-hospitals.jsonl") + _jsonl(base / "records-hrsa-340b-other-entities.jsonl"),
        # Six outside hospitals keep all their contracts in a file of their own; here only those at a pharmacy in the region count.
        "out": _jsonl(base / "records-hrsa-340b-outside-entities.jsonl") + [
            r for r in outside_hospitals
            if r["record_type"] == "340b-contract-pharmacy" and r["county_fips"]],
        # The same six hospitals with every registration and contract: their cards (D063).
        "out_reg": [r for r in outside_hospitals if r["record_type"] == "340b-registration"],
        "out_con": [r for r in outside_hospitals if r["record_type"] == "340b-contract-pharmacy"],
        "prior": _jsonl(base / "records-hrsa-340b-prior-participation.jsonl"),
        "parents": _jsonl(base / "records-hrsa-340b-pharmacy-parents.jsonl"),
        "closed": _jsonl(base / "records-hrsa-340b-pharmacy-status.jsonl"),
        "rev": _jsonl(waves / "drug-pricing-340b-reviews" / "records.jsonl"),
        "dsh": _jsonl(waves / "drug-pricing-340b-dsh" / "records.jsonl"),
        "int": _jsonl(waves / "drug-pricing-340b-integrity" / "records.jsonl"),
        "rem": _jsonl(waves / "drug-pricing-340b-remedy" / "records.jsonl"),
        "dis": _jsonl(waves / "drug-pricing-340b-disclosures" / "records.jsonl"),
        "pol": _jsonl(waves / "drug-pricing-340b-policy" / "records.jsonl"),
    }
    data["source_meta"] = {}
    for wave in sorted(waves.glob("drug-pricing-340b*")):
        path = wave / "sources.json"
        if path.is_file():
            for source in json.loads(path.read_text(encoding="utf-8")):
                data["source_meta"][source["source_id"]] = source
    population = json.loads((Path(root) / POPULATION).read_text(encoding="utf-8"))
    data["pop"] = {c["fips"]: c["acs_2020_2024"]["total_population"]["value"] for c in population["counties"]}
    return data


def _track(record):
    return record["id"].split(":", 1)[0]


# ---------------------------------------------------------------- small rules

def _valid(contract):
    f = contract["fields"]
    return not (f["termination_date"] and f["termination_date"] < f["begin_date"])


def _reg_status(fields, as_of):
    if fields["participating"]:
        return "participating"
    if (fields["participating_start_date"] or "") > as_of:
        return "future"
    return "ended"


def _entity_status(regs, as_of):
    if not regs:
        return "none"
    statuses = {_reg_status(r["fields"], as_of) for r in regs}
    for status in ("participating", "future"):
        if status in statuses:
            return status
    return "ended"


def _months(first, last):
    y, m = int(first[:4]), int(first[5:7])
    out = []
    while f"{y:04d}-{m:02d}" <= last:
        out.append(f"{y:04d}-{m:02d}")
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def _active_series(rows, first, last):
    """Active contracts on the first of each month, from `first` through `last` (YYYY-MM)."""
    spans = [(c["fields"]["begin_date"], c["fields"]["termination_date"]) for c in rows]
    series = []
    for month in _months(first, last):
        day = month + "-01"
        series.append([month, sum(1 for b, t in spans if b <= day and (not t or t > day))])
    return series


def _change_points(series):
    out, last = [], None
    for month, value in series:
        if value != last:
            out.append([month, value])
            last = value
    return out


def chain_name(name):
    """The design's chain grouping: the reported pharmacy name before a comma or ' DBA'."""
    return (name or "").split(",")[0].split(" DBA")[0].strip()


def _slug(text):
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-") or "unnamed"


def _ranked(counter, limit=None):
    rows = sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0])))
    return [[k, v] for k, v in (rows[:limit] if limit else rows)]


def _round(value):
    return None if value is None else round(value, 2)


MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _when(date):
    """2026-12-23 as 'Dec 23, 2026' (a publisher's date, never a load date)."""
    y, m, d = (date or "").split("-")
    return f"{MONTHS[int(m) - 1]} {int(d)}, {y}"


def _company_key(filed):
    """The reviewed table's key for a filed pharmacy name (scripts/.../pharmacy_parents.py)."""
    chain = re.sub(r"\s+", " ", (filed or "").split(",")[0].split(" DBA")[0].strip().upper().rstrip("."))
    return re.sub(r"[^A-Z0-9 ]", "", chain).strip() or chain


def _parent_lookup(rows):
    """Filed company name -> parent company, only where the reviewed table found one."""
    return {r["fields"]["company_name_as_filed"]: r["fields"]["parent_company"] for r in rows if r["fields"].get("parent_company")}


def _company(fields, parents):
    """(company used for grouping, parent or None, filed chain name): the parent when reviewed, else the filed name."""
    filed = chain_name(fields["pharmacy_name_as_reported"])
    parent = parents.get(_company_key(fields["pharmacy_name_as_reported"]))
    return (parent or filed, parent, filed)


def _closed_view(r):
    f = r["fields"]
    return {
        "register_status": f["register_status"],
        "store_status": f["store_status"],
        "reports": [{"publisher": b["publisher"], "published": b["published"], "url": b["url"]} for b in f["store_status_basis"]],
    }


# ---------------------------------------------------------------- contract networks

def _contract_counts(rows):
    """Use the same date rule for entity, county and regional networks."""
    status = collections.Counter(c["fields"]["contract_status"] for c in rows if _valid(c))
    total = sum(status.values())
    return {"active": status["active"], "ended": status["ended"], "future": status["future"],
            "total": total, "dates_out_of_order": len(rows) - total}


def _network(rows, as_of, parents=None, closed=None):
    parents, closed = parents or {}, closed or {}
    valid = [c for c in rows if _valid(c)]
    active = [c for c in valid if c["fields"]["contract_status"] == "active"]
    by_county = collections.Counter(c["fields"].get("pharmacy_county_fips") if c["fields"].get("pharmacy_county_fips") in COUNTIES else None
                                    for c in active)
    county_rows = sorted(({"county_fips": k, "county": COUNTIES.get(k, OUTSIDE), "active": v} for k, v in by_county.items()),
                         key=lambda r: (-r["active"], r["county"]))
    chains = collections.Counter(_company(c["fields"], parents)[0] for c in active)
    filed_under = collections.defaultdict(collections.Counter)
    for c in active:
        company, parent, filed = _company(c["fields"], parents)
        if parent:
            filed_under[company][filed] += 1
    top = dict(_ranked(chains, 8))
    last = as_of[:7]
    series = []
    if valid:
        first = min(c["fields"]["begin_date"][:7] for c in valid)
        if first <= last:
            series = _change_points(_active_series(valid, first, last))
    begins = collections.Counter(c["fields"]["begin_date"][:7] for c in valid if c["fields"]["begin_date"] <= as_of)
    ends = collections.Counter(c["fields"]["termination_date"][:7] for c in valid
                               if c["fields"]["termination_date"] and c["fields"]["termination_date"] <= as_of)
    return {
        **_contract_counts(rows),
        "own_county_active": sum(1 for c in active if c["fields"].get("pharmacy_county_fips") == c["county_fips"]),
        "pharmacies_active": len({c["fields"]["pharmacy_id"] for c in active}),
        "by_county": county_rows,
        # Grouped by the reviewed parent company where there is one; the filed names stay beside it.
        "top_chains": _ranked(chains, 8),
        "top_chain_filed_names": {k: [n for n, _ in _ranked(v, 4)] for k, v in sorted(filed_under.items()) if k in top},
        "top_chain_filed_name_count": {k: len(v) for k, v in sorted(filed_under.items()) if k in top},
        "closed_stores_listed": sum(1 for c in active if c["fields"]["contract_id"] in closed),
        "series_monthly": series,
        "begins_by_month": dict(sorted(begins.items())),
        "ends_by_month": dict(sorted(ends.items())),
    }


def _contract_item(c, parents=None, closed=None):
    f = c["fields"]
    body = {
        "pharmacy": f["pharmacy_name_as_reported"],
        "chain": chain_name(f["pharmacy_name_as_reported"]) or None,
        "store": f.get("pharmacy_address_other_line_as_reported"),
        "street": f.get("pharmacy_street_as_reported"),
        "city": f.get("pharmacy_city_as_reported"),
        "state": f.get("pharmacy_state"),
        "zip": f.get("pharmacy_zip"),
        "county_fips": f.get("pharmacy_county_fips"),
        "county": COUNTIES.get(f.get("pharmacy_county_fips")),
        "begin": f["begin_date"],
        "end": f["termination_date"],
        "status": f["contract_status"],
        "id_340b": f["id_340b"],
        "contract_id": f["contract_id"],
        "record_id": c["id"],
    }
    parent = (parents or {}).get(_company_key(f["pharmacy_name_as_reported"]))
    if parent:
        body["parent_company"] = parent
    if f.get("pharmacy_county_match"):
        body["county_match"] = f["pharmacy_county_match"]
    if f.get("registered_outside"):
        body["registered_outside"] = True
    if f.get("cancelled_before_start"):
        body["cancelled_before_start"] = True
    if f["contract_id"] in (closed or {}):
        body["store_closed"] = closed[f["contract_id"]]
    if not _valid(c):
        body["dates_out_of_order"] = True
    if f.get("opais_absent_since_export"):
        body["no_longer_in_opais_since"] = f["opais_absent_since_export"]
    key = f"{f['contract_status']}:{_slug(f['pharmacy_name_as_reported'])}:{c['id']}"
    return key, body


# ---------------------------------------------------------------- per-entity pieces

def _registration(r, as_of):
    f = r["fields"]
    row = {
        "id_340b": f["id_340b"],
        "type": f["entity_type"],
        "status": _reg_status(f, as_of),
        "start": f["participating_start_date"],
        "end": f["termination_date"],
        "termination_reason": f["termination_reason"],
        "parent_id_340b": f["parent_id_340b"],
        "site": f["subdivision_as_reported"] or f["facility_name_as_reported"],
        "city": f["city_as_reported"],
        "county_fips": r["county_fips"],
    }
    if f.get("opais_absent_since_export"):
        row["no_longer_in_opais_since"] = f["opais_absent_since_export"]
    return row


def _medicaid(rows):
    """Latest quarter listed (rows ended by quarter start left out) and identifier counts; never contacts."""
    if not rows:
        return None
    listed = [x for x in rows if not x["fields"].get("registration_ended_by_quarter_start")]
    quarters = collections.Counter(x["fields"]["quarter"] for x in listed)
    out = {
        "quarters": dict(sorted(quarters.items())),
        "ended_by_quarter_start": len(rows) - len(listed),
        "latest_quarter": None, "registrations_listed": 0, "npi_count": 0, "medicaid_number_count": 0, "billing_states": [],
    }
    if listed:
        latest = max(quarters)
        now = [x for x in listed if x["fields"]["quarter"] == latest]
        npis, numbers, states = set(), set(), set()
        for x in now:
            for entry in x["fields"].get("billing_entries") or []:
                npis.update(entry.get("npis") or [])
                numbers.update((entry.get("medicaid_billing_state"), n) for n in entry.get("medicaid_provider_numbers") or [])
                if entry.get("medicaid_billing_state"):
                    states.add(entry["medicaid_billing_state"])
        out.update(latest_quarter=latest, registrations_listed=len(now), npi_count=len(npis),
                   medicaid_number_count=len(numbers), billing_states=sorted(states))
    return out


def _audit_row(a, clean=None):
    """One audit. Findings use the one reviewed label list; the published labels and number stay beside it."""
    f = a["fields"]
    c = (clean or {}).get(a["id"])
    return {
        "fiscal_year": f["audit_fiscal_year"],
        "findings": list(c["finding_groups"]) if c else list(f["findings"] or []),
        "findings_as_published": list(f["findings"] or []),
        "published_id_340b": c["id_340b_as_published"] if c else None,
        "matched_registrations": list(c["matched_registrations_in_current_export"]) if c else [],
        "match_note": c["match_note"] if c else None,
        "sanctions": list(f["sanctions"] or []),
        "corrective_action_status": f["corrective_action_status"],
        "closed_on": f.get("audit_closed_on"),
        "audited_340b_ids": list(f.get("audited_340b_ids") or []),
        "name": f["facility_name_as_reported"],
        "record_id": a["id"],
        "source_url": a["source_url"],
    }


def _disclosure_row(d, kinds=None):
    f = d["fields"]
    return {
        "amount_kind": (kinds or {}).get(d["id"]),
        "date": _disclosure_date(d) or None,
        "period_start": d["period_start"],
        "period_end": d["period_end"],
        "kind": f["disclosure_kind"],
        "amount_usd": f["amount_usd"],
        "scope": f["reporting_scope"],
        "name": f["name_as_reported"],
        "summary": f["summary"],
        "record_id": d["id"],
        "source_url": d["source_url"],
    }


def _disclosure_time(d):
    for value, basis in ((d["period_end"], "period end"), (d["fields"].get("document_date"), "document date"),
                         (d["period_start"], "period start")):
        if value:
            return value, basis
    return "", None


def _disclosure_date(d):
    return _disclosure_time(d)[0]


def _dsh_latest(rows):
    """Latest cost report with line 33 for one CCN: the design's rule (county-assigned reports only)."""
    usable = [d for d in rows if d["fields"]["dsh_adjustment_percentage"] is not None and d["county_fips"]]
    if not usable:
        return None
    latest = max(usable, key=lambda d: (d["period_end"], d["id"]))
    f = latest["fields"]
    return {
        "dsh_pct": f["dsh_adjustment_percentage"], "patient_pct": f["dsh_patient_percentage"],
        "period_end": latest["period_end"], "control": f["provider_control_type"],
        "received": f["fiscal_intermediary_receipt_date"], "county_fips": latest["county_fips"],
        "name": f["roster_facility_name"], "record_id": latest["id"],
        "history": sorted([d["period_end"], d["fields"]["dsh_adjustment_percentage"]] for d in usable),
    }


def _cap_view(r):
    f = r["fields"]
    return {
        "adjustment_pct": DSH_CAP_PCT, "patient_pct": f["dsh_patient_percentage"],
        "patient_pct_year_end": f["patient_percentage_year_end"],
        "report_year_ends": list(f["adjustment_at_cap_report_years_end"]),
        "later_reports_without_percentage": list(f["later_reports_without_percentage"]),
    }


def _conflict_view(r):
    f = r["fields"]
    return {
        "register_ids": list(f["register_ids"]),
        "register_reason": list(f["register_reason"]),
        "register_termination_date": list(f["register_termination_date"]),
        "register_last_edit_dates": list(f["register_last_edit_dates"]),
        "cost_reports": [{"year_end": x["year_end"], "adjustment_pct": x["dsh_adjustment_percentage"],
                          "patient_pct": x["dsh_patient_percentage"]} for x in f["cost_reports"]],
        "searched": f["searched"],
    }


def _reviews(rows):
    """The reviewed 340B views (drug-pricing-340b-reviews), by what each one is for."""
    by = collections.defaultdict(list)
    for r in rows:
        by[r["record_type"]].append(r)
    label_map = by["340b-audit-label-map"][0]["fields"]
    grouped = {r["fields"]["disclosure_id"]: r for r in by["340b-disclosure-grouped"]}
    return {
        "clean": {r["fields"]["audit_id"]: r["fields"] for r in by["340b-audit-cleaned"]},
        "label_map": label_map,
        "kinds": {k: r["fields"]["amount_kind"] for k, r in grouped.items()},
        "covers": {k: list(r["fields"]["covers_hospitals"]) for k, r in grouped.items()},
        "cap": {r["fields"]["ccn"]: _cap_view(r) for r in by["340b-dsh-at-cap"]},
        "conflict": {r["fields"]["ccn"] if "ccn" in r["fields"] else r["subject_id"].split(":", 1)[1]: _conflict_view(r)
                     for r in by["340b-dsh-register-conflict"]},
        "conflict_name": {r["subject_id"].split(":", 1)[1]: r["fields"]["hospital"] for r in by["340b-dsh-register-conflict"]},
        "notices": {r["fields"]["notice_id"]: r["fields"] for r in by["340b-manufacturer-notice-dated"]},
        "remedy_summary": by["340b-remedy-summary"][0] if by["340b-remedy-summary"] else None,
        "comparisons": sorted(by["340b-remedy-comparison"], key=lambda r: r["id"]),
    }


def _prior_view(r, as_of):
    f = r["fields"]
    evidence = []
    for e in f["evidence"]:
        item = {"kind": e["kind"], "source_url": e["source"]}
        if "amount_usd" in e:
            item.update(amount_usd=e["amount_usd"], years=e["years"])
        else:
            item.update(audit_fiscal_year=e["audit_fiscal_year"], id_340b=e["id_340b"])
        evidence.append(item)
    return {
        "ccn": f["ccn"], "name": f["facility_name_as_reported"], "county_fips": r["county_fips"],
        "status_label": "Took part earlier; registration not in the current export",
        "export_checked": f["export_checked"], "evidence": evidence,
    }


# ---------------------------------------------------------------- build

def build(root):
    root = Path(root)
    D = _read(root)
    REG, CON, OUT, DSH, INT, REM, DIS, POL = (D[k] for k in ("reg", "con", "out", "dsh", "int", "rem", "dis", "pol"))
    snapshots = {r["fields"]["snapshot_date"] for r in REG}
    if len(snapshots) != 1:
        raise ValueError(f"340B registrations come from {len(snapshots)} exports")
    as_of = snapshots.pop()
    AUD = [x for x in INT if x["record_type"] == "340b-covered-entity-audit"]
    MEF = [x for x in INT if x["record_type"] == "340b-medicaid-carve-in"]
    R = _reviews(D["rev"])
    parent_of = _parent_lookup(D["parents"])
    closed = {r["fields"]["contract_id"]: _closed_view(r) for r in D["closed"]}
    prior = {r["fields"]["ccn"]: _prior_view(r, as_of) for r in D["prior"]}
    not_in_export = f"Not in the export of {_when(as_of)}"
    status_text = lambda ccn: prior[ccn]["status_label"] if ccn in prior else not_in_export

    regs_by = collections.defaultdict(list)
    for r in REG:
        regs_by[r["subject_id"]].append(r)
    entity_of_id = {r["fields"]["id_340b"]: r["subject_id"] for r in REG}
    cons_by = collections.defaultdict(list)
    for c in CON:
        cons_by[c["subject_id"]].append(c)
    # Hospitals registered outside the nine counties keep their registrations and every contract (D063).
    outside_subjects = {r["subject_id"] for r in D["out_reg"]}
    for r in D["out_reg"]:
        regs_by[r["subject_id"]].append(r)
        entity_of_id[r["fields"]["id_340b"]] = r["subject_id"]
    for c in D["out_con"]:
        cons_by[c["subject_id"]].append(c)
    mef_by = collections.defaultdict(list)
    for x in MEF:
        entity = entity_of_id.get(x["fields"]["id_340b"]) or x["subject_id"]
        mef_by[entity].append(x)
    audits_by = collections.defaultdict(list)
    for a in AUD:
        targets = {a["subject_id"]} | {entity_of_id[i] for i in a["fields"].get("regional_340b_ids") or [] if i in entity_of_id}
        for t in targets:
            audits_by[t].append(a)
    remedy_by = {x["subject_id"]: x for x in REM}
    disclosures_by = collections.defaultdict(list)
    for d in DIS:
        for link in d["fields"].get("hospital_links") or []:
            if link.get("facility_id"):
                disclosures_by[link["facility_id"]].append(d)
    dsh_by = collections.defaultdict(list)
    for d in DSH:
        dsh_by["facility:" + d["fields"]["ccn"]].append(d)

    entities, items, aliases, search = [], [], set(), []
    by_ccn = {}
    hospital_index = []

    # ---- covered-entity cards
    for subject in sorted(regs_by):
        regs = sorted(regs_by[subject], key=lambda r: r["fields"]["id_340b"])
        is_hospital = subject.startswith("facility:")
        parents = [r for r in regs if not r["fields"]["parent_id_340b"]]
        head = sorted(parents or regs, key=lambda r: (
            not r["fields"]["participating"], r["fields"]["entity_type"] not in ("DSH", "PED"), r["fields"]["id_340b"]))[0]
        if parents:
            county_fips = head["county_fips"]
        else:
            county_fips = _ranked(collections.Counter(r["county_fips"] for r in regs))[0][0]
        name = head["fields"]["facility_name_as_reported"]
        status = _entity_status(regs, as_of)
        registrations = [_registration(r, as_of) for r in regs]
        sites = collections.Counter(x["status"] for x in registrations)
        network = _network(cons_by.get(subject, []), as_of, parent_of, closed)
        dsh = _dsh_latest(dsh_by.get(subject, [])) if is_hospital else None
        ccn_of = subject.split(":", 1)[1] if is_hospital else None
        outside = subject in outside_subjects
        remedy = remedy_by.get(subject)
        audits = sorted((_audit_row(a, R["clean"]) for a in audits_by.get(subject, [])), key=lambda a: (-a["fiscal_year"], a["record_id"]))
        disclosures = sorted((_disclosure_row(d, R["kinds"]) for d in disclosures_by.get(subject, [])),
                             key=lambda d: (d["date"] or "", d["record_id"]), reverse=True)
        medicaid = _medicaid(mef_by.get(subject, []))
        npis = {n["number"] for r in regs for n in r["fields"]["npi_numbers"] or []}
        mcaid = {(n["state"], n["number"]) for r in regs for n in r["fields"]["medicaid_numbers"] or []}
        record_ids = collections.defaultdict(list)
        for r in regs:
            record_ids[_track(r)].append(r["id"])
        for a in audits:
            record_ids["drug-pricing-340b-integrity"].append(a["record_id"])
        if remedy:
            record_ids[_track(remedy)].append(remedy["id"])
        for d in disclosures:
            record_ids["drug-pricing-340b-disclosures"].append(d["record_id"])
        for d in dsh_by.get(subject, []) if is_hospital else []:
            record_ids[_track(d)].append(d["id"])
        record_counts = collections.Counter()
        for r in regs + cons_by.get(subject, []):
            record_counts[_track(r)] += 1
        record_counts["drug-pricing-340b-integrity"] += len(mef_by.get(subject, [])) + len(audits)
        for track, ids in record_ids.items():
            if track not in ("drug-pricing-340b", "drug-pricing-340b-integrity"):
                record_counts[track] = len(ids)
        card = {
            "id": subject,
            "kind": "hospital" if is_hospital else "covered-entity",
            "ccn": subject.split(":", 1)[1] if is_hospital else None,
            "name": name,
            "site_name": None if is_hospital else (head["fields"]["subdivision_as_reported"] or None),
            "entity_type": head["fields"]["entity_type"],
            "entity_type_label": head["fields"]["entity_type_label"],
            "entity_types": sorted({r["fields"]["entity_type"] for r in regs}),
            "grant_number": None if is_hospital else head["fields"]["grant_number"],
            "street": None if is_hospital else head["fields"]["street_as_reported"],
            "city": head["fields"]["city_as_reported"],
            "state": head["fields"]["state"],
            "zip": None if is_hospital else head["fields"]["zip"],
            "county_fips": county_fips,
            "county": COUNTIES.get(county_fips),
            "counties": sorted({r["county_fips"] for r in regs if r["county_fips"]}),
            "registered_outside": outside,
            "has_hospital_profile": is_hospital and not outside,
            "status": status,
            "as_of": as_of,
            "id_340b": [r["fields"]["id_340b"] for r in regs],
            "parent_id_340b": sorted({r["fields"]["parent_id_340b"] for r in regs if r["fields"]["parent_id_340b"]}),
            "registrations": registrations,
            "sites": {"participating": sites.get("participating", 0), "ended": sites.get("ended", 0),
                      "future": sites.get("future", 0), "total": len(registrations)},
            "identifiers": {"npi_count": len(npis), "medicaid_number_count": len(mcaid)},
            "contract_pharmacies": network,
            "dsh": dsh,
            "dsh_pct": dsh["dsh_pct"] if dsh else None,
            "dsh_cap": R["cap"].get(ccn_of) if dsh else None,
            "register_conflict": R["conflict"].get(ccn_of),
            "medicaid_carve_in": medicaid,
            "audits": audits,
            "remedy_usd": _round(remedy["fields"]["lump_sum_remedy_usd"]) if remedy else None,
            "remedy_annual_usd": {k: _round(v) for k, v in sorted((remedy["fields"]["annual_remedy_usd"] or {}).items())} if remedy else None,
            "disclosures": disclosures,
            "record_ids": {k: sorted(v) for k, v in sorted(record_ids.items())},
            "record_counts": dict(sorted(record_counts.items())),
        }
        entities.append(("340b-entity", subject, card))
        for c in sorted(cons_by.get(subject, []), key=lambda c: c["id"]):
            key, body = _contract_item(c, parent_of, closed)
            items.append(("340b-entity", subject, "contract-pharmacies", key, body))
        for r in regs:
            bare = r["fields"]["id_340b"].lower()
            for alias in (bare, "hrsa-340b:" + bare):
                aliases.add((alias, "340b-entity", subject))
                if is_hospital and not outside:
                    aliases.add((alias, "hospital", subject))
        if is_hospital:
            ccn = card["ccn"]
            row = {"id": subject, "ccn": ccn, "name": name, "county_fips": county_fips, "status": status}
            if outside:
                row.update(registered_outside=True, state=card["state"])
            hospital_index.append(row)
        else:
            label = name
            site = card["site_name"]
            if site and site.lower() not in name.lower():
                label = f"{name} – {site}"
            terms = sorted({r["fields"]["id_340b"] for r in regs} | {"hrsa-340b:" + r["fields"]["id_340b"] for r in regs})
            terms += [t for t in (head["fields"]["city_as_reported"], site, head["fields"]["entity_type_label"]) if t]
            search.append({"name": label, "terms": " ".join(terms), "kind": "340b-entity", "id": subject,
                           "county_fips": county_fips,
                           "weight": SEARCH_WEIGHTS[status]})

    # ---- program_340b summaries for hospital cards, by CCN
    cards = {i: b for k, i, b in entities}
    ccn_subjects = set(s for s in cards if s.startswith("facility:")) | set(dsh_by) | set(remedy_by) \
        | {s for s in audits_by if s.startswith("facility:")} | {s for s in disclosures_by if s.startswith("facility:")} \
        | {"facility:" + c for c in prior}
    for subject in sorted(ccn_subjects):
        ccn = subject.split(":", 1)[1]
        card = cards.get(subject)
        dsh = card["dsh"] if card else _dsh_latest(dsh_by.get(subject, []))
        remedy = remedy_by.get(subject)
        audits = card["audits"] if card else sorted((_audit_row(a, R["clean"]) for a in audits_by.get(subject, [])),
                                                     key=lambda a: (-a["fiscal_year"], a["record_id"]))
        regs = card["registrations"] if card else []
        heads = [r for r in regs if not r["parent_id_340b"]] or regs
        net = card["contract_pharmacies"] if card else None
        med = card["medicaid_carve_in"] if card else None
        by_ccn[ccn] = {
            "status": card["status"] if card else "none",
            # What a page may say when there is no registration: earlier participation with its evidence, or the export date.
            "status_label": None if card else status_text(ccn),
            "prior_participation": prior.get(ccn),
            "registered_outside": bool(card and card["registered_outside"]),
            "entity_id": subject if card else None,
            "registrations": [{k: r[k] for k in ("id_340b", "type", "status", "start", "end", "termination_reason")} for r in heads],
            "sites": card["sites"] if card else {"participating": 0, "ended": 0, "future": 0, "total": 0},
            "contract_pharmacies": {k: net[k] for k in ("active", "ended", "future")} if net else {"active": 0, "ended": 0, "future": 0},
            "dsh_pct": dsh["dsh_pct"] if dsh else None,
            "dsh_period_end": dsh["period_end"] if dsh else None,
            "audits": [{k: a[k] for k in ("fiscal_year", "findings", "sanctions", "corrective_action_status", "record_id")} for a in audits],
            "remedy_usd": _round(remedy["fields"]["lump_sum_remedy_usd"]) if remedy else None,
            "medicaid_carve_in": {k: med[k] for k in ("latest_quarter", "registrations_listed")} if med else None,
            "disclosures": len(disclosures_by.get(subject, [])),
            "as_of": as_of,
        }

    # ---- DSH lanes
    dsh_rows = []
    for subject in sorted(dsh_by):
        latest = _dsh_latest(dsh_by[subject])
        if not latest:
            continue
        ccn = subject.split(":", 1)[1]
        regs = regs_by.get(subject, [])
        parents = [r for r in regs if not r["fields"]["parent_id_340b"]] or regs
        types = sorted({r["fields"]["entity_type"] for r in parents})
        dsh_rows.append({
            "ccn": ccn, "id": subject, "name": latest["name"], "county_fips": latest["county_fips"],
            "county": COUNTIES.get(latest["county_fips"]), "dsh_pct": latest["dsh_pct"],
            "patient_pct": latest["patient_pct"], "period_end": latest["period_end"], "control": latest["control"],
            "received": latest["received"], "status": _entity_status(regs, as_of), "entity_types": types,
            "rrc_or_sch": any(t in RRC_SCH for t in types), "at_cap": abs(latest["dsh_pct"] - DSH_CAP_PCT) < 1e-9,
            "start": max((r["fields"]["participating_start_date"] or "" for r in regs), default="") or None,
            "termination_reason": next((r["fields"]["termination_reason"] for r in sorted(regs, key=lambda r: r["id"])
                                        if r["fields"]["termination_reason"]), None),
            "history": latest["history"], "record_id": latest["record_id"],
            "cap": R["cap"].get(ccn) if abs(latest["dsh_pct"] - DSH_CAP_PCT) < 1e-9 else None,
            "register_conflict": R["conflict"].get(ccn),
            "status_label": status_text(ccn) if _entity_status(regs, as_of) == "none" else None,
        })
    dsh_rows.sort(key=lambda d: (d["dsh_pct"], d["ccn"]))
    lanes = {k: [d for d in dsh_rows if d["status"] == k] for k in ("participating", "future", "ended", "none")}
    near = [{k: d[k] for k in ("ccn", "name", "dsh_pct", "status", "rrc_or_sch")} for d in dsh_rows
            if NEAR_LOW <= d["dsh_pct"] <= NEAR_HIGH and not d["at_cap"]]
    dsh_counts = {"reports": len(DSH), "ccns": len({d["fields"]["ccn"] for d in DSH}), "ccns_with_line33": len(dsh_rows)}
    dsh_body = {
        "as_of": as_of,
        "rules": DSH_RULES,
        "cap_pct": DSH_CAP_PCT,
        "at_cap": sum(1 for d in dsh_rows if d["at_cap"]),
        "lanes": lanes,
        "lane_counts": {k: len(v) for k, v in lanes.items()},
        "near_threshold": near,
        "near_range_pct": [NEAR_LOW, NEAR_HIGH],
        "counts": dsh_counts,
        "basis": "Latest Medicare cost report with Worksheet E Part A line 33 per roster CCN; reports without a county link are left out.",
        "caution": [
            "A DSH percentage is one eligibility test; ownership and classification also count.",
            "A line 33 value of exactly 12.00% is Medicare's cap, not a rounding artifact; it still exceeds 11.75%.",
        ],
    }
    entities.append(("340b", "dsh", dsh_body))

    # ---- overview
    reviewed = {"R": R, "prior": prior, "closed": closed, "not_in_export": not_in_export}
    entities.append(("340b", "", _overview(D, as_of, AUD, MEF, dsh_body, dsh_rows, hospital_index, len(regs_by), reviewed)))

    # ---- events
    for a in AUD:
        row = _audit_row(a, R["clean"])
        counties = sorted(set(a["fields"].get("regional_county_fips") or [a["county_fips"]]))
        fy = str(a["fields"]["audit_fiscal_year"])
        items.append(("340b", "", "events", f"audit:{fy}:{a['id']}", {
            "kind": "audit", "date": fy, "fiscal_year": row["fiscal_year"], "title": f"HRSA audit FY{fy}",
            "entity": row["name"], "county_fips": a["county_fips"], "counties": counties,
            "subject_id": a["subject_id"],
            "entity_ids": sorted({entity_of_id[i] for i in a["fields"].get("regional_340b_ids") or [] if i in entity_of_id}),
            "findings": row["findings"], "findings_as_published": row["findings_as_published"],
            "published_id_340b": row["published_id_340b"], "matched_registrations": row["matched_registrations"],
            "match_note": row["match_note"],
            "same_organization_audits": (R["clean"].get(a["id"]) or {}).get("same_organization_audits"),
            "sanctions": row["sanctions"],
            "corrective_action_status": row["corrective_action_status"], "closed_on": row["closed_on"],
            "audited_340b_ids": row["audited_340b_ids"], "record_id": a["id"], "source_url": a["source_url"]}))
    for d in DIS:
        f = d["fields"]
        links = f.get("hospital_links") or []
        counties = sorted({l["county_fips"] for l in links if l.get("county_fips")})
        date, date_basis = _disclosure_time(d)
        items.append(("340b", "", "events", f"disclosure:{date}:{d['id']}", {
            "kind": "disclosure", "date": date or None, "date_basis": date_basis,
            "period_start": d["period_start"], "period_end": d["period_end"],
            "title": f["summary"], "entity": f["name_as_reported"],
            "county_fips": d["county_fips"] or (counties[0] if len(counties) == 1 else None), "counties": counties,
            "subject_id": d["subject_id"], "entity_ids": sorted({l["facility_id"] for l in links if l.get("facility_id")}),
            "amount_usd": f["amount_usd"], "disclosure_kind": f["disclosure_kind"], "scope": f["reporting_scope"],
            "amount_kind": R["kinds"].get(d["id"]), "covers_hospitals": R["covers"].get(d["id"]),
            "record_id": d["id"], "source_url": d["source_url"]}))
    for x in REM:
        f = x["fields"]
        date = f.get("final_rule_publication_date") or x["period_end"] or ""
        items.append(("340b", "", "events", f"remedy:{date}:{x['id']}", {
            "kind": "remedy", "date": date or None,
            "date_basis": "final rule publication" if f.get("final_rule_publication_date") else "period end" if date else None,
            "period_start": x["period_start"], "period_end": x["period_end"],
            "title": "Medicare 340B outpatient drug payment remedy (CMS-1793-F)", "entity": f["facility_name_as_reported"],
            "ccn": f["ccn"], "county_fips": x["county_fips"], "counties": [x["county_fips"]] if x["county_fips"] else [],
            "subject_id": x["subject_id"], "entity_ids": [x["subject_id"]],
            "amount_usd": _round(f["lump_sum_remedy_usd"]),
            "annual_usd": {k: _round(v) for k, v in sorted((f["annual_remedy_usd"] or {}).items())},
            "record_id": x["id"], "source_url": x["source_url"]}))
    for p in POL:
        f = p["fields"]
        items.append(("340b", "", "events", f"policy:{p['period_start'] or ''}:{p['id']}", {
            "kind": "policy", "date": p["period_start"], "date_basis": f.get("date_basis"), "title": f["title"],
            "entity": f.get("manufacturer"), "jurisdiction": f.get("jurisdiction"), "policy_kind": f.get("policy_kind"),
            "policy_status": f.get("policy_status"), "summary": f.get("summary"), "record_type": p["record_type"],
            "county_fips": p["county_fips"], "counties": [], "subject_id": p["subject_id"], "entity_ids": [],
            "record_id": p["id"], "source_url": p["source_url"]}))

    entities.sort(key=lambda e: (e[0], e[1]))
    items.sort(key=lambda i: (i[0], i[1], i[2], i[3]))
    search.sort(key=lambda s: (s["id"], s["name"]))
    return {
        "entities": entities,
        "items": items,
        "aliases": sorted(aliases),
        "search": search,
        "by_ccn": dict(sorted(by_ccn.items())),
    }


def _top_outside_site(rows):
    """The one pharmacy address holding the most active contracts of entities registered outside the region."""
    active = collections.Counter()
    names = {}
    for c in rows:
        f = c["fields"]
        if f["contract_status"] != "active":
            continue
        active[f["pharmacy_address_key"]] += 1
        names.setdefault(f["pharmacy_address_key"], f)
    if not active:
        return None
    key, n = sorted(active.items(), key=lambda kv: (-kv[1], kv[0]))[0]
    f = names[key]
    # Only a site that holds an Express Scripts mail-order operation is called mail order; no other site is guessed at.
    mail = "EXPRESS SCRIPTS" in f["pharmacy_name_as_reported"].upper() or "EXPRESS SCRIPTS" in (f["pharmacy_address_other_line_as_reported"] or "").upper()
    return {"name": chain_name(f["pharmacy_name_as_reported"]) or f["pharmacy_name_as_reported"], "city": f["pharmacy_city_as_reported"],
            "state": f["pharmacy_state"], "active": n, "mail_order": mail}


def _overview(D, as_of, AUD, MEF, dsh_body, dsh_rows, hospital_index, entity_count, reviewed):
    REG, CON, OUT, REM, DIS, POL, pop = (D[k] for k in ("reg", "con", "out", "rem", "dis", "pol", "pop"))
    R = reviewed["R"]
    years_spark = list(range(2012, int(as_of[:4]) + 1))

    # Counties (the design's county ledger rules).
    REG_IDS = {r["fields"]["id_340b"] for r in REG}
    counties = []
    for fips in sorted(COUNTIES):
        regs = [r for r in REG if r["county_fips"] == fips]
        part = [r for r in regs if r["fields"]["participating"]]
        hosp = [r for r in part if r["source_id"] == "hrsa-340b-hospitals"]
        cons = [c for c in CON if c["county_fips"] == fips]
        rem = [x for x in REM if x["county_fips"] == fips]
        spark = {}
        for y in years_spark:
            day = f"{y}-12-31" if y < int(as_of[:4]) else as_of
            spark[str(y)] = sum(1 for r in regs if r["fields"]["participating_start_date"] and r["fields"]["participating_start_date"] <= day and (
                not r["fields"]["termination_date"] or r["fields"]["termination_date"] > day
                or (r["fields"]["participating"] and r["fields"]["termination_date"] < r["fields"]["participating_start_date"])))
        mef = [x for x in MEF if x["county_fips"] == fips and not x["fields"].get("registration_ended_by_quarter_start")]
        latest_q = max((x["fields"]["quarter"] for x in mef), default=None)
        counties.append({
            "county_fips": fips, "county": COUNTIES[fips], "population": pop.get(fips),
            "registrations": len(regs), "participating": len(part),
            "participating_hospital_sites": len(hosp), "participating_other": len(part) - len(hosp),
            "hospital_ccns": len({r["fields"]["ccn"] for r in hosp if r["fields"]["ccn"]}),
            "not_participating": len(regs) - len(part),
            "per_100k": round(len(part) / pop[fips] * 1e5, 1) if pop.get(fips) else None,
            "contract_network": _contract_counts(cons),
            "contracts_active": sum(1 for c in cons if c["fields"]["contract_status"] == "active"),
            "contracts_ended": sum(1 for c in cons if c["fields"]["contract_status"] == "ended"),
            "contracts_future": sum(1 for c in cons if c["fields"]["contract_status"] == "future"),
            "outside_contracts_active_here": sum(1 for c in OUT if c["county_fips"] == fips and c["fields"]["contract_status"] == "active"),
            "pharmacies_active": len({c["fields"]["pharmacy_address_key"] for c in cons if c["fields"]["contract_status"] == "active"}),
            # D062: a hospital site is a registered department or clinic; a parent hospital is a registration with no parent of its own.
            "parent_hospitals": sum(1 for r in hosp if not r["fields"]["parent_id_340b"]),
            "sites_of_outside_hospitals": sum(1 for r in hosp if r["fields"]["parent_id_340b"] and r["fields"]["parent_id_340b"] not in REG_IDS),
            "parent_other_entities": len({r["fields"]["parent_id_340b"] or r["fields"]["id_340b"] for r in part if r["source_id"] != "hrsa-340b-hospitals"}),
            "outside_top_site": _top_outside_site([c for c in OUT if c["county_fips"] == fips]),
            "remedy_usd": round(sum(x["fields"]["lump_sum_remedy_usd"] or 0 for x in rem), 2),
            "remedy_providers": len(rem),
            "remedy_positive": sum(1 for x in rem if (x["fields"]["lump_sum_remedy_usd"] or 0) > 0),
            "audits": sum(1 for x in AUD if fips in (x["fields"].get("regional_county_fips") or [x["county_fips"]])),
            "medicaid_carve_in_latest": {"quarter": latest_q, "registrations": sum(1 for x in mef if x["fields"]["quarter"] == latest_q)},
            "participating_by_year": spark,
        })

    status = collections.Counter(c["fields"]["contract_status"] for c in CON)
    region = {
        "registrations": len(REG), "participating": sum(1 for r in REG if r["fields"]["participating"]),
        "future_registrations": sum(1 for r in REG if _reg_status(r["fields"], as_of) == "future"),
        "covered_entities": entity_count, "hospital_ccns": len(hospital_index),
        "contract_network": _contract_counts(CON), "outside_contract_network": _contract_counts(OUT),
        "contracts": len(CON), "contracts_active": status.get("active", 0), "contracts_ended": status.get("ended", 0),
        "contracts_future": status.get("future", 0), "dates_out_of_order": sum(1 for c in CON if not _valid(c)),
        "outside_contracts": len(OUT), "outside_active": sum(1 for c in OUT if c["fields"]["contract_status"] == "active"),
        "outside_entities": len({c["fields"]["id_340b"] for c in OUT}),
        # D041: a row is a contract between one registration and one pharmacy; the same pharmacy can hold many.
        "pharmacies_active": len({c["fields"]["pharmacy_address_key"] for c in CON if c["fields"]["contract_status"] == "active"}),
        "outside_pharmacies_active": len({c["fields"]["pharmacy_address_key"] for c in OUT if c["fields"]["contract_status"] == "active"}),
        "outside_top_site": _top_outside_site(OUT),
    }

    valid = [c for c in CON if _valid(c)]
    first = min(c["fields"]["begin_date"][:7] for c in valid)
    all_series = _active_series(valid, first, as_of[:7])
    hosp_series = _active_series([c for c in valid if c["source_id"] == "hrsa-340b-hospitals"], first, as_of[:7])
    by_month = dict(all_series)
    each_january = {str(y): by_month.get(f"{y}-01") for y in range(2014, int(as_of[:4]) + 1)}

    mef_q = collections.Counter(x["period_start"][:7] for x in MEF if not x["fields"].get("registration_ended_by_quarter_start"))
    audit_fy = collections.Counter(str(a["fields"]["audit_fiscal_year"]) for a in AUD)
    # One reviewed list of finding groups; the published labels are kept on each audit.
    findings = collections.Counter(g for a in AUD for g in R["clean"][a["id"]]["finding_groups"])
    sanctions = collections.Counter(s for a in AUD for s in a["fields"]["sanctions"] or [])
    cap = collections.Counter(a["fields"]["corrective_action_status"] for a in AUD)
    no_finding = sum(1 for a in AUD if not a["fields"]["findings"] or a["fields"]["findings"] == ["No adverse findings"])
    participating_by_year = {str(y): sum(c["participating_by_year"][str(y)] for c in counties) for y in years_spark}

    years = list(range(2010, int(as_of[:4]) + 1))
    by_year = {
        "years": years,
        "contracts_begun": [sum(1 for c in valid if c["fields"]["begin_date"][:4] == str(y) and c["fields"]["begin_date"] <= as_of) for y in years],
        "contracts_ended": [sum(1 for c in valid if c["fields"]["termination_date"] and c["fields"]["termination_date"][:4] == str(y)
                                and c["fields"]["termination_date"] <= as_of) for y in years],
        "registrations_started": [sum(1 for r in REG if (r["fields"]["participating_start_date"] or "")[:4] == str(y)) for y in years],
        "registrations_ended": [sum(1 for r in REG if (r["fields"]["termination_date"] or "")[:4] == str(y)
                                    and r["fields"]["termination_date"] <= as_of) for y in years],
        "future_contracts": sum(1 for c in valid if c["fields"]["begin_date"] > as_of),
        "first_contract_end": min((c["fields"]["termination_date"] for c in valid
                                   if c["fields"]["termination_date"] and c["fields"]["termination_date"] <= as_of), default=None),
        "partial_year": years[-1],
    }
    reasons = collections.Counter(r["fields"]["termination_reason"] or "Not given" for r in REG
                                  if r["fields"]["termination_date"] and not r["fields"]["participating"])

    annual = collections.Counter()
    for x in REM:
        for y, v in (x["fields"]["annual_remedy_usd"] or {}).items():
            annual[y] += v or 0
    remedy = {
        "providers": len(REM),
        "positive": sum(1 for x in REM if (x["fields"]["lump_sum_remedy_usd"] or 0) > 0),
        "total_usd": round(sum(x["fields"]["lump_sum_remedy_usd"] or 0 for x in REM), 2),
        "annual_usd": {k: round(v, 2) for k, v in sorted(annual.items())},
        "top": [{"ccn": x["fields"]["ccn"], "id": x["subject_id"], "name": x["fields"]["facility_name_as_reported"],
                 "county_fips": x["county_fips"], "usd": _round(x["fields"]["lump_sum_remedy_usd"])}
                for x in sorted(REM, key=lambda x: (-(x["fields"]["lump_sum_remedy_usd"] or 0), x["fields"]["ccn"]))[:12]],
        "final_rule": "CMS-1793-F",
    }
    disclosures = {
        "count": len(DIS), "with_amount": sum(1 for d in DIS if d["fields"]["amount_usd"] is not None),
        "by_kind": dict(sorted(collections.Counter(d["fields"]["disclosure_kind"] for d in DIS).items())),
        "by_scope": dict(sorted(collections.Counter(d["fields"]["reporting_scope"] for d in DIS).items())),
    }
    milestones = sorted(({"date": p["period_start"], "title": p["fields"]["title"], "manufacturer": p["fields"].get("manufacturer"),
                          "jurisdiction": p["fields"]["jurisdiction"], "record_id": p["id"]}
                         for p in POL if p["record_type"] == "340b-contract-pharmacy-policy"), key=lambda m: (m["date"], m["record_id"]))

    return {
        "as_of": as_of,
        "region": region,
        "band": {
            "participating": region["participating"],
            "registrations": region["registrations"],
            "participating_by_year": participating_by_year,
            "contract_network": region["contract_network"],
            "contracts_active": region["contracts_active"],
            "contracts_ended": region["contracts_ended"],
            "contracts_future": region["contracts_future"],
            "contracts_jan2025": by_month.get("2025-01"),
            "contracts_active_each_january": each_january,
            "medicaid_carve_in_by_quarter": dict(sorted(mef_q.items())),
            "medicaid_carve_in_latest": mef_q[max(mef_q)] if mef_q else None,
            "audits": len(AUD),
            "audit_by_fy": dict(sorted(audit_fy.items())),
            "audits_no_adverse_finding": no_finding,
            "remedy_usd": remedy["total_usd"],
        },
        "counties": counties,
        "by_year": by_year,
        "termination_reasons": _ranked(reasons),
        "audits": {
            "count": len(AUD), "by_fy": dict(sorted(audit_fy.items())), "no_adverse_finding": no_finding,
            "findings": _ranked(findings), "sanctions": _ranked(sanctions), "corrective_action_status": _ranked(cap),
            "finding_groups": list(R["label_map"]["groups"]), "label_to_group": dict(R["label_map"]["label_to_group"]),
            "trend_note": R["label_map"]["trend_note"],
            "counties_with_audits": sum(1 for c in counties if c["audits"]),
        },
        "remedy": remedy,
        "disclosures": disclosures,
        "dsh": {
            "lane_counts": dsh_body["lane_counts"], "at_cap": dsh_body["at_cap"], "near_threshold": dsh_body["near_threshold"],
            "rules": [{k: r[k] for k in ("test", "threshold_pct", "comparison")} for r in DSH_RULES], "counts": dsh_body["counts"],
        },
        "monthly_active_contracts": {"basis": "Active contracts on the first of each month", "all": all_series, "hospitals": hosp_series},
        "policy_milestones": milestones,
        "notice_index_count": sum(1 for p in POL if p["record_type"] == "340b-manufacturer-notice-index"),
        "hospitals": sorted(hospital_index, key=lambda h: (h["name"], h["id"])),
        "remedy_review": _remedy_review(R),
        "remedy_comparisons": _remedy_comparisons(R),
        "manufacturer_notices": _notices(R, POL),
        "earlier_participants": sorted(reviewed["prior"].values(), key=lambda p: p["ccn"]),
        "not_in_export": reviewed["not_in_export"],
        "closed_stores": _closed_stores(D["closed"]),
        "sources": _sources(D, as_of),
        "caution": CAUTION,
    }


def _remedy_review(R):
    """The 2018 to 2022 Medicare remedy payment as a table of its own, never beside current counts (D220)."""
    record = R["remedy_summary"]
    if not record:
        return None
    f = record["fields"]
    return {
        "heading": f["heading"], "period_start": record["period_start"], "period_end": record["period_end"],
        "hospitals_listed": f["hospitals_listed"], "hospitals_paid": f["hospitals_paid_above_zero"], "total_usd": f["total_usd"],
        "by_county": [{"county_fips": k, "county": COUNTIES[k], "hospitals_paid": v["hospitals_paid"], "usd": v["usd"]}
                      for k, v in sorted(f["by_county"].items())],
        "not_comparable_with": f["not_comparable_with"], "source_url": record["source_url"],
    }


def _remedy_comparisons(R):
    """Each comparison of a remedy payment with a hospital's own statement, with what each side includes (D274)."""
    out = []
    for r in R["comparisons"]:
        f = r["fields"]
        comparable = f.get("comparable", True)
        out.append({
            "id": r["id"], "subject_id": r["subject_id"], "name": f.get("system") or f["hospital"], "comparable": comparable,
            "statement_usd": f.get("statement_amount_usd") if comparable else f["savings_claimed_usd"],
            "statement_text": f.get("statement"), "statement_period": f.get("statement_period"),
            "list_usd": f.get("list_amount_usd", f.get("list_total_usd")) if comparable else f["payment_usd"],
            "difference_usd": f.get("difference_usd"), "includes": f.get("includes"), "hospitals_summed": f.get("hospitals_summed"),
            "what_it_shows": f.get("what_it_shows") or f.get("note"),
        })
    return out


def _notices(R, POL):
    """The manufacturer notices with the dates their text states, or none (D192)."""
    out = []
    for p in POL:
        if p["record_type"] != "340b-manufacturer-notice-index":
            continue
        n = R["notices"][p["id"]]
        out.append({
            "record_id": p["id"], "manufacturer": n["manufacturer"], "directory_date": n["directory_date"],
            "text_read": n["text_read"],
            "dates_stated": list(n["effective_dates_stated_in_notice"] or []), "source_url": p["source_url"],
        })
    return sorted(out, key=lambda n: (n["manufacturer"].lower(), n["directory_date"]))


def _closed_stores(rows):
    """The register's active contracts at stores press reports say have closed (D216)."""
    out = []
    for r in rows:
        f = r["fields"]
        out.append({
            "contract_id": f["contract_id"], "entity_id": r["subject_id"], "id_340b": f["id_340b"], "county_fips": r["county_fips"],
            "county": COUNTIES.get(r["county_fips"]), "pharmacy": f["pharmacy_name_as_reported"],
            "store": f["pharmacy_address_other_line_as_reported"], "street": f["pharmacy_street_as_reported"],
            "city": f["pharmacy_city_as_reported"], "state": f["pharmacy_state"], "begin": f["begin_date"],
            **_closed_view(r),
        })
    return sorted(out, key=lambda c: (c["county_fips"] or "", c["city"] or "", c["contract_id"]))


def _sources(D, as_of):
    # Outside hospitals also appear in the local-pharmacy view. Count each source record once.
    groups = collections.defaultdict(dict)
    for key in ("reg", "con", "out", "dsh", "int", "rem", "dis", "pol", "out_reg", "out_con", "prior", "parents", "closed", "rev"):
        for r in D[key]:
            groups[(_track(r), r["source_id"])][r["id"]] = r
    out = []
    for (track, source_id), by_id in sorted(groups.items()):
        rows = by_id.values()
        meta = D["source_meta"].get(source_id, {})
        dates = {}
        snaps = sorted({r["fields"]["snapshot_date"] for r in rows if r["fields"].get("snapshot_date")})
        exports = sorted({m.group(1) for r in rows for m in [re.search(r"export of (\d{4}-\d{2}-\d{2})", r.get("source_locator") or "")] if m})
        if exports:
            dates["opais_export"] = exports[-1]
        if snaps:
            dates["snapshot_first"], dates["snapshot_latest"] = snaps[0], snaps[-1]
        processed = [r["fields"].get("cms_processing_date") for r in rows if r["fields"].get("cms_processing_date")]
        if processed:
            dates["cms_processing_latest"] = max(processed)
        published = [r["fields"].get("final_rule_publication_date") for r in rows if r["fields"].get("final_rule_publication_date")]
        if published:
            dates["final_rule_published"] = max(published)
        periods = [p for r in rows for p in (r.get("period_end"), r.get("period_start")) if p]
        if periods and not dates:
            dates["latest_period"] = max(periods)
        out.append({
            "track": track, "source_id": source_id, "title": meta.get("title"), "publisher": meta.get("publisher"),
            "url": meta.get("url"), "records": len(rows),
            "record_types": dict(sorted(collections.Counter(r["record_type"] for r in rows).items())),
            "dates": dates,
        })
    return out
