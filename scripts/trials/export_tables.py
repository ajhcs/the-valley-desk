"""Flat tables for loading, from clinical-studies-extended.jsonl.

usage: python3 export_tables.py RUN_DIR OUT_DIR
  study-sites.jsonl.gz       one row per study site: id, position, public facility label, city, ZIP, county, site status,
                             overall status, registry update and Desk check dates,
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

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ops"))
from study_records import public_site_name


def write(path, rows):
    with gzip.GzipFile(path, "wb", mtime=0) as stream:
        for row in rows:
            stream.write((json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n").encode())


def records(run):
    with (Path(run) / "clinical-studies-extended.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def main(run, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    sites, pairs, headings = [], [], collections.defaultdict(collections.Counter)
    for row in records(run):
        for position, site in enumerate(row["sites"]):
            label = public_site_name(site)
            # Match evidence can repeat the original label even after the public
            # display name was replaced with a safe institution name.
            withhold = label != site["facility"] or label in ("Site not named", "Site name not published")
            sites.append({"id": row["id"], "position": position, "facility": label, "display_name": label,
                "overall_status": row["status"], "last_updated": row["last_updated"], "checked": row["checked"],
                **{k: site[k] for k in (
                "city", "state", "zip", "county", "status", "kind", "flags", "institution_ids")},
                "city_published": site.get("city_published"), "match": None if withhold else site["match"]})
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
