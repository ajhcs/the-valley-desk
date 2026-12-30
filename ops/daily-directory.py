"""Collect and load The Valley Desk's daily public directory changes."""

import argparse
from collections import Counter
from datetime import date, datetime, timedelta
import fcntl
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import unquote, urlsplit
from uuid import uuid4
from zoneinfo import ZoneInfo

from daily_summary import PROGRESS, expect, refresh as refresh_summary
from daily_d1 import (
    D1, INBOX, KINDS, LISTINGS, PROJECTS, REMOVALS, command, compact, live_checks, quote, save, snapshot, snapshot_guard,
)
from daily_public_sources import collect_publications, discover_projects, qualify_repository, refresh_projects, roster_from_public
from daily_notify import queue
import daily_datasets
import daily_institutional_research
import regional_data_freshness
import study_records

NY = ZoneInfo("America/New_York")
ROOT = Path(__file__).resolve().parents[1]
LEGACY = Path("/workspace/build/builderbob/tvd-weekly-publications")
READY = "SELECT enabled FROM study_visibility WHERE id=1"
SUMMARY_MARKER = "SELECT count(*) AS n FROM research_current_snapshot"
STUDY_TABLES = "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('research_study_details','research_study_places')"
# More study rows than this changing in one run is held, not loaded, until the run is started with --allow-study-update.
STUDY_CHANGE_LIMIT = 2000
# Independent of the listing schema. Staged SQL already contains the projected
# labels and search text, so a retry cannot pick up a new privacy policy.
STUDY_LABEL_POLICY = "preserve-masks-2"
STUDY_REVISION = "SELECT study_revision FROM directory_project_revision WHERE id=1"
INBOX_TABLE = "SELECT name FROM sqlite_master WHERE type='table' AND name='reader_inbox'"
GITHUB = re.compile(r"/([A-Za-z0-9-]{1,39})/([A-Za-z0-9_.-]{1,100})/?")
NCT = re.compile(r"/study/(NCT[0-9]{8})/?", re.I)


class StopRun(Exception):
    pass


PUBLICATION_ERRORS = (RuntimeError, ValueError, OSError, subprocess.SubprocessError)
FINALIZED = ("complete", "manual-complete", "recovered", "partial")


def write_rows(path, rows):
    with path.open("w", encoding="utf-8") as output:
        for row in rows:
            output.write(compact(row) + "\n")


def material(record):
    return {k: v for k, v in record.items() if k != "checked" and v is not None}


SEMANTIC_FIELDS = {
    "name": ("name", "title"), "purpose": ("purpose",),
    "institution": ("institution", "institutions"), "county": ("county", "counties"),
    "label": ("label",), "topic": ("topic",), "license": ("license",),
    "language": ("language",), "archived": ("archived",),
}
SOURCE_DATES = {
    "project": {"created": 10, "updated": 10, "pushed": 10},
    "publication": {"published": 4},
    "study": {"first_posted": 4, "last_updated": 4},
    "dataset": {"released": 4},
}


def semantic_changes(before, after):
    return {name for name, fields in SEMANTIC_FIELDS.items()
            if any(before.get(field) != after.get(field) for field in fields)}


def changes(previous, candidates, removed, skipped):
    accepted = {}
    semantic = metadata_only = 0
    fields, metadata_fields = Counter(), Counter()
    for row in candidates:
        identifier = row["id"]
        if identifier in removed or identifier in previous and material(previous[identifier]) == material(row):
            skipped += 1
        elif identifier in accepted:
            raise StopRun("Duplicate change candidate")
        else:
            accepted[identifier] = {**row, "added": previous.get(identifier, row).get("added") or row.get("added") or ""}
            if identifier in previous:
                changed_fields = semantic_changes(previous[identifier], row)
                fields.update(changed_fields)
                guarded_fields = {field for names in SEMANTIC_FIELDS.values() for field in names}
                metadata_fields.update(field for field in set(previous[identifier]) | set(row)
                                       if field not in guarded_fields and field != "checked"
                                       and previous[identifier].get(field) != row.get(field))
                semantic += bool(changed_fields)
                metadata_only += not changed_fields
    added = sum(identifier not in previous for identifier in accepted)
    return accepted, {"added": added, "changed": len(accepted) - added, "semantic_changed": semantic,
                      "metadata_only": metadata_only, "semantic_fields": dict(fields), "metadata_fields": dict(metadata_fields),
                      "removed": 0, "skipped": skipped}


def gate(kind, previous, result):
    affected = result["added"] + result["semantic_changed"] + result["removed"]
    if result["removed"] > 25:
        raise StopRun(f"{kind} would remove {result['removed']:,} listings (limit 25)")
    if affected * 20 > len(previous):
        raise StopRun(f"{kind} would add, materially change or remove {affected:,} of {len(previous):,} listings (limit 5%)")


def check_staged_dates(deltas, day):
    for kind, records in deltas.items():
        fields = {"added": 10, "checked": 10, **SOURCE_DATES[kind]}
        for row in records.values():
            for field, precision in fields.items():
                value = row.get(field)
                if value is None or value == "":
                    continue
                if (not isinstance(value, str) or len(value) < precision
                        or not re.fullmatch(r"\d{4}(?:-\d{2}){0,2}", value)):
                    raise StopRun(f"Invalid {kind} {field} date")
                try:
                    date.fromisoformat((value + "-01-01")[:10])
                except ValueError:
                    raise StopRun(f"Invalid {kind} {field} date") from None
                if value > day:
                    raise StopRun(f"Future {kind} {field} date")
            if row.get("added") and row.get("checked") and row["checked"] < row["added"]:
                raise StopRun(f"{kind} checked date precedes its listing date")


