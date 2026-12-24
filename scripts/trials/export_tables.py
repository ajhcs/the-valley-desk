"""Flat tables for loading, from clinical-studies-extended.jsonl.

usage: python3 export_tables.py RUN_DIR OUT_DIR
  study-sites.jsonl.gz       one row per study site: id, position, facility, display name, city, ZIP, county, status,
                             kind, flags, institution ids (the site's own pair of institution and county)
  condition-names.jsonl.gz   each registry standard condition heading with the typed names sponsors used for it, taken
                             only from studies that list one typed name and one heading (no guessing)
  study-institution-counties.jsonl.gz  one row per study, institution and county that a site supports
All gzip files carry mtime 0 and sorted keys so the same input gives the same bytes.
"""
import collections
import gzip
import json
from pathlib import Path
import sys


def write(path, rows):
    with gzip.GzipFile(path, "wb", mtime=0) as stream:
        for row in rows:
            stream.write((json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode())


def main(run, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    sites, pairs, headings = [], [], collections.defaultdict(collections.Counter)
    for line in (Path(run) / "clinical-studies-extended.jsonl").open(encoding="utf-8"):
        row = json.loads(line)
        for position, site in enumerate(row["sites"]):
            sites.append({"id": row["id"], "position": position, **{k: site[k] for k in (
                "facility", "display_name", "city", "state", "zip", "county", "status", "kind", "flags", "institution_ids")},
                "city_published": site.get("city_published"), "match": site["match"]})
        for pair in row["institution_counties"]:
            county, institution = pair.split(":", 1)
            pairs.append({"id": row["id"], "county": county, "institution": institution})
        if len(row["conditions"]) == 1 and len(row["conditions_mesh"]) == 1:
            headings[row["conditions_mesh"][0]][row["conditions"][0]] += 1
    names = [{"heading": h, "studies": sum(c.values()),
              "typed_names": [{"name": n, "studies": k} for n, k in sorted(c.items(), key=lambda x: (-x[1], x[0]))]}
             for h, c in sorted(headings.items())]
    write(out / "study-sites.jsonl.gz", sites)
    write(out / "study-institution-counties.jsonl.gz", pairs)
    write(out / "condition-names.jsonl.gz", names)
    print(json.dumps({"sites": len(sites), "pairs": len(pairs), "headings": len(names)}))


if __name__ == "__main__":
    main(*sys.argv[1:3])
