"""Resolve individually reviewed publisher keys, retaining source geography and evidence."""
from collections import defaultdict

from collect import ADDITIONAL, HERE, PECOS, POS, WAVES, csv_rows, identity, read_lines
from provider_identities import UNPUBLISHED_RELATIONSHIPS


def cms_rows(cache, sites):
    pos = {r["PRVDR_NUM"]: r for r in csv_rows(cache/"cms-pos.csv") if r["PRVDR_CTGRY_CD"] == "01"}
    enroll = {r["ENROLLMENT ID"]: r for r in csv_rows(cache/"cms-enrollments.csv")}
    additional = defaultdict(list)
    for row in csv_rows(cache/"cms-additional.csv"):
        additional[(row["ENROLLMENT ID"], row["ADDRESS LINE 1"])].append(row)
    for mapping in csv_rows(HERE/"reviewed-cms.csv"):
        sid, ccn, source, selector = (mapping[k] for k in ["site_id", "ccn", "source", "selector"])
        if source == "pos":
            row = pos[ccn]
            url = POS
            locator = f"CMS Provider of Services Q3 2026, {ccn}, {row['FAC_NAME']}, {row['ST_ADR']}, {row['CITY_NAME']}, {row['ZIP_CD']}"
            if date := row['TRMNTN_EXPRTN_DT']:
                locator += f", termination field {date}"
        else:
            enrollment_id, _, address = selector.partition(" ")
            row = enroll[enrollment_id]
            if row["CCN"] != ccn:
                raise ValueError(f"CMS enrollment/CCN changed for {sid}")
            url = PECOS
            if source == "additional":
                url = ADDITIONAL
                rows = additional[(enrollment_id, address)]
                if not rows:
                    raise ValueError(f"Missing CMS enrollment address for {sid}")
                row = rows[0]
            label = row.get("DOING BUSINESS AS NAME") or row.get("ORGANIZATION NAME") or row["ADDRESS LINE 2"]
            locator = f"Nov 2026 CMS enrollment {enrollment_id}, CCN {ccn}, {label}, {row['ADDRESS LINE 1']}, {row['CITY']}, {row['ZIP CODE']}"
        relationship = "reporting-facility"
        if sites[sid]["site_kind"] == "campus" or source == "additional":
            relationship = "shared-reporting-unit"
        if sites[sid]["site_kind"] == "program":
            relationship = "reported-program"
        if sites[sid]["status"] in {"closed", "historical-provider"}:
            relationship = "historical-provider"
        yield identity(sid, "cms-ccn", ccn, relationship, url, locator)


def wave_rows(sites):
    rows = {}
    for wave in ["hospital-prices","hospital-capacity"]:
        for r in read_lines(WAVES/wave/"records.jsonl"):
            if wave == "hospital-prices" and r["record_type"] != "hospital-price-file":
                continue
            rows.setdefault((wave, r["subject_id"]), r)
    for m in csv_rows(HERE/"reviewed-wave.csv"):
        site_id, wave, subject = m["site_id"], m["wave"], m["subject_id"]
        r = rows[(wave, subject)]
        namespace = subject.split(":", 1)[0]
        if wave == "hospital-prices":
            locations = r["fields"]["locations"]
            if sites[site_id]["county_fips"] not in {loc["county_fips"] for loc in locations}:
                raise ValueError(f"Price index has no matching county for {subject} at {site_id}")
            metadata_locations = r["fields"].get("file_location_as_reported") or ""
            multiple = len(locations) > 1 or "|" in metadata_locations or len(r["fields"].get("file_county_fips") or []) > 1
            relationship = "shared-price-file" if multiple else "indexed-file"
            locator = "Hospital price file disclosure: " + "; ".join(loc["location"] for loc in locations)
            url = locations[0]["source_page"]
        else:
            if sites[site_id]["county_fips"] != r["county_fips"]:
                raise ValueError(f"Questionnaire county mismatch for {subject}")
            relationship, url, locator = "reporting-facility", r["source_url"], r["source_locator"]
        yield identity(site_id, namespace, subject, relationship, url, locator)


def build_identities(cache, site_rows):
    sites = {r["site_id"]: r for r in site_rows}
    yield from (row for row in read_lines(HERE / "reviewed-additional.jsonl")
                if row["relationship"] not in UNPUBLISHED_RELATIONSHIPS)
    yield from cms_rows(cache, sites)
    yield from wave_rows(sites)
    for sid, station, file in [
        ("pa:7404VA", "542", "2025/04/FY25AreaCoatesvillePIA.pdf"),
        ("pa:7401VA", "642", "2025/12/FY26AreaPhiladelphiaPIA.pdf#page=2"),
    ]:
        yield identity(sid, "va-station", station, "reporting-facility",
                       "https://department.va.gov/privacy/wp-content/uploads/sites/5/" + file,
                       f"VA privacy impact assessment, VA station {station}")
    for s in site_rows:
        if s["state"] == "NJ" and s["state_facility_id"]:
            yield identity(s["site_id"], "nj-facility", s["state_facility_id"], "licensed-facility", s["source_url"], s["source_locator"])
