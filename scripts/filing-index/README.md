# Compare hospital price filings

On the Codes landing page, a reader can search for up to twelve system-qualified codes and choose all or any. Each result represents one published filing. A filing can cover multiple campuses. Codes appearing in the same file do not establish a common visit, a bundled service or an applicable price. The price page searches the exact reported spelling across systems. Its rows include the information needed to check the billing system and location.

The standard single-code lookup is always available. Only an explicit comparison downloads the filing index and the optional descriptions from the site's reviewed examples and drug labels. The comparison sends no search terms to the server. Following a link opens the usual code panel or price search.

## Browser and API

The enabled Worker advertises `filing_index` at `/api/data/v1`. `GET /api/data/v1/filing-index` returns the verified gzip bytes as a binary object with `X-Index-SHA256` and `X-Index-Revision`. Browser access is same-origin. A program can use the same reader with an absolute-URL fetch adapter. No credentials or cookies are required.

```js
import { filingReader } from './public/filing-index.js'
const compare = filingReader((path, init) =>
  fetch(new URL(path, 'https://thevalleydesk.org'), init))
const questions = [
  ['HCPCS:J9271', 'CPT:96413'],
  ['HCPCS:J9271', 'CPT:45385']
]
const results = await compare(index => questions.map(codes => ({
  codes,
  both: index.count(codes),
  either: index.count(codes, 'any'),
  filings: index.filings(codes)
})))
```

A call can process a full batch locally. Unknown codes raise a RangeError. Each subsequent call first checks `GET /api/data/v1/filing-index?check=1` against the in-memory object. A failed check discards the copy. A 404 indicates an unavailable route or disallowed origin. A 429 asks clients to slow down. A 503 means the current release cannot be verified. Discard any earlier results if a check fails.

The browser clears results on edits, on leaving the page, or after five minutes without another comparison. Returning to a hidden page triggers a new check. Each expansion checks again. The server cannot recall downloaded data. Only reviewed public mappings may be included. There are no prices or source download URLs in this index.

## Build and verify from a private snapshot

Use Node 24 and the installed project dependencies. The snapshot must include the currently approved code-price and glossary generations, file records and source authorities. Set `LAB_SOURCE` to that private SQLite copy, `LAB_BLOB` to a new file outside the checkout and `LAB_REPORT` to a new output path outside the checkout. Export all three variables.

```sh
python3 -B scripts/filing-index/compile.py "$LAB_SOURCE" "$LAB_BLOB" > "$LAB_BLOB.manifest"
cmp "$LAB_BLOB.manifest" scripts/filing-index/release.json
node scripts/filing-index/verify.mjs
npm run test:price-readers
node scripts/filing-index/run.mjs
```

The last command prints a temporary loopback URL for the Codes landing page. The Worker uses disposable D1 and R2 bindings and blocks external requests. The fixture copies the authority, file metadata and real posting and glossary keys. It leaves the large posting and glossary bodies in the private snapshot. The verifier compares every decoded filing ID and reported spelling with those postings. Stop the preview with Ctrl+C.

The TVD1 encoding stores a prefix-compressed sorted key list, 16-bit references to shared patterns and bitmaps with one bit per filing. Each bitmap starts at ten bytes and expands by one byte per additional eight filings. A filing can have multiple spellings for the same key. Each spelling stores literal characters or positions from the standardized key. The compiler rejects unexpected spellings, unknown glossary keys, missing files and count mismatches. The pin includes the compressed digest, ordered metadata digest and both release identities. Python and zlib versions may affect gzip bytes.

## Release and rollback

1. Review the compiled manifest against the current sealed release and glossary. For a new publication review changes to both the source and generated pins, then rerun the exhaustive comparison. Never promote a mismatched object.
2. Apply the Commons schema through `migrations-data/0017_filing_index.sql`. Use the normal D1 primary path. The triggers invalidate approval on changes to price files, sources, the active glossary or either release. A separate price directory revision also changes on record and source edits. The first approval checks every file. Later checks can reuse it only when the database nonce, manifest and Worker build still match. A missing nonce requires full verification. If a reviewed source is restored with unchanged data, the final upsert described in the migration can provision a fresh nonce after validation.
3. In an authorized release, store the verified gzip privately at `filing-index/v1/<version.sha256>.bin.gz` in `VALLEY_PRICE_BUCKET`. Read the bytes back and compare the entire digest and length. The Worker checks both again. Keep the underlying bucket private.
4. Enable `VALLEY_FILING_INDEX_RELEASE` with the exact `version.revision` from `release.json` alongside the existing directory flag. Check both browser widths, the API and the current report before increasing traffic. To roll back, unset this variable or revert the Worker. Existing single-code and [price row readers](../regional-data/hospital-full-prices/README.md) remain independent.
