# Complete hospital price files

The full-price reader covers every logical source record in each file cleared for publication. Source rows retain every reviewed price field, including accompanying payer, plan, method, algorithm, units, setting, modifiers and reported codes. CSV cells retain the publisher’s original spelling and decimal precision. JSON numbers in published price and qualifier fields are encoded as exact strings. The original file supplies descriptions, narrative notes, attester information and any other omitted text.

For nightly cleanup, stage INPUT in `STATE/ingest/mrf` and PRIVATE in `STATE/ingest/private` under the [daily runner](../../../ops/daily-directory.md). Keep CANDIDATES, RELEASE and service assets separate. After the indexed release matches the live file ID, digest and row count and returns a row, the runner removes matching raw bytes and the named private archive shards. It retains the archive receipt and per-object hashes. Lookup-only files remain held. Rebuilding needs the matching publisher bytes.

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

Each public Commons request can emit one structured `commons_response` log. The handler always emits details for 410 and 5xx responses, filing coordinator failures and recovered import retries, recovered read failures, valid release checks and requests lasting at least five seconds. Routine requests have a 1% sample probability. Use the actual request counts from HTTP analytics for failure rates. When estimating totals from these events, weight each by the inverse of its `sampleRate` and account separately for any platform sampling or dropped logs.

- `endpoint`, `mode`, `colo`, `status`, `elapsedMs` and `stage` separate discovery views and API operations. Stage is the last processing step reached. Elapsed time measures wall time. Consult Worker metrics for CPU.
- `dataQueries`, `dataFailures` and `dataRowsRead` cover instrumented Commons database statement executions and successful D1 read metadata. They exclude the separate directory database, navigation, and outer response version checks.
- `attempts` records verified object lookups, including the source, content digest prefix, kind, result, timing and available byte counts, offset and HTTP status. Use these to compare the same object across locations without logging query strings, client identities, signed URLs or raw errors.
- A release index can be reused in isolate memory. Verified compressed logical objects are cached for up to 24 hours under the tag and expected SHA-256. Each hit is checked again. No 206 responses, error pages or unverified bytes are stored. Cache absence or corruption falls through to origin reads.
- The optional R2 mirror is tried first on a cache miss. Missing or invalid R2 data falls back to the same GitHub release with the same verification. GitHub attempts have a six-second timeout. Across a pricing request there is a single retry budget, limited to transport errors, timeout, 408 and selected 5xx responses without Retry-After. A malformed range, failed hash or rate limit never triggers that retry.

Production uses the private Standard bucket `the-valley-desk-prices`. Keep its development URL and custom domains disabled. To verify a rollout, optionally supply `COMMONS_CHECK_SHA256` as the SHA-256 hex digest of a random 64-character lowercase hex string. Send that string in `X-TVD-Release-Check` on controlled requests. These checks log at sample rate 1 with `probe: true`. Exclude probes when assessing organic traffic. The header changes only sampling. Omit the variable on subsequent deployments to retire the probe.

## Facts-only release

The additional facts index uses the same paginated reader and a separate digest-pinned manifest. The only public delivery path for these packs is the Commons. Keep the originals, working archive and generated assets out of Git and public releases. The two R2 manifests can coexist in the private bucket. Only the earlier full-field release has a GitHub fallback.

1. Pin the exact URL-derived ID, source digest, hospital-reported update date, format and counts in `facts-files.json`. Validate the raw files and private archive using the original archive workflow. The current facts inventory lists 40 filings: the 38 reviewed on December 15 and the Valley Forge and Shriners Philadelphia filings added on December 16. The pinned `facts-release.json` covers all 40. Valley Forge and Shriners records stay lookup-only in the production Commons until a Worker built with this `facts-files.json` is deployed. The full-field public catalog was not rebuilt for the December 16 lookup-only additions. The facts release does not expand permission to publish native files.
2. In this folder, run `python3 -B facts.py STAGE PRIVATE [PRIVATE2 ...]` with a new staging path. Then run `python3 -B verify_facts.py STAGE PRIVATE [PRIVATE2 ...]`. Verification replays each source row, checks fields, counts and code postings and creates the staging catalog.
3. Run `python3 -B pack_facts.py STAGE PACKS > mirror.json`. Transfer only listed assets to the private R2 prefix. Read them back and verify all byte counts and hashes. Pin the resulting `facts-release.json` in this folder. The Worker checks every range digest and fails closed on missing or corrupt facts.
4. Rebuild the reviewed prices wave and coverage using the base public catalog with the facts supplement. Confirm that all original file IDs, source hashes, selected record IDs and reporting scopes are retained. Deploy the compatible Worker before the guarded data change. Reverse the data change before rolling back the Worker.

In `hospital-price-facts-v1`, each item retains its original logical locator and code associations. CSV values follow the response's normalized columns. Wide payer labels preserve all internal separators. JSON values preserve charge variants and payer groups. Amounts stay decimal strings. A nonempty `formula_required` indicates that the source supplies a formula whose text is omitted. A percentage can accompany a dollar amount. Preserve the reported method, units and setting and avoid interpreting conditional rates as fixed prices. Generic notes, descriptions and signatures are omitted. Prose used as a local code receives a stable TVD-LOCAL identifier. The original label still works as an exact search. A record without a dollar amount remains accessible.

## Paging exact codes

A filtered page can span several source shards. Follow the returned `next` link until it is null, even after a short page. Request a detail with `file`, the returned `sha256`, `record=row.n` and `shard=row.shard ?? page.shard`. That is the row's only address. Requests that add a code, uncoded filter, county or list position answer 301 with it. A page-start shard also works, because the reader searches the later shards of the file. Unfiltered pages keep their original shard boundaries.

