"""Work out each record's stored similar-research list here and load the ones that changed.

Without --write this only reads, and reports the rows a load would write. Stop it at any point and
run it again: pages use the lists only after the last step, and a rerun writes only what is missing.
"""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from uuid import uuid4

from daily_d1 import D1, compact, quote
from nightly_retry import read_with_retry

ROOT = Path(__file__).resolve().parents[1]
PAGE = 4000
STATEMENT_BYTES = 90_000  # D1 accepts 100,000 and Linux limits one command argument to 131,072.
SAMPLE = 5  # D1 also limits a compound SELECT to five parts.
SCHEMA = ("SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN "
          "('research_search','research_similar','research_similar_state')")
STATE = "SELECT token,ready FROM research_similar_state WHERE id=1"
# Only the fields that similarText() reads.
FIELDS = "json_object(" + ",".join(f"'{field}',json_extract(l.record,'$.{field}')" for field in (
    "title", "summary", "terms", "keywords", "conditions", "name", "purpose", "topics")) + ")"
TEXT = ("SELECT l.rowid AS listing,l.kind,l.title,l.keywords," + FIELDS + " AS fields,{stored} "
        "FROM research_listings l {join} WHERE l.rowid>{after} ORDER BY l.rowid LIMIT {limit}")
# The record count and the total words in each column, which every score depends on.
TOTALS = "SELECT hex(block) AS totals FROM research_search_data WHERE id=1"
_MATCH = "SELECT rowid AS listing,rank AS score FROM research_search WHERE research_search MATCH {match} "
RANK = _MATCH + "ORDER BY rank LIMIT 24"
# A second sort key lets local SQLite keep just the best 24 as it scans
# matches. Keep the reader's original query as the independent D1 check.
LOCAL_RANK = _MATCH.format(match="?") + "ORDER BY rank,rowid LIMIT 24"


class Changed(Exception):
    """Search text changed, or another load took over."""


def read_text(d1, index, schema, stored):
    """Copy the search text into a local index. Returns the record fields and the stored lists."""
    index.execute("CREATE TABLE research_listings(listing INTEGER PRIMARY KEY,title TEXT,keywords TEXT)")
    # The index definition comes from D1, so both split text into words the same way.
    index.execute(schema.replace("content_rowid='rowid'", "content_rowid='listing'"))
    fields, current, after = [], {}, 0
    columns, join = (("s.words,s.best", "LEFT JOIN research_similar s ON s.listing=l.rowid") if stored
                     else ("NULL AS words,NULL AS best", ""))
    while True:
        page = d1.rows(TEXT.format(stored=columns, join=join, after=after, limit=PAGE), "similar research text")
        index.executemany("INSERT INTO research_listings VALUES(:listing,:title,:keywords)", page)
        for row in page:
            fields.append(f"[{row['listing']},{json.dumps(row['kind'])},{row['fields']}]")
            if row["words"] is not None:
                current[row["listing"]] = [row["words"], json.loads(row["best"])]
        if len(page) < PAGE:
            break
        after = page[-1]["listing"]
    index.execute("INSERT INTO research_search(research_search) VALUES('rebuild')")
    index.commit()
    return fields, current


def search_words(fields):
    """The query and key for each record, from the code the pages use."""
    result = subprocess.run(["node", "--import", "tsx/esm", "ops/similar-words.mts"], cwd=ROOT, text=True,
                            input="\n".join(fields), capture_output=True, timeout=300)
    if result.returncode:
        raise RuntimeError("Search words failed: " + result.stderr.strip()[-300:])
    return {listing: (match, key) for listing, match, key in map(json.loads, result.stdout.splitlines())}


def rank(path, words, workers):
    """The 24 best matches for each record, in the order the pages use: score, then rowid."""
    local = threading.local()

    def best(match):
        if not hasattr(local, "index"):
            local.index = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        return [listing for listing, _ in local.index.execute(LOCAL_RANK, (match,))]

    with ThreadPoolExecutor(workers) as pool:
        lists = pool.map(best, (match for match, _ in words.values()), chunksize=200)
        return {listing: [key, found] for (listing, (_, key)), found in zip(words.items(), lists)}


