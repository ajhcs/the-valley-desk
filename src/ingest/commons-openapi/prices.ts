import { array, failure, integer, json, nullable, number, query, rateLimit, record, ref, success, text, unavailable } from "./shared";

const choices = (...values: string[]) => ({ ...text, enum: values });
const fileId = { ...text, pattern: "^[a-f0-9]{16}$" };
const digest = { ...text, pattern: "^[a-f0-9]{64}$" };
const position = { ...integer, minimum: 0, maximum: 1_000_000_000 };
const pair = (second: object) => ({ type: "array", prefixItems: [text, second], minItems: 2, maxItems: 2 });
const end = { type: "null" };
const file = ref("PriceFile");
const summary = ref("PriceSummary");
const rows = { file, summary, matches: integer, columns: nullable(array(text)) };
const reasons = ["different_payment_units", "multiple_posted_amounts", "other_difference"];
const source = { date: { ...text, format: "date" }, sha256: digest };

export const schemas = {
  PriceFile: record({
    id: fileId, prior_file_id: fileId, publisher: text, name: text,
    locations: array(record({ location: text, county_fips: text, source_page: text }, ["location", "county_fips"])),
    counties: { ...array(text), description: "File counties when supplied, otherwise the counties of listed locations." },
    location_counties: array(text), file_county_fips: array(text),
    mrf_url: nullable(text), index_url: nullable(text), sha256: nullable(digest), updated: nullable(text),
    matched_hospital: record({
      id: text, name: { ...text, description: "Name on the reporting hospital profile. A campus name can differ." },
      basis: { ...choices("listed_location", "reporting_number"), description: "Only listed_location confirms the named site. A reporting number can cover several sites." },
      location: nullable(text), county_fips: nullable(text),
    }),
    source_id: text, record_id: text, original_status: text, unavailable_reason: nullable(text),
    price_projection: choices("hospital-price-facts-v1"),
    full_price_status: text, full_price_reason: nullable(text), full_price_evidence_url: nullable(text),
    full_price_lookup_url: { ...nullable(text), description: "Publisher entry point. This can be a hospital homepage instead of a direct lookup." }, links: record({
      page: { ...text, pattern: "^/discover/data[?]view=prices&file=[a-f0-9]{16}(&sha256=[a-f0-9]{64})?$",
        description: "Relative reader page pinned to the file digest for indexed charges. If the file changes, look up the current version." },
      hospital: text, drug_prices: text,
    }),
  }, ["id", "publisher", "name", "locations", "counties", "location_counties", "file_county_fips",
    "mrf_url", "index_url", "sha256", "updated", "source_id", "record_id", "original_status",
    "unavailable_reason", "full_price_status", "full_price_reason", "full_price_evidence_url", "full_price_lookup_url", "links"]),
  PriceSummary: record({
    projection: choices("hospital-price-fields-v1", "hospital-price-facts-v1"), sha256: digest,
    format: choices("csv", "json"), row_count: integer, shard_count: integer, code_count: integer,
    code_page_count: integer, uncoded_count: integer, layout: text, rate_guidance: text,
  }, ["projection", "sha256", "format", "row_count", "shard_count", "code_count", "code_page_count", "uncoded_count"]),
  PriceRow: record({
    n: { ...integer, description: "Source record number to use for record." },
    c: { ...array(pair(nullable(text))), description: "Pairs of code and code system. The system can be null." },
    v: { anyOf: [array(nullable(text)), text], description: "Positional CSV values or a JSON item serialized as a string." },
    shard: { ...integer, description: "Use this value when present, otherwise use the page shard." },
  }, ["n", "c", "v"]),
  PricePage: {
    oneOf: [
      record({ mode: choices("files"), files: array(file), next: end }),
      record({ mode: choices("file"), file, message: text, next: end }),
      record({ mode: choices("file"), file, summary, metadata: { anyOf: [
        text, record({ columns: array(text), values: array(text) }),
        record({ last_updated_on: nullable(text), formula_required: text }),
      ] }, next: end }),
      record({ mode: choices("codes"), file, summary, codes: {
        ...array(pair(integer)), description: "Pairs of code and matching row count.",
      }, next: nullable(text) }),
      record({ mode: choices("rows"), ...rows, rows: array(ref("PriceRow")), shard: integer, next: nullable(text) },
        ["mode", ...Object.keys(rows), "rows", "next"]),
      record({ mode: choices("record"), ...rows, rows: { ...array(ref("PriceRow")), minItems: 1, maxItems: 1 }, shard: integer, next: end }),
    ],
  },
  PriceSchedule: record({
    id: text, site_id: text, hospital: text, payer: text, hospital_plan: text,
    hospital_source: record({ ...source, source_id: text, record_id: text, url: text, publisher_page: text }),
    payer_source: record({
      ...source, index_url: text, file: text, group_id: { anyOf: [integer, { ...text, pattern: "^(0|[1-9][0-9]*)$" }] },
      provider_pointer: text, network_label: text, publication_scope: text,
    }),
    hospital_codes: integer, payer_codes: integer, shared_codes: integer, hospital_only_codes: integer, payer_only_codes: integer,
    relationships: array(record({
      kind: choices("exact", "fixed_offset", "fixed_ratio", "flat_rate", "unexplained"), count: integer,
      codes: array(record({ code: text, reason: choices(...reasons) }, ["code"])),
      ratio_basis: choices("exact_source_precision", "posted_case_three_decimals"),
    }, ["kind", "count", "codes"])),
    exceptions: record(Object.fromEntries(reasons.map(reason => [reason, integer])), []),
    offset_dollars: number, offset_within_ten_cents: integer,
  }, ["id", "site_id", "hospital", "payer", "hospital_plan", "hospital_source", "payer_source", "hospital_codes",
    "payer_codes", "shared_codes", "hospital_only_codes", "payer_only_codes", "relationships", "exceptions"]),
  PriceIndexVersion: record({
    generation: integer, revision: text, sha256: digest, files: integer, codes: integer, links: integer, bytes: integer,
  }),
};

