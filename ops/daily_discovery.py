"""Run supplemental directory discovery against the live inventory without publishing."""
import argparse
from collections import Counter
from datetime import date, datetime, timedelta
from functools import partial
from itertools import chain
import json
from pathlib import Path
import re
import sys
from tempfile import mkdtemp
from zoneinfo import ZoneInfo

from daily_d1 import D1, REMOVALS, save
from daily_public_sources import discover_projects, roster_from_public
import github_account_discovery

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/publications"))

from institutions import REFERENCE, load_reference
from mechanical import MechanicalProjector, identity_tokens
from receipts import MetadataError, Receipts
from supplemental import (
    CoverageError, PREPRINT_PROVIDERS, PROVIDERS, collect_preprints, collect_published_preprints, collect_pubmed,
    jats_repositories, paced_requests, parse_xml, reconcile,
)

COUNTRIES = Path("/usr/share/iso-codes/json/iso_3166-1.json")
NY = ZoneInfo("America/New_York")
PMC_PROGRESS = "pmc-code-progress.json"


def affiliations(row, projector):
    return sorted({slug for literal in row["affiliations"]
                   if not projector.postal_conflict(literal)
                   for slug, _ in projector.rules.claims(literal)[0]})


def resume_preprint_window(pending, start, end, receipts):
    previous = json.loads(pending.read_text()) if pending.is_file() else {}
    if previous.get("from") == start.isoformat():
        previous_end = date.fromisoformat(previous["through"])
        if start <= previous_end <= end:
            end = previous_end
            if previous.get("receipts") and (directory := Path(previous["receipts"])).is_dir():
                receipts = Receipts(directory)
    save(pending, {"from": start.isoformat(), "through": end.isoformat(), "receipts": str(receipts.root)})
    return end, receipts


def stage(state, output, first, last, baseline, holds, providers, *, checkpoints=False, sources=(),
          code_through=None, review_accounts=None):
    if first > last:
        return {}
    if not providers or len(set(providers)) != len(providers) or any(name not in PROVIDERS for name in providers):
        raise ValueError("Choose one or more supported supplemental sources")
    output.mkdir(mode=0o700, exist_ok=True)
    receipts = Receipts(output)
    get = paced_requests(receipts)
    roster = load_reference(REFERENCE)
    projector = MechanicalProjector(REFERENCE, state / "US.zip", (), (), date.today().isoformat(),
                                   country_codes=COUNTRIES)
    checkpoint_root = state / "discovery-checkpoints"
    if checkpoints:
        checkpoint_root.mkdir(mode=0o700, exist_ok=True)

    baseline = list(baseline)
    known_works = {token for row in baseline for token in identity_tokens(row)}
    summary, covered, records, version_links = {}, [], [], []
    for provider in providers:
        cursor = checkpoint_root / f"{provider}.json"
        start = first
        if checkpoints and cursor.is_file():
            start = date.fromisoformat(json.loads(cursor.read_text())["through"]) + timedelta(days=1)
            if start > last:
                summary[provider] = {"status": "current"}
                continue
        end = min(last, start + timedelta(days=6))
        summary[provider] = result = {"from": str(start), "through": str(end)}
        source_get = get
        pending = None
        try:
            if checkpoints and provider in PREPRINT_PROVIDERS:
                pending = checkpoint_root / f"{provider}-pending.json"
                end, source_receipts = resume_preprint_window(pending, start, end, receipts)
                result.update(through=str(end), receipts=str(source_receipts.root))
                source_get = partial(get, store=source_receipts)
            feed = (collect_pubmed(source_get, roster, start, end) if provider == "pubmed"
                    else collect_preprints(source_get, provider, start, end))
            observations = list(feed)
            additions = []
            for row in observations:
                institutions = affiliations(row, projector)
                if institutions:
                    additions.append({**row, "institutions": institutions, "provider": provider})
            if provider in PREPRINT_PROVIDERS:
                links = list(collect_published_preprints(source_get, provider, min(start, end - timedelta(days=13)), end))
                accepted_links = []
                for row in links:
                    keys = {row["preprint"], row["journal"]}
                    if not keys & holds and (keys & known_works or affiliations(row, projector)):
                        accepted_links.append(row)
                version_links.extend(accepted_links)
                result["version_relations_seen"] = len(links)
            records.extend(additions)
            covered.append((cursor, end, pending))
            result.update(status="complete", seen=len(observations), regional_leads=len(additions))
        except Exception as error:
            result.update(status="failed", error=type(error).__name__)
            if pending is not None and isinstance(error, (CoverageError, KeyError, OSError, TypeError, ValueError)):
                # A coverage or receipt mismatch needs fresh pages for the same window.
                save(pending, {"from": str(start), "through": str(end)})
            if isinstance(error, CoverageError):
                result["detail"] = str(error)
            elif isinstance(error, MetadataError):
                result["http"] = error.status

    groups = list(reconcile(records, baseline, holds))
    relationships = [{"publication": group["catalog_ids"] or group["identifiers"], "repo": url, "source": row["source"]}
                     for group in groups if group["status"] in {"existing", "candidate"}
                     for row in group["observations"] for url in row.get("code_links", [])]
    author_evidence = {} if review_accounts else None
    summary["pmc_code"], pending_code = scan_papers(get, sources, holds, relationships, author_evidence)
    relationships = list({(tuple(row["publication"]), row["repo"], row["source"]): row
                          for row in relationships}.values())
    counts = dict(Counter(group["status"] for group in groups))
    save(output / "review.json", {"sources": summary, "counts": counts, "works": groups,
                                  "repository_leads": relationships, "version_links": version_links})
    account_result = review_accounts(get, holds, relationships, author_evidence) if review_accounts else None
    if code_through is not None:
        save(state / PMC_PROGRESS, {"through": code_through, "pending": pending_code})
    if checkpoints:
        for cursor, end, pending in covered:
            save(cursor, {"through": str(end), "review": str(output / "review.json")})
            if pending is not None:
                pending.unlink(missing_ok=True)
    result = {"sources": summary, "works": counts, "repository_leads": len(relationships),
              "version_links": len(version_links)}
    if account_result is not None:
        result["github_accounts"] = account_result
    return result


