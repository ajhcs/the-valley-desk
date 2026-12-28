"""Paced facet-pair refresh for the guarded directory import."""

import json
import subprocess
from datetime import datetime, timezone
from time import monotonic, sleep

from daily_d1 import VERSION, quote

PAIR_START = "-- Facet pairs in the two default orders."
PAIR_END = "-- Written last: its presence tells the pages that the refresh finished."
PROGRESS = (
    "SELECT first AS revision,last AS generation,n AS step,"
    "last IS (SELECT generation FROM research_current_snapshot) AS current "
    "FROM research_summary_kinds WHERE scope_field='refresh' AND scope_value='' AND kind='directory'"
)
TABLES = ("research_pair_pages", "research_pair_insights")
LIST_TABLES = ("research_list_pages", "research_sitemap_starts")
LIST_START = "-- Deep lists and sitemap positions."
BATCH_GUARD = "/* current generation */ 1"
IMPORT_ERRORS = (RuntimeError, subprocess.TimeoutExpired, json.JSONDecodeError)


def partition(load):
    base, pairs = load.split(PAIR_START)
    pairs, ending = pairs.split(PAIR_END)
    return base + ending, pairs


def next_tables(sql):
    for table in TABLES + LIST_TABLES:
        sql = sql.replace(table, table + "_next")
    return sql


def list_batches(section):
    """Build one order-independent set of scope partitions in a stable checkpoint order."""
    lists, boundaries = section.split("CREATE TABLE IF NOT EXISTS research_sitemap_starts")
    setup, lists = lists[lists.index("CREATE TABLE"):].split("DELETE FROM research_list_pages;")
    maps, boundaries = boundaries.split("DELETE FROM research_sitemap_starts;")
    yield setup + "CREATE TABLE IF NOT EXISTS research_sitemap_starts" + maps

    # Keep the two window sorts bounded. The global branches do not need any facet probes.
    prefix, members = lists.split("), members AS (")
    members, ranking = members.split("), ranked AS MATERIALIZED (")
    facets, whole, kinds = members.split(" UNION ALL")
    def shard(source):
        return prefix + "), members(field,value,kind,id,activity,added) AS (" + source + "), ranked AS MATERIALIZED (" + ranking.rstrip().removesuffix(";") + " WHERE " + BATCH_GUARD

    yield shard(whole)
    yield shard(kinds)
    for condition in ("s.field='county' AND s.value='philadelphia'",
                      "s.field='county' AND s.value<>'philadelphia'",
                      "s.field='institution' AND s.value<'p'",
                      "s.field='institution' AND s.value>='p' AND s.value<'u'",
                      "s.field='institution' AND s.value>='u'",
                      "s.field='topic' AND s.value<'d'",
                      "s.field='topic' AND s.value>='d'"):
        for kind in ("s.kind=''", "s.kind<>''"):
            yield shard(facets + " WHERE " + condition + " AND " + kind + "\n")
    yield boundaries.rstrip().removesuffix(";") + " AND " + BATCH_GUARD


