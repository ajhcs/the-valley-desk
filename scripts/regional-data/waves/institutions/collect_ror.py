#!/usr/bin/env python3
"""Refresh the seven verified fixed-ID ROR profiles."""
import json
from urllib import request
from urllib.parse import urlparse

API = "https://api.ror.org/v2/organizations"
MAX_BODY = 128 * 1024
# Repository IDs are bound to reviewed ROR IDs. Names and hosts detect identity drift.
ORGANIZATIONS = (
    ("rowan-university", "049v69k10", "Rowan University", "www.rowan.edu"),
    ("upenn", "00b30xv10", "University of Pennsylvania", "www.upenn.edu"),
    ("drexel", "04bdffz58", "Drexel University", "drexel.edu"),
    ("temple-university", "00kx1jb78", "Temple University", "www.temple.edu"),
    ("thomas-jefferson-university", "00ysqcn41", "Thomas Jefferson University", "www.jefferson.edu"),
    ("chop", "01z7r7q48", "Children's Hospital of Philadelphia", "www.chop.edu"),
    ("cooper-medical-school", "007evha27", "Cooper Medical School of Rowan University", "www.rowan.edu"),
)
BY_ROR = {f"https://ror.org/{ror}": (subject, name) for subject, ror, name, _ in ORGANIZATIONS}
RELATIONSHIPS = {
    "rowan-university": {("cooper-medical-school", "child")},
    "cooper-medical-school": {("rowan-university", "parent")},
    "upenn": {("chop", "related")},
    "chop": {("upenn", "related")},
}


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(ror_id):
    opener = request.build_opener(NoRedirect())
    endpoint = request.Request(f"{API}/{ror_id}", headers={"Accept": "application/json"})
    with opener.open(endpoint, timeout=15) as response:
        if response.headers.get_content_type() != "application/json":
            raise ValueError(f"{ror_id}: expected a JSON response")
        body = response.read(MAX_BODY + 1)
    if len(body) > MAX_BODY:
        raise ValueError(f"{ror_id}: response exceeds size limit")
    return json.loads(body)


def project(subject_id, ror_id, expected_name, expected_host, source):
    if source["id"] != f"https://ror.org/{ror_id}" or source["status"] != "active":
        raise ValueError(f"{subject_id}: ROR identity/status changed")
    names = [item["value"] for item in source["names"] if "ror_display" in item["types"]]
    hosts = [
        urlparse(item["value"]).hostname
        for item in source["links"]
        if item["type"] == "website"
    ]
    if names != [expected_name] or expected_host not in hosts:
        raise ValueError(f"{subject_id}: ROR name or website host changed")
    links = []
    for relationship in source["relationships"]:
        target_ror = relationship["id"]
        if target_ror not in BY_ROR:
            continue
        target_id, target_name = BY_ROR[target_ror]
        if relationship["label"] != target_name:
            raise ValueError(f"{subject_id}: ROR relationship label changed")
        links.append({
            "subject_id": target_id,
            "ror": target_ror,
            "label": relationship["label"],
            "type": relationship["type"],
        })
    pairs = {(link["subject_id"], link["type"]) for link in links}
    if pairs != RELATIONSHIPS.get(subject_id, set()) or len(pairs) != len(links):
        raise ValueError(f"{subject_id}: reviewed ROR relationships changed")
    return {
        "id": f"institutions:profile:{subject_id}",
        "source_id": "ror-registry",
        "subject_id": subject_id,
        "subject_type": "research-organization",
        "record_type": "organization_profile",
        "period_start": None,
        "period_end": None,
        "county_fips": None,
        "status": "reported",
        "source_record_id": ror_id,
        "source_url": f"{API}/{ror_id}",
        "source_locator": "id, names, status, relationships",
        "fields": {
            "name": names[0],
            "ror": source["id"],
            "registry_status": source["status"],
            "registry_relationships": links,
        },
    }


def records(get=fetch):
    return [
        project(subject_id, ror_id, name, host, get(ror_id))
        for subject_id, ror_id, name, host in ORGANIZATIONS
    ]


def main():
    rows = records()
    print("\n".join(json.dumps(row, ensure_ascii=False) for row in rows))


if __name__ == "__main__":
    main()
