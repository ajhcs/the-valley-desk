"""Paced facet-pair refresh for the guarded directory import."""

import json
import subprocess
from time import sleep

from daily_d1 import VERSION, quote

PAIR_START = "-- Facet pairs in the two default orders."
PAIR_END = "-- Written last: its presence tells the pages that the refresh finished."
PROGRESS = (
    "SELECT first AS revision,last AS generation,n AS step,"
    "last IS (SELECT generation FROM research_current_snapshot) AS current "
    "FROM research_summary_kinds WHERE scope_field='refresh' AND scope_value='' AND kind='directory'"
)
TABLES = ("research_pair_pages", "research_pair_insights")
IMPORT_ERRORS = (RuntimeError, subprocess.TimeoutExpired, json.JSONDecodeError)


def partition(load):
    base, pairs = load.split(PAIR_START)
    pairs, ending = pairs.split(PAIR_END)
    return base + ending, pairs


def next_tables(sql):
    for table in TABLES:
        sql = sql.replace(table, table + "_next")
    return sql


def pair_batches(pairs):
    pages, insights = pairs.split("-- First-page filter choices")
    page_create, pages = pages.split("DELETE FROM research_pair_pages;")
    insight_create, insights = (
        "CREATE TABLE" + insights.split("CREATE TABLE", 1)[1]
    ).split("DELETE FROM research_pair_insights;")
    setup = "".join(
        f"DROP TABLE IF EXISTS {table}_next;\nDROP TABLE IF EXISTS {table}_previous;\n"
        for table in TABLES
    ) + next_tables(page_create[page_create.index("CREATE TABLE"):] + insight_create)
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


def expect(condition):
    # Evaluate the precondition inside the same D1 import transaction as the
    # write. A stale generation must abort instead of publishing the batch.
    return (
        "CREATE TABLE daily_summary_guard(ok INTEGER CHECK(ok IS 1));\n"
        f"INSERT INTO daily_summary_guard VALUES(({condition}));\n"
        "DROP TABLE daily_summary_guard;\n"
    )


def refresh(d1, sql, revision, base_revision, *, summary_only=False):
    """Load ordinary summaries atomically, then stage and publish facet pairs."""
    label = "directory summary shard" if summary_only else "directory load and summary shard"
    base, pairs = partition(sql.read_text(encoding="utf-8"))
    recovered = False
    target = quote(revision)
    previous = "NULL" if base_revision is None else quote(base_revision)
    batches = list(pair_batches(pairs))

    def progress():
        rows = d1.rows(PROGRESS, "directory summary progress")
        if not rows:
            return None
        if len(rows) != 1 or rows[0]["revision"] != revision:
            raise RuntimeError("Another directory refresh is staged")
        return rows[0]

    def execute(content, name, committed, *, command=False):
        nonlocal recovered
        path = sql.with_name(f"{sql.stem}-{name}.sql")
        path.write_text(content, encoding="utf-8")
        try:
            d1.execute("--command" if command else "--file", content if command else path, f"{label} {name}")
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
        sleep(delay)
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
        predicate = "WHERE a.field=" if "WHERE a.field=" in batch else "WHERE p."
        batch = batch.replace(predicate, f"WHERE {condition} AND {predicate[6:]}", 1)
        sql.with_name(f"{sql.stem}-{name}.sql").write_text(batch, encoding="utf-8")
        result = d1.execute("--command", batch, f"{label} {name}")
        duration = max(item.get("meta", {}).get("duration") or 0 for item in result)
        delay = max(3, duration / 120)
        execute(checkpoint, name + "-checkpoint", lambda: step_done(step + 1), command=True)
    sleep(delay)

    complete = """
       (SELECT count(*) FROM research_pair_pages_next WHERE kind='' AND block=0)
        = (SELECT count(*) FROM research_summary_facets
           WHERE scope_field<field AND scope_field IN ('county','institution') AND field IN ('institution','topic'))
       AND (SELECT count(*) FROM research_pair_insights_next)
        = (SELECT count(*) FROM research_pair_pages_next WHERE block=0 AND json_array_length(ids) BETWEEN 3 AND 600)
    """
    swaps = "".join(
        f"ALTER TABLE {table} RENAME TO {table}_previous;\n"
        f"ALTER TABLE {table}_next RENAME TO {table};\n"
        for table in TABLES
    )
    # Older installs may not have pair tables until the first refresh.
    live_tables = [item["name"] for item in d1.rows(
        "SELECT name FROM sqlite_master WHERE name IN ('research_pair_pages','research_pair_insights')",
        "directory pair table schema",
    )]
    empty_live = "".join(
        f"CREATE TABLE {table} AS SELECT * FROM {table}_next WHERE 0;\n"
        for table in TABLES if table not in live_tables
    )
    execute(expect(staged(len(batches)) + " AND " + complete) + empty_live + swaps
            + f"UPDATE research_summary_kinds SET first={target} WHERE scope_field='data' AND scope_value='' AND kind='directory';\n"
            + "DELETE FROM research_summary_kinds WHERE scope_field='refresh' AND scope_value='' AND kind='directory';\n",
            "publish", lambda: progress() is None and d1.revision() == revision)
    return recovered