def pair_batches(pairs):
    pairs, _, section = pairs.partition(LIST_START)
    lists = iter(list_batches(section)) if section else iter(())
    tables = TABLES + LIST_TABLES if section else TABLES
    pages, insights = pairs.split("-- First-page filter choices")
    page_create, pages = pages.split("DELETE FROM research_pair_pages;")
    insight_create, insights = (
        "CREATE TABLE" + insights.split("CREATE TABLE", 1)[1]
    ).split("DELETE FROM research_pair_insights;")
    setup = "".join(
        f"DROP TABLE IF EXISTS {table}_next;\nDROP TABLE IF EXISTS {table}_previous;\n"
        for table in tables
    ) + next_tables(page_create[page_create.index("CREATE TABLE"):] + insight_create + next(lists, ""))
    yield setup
    # Keep the driving facet indexed and bound the dense Philadelphia and
    # institution ranges separately. The predicates partition complete pairs.
    pages = next_tables(pages).replace(
        "FROM research_facets a JOIN research_facets b", "FROM research_facets a CROSS JOIN research_facets b"
    ).replace("JOIN research_visible v", "CROSS JOIN research_visible v")
    for fields, ranges in (
        (("county", "institution"), ("a.value<>'philadelphia'", "a.value='philadelphia' AND b.value<'p'",
                                     "a.value='philadelphia' AND b.value>='p' AND b.value<'u'",
                                     "a.value='philadelphia' AND b.value>='u'")),
        (("county", "topic"), ("a.value<>'philadelphia'", "a.value='philadelphia' AND b.value<'h'",
                               "a.value='philadelphia' AND b.value>='h'")),
        (("institution", "topic"), ("a.value<'p'", "a.value>='p' AND a.value<'u'", "a.value>='u'")),
    ):
        left, right = map(quote, fields)
        for condition in ranges:
            yield pages.replace(
                "a.field IN ('county','institution') AND b.field IN ('institution','topic')",
                f"a.field={left} AND b.field={right} AND {condition}",
            )
    insights = next_tables(insights)
    bounds = ('["county","p', '["institution"', '["institution","p')
    for i in range(len(bounds) + 1):
        lower = f"p.pair>={quote(bounds[i - 1])} AND " if i else ""
        upper = f"p.pair<{quote(bounds[i])} AND " if i < len(bounds) else ""
        yield insights.replace("WHERE p.block=0 AND", f"WHERE {lower}{upper}p.block=0 AND")

    for batch in lists:
        yield next_tables(batch)


def expect(condition):
    # Evaluate the precondition inside the same D1 import transaction as the
    # write. A stale generation must abort instead of publishing the batch.
    return (
        "CREATE TABLE daily_summary_guard(ok INTEGER CHECK(ok IS 1));\n"
        f"INSERT INTO daily_summary_guard VALUES(({condition}));\n"
        "DROP TABLE daily_summary_guard;\n"
    )


def reported(result, key):
    """Sum one D1 meta field, or None unless every result reports it."""
    try:
        values = [item["meta"][key] for item in result]
        return round(sum(values)) if values else None
    except Exception:
        return None


class Gap:
    """Time between summary writers, kept only in the private receipt. Recording never fails a load."""

    def __init__(self, d1):
        self.d1, self.timings = d1, getattr(d1, "summary_timings", None)
        self.open(monotonic())

    def open(self, at):
        self.start, self.paced, self.requested, self.reading, self.reads = at, 0, 0, 0, 0
        try:
            self.seen = len(self.d1.read_events)
        except Exception:
            self.seen = None

    def pause(self, seconds):
        start = monotonic()
        self.requested += seconds
        try:
            sleep(seconds)
        finally:
            self.paced += monotonic() - start

    def read(self, call, *args):
        start = monotonic()
        self.reads += 1
        try:
            return call(*args)
        finally:
            self.reading += monotonic() - start

    def retries(self):
        # Requested backoff, already inside read_ms. None when D1 keeps no read events.
        try:
            waits = [event["wait_seconds"] for event in self.d1.read_events[self.seen:] if event["wait_seconds"]]
            return {"retry_wait_ms": round(sum(waits) * 1000), "retries": len(waits)}
        except Exception:
            return {"retry_wait_ms": None, "retries": None}

    def record(self, event, end):
        """Append an event with the gap that ended at `end`. Never retain SQL, IDs or error text."""
        if self.timings is None:
            return
        try:
            # Trim rounding from the parts so gap = pace + read + other holds exactly
            # in the stored integers and other is never negative.
            gap = round((end - self.start) * 1000)
            pace = min(round(self.paced * 1000), gap)
            read = min(round(self.reading * 1000), gap - pace)
            event.update(gap_ms=gap, pace_ms=pace, pace_requested_ms=round(self.requested * 1000),
                         read_ms=read, reads=self.reads, **self.retries(), other_ms=gap - pace - read)
        except Exception:
            pass  # Keep the writer's own timing.
        try:
            self.timings.append(event)
            del self.timings[:-256]  # Bound history on repeated recovery.
        except Exception:
            pass


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def refresh(d1, sql, revision, base_revision, *, summary_only=False):
    """Load ordinary summaries atomically, then stage and publish facet pairs."""
    gap = Gap(d1)
    try:
        return load_summary(d1, sql, revision, base_revision, gap, summary_only)
    finally:
        # Time after the last writer, on success or failure. As for a writer, the gap ends at "start".
        gap.record({"phase": "end", "summary_only": summary_only, "start": utc_now()}, monotonic())


