# Research directory rollout

These commands are for the release operator. Local verification used an isolated D1 simulator. The production database, account plan, available space and Worker deployment require separate checks. Work from the reviewed site revision and the accepted publications revision. Run Node tools with the repository-supported Node runtime. On BuilderBob, use Node 24.22.0.

1. **Check the target and capacity.** Confirm the binding is `VALLEY_DESK_DB` on `the-valley-desk`, the deployed publication flag is false, and the account and database IDs match the release target. Read the plan, current database size and account usage in the D1 dashboard. **Stop here on Workers Free.** Production already occupies about 489 MiB according to the operator. The Free limit is 500 MB per database. Proceed only after the operator confirms paid capacity, checks a local import of the actual records, and allows headroom for other consumers and weekly updates. [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

   **Plan for about 563 MiB after a 30,000-paper year.** Including the post-load filter index and planner statistics, the project-only research database occupied 6,578,176 bytes in the local fixture. With the same 3,466 projects and 200,000 papers it occupied 477,491,200 bytes. The difference is about 2,355 bytes per additional paper. Starting at 489 MiB, allow 6.3 MiB for the project index and 67.4 MiB for 30,000 papers. This estimate uses synthetic bylines and excludes additional growth in other tables.

   Record the current Worker version and a Time Travel bookmark. List pending migrations using the normal checkout configuration. For the reported production ledger ending at 0040, expect 0041 through 0046. Stop and reconcile unexpected schema or ledger state.

   ```sh
   npx --no-install wrangler d1 info the-valley-desk
   npx --no-install wrangler d1 time-travel info the-valley-desk
   npx --no-install wrangler d1 migrations list the-valley-desk --remote
   ```

2. **Apply 0046 alone.** The research migration creates its own tables, indexes and triggers. Its visibility view reads the existing project-removal table. Discovery migrations 0041–0045 have no role in this schema. Prepare a temporary migration directory with the reviewed configuration and just the original 0046 filename. Wrangler uses that filename in the target database’s normal migration ledger. Run from the reviewed checkout root.

   ```sh
   release_dir=$(mktemp -d /workspace/tmp/builderbob/tvd-0046.XXXXXXXX)
   mkdir "$release_dir/migrations"
   cp wrangler.jsonc "$release_dir/"
   cp migrations/0046_research_directory.sql "$release_dir/migrations/"
   npx --no-install wrangler d1 migrations list the-valley-desk --remote --config "$release_dir/wrangler.jsonc"
   ```

   Continue only if this scoped list contains exactly `0046_research_directory.sql`. Ensure project removals exist using the idempotent SQL file. Read the count, then apply with the **same scoped config**.

   ```sh
   npx --no-install wrangler d1 execute the-valley-desk --remote --file ops/directory-removals.sql
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "SELECT count(*) AS project_removals FROM public_directory_removals"
   npx --no-install wrangler d1 migrations apply the-valley-desk --remote --config "$release_dir/wrangler.jsonc"
   ```

   Check the ledger and pending list from the original checkout. Expect the 0046 filename once, with 0041–0045 still pending. Both removal queries must succeed and the new research index should be empty before loading. If a command is interrupted, inspect the ledger, schema and scoped pending list before retrying.

   ```sh
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "SELECT name FROM d1_migrations WHERE name >= '0040' ORDER BY name"
   npx --no-install wrangler d1 migrations list the-valley-desk --remote
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "SELECT count(*) AS publication_removals FROM publication_removals"
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "SELECT kind,count(*) AS records FROM research_visible GROUP BY kind"
   ```

3. **Validate and prepare the reviewed input offline.** Set `data_tree` to the accepted publication checkout, `batch` to its reviewed JSON Lines file, and `run_dir` to a new private run directory on the workspace disk. Keep the file hashes. Use the publications agent’s schema and cross-file validator for a complete export. For a weekly delta, validate the integrated export including existing version targets, then retain the reviewed additions and changes as the batch. The loader consumes public projections only.

   ```sh
   data_tree=/workspace/path/to/accepted-publications-checkout
   batch="$data_tree/src/content/public-directory-publications.jsonl"
   run_dir=$(mktemp -d /workspace/tmp/builderbob/tvd-import.XXXXXXXX)
   registry="$data_tree/src/content/public-directory-institutions.json"
   removals="$data_tree/src/content/public-directory-publications-removals.json"
   python3 "$data_tree/scripts/publications/validate.py" "$batch"
   sha256sum "$batch" "$registry" "$removals" src/content/public-directory-projects.json > "$run_dir/input.sha256"
   python3 ops/load-research.py --removals "$removals" > "$run_dir/removals.sql"
   python3 ops/load-research.py --institutions "$registry" --projects src/content/public-directory-projects.json --publications "$batch" > "$run_dir/import.sql"
   split -l 1000 -d -a 6 "$run_dir/import.sql" "$run_dir/part-"
   ```

   Continue only after each command succeeds. The loader emits one upsert per listing. Exceptionally long bylines are staged in content-addressed chunks and assembled in the final upsert. Replay the batch after an interruption to finish and clear its staging rows. SQLite triggers update full text and all relationships within that statement. `--projects` takes the **complete** project projection, including when refreshing it alongside a new Worker bundle. It prunes obsolete project search rows. `--publications` takes either a full file or a delta. Absence from a publication batch has no deletion effect. `--removals` only adds tombstones. Replaying an older batch cannot clear one.

4. **Rehearse, then import.** First apply the same migration and files with `--local --persist-to "$run_dir/local-d1"` and compare counts with the reviewed records. In production, apply removals first. Sequential files bound import windows and make a failed part replayable. Keep production receipts private and inspect success and usage after each part. Remote file imports may temporarily interrupt database queries. Schedule large backfills in bounded windows compatible with the existing database's other consumers.

   ```sh
   if test -s "$run_dir/removals.sql"; then
     npx --no-install wrangler d1 execute the-valley-desk --remote --file "$run_dir/removals.sql" || exit 1
   fi
   for part in "$run_dir"/part-[0-9][0-9][0-9][0-9][0-9][0-9]; do
     npx --no-install wrangler d1 execute the-valley-desk --remote --file "$part" > "$part.receipt" || exit 1
   done
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "SELECT kind,count(*) AS records,count(DISTINCT group_id) AS works FROM research_visible GROUP BY kind"
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "SELECT count(*) AS matched FROM research_search WHERE research_search MATCH 'imaging'"
   npx --no-install wrangler d1 info the-valley-desk
   ```

   On a retry select only the numbered SQL files, for example `part-[0-9][0-9][0-9][0-9][0-9][0-9]`. Check the project count against the bundled projection minus removals, publication records against the pilot minus removals, and work totals against its grouped versions. Compare full-text matches with an equivalent local query. Verify an exact DOI, a no-DOI record, an affiliation source, a regional site, and a version pair if present. Check remaining space and row quotas.

   After the initial import, create the covering index and collect statistics on the populated listings table. Run the same checks locally during rehearsal. The filtered search works throughout the import. Check that the plan shows `USING COVERING INDEX research_filter_order` on the scale rehearsal. On production data the planner can choose a different path based on the distribution of the actual records.

   ```sh
   npx --no-install wrangler d1 execute the-valley-desk --remote --file ops/research-filter-index.sql
   npx --no-install wrangler d1 execute the-valley-desk --remote --file ops/research-summary.sql
   npx --no-install wrangler d1 execute the-valley-desk --remote --command "EXPLAIN QUERY PLAN SELECT id,kind,group_id,added FROM research_visible WHERE id IN (SELECT id FROM research_facets WHERE field='institution' AND value='drexel-university' INTERSECT SELECT id FROM research_facets WHERE field='county' AND value='philadelphia')"
   npx --no-install wrangler d1 info the-valley-desk
   ```

5. **Expose publications through a separately approved Worker release.** Set `PUBLICATIONS_PUBLIC_ENABLED` to the string `"true"` in the reviewed release configuration. Check the published home, an institution and county, both detail routes, feeds, API, sitemap index and a part. Verify the served version and the configured production flags, including the editorial automation hold. If exposure needs to be withdrawn, release the same Worker with the publication flag false. Preserve the database and removal tables.

6. **Apply a weekly batch.** Repeat the validation and import in steps 3 and 4 in a fresh run directory. SQLite maintains the covering index on each write. Repeat the statistics and plan check after a large change in volume or distribution. Generate `import.sql` with `--institutions "$registry" --publications "$batch"`. Include the complete project projection only when its source or institution mappings change. Compare the reviewed additions, changed records and removals with before/after counts. Recheck a changed record’s original `added` date, latest `checked` date and search terms. Review the actual D1 row metrics against the [measured batch](research-directory.md).

For an urgent publication removal, put the exact ID in a one-element JSON array, generate SQL with `python3 ops/load-research.py --removals removed.json`, inspect the quoted ID, then apply that file to the target database. Verify HTTP 410 on the HTML and JSON detail URLs and absence from the listing API, feeds and sitemap part. The Worker returns 503 if the required removal state becomes unreadable. Restore readable removal state before resuming reads.

Before applying migration 0058, update the directory runner and any staged summary refresh SQL to the release version. The refresh replaces rows in `research_summary_kinds` so the cache revision triggers survive. If the existing summary predates the `n` column, refresh it once with the previous release's script before applying 0058. After release, `ops/daily-directory.py STATE --measure` reports the D1 rows read by the revision lookup. Compare publication-page and cache-version queries in D1 Query Insights against equivalent pre-release traffic.

## Migration 0059 and Data Commons reads

Use this section for a directory already on 0058. The migration applies only to `the-valley-desk`. The Commons database needs no migration. The new code can answer from live listings before the first refresh. It also falls back to live counts if the new view is unavailable.

1. Rehearse on a local database. Apply the directory migration, then run the updated `ops/research-summary.sql`. Check `SELECT count(*) FROM research_current_snapshot` on a populated directory. Expect one row counted after a complete refresh. A fresh, empty directory returns zero.
2. Check an institution with more than one version of a paper. Compare work counts, earliest and latest activity, page order and the publication switch against direct counts. On the local copy, insert a removal. Expect zero current snapshots and immediate disappearance of the work when all versions are removed. Check a second time after refreshing.
3. At release, confirm the production migration ledger and bookmark. Apply 0059 only, use the revised summary SQL in each import runner, refresh the directory, and verify the marker before checking read savings. An old runner can clear the marker on its next refresh. The site then counts directly until a current refresh completes. If the Worker needs to be rolled back, the previous Worker can ignore the new marker and view.
4. Keep each Commons load and its source revision together in one import. The existing source digest covers the reviewed records. Change the dataset revision whenever its data changes. Set a source inactive for an immediate withdrawal. Editing rows without a corresponding revision change can leave cached results for up to five minutes.
5. Check the marker after every write outside the nightly job, including regional checks, removals and visibility changes: `SELECT count(*) FROM research_current_snapshot`. Zero means every directory page is counting live. Take a Time Travel bookmark, then run `ops/research-summary.sql` and check again. The nightly job makes this check however its run ends, refreshes a missing marker once, and sends a failure notice if the marker does not return. `summary` in its receipt records `current`, `refreshed` or `failed`.
6. Compare both cold and repeated requests with the same filters. The directory shares matched pages across routes only while the snapshot and response version hold. Organization searches and service-site filters share aggregates. Hospital file requests share the directory and still verify the requested revision. The first file request pays for a source revision check. Count that check when evaluating hit rates.

The geography API returns at most 5,000 entries per page. If the response includes `next_from`, pass that value in `from` with the same county and type until the field disappears. Large observation and place filters continue to accept up to 300 values per list.

### Cold directory filters

The main database refresh in `ops/research-summary.sql` builds `research_pair_pages` and `research_pair_insights` before marking the snapshot complete. Use the updated refresh in each import runner. A directory already on 0059 needs no further schema migration for these two tables. A refresh creates them. The previous Worker can ignore them on rollback.

For two distinct filters from county, institution and topic, the page index stores both date orders in blocks of 2,400 IDs. A single kind and the combined list each have their own counts and ordered IDs. Sidebar figures cover 3–600 matches. The Worker checks the current generation, fetches records through the visibility view and falls back to live queries when the summary is absent or invalidated. The selected order, kind, record fields, dates, search and multi-select predicates still determine eligibility.

Rehearse a complete refresh on the isolated copy. Check the largest ID arrays, SQL duration, extra storage and rows written. Compare HTML and JSON pages 1, 100, 101 and a page past the end with direct queries, including publication versions. Withdraw a visible listing on the copy and confirm it disappears immediately and stays absent after refresh. Refresh reads and writes count against savings. Measure the number of distinct eligible cold lookups between refreshes and test imports separately from steady-state traffic.

### Traffic monitoring

Run `python3 -B ops/commons_traffic.py YYYY-MM-DD` for a completed UTC day with `CLOUDFLARE_ZONE_ID` set to the site zone and `CLOUDFLARE_API_TOKEN` supplied by the environment with zone analytics read access. The command requests aggregate counts only. Compare equivalent weekdays across the site, the Commons page and the data API. The bot subset uses the same user-agent pattern as the initial review. It cannot identify individual people or classify all automation. Check D1 reads, writes and Worker CPU separately over the same interval. No traffic is blocked.

## AI referrals and citations

See [measurement and evidence](ai-audience.md) for the browser report, optional migration 0060 and citation imports.

### Deep pages, sitemaps and read monitoring

The directory refresh builds `research_list_pages` for the whole directory, publications, studies and individual institution, topic and county filters with at least 5,000 matches. A kind within a filter must itself reach 5,000. Each row holds up to 2,400 IDs in both activity and added order. The Worker still reads the selected records through `research_visible`. Other orders, searches, cursors and unsupported filters keep their existing paths.

The sitemap index uses current kind totals. Numbered files seek to the first ID recorded in `research_sitemap_starts` for each 5,000 records. A missing generation, table, block or starting position falls back to the live lookup. Regional data keeps its own checked-date join.

Install `ops/daily_summary.py` and `ops/research-summary.sql` together. The guarded runner builds both new tables alongside the existing pair tables in paced, restartable batches. It verifies coverage and publishes all four together. The previous Worker ignores the additive tables. A rollback can restore the previous Worker first. A refresh by an older runner leaves the new projections stale and the generation check disables them.

Look for `directory_reads` in Worker logs. These events cover the public directory handler. They exclude Commons database reads. The Worker logs every request with at least 5,000 measured rows, a D1 error, a pending call, an import retry, no response, a 410, a server error or at least five seconds elapsed, and samples 1% of the rest. Group by route, cache and operation. Weight routine events by the reciprocal of sampleRate for estimates. The rows and dbMs fields sum reported statement metadata including batch members. Missing metadata increments missing. Failed calls without results increment failures and have unknown cost. Shared work is counted on the request that issued it. Elapsed time can differ from summed D1 duration. No SQL, raw request URLs, search terms or user identifiers are included in these events.

## Journal and study refresh

Use the updated `ops/research-summary.sql` with `ops/daily_summary.py` on directory schema 0059 or later. This refresh installs the journal projection and three roster invalidation triggers. No new migration is needed. Run a full recount even when the daily deltas are empty. The study site labels also require the [site label refresh](clinical-studies.md#site-label-refresh). Complete those changes before the final recount.

The `journal-index` row in `research_summary_publications` carries the current generation, date and index version. Version 1 includes the eligible journal works. Version 2 adds journal title totals, topic counts by institution and `research_journal_terms`, keyed by heading and page with up to 256 work IDs per page. The four heading ranges keep the refresh sorts separate. The refresh prunes empty pages before publishing version 2. Between papers intersects these lists and checks the original headings and titles again. A valid older generation with version 1 uses the full work lookup. A missing or invalid generation suspends the result, including cached pages.

Rebuild the summary as a unit. Never edit the version flag separately. For rollback, the previous reader can use the same works table. An earlier writer publishes version 1 again and the reader ignores any remaining heading rows.

For an isolated local rehearsal with migrations and a populated fixture already installed in the disposable D1 directory, run from the release checkout.

```sh
npx --no-install wrangler d1 execute the-valley-desk --local --persist-to node_modules/.journal-rehearsal/db --file ops/research-summary.sql
PYTHONPATH=ops python3 -m unittest test_daily_directory.SummaryMarkerTests test_daily_directory.SummaryMemoryTests
```

For an authorized production recount, use the guarded runner below in the installed checkout. This command writes to the configured remote directory. Confirm the release revision and an idle directory importer first. Preserve the bookmark and command output with the release receipt. The runner stages the large lists, checks coverage and retains the existing directory import revision. A raw SQL file run alone would change that revision.

```sh
PYTHONPATH=ops python3 - <<'PY'
from pathlib import Path
from tempfile import TemporaryDirectory
from daily_d1 import D1
from daily_summary import PROGRESS, refresh

root = Path.cwd()
db = D1(root)
revision = db.revision()
if not revision or db.rows(PROGRESS, "pending summary"):
    raise SystemExit("Resolve the missing directory revision or pending refresh first")
print("Pre-refresh bookmark", db.bookmark(), flush=True)
with TemporaryDirectory(dir=root / "node_modules") as folder:
    sql = Path(folder) / "summary-refresh.sql"
    sql.write_bytes((root / "ops/research-summary.sql").read_bytes())
    refresh(db, sql, revision, revision, summary_only=True)
proof = db.rows("""
SELECT count(*) AS current,
 (SELECT count(*) FROM sqlite_master WHERE type='trigger'
  AND name IN ('invalidate_snapshot_roster_insert','invalidate_snapshot_roster_update',
               'invalidate_snapshot_roster_delete')) AS triggers,
 (SELECT count(*) FROM research_journal_works) AS works,
 (SELECT count(*) FROM research_journal_terms) AS pages,
 (SELECT count(*) FROM research_journal_terms WHERE json_array_length(ids) NOT BETWEEN 1 AND 256) AS bad_pages
FROM research_current_snapshot s JOIN research_summary_publications p
 ON p.field='journal-index' AND p.value=s.generation AND p.n=2
""", "journal generation")
print(proof)
if (db.revision() != revision or db.rows(PROGRESS, "remaining summary")
        or proof[0]["current"] != 1 or proof[0]["triggers"] != 3 or not proof[0]["works"]
        or not proof[0]["pages"] or proof[0]["bad_pages"]):
    raise SystemExit("Journal refresh verification failed")
PY
```

If interrupted, let the installed runner resume its matching checkpoint. Do not delete progress rows. Verify that the HTML and JSON routes agree on the latest count, the linked paper IDs and the snapshot date. Use an isolated fixture to test roster changes and withdrawals. Replaying an identical institution record keeps the generation and HTTP revision. Changing its parent clears the generation and changes the HTTP revision. The API then returns 503 until refresh, when the new parent appears. A removed publication must stay absent after refresh. The old Worker can ignore the new table and triggers. A refresh with older SQL removes the journal marker and disables journal reads until a current recount completes.
