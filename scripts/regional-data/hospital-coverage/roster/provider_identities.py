"""Collect and reconcile organizational NPI and EIN evidence for reviewed sites."""
import argparse
import csv
import hashlib
import io
import json
import re
import struct
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import Request, urlopen

from collect import HERE, PECOS, WAVES, csv_rows, identity, read_lines, write_rows

ADDITIONAL_NPIS = "https://data.cms.gov/sites/default/files/2026-11/Hospital_Additional_NPIs_2026.11.12.csv"
REGISTRY = "https://npiregistry.cms.hhs.gov/"
REGISTRY_SNAPSHOT = REGISTRY + "api/?version=2.1"
IDENTIFIER_NAMESPACES = {"ein", "npi"}
REVIEW = "pending-review"
REJECTED = "reviewed-rejected"
UNRESOLVED = "reviewed-unresolved"
# A campus that bills under another organization's enrollment. CMS lists the
# campus as a practice address of that enrollment; NPPES need not list it.
PARENT_NPI = "billed-under-parent-npi"
UNPUBLISHED_RELATIONSHIPS = {REVIEW, REJECTED, UNRESOLVED}
MAX_HEADER = 256 * 1024
PRICE_FILENAME = re.compile(
    r"([0-9]{2}-?[0-9]{7})(?:-([0-9]{10}))? *_.+_standardcharges\.(?:csv|json|xml|xlsx|ashx|zip)(?:\.(?:gz|zip))?",
    re.IGNORECASE,
)


def valid_npi(value):
    if not isinstance(value, str) or not re.fullmatch(r"[12][0-9]{9}", value):
        return False
    digits = [int(digit) for digit in "80840" + value]
    return sum(sum(divmod(digit * (2 if offset % 2 else 1), 10))
               for offset, digit in enumerate(reversed(digits))) % 10 == 0


def valid_ein(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9]{9}", value)) and value != "000000000"


def registry_url(npi):
    return REGISTRY + "provider-view/" + npi


def get(url, limit, *, header=False):
    headers = {"User-Agent": "The Valley Desk public hospital identity research"}
    if header:
        headers["Range"] = f"bytes=0-{limit - 1}"
    with urlopen(Request(url, headers=headers), timeout=20) as response:
        return response.read(limit), response.geturl(), response.headers.get("Content-Disposition", "")