def studies(run_dir, previous, day, detail=True):
    source = run_dir / "clinical"
    source.mkdir(mode=0o700)
    prior = source / "previous.jsonl"
    write_rows(prior, previous.values())
    result = json.loads(command(ROOT, sys.executable, "scripts/trials/collect.py", str(source),
                                "--previous", str(prior), "--date", day, "--verify-missing", label="ClinicalTrials.gov collector",
                                timeout=2400))
    extended = source / "clinical-studies-extended.jsonl"
    with (extended if detail and extended.exists() else source / "clinical-studies.jsonl").open(encoding="utf-8") as stream:
        rows = [json.loads(line) for line in stream]
    outside = set(result["confirmed_outside"])
    return rows, result["candidates"] - len(rows), outside, result["previous_missing"] - len(outside)


def inbox(d1, state, run_dir, day, records, removed, dataset_suggestions=None, *, receipt=None):
    """Reader text stays in D1. Visit only canonical registry identities and GitHub repos."""
    receipt = {} if receipt is None else receipt
    projects = records["project"]
    by_code = {row["code"].casefold().rstrip("/"): row for row in projects.values()}
    roster = roster_from_public(projects, ROOT)
    publications = {row["id"]: row["id"] for row in records["publication"].values()}
    for row in records["publication"].values():
        for field in ("doi", "pmid"):
            if row.get(field):
                publications[field + ":" + str(row[field])] = row["id"]
    additions, decisions = {}, []
    suggested_papers = {}
    for entry in d1.inbox():
        row_id = int(entry["id"])
        if entry["kind"] == "feedback":
            decisions.append((row_id, "reviewed", "Page feedback reviewed.", None))
            continue
        if entry["item_type"] == "dataset":
            if dataset_suggestions is not None:
                identifier = daily_datasets.suggestion_identifier(entry)
                dataset_suggestions.append((row_id, identifier))
            else:
                decisions.append((row_id, "declined", "Outside the current directory listing kinds.", None))
            continue
        try:
            raw = entry.get("url") or ""
            source = urlsplit(raw) if len(raw) < 2048 else urlsplit("")
        except ValueError:
            source = urlsplit("")
        host = source.netloc if source.scheme == "https" else ""
        kind, identifier, note = None, None, "No qualifying public source could be confirmed."
        github = GITHUB.fullmatch(source.path) if host == "github.com" else None
        if github and github[2] not in (".", "..") and entry["item_type"] in ("software", "tool", "other"):
            kind = "project"
            url = "https://github.com/" + "/".join(github.groups())
            result = by_code.get(url.casefold())
            if result is None:
                result, _ = qualify_repository(url, ROOT, day, roster.get(github[1].casefold()))
                if result is not None and result["id"] not in removed["project"]:
                    by_code[url.casefold()] = result
                    if result["id"] not in projects:
                        additions[result["id"]] = result
            if result is not None and result["id"] not in removed["project"]:
                identifier = result["id"]
        elif host == "clinicaltrials.gov":
            study = NCT.fullmatch(source.path)
            key = study[1].upper() if study else ""
            if key in records["study"]:
                kind, identifier = "study", key
        elif host in ("doi.org", "pubmed.ncbi.nlm.nih.gov"):
            path = unquote(source.path.strip("/"))
            key = ("doi:" + path.casefold()) if host == "doi.org" else ("pmid:" + path)
            if key in publications:
                kind, identifier = "publication", publications[key]
            elif key not in removed["publication"] and (
                re.fullmatch(r"doi:10\.\d{4,9}/[a-z0-9._;()/:%-]{1,180}", key) or re.fullmatch(r"pmid:[0-9]{1,12}", key)
            ):
                if "publication_hold" not in receipt:
                    suggested_papers[row_id] = key
                continue
        elif entry["item_type"] == "dataset":
            note = "Outside the current directory listing kinds."
        decisions.append((row_id, "added" if identifier else "declined", note,
                          (kind, identifier) if identifier else None))
    papers = []
    if suggested_papers:
        source = run_dir / "inbox-publications"
        source.mkdir(mode=0o700)
        try:
            papers, _ = collect_publications(ROOT, state, source, records["publication"], removed["publication"],
                                             suggestions=set(suggested_papers.values()))
        except PUBLICATION_ERRORS as error:
            receipt["publication_inbox_hold"] = publication_error(error)
            return additions, papers, decisions
        for row in papers:
            for field in ("doi", "pmid"):
                if row.get(field):
                    publications[field + ":" + str(row[field])] = row["id"]
        for row_id, key in suggested_papers.items():
            identifier = publications.get(key)
            decisions.append((row_id, "added" if identifier else "declined",
                              "No qualifying regional publication could be confirmed.",
                              ("publication", identifier) if identifier else None))
    return additions, papers, decisions


def summary_sql(revision):
    """The stored counts, followed by the directory revision they belong to."""
    return (ROOT / "ops/research-summary.sql").read_text() + (
        f"UPDATE research_summary_kinds SET first={quote(revision)} "
        "WHERE scope_field='data' AND scope_value='' AND kind='directory';\n")


