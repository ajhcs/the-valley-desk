"""Build the reviewed nine-county hospital and campus roster from publisher directories."""
import argparse
import csv
import hashlib
import html
import json
import re
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode


HERE = Path(__file__).resolve().parent
WAVES = HERE.parents[1] / "waves"
PA = {"Bucks": "42017", "Chester": "42029", "Delaware": "42045", "Montgomery": "42091", "Philadelphia": "42101"}
NJ = {"Burlington": "34005", "Camden": "34007", "Gloucester": "34015", "Mercer": "34021"}
PA_BASE = "https://sais.health.pa.gov/CommonPOC/content/publiccommonpoc/"
GIS = "https://mapservices.pasda.psu.edu/server/rest/services/pasda/DepHealth/MapServer/5"
NJ_DATA = "https://data.nj.gov/resource/mrzk-zrvp.json"
NJ_PORTAL = "https://healthapps.nj.gov/facilities/acSetSearch.aspx?by=name"
PECOS = "https://data.cms.gov/sites/default/files/2026-11/68a679e0-ec3c-4c6f-98cf-566084547755/Hospital_Enrollments_2026.11.12.csv"
ADDITIONAL = "https://data.cms.gov/sites/default/files/2026-11/Hospital_Additional_Addresses_2026.11.12.csv"
POS = "https://data.cms.gov/sites/default/files/2026-10/e5a8afbb-a1f4-4d3b-bdb9-3968e194da0e/Hospital_and_other.DATA.Q3_2026.csv"
GIS_ID = {"BEHAVIORAL WELLNESS CENTER AT GIRARD, THE": "24500101", "ST JOHN VIANNEY HOSPITAL": "14650101"}
NJ_TYPES = {"SPECIAL HOSPITAL HOSP-ACU", "CHILDREN REHABILITATION HOSPITAL", "GENERAL ACUTE CARE HOSPITAL",
            "COMPREHENSIVE REHABILITATION HOSPITAL", "PSYCHIATRIC HOSPITAL", "SPECIAL HOSPITAL",
            "SPECIAL HOSPITAL HOSP-LT", "SPECIAL HOSPITAL - PSYCHIATRIC"}


def pa_directory(county):
    return PA_BASE + "commonpocselect.asp?" + urlencode({"factype": "01", "formSubmitted": "normalSearch", "selCty": county.upper()})


def source_urls():
    urls = {"pa.json": GIS + "/query?" + urlencode({"where": "1=1", "outFields": "*", "returnGeometry": "false", "f": "json"}),
            "nj.json": NJ_DATA + "?" + urlencode({"$select": "facid,lic,licensed_name,facility_type,address,fac_addr_2,fac_city,fac_st,zip,county,hospbedtotal,lic_expires", "$limit": 50000}),
            "cms-additional.csv": ADDITIONAL, "cms-enrollments.csv": PECOS, "cms-pos.csv": POS}
    urls.update({f"pa-dir-{county}.html": pa_directory(county) for county in PA})
    return urls


def fetch(cache):
    import requests

    cache.mkdir(exist_ok=True, parents=True)
    for filename, url in source_urls().items():
        with requests.get(url, stream=True, timeout=120) as r:
            r.raise_for_status()
            with (cache / filename).open("wb") as dest:
                for chunk in r.iter_content(1024 * 1024):
                    dest.write(chunk)

    with requests.Session() as session:
        form = session.get(NJ_PORTAL, timeout=40)
        form.raise_for_status()
        inputs = re.findall(r'<input type="hidden" name="([^"]+)"[^>]*value="([^"]*)"', form.text, re.I)
        fields = {k: html.unescape(v) for k, v in inputs}
        fields.update({f"ctl00$middleContent$cbType${i}": code for i, code in [(0,"2"), (1,"3"), (4,"6"), (5,"10")]})
        fields["ctl00$middleContent$btnGetList"] = "Start Search"
        response = session.post(NJ_PORTAL, data=fields, timeout=60)
        response.raise_for_status()
        (cache / "nj-hosp-dir.html").write_bytes(response.content)


def nj_portal_rows(text):
    by_county = re.split(r'<td align="center" colspan="2" class="header">([^<]+)</td>', text)
    return {(NJ[county], html.unescape(name)) for county, body in zip(by_county[1::2], by_county[2::2]) if county in NJ
            for name in re.findall(r'<a id="middleContent_rpCounty_rpFacility[^>]*>([^<]+)</a>', body)}


def site(site_id, name, state, fips, address, city, zipcode, facility_type, status, kind, denominator, url, locator, state_id=None):
    return dict(site_id=site_id, state_facility_id=state_id, name=name, state=state, county_fips=fips, address=address,
                city=city, zip=zipcode, facility_type=facility_type, status=status, site_kind=kind,
                in_hospital_denominator=denominator, source_url=url, source_locator=locator)


def identity(site_id, namespace, value, relationship, url, locator):
    return dict(site_id=site_id, namespace=namespace, identifier=value, relationship=relationship, source_url=url, source_locator=locator)