def save_json(path, value):
    temp = path.with_suffix(".part")
    temp.write_text(json.dumps(value, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    temp.replace(path)


def cms_candidates(cache, ids):
    by_ccn = defaultdict(set)
    for row in ids:
        if row["namespace"] == "cms-ccn" and row["relationship"] != "historical-provider":
            by_ccn[row["identifier"]].add(row["site_id"])
    selectors = {}
    for row in csv_rows(HERE / "reviewed-cms.csv"):
        if row["source"] != "pos":
            eid = row["selector"].split(" ", 1)[0]
            selectors[(row["site_id"], row["ccn"])] = eid
    additional = defaultdict(set)
    for row in csv_rows(cache / "cms-additional-npis.csv"):
        additional[row["ENROLLMENT ID"]].add(row["NPI"])
    for enrollment in csv_rows(cache / "cms-enrollments.csv"):
        ccn, enrollment_id = enrollment["CCN"], enrollment["ENROLLMENT ID"]
        for sid in sorted(by_ccn[ccn]):
            if selectors.get((sid, ccn), enrollment_id) != enrollment_id:
                continue
            for npi in sorted({enrollment["NPI"]} | additional[enrollment_id]):
                if valid_npi(npi):
                    yield sid, npi, enrollment, npi != enrollment["NPI"]


def price_records():
    return {row["subject_id"]: row for row in read_lines(WAVES / "hospital-prices" / "records.jsonl")
            if row["record_type"] == "hospital-price-file" and row["fields"].get("mrf_url")}


def price_npis(data):
    if data.startswith(b"PK\x03\x04"):
        if len(data) < 30:
            return []
        method, _, _, _, _, name_size, extra_size = struct.unpack_from("<HIIIIHH", data, 8)
        offset = 30 + name_size + extra_size
        name = data[30:30 + name_size].lower()
        if not name.endswith((b".csv", b".json")) or offset >= len(data):
            return []
        if method == 8:
            data = zlib.decompressobj(-zlib.MAX_WBITS).decompress(data[offset:], MAX_HEADER)
        elif method == 0:
            data = data[offset:]
        else:
            return []
    elif data.startswith(b"\x1f\x8b"):
        data = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(data, MAX_HEADER)
    text = data.decode("utf-8-sig", errors="replace").lstrip()
    if text.startswith("{"):
        # The CMS JSON layout places the hospital metadata before standard_charge_information.
        header = text.split('"standard_charge_information"', 1)[0]
        match = re.search(r'"type_2_npi"\s*:\s*(\[[^\]]*\]|"[^"]*"|[0-9]+)', header)
        value = match[1] if match else ""
    elif text.lower().startswith("hospital_name"):
        rows = csv.reader(io.StringIO(text))
        columns, values = next(rows), next(rows, [])
        value = next((val for key, val in zip(columns, values) if key.strip().lower() == "type_2_npi"), "")
    else:
        value = ""
    entries = re.findall(r"(?<![0-9])[0-9]{10}(?![0-9])", value)
    return sorted({npi for npi in entries if valid_npi(npi)})


def price_filename(url):
    return unquote(urlsplit(url).path.rsplit("/", 1)[-1])


def capture_price(cache, url, price_inputs):
    key = hashlib.sha256(url.encode()).hexdigest()[:16]
    path = cache / "price-headers" / (key + ".json")
    if path.exists():
        return
    original = price_inputs / (key + ".raw") if price_inputs else None
    try:
        if original and original.is_file():
            with original.open("rb") as stream:
                data = stream.read(MAX_HEADER)
            final_url, disposition = url, ""
        else:
            data, final_url, disposition = get(url, MAX_HEADER, header=True)
        filenames = {price_filename(final_url)}
        if name := re.search(r"filename\*?=(?:UTF-8'')?\"?([^;\"\r\n]+)", disposition, re.I):
            filenames.add(unquote(name[1]).strip())
        save_json(path, {"url": url, "filenames": sorted(filenames), "npis": price_npis(data)})
    except (OSError, ValueError, zlib.error, csv.Error) as error:
        print(f"Price header unavailable: {url} ({error})", flush=True)


def capture_registry(cache, npi):
    path = cache / "nppes" / (npi + ".json")
    if path.exists():
        return
    query = REGISTRY + "api/?" + urlencode({"version": "2.1", "number": npi})
    try:
        data, _, _ = get(query, 1024 * 1024)
        result = json.loads(data)
        if "results" not in result:
            raise ValueError(f"Unexpected response: {result}")
        organizations = []
        for record in result["results"]:
            if str(record["number"]) != npi or record["enumeration_type"] != "NPI-2":
                continue
            basic = record["basic"]
            addresses = [
                address for address in record["addresses"] if address["address_purpose"] == "LOCATION"
            ] + record.get("practiceLocations", [])
            organizations.append({
                "number": npi,
                "enumeration_type": "NPI-2",
                "status": basic["status"],
                "organization_name": basic["organization_name"],
                "other_names": sorted({other["organization_name"] for other in record.get("other_names", [])
                                       if other.get("organization_name")}),
                "addresses": [
                    {k: address[k] for k in ("address_1", "city", "state", "postal_code")} for address in addresses
                ],
                "primary_taxonomy": next((t["code"] for t in record["taxonomies"] if t["primary"]), ""),
            })
        save_json(path, organizations)
    except (OSError, ValueError, KeyError) as error:
        print(f"NPPES lookup unavailable: {npi} ({error})", flush=True)


def price_evidence(cache, row):
    url = row["fields"]["mrf_url"]
    files = {price_filename(url)}
    npis = {}
    key = hashlib.sha256(url.encode()).hexdigest()[:16]
    header = cache / "price-headers" / (key + ".json")
    if header.is_file():
        captured = json.loads(header.read_text())
        files.update(captured["filenames"])
        npis.update({npi: "Type 2 NPI in the MRF header" for npi in captured["npis"]})
    eins = {}
    for filename in sorted(files):
        if match := PRICE_FILENAME.fullmatch(filename):
            ein = match[1].replace("-", "")
            if valid_ein(ein):
                eins[ein] = filename
            if valid_npi(match[2]):
                npis.setdefault(match[2], "NPI in MRF filename " + filename)
    return npis, eins


def fetch(cache, ids, price_inputs):
    for directory in ("price-headers", "nppes"):
        (cache / directory).mkdir(parents=True, exist_ok=True)
    additional = cache / "cms-additional-npis.csv"
    if not additional.exists():
        data, _, _ = get(ADDITIONAL_NPIS, 10 * 1024 * 1024)
        if not data.startswith(b'"ENROLLMENT ID","NPI"'):
            raise ValueError("Missing CMS additional-NPI file headers")
        additional.write_bytes(data)
    subjects = {row["identifier"] for row in ids if row["namespace"] == "price-file"}
    prices = [row for subject, row in price_records().items() if subject in subjects]
    urls = sorted({row["fields"]["mrf_url"] for row in prices})
    npis = {npi for _, npi, _, _ in cms_candidates(cache, ids)}
    npis.update(row["identifier"] for row in ids if row["namespace"] == "npi" and valid_npi(row["identifier"]))
    # Reviewed links enter the crosswalk only after their registry record is retained.
    npis.update(row["identifier"] for row in read_lines(HERE / "reviewed-additional.jsonl")
                if row["namespace"] == "npi" and row["relationship"] not in UNPUBLISHED_RELATIONSHIPS
                and valid_npi(row["identifier"]))
    with ThreadPoolExecutor(max_workers=6) as workers:
        list(workers.map(lambda url: capture_price(cache, url, price_inputs), urls))
        for row in prices:
            npis.update(price_evidence(cache, row)[0])
        print(f"Checking {len(npis)} candidate NPIs in NPPES", flush=True)
        list(workers.map(lambda npi: capture_registry(cache, npi), sorted(npis)))
    missing = sorted(npi for npi in npis if not (cache / "nppes" / (npi + ".json")).is_file())
    if missing:
        raise RuntimeError("Retry incomplete NPPES lookups: " + ", ".join(missing))


AUTO_NPI = "organizational-npi"
AUTO_EIN = "billing-organization"
AUTO_RELATIONSHIPS = {AUTO_NPI, AUTO_EIN, REVIEW}
ADDRESS_WORDS = dict(zip(
    "NORTH SOUTH EAST WEST AVENUE STREET ROAD DRIVE BOULEVARD HIGHWAY LANE COURT PLACE ROUTE PARKWAY PLAZA".split(),
    "N S E W AVE ST RD DR BLVD HWY LN CT PL RTE PKWY PLZ".split(),
))
GENERIC_NAMES = set(
    "the of and at hospital hospitals health healthcare care medical center centers system inc llc corp "
    "corporation company campus services associates facility rehabilitation regional university".split()
)
CURRENT_STATUSES = {"open", "listed"}


def street_key(address, state, zipcode):
    street = (address or "").upper().split(",", 1)[0]
    street = re.split(r"\s+(?:-\s+)?(?:(?:[0-9]+(?:ST|ND|RD|TH)\s+)?(?:FLOORS?|FL|SUITE|STE|UNIT|BLDG|BUILDING|GATE|PO BOX)\b)",
                      street, maxsplit=1)[0]
    parts = re.findall(r"[A-Z0-9]+", street.replace("'","").replace("’",""))
    if not parts or not state or not re.match(r"[0-9]{5}", zipcode or ""):
        return None
    if parts[0] == "ONE":
        parts[0] = "1"
    return state.upper(), zipcode[:5], tuple(ADDRESS_WORDS.get(word, word) for word in parts)


def name_key(name):
    return set(re.findall(r"[a-z0-9]+", name.lower().replace("’", "").replace("'", ""))) - GENERIC_NAMES


def matching_name(record, names):
    expected = [name_key(name) for name in names if name]
    for name in [record["organization_name"], *record["other_names"]]:
        tokens = name_key(name)
        if any(tokens and wanted and (tokens <= wanted or wanted <= tokens or len(tokens & wanted) >= 2)
               for wanted in expected):
            return True
    return False


# Site-specific address variants confirmed by a publisher or a reviewed CMS
# enrollment. Both the site ID and roster street must match before use.
# Source URLs and the exact evidence for each equivalence are in the review rows.
REVIEWED_STREETS = {
    "nj:state-trenton": ("100 Sullivan Way", ("101 Sullivan Way",)),
    "pa:111101": ("136 West Diamond Street", ("136 Diamond Street",)),
    "pa:23760101": ("1208 Langhorne Newtown Road", ("1208 Newton-Langhorne Road",)),
    "pa:550401": ("3401 Civic Center Boulevard", ("34th & Civic Center Boulevard", "34th and Civic Center Boulevard")),
    "pa:campus-chop-behavioral-crisis": ("501 South 54th Street", ("5301 Cedar Avenue",)),
    "pa:campus-jefferson-bucks": ("380 North Oxford Valley Road", ("380 Oxford Valley Road",)),
}


def practice_address(record, site):
    if record["enumeration_type"] != "NPI-2" or record["status"] != "A":
        return None
    key = street_key(site["address"], site["state"], site["zip"])
    if key is None:
        return None
    keys = {key}
    if reviewed := REVIEWED_STREETS.get(site["site_id"]):
        if key == street_key(reviewed[0], site["state"], site["zip"]):
            keys.update(street_key(street, site["state"], site["zip"]) for street in reviewed[1])
    return next((a for a in record["addresses"] if street_key(
        a["address_1"], a["state"], a["postal_code"]) in keys), None)


def snapshot_registry(snapshot):
    return {record["number"]: record for source in snapshot["sources"]
            if source["url"] == REGISTRY_SNAPSHOT for record in source["records"]}


def validate_provider_identities(rows, sites, snapshot):
    registry = snapshot_registry(snapshot)
    for row in rows:
        value = row["identifier"]
        if row["namespace"] == "ein" and not valid_ein(value):
            raise ValueError(f"Invalid EIN at {row['site_id']}: {value}")
        if row["namespace"] != "npi":
            continue
        record = registry.get(value) if valid_npi(value) else None
        if row["relationship"] == PARENT_NPI:
            if not record or record["enumeration_type"] != "NPI-2" or record["status"] != "A":
                raise ValueError(f"NPPES does not confirm an active parent organization NPI for {row['site_id']}: {value}")
            if "CMS enrollment" not in row["source_locator"]:
                raise ValueError(f"Parent NPI link lacks its CMS enrollment locator at {row['site_id']}: {value}")
        elif not record or not practice_address(record, sites[row["site_id"]]):
            raise ValueError(f"NPPES does not confirm a valid organizational NPI at {row['site_id']}: {value}")


def filings_by_ein():
    filings = json.loads((HERE.parents[1] / "irs-990" / "filings.json").read_text())
    latest = {}
    for row in sorted(filings, key=lambda r: (r["period_end"], r["return_id"])):
        if valid_ein(row["ein"]):
            latest[row["ein"]] = row
    return latest


def candidate_key(row):
    return row["site_id"], row["namespace"], row["identifier"]


def reconcile(cache, ids, sites):
    """Return candidate decisions and the NPPES records used to check the accepted links."""
    sites = {s["site_id"]: s for s in sites if s["status"] in CURRENT_STATUSES and s["site_kind"] != "program"}
    cms = defaultdict(dict)
    price_npi = defaultdict(dict)
    price_ein = defaultdict(dict)
    registry = {}
    for path in sorted((cache / "nppes").glob("*.json")):
        for record in json.loads(path.read_text()):
            registry[record["number"]] = record
    if not registry:
        raise ValueError("No NPPES organization records in the evidence cache")
    prices = price_records()
    for row in ids:
        sid = row["site_id"]
        if sid not in sites or row["namespace"] != "price-file" or row["identifier"] not in prices:
            continue
        price = prices[row["identifier"]]
        npis, eins = price_evidence(cache, price)
        url = price["fields"]["mrf_url"]
        for npi, locator in npis.items():
            price_npi[sid][npi] = url, locator
        for ein, filename in eins.items():
            price_ein[sid][ein] = url, "Publisher price-file filename " + filename

    for sid, npi, enrollment, extra in cms_candidates(cache, ids):
        if sid not in sites:
            continue
        record = registry.get(npi)
        site = sites[sid]
        # The supplemental enrollment table can include clinics, group practices
        # and providers at other campuses. Compare its hospital/unit records at
        # this site, or retain exact identifiers independently declared by its MRF.
        if extra and npi not in price_npi[sid] and not (
            record and record["primary_taxonomy"].startswith(("27", "28")) and practice_address(record, site)
        ):
            continue
        names = [site["name"], enrollment["ORGANIZATION NAME"], enrollment["DOING BUSINESS AS NAME"]]
        url = ADDITIONAL_NPIS if extra else PECOS
        locator = f"CMS enrollment {enrollment['ENROLLMENT ID']}, CCN {enrollment['CCN']}, NPI {npi}"
        if extra:
            locator += f"; CCN assigned by {PECOS}"
        # Prefer the primary enrollment when a second enrollment repeats the NPI.
        if not extra or npi not in cms[sid]:
            cms[sid][npi] = (url, locator, names)

    rows = []
    filings = filings_by_ein()
    for sid, site in sites.items():
        verified_cms = set()
        verified_price = set()
        numbers = cms[sid].keys() | price_npi[sid].keys()
        for npi in numbers:
            record = registry.get(npi)
            if not record or not practice_address(record, site):
                continue
            if npi in cms[sid] and matching_name(record, cms[sid][npi][2]):
                verified_cms.add(npi)
        names = [site["name"], *(name for number in sorted(verified_cms) for name in cms[sid][number][2])]
        for npi in price_npi[sid]:
            record = registry.get(npi)
            if not record or not practice_address(record, site):
                continue
            if npi in verified_cms or (
                record["primary_taxonomy"].startswith(("27", "28")) and matching_name(record, names)
            ):
                verified_price.add(npi)
        # Compare site-level claims. A file can list NPIs for several sites, so
        # identifiers at a different practice address cannot contest this site.
        accepted = verified_cms & verified_price if verified_cms and verified_price else verified_cms | verified_price
        for npi in sorted(numbers):
            record = registry.get(npi)
            address = practice_address(record, site) if record else None
            pecos = cms[sid].get(npi)
            mrf = price_npi[sid].get(npi)
            if address is None and pecos is None and record:
                # A file's other established practice locations belong to their
                # own sites. Keep out-of-scope NPIs out of this site's queue.
                if any(practice_address(record, other) for other in sites.values()):
                    continue
            url, locator = pecos[:2] if pecos else mrf
            if pecos and mrf:
                locator += f"; {mrf[1]} at {mrf[0]}"
            provider = registry_url(npi)
            if address:
                locator += (f"; NPPES Type 2, {record['organization_name']}, "
                            f"{address['address_1']}, {address['city']}, {address['state']} {address['postal_code']} ({provider})")
            if npi not in accepted:
                reason = "NPPES type, status or practice address unconfirmed"
                if address:
                    reason = ("site-level enrollment and price-file NPI claims differ" if npi in verified_cms | verified_price
                              else "NPPES organization name needs review")
                locator = f"{reason}; {locator}; registry {provider}"
            rows.append(identity(sid, "npi", npi, AUTO_NPI if npi in accepted else REVIEW, url, locator))

        for ein, (url, locator) in sorted(price_ein[sid].items()):
            filing = filings.get(ein)
            if filing and len(price_ein[sid]) == 1:
                locator += (f"; Form 990 filer {filing['name']}, {filing['member']}, "
                            f"/Return/ReturnHeader/Filer/EIN ({filing['archive']})")
                rows.append(identity(sid, "ein", ein, AUTO_EIN, url, locator))
            else:
                reason = "Multiple price-file EIN claims" if len(price_ein[sid]) > 1 else "Second EIN source needed"
                rows.append(identity(sid, "ein", ein, REVIEW, url, f"{reason}; {locator}"))
    return rows, registry


def retain_decisions(candidates, registry, sites, reviewed_on):
    from datetime import date

    reviewed_on = date.fromisoformat(reviewed_on).isoformat()
    review_path = HERE / "reviewed-additional.jsonl"
    reviews = read_lines(review_path)
    manual = [r for r in reviews if r["namespace"] not in IDENTIFIER_NAMESPACES or r["relationship"] not in AUTO_RELATIONSHIPS]
    manual_keys = {candidate_key(r) for r in manual}
    rows = [*manual, *sorted((r for r in candidates if candidate_key(r) not in manual_keys), key=candidate_key)]
    index = {site["site_id"]: site for site in sites}
    published = [r for r in rows if r["relationship"] not in UNPUBLISHED_RELATIONSHIPS]
    numbers = {r["identifier"] for r in published if r["namespace"] == "npi"}
    snapshot = HERE / "snapshot.json"
    manifest = json.loads(snapshot.read_text())
    manifest["sources"] = [entry for entry in manifest["sources"] if entry["url"] != REGISTRY_SNAPSHOT]
    manifest["sources"].append({
        "url": REGISTRY_SNAPSHOT,
        "reviewed_on": reviewed_on,
        "records": [registry[npi] for npi in sorted(numbers & registry.keys())],
    })
    validate_provider_identities(published, index, manifest)
    # Keep the existing review input and its row schema. The roster collector
    # consumes these decisions the same way it consumes other reviewed links.
    temporary = snapshot.with_suffix(".part")
    temporary.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(snapshot)
    temporary = review_path.with_suffix(".part")
    write_rows(temporary, rows)
    temporary.replace(review_path)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--price-inputs", type=Path, help="Optional directory of retained publisher .raw files.")
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--reviewed-on", help="Write the candidate decisions and NPPES evidence for this YYYY-MM-DD.")
    args = parser.parse_args()
    ids = read_lines(HERE / "identities.jsonl")
    if args.fetch:
        fetch(args.cache, ids, args.price_inputs)
    if args.reviewed_on or not args.fetch:
        sites = read_lines(HERE / "sites.jsonl")
        rows, registry = reconcile(args.cache, ids, sites)
        if args.reviewed_on:
            rows = retain_decisions(rows, registry, sites, args.reviewed_on)
        for namespace in sorted(IDENTIFIER_NAMESPACES):
            subset = [row for row in rows if row["namespace"] == namespace]
            queued = sum(row["relationship"] in {REVIEW, UNRESOLVED} for row in subset)
            supported = sum(row["relationship"] not in UNPUBLISHED_RELATIONSHIPS for row in subset)
            print(f"{namespace}: {supported} supported links, {queued} for review")


if __name__ == "__main__":
    main()