def scan_papers(get, papers, holds, leads, author_evidence=None, *, limit=60):
    checked, unavailable, failed = 0, 0, 0
    eligible = {}
    for paper in papers:
        pmcid = paper.get("pmcid") or ""
        if re.fullmatch(r"PMC[1-9][0-9]*", pmcid) and not identity_tokens(paper) & holds:
            eligible.setdefault(pmcid, paper["id"])
    batch = list(eligible.items())
    retry = []
    for pmcid, identity in batch[:limit]:
        try:
            if author_evidence is None:
                document = get("europepmc", f"/{pmcid}/fullTextXML", {}, decode=parse_xml, accept="application/xml")
                source = f"https://europepmc.org/articles/{pmcid}"
            else:
                document = get("pubmed", "/efetch.fcgi", {"db": "pmc", "id": pmcid[3:],
                               "retmode": "xml", "tool": "TheValleyDesk"}, decode=parse_xml,
                               accept="application/xml")
                source = f"https://pmc.ncbi.nlm.nih.gov/articles/{pmcid}/"
            urls = jats_repositories(document, pmcid)
            if author_evidence is not None:
                authors = list(github_account_discovery.paper_authors(document))
                if authors:
                    author_evidence[identity] = {"source": source, "authors": authors}
                article = document[0] if document.tag == "pmc-articleset" else document
                if article.find("body") is None:
                    unavailable += 1
                    continue
        except MetadataError as error:
            if error.status in (404, 410):
                unavailable += 1
            else:
                failed += 1
                retry.append(identity)
                if error.status in (None, 429, 500, 502, 503, 504):
                    break
        except (ValueError, RuntimeError, SyntaxError):
            failed += 1
            retry.append(identity)
        else:
            checked += 1
            leads.extend({"publication": [identity], "repo": url, "source": source} for url in urls)
    deferred = [identity for _, identity in batch[checked + unavailable + failed:]]
    # Rotate failed articles behind unchecked work so one upstream failure cannot
    # stop the rest of the queue on every run.
    return {"checked": checked, "unavailable": unavailable, "failed": failed,
            "deferred": len(deferred), "eligible": len(eligible)}, deferred + retry


def run_scheduled(state, run_dir, last, catalog, removed, added_day, *, projects=None, project_removals=()):
    config = json.loads((state / "discovery-sources.json").read_text())
    first = date.fromisoformat(config["start"])
    holds = set((state / "hold-ids.txt").read_text().split()) | removed
    output = Path(mkdtemp(prefix="supplemental-discovery-", dir=run_dir))
    progress = state / PMC_PROGRESS
    previous = json.loads(progress.read_text()) if progress.is_file() else None
    start = date.fromisoformat(previous["through"]) + timedelta(days=1) if previous else first
    pending = (catalog[identity] for identity in previous["pending"] if identity in catalog) if previous else ()
    new_papers = (row for row in catalog.values() if str(start) <= row["added"] <= added_day)
    options = {}
    if config.get("review_github_accounts") is True:
        if projects is None:
            raise ValueError("GitHub account discovery requires the current project roster")
        known = roster_from_public(projects, ROOT)
        project_holds = set(project_removals) | holds

        def review_accounts(get, paper_holds, links, authors):
            coverage, updated = scan_pennsylvania_papers(state, get, last, paper_holds, links, authors)
            result = github_account_discovery.run(ROOT, state, output, added_day, links=links,
                                                  authors=authors, known=known, held=project_holds)
            if updated is not None:
                save(state / "pa-account-paper-progress.json", updated)
            save(output / "pa-account-paper-review.json", coverage)
            return {**result, "pennsylvania_papers": coverage}

        options["review_accounts"] = review_accounts
    return stage(state, output, first, last, catalog.values(),
                 holds, config["review_sources"], checkpoints=True,
                 sources=chain(pending, new_papers), code_through=added_day, **options)


