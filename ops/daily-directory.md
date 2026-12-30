# Daily directory updates

The BuilderBob user timer runs at 3:10 a.m. Eastern. The runner refreshes listed
GitHub metadata, searches the retained regional account rosters for new projects,
runs the Europe PMC affiliation and Terra topic pipeline, collects the two-state
ClinicalTrials.gov index and reviews the reader inbox. It sends a guarded D1
import and rebuilds the directory summaries. A code release is needed only when
the Worker or loader changes.

An existing study is removed only after an exact registry lookup establishes
that no listed site can be in the nine counties. Missing or ambiguous locations
retain the prior listing and count as unresolved. The durable removal ledger
prevents reimport.

The per-kind 5% limit counts additions, removals and changes to listing name,
purpose, institution, county, label, topic, license, language or archive status.
A run can remove up to 25 records per kind. Stars, pushed dates and repository
descriptions still update. GitHub's missing and unrecognized licenses stay empty.
If a listing's exact GitHub URL now identifies a different public repository
and the original repository ID returns 404, the guarded import removes the
old listing and records both IDs in the private receipt. The replacement goes
through ordinary qualification with its own ID and evidence. A missing URL
alone keeps the existing listing, and unresolved identity mismatches stop the run.
Roster discovery checks creation dates for the public update. The optional
push-date review surfaces older repositories when new work appears and keeps
one pending candidate per GitHub repository ID.

The runner checks staged dates before it prepares the import. Invalid and
future dates block the affected data. Source-reported year or month precision
is retained.
Europe PMC shares a three-minute cooldown across the collection after a
temporary failure. One request probes for recovery. If it fails, the next
cooldown is six minutes. The runner honors a longer `Retry-After` within six
minutes and stops if the provider asks for more time. It reuses verified pages
from the same run. Each request gets at most three attempts, and the runner
holds the publication window whenever it cannot verify complete coverage. If overlapping
searches return different metadata, an exact accession lookup must confirm the
identity and index date.

Eligible papers tagged Other science remain in the publication delta. Above
12%, the journal and daily summary record the fraction for review. The private
receipt records the count, denominator and exact affected IDs. Papers with
unresolved topics remain private and their IDs also appear in the receipt.

A publication coverage, classification or validation failure leaves the
publication checkpoint at the last verified date. Projects, studies and
independently eligible datasets can still finish their guarded import. The
receipt records a partial run after readback, and new publication suggestions
that could not be evaluated stay in the inbox. A later run retries the same
publication window. The three-night report counts completed scheduled runs.

An explicit Crossref preprint relation can connect an existing record to an
eligible record in a later batch. A preprint and its journal article retain
their own dates and identifiers. Conflicting version links remain for review.

The inbox query reads the record ID, type and link. It does not select emails,
messages or the reader's connection text. GitHub URLs must resolve to a public
repository with independently supported regional account evidence. Registry and
publication suggestions are matched to independently qualified records. Notes
use fixed outcomes or a public listing ID.

### Supplemental discovery

To enable private review after the scheduled import and readback, put
`{"start":"YYYY-MM-DD","review_sources":["pubmed","biorxiv","medrxiv"],"review_github_pushes":true}` in
`STATE/discovery-sources.json`, using the first completed date to cover.
For an independent source check, run
`python3 ops/daily_discovery.py STATE NEW_PRIVATE_OUTPUT START END` with completed
dates. The optional `--source` flag selects particular feeds for the check.

PubMed uses citation creation dates. bioRxiv and medRxiv use posting and
revision dates and supply explicit journal links in a separate feed. Each
source checkpoint advances only after the complete requested window and its
review file are saved. The preprint feeds retry HTTP 503 after 2, 5 and 10
seconds and honor longer `Retry-After` waits up to 30 seconds. If a feed still
fails, its next run resumes the same date window and rechecks the retained
pages before fetching the missing pages. If the pages disagree on coverage,
the next run fetches that window again and retains the earlier receipts.
The posting and journal-link feeds must both finish before the source advances.
The review groups exact DOI, PMID, PMCID and arXiv
identifiers and flags contradictory matches. Raw source receipts and review
files stay in private run storage. A direct preprint feed supplies the
corresponding author's institution, so regional counts cover those affiliations.

