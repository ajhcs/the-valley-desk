"""Acquire metadata-only evidence for retained Highmark and December Horizon files."""

import argparse
from collections import Counter
from datetime import datetime, timezone
from fcntl import LOCK_EX, flock
import gzip
from hashlib import file_digest, sha256
import json
import os
from pathlib import Path
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
import zlib


REPO = Path(__file__).resolve().parents[3]
HORIZON_HOST = "horizonblue.sapphiremrfhub.com"


def horizon_origin(url):
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    return (parts.scheme == "https" and parts.netloc == HORIZON_HOST
            and not parts.query and not parts.fragment and parts.path.endswith(".json.gz"))


def horizon_targets(document):
    locations = {file["location"] for entry in document["reporting_structure"]
                 for file in entry.get("in_network_files", ())}
    return sorted(url for url in locations if horizon_origin(url)
                  and Path(urlsplit(url).path).name.startswith("2026-11-"))


def source_files(pilot, payer):
    from payer_index import SOURCE_PATHS, unsigned_url

    if payer == "horizon":
        name, _, _, expected = SOURCE_PATHS["horizon"]
        source = (pilot / "raw" / name).read_bytes()
        if sha256(source).hexdigest() != expected:
            raise ValueError("Horizon December index differs from its pinned digest")
        files = {url: None for url in horizon_targets(json.loads(source))}
        if len(files) != 30:
            raise ValueError("Horizon November file cohort differs from the pinned index")
        return files

    retained = [part for part in json.loads((pilot / "files.json").read_bytes())
                if part["family"] == "highmark-pa"]
    files = {unsigned_url(part["source_url"]): part for part in retained}
    if None in files or len(files) != len(retained) or len(files) != 28:
        raise ValueError("Highmark local archive has missing or conflicting URL evidence")
    return files


class CountedStream:
    def __init__(self, stream):
        self.stream = stream
        self.sha = sha256()
        self.count = 0

    def read(self, size=-1):
        data = self.stream.read(size)
        self.sha.update(data)
        self.count += len(data)
        return data


def scan_gzip(source, scan, *, expected_size=None):
    counted = CountedStream(source)
    with gzip.GzipFile(fileobj=counted, mode="rb") as decoded:
        evidence = scan(decoded)
    full = evidence["read_complete"]
    if full and expected_size is not None and counted.count != expected_size:
        raise ValueError("Complete gzip read and compressed source length differ")
    key = "compressed_sha256" if full else "compressed_prefix_sha256"
    return {**evidence, "compressed_bytes_read": counted.count, key: counted.sha.hexdigest()}


def disposition(payer, evidence, institutional_mode="witness"):
    if evidence.get("provider_references_complete") is not True:
        return "provider_section_incomplete"
    labels = evidence.get("network_labels")
    if not isinstance(labels, dict) or not labels:
        return "missing_network_label"
    if payer == "horizon" and len(labels) > 1:
        return "multiple_network_labels"
    if institutional_mode == "full" and (
        evidence.get("read_complete") is not True or evidence.get("stop_reason") != "eof"
        or evidence.get("institutional_section_complete") is not True
    ):
        return "full_scan_incomplete"
    return None


class HorizonRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if newurl != req.full_url or not horizon_origin(newurl):
            raise ValueError("Redirect changed the exact indexed Horizon URL")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def horizon_file(url, scan, *, timeout):
    if not horizon_origin(url):
        raise ValueError("Invalid Horizon payload source")
    request = Request(url, headers={"User-Agent": "Valley Desk evidence reader/1.0",
                                     "Accept-Encoding": "identity"})
    with build_opener(HorizonRedirect).open(request, timeout=timeout) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError("Unexpected Horizon payload response")
        length = response.headers.get("Content-Length")
        evidence = scan_gzip(response, scan, expected_size=int(length) if length else None)
        return {**evidence, "acquisition_url": response.geturl(),
                "acquired_on": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "http_etag": response.headers.get("ETag"),
                "http_last_modified": response.headers.get("Last-Modified"),
                "http_content_length": int(length) if length else None}


def highmark_file(pilot, url, part, scan):
    name = part["file"]
    if Path(name).name != name:
        raise ValueError("Highmark archive path must be a filename")
    path = pilot / "raw" / name
    with path.open("rb") as raw:
        expected = part["compressed_sha256"]
        if file_digest(raw, "sha256").hexdigest() != expected:
            raise ValueError("Highmark retained gzip differs from its receipt")
        raw.seek(0)
        evidence = scan_gzip(raw, scan, expected_size=path.stat().st_size)
    return {**evidence, "acquisition_url": url, "acquisition": "retained_digest_verified",
            "compressed_sha256": expected, "archived_payload_sha256": part["json_sha256"]}


def atomic_write(path, content):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            handle.write(content.encode("utf-8"))
            handle.flush()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def receipt_path(folder, url):
    return folder / (sha256(url.encode("utf-8")).hexdigest() + ".json")