def check_ranking(d1, index, words, lists):
    """Compare this index and a few of its lists with D1. A difference means the lists can't be trusted."""
    local = index.execute(TOTALS).fetchone()[0]
    if d1.rows(TOTALS, "similar research totals") != [{"totals": local}]:
        raise RuntimeError("The local search index does not match D1")
    step = max(1, len(lists) // SAMPLE)
    # Start at a different record each time, so repeated runs cover more of the directory.
    sample = list(lists)[uuid4().int % step::step][:SAMPLE]
    if not sample:
        return
    found = d1.rows(" UNION ALL ".join(
        f"SELECT * FROM (SELECT {listing} AS record,* FROM ({RANK.format(match=quote(words[listing][0]))}))"
        for listing in sample), "similar research sample")
    for listing in sample:
        ranked = sorted((row for row in found if row["record"] == listing), key=lambda row: (row["score"], row["listing"]))
        if [row["listing"] for row in ranked] != lists[listing][1]:
            raise RuntimeError(f"Listing {listing} ranks differently in D1")


def statements(rows, token):
    """Upserts that do nothing unless this load still holds the state row."""
    def statement(values):
        return ("INSERT INTO research_similar(listing,words,best) SELECT json_extract(value,'$[0]'),"
                "json_extract(value,'$[1]'),json_extract(value,'$[2]') FROM json_each('[" + ",".join(values) + "]') "
                f"WHERE EXISTS(SELECT 1 FROM research_similar_state WHERE id=1 AND ready=0 AND token={quote(token)}) "
                "ON CONFLICT(listing) DO UPDATE SET words=excluded.words,best=excluded.best")

    values, size = [], 0
    for row in rows:
        text = compact(row)
        if values and size + len(text) > STATEMENT_BYTES:
            yield statement(values), len(values)
            values, size = [], 0
        values.append(text)
        size += len(text) + 1
    if values:
        yield statement(values), len(values)


def load(d1, *, write=False, force=False, workers=4, work=None):
    started = time.monotonic()
    tables = {row["name"]: row["sql"] for row in d1.rows(SCHEMA, "similar research schema")}
    stored = "research_similar_state" in tables
    if write and not stored:
        return {"status": "unavailable"}
    state = d1.rows(STATE, "similar research state") if stored else []
    if state and state[0]["ready"] == 1 and not force:
        return {"status": "current"}

    def run(sql, label):
        # Each write can be repeated safely, so a transient refusal gets the same retries as a read.
        return read_with_retry(lambda: d1.execute("--command", sql, label), label, d1.read_events)

    def held(ready=0):
        return d1.rows(STATE, "similar research state") == [{"token": token, "ready": ready}]

    token = uuid4().hex
    if write:
        # Pages rank live from here until the last step. Any text change deletes this row.
        run(f"INSERT OR REPLACE INTO research_similar_state(id,token,ready) VALUES(1,{quote(token)},0)",
            "similar research claim")
    with tempfile.TemporaryDirectory(prefix="similar-lists-", dir=work) as directory:
        path = Path(directory) / "search.sqlite"
        index = sqlite3.connect(path)
        try:
            fields, current = read_text(d1, index, tables["research_search"], stored)
            words = search_words(fields)
            lists = rank(path, words, workers)
            changed = [[listing, *found] for listing, found in lists.items() if current.get(listing) != found]
            result = {"listings": len(fields), "lists": len(lists), "rows_to_write": len(changed),
                      "statements": sum(1 for _ in statements(changed, token))}
            try:
                check_ranking(d1, index, words, lists)
            except RuntimeError:
                if write and not held():
                    raise Changed from None
                raise
        finally:
            index.close()
    if not write:
        return {"status": "dry-run", **result, "seconds": round(time.monotonic() - started)}
    written = 0
    for sql, count in statements(changed, token):
        if run(sql, "similar research lists")[0].get("meta", {}).get("changes") == 0:
            raise Changed  # An early stop. The check below is what decides.
        written += count
    run(f"UPDATE research_similar_state SET ready=1 WHERE id=1 AND token={quote(token)}", "similar research ready")
    if not held(ready=1):
        raise Changed
    return {"status": "ready", **result, "rows_written": written, "seconds": round(time.monotonic() - started)}


def main():
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--write", action="store_true", help="load the lists into production D1")
    cli.add_argument("--force", action="store_true", help="work the lists out again even if they are in use")
    cli.add_argument("--workers", type=int, default=4)
    cli.add_argument("--work", type=Path, help="folder for the temporary search index, about 80 MB")
    args = cli.parse_args()
    d1 = D1(ROOT)
    try:
        result = load(d1, write=args.write, force=args.force, workers=args.workers, work=args.work)
    except Changed:
        result = {"status": "changed"}
    # "changed" is not an error: pages rank live, and the next run loads the lists.
    print(compact({**result, "rows_read": dict(d1.reads)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