def load_summary(d1, sql, revision, base_revision, gap, summary_only):
    label = "directory summary shard" if summary_only else "directory load and summary shard"
    base, pairs = partition(sql.read_text(encoding="utf-8"))
    recovered = False
    target = quote(revision)
    previous = "NULL" if base_revision is None else quote(base_revision)
    batches = list(pair_batches(pairs))
    tables = TABLES + LIST_TABLES if LIST_START in pairs else TABLES

    def progress():
        rows = gap.read(d1.rows, PROGRESS, "directory summary progress")
        if not rows:
            return None
        if len(rows) != 1 or rows[0]["revision"] != revision:
            raise RuntimeError("Another directory refresh is staged")
        return rows[0]

    def submit(flag, value, name):
        # Time only the writer call, including Wrangler transport and polling.
        # Its response can be lost after commit. Keep verification independent.
        if gap.timings is None:
            return d1.execute(flag, value, f"{label} {name}")
        event = {"phase": name, "summary_only": summary_only, "import": flag == "--file",
                 "start": utc_now(), "acknowledged": False}
        result = None
        start = monotonic()
        try:
            result = d1.execute(flag, value, f"{label} {name}")
            event["acknowledged"] = True
            return result
        finally:
            end = monotonic()
            event.update(elapsed_ms=round((end - start) * 1000), d1_ms=reported(result, "duration"),
                         rows_read=reported(result, "rows_read"), rows_written=reported(result, "rows_written"))
            gap.record(event, start)
            gap.open(end)

    def execute(content, name, committed, *, command=False):
        nonlocal recovered
        path = sql.with_name(f"{sql.stem}-{name}.sql")
        path.write_text(content, encoding="utf-8")
        try:
            submit("--command" if command else "--file", content if command else path, name)
        except IMPORT_ERRORS:
            if not committed():
                raise
            recovered = True
            d1.unmeasured.add(f"{label} {name}")
            return
        if not committed():
            raise RuntimeError(f"Directory summary {name} did not commit")

    def base_done():
        row = progress()
        return row is not None and row["current"] == 1 and row["step"] == 0

    row = progress()
    if row is None or row["current"] != 1:
        if row is not None and not summary_only:
            # Listings and inbox decisions committed in the base transaction.
            # A later removal or visibility change requires recounting only.
            base, _ = partition(sql.with_name("summary-recount.sql").read_text(encoding="utf-8"))
        execute(
            expect(f"({VERSION}) IS {previous}") + base
            + f"UPDATE research_summary_kinds SET first={previous} WHERE scope_field='data' AND scope_value='' AND kind='directory';\n"
            + "INSERT INTO research_summary_kinds "
            + f"SELECT 'refresh','','directory',0,{target},generation,NULL,0 FROM research_current_snapshot;\n",
            "base", base_done,
        )
        row = progress()
    generation = quote(row["generation"])

    def staged(step):
        return (
            f"EXISTS(SELECT 1 FROM ({PROGRESS}) WHERE revision={target} "
            f"AND generation={generation} AND current=1 AND step={step}) AND ({VERSION}) IS {previous}"
        )

    def step_done(step):
        row = progress()
        return row is not None and row["current"] == 1 and row["step"] == step

    delay = 3
    for step in range(row["step"], len(batches)):
        gap.pause(delay)
        name = f"pair-{step:02d}"
        condition = staged(step)
        batch = batches[step]
        checkpoint = (
            f"UPDATE research_summary_kinds SET n={step + 1} WHERE scope_field='refresh' "
            f"AND scope_value='' AND kind='directory' AND {condition};\n"
        )
        if step == 0:
            # Setup changes several tables. Use the transactional import path.
            execute(expect(condition) + batch + checkpoint, name, lambda: step_done(1))
            continue
        # Each shadow write is one idempotent statement. Its checkpoint is a
        # separate guarded write so REST multi-statement rollback isn't needed.
        batch = batch.replace("INSERT INTO", "INSERT OR REPLACE INTO", 1)
        if BATCH_GUARD in batch:
            batch = batch.replace(BATCH_GUARD, condition)
        else:
            predicate = "WHERE a.field=" if "WHERE a.field=" in batch else "WHERE p."
            batch = batch.replace(predicate, f"WHERE {condition} AND {predicate[6:]}", 1)
        if condition not in batch:
            raise RuntimeError("Missing summary generation guard")
        sql.with_name(f"{sql.stem}-{name}.sql").write_text(batch, encoding="utf-8")
        result = submit("--command", batch, name)
        duration = max(item.get("meta", {}).get("duration") or 0 for item in result)
        delay = max(3, duration / 120)
        execute(checkpoint, name + "-checkpoint", lambda: step_done(step + 1), command=True)
    gap.pause(delay)

    complete = """
       (SELECT count(*) FROM research_pair_pages_next WHERE kind='' AND block=0)
        = (SELECT count(*) FROM research_summary_facets
           WHERE scope_field<field AND scope_field IN ('county','institution') AND field IN ('institution','topic'))
       AND (SELECT count(*) FROM research_pair_insights_next)
        = (SELECT count(*) FROM research_pair_pages_next WHERE block=0 AND json_array_length(ids) BETWEEN 3 AND 600)
    """
    if LIST_START in pairs:
        complete += """
          AND (SELECT count(*) FROM research_sitemap_starts_next) =
              (SELECT coalesce(sum((n+4999)/5000),0) FROM research_summary_kinds
               WHERE scope_field='' AND scope_value='' AND kind IN ('publication','study','dataset'))
          AND NOT EXISTS (
            WITH expected(field,value,kind,n) AS (
              SELECT scope_field,scope_value,kind,n FROM research_summary_kinds
              WHERE (scope_field='' AND kind IN ('publication','study'))
                 OR (scope_field IN ('county','topic','institution') AND n>=5000)
              UNION ALL
              SELECT scope_field,scope_value,'',sum(n) FROM research_summary_kinds
              WHERE scope_field IN ('','county','topic','institution')
              GROUP BY scope_field,scope_value HAVING scope_field='' OR sum(n)>=5000
            )
            SELECT field,value,kind,(n+2399)/2400 FROM expected
            EXCEPT SELECT field,value,kind,count(*) FROM research_list_pages_next GROUP BY field,value,kind
          )
        """
    swaps = "".join(
        f"ALTER TABLE {table} RENAME TO {table}_previous;\n"
        f"ALTER TABLE {table}_next RENAME TO {table};\n"
        for table in tables
    )
    # Older installs may not have pair tables until the first refresh.
    live_tables = [item["name"] for item in gap.read(
        d1.rows, "SELECT name FROM sqlite_master WHERE name IN (" + ",".join(map(quote, tables)) + ")",
        "directory pair table schema",
    )]
    empty_live = "".join(
        f"CREATE TABLE {table} AS SELECT * FROM {table}_next WHERE 0;\n"
        for table in tables if table not in live_tables
    )
    execute(expect(staged(len(batches)) + " AND " + complete) + empty_live + swaps
            + f"UPDATE research_summary_kinds SET first={target} WHERE scope_field='data' AND scope_value='' AND kind='directory';\n"
            + "DELETE FROM research_summary_kinds WHERE scope_field='refresh' AND scope_value='' AND kind='directory';\n",
            "publish", lambda: progress() is None and gap.read(d1.revision) == revision)
    return recovered
