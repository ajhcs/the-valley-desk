#!/usr/bin/env python3
"""Match the retained pilot returns to the public IRS index and ZIP members."""

import argparse
from collections import defaultdict
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parents[3] / "ops"))
from irs_990 import ARCHIVE, HttpRangeFile

NCCS_PATCH = "https://nccs-efile.s3.us-east-1.amazonaws.com/xml2/v2_3_patch/"
NCCS_INDEX = NCCS_PATCH + "PATCH-INDEX-v2_3-2026-10-07.csv"


def indexed_sources(filings, index_dir):
    filings_by_id = {entry["object_id"]: entry for entry in filings}
    matches = {}
    for year in sorted({entry["index_batch"][:4] for entry in filings}):
        with (index_dir / f"{year}.csv").open(encoding="utf-8-sig", newline="") as stream:
            for row in csv.DictReader(stream):
                oid = row["OBJECT_ID"]
                filing = filings_by_id.get(oid)
                if filing is None:
                    continue
                batch = row["XML_BATCH_ID"]
                if (oid in matches or not re.fullmatch(r"20\d{2}_TEOS_XML_\d{2}[A-Z]", batch)
                        or row["EIN"] != filing["ein"] or row["RETURN_TYPE"] != "990"
                        or row["TAX_PERIOD"] != filing["period_end"][:7].replace("-", "")
                        or batch != filing["index_batch"]):
                    raise ValueError(f"Conflicting IRS index record {oid}")
                matches[oid] = f"{ARCHIVE}/{year}/{batch}.zip"
    if matches.keys() != filings_by_id.keys():
        raise ValueError(f"Missing IRS index entries: {filings_by_id.keys() - matches.keys()}")
    return matches


def compare_archive(source, filings):
    with TemporaryDirectory(dir=ROOT) as folder:
        cache_path = Path(folder) / "member-ranges.zip"
        with cache_path.open("w+b") as cache:
            remote = HttpRangeFile(source, cache)
            cache.truncate(remote.length)
            with ZipFile(remote) as archive:
                requested = {entry["member"]: entry for entry in filings}
                found = set()
                for member in archive.infolist():
                    name = Path(member.filename).name
                    if name not in requested:
                        continue
                    entry = requested[name]
                    if name in found or member.file_size > 12_000_000:
                        raise ValueError(f"Duplicate or oversized XML member {name}")
                    found.add(name)
                    if member.compress_type == 9:
                        remote.seek(0)
                        remote.read(65_536)
                        remote.seek(member.header_offset)
                        remote.read(min(archive.start_dir - member.header_offset, member.compress_size + 65_600))
                        cache.flush()
                        xml = subprocess.check_output(["7z", "x", "-so", str(cache_path), member.filename], timeout=45)
                    else:
                        xml = archive.read(member)
                    if len(xml) != member.file_size or hashlib.sha256(xml).hexdigest() != entry["sha256"]:
                        raise ValueError(f"IRS XML member differs from reviewed return {name}")
                return {requested[name]["object_id"] for name in found}


def compare_nccs_patch(filings):
    """Verify the documented half-batch gap against NCCS's published mirror index."""
    pending = {entry["object_id"]: entry for entry in filings}
    matches = {}
    with urlopen(NCCS_INDEX, timeout=30) as response:
        index = csv.DictReader(io.TextIOWrapper(response, encoding="utf-8-sig"))
        for row in index:
            oid = row["OBJECT_ID"]
            entry = pending.get(oid)
            if entry is None:
                continue
            expected = NCCS_PATCH + entry["member"]
            if (oid in matches or row["URL"] != expected or row["EIN"] != entry["ein"]
                    or row["XML_BATCH_ID"] != entry["index_batch"] or row["RETURN_TYPE"] != "990"
                    or row["TaxPeriodBeginDate"] != entry["period_start"]
                    or row["TaxPeriodEndDate"] != entry["period_end"]):
                raise ValueError(f"NCCS patch index disagrees with the reviewed IRS filing {oid}")
            matches[oid] = expected
    if matches.keys() != pending.keys():
        raise ValueError(f"Unverified IRS filing members: {pending.keys() - matches.keys()}")
    for oid, url in matches.items():
        with urlopen(url, timeout=25) as response:
            data = response.read(12_000_001)
        if len(data) > 12_000_000 or hashlib.sha256(data).hexdigest() != pending[oid]["sha256"]:
            raise ValueError(f"NCCS XML bytes differ from reviewed filing {oid}")
    return matches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("filings", type=Path)
    parser.add_argument("index_dir", type=Path, help="Directory with retained IRS annual index CSVs")
    parser.add_argument("receipt", type=Path)
    args = parser.parse_args()
    filings = json.loads(args.filings.read_text())
    sources = indexed_sources(filings, args.index_dir)
    pending = defaultdict(list)
    via = {}
    for entry in filings:
        source = sources[entry["object_id"]]
        if entry["archive"] != source:
            pending[source].append(entry)
        else:
            via[entry["object_id"]] = "retained_irs_zip_member_sha256"
    for source, entries in pending.items():
        direct = compare_archive(source, entries)
        via.update({oid: "fresh_irs_zip_member_sha256" for oid in direct})
        missing = [entry for entry in entries if entry["object_id"] not in direct]
        if missing:
            mirror = compare_nccs_patch(missing)
            sources.update(mirror)
            via.update({oid: "irs_index_and_nccs_patch_index_and_xml_sha256" for oid in mirror})
    receipt = {
        entry["object_id"]: {
            "archive": sources[entry["object_id"]],
            "sha256": entry["sha256"],
            "member": entry["member"],
            "verified_by": via[entry["object_id"]],
        }
        for entry in filings
    }
    args.receipt.write_text(json.dumps(receipt, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
