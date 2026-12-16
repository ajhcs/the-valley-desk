"""Download the disease-context sources into RAW and write sources.json.

Usage: python3 -I fetch_disease.py RAW [--only-missing]

RAW is the shared raw folder (/workspace/build/builderbob/tvd-code-meanings-20261215/raw). Files go
under RAW/context/disease/<source>/. Requests go one at a time, with a pause, under a generic
client name. Nothing here parses downloaded content beyond hashing it. A file downloaded in this run
is stamped with today's UTC date; a file kept from an earlier run keeps the date in sources.json.
"""
import datetime
import hashlib
import json
import os
import sys
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import disease_spec as spec  # noqa: E402

USER_AGENT = "curl/8.5.0"
PAUSE = 1.0


def fetch(url, dest):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=300) as resp:
        data = resp.read()
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, dest)
    time.sleep(PAUSE)


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return os.path.getsize(path), h.hexdigest()


def places_url(view):
    q = {
        "$select": ",".join(spec.PLACES_FIELDS),
        "$where": spec.PLACES_WHERE,
        "$order": "locationid,measureid,datavaluetypeid,year",
        "$limit": "50000",
    }
    return f"https://data.cdc.gov/resource/{view}.json?" + urllib.parse.urlencode(q)


LABEL_PERIOD = "Current label version as served on {date} (version and effective date are read from the file)"


def plan():
    items = [dict(spec.USCS_SOURCE)]
    for p in spec.PLACES_SOURCES:
        items.append({
            "id": p["id"],
            "kind": "cdc_places_county",
            "url": places_url(p["view"]),
            "path": p["path"],
            "publisher": "Centers for Disease Control and Prevention, Division of Population Health",
            "effective_period": p["release"],
            "data_year": p["data_year"],
            "license_basis": spec.CDC_LICENSE,
        })
        if p["reused_from"]:
            items[-1]["reused_from"] = p["reused_from"]
            items[-1]["reuse_note"] = ("The Commons pin defines this Socrata view and nine-county filter but keeps no "
                                       "local snapshot, so its query was run again with the pin's fields.")
        else:
            items[-1]["note"] = p["why"]
    seen = set()
    for code in sorted(spec.DRUG_LABELS):
        for name, setid in spec.DRUG_LABELS[code]:
            if setid in seen:
                continue
            seen.add(setid)
            items.append({
                "id": f"dailymed-spl-{setid}",
                "kind": "fda_spl_label",
                "label_name": name,
                "billing_code": code,
                "url": spec.DAILYMED_SPL_URL.format(setid=setid),
                "path": f"context/disease/dailymed-spl/{setid}.xml",
                "publisher": "U.S. Food and Drug Administration via National Library of Medicine DailyMed",
                "effective_period": LABEL_PERIOD.format(date=spec.RETRIEVED),
                "license_basis": spec.DAILYMED_LICENSE,
            })
    return items


def main(argv):
    raw = argv[1]
    only_missing = "--only-missing" in argv
    today = datetime.datetime.now(datetime.timezone.utc).date().isoformat()
    prev = {}
    if os.path.exists(os.path.join(HERE, "sources.json")):
        with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as fh:
            prev = {s["id"]: s for s in json.load(fh)["sources"]}
    out = []
    for item in plan():
        dest = os.path.join(raw, item["path"])
        fetched = False
        if not (only_missing and os.path.exists(dest)):
            if item["kind"] == "uscs_ascii" and os.path.exists(dest):
                pass  # downloaded once by hand on 2026-12-15 from the same URL
            else:
                print("GET", item["url"], file=sys.stderr)
                fetch(item["url"], dest)
                fetched = True
        size, sha = digest(dest)
        entry = dict(item)
        retrieved = spec.RETRIEVED
        if fetched:
            retrieved = today
            if item["kind"] == "fda_spl_label":
                entry["effective_period"] = LABEL_PERIOD.format(date=today)
        elif item["id"] in prev:
            old = prev[item["id"]]
            if (old["bytes"], old["sha256"]) != (size, sha):
                raise SystemExit(f"{item['id']}: file on disk differs from sources.json; fetch it again")
            retrieved = old["retrieved"]
            entry["effective_period"] = old["effective_period"]
        entry.update({"bytes": size, "sha256": sha, "retrieved": retrieved})
        out.append(entry)
    doc = {"version": 1, "retrieved": spec.RETRIEVED, "sources": out}
    with open(os.path.join(HERE, "sources.json"), "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=2, sort_keys=True, ensure_ascii=False)
        fh.write("\n")
    print(len(out), "sources", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv)