def read_saved_receipts(current, files, payer, settings):
    receipts = {}
    for path in sorted(current.glob("*.json")):
        row = json.loads(path.read_bytes())
        url = row.get("source_url") if isinstance(row, dict) else None
        if (not isinstance(url, str) or url not in files or path != receipt_path(current, url)
                or row.get("source_payer") != payer or row.get("request_settings") != settings):
            raise ValueError("An existing receipt has a different scope. Use a new output directory.")

        status = row.get("acquisition_status")
        reason = row.get("set_aside_reason")
        if status == "accepted" and "set_aside_reason" in row and reason is None:
            if row.get("acquisition_url") != url:
                raise ValueError("A saved receipt does not match its exact acquisition URL. "
                                 "Use a new output directory.")
            if disposition(payer, row, settings["institutional_mode"]):
                raise ValueError("A saved receipt does not support its accepted scope. Use a new output directory.")
            part = files[url]
            if part is not None and (row.get("compressed_sha256") != part["compressed_sha256"]
                                     or row.get("archived_payload_sha256") != part["json_sha256"]):
                raise ValueError("A saved Highmark receipt refers to a different retained file. "
                                 "Use a new output directory.")
        elif status != "set_aside" or not isinstance(reason, str) or not reason or reason in (
            "accepted", "not_attempted"
        ):
            raise ValueError("A saved receipt has an invalid acquisition disposition. Use a new output directory.")
        receipts[url] = row
    return receipts


def publish_receipts(output, cohort, receipts):
    rows = [receipts[url] for url in sorted(receipts)]
    totals = Counter(row["set_aside_reason"] or "accepted" for row in rows)
    totals["not_attempted"] = len(cohort) - len(rows)
    accepted = totals.pop("accepted", 0)
    if len(cohort) != accepted + sum(totals.values()):
        raise ValueError("File acquisition counts do not reconcile")
    summary = {"input": len(cohort), "accepted": accepted, "set_aside": dict(sorted(totals.items()))}
    atomic_write(output / "file-evidence.jsonl", "".join(json.dumps(row, sort_keys=True) + "\n" for row in rows))
    atomic_write(output / "acquisition-counts.json", json.dumps(summary, indent=2) + "\n")
    return summary


def acquire_cohort(args, output, files, chosen, settings, read_metadata):
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (output / ".acquisition.lock").open("a+b") as lock:
        flock(lock, LOCK_EX)
        current = output / "by-file"
        current.mkdir(mode=0o700, exist_ok=True)
        saved = read_saved_receipts(current, files, args.payer, settings)

        throttle = False
        for index, url in enumerate(chosen):
            path = receipt_path(current, url)
            existing = saved.get(url)
            if existing and (not existing["set_aside_reason"] or not args.retry_set_aside):
                continue
            evidence = {}
            try:
                part = files[url]
                evidence = (horizon_file(url, read_metadata, timeout=args.timeout) if part is None
                            else highmark_file(args.pilot, url, part, read_metadata))
                reason = disposition(args.payer, evidence, args.institutional)
            except HTTPError as error:
                evidence = {"http_status": error.code}
                reason = "http_error"
                throttle = error.code in (429, 503)
            except (URLError, TimeoutError, ConnectionError) as error:
                evidence = {"error_type": type(error).__name__}
                reason = "connection_error"
            except (OSError, EOFError, ValueError, zlib.error) as error:
                evidence = {"error_type": type(error).__name__}
                reason = "payload_or_stream_invalid"
            if existing:
                evidence["prior_set_aside_reasons"] = [*existing.get("prior_set_aside_reasons", ()),
                                                      existing["set_aside_reason"]]
            row = {**evidence, "source_url": url, "source_payer": args.payer, "request_settings": settings,
                   "acquisition_status": "set_aside" if reason else "accepted", "set_aside_reason": reason}
            atomic_write(path, json.dumps(row, sort_keys=True) + "\n")
            print(f"{index + 1}/{len(chosen)} {Path(urlsplit(url).path).name} {reason or 'accepted'}", flush=True)
            if throttle:
                break
            if args.payer == "horizon" and index + 1 < len(chosen):
                time.sleep(1)

        receipts = read_saved_receipts(current, files, args.payer, settings)
        totals = publish_receipts(output, files, receipts)
        print(json.dumps(totals, sort_keys=True))
        return int(throttle or any(url not in receipts or receipts[url]["set_aside_reason"] for url in chosen))


def main():
    import payer_metadata
    from payer_network_membership import load_roster

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pilot", type=Path, required=True)
    parser.add_argument("--roster", type=Path, default=REPO / "scripts/regional-data/hospital-coverage/roster")
    parser.add_argument("--payer", choices=("highmark", "horizon"), required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--url", action="append", help="Run a specific URL from the pinned cohort")
    parser.add_argument("--institutional", choices=("witness", "providers", "full"), default="witness")
    parser.add_argument("--byte-limit", type=int, help="Optional decompressed byte budget per file")
    parser.add_argument("--timeout", type=float, default=60, help="Seconds allowed for a remote socket operation")
    parser.add_argument("--retry-set-aside", action="store_true")
    args = parser.parse_args()
    output = args.output.resolve()
    if output.is_relative_to(REPO) or args.timeout <= 0 or (args.byte_limit is not None and args.byte_limit <= 0):
        parser.error("Use an outside private output directory and positive limits")
    files = source_files(args.pilot, args.payer)
    chosen = sorted(set(args.url)) if args.url else sorted(files)
    if set(chosen) - files.keys():
        parser.error("An explicitly selected URL is outside the pinned file cohort")
    roster = load_roster(args.roster / "sites.jsonl", args.roster / "identities.jsonl")
    settings = {"institutional_mode": args.institutional, "decompressed_byte_limit": args.byte_limit,
                "reader_sha256": sha256(Path(payer_metadata.__file__).read_bytes()).hexdigest(),
                **roster.source_hashes}

    def read_metadata(data):
        return payer_metadata.scan(data, set(roster.ein_sites), set(roster.pair_sites),
                                   institution_mode=args.institutional, byte_limit=args.byte_limit)

    try:
        return acquire_cohort(args, output, files, chosen, settings, read_metadata)
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    raise SystemExit(main())