def scan_pennsylvania_papers(state, get, last, holds, links, authors):
    """Search statewide paper affiliations with a separate full-text work budget."""
    progress = state / "pa-account-paper-progress.json"
    prior = json.loads(progress.read_text()) if progress.is_file() else {}
    through, pending = prior.get("through"), prior.get("pending", {})
    first = date.fromisoformat(through) + timedelta(days=1) if through else last
    acquisition = {"status": "current"}
    if first <= last:
        terms = [{"name": "Pennsylvania", "aliases": ["Philadelphia", "University of Pittsburgh",
                  "Penn State", "Carnegie Mellon University", "Geisinger", "Lehigh University"]}]
        try:
            added = {}
            for paper in collect_pubmed(get, terms, first, first):
                pmcid = next((item.removeprefix("pmcid:") for item in paper["identifiers"]
                              if item.startswith("pmcid:")), None)
                if pmcid and not holds.intersection(paper["identifiers"]):
                    added["pmid:" + paper["source_id"]] = {"pmcid": pmcid, "identifiers": paper["identifiers"]}
            pending = {**pending, **added}
            through = first.isoformat()
            acquisition = {"status": "complete", "day": through, "pmc_candidates": len(added)}
        except (MetadataError, CoverageError, TypeError, KeyError, OSError, ValueError) as error:
            acquisition = {"status": "failed", "day": first.isoformat(), "error": type(error).__name__}
    eligible = {key: row for key, row in pending.items() if not holds.intersection(row["identifiers"])}
    papers = ({"id": key, "pmcid": row["pmcid"]} for key, row in eligible.items())
    coverage, remaining = scan_papers(get, papers, holds, links, authors, limit=18)
    state_update = {"through": through, "pending": {key: pending[key] for key in remaining}}
    return {"pubmed": acquisition, "full_text": coverage}, state_update


def run_github_review(state, run_dir, last, catalog, removed, added_day):
    config = json.loads((state / "discovery-sources.json").read_text())
    if not config.get("review_github_pushes"):
        return {}
    start = date.fromisoformat(config["start"])
    checkpoints = state / "discovery-checkpoints"
    checkpoints.mkdir(mode=0o700, exist_ok=True)
    cursor = checkpoints / "github-pushes.json"
    if cursor.exists():
        start = date.fromisoformat(json.loads(cursor.read_text())["through"]) + timedelta(days=1)
    if start > last:
        return {"status": "current"}
    candidates, skipped = discover_projects(ROOT, catalog, removed, added_day, str(start), sort="pushed")
    for row in candidates.values():
        row["observed_day"] = added_day
        row.pop("added", None)
    report = run_dir / "github-push-review.json"
    save(report, {"from": str(start), "through": str(last), "candidates": list(candidates.values()), "skipped": skipped})
    queue = state / "github-push-candidates.json"
    pending = json.loads(queue.read_text()) if queue.is_file() else {}
    pending.update(candidates)
    pending = {key: row for key, row in pending.items() if key not in catalog and key not in removed}
    save(queue, pending)
    save(cursor, {"through": str(last), "review": str(report)})
    return {"status": "complete", "candidates": len(candidates), "queued": len(pending), "skipped": skipped}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("state", type=Path)
    parser.add_argument("output", type=Path, help="new private directory with an existing parent")
    parser.add_argument("start", type=date.fromisoformat)
    parser.add_argument("end", type=date.fromisoformat)
    parser.add_argument("--source", action="append", choices=PROVIDERS)
    args = parser.parse_args()
    if not args.start <= args.end < datetime.now(NY).date() or (args.end - args.start).days > 6:
        parser.error("Choose up to seven consecutive completed dates")
    if not args.state.is_dir() or args.state.stat().st_mode & 0o077 or args.output.exists():
        parser.error("Use an existing private state directory and a new output directory")
    d1 = D1(args.state / "checkout")
    catalog = d1.listings("publication")
    if not catalog:
        raise ValueError("Production publication inventory unavailable")
    holds = {row["id"] for row in d1.rows(REMOVALS["publication"], "publication removals")}
    holds.update((args.state / "hold-ids.txt").read_text().split())
    window = [row for row in catalog.values() if str(args.start) <= row["added"] <= str(args.end)]
    summary = stage(args.state, args.output, args.start, args.end, catalog.values(), holds,
                    args.source or PROVIDERS, sources=window)
    print(json.dumps(summary, sort_keys=True))
    return int(any(row.get("status") == "failed" for row in summary["sources"].values()))


if __name__ == "__main__":
    raise SystemExit(main())