def parse_pa(text, county, gis):
    sites = []
    for block in re.findall(r'<tr><td align=left><b>(.*?)</tr>', text, re.I | re.S):
        name = html.unescape(block.split('</b>', 1)[0]).strip()
        status, address_block = re.search(r'Status:</b> ([^<]+)<br>(.*?)(?:\(\d{3}\)|<a |</td>)', block, re.I | re.S).groups()
        address_lines = [html.unescape(p).strip() for p in re.split(r'<br\s*/?>', address_block, flags=re.I)]
        city_idx = next(i for i, line in enumerate(address_lines) if re.fullmatch(r'.+, PA \d{5}(?:-\d{4})?', line))
        city, zipcode = address_lines[city_idx].rsplit(', PA ', 1)
        address = ', '.join(filter(None, address_lines[:city_idx]))
        match = re.search(r'FACID=([^&"]+)', block, re.I)
        if match:
            state_id = match[1]
            url = PA_BASE + "QAsurvey.asp?" + urlencode({"FACID": state_id, "PAGE": "1", "SurveyType": "H"})
            locator = f"Hospital directory, {county} County, FACID {state_id}; status {status}"
        else:
            state_id = GIS_ID[name]
            place = gis[state_id]
            if place["COUNTY"] != county or str(place["ZIP_CODE"]) != zipcode or place["STREET"].split()[0] != address.split()[0]:
                raise ValueError(f"Unverified PA directory identity: {name}")
            url, locator = pa_directory(county), f"Hospital directory, {county} County, {name}; PA DOH hospital GIS ID {state_id}"
        kind = "program" if "TRANSPLANT CENT" in name else "hospital"
        sites.append(site("pa:" + state_id, name, "PA", PA[county], address, city, zipcode, "Hospital" if kind == "hospital" else "Transplant program",
                          status.lower(), kind, kind == "hospital" and status.lower() == "open", url, locator, state_id))
    if not sites:
        raise ValueError(f"No hospital directory rows in {county}")
    return sites


def write_rows(path, rows):
    path.write_text("".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in rows), encoding="utf-8")


def read_lines(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line]


def csv_rows(path):
    with path.open(encoding="utf-8-sig", newline="", errors="replace") as stream:
        yield from csv.DictReader(stream)


def regional_sites(cache):
    gis = {str(r["attributes"].get("ID") or r["attributes"]["ID_NUMBER"]): r["attributes"] for r in json.loads((cache / "pa.json").read_text())["features"]}
    sites, ids = [], []
    for county in PA:
        sites.extend(parse_pa((cache / f"pa-dir-{county}.html").read_text(encoding="latin1"), county, gis))
    for r in json.loads((cache / "nj.json").read_text()):
        county = r["county"].title()
        if county not in NJ or r["facility_type"] not in NJ_TYPES:
            continue
        state_id = r["facid"]
        name = r["licensed_name"].removesuffix(f" ({state_id})")
        url = NJ_DATA + "?" + urlencode({"facid": state_id})
        locator = f"NJ DOH facility licensing directory, FACID {state_id}, license {r['lic']}"
        key = "nj:" + state_id
        sites.append(site(key, name, "NJ", NJ[county], r["address"].splitlines()[0].strip(), r["fac_city"], r["zip"],
                          r["facility_type"], "listed", "hospital", True, url, locator, state_id))
        ids.append(identity(key, "nj-hospital-license", r["lic"], "licensed-facility", url, locator))
    portal_names = nj_portal_rows((cache / "nj-hosp-dir.html").read_text())
    dataset_names = {(s["county_fips"], s["name"]) for s in sites if s["state"] == "NJ"}
    if portal_names != dataset_names:
        raise ValueError(f"Review NJ portal and open-data listing differences: {sorted(portal_names ^ dataset_names)}")
    sites.extend(read_lines(HERE / "supplemental.jsonl"))
    return sites, ids


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", required=True, type=Path)
    parser.add_argument("--fetch", action="store_true")
    parser.add_argument("--reviewed-on", help="Recreate the source snapshot manifest for the stated YYYY-MM-DD review date.")
    args = parser.parse_args()
    if args.fetch:
        fetch(args.cache)
    sites, ids = regional_sites(args.cache)
    sites.sort(key=lambda s: s["site_id"])
    if len({r["site_id"] for r in sites}) != len(sites):
        raise ValueError("Duplicate site IDs")
    from crosswalk import build_identities
    from provider_identities import REGISTRY_SNAPSHOT, validate_provider_identities
    ids.extend(build_identities(args.cache, sites))
    site_ids = {r["site_id"] for r in sites}
    keys = [(r["site_id"], r["namespace"], r["identifier"]) for r in ids]
    if len(set(keys)) != len(keys) or any(sid not in site_ids for sid, _, _ in keys):
        raise ValueError("Invalid site identity links")
    snapshot_path = HERE / "snapshot.json"
    snapshot = json.loads(snapshot_path.read_text())
    validate_provider_identities(ids, {s["site_id"]: s for s in sites}, snapshot)
    write_rows(HERE / "sites.jsonl", sites)
    write_rows(HERE / "identities.jsonl", sorted(ids, key=lambda r: (r["site_id"], r["namespace"], r["identifier"])))
    if args.reviewed_on:
        from datetime import date
        bounds = {"reviewed_on": date.fromisoformat(args.reviewed_on).isoformat(), "sources": []}
        for filename, url in source_urls().items():
            digest = hashlib.sha256((args.cache / filename).read_bytes()).hexdigest()
            bounds["sources"].append({"file": filename, "url": url, "sha256": digest})
        # ASP.NET response bodies include session state. Hash the checked regional listing.
        regional = sorted(nj_portal_rows((args.cache / "nj-hosp-dir.html").read_text()))
        value = json.dumps(regional, separators=(",", ":"), ensure_ascii=False).encode()
        bounds["sources"].append({"file": "nj-hosp-dir.html", "url": NJ_PORTAL,
                                  "checked_rows": len(regional), "regional_listing_sha256": hashlib.sha256(value).hexdigest()})
        bounds["sources"].extend(entry for entry in snapshot["sources"] if entry["url"] == REGISTRY_SNAPSHOT)
        snapshot_path.write_text(json.dumps(bounds, indent=2) + "\n")
    print(len(sites), Counter(s["county_fips"] for s in sites if s["in_hospital_denominator"]), len(ids))


if __name__ == "__main__":
    main()
