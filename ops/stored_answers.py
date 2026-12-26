"""Rebuild the short answers in migration 0020 for each Data Commons source that changed.

Without --write this only reads, and lists what a run would rebuild. Each source is one small write,
so other readers wait for a moment and not for the whole rebuild. It can stop at any point and run
again: pages read a source live until its answers carry its current version.
"""

import argparse
from pathlib import Path
import sys
import time

from daily_d1 import D1, compact, quote
from nightly_retry import read_with_retry

ROOT = Path(__file__).resolve().parents[1]
FOLDER = ROOT / "ops/stored"
TABLES = "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('stored_sources','organization_lines')"
SAME = ("EXISTS (SELECT 1 FROM stored_sources k WHERE k.answer='{answer}' AND k.track={track} AND k.source_id={id} "
        "AND k.revision IS s.revision AND k.loaded IS s.loaded AND k.row_count IS s.row_count)")
SOURCE = SAME.format(answer="organizations", track="s.track", id="s.source_id")
DATASET = SAME.format(answer="organizations", track="''", id="s.id")
HISTORY = SAME.format(answer="history", track="''", id="s.id")
STALE = (f"SELECT 'organization-source' AS part,track,source_id AS source,row_count FROM commons_sources s WHERE active=1 AND NOT {SOURCE} "
         f"UNION ALL SELECT 'organization-dataset','',id,row_count FROM datasets s WHERE NOT {DATASET} "
         f"UNION ALL SELECT 'history-dataset','',id,row_count FROM datasets s WHERE NOT {HISTORY} ORDER BY 1,2,3")
READY = "SELECT count(*) AS n FROM geo_history_ready"
ALL = STALE.replace(f" AND NOT {SOURCE}", "").replace(f" WHERE NOT {DATASET}", "").replace(f" WHERE NOT {HISTORY}", "")
# Lines and versions of sources that are gone. Pages already ignore them.
GONE = ("DELETE FROM organization_lines WHERE NOT EXISTS (SELECT 1 FROM commons_sources s WHERE s.track=organization_lines.track "
        "AND s.source_id=organization_lines.source_id) AND NOT (track='' AND source_id IN (SELECT id FROM datasets)); "
        "DELETE FROM geo_history WHERE dataset NOT IN (SELECT id FROM datasets); "
        "DELETE FROM stored_sources WHERE NOT EXISTS (SELECT 1 FROM commons_sources s WHERE s.track=stored_sources.track "
        "AND s.source_id=stored_sources.source_id) AND NOT (track='' AND source_id IN (SELECT id FROM datasets))")
# Any load clears this mark. It returns only when every dataset's history is current.
MARK = f"INSERT OR IGNORE INTO geo_history_ready SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM datasets s WHERE NOT {HISTORY})"


def statements(part, track, source):
    """The rebuild for one source. Its version goes first and returns last, so half a rebuild is never used."""
    text = (FOLDER / f"{part}.sql").read_text(encoding="utf-8")
    lines = "\n".join(line for line in text.splitlines() if not line.startswith("--"))
    answer = "history" if part.startswith("history") else "organizations"
    first = f"DELETE FROM stored_sources WHERE answer='{answer}' AND track={quote(track)} AND source_id={quote(source)};"
    if answer == "history":
        first = "DELETE FROM geo_history_ready;" + first
    return first + "\n" + lines.replace("{track}", quote(track)).replace("{source}", quote(source))


def refresh(d1, *, write=False, force=False):
    started = time.monotonic()
    if d1.rows(TABLES, "stored answer tables")[0]["n"] != 2:
        return {"status": "unavailable"}
    stale = d1.rows(ALL if force else STALE, "stored answer versions")
    ready = d1.rows(READY, "history mark")[0]["n"] == 1
    if not force and not ready and not any(row["part"] == "history-dataset" for row in stale):
        # Something changed values without a new version, so no stored history can be trusted.
        stale += [row for row in d1.rows(ALL, "stored answer versions") if row["part"] == "history-dataset"]
    counts = {part: sum(row["part"] == part for row in stale)
              for part in ("organization-source", "organization-dataset", "history-dataset")}
    if not write:
        return {"status": "dry-run", "rebuild": counts, "history_ready": ready}

    def run(sql, label):
        # Each write can be repeated safely, so a transient refusal gets the same retries as a read.
        return read_with_retry(lambda: d1.execute("--command", sql, label), label, d1.read_events)

    for row in stale:
        run(statements(row["part"], row["track"], row["source"]), "stored answers")
    if stale or not ready:
        run(GONE, "stored answers of removed sources")
        run(MARK, "history mark")
    left = d1.rows(STALE, "stored answer versions")
    ready = d1.rows(READY, "history mark")[0]["n"] == 1
    return {"status": "current" if ready and not left else "partial", "rebuilt": counts, "left": len(left),
            "seconds": round(time.monotonic() - started)}


def after_load(d1):
    """For the loaders. A failure costs pages time, never correctness, so the load still counts."""
    try:
        return refresh(d1, write=True)
    except Exception as error:
        return {"status": "failed", "error": type(error).__name__}


def main():
    cli = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    cli.add_argument("--write", action="store_true", help="rebuild the answers in the production Data Commons database")
    cli.add_argument("--force", action="store_true", help="rebuild every source, changed or not")
    args = cli.parse_args()
    d1 = D1(ROOT, "VALLEY_DATA_DB", "valley-desk-data")
    result = refresh(d1, write=args.write, force=args.force)
    print(compact({**result, "rows_read": dict(d1.reads)}))
    return int(result["status"] == "partial")


if __name__ == "__main__":
    sys.exit(main())