Code availability statements in up to 60 accessible PMC articles per run
and in relevant preprint abstracts can surface GitHub links from accounts
outside the retained roster. These links are review leads with the source
article attached. The nightly job carries failed and unattempted PMC articles
forward in private state. On the first run it covers records added since the
configured discovery start date. Each run saves its review before advancing the
PMC checkpoint and checks that pending records are still visible and eligible.
The GitHub push review writes `STATE/github-push-candidates.json` after a
complete roster scan and holds the window open if the scan fails.
The supplemental review leaves the public import and Europe PMC checkpoint
under their existing coverage requirements.

## BuilderBob cutover

### Institutional research sources

`ops/institutional-research-sources.json` lists the first-party pages and RSS
feeds for university health updates, hospital research news, institutional
journals, and local life-science innovation. The collector checks every article
linked by a configured page or exposed by a feed. For the Jefferson Health
archive it also follows every numbered page linked by the archive. It records
the publisher's own title and date evidence where available and keys each record
by its HTTPS publisher URL.
Article and feed dates stay distinct from listing discovery dates. Coverage is
limited to each configured collection. The source report shows archive pages
visited, blocked or failed pages and articles, and any archive pages left after
a publisher rate limit.

For a preview with no database access, run
`python3 -B ops/daily_institutional_research.py NEW_PRIVATE_OUTPUT`. The
directory receives a JSON review and a staged SQL load for local rehearsal.
Add `--source jefferson-health` to preview the Jefferson archive by itself.

After applying migration `0057` and installing the reviewed runner, enable
`"review_institutional_sources": true` in the existing
`STATE/discovery-sources.json`. The same scheduled run upserts candidates
into `institutional_research_candidates` in the main D1 database and writes
`institutional-research-review.json` with the last seven days of first
observations, counts by kind, and current per-source coverage. The file is
private. It includes links to repositories, reviewed software product sites,
datasets, trial records and publications found in article content or feed
descriptions, with the originating item URL for each link. The nightly receipt
records the item and link counts verified by a database readback. Candidates still need item-level relevance
and linkage checks before they qualify for public research listings. A blog post, press release, and a
journal article can describe the same work. The analysis counts the source
items and retains their publisher links for review.

### Directory runner

This writer requires directory migration `0065_study_response_revision.sql`. It captures the study revision before collection. A batch containing studies checks it inside the first write transaction. A study change during collection or before a retry stops stale writes. A batch whose base already committed resumes the summary without replaying its listings.