The primary reader visits up to 12 matching shards in source order. The optional private index groups sparse exact-code matches into blocks of at most 1,000,000 uncompressed bytes. It uses the same row numbers and continuation positions. Large groups, uncoded results and failed auxiliary reads use the primary reader. A failed primary read stops the request.

### Building and enabling the optional index

Run this offline from this directory with the reviewed projection roots, each containing `hospital-prices/v1/catalog.json`. Choose an unused output directory on the evidence volume. Review both release tags and both catalog digests in `group-inputs.json` against the verified projections. The hospital coverage report has a separate observation date and can refer to an older catalog.

```sh
python3 -B group_prices.py FIELDS FACTS OUTPUT --workers 2 > groups-receipt.json
cmp groups-release.json OUTPUT/groups-release.json
python3 -B -m unittest test_group_prices
```

The builder checks both source catalogs, file digests, posting counts and shard membership. It verifies all packed ranges and produces a receipt listing the assets. Keep the packs and receipt private. Of the generated files, only the small `groups-release.json` pin belongs in Git. Review a changed pin together with its two source releases.

Activation is a separate release step. After an authorized upload to the private `VALLEY_PRICE_BUCKET` under the receipt keys, read back the assets and verify their lengths and SHA-256 hashes against the receipt. Only then set `VALLEY_PRICE_GROUP_RELEASE` in `wrangler.jsonc` to the exact `tag` in `groups-release.json`. Run `python3 -B -m unittest test_group_prices` again to check the configured release. Leave this variable unset to skip auxiliary requests or to roll back. A different tag or a changed source release also disables this path. The index never grants access to a withdrawn file.

## Private column blocks

The column release is an optional encoding of existing reviewed price shards. It preserves the exact decoded JSON bytes and source shard ordinals. Its pin binds the exact full-field and facts release tags and the filing ID, projection, source SHA-256, counts, and per-file index SHA-256 for each included filing.

Build from the original local **packed** field and facts releases using Node 24 with the host's guarded launcher. Use a new private directory on the workspace volume. The verifier’s receipt belongs outside that directory.

```sh
NODE_GUARD=/home/builderbob/.local/bin/node-job
NODE_BINARY=/home/builderbob/.local/bin/node-24.22.0
SCRIPT=scripts/regional-data/hospital-full-prices
"$NODE_GUARD" -- "$NODE_BINARY" "$SCRIPT/pack_columns.mjs" build FIELDS_PACKS FACTS_PACKS COLUMNS
"$NODE_GUARD" -- "$NODE_BINARY" "$SCRIPT/pack_columns.mjs" verify FIELDS_PACKS FACTS_PACKS COLUMNS > columns-inventory.json
"$NODE_GUARD" -- "$NODE_BINARY" --test "$SCRIPT/test_columns.mjs"
```

The builder validates both source release indexes, approved catalog digests, the facts filing allowlist, every input range digest, and count and scope agreement. It compares every encoded block with the exact input bytes, then reads back the written frames and validates their hashes and complete coverage. The separate verifier compares each stored frame to the pinned source again. For an existing release, pass the trusted `columns-release.json` as the final verifier argument to require the same pin content as the deployed pin.

Each filing has two private objects. Transfer only the objects listed by the verifier in a separately authorized private storage release. Local paths are relative to `COLUMNS`. The receipt's destination keys prepend the immutable release tag.

- `files/<source-sha256>/index.json` holds a JSON array ordered by source shard ordinal. Each entry is `[offset, compressedLength, compressedSha256, inflatedColumnLength, rowCount]`. Ranges cover the pack contiguously in that order. The reader checks the complete index against the checked-in SHA-256 before using it.
- `files/<source-sha256>/rows.pack` holds independent Zstandard frames. A range's compressed SHA-256 is checked before decompression. Its payload is `[firstRow, rowGaps, variants, ranks, isCsv, columns, rowCount]`. Code arrays preserve order and exact spellings. CSV streams represent constants, sparse exceptions, dictionaries or original value arrays. Embedded JSON remains original text. The indexed length bounds decompression.

The release limits are 512 MiB per filing pack, 4 MiB per compressed frame, 8 MiB per inflated column block, and 1 MiB per index. Keep the generated packs and verification receipt private. Keep only the reviewed `columns-release.json` pin and derived `columns-ranges.json` lookup in Git. This encoding uses the same filing authorization, source status, row locators and pagination as the original price shards.

### Bundle the verified ranges

The Worker uses the private column format for filtered rows when the grouped lookup cannot answer. Ordinary browsing keeps the existing selective gzip scanner. Rebuild the small lookup after verifying a new release and updating its reviewed pin.

```sh
node "$SCRIPT/bundle_column_ranges.mjs" COLUMNS > COLUMNS/../new-ranges.json
cmp COLUMNS/../new-ranges.json "$SCRIPT/columns-ranges.json"
node --import tsx/esm "$SCRIPT/verify_column_reader.mjs" FIELDS_PACKS FACTS_PACKS COLUMNS
```

The generated JSON maps each pinned index digest to a compact table. Each entry uses 40 bytes for two three-byte lengths, a two-byte row count and the 32-byte frame digest. The Worker derives consecutive offsets and checks the reconstructed JSON digest before using the table. A different entry falls back to the original gzip path. When a filing has no bundled entry, the verified private index is used. A runtime without Zstandard never reads the column objects.

After a separately authorized private upload and full readback, enable `VALLEY_PRICE_COLUMN_RELEASE` with the exact `tag` from `columns-release.json`. Keep the two source releases and the grouped reader available. Unsetting the variable disables column reads, including during an existing paginated search. See the [filing comparison](../../filing-index/README.md) for the separate public code lookup and Commons migration.