const indexError = (error: string) => record({ error: choices(error) });
const method = failure("Use GET or HEAD.");

export const paths = {
  "/api/data/v1/hospital-prices": {
    get: {
      operationId: "getHospitalPrices",
      summary: "Find hospital price files and browse published codes or source rows",
      description: "Start without file for the directory. Select a file to see its revision and coverage or an availability message. Follow next as a relative URL until null. Check units and rate guidance before comparing amounts.",
      parameters: [
        query("county", "Filter by listed location in one regional county, by name (optional County suffix) or five-digit FIPS. A shared file can cover other counties."),
        query("q", "Directory only. All words must match the file ID, hospital, publisher or locations, ignoring case.", { ...text, maxLength: 160 }),
        query("include_linked", "With one q, add indexed files linked to an exact hospital name or listed campus. Check matched_hospital and locations before comparing sites. Publisher listings use literal search.", choices("1")),
        query("access", "Directory only. Choose indexed files, non-indexed files (publisher), or files with drug prices.", choices("indexed", "publisher", "drugs")),
        query("file", "Current or prior file ID from the directory.", fileId),
        query("sha256", "Pin the selected file to its source digest.", digest),
        query("browse", "Requires file. Defaults to file, or rows when code, uncoded or record is supplied.", choices("file", "codes", "rows")),
        query("page", "Zero-based code page for browse=codes.", { ...position, default: 0 }),
        query("code", "Exact code in this file. Preserve leading zeros. Omit uncoded.", { ...text, minLength: 1, maxLength: 500 }),
        query("uncoded", "Select rows without codes. Omit code.", choices("1")),
        query("size", "Maximum rows per page. A shorter page may still have a next link.", { ...integer, minimum: 1, maximum: 50, default: 12 }),
        query("shard", "Starting shard for row browsing or record lookup.", { ...position, default: 0 }),
        query("offset", "Matching rows to skip in the first matching shard.", { ...position, default: 0 }),
        query("record", "Select a single source record by its n value. Pair with file, sha256 and shard.", position),
      ],
      responses: {
        200: success("Directory, file, code page, row page or individual record.", ref("PricePage")),
        301: { description: "A pinned record with extra browsing filters redirects to its file, sha256, record and shard URL.",
          headers: { Location: { schema: text, required: true } } },
        400: failure("Invalid filters, selection or pagination."), 404: failure("File, page or row unavailable for this selection."),
        405: method, 409: failure("The source revision changed. Reopen the file for its current digest."),
        429: rateLimit, 503: unavailable,
      },
    },
  },
  "/api/data/v1/hospital-rate-schedules": {
    get: {
      operationId: "listHospitalRateSchedules",
      summary: "Compare hospital and payer schedules by shared billing code",
      description: "Each comparison identifies both dated source files, their digests and the payer provider group. Only comparisons with a current indexed hospital source appear. The list can be empty.",
      responses: {
        200: success("Published comparisons and counts by relationship.", record({ version: integer, schedules: array(ref("PriceSchedule")) })),
        405: method, 429: rateLimit, 503: unavailable,
      },
    },
  },
  "/api/data/v1/filing-index": {
    get: {
      operationId: "getFilingIndex",
      summary: "Download the optional filing index or check its approved revision",
      description: "Available when the public directory and reviewed index release are enabled. Same-origin browser access only. GET only, including for checks. With no parameters the response contains gzip bytes. Compare the compressed bytes against the SHA-256 digest.",
      parameters: [query("check", "Use check=1 alone to verify the revision of a saved copy without downloading the index.", choices("1"))],
      responses: {
        200: {
          description: "Binary download by default. Only check=1 returns JSON.",
          headers: {
            "X-Index-Authority": { schema: choices("full", "stamp"), required: true },
            "X-Index-Sha256": { description: "Download only.", schema: digest },
            "X-Index-Revision": { description: "Download only.", schema: text },
          },
          content: { "application/octet-stream": { schema: { ...text, format: "binary" } }, ...json(ref("PriceIndexVersion")) },
        },
        400: success("Unexpected, repeated or invalid query parameter.", indexError("invalid_query")),
        404: success("Index disabled or request origin disallowed.", indexError("not_found")),
        405: { ...success("Only GET is supported, including for same-origin requests.", indexError("method_not_allowed")),
          headers: { Allow: { schema: choices("GET") } } },
        429: { description: "Too many requests. Empty response.", headers: { "Retry-After": { schema: integer } } },
        503: success("The index could not be verified or the Data Commons is unavailable.",
          { anyOf: [indexError("filing_index_unavailable"), ref("Error")] }),
      },
    },
  },
};
