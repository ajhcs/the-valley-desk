# AI-assistant access: operating notes

The Worker serves a read-only MCP server at `/mcp`, a setup page at `/discover/connect`, a server card at `/mcp/server-card` and WebMCP page tools through `public/webmcp.js`. Code is in `src/assistant/`. Tests are in `test/assistant-access.test.ts` (`npm run test:assistant`). `local-transcript.txt` is a local run against a loaded database.

## How it reads data

Record reads call `servePublicDirectory`, the handler behind `/api/directory/*`, with an internal request. Removals, the 503 fail-closed check, version filtering and the public field list are therefore the site's own. The two list tools call the exported `removalIds` and `institutionRefs` and run one new aggregate query over `research_facets` joined to `research_visible`.

The server adds no logging and no database writes.

## Limits

| Limit | Value | Where |
| --- | --- | --- |
| Directory search page size | 24 records, fixed by the directory API | `limits.pageSize` |
| Deepest page | 1,000 | `limits.maxPage` |
| Bounded tool results | 60,000 bytes of JSON. Follow `next_after`, `next_offset` or the supplied REST link for additional records. | `limits.resultBytes` |
| Request body | 16 kB, HTTP 413 beyond | `maxRequestBytes` |
| Search words, other text filters | 200 and 180 characters | `limits` |
| Byline in `fetch` | first 25 names, with `author_count` | `limits.bylineNames` |
| Institution and topic lists | 300 entries | `limits.listEntries` |
| Listing counts | memoized per isolate for 5 minutes | `limits.facetMemoMs` |

The byte limit applies to tools that use the bounded response helpers. Unified cards and program overviews can be larger. Each tool describes its own page size in `tools/list`. Read the returned cursor exactly as given and keep the same filters. For 340B event pages, a change of generation requires restarting on the first page. Read `scope`, `date_precision` and `date_basis` before comparing filings. A filing that covers several counties still reports one amount.

Responses are `Cache-Control: no-store`, like the pages, so a removal applies on the next call. The one exception is the listing counts in `list_institutions` and `list_topics_and_counties`, which can lag a removal by up to five minutes. They are numbers only. Each call still reads the removal table and the visibility view first, so unreadable removal state fails closed even on a memo hit.

The server card is `Cache-Control: public, max-age=3600`. On the 2026-07-28 path, `tools/list` and `server/discover` return `ttlMs: 0` so clients can see visibility changes.

### Follow the hospital price directory

Call `query_hospital_prices` with `{}` or filters such as `{"q":"CHOP","access":"indexed"}`. For the directory, follow `next_offset` until it is null. Set `offset` to that value and keep the filters and `directory_sha256` from the first page. On a change, discard the partial result and restart. Count distinct file IDs against `total`. The fingerprint covers the filtered listing. To open the same revision, supply `file` with its individual `sha256`. This digest differs from `directory_sha256`. A listing with a null file digest has no revision to pin.

The same name search in REST is [q=CHOP&include_linked=1](https://thevalleydesk.org/api/data/v1/hospital-prices?q=CHOP&include_linked=1). Omit `include_linked` for literal word matches alone. A verified match gives the reporting hospital's name. For `listed_location`, read the campus from `matched_hospital.location` and `county_fips`. A shared reporting number alone cannot place a charge at a specific campus. An empty result does not establish that the hospital has no disclosure.

Cite the publisher link when available (`full_price_lookup_url`, `mrf_url` or the listed site's `source_page`). To cite the Desk's indexed copy, resolve `links.page` against `https://thevalleydesk.org`. This pins indexed charges to a specific revision. Keep the units, service and plan with any quoted price.

## Protocol

- Revision 2026-07-28: no handshake or session. Each request carries its version in `_meta` and in the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers, which are checked against the body.
- Revisions 2025-11-25, 2025-06-18 and 2025-03-26: `initialize`, `notifications/initialized` and `ping` are answered without minting a session id. The published TypeScript SDKs (`@modelcontextprotocol/sdk` 1.32.2 and `@modelcontextprotocol/client` 2.4.0) and Inspector 2.16.0 still negotiate 2025-11-25, so this path is the one real clients use today.
- `GET` and `DELETE` return 405. A malformed `Origin` returns 403. Any well-formed web origin is accepted, because the server holds no cookies or credentials for a cross-site request to abuse.
- No authorization. The specification makes it optional, and there is nothing private to protect.

## Rate limiting

`tools/call` is limited to 60 calls a minute per caller IP address through the Workers Rate Limiting binding `MCP_RATE_LIMITER` in `wrangler.jsonc`. Beyond that the server returns HTTP 429. `tools/list` and `server/discover` are not counted. Without the binding the code skips the check.

- `period` must be 10 or 60 seconds. Counting is per Cloudflare location and approximate.
- `namespace_id` `"1001"` only has to be unique within the Cloudflare account. Change it if another Worker on the account already uses that number.
- Cloudflare advises against IP keys because many users can share one address. Requests from ChatGPT or Claude arrive from the provider's servers, so many people can share one counter. Raise `limit` if legitimate callers see 429.
- Cloudflare's Workers pricing page lists no charge for the binding. That it is free was not confirmed.
- The IP address is used as a counting key inside Cloudflare. The Worker does not log or store it.

A WAF rate limiting rule on `/mcp` is a second layer if needed. The Free plan allows one rule, counted by IP over 10 seconds.

Each tool call is one Worker request and about five to seven D1 queries. Workers Free allows 100,000 requests a day across the whole site. Workers Paid is $5 a month. An unfiltered search counts every visible listing, as the site's own browse page does, so D1 rows read grow with the directory.

## Open items

- Confirm what Workers Logs records per request and for how long, then correct the Privacy section of `/discover/connect` if needed (see `ops/chatgpt-app/privacy.md`).
- `/.well-known/ai-catalog.json`, the domain-level index that the server card proposal points to, is not served. Its entry format could not be confirmed from a primary source.
- The ChatGPT app is tools-only. A result component (MCP Apps `ui://` resource) is optional and was left out because it cannot be tested without a ChatGPT workspace.
