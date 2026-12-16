"""Offline accounting for cited answers and publisher-reported cited pages. Never follow URLs."""
import argparse
import csv
import datetime as dt
import hashlib
import io
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

SERVICES = json.loads((Path(__file__).resolve().parents[1] / "src/lib/ai-sources.json").read_text())
SITE = {"thevalleydesk.org", "www.thevalleydesk.org"}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def destination(url):
    """Only the public site. Page identity is by path, collapsing query, fragment and www."""
    if not isinstance(url, str) or re.search(r"[\s\\\x00-\x1f\x7f]", url):
        raise ValueError("Malformed citation URL")
    u = urlsplit(url)
    if not u.hostname or u.scheme not in ("http", "https"):
        raise ValueError("Expected absolute web citation")
    if u.hostname.lower() not in SITE:
        return None
    if u.username is not None or u.password is not None or u.port not in (None, 443 if u.scheme == "https" else 80):
        raise ValueError("Ambiguous site origin")
    path = u.path.rstrip("/") or "/"
    if any(part in (".", "..") for part in path.split("/")):
        raise ValueError("Ambiguous site path")
    # Preserve the site-level signal even for an unfamiliar or retired route.
    if not (path in ("/", "/discover", "/support", "/policy") or path.startswith(("/discover/", "/api/data/", "/api/directory/"))):
        return "other-sha256-" + digest(path.encode())
    return path


def response_entry(obj):
    """Require an actual assistant URL annotation. Tool searches and prose links are insufficient."""
    if (obj.get("object") != "response" or obj.get("status") != "completed" or
            not re.fullmatch(r"resp_[a-zA-Z0-9_-]+", obj.get("id", "")) or
            type(obj.get("created_at")) is not int or obj["created_at"] <= 0):
        raise ValueError("Need a completed Responses API response with ID and creation time")
    paths = set()
    annotated = 0
    texts = 0
    for part in obj["output"]:
        if part["type"] != "message" or part.get("role") != "assistant":
            continue
        if part.get("status") != "completed":
            raise ValueError("Incomplete assistant message")
        for block in part["content"]:
            if block["type"] != "output_text":
                continue
            text, annotations = block["text"], block["annotations"]
            if not isinstance(text, str) or not isinstance(annotations, list):
                raise ValueError("Missing text or annotations")
            if text.strip():
                texts += 1
            for ref in annotations:
                if ref["type"] != "url_citation":
                    continue
                a, b = ref["start_index"], ref["end_index"]
                if type(a) is not int or type(b) is not int or not 0 <= a < b <= len(text) or not text[a:b].strip():
                    raise ValueError("Citation span cannot be verified")
                path = destination(ref["url"])
                if path:
                    annotated += 1
                    paths.add(path)
    if not texts:
        raise ValueError("No assistant answer to assess")
    return {"answer_sha256": digest(obj["id"].encode()),
            "day": dt.datetime.fromtimestamp(obj["created_at"], dt.timezone.utc).date().isoformat(),
            "annotations": annotated, "page_paths": sorted(paths)}


def reviewed_entry(obj):
    """Require a reviewed answer capture and a link in the answer for every claimed citation."""
    provider = obj["provider"]
    text = obj["answer_markdown"]
    links = obj["cited_links"]
    if (provider not in SERVICES or obj["reviewed"] is not True or not isinstance(links, list) or
            not isinstance(text, str) or not text.strip() or not obj["answer_id"].strip()):
        raise ValueError("Need a reviewed answer and its cited links")
    if digest(text.encode()) != obj["markdown_sha256"]:
        raise ValueError("Changed answer capture")
    paths = set()
    for link in links:
        path = destination(link)
        if not path or ("](" + link + ")" not in text and "](<" + link + ">)" not in text):
            raise ValueError("Claimed site link missing from reviewed answer")
        paths.add(path)
    day = dt.date.fromisoformat(obj["observed_utc_day"])
    if day > dt.datetime.now(dt.timezone.utc).date():
        raise ValueError("Future capture")
    return {"answer_sha256": digest((provider + "\0" + obj["answer_id"]).encode()),
            "day": str(day), "provider": provider, "annotations": len(links),
            "page_paths": sorted(paths)}


def responses(raw, sample, reviewed=False):
    evidence = {}
    duplicates = 0
    for line in raw.splitlines():
        if not line.strip():
            continue
        obj = json.loads(line)
        entry = reviewed_entry(obj) if reviewed else response_entry(obj)
        entry["record_sha256"] = digest(json.dumps(obj, sort_keys=True, separators=(",", ":")).encode())
        key = entry["answer_sha256"]
        if key in evidence:
            if evidence[key] != entry:
                raise ValueError("Conflicting records for the same response")
            duplicates += 1
        evidence[key] = entry
    if not evidence:
        raise ValueError("Empty input does not establish zero citations")
    records = list(evidence.values())
    if reviewed and len({r["provider"] for r in records}) != 1:
        raise ValueError("Report each service separately")
    return {"schema": "tvd-answer-citations-v1",
            "source": "Human-reviewed answer capture" if reviewed else "OpenAI Responses API",
            "sample": sample, "file_sha256": digest(raw), "answers_checked": len(records),
            "answers_citing_site": sum(bool(r["page_paths"]) for r in records),
            "answer_path_pairs": sum(len(r["page_paths"]) for r in records),
            "duplicate_records_ignored": duplicates, "evidence": records}


def bing(raw, start, stop):
    """A single reporting window. Never sum it into observed answer counts."""
    if not start < stop <= dt.datetime.now(dt.timezone.utc).date():
        raise ValueError("Use completed UTC dates and an exclusive end")
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
    if reader.fieldnames != ["URL", "Citations"]:
        raise ValueError("Expected the two normalized Bing cited-pages columns URL,Citations")
    counts = {}
    seen = set()
    for row in reader:
        if None in row or row["URL"] in seen or not re.fullmatch(r"[0-9]+", row["Citations"] or ""):
            raise ValueError("Invalid or repeated Bing row")
        seen.add(row["URL"])
        path = destination(row["URL"])
        if not path:
            raise ValueError("Non-site page in cited-pages input")
        counts[path] = counts.get(path, 0) + int(row["Citations"])
    if not counts:
        raise ValueError("Missing Bing cited page data")
    return {"schema": "tvd-bing-cited-pages-v1", "source": "Bing AI Performance, normalized cited pages",
            "from": str(start), "until": str(stop), "file_sha256": digest(raw),
            "input_urls": len(seen), "reported_page_citations": counts}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(required=True, dest="source")
    for method in ("responses", "reviewed"):
        answers = sub.add_parser(method)
        answers.add_argument("file", type=Path)
        answers.add_argument("--sample", required=True, choices=("observed", "controlled"))
    pages = sub.add_parser("bing")
    pages.add_argument("file", type=Path)
    pages.add_argument("start", type=dt.date.fromisoformat)
    pages.add_argument("stop", type=dt.date.fromisoformat)
    args = parser.parse_args()
    raw = args.file.read_bytes()
    result = (responses(raw, args.sample, args.source == "reviewed") if args.source != "bing"
              else bing(raw, args.start, args.stop))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, AttributeError, OverflowError, csv.Error) as exc:
        sys.exit("Citation input rejected. " + (str(exc) if type(exc) is ValueError else type(exc).__name__))