def prepare_load(run_dir, deltas, decisions, revision, removals=None, *, study_revision=None):
    projects = run_dir / "projects.json"
    pubs = run_dir / "publications.jsonl"
    trials = run_dir / "studies.jsonl"
    save(projects, list(deltas["project"].values()))
    write_rows(pubs, deltas["publication"].values())
    write_rows(trials, deltas["study"].values())
    removal_args = []
    for kind, identifiers in (removals or {}).items():
        tombstones = run_dir / f"{kind}-removals.json"
        save(tombstones, sorted(identifiers))
        removal_args.extend((f"--{kind}-removals", str(tombstones)))
    dataset_args = []
    if "dataset" in deltas:
        datasets = run_dir / "datasets.jsonl"
        write_rows(datasets, deltas["dataset"].values())
        dataset_args = ["--datasets", str(datasets)]
    sql = command(ROOT, sys.executable, "ops/load-research.py", *dataset_args, "--project-upserts", str(projects),
                  "--publications", str(pubs), "--studies", str(trials), "--respect-removals",
                  *removal_args,
                  "--alias-reference", "src/content/public-directory-institutions.json", label="Research loader")
    with (run_dir / "load.sql").open("w", encoding="utf-8") as output:
        if study_revision is not None:
            # Only the first base write uses this frozen condition. A committed
            # base resumes with the recount and never reapplies old listings.
            output.write(expect(f"({STUDY_REVISION}) IS {quote(study_revision)}"))
        output.write(sql)
        for row_id, status, note, match in decisions:
            if match:
                kind, identifier = match
                exists = f"EXISTS(SELECT 1 FROM research_visible WHERE kind={quote(kind)} AND id={quote(identifier)})"
                output.write(f"UPDATE reader_inbox SET status=CASE WHEN {exists} THEN 'added' ELSE 'declined' END,"
                             f"note=CASE WHEN {exists} THEN {quote('Directory listing ' + identifier)} ELSE "
                             f"'Listing unavailable after rechecking removals.' END WHERE status='new' AND id={row_id};\n")
            else:
                output.write(f"UPDATE reader_inbox SET status={quote(status)},note={quote(note)} "
                             f"WHERE status='new' AND id={row_id};\n")
        output.write(summary_sql(revision))


def measure(d1):
    d1.rows(PROJECTS, "Worker project catalog")
    d1.rows(PROJECTS + " AND id=" + quote(d1.probe()), "Worker project detail API")
    cache = (ROOT / "src/ingest/public-directory-cache.ts").read_text()
    columns = d1.rows("PRAGMA table_info(directory_project_revision)", "cache version schema")
    version_name = "responseRevisionSql" if any(col["name"] == "response_revision" for col in columns) else "versionSql"
    version_sql = re.search(rf"const {version_name} = `([^`]+)`", cache)[1]
    d1.rows(version_sql, "Worker cache version")
    d1.rows(READY, "study visibility")
    for kind in KINDS:
        d1.rows(REMOVALS[kind], f"{kind} removals")
        d1.rows(LISTINGS.format(kind=quote(kind), after="''"), f"{kind} first inventory page")
    d1.revision()
    inbox_present = bool(d1.rows(INBOX_TABLE, "inbox schema"))
    if inbox_present:
        d1.rows(INBOX.format(after=0), "new inbox rows")
    return {"rows_read": dict(d1.reads), "unmeasured": sorted(d1.unmeasured), "inbox_available": inbox_present}


def publication_error(error):
    return {"error": type(error).__name__, "detail": error_detail(error)}


def hold_publications(receipt, first, last, error):
    if first > last:
        receipt["publication_inbox_hold"] = publication_error(error)
        return
    receipt["publication_hold"] = {"from": first.isoformat(), "through": last.isoformat(), **publication_error(error)}
    receipt["loaded_through"] = (first - timedelta(days=1)).isoformat()


def hold_studies(receipt, changed):
    receipt["study_hold"] = {"changed": changed, "limit": STUDY_CHANGE_LIMIT,
                             "reason": f"{changed:,} study rows would change in one run (limit {STUDY_CHANGE_LIMIT:,}); "
                                       "live study rows left alone until the run is started with --allow-study-update"}


