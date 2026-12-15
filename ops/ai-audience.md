# Measuring AI referrals and citations

Keep four measurements separate. A crawler retrieving a file, an assistant fetching a URL, a reader opening a link and an answer citing a page are different events. A reader can open a forwarded link. An answer can cite a page without sending traffic.

## Browser referrals available now

Run from the repository root with Python 3.11 or later. Dates cover complete UTC days, including the first and excluding the last. The command reads the configured Cloudflare account and existing Wrangler session. Omitting `--wrangler` uses `CLOUDFLARE_API_TOKEN`.

```sh
python3 -B ops/ai_referrals.py 2026-11-17 2026-12-15 --wrangler
```

The report counts [Cloudflare browser page loads](https://developers.cloudflare.com/web-analytics/faq/) on the apex and www hosts by day and exact [referring hostname](../src/lib/ai-sources.json). It requests aggregate counts only. `external` excludes an empty referrer and the two site hosts. `matched` is the union of the tracked providers. It must reconcile with the separate provider filters. `identified` must equal external plus internal. A missing alias, inconsistent totals or a failed request stops the report. No page loads means unavailable referral counts for that day.

These counts depend on the browser beacon, referrer policy and [adaptive sampling](https://developers.cloudflare.com/analytics/graphql-api/sampling/). Report days with data, observed loads and external referrers alongside AI matches. The mean sample interval describes the load series. Values above one indicate sampling. Zero matches can reflect limited coverage. For comparisons, rerun the same complete periods with the same provider list and retain each dated JSON output. Larger windows can select a different sample. Do not add overlapping windows.

## First-party landing counter

The first live activation was **2026-12-15 22:42:44 UTC** on Worker `e04eac93-30ba-47e8-bee2-78ad6446e74f`, build `013cdf4`. The launch used an explicit variable override. The deployment configuration now carries the same value, `AI_LANDINGS_ENABLED=true`. The code skips collection if the variable is absent or has any other value. December 15 was partial. Use December 16 as the first possible complete UTC day, subject to continuity checks.

For future releases, preserve live variables and bindings (including the pricing release settings) and check the **active version** after rollout. An uploaded version may appear in general settings before it receives traffic. Confirm the active Worker has the flag, the main `the-valley-desk` D1 ledger contains [0060](../migrations/0060_ai_landings.sql) and the public health path shows the intended build. Record interruptions. Disable the flag to stop counting. Leave existing totals intact. A rollback to a Worker without the counter stops collection. The Commons database is separate.

For an isolated installation, test the Worker on a preview database first. Verify its binding, migration list and recovery bookmark before applying just 0060. Unrelated pending migrations are outside this change.

```sh
browser-env python3 -B ops/ai_referrals.py 2026-12-16 2026-12-17 --landings
```

Replace the dates with a completed period after activation. This read-only command checks the main database binding and displays the day, provider, section, signal, activation evidence and aggregate count. Empty days have null totals. Verify that the flag was active and check for `ai_landing_counter_failed` in Worker logs before interpreting a quiet period. A failed write leaves the reader's response intact and can undercount. No counter write is retried by the application.

- The counter considers successful HTML GET document navigations to the home page and Discover pages on the public hosts. It excludes internal navigation, API calls, assets, fragments, prefetches, known crawler labels and available verified-bot flags. Browsers without Fetch Metadata may be missed. Headers can be forged.
- Use `reported.ai_referrer` for the narrower signal. These requests name an allowlisted referrer and carry [Sec-Fetch-User](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Sec-Fetch-User). `unknown.ai_referrer` is a separate series for navigations without this header. Neither counts distinct people.
- A matching referrer and campaign tag count once. An allowlisted `utm_source` alone goes in `tag_only`. Different sources, unrecognized tags on a referred visit and duplicate tags go in `conflict` when a referrer is present. Other HTTPS referrers are counted under `other` as a coverage check. No source is inferred from the browser's user agent.
- The counter performs one background upsert for each qualifying arrival, including external comparison traffic. Its table stores no IPs, cookies, queries, link targets or user agents. There is no new public tracking endpoint. Check write volume and failures after activation. The Worker and browser series can cover the same navigation. Never sum them.

## Citation evidence

Use private input and output files outside Git. Keep the original artifact, acquisition date and export settings with the result. Hashes identify the input that was counted. They cannot authenticate the provider. No command sends prompts, makes paid model calls or fetches a cited URL.

```sh
python3 -B ops/ai_citations.py responses answers.jsonl --sample observed
python3 -B ops/ai_citations.py reviewed captures.jsonl --sample controlled
python3 -B ops/ai_citations.py bing pages.csv 2026-11-17 2026-12-15
```

**API answers.** Supply one complete [OpenAI Responses API](https://developers.openai.com/api/docs/guides/tools-web-search) object per JSONL line. The reader checks completed assistant text with URL citation annotations and valid spans. It ignores retrieval candidates, prose mentions and uncited links. Incomplete or conflicting records fail validation. Use a sample that also includes answers without site citations.

**Reviewed answers.** Use one provider per file. Retain a private Markdown capture of the rendered answer and inspect its source links. Each JSONL line needs these fields.

| Field | Meaning |
|---|---|
| provider | One key from the provider list, for example `chatgpt` |
| answer_id | Stable ID of that answer across repeated captures |
| observed_utc_day | Calendar date of observation in YYYY-MM-DD format |
| answer_markdown | Exact answer text with its links preserved, excluding prompt and tool logs |
| markdown_sha256 | Lowercase SHA-256 of the UTF-8 answer_markdown bytes |
| cited_links | Reviewed site citation targets in the answer, or an empty array |
| reviewed | Boolean true after checking the answer itself |

The importer checks the hash and looks for each target in Markdown link form. The reviewer determines whether a link is a source citation. The report labels these records as human-reviewed. It does not infer citations from a general URL search. Keep reviewed captures and API records of the same answer separate.

**Counting.** `observed` describes captured answers from real use. `controlled` describes deliberate test prompts. Keep them in separate files and reports. For controlled comparisons freeze the prompt list, search settings, provider, model, locale and run date. Preserve unsuccessful attempts separately. Report answers checked and answers with at least one citation. Repeated identical records count once within the given file. Rebuild from the union of records for the period instead of summing exports. Page counts collapse www, query, fragment and trailing slash differences. Distinct filtered Discover views therefore share a path. The report retains page paths, hashes and counts without copying answer text or raw query strings. It counts citations to other site routes under a hash of the path. A citation can point to an obsolete URL. Check the target separately when assessing whether the link works.

**Bing.** Normalize one [Bing Webmaster Tools AI Performance](https://blogs.bing.com/webmaster/2026/2/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview/) cited-pages export to UTF-8 CSV with headers `URL,Citations` and one integer count per unique absolute source URL. Keep the native export alongside this input and verify the reporting dates. Duplicate URLs fail. Different URLs sharing a path are grouped. The output is reported citations by page. It supplies no unique-answer denominator. Do not combine it with the answer samples.

When evidence files are absent, citation coverage is unknown. A measured zero requires a defined sample with the eligible answers present.

## Checks

```sh
browser-env node --import tsx/esm --test --test-isolation=none test/ai-landings.test.ts
python3 -B -m unittest discover -s ops -p 'test_regional_ai_audience.py'
```
