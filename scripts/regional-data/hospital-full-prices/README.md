# Complete hospital price files

The full-price reader covers every logical source record in each file cleared for publication. Source rows retain every reviewed price field, including accompanying payer, plan, method, algorithm, units, setting, modifiers and reported codes. CSV cells retain the publisher’s original spelling and decimal precision. JSON numbers in published price and qualifier fields are encoded as exact strings. The original file supplies descriptions, narrative notes, attester information and any other omitted text.

Three commands separate source proof, field selection and public release:

1. Run `archive.py PRIVATE --cache INPUT --manifest MANIFEST [--manifest ...]` to traverse pinned source files. The input cache uses the first 16 hexadecimal characters of SHA-256 of the exact MRF URL followed by `.raw`, or the full source SHA-256 followed by `.raw`. The source manifests are the hospital-prices wave’s `manifest.json`, `pa-additions.json` and `nj-additions.json`. PRIVATE contains complete original logical records. Keep it on the workspace evidence volume.
2. Run `public_archive.py PRIVATE CANDIDATES --manifest MANIFEST [--manifest ...] --available-only` to create private price-field candidates. Files are processed from verified native inputs. An unrecognized field stops that file for review.
3. Run `finalize.py PRIVATE CANDIDATES RELEASE --manifest MANIFEST [--manifest ...] --rights RIGHTS --status file-status.json` against a vacant release prefix. RIGHTS combines the checked publisher and file decisions in `pa-rights.json` and `nj-rights.json`. Every listing needs a decision. Exact MRF URL decisions supersede publisher decisions. Each indexed row is compared to its original logical source row, including every source code, every permitted price field and the original record number. The release copies only indexed files. Lookup-only entries carry the official evidence and reason. Pass RELEASE to `pack_release.py` for packaging.

The public catalog is `hospital-prices/v1/catalog.json`. An indexed file has a known source SHA-256, a separate digest of its public objects, source and public byte counts, row and code counts, filing metadata and a per-file rights decision. The file's record and billing-code lookup indexes live in `files/{source_sha256}/`.

- `meta.json.gz` carries the format, projected source column names or public JSON metadata, update information, counts and hashes.
- `rows/000000.json.gz` and its successors contain `{rows:[{n,c,v}]}`. The locator `n` is a logical CSV record number counting header rows or a zero-based JSON billing-item index. `c` contains every supplied code with its system where reported. A matching row is counted once per unique code. `v` contains the original textual values of approved CSV columns or the factual JSON item as text. Uncoded records participate in ordinary paging.
- `codes/ab.json.gz` maps exact case-sensitive code strings to row counts and inclusive source-shard ranges. `ab` is the first byte of SHA-256 of the trimmed UTF-8 code in lowercase hexadecimal. `uncoded.json.gz` provides the complementary uncoded lookup. `codes-page/000000.json.gz` and its successors enumerate the sorted distinct codes, 200 per page.
- A single source row can list several plans, rates or related locations. Row counts refer to logical source records. Amounts refer to the hospital’s billing terms and reporting date.

The standard-library regression suites run with `python3 -B -m unittest test_archive test_public_archive test_finalize` in this directory.

## Private R2 mirror and fallback

The Worker can use the same published packs on GitHub and in a private R2 Standard bucket. Both sources use the exact tag and 32 index digests from `price-release.json`. There is no R2 dependency until a release operator binds `VALLEY_PRICE_BUCKET`. Keep access through the Commons so that source withdrawals and requested file revisions are checked before serving any bytes.

### Release checks

1. Run `python3 -B scripts/regional-data/hospital-full-prices/verify_mirror.py PACKED > mirror.json` from the repository root against the published packed directory. Check the exit code. The verifier checks the tag, hashes every index, validates every range and its digest, rejects any unindexed pack bytes and confirms the coverage catalog hash. It emits an upload list without making network requests.
2. For an authorized storage release, use a private bucket with no public hostname or public development URL. Copy only the listed files, unchanged. Each source is `PACKED/<name>` and the destination is exactly the corresponding `key` from the list, including the tag prefix. Use a new prefix for every new release. Exclude native files, private analysis, candidates, receipts, and unlisted assets.
3. Before binding the Worker, read back every remote object and compare its byte count and SHA-256 with the list. In a preview, bind the bucket as `VALLEY_PRICE_BUCKET` under Wrangler's `r2_buckets` and exercise the existing API and HTML routes. Compare the full directory, records at both ends, code pages, uncoded records and pinned revisions with the same build without the binding. Use an isolated test source for withdrawal and restoration checks.
4. Confirm range reads in a cold location and edge hits on repeated reads. Requests for neighboring offsets in the same chunk should share the compressed object. Check response bodies, status codes and content headers. A changed file hash must still return 409 and an inactive source must never return its old data. Test unavailability of one mirror and both mirrors in local simulation only.
5. Compare equivalent UTC windows by location, route and mode before production promotion. Retain the GitHub release. Removing the binding reverts storage reads to GitHub. To revert the reader itself use the previous Worker build. For an immediate withdrawal use the existing source hold, even when storage is unavailable.

### Reading diagnostics

Each public Commons request can emit one structured `commons_response` log. All 5xx responses and recovered read failures are logged. Routine requests have a 1% sample probability. Use the actual request counts from HTTP analytics for failure rates. When estimating totals from these events, weight each by the inverse of its `sampleRate` and account separately for any platform sampling or dropped logs.

- `endpoint`, `mode`, `colo`, `status`, `elapsedMs` and `stage` separate discovery views and API operations. Stage is the last processing step reached. Elapsed time measures wall time. Consult Worker metrics for CPU.
- `dataQueries`, `dataFailures` and `dataRowsRead` cover instrumented Commons database statement executions and successful D1 read metadata. They exclude the separate directory database, navigation, and outer response version checks.
- `attempts` records verified object lookups, including the source, content digest prefix, kind, result, timing and available byte counts, offset and HTTP status. Use these to compare the same object across locations without logging query strings, client identities, signed URLs or raw errors.
- A release index can be reused in isolate memory. Verified compressed logical objects are cached for up to 24 hours under the tag and expected SHA-256. Each hit is checked again. No 206 responses, error pages or unverified bytes are stored. Cache absence or corruption falls through to origin reads.
- The optional R2 mirror is tried first on a cache miss. Missing or invalid R2 data falls back to the same GitHub release with the same verification. GitHub attempts have a six-second timeout. Across a pricing request there is a single retry budget, limited to transport errors, timeout, 408 and selected 5xx responses without Retry-After. A malformed range, failed hash or rate limit never triggers that retry.

Production uses the private Standard bucket `the-valley-desk-prices`. Keep its development URL and custom domains disabled. To verify a rollout, optionally supply `COMMONS_CHECK_SHA256` as the SHA-256 hex digest of a random 64-character lowercase hex string. Send that string in `X-TVD-Release-Check` on controlled requests. These checks log at sample rate 1 with `probe: true`. Exclude probes when assessing organic traffic. The header changes only sampling. Omit the variable on subsequent deployments to retire the probe.