Before changing writer policy or performing a [site label correction](clinical-studies.md#site-label-refresh), account for the daily lock, private `pending.json`, the live data revision, the refresh marker and the cursor. The runner refuses to resume an older policy. Keep the receipt, staged files and bookmarks. If the base never committed, reconcile and regenerate from current inputs. If the base committed, reconcile the inbox and listings, complete the interrupted summary and verify the cursor exactly once. An unchanged data revision alone cannot distinguish those cases. Do not clear pending state, replay old SQL or run a standalone recount over a partial import.

Use a clean checkout of the reviewed code at
`/workspace/build/builderbob/tvd-daily-directory/checkout` with its locked npm
dependencies. The private state directory uses mode 0700. Provision the existing
GeoNames `US.zip` and the private `hold-ids.txt` from the weekly service there.
The daily cursor inherits the weekly publication watermark on first run.

Run `python3 ops/daily-directory.py STATE --measure` after production has the
reader inbox migration. The result records D1's rows-read metrics for the
project queries, version lookup, visibility, removals, inbox and the first page
of each inventory. Then run `python3 ops/daily-directory.py STATE --plan` to
check the proposed data changes. The service verifies that the live home, county,
project and API responses are using D1 before the first write.

Run the reviewed runner by hand first. Link the two unit files to the user unit
directory and enable the daily timer after the hand run completes. The daily
service disables the weekly timer after the first scheduled run with a verified
publications load. The existing weekly state and cursor remain available.

The runner keeps the D1 Time Travel bookmark and import digest in the run
receipt. It verifies the original `load.sql` digest before deriving smaller
transaction files. The first transaction applies the listing changes and the
ordinary summaries together. Facet-pair pages and insights are then built
serially into staging tables under that snapshot's generation. During the fill,
pair requests can use live queries. The final transaction checks the generation
and row totals, swaps both tables and stamps the directory revision.

The runner sends each data shard as a single repeatable query, then records
a checkpoint with the same revision and generation guard. It waits at least
three seconds between shards. A retry against the same directory revision
repeats any shard whose checkpoint did not commit. If a
removal or visibility change invalidates the staged generation, the runner
recounts the updated directory and restarts the pair fill without replaying the
listing or inbox decisions. A lost import response is accepted only after
reading its committed checkpoint from D1. The cursor and verified snapshot
advance after final publication and live readback. The writer projects public
listings before creating blobs on `data/directory-snapshots`. A verified import
can fast-forward it again on the same day when a retry adds public changes.
Identical same-day snapshots are reused.

Every writer, including a manual hold or site correction, must coordinate
through the same state directory's `daily.lock`. Immediately before reading
the public inventory, the runner checks the committed batch revision and
captures the response revision, study revision and current summary generation
in one D1 query. It checks them again just before a push or same-day reuse
and after a successful push. A missing, invalid or changed value stops
completion and leaves the pending receipt and cursor in place.

D1 and Git have no shared transaction. If a push may have completed, inspect
the remote tip immediately and treat the new commit as potentially public.
Reconcile the pending receipt and live revision under the lock. A retry of an
already committed batch reads a fresh inventory without replaying its import.
Verify the corrected tip and review any earlier exposure separately.

In `studys.jsonl` the writer places the safe site label in both `facility` and
`display_name`. It withholds unclassified and malformed names, checks older
classified labels against the current rules, and omits matching evidence and the
private label version. Invalid site structures stop publication. The source
inventory remains private and unchanged for collection. After a
[label correction](clinical-studies.md#site-label-refresh), compare the new
branch tip with the corrected study API, including both fields for a masked
site and a public clinic. Never print registry labels in the receipt.
Replacing the tip does not remove older blobs. Review prior access and history
privately and retain recovery evidence for any separately authorized remediation.

GitHub requests retry a server error, abuse throttle, timeout or dropped
connection twice, after 10 and 30 seconds. A GraphQL batch that GitHub returns
incomplete is retried the same way. Exhausted rate limits, 404s and other client
errors return immediately to the calling stage. A failed run's private `receipt.json` keeps an
`error_detail` with the exception message and its cause, with credentials
redacted. The journal, `daily.log` and alerts still name only the stage and the
error type.

`daily.log` gives one line per date. Failed or stopped runs queue an email
through the Worker's `NOTIFY_OPS` binding. Set `DIRECTORY_NOTIFICATION_TOKEN`
as a Worker secret and store the matching value in the state directory's
mode-0600 `notification-token` file. Run `python3 ops/daily_notify.py STATE --test`
once after deployment. The first three consecutive completed scheduled runs
write `first-three-nights.txt` and queue the one-time email report.

### Similar research lists

Record pages read each record's similar research from `research_similar` (migration 0061) while
the lists are current, and rank it live otherwise. Any new, deleted or retitled listing switches
the lists off. After applying 0061 and loading the lists once by hand, put `{"enabled": true}` in
`STATE/similar-lists.json`. The runner then calls `ops/similar_lists.py --write` once the night's
import is recorded, with a 20-minute limit. A failure is noted in the receipt's `similar_lists` and
the daily log, and leaves the import as it was. Pages rank live until the next successful run.
Run `python3 ops/similar_lists.py` without `--write` for a read-only preview of the rows a load
would write. Run it with `--write` after any listing load outside the nightly job.

### GitHub account discovery

Set `"review_github_accounts": true` in `STATE/discovery-sources.json` to
enable account review inside supplemental discovery. The existing nightly
timer polls the exact account IDs in `ops/github-account-roster.json` alongside
the retained roster. The job verifies the GitHub owner ID before using a
reviewed roster association to qualify a repository.

The review checks code availability links and exact author-linked GitHub
accounts in validated NCBI PMC EFetch full text. It counts metadata-only
responses separately from completed full-text checks. It also searches a
separate daily PubMed window for Pennsylvania affiliations. A paper can establish a connection for
its exact repository. A Pennsylvania author account needs author-scoped
affiliation or explicit profile location and an exact author link or ORCID
match. The statewide search feeds private review under the existing
nine-county public listing rules.

`ops/github-account-sources.json` lists reviewed lab and institutional pages.
The review follows bounded, same-site linked pages under each configured path.
Run receipts record checked, failed, and deferred work. The persistent
`github-account-review.json` in private state keeps pending work and exact
source evidence for new account candidates. A link from a roster page can
also point to a collaborator or third-party tool. Review that evidence before
adding an account to the tracked roster, and apply the normal repository
qualification rules to its projects.

### Recovering from read failures

Use the timer's effective environment, including its runtime override. The pinned
Node 24 directory must precede the user launcher for Wrangler. Check the private
receipt under `STATE/runs/DAY-REVISION/`, the actual cursor and any pending import.
A failed receipt's target date alone cannot establish coverage.

Single SELECTs retry D1 overload (7429) after 15 and 45 seconds. An intermittent
authentication rejection (10000) gets one confirmation after 45 seconds using
the same credentials. Public probes retry transient HTTP and connection failures.
A longer numeric Retry-After is honored up to 90 seconds. A longer or unparsed
value stops the check. A 200 without the required D1 header still fails. No
mutation or file import is replayed by this retry logic. Private `read_events`
include check, attempt, status or error code and delay. The daily log gives
retry counts. Keep SQL, response headers, bodies and credentials out of alerts.

The runner checks stored counts before the public probes. It postpones regional
publisher-date writes until the listing batch is staged, then refreshes counts
in that batch. If collection fails, the independent date checks and count repair
still run. An interrupted process can leave the marker absent. On the next run
the runner restores the counts against the existing revision before probing.

The directory receipt, cursors and completion log are saved before private discovery,
institutional review and Commons collection. A resumed pending batch skips
institutional review and Commons collection. Check their sections separately in the receipt. A completed directory
import does not guarantee that those sources refreshed.

### Source reviews

When wave checks are enabled, inspect `commons-waves/source-checks.json` for
deferred probes, HTTP failures and pending reviews. Repeated failures wait
1, 2, 4 and then at most 7 days, capped at the policy interval. The last good
baseline survives failure. An updated policy can run immediately. The 24-probe
budget still applies. Shared probes, including failures, run once per cycle. A blocked page
leaves its last good baseline intact while the other documents can flag changes.

A confirmed browser challenge is recorded separately from an ordinary 403.
Review sources blocked only by challenges wait seven days or their shorter
normal interval. The ledger lists the pages needing browser review, including
during backoff. For Penn, the reviewed report PDF remains independently
monitored while the annual reports page is blocked. For Kessler Marlton and
Select Specialty Willingboro, one small public archive metadata check per site
shares the existing probe budget. A changed capture timestamp on the exact
published CSV URL flags review. It supplies no current prices, grants no
publication rights and cannot advance the file review date. No archive
download runs in the nightly agent.

The job atomically replaces `STATE/source-ledger.json` (private, mode 0600).
It combines reviewed source schedules and failures with the current Commons
dataset receipt and the file calendar. Inspect `pending` and `due_files` first.
The scheduler reads `commons-waves-state.json` for retry and revision history.
No extra Worker, cron trigger, D1 table or R2 object is needed.

The file calendar covers one shared HRSA OPAIS export for registrations
and contract pharmacies across all three cohorts and each hospital
machine-readable file. The export comes due seven days after retrieval. Price
files come due 30 days after their recorded checks. Unchanged landing pages
cannot clear these reviews. Keep manual-only publishers off automated probes.
Follow the [340B procedure](../scripts/regional-data/waves/drug-pricing-340b/README.md)
and [price release procedure](../scripts/regional-data/hospital-full-prices/README.md)
to verify new evidence and advance the reviewed dates. The calendar neither
downloads restricted files nor approves releases.

### Verified input cleanup

Use `STATE/ingest` on the workspace volume for completed downloads and private
archives. Finish the reviewed build and hand off files outside the daily run
under `daily.lock`. Never put public packs, releases or other work there.
Only the pinned OPAIS ZIP and indexed MRFs qualify. The nightly job verifies
the three live OPAIS groups together and checks at most four hospital files
per night against the public reader. Empty intake makes no remote calls.
Mismatches leave the input held. Check `input_cleanup` in the run receipt.
Reacquire the original by hash if a future rebuild needs it.

Successful nightly loads retain digest receipts and remove their staging SQL
and candidate rows after database readback. Planned, failed and held batches
remain available for review. Keep release receipts and the active projections.