def collect(d1, state, run_dir, day, first, last, receipt, allow_study_update=False):
    removed = {kind: {row["id"] for row in d1.rows(REMOVALS[kind], f"{kind} removals")} for kind in KINDS}
    baseline = {"project": d1.listings("project")}
    deltas = {}
    receipt["stage"] = "GitHub catalog refresh"
    projection, unavailable, reused_paths = refresh_projects(ROOT, run_dir, baseline["project"], removed["project"], day)
    new_removals = {"project": set(reused_paths)}
    removed["project"].update(new_removals["project"])
    if reused_paths:
        receipt["github_reused_paths"] = reused_paths
    receipt["github_unavailable"] = unavailable
    receipt["github_checked"] = len(projection) - unavailable
    skipped = len(baseline["project"]) - len(projection) - len(reused_paths)
    deltas["project"], receipt["counts"]["project"] = changes(
        baseline["project"], projection.values(), removed["project"], skipped)
    receipt["counts"]["project"]["removed"] = len(new_removals["project"])
    receipt["stage"] = "GitHub discovery"
    discovered, skipped = discover_projects(ROOT, projection, removed["project"], day, first.isoformat())
    deltas["project"].update(discovered)
    receipt["counts"]["project"]["added"] += len(discovered)
    receipt["counts"]["project"]["skipped"] += skipped

    receipt["stage"] = "Europe PMC"
    baseline["publication"] = d1.listings("publication")
    publications, skipped = [], 0
    if first <= last:
        try:
            publications, skipped = collect_publications(ROOT, state, run_dir, baseline["publication"],
                                                          removed["publication"], first, last,
                                                          topic_review=receipt.setdefault("publication_topics", {}))
        except PUBLICATION_ERRORS as error:
            hold_publications(receipt, first, last, error)
    deltas["publication"], receipt["counts"]["publication"] = changes(
        baseline["publication"], publications, removed["publication"], skipped)

    receipt["stage"] = "ClinicalTrials.gov"
    baseline["study"] = d1.listings("study")
    detail = len(d1.rows(STUDY_TABLES, "study detail schema")) == 2
    receipt["study_detail_tables"] = detail
    registry, skipped, outside, missing = studies(run_dir, baseline["study"], day, detail)
    receipt["registry_unresolved"] = missing
    # The same protected input must feed both the comparison and load.sql.
    registry = [study_records.preserve_study_masks(row, baseline["study"].get(row["id"])) for row in registry]
    # Compare what the listing stores. The detail fields have no stored copy to compare with, and the registry's
    # update date moves with any of them.
    stored = [study_records.split(row)[0] for row in registry]
    deltas["study"], receipt["counts"]["study"] = changes(baseline["study"], stored, removed["study"], skipped)
    full = {row["id"]: row for row in registry}
    deltas["study"] = {key: {**full[key], "added": row["added"]} for key, row in deltas["study"].items()}
    if len(deltas["study"]) > STUDY_CHANGE_LIMIT and not allow_study_update:
        hold_studies(receipt, len(deltas["study"]))
        deltas["study"], receipt["counts"]["study"] = changes({}, (), set(), skipped)
    receipt["counts"]["study"]["removed"] = len(outside)
    new_removals["study"] = outside

    receipt["stage"] = "reader inbox"
    public = {kind: {**baseline[kind], **deltas[kind]} for kind in KINDS}
    for kind, identifiers in new_removals.items():
        for identifier in identifiers:
            public[kind].pop(identifier, None)
    dataset_config = state / "datasets-config.json"
    dataset_enabled = dataset_config.exists() and json.loads(dataset_config.read_text()).get("enabled") is True
    dataset_suggestions = [] if dataset_enabled else None
    additions, papers, decisions = inbox(d1, state, run_dir, day, public, removed, dataset_suggestions, receipt=receipt)
    deltas["project"].update(additions)
    receipt["counts"]["project"]["added"] += len(additions)
    deltas["publication"].update((row["id"], row) for row in papers)
    receipt["counts"]["publication"]["added"] += len(papers)
    try:
        gate("publication", baseline["publication"], receipt["counts"]["publication"])
        check_staged_dates({"publication": deltas["publication"]}, day)
    except StopRun as error:
        hold_publications(receipt, first, last, error)
        receipt["publication_held_changes"] = receipt["counts"]["publication"]
        deltas["publication"], receipt["counts"]["publication"] = changes({}, (), set(), 0)
        # Keep acknowledgments for already public papers. New matches can be retried.
        decisions = [decision for decision in decisions
                     if not (decision[3] and decision[3][0] == "publication"
                             and decision[3][1] not in baseline["publication"])]
    if dataset_enabled:
        receipt["stage"] = "datasets"
        config = json.loads(dataset_config.read_text())
        cursor = state / "datasets-cursor.json"
        if config.get("first_public_load_confirmed") is not True or not cursor.is_file():
            raise StopRun("Dataset first-load receipt or source checkpoint unavailable")
        if d1.rows("SELECT enabled FROM dataset_visibility WHERE id=1", "dataset visibility") != [{"enabled": 1}]:
            raise StopRun("Dataset first public load is not visible")
        checkpoint = json.loads(cursor.read_text())["datacite_through"]
        upper = datetime.now(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%M:%SZ")
        baseline_dataset = d1.listings("dataset")
        if not baseline_dataset:
            raise StopRun("Dataset public baseline unavailable")
        accession_owners = {}
        for identifier, dataset in baseline_dataset.items():
            for accession in dataset["accessions"]:
                accession_owners.setdefault(accession.casefold(), set()).add(identifier)
        dataset_removed = {row["id"] for row in d1.rows("SELECT id FROM dataset_removals", "dataset removals")}
        try:
            candidates = daily_datasets.collect_phase_one(ROOT, run_dir / "datasets-phase1", deltas["publication"].values(), checkpoint, upper, day, [identifier for _, identifier in dataset_suggestions if identifier])
            selected = {}
            disputes = 0
            for candidate in candidates:
                identifier = candidate["id"]
                if identifier in selected:
                    raise daily_datasets.StopRun("Duplicate dataset candidate")
                if identifier in dataset_removed:
                    continue
                if any(accession_owners.get(a.casefold(), set()) - {identifier} for a in candidate["accessions"]):
                    # The nightly delta cannot adjudicate a different existing listing's origin.
                    disputes += 1
                    continue
                old = baseline_dataset.get(identifier)
                if old:
                    candidate["added"] = old["added"]
                    if old.get("label") == "Verified" and candidate.get("label") != "Verified":
                        raise daily_datasets.StopRun("Dataset update would discard existing evidence")
                    keep_listed_papers(old, candidate)
                selected[identifier] = candidate
            dataset_counts = daily_datasets.guard(list(baseline_dataset.values()), list(selected.values()))
            # Keep queued records ready for the next run when normal changes use
            # this run's dataset allowance. The same guarded load publishes them.
            budget = len(baseline_dataset) // 20 - dataset_counts["added"] - dataset_counts["changed"]
            backlog = daily_datasets.dryad_backlog(ROOT, state, day, {**baseline_dataset, **selected},
                                                  dataset_removed, limit=budget)
            for row in backlog:
                selected[row["id"]] = row
            dataset_counts = daily_datasets.guard(list(baseline_dataset.values()), list(selected.values()))
        except daily_datasets.StopRun as error:
            raise StopRun(str(error)) from None
        deltas["dataset"] = selected
        receipt["dataset_through"] = upper
        receipt["counts"]["dataset"] = {**dataset_counts, "skipped": disputes}
        ids = (set(baseline_dataset) | set(selected)) - dataset_removed
        for row_id, identifier in dataset_suggestions:
            match = identifier if identifier in ids else None
            if match:
                decisions.append((row_id, "added", "", ("dataset", match)))
    for kind in ("project", "study"):
        gate(kind, baseline[kind], receipt["counts"][kind])
    receipt["inbox"] = dict(Counter(status for _, status, _, _ in decisions))
    receipt["stage"] = "software listing validation"
    project_validation = run_dir / "project-validation.json"
    save(project_validation, list({**public["project"], **additions}.values()))
    command(ROOT, "node", "scripts/directory/validate.mjs", "--file", str(project_validation),
            label="Software listing validation")
    return deltas, decisions, new_removals


SECRET = re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})|(?i:bearer|token)\s+[^\s'\"]+")


def error_detail(error):
    """A short private diagnosis for the run receipt. It never goes to the journal or alerts."""
    text = " ".join(str(error).split())
    cause = error.__cause__ or (None if error.__suppress_context__ else error.__context__)
    if cause is not None and not isinstance(cause, StopRun):
        text += f" (caused by {type(cause).__name__}: {' '.join(str(cause).split())})"
    return f"{type(error).__name__}: {SECRET.sub('[redacted]', text)}"[:600]


def daily_line(receipt):
    counts = " ".join(f"{kind} +{row['added']} ~{row['changed']} -{row['removed']} skip={row['skipped']}"
                      for kind, row in receipt["counts"].items())
    reads = sum(receipt["rows_read"].values())
    details = list(receipt.get("attempt_errors", []))
    if receipt.get("error") and receipt["error"] not in details:
        details.append(receipt["error"])
    if hold := receipt.get("publication_hold"):
        details.append(f"Publications held {hold['from']} through {hold['through']} ({hold['error']})")
    if hold := receipt.get("study_hold"):
        details.append(f"Study update held ({hold['changed']:,} rows, limit {hold['limit']:,})")
    if hold := receipt.get("publication_inbox_hold"):
        details.append(f"Publication suggestions held ({hold['error']})")
    if events := receipt.get("read_events"):
        details.append(f"Read retries: {sum(bool(e['wait_seconds']) for e in events)}")
    for field in ("supplemental_discovery", "github_push_review", "institutional_research", "similar_lists"):
        if receipt.get(field, {}).get("status") == "failed":
            details.append(f"{field} failed")
    for source, check in receipt.get("supplemental_discovery", {}).get("sources", {}).items():
        if check.get("status") == "failed":
            details.append(f"{source} review failed")
    if waves := receipt.get("regional_commons_waves"):
        for key in ("failed", "deferred", "backoff", "browser_challenges", "review_pending"):
            if waves.get(key):
                details.append(f"Commons sources {key}: {len(waves[key])}")
        for name, count in waves.get("reviews_due", {}).items():
            if count:
                details.append(f"{name} reviews due: {count}")
    review = receipt.get("publication_topics", {})
    if review.get("alert"):
        details.append(f"Publication topic review: Other science {review['other_science']}/{review['classified']} "
                       f"exceeds {review['limit_percent']}%")
    if receipt["unmeasured"]:
        details.append("rows read unavailable for " + ", ".join(receipt["unmeasured"]))
    suffix = f" [{'; '.join(details)}]" if details else ""
    return " ".join(filter(None, (receipt["day"], receipt["outcome"], counts, f"rows_read={reads}{suffix}")))


def record_outcome(state, receipt):
    text = daily_line(receipt)
    log = state / "daily.log"
    lines = log.read_text().splitlines() if log.exists() else []
    lines = sorted([line for line in lines if not line.startswith(receipt["day"] + " ")] + [text])
    staged = log.with_suffix(".tmp")
    staged.write_text("\n".join(lines) + "\n")
    staged.replace(log)
    return text, lines


def report(state, receipt):
    text, lines = record_outcome(state, receipt)
    print(text, flush=True)
    if receipt["outcome"] in ("failed", "stopped"):
        queue(state, receipt["outcome"], text)
        return
    day = date.fromisoformat(receipt["day"])
    dates = {(day - timedelta(days=offset)).isoformat() for offset in range(3)}
    first_three = [line for line in lines if line[:10] in dates and line[11:].startswith("complete ")]
    report_path = state / "first-three-nights.txt"
    if receipt["outcome"] == "complete" and len(first_three) == 3 and not report_path.exists():
        queue(state, "three-nights", "\n".join(first_three), name="first-three-nights")
        report_path.write_text("\n".join(first_three) + "\n")


def retire_weekly(state, receipt):
    marker = state / "weekly-retired.json"
    if (marker.exists() or receipt.get("publication_hold") or not receipt["publication_window"]
            or receipt["counts"]["publication"]["added"] == 0):
        return
    command(ROOT, "systemctl", "--user", "disable", "--now", "valley-desk-publications.timer",
            label="weekly publication timer retirement", timeout=45)
    save(marker, {"day": receipt["day"], "loaded_through": receipt["loaded_through"]})


def apply_load(d1, sql, revision, base_revision):
    sql.with_name("summary-recount.sql").write_text(summary_sql(revision), encoding="utf-8")
    return refresh_summary(d1, sql, revision, base_revision)


def keep_summary_current(state, d1, run_dir, receipt):
    """Refresh the stored counts when anything in this run cleared their marker (migration 0059).

    The regional checks can change a listing before the directory load, and a run that then stops
    never reaches the summary in that load. Pages count the directory live until the next refresh.
    The live revision is kept, so a staged batch can still resume against it.
    """
    missing = False
    try:
        rows = d1.rows(SUMMARY_MARKER, "summary marker")
        if rows not in ([{"n": 0}], [{"n": 1}]):
            raise RuntimeError("Unexpected summary marker response")
        staged = d1.rows(PROGRESS, "directory summary progress")
        if rows == [{"n": 1}] and not staged:
            receipt["summary"] = "current"
            return
        missing = rows == [{"n": 0}]
        base_revision = d1.revision()
        if staged and base_revision is not None and staged[0]["revision"] != base_revision:
            raise RuntimeError("A pending listing import owns the directory refresh")
        revision = staged[0]["revision"] if staged else base_revision or uuid4().hex
        sql = run_dir / "summary-refresh.sql"
        sql.write_text(summary_sql(revision), encoding="utf-8")
        receipt["bookmarks"].append(d1.bookmark())
        refresh_summary(d1, sql, revision, base_revision, summary_only=True)
        if d1.rows(SUMMARY_MARKER, "summary marker") != [{"n": 1}]:
            raise RuntimeError("The summary marker is still missing after a refresh")
        receipt["summary"] = "refreshed"
    except Exception as error:
        receipt.update(summary="failed", summary_error=error_detail(error))
        note = ("Directory counts are not current. Pages are counting live" if missing
                else "Could not verify the directory counts")
        receipt.setdefault("attempt_errors", []).append(note)
        queue(state, "failed", f"{receipt['day']} {note}. Check the marker before refreshing the counts.")


def keep_listed_papers(old, candidate):
    """Carry a listing's papers into its nightly update.

    The nightly build sees only that night's publications, so it cannot reproduce a paper
    link made by an earlier full build. Listed papers and their relations stay; the update
    may add papers but never drops or relabels one.
    """
    listed = list(old.get("papers") or [])
    if not listed:
        return
    candidate["papers"] = listed + [p for p in candidate.get("papers") or [] if p not in listed]
    relations = [dict(r) for r in old.get("paper_provenance") or []]
    known = {r.get("paper") for r in relations}
    relations += [r for r in candidate.get("paper_provenance") or [] if r.get("paper") not in known]
    if relations:
        candidate["paper_provenance"] = relations


def similar_lists(state, run_dir, receipt):
    """Store each record's similar research again after a text change (migration 0061).

    Runs after the import is recorded. Pages rank live until the lists are ready, so a failure
    or a timeout costs only time. Enabled by STATE/similar-lists.json {"enabled": true}.
    """
    config = state / "similar-lists.json"
    try:
        if not config.is_file() or json.loads(config.read_text()).get("enabled") is not True:
            return
        output = command(ROOT, sys.executable, "ops/similar_lists.py", "--write", "--work", str(run_dir),
                         label="similar research lists", timeout=1200)
        receipt["similar_lists"] = json.loads(output.strip().splitlines()[-1])
    except Exception as error:
        receipt["similar_lists"] = {"status": "failed", "detail": error_detail(error)}


def regional_freshness(state, d1, run_dir, today, *, plan, receipt):
    """Run private check updates independently of directory collection and its gates."""
    config_path = state / "regional-data-config.json"
    if not config_path.is_file():
        return
    try:
        if json.loads(config_path.read_text()).get("enabled") is not True:
            return
        evidence = json.loads((ROOT / "scripts/regional-data/evidence.json").read_text())
        profiles = json.loads((ROOT / "scripts/regional-data/profiles.json").read_text())
        sql = regional_data_freshness.stage(d1, evidence, today, profiles=profiles)
        path = run_dir / "regional-data-checks.sql"
        path.write_text(sql, encoding="utf-8")
        if sql and not plan:
            d1.execute("--file", path, "regional data freshness")
        receipt["regional_data_freshness"] = "staged" if plan else "complete"
    except Exception:
        # Do not retain source bodies, URLs or command stderr in the receipt.
        receipt["regional_data_freshness"] = "failed"
        receipt.setdefault("attempt_errors", []).append("Regional data freshness failed")


def review_discovery(state, d1, run_dir, receipt, records):
    """These private reviews have their own checkpoints and never publish listings."""
    if (state / "discovery-sources.json").is_file():
        end = date.fromisoformat(receipt.get("publication_hold", {}).get("through", receipt["loaded_through"]))
        try:
            from daily_discovery import run_scheduled
            removed = {row["id"] for row in d1.rows(REMOVALS["publication"], "publication review removals")}
            project_removals = {row["id"] for row in d1.rows(REMOVALS["project"], "GitHub account review removals")}
            receipt["supplemental_discovery"] = run_scheduled(
                state, run_dir, end, records["publication"], removed, receipt["day"],
                projects=records["project"], project_removals=project_removals)

        except Exception as error:
            receipt["supplemental_discovery"] = {"status": "failed", "error": type(error).__name__,
                                                 "detail": error_detail(error)}
        try:
            from daily_discovery import run_github_review
            removed = {row["id"] for row in d1.rows(REMOVALS["project"], "GitHub review removals")}
            receipt["github_push_review"] = run_github_review(state, run_dir, end, records["project"],
                                                             removed, receipt["day"])
        except Exception as error:
            receipt["github_push_review"] = {"status": "failed", "error": type(error).__name__,
                                             "detail": error_detail(error)}


def supplemental_refresh(state, d1, run_dir, today, receipt, *, scheduled):
    """Independent work runs only after the directory result is durable."""
    discovery_config = state / "discovery-sources.json"
    if scheduled and discovery_config.is_file():
        try:
            if json.loads(discovery_config.read_text()).get("review_institutional_sources") is True:
                receipt["institutional_research"] = daily_institutional_research.run(run_dir, today, d1=d1)
        except Exception as error:
            receipt["institutional_research"] = {"status": "failed", "detail": error_detail(error)}
    if receipt.get("regional_data_freshness") == "complete":
        try:
            import regional_commons
            regional_commons.nightly(state, run_dir, today.isoformat(), receipt)
        except Exception as error:
            receipt["regional_commons"] = {"status": "failed", "error": type(error).__name__}
            receipt.setdefault("attempt_errors", []).append("Regional data commons failed")


def run(state, d1, *, plan, scheduled, allow_study_update=False):
    today = datetime.now(NY).date()
    day = today.isoformat()
    cursor = state / "cursor.json"
    previous = date.fromisoformat(json.loads((cursor if cursor.exists() else LEGACY / "cursor.json").read_text())["loaded_through"])
    last = max(previous, min(today - timedelta(days=1), previous + timedelta(days=14)))
    pending = state / "pending.json"
    resuming = not plan and pending.exists()
    receipt = json.loads(pending.read_text()) if resuming else {
        "day": day, "revision": uuid4().hex, "stage": "preflight", "counts": {}, "bookmarks": [],
        "study_label_policy": STUDY_LABEL_POLICY,
        "loaded_through": last.isoformat(), "rows_read": {}, "scheduled": scheduled, "publication_window": previous < last,
    }
    if resuming and receipt.get("study_label_policy") != STUDY_LABEL_POLICY:
        # A previous writer may have committed the listings but not the final
        # revision. Keep the intent and its recovery evidence exactly as found.
        print("Pending directory load has a different study label policy. "
              "Reconcile its revision and refresh progress before retrying.", file=sys.stderr)
        return 1
    prior_reads = Counter(receipt["rows_read"])
    prior_unmeasured = set(receipt.get("unmeasured", []))
    run_dir = state / "runs" / (receipt["day"] + "-" + receipt["revision"])
    run_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    events = receipt.setdefault("read_events", [])
    d1.read_events = events
    d1.summary_timings = receipt.setdefault("summary_timings", [])
    if not plan and not resuming and (state / "daily.log").exists():
        complete_today = (f"{day} complete ", f"{day} manual-complete ")
        if any(line.startswith(complete_today) for line in (state / "daily.log").read_text().splitlines()):
            regional_freshness(state, d1, run_dir, today, plan=False, receipt=receipt)
            keep_summary_current(state, d1, run_dir, receipt)
            similar_lists(state, run_dir, receipt)
            supplemental_refresh(state, d1, run_dir, today, receipt, scheduled=False)
            receipt.update(outcome="already-complete", unmeasured=sorted(d1.unmeasured), rows_read=dict(d1.reads))
            # A failed auxiliary check must not erase today's successful import.
            failed = receipt.get("regional_data_freshness") == "failed" or receipt.get("summary") == "failed"
            save(run_dir / "receipt.json", receipt)
            print(daily_line(receipt), flush=True)
            return int(failed)
    checked_regional = False
    nightly = False
    try:
        if not plan:
            measured = state / "production-rows-read.json"
            if not measured.exists() or not json.loads(measured.read_text())["inbox_available"]:
                raise StopRun("Production inbox queries require a rows-read check")
            # Repair counts left invalid by an interrupted process before the
            # public probes or long-running collection can trigger live scans.
            if not resuming and (d1.rows(SUMMARY_MARKER, "summary marker") == [{"n": 0}]
                                 or d1.rows(PROGRESS, "directory summary progress")):
                keep_summary_current(state, d1, run_dir, receipt)
                receipt["preflight_summary"] = receipt["summary"]
                if receipt["summary"] == "failed":
                    raise StopRun("Directory counts could not be restored")
            live_checks(ROOT, d1.probe(), events=events)
            if not d1.rows(INBOX_TABLE, "inbox schema") or d1.rows(READY, "study visibility") != [{"enabled": 1}]:
                raise StopRun("Production inbox or study visibility is unavailable")
        if not resuming:
            receipt["base_revision"] = d1.revision()
            study_version = d1.rows(STUDY_REVISION, "study projection revision")
            deltas, decisions, removals = collect(d1, state, run_dir, day, previous + timedelta(days=1), last, receipt,
                                                **({"allow_study_update": True} if allow_study_update else {}))
            receipt["stage"] = "staged date validation"
            check_staged_dates(deltas, day)
            token = None
            if deltas["study"]:
                token = study_version[0].get("study_revision") if len(study_version) == 1 else None
                if not token:
                    raise StopRun("Missing study projection revision. Check directory migration 0065.")
            prepare_load(run_dir, deltas, decisions, receipt["revision"], removals, study_revision=token)
            receipt["sql_sha256"] = sha256((run_dir / "load.sql").read_bytes()).hexdigest()
            # A changed publisher date invalidates the stored counts. Keep that
            # write adjacent to the load that regenerates them, after collection.
            regional_freshness(state, d1, run_dir, today, plan=plan, receipt=receipt)
            checked_regional = True
        if plan:
            receipt["outcome"] = "staged"
            return 0
        receipt["stage"] = "D1 load"
        live_revision = d1.revision()
        sql = run_dir / "load.sql"
        if sha256(sql.read_bytes()).hexdigest() != receipt["sql_sha256"]:
            raise StopRun("Pending SQL differs from the guarded load")
        if live_revision != receipt["revision"]:
            if live_revision != receipt["base_revision"]:
                pending.unlink(missing_ok=True)
                raise StopRun("Directory changed while the batch was staged")
            receipt["bookmarks"].append(d1.bookmark())
            receipt["rows_read"] = dict(prior_reads + Counter(d1.reads))
            save(pending, receipt)
            save(run_dir / "receipt.json", receipt)
            if apply_load(d1, sql, receipt["revision"], receipt["base_revision"]):
                receipt.setdefault("attempt_errors", []).append("Wrangler import response unavailable. D1 commit verified.")
        if d1.rows(SUMMARY_MARKER, "summary marker") == [{"n": 0}]:
            keep_summary_current(state, d1, run_dir, receipt)
            if receipt["summary"] == "failed":
                raise StopRun("Directory counts could not be verified before snapshot")
        receipt["stage"] = "public inventory readback"
        guard = snapshot_guard(d1, receipt["revision"])
        records = {kind: d1.listings(kind) for kind in (*KINDS, "dataset", "regional-data")}
        receipt["public_counts"] = {kind: len(rows) for kind, rows in records.items()}
        receipt["stage"] = "live checks"
        receipt["http"] = live_checks(ROOT, d1.probe(), records=records, events=events)
        if d1.revision() != receipt["revision"] or d1.rows(SUMMARY_MARKER, "summary marker") != [{"n": 1}]:
            raise StopRun("Directory changed during public inventory readback")
        receipt["stage"] = "snapshot"
        receipt["snapshot"] = snapshot(ROOT, run_dir, receipt["day"], records, guard=guard)
        completed_today = datetime.now(NY).date().isoformat() == receipt["day"]
        nightly = scheduled and receipt["scheduled"] and completed_today
        if nightly:
            receipt["stage"] = "weekly timer retirement"
            retire_weekly(state, receipt)
        if receipt.get("dataset_through"):
            save(state / "datasets-cursor.json", {"datacite_through": receipt["dataset_through"]})
        if "publication_hold" not in receipt:
            save(cursor, {"loaded_through": receipt["loaded_through"]})
        if "publication_hold" in receipt or "publication_inbox_hold" in receipt:
            receipt["outcome"] = "partial"
        else:
            receipt["outcome"] = ("complete" if nightly else "manual-complete") if completed_today else "recovered"
        return 0
    except StopRun as error:
        receipt.update(outcome="stopped", error=str(error))
        return 1
    except Exception as error:
        # No reader input or subprocess stderr belongs in the user journal or alerts.
        receipt.update(outcome="failed", error=f"{receipt['stage']} ({type(error).__name__})",
                       error_detail=error_detail(error))
        return 1
    finally:
        if receipt["outcome"] in FINALIZED:
            receipt.pop("error", None)
            receipt.pop("error_detail", None)
        elif receipt.get("error"):
            errors = receipt.setdefault("attempt_errors", [])
            if receipt["error"] not in errors:
                errors.append(receipt["error"])
        if not checked_regional and not resuming:
            # Preserve the independent freshness check when collection stopped.
            regional_freshness(state, d1, run_dir, today, plan=plan, receipt=receipt)
        if not plan and (receipt["outcome"] in FINALIZED or not pending.exists()):
            keep_summary_current(state, d1, run_dir, receipt)
        receipt["rows_read"] = dict(prior_reads + Counter(d1.reads))
        receipt["unmeasured"] = sorted(prior_unmeasured | d1.unmeasured)
        save(run_dir / "receipt.json", receipt)
        if plan:
            print(daily_line(receipt))
        else:
            if receipt["outcome"] in FINALIZED:
                # A timeout in optional source work must not replay an import.
                record_outcome(state, receipt)
                pending.unlink(missing_ok=True)
            elif pending.exists():
                save(pending, receipt)
            # The import is recorded above, so this can neither fail nor delay it.
            similar_lists(state, run_dir, receipt)
            save(run_dir / "receipt.json", receipt)
            if nightly and receipt["outcome"] in FINALIZED:
                review_discovery(state, d1, run_dir, receipt, records)
                save(run_dir / "receipt.json", receipt)
            if not resuming:
                supplemental_refresh(state, d1, run_dir, today, receipt, scheduled=scheduled)
            if not resuming or nightly:
                receipt["rows_read"] = dict(prior_reads + Counter(d1.reads))
                receipt["unmeasured"] = sorted(prior_unmeasured | d1.unmeasured)
                save(run_dir / "receipt.json", receipt)
                if pending.exists():
                    save(pending, receipt)
            report(state, receipt)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("state", type=Path)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--measure", action="store_true")
    mode.add_argument("--plan", action="store_true")
    mode.add_argument("--scheduled", action="store_true")
    cli.add_argument("--allow-study-update", action="store_true",
                     help=f"load a study update that changes more than {STUDY_CHANGE_LIMIT:,} rows")
    args = cli.parse_args()
    os.umask(0o077)
    state = args.state.resolve(strict=True)
    if state.stat().st_mode & 0o077:
        cli.error("Use a private mode-0700 state directory")
    with (state / "daily.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        d1 = D1(ROOT)
        if args.measure:
            measured = measure(d1)
            save(state / "production-rows-read.json", measured)
            print(compact(measured))
            return 0
        return run(state, d1, plan=args.plan, scheduled=args.scheduled, allow_study_update=args.allow_study_update)


if __name__ == "__main__":
    raise SystemExit(main())
