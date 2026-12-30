"""Read a local SQLite snapshot and audit or prepare guarded study updates. Never executes a remote command."""
import argparse
from collections import Counter
import json
import os
from pathlib import Path
import sqlite3
import sys

import study_records as studies


def quote(value):
    if "\0" in value:
        raise ValueError("Unexpected NUL")
    return "'" + value.replace("'", "''") + "'"


def refreshed_site(site, *, extended, classified, hide_only):
    """Keep prior display restrictions during a correction, including the Worker's unclassified fallback."""
    if site.get("kind") in ("person", "placeholder"):
        return studies.extended_site(site)
    previous = site.get("display_name")
    if hide_only:
        if not classified and previous not in studies.MASKED_LABELS:
            return {**site, "display_name": "Site not named"}
        if previous and previous != site["facility"]:
            # Check an explicit label for new risks without replacing it with the raw facility.
            return studies.extended_site(site)
    if not extended and site.get("kind") != "office":
        original = {key: site[key] for key in studies.SITE}
        update = studies.legacy_site(original)
        if previous in studies.MASKED_LABELS and not studies.place_evidence(site, site["facility"]):
            update["display_name"] = previous
        return {**site, **update}
    if not hide_only and previous == "Site not named" and studies.place_evidence(site, site["facility"]):
        site = {k: v for k, v in site.items() if k != "display_name"}
    return studies.extended_site(site)


def refreshed(record, details, *, hide_only=False):
    """Rebuild only the public site projections and search fields from held source facts."""
    row = json.loads(record)
    if not row.get("sites") or row.get("site_labels_version", 0) > studies.SITE_LABELS_VERSION:
        raise ValueError("Unsupported site shape or version for " + row["id"])
    extended = "sites_total" in row
    if extended:
        if not details:
            raise ValueError("Missing extended study headings for " + row["id"])
        detail = json.loads(details)
        if detail["id"] != row["id"]:
            raise ValueError("Mismatched study details")
        headings = detail["conditions_mesh"]
    else:
        headings = []
    classified = row.get("site_labels_version") == studies.SITE_LABELS_VERSION
    row["sites"] = [refreshed_site(site, extended=extended, classified=classified, hide_only=hide_only)
                    for site in row["sites"]]
    row["site_labels_version"] = studies.SITE_LABELS_VERSION
    new = record if row == json.loads(record) else json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return new, studies.listing_keywords(row, headings)


def plan(db, *, hide_only=False):
    has_details = db.execute("SELECT 1 FROM sqlite_master WHERE name='research_study_details'").fetchone()
    details_sql = "(SELECT record FROM research_study_details WHERE id=l.id)" if has_details else "NULL"
    for identifier, record, keywords, details in db.execute(
            f"SELECT id,record,keywords,{details_sql} FROM research_listings l WHERE kind='study' ORDER BY id"):
        data = json.loads(record)
        if data["id"] != identifier:
            raise ValueError("Mismatched study listing")
        new, text = refreshed(record, details, hide_only=hide_only)
        if new == record and text == keywords:
            yield None
            continue
        # One atomic UPDATE per study. The existing trigger replaces its FTS entry.
        guard = ""
        if "sites_total" in data:
            guard = f" AND EXISTS(SELECT 1 FROM research_study_details WHERE id={quote(identifier)} AND record={quote(details)})"
        statement = (f"UPDATE research_listings SET record={quote(new)},keywords={quote(text)} "
                     f"WHERE kind='study' AND id={quote(identifier)} AND record={quote(record)} "
                     f"AND keywords={quote(keywords)}{guard};")
        if len(statement.encode()) > 100000:
            raise ValueError("Use the chunked original input loader for oversized study " + identifier)
        yield statement


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    policy = parser.add_mutually_exclusive_group()
    policy.add_argument("--hide-only", dest="hide_only", action="store_true", default=True,
                        help="Keep prior masks and pre-classification fallback labels in display and search (default).")
    policy.add_argument("--restore-places", dest="hide_only", action="store_false",
                        help="Reevaluate previously masked places. Use only after reviewing the proposed disclosures.")
    parser.add_argument("--emit", type=Path, help="New private SQL file. Without this option, fail if any study needs refresh.")
    args = parser.parse_args()
    db = sqlite3.connect(args.snapshot.resolve().as_uri() + "?mode=ro", uri=True)
    db.execute("PRAGMA query_only=ON")
    db.execute("BEGIN")
    counts = Counter(studies=0, changed=0)
    output = open(args.emit, "x", encoding="utf8", opener=lambda path, flags: os.open(path, flags, 0o600)) if args.emit else None
    try:
        for statement in plan(db, hide_only=args.hide_only):
            counts["studies"] += 1
            if statement:
                counts["changed"] += 1
                if output:
                    output.write(statement + "\n")
        if not counts["studies"]:
            raise ValueError("No studies to verify")
    except Exception:
        if output:
            args.emit.unlink()
        raise
    finally:
        if output:
            output.close()
        db.close()
    print(json.dumps(counts, sort_keys=True))
    return int(not output and counts["changed"] > 0)


if __name__ == "__main__":
    sys.exit(main())
