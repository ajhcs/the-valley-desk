import { array, csv, failure, flag, integer, json, nullable, number, query, rateLimit, record, ref, success, text, unavailable } from "./shared";

const options = (...values: string[]) => ({ ...text, enum: values });
const optionalText = nullable(text);
const choice = record({ id: text, label: text });
const group = record({ county: text, total: integer, found: integer });
const unit = options("hospital", "other", "county", "municipality", "tract", "institution", "organization", "service");
const page = { ...integer, minimum: 1, maximum: 100000 };
const format = query("format", "Defaults to JSON.", options("json", "csv"));
const invalid = failure("Invalid filter or unsupported combination.");
const errors = { 400: invalid, 429: rateLimit, 503: unavailable };
const download = (description: string, name: string, headers: Record<string, object> = {}) => ({
  description, content: { ...json(ref(name)), ...csv },
  headers: { "Content-Disposition": { description: "Attachment filename for CSV only.", schema: text }, ...headers },
});

const statuses = ["matched", "lookup_only", "no_match", "not_applicable", "held"];
const prices = ["full_indexed", "standardized_extract", "selected_codes_only", ...statuses.slice(1)];
const counts = (keys: string[]) => Object.fromEntries(keys.map(key => [key, integer]));
const match = {
  source_id: optionalText, subject_id: optionalText, scope: options("site", "provider", "organization", "reporting_unit", "bond_issue", "property", "establishment"), evidence_url: text,
  availability: options("values", "document", "lookup", "unavailable", "not_applicable"),
  evidence_locator: text, record_url: text, record_locator: text, display_name: optionalText,
  coverage_basis: text, visibility_source_ids: array(text),
};
const matchKeys = ["source_id", "subject_id", "scope", "evidence_url"];

const objectId = { ...text, pattern: "^[0-9]{18}$" };
const returnId = { ...text, pattern: "^([0-9]{18}|pdf-[0-9]{16})$" };
const date = { ...text, format: "date" };
const county = record({ fips: text, name: text });
const filing = {
  return_id: returnId, ein: text, name: text, mailing_city: text, mailing_state: text, mailing_zip: text,
  county_fips: optionalText, regional_evidence: text, period_start: date, period_end: date,
  schedule_h_present: flag, replaced_by: optionalText, facilities: array(ref("CoverageFacility")),
  archive: text, sha256: text, index_batch: optionalText, index_sources: array(text),
};
const lineLists = { not_reported_lines: array(text), nothing_reported_lines: array(text) };
const metric = options("net-patient-revenue", "cost-of-charity-care", "cost-of-uncompensated-care",
  "net-income-from-service-to-patients", "less-total-operating-expense", "total-assets");
const cohort = options("all", "reported", "complete");

export const schemas = {
  CoverageEvidence: record({
    label: text, result: text, reason: text, href: text, scope: text, period: text, source: text,
    value: number, low: nullable(number), high: nullable(number), unit: text, interval: text,
  }, ["label", "result"]),
  CoverageRow: record({
    id: text, name: text, county: text, context: text, found: flag, result: text, missing: array(text),
    next: text, evidence: array(ref("CoverageEvidence")), href: text,
  }, ["id", "name", "county", "context", "found", "result", "missing", "next", "evidence"]),
  CoverageHistory: record({
    id: text, subject: text, scope: text, title: text, publisher: text, loaded: text, revision: text,
    first: optionalText, last: optionalText, periods: integer, reported: integer, suppressed: integer,
    total: integer, source_url: text, notice: optionalText, track: optionalText, href: text,
  }),
  CoverageSource: record({
    id: text, title: text, publisher: text, source_url: text, license: optionalText, citation: text,
    notice: text, kind: options("observations", "places"), loaded: text, source_updated: optionalText,
    row_count: integer, revision: text,
  }),
  CoverageResults: record({
    filters: record({ unit, county: text, question: text, period: text, q: text, show: options("", "found", "gaps", "one"),
      page, id: text, find: text, list: text }),
    questions: array(choice), question: choice, description: text, limitation: text, summary: group,
    counties: array(group), priorities: array(record({ need: text, gaps: integer, sole_gap: integer })),
    total: integer, page_size: integer, rows: array(ref("CoverageRow")),
    outside: text, referenceOnly: flag, history: array(ref("CoverageHistory")), sources: array(ref("CoverageSource")),
    periods: array(text), lists: array(choice), suggestions: array(choice), domains: array(choice),
    listCounts: array(record({ id: text, total: integer, found: integer })),
  }, ["filters", "questions", "question", "description", "limitation", "summary", "counties", "priorities", "total", "page_size", "rows"]),

  CoverageMatch: record(match, ["source_id", "scope"]),
  CoverageUnmatched: record({ ...match, source_id: text, domain: text, county_fips: optionalText, note: text },
    [...matchKeys, "domain", "county_fips", "note"]),
  CoverageCell: record({
    status: options(...statuses), matches: array(ref("CoverageMatch")), note: text,
  }, ["status", "matches"]),
  CoverageSite: record({
    id: text, name: text, state: text, county_fips: text, address: optionalText, city: optionalText,
    zip: optionalText, facility_type: optionalText, roster_url: text, roster_locator: text, site_kind: text,
    status: text, in_hospital_denominator: flag, domains: { type: "object", additionalProperties: ref("CoverageCell") },
    price_coverage: nullable(options(...prices)),
  }),
  CoverageMatrix: record({
    filters: record({ county: text, site: text, domain: text }),
    regional_sites: integer, regional_hospitals: integer, selected_sites: integer, selected_hospitals: integer,
    counties: array(record({ county_fips: text, name: text, sites: integer, hospitals: integer })),
    domains: array(record({ id: text, label: text, ...counts(statuses), eligible_sites: integer,
      hospital_counts: record(counts(statuses)), eligible_hospitals: integer })),
    inpatient_price_coverage: nullable(record(counts(prices))),
    sites: array(ref("CoverageSite")), unmatched: array(ref("CoverageUnmatched")),
    sources: array(record({ id: text, title: text, url: text, track: optionalText, source_records: nullable(integer),
      linked_sites: integer, matched_sites: integer, matched_hospitals: integer, unmatched_subjects: integer })),
  }),

  CoverageFacility: record({
    name: text, filed_name: text, address: text, city: text, state: text, zip: text, county_fips: text,
    section: text, reported_type: optionalText, state_license: optionalText, regional_evidence: text,
  }),
  CoverageFiling: {
    oneOf: [
      record({ ...filing, source_format: options("xml"), object_id: objectId, member: text, xml_version: text,
        amended_return_marked: flag, ...lineLists },
      [...Object.keys(filing), "source_format", "object_id", "member", "xml_version", "amended_return_marked"]),
      record({ ...filing, source_format: options("pdf"), object_id: { type: "null" }, member: { type: "null" },
        xml_version: { type: "null" }, amended_return_marked: { type: "null" }, ...lineLists,
        verified_lines: { type: "object", additionalProperties: record({ line: text, page: integer }) } },
      [...Object.keys(filing), "source_format", "object_id", "member", "xml_version", "amended_return_marked", "verified_lines"]),
    ],
  },
  CoverageFilings: record({ filings: array(ref("CoverageFiling")), reviewed_facility_counties: array(county) }),
  CoverageFinanceRow: record({
    file_year: text, dataset_id: text, measure_id: text, ccn: text, facility: text, report_record: text,
    period_start: optionalText, period_end: optionalText, value: nullable(number),
    value_status: options("suppressed", "not_reported", "reported"), county_fips: text, county: text,
    county_status: options("resolved", "unresolved", "not_loaded"), county_flag: options("", "UNRESOLVED"),
    county_method: optionalText, county_evidence_url: optionalText, filed_county: optionalText,
    provider_file_county: optionalText, provider_file_decision: optionalText, linked_site_counties: optionalText,
    county_note: optionalText, cohort, period_days: nullable(integer), change_2022_2024: nullable(number),
    change_unavailable_reason: optionalText, review_note: optionalText,
  }),
  CoverageFinances: record({
    measure: metric, label: text, facility_county: optionalText, identity_loaded: flag, cohort,
    candidate_providers: integer, facilities: integer, providers_with_value: integer, reports: integer,
    unresolved_reports: integer, sources: array(record({ dataset_id: text, measure_id: text, source_url: text,
      citation: text, notice: text })), rows: array(ref("CoverageFinanceRow")),
  }),
};

export const paths = {
  "/api/data/v1/coverage": {
    get: {
      operationId: "getResearchCoverage",
      summary: "Check which records meet a research question",
      description: "Summary counts use the full selected county or collection. Search, ID and gap filters narrow total and rows. Organizations count once per subject and reported county, institutions once per county with a documented site. History follows the reporting subject. Read limitation before comparing results.",
      parameters: [
        query("unit", "Defaults to inpatient hospitals. Other covers the remaining roster sites. Service includes all place records unless narrowed by list.", unit),
        query("county", "County name or FIPS. Organizations also allow out-of-region filing counties and unassigned."),
        query("question", "Use an ID from questions, measure:<id> for geography, or domains:<comma-separated IDs> for sites. Omit to use the unit default.", { ...text, maxLength: 300 }),
        query("apply", "domains uses require instead of question. question ignores require.", options("domains", "question")),
        { ...query("require", "Repeat for up to 12 distinct hospital or other site domains. Omit question or set it to custom.",
          array({ ...text, pattern: "^[a-z_-]{1,30}$" })), style: "form", explode: true },
        query("period", "Period from periods for a geographic measure. Presets ignore this field.", { ...text, maxLength: 200 }),
        query("find", "Find geographic measures using one to ten search terms. Returns up to 20 suggestions.", { ...text, maxLength: 100 }),
        query("list", "For service only. Use service-sites or a place dataset ID from lists.", { ...text, maxLength: 200 }),
        query("id", "Exact row ID.", { ...text, maxLength: 600 }),
        query("q", "Search within the unit.", { ...text, maxLength: 120 }),
        query("show", "Evidence found, gaps, or exactly one missing input.", options("found", "gaps", "one")),
        query("page", "One-based page of 12 rows. Defaults to 1.", page), format,
        query("scope", "Defaults to page. All matching rows require CSV, a unit other than service and at most 5,000 matches.", options("page", "all")),
      ],
      responses: { 200: download("Coverage counts and a page of results, or a CSV of matching rows.", "CoverageResults"), ...errors },
    },
  },
  "/api/data/v1/hospital-coverage": {
    get: {
      operationId: "getHospitalCoverage",
      summary: "Check roster sites against hospital reporting domains",
      description: "Regional and county counts cover the full roster. Domain counts separate selected sites from inpatient hospitals and exclude not_applicable from eligibility. A linked record can cover a provider or organization spanning several sites. Unmatched subjects have no verified site link.",
      parameters: [
        query("county", "Regional county name or FIPS."),
        query("site", "Exact roster site ID. Omits unmatched subjects.", { ...text, maxLength: 160 }),
        query("domain", "Domain ID from domains. Price coverage is null when prices are excluded.", { ...text, maxLength: 64 }),
        format, query("layout", "CSV only. sites gives one row per inpatient hospital. Otherwise CSV includes site-domain matches, gaps and unmatched subjects.", options("sites")),
      ],
      responses: {
        200: download("Site coverage matrix or CSV export.", "CoverageMatrix"),
        ...errors, 404: failure("No roster site matches the ID and county selection."),
      },
    },
  },
  "/api/data/v1/irs-990/filings": {
    get: {
      operationId: "listHospitalFilings",
      summary: "List reviewed IRS Form 990 returns with loaded revenue records",
      description: "Each filing covers the legal filer. Its county_fips describes the mailing county. A facility county selects whole returns with reviewed links and retains all linked facilities. Check replaced_by before comparing years.",
      parameters: [
        query("object_id", "Electronic filing ID. Must equal return_id if both are supplied.", objectId),
        query("return_id", "Electronic filing ID or historical PDF reference.", returnId),
        query("fiscal_end_year", "Year in which the fiscal period ends.", { ...text, pattern: "^[0-9]{4}$" }),
        query("facility_county", "Name or FIPS from reviewed_facility_counties."),
      ],
      responses: {
        200: success("Matching returns, possibly empty, and counties with reviewed links.", ref("CoverageFilings")),
        400: success("Invalid query or a regional county without reviewed facility links.", { oneOf: [
          record({ error: options("invalid_query"), message: text }),
          record({ error: options("facility_county_not_reviewed"), message: text, facility_county: county, reviewed_facility_counties: array(county) }),
        ] }),
        503: unavailable,
      },
    },
  },
  "/api/data/v1/hospital-finances": {
    get: {
      operationId: "getHospitalFinances",
      summary: "Compare CMS provider cost reports across the 2022–2024 files",
      description: "Amounts are in USD for the provider reporting unit. A provider may file multiple reports per file or cover several sites. Use period_start and period_end for fiscal dates. Check value_status and review_note before interpreting null amounts. Provider change repeats on report rows.",
      parameters: [
        query("cms_metric", "Defaults to net-patient-revenue.", metric),
        query("cms_county", "Regional five-digit facility county FIPS.", { ...text, pattern: "^[0-9]{5}$" }),
        query("county", "Regional name or FIPS. Must agree with cms_county when both are present."),
        query("cms_cohort", "Defaults to all. reported requires the selected measure in each file. complete requires all six measures on a single report for one period in each file.", cohort),
        query("ccn", "CMS Certification Number. Filters rows and report counts after cohort selection. Provider counts still cover the full selection.", { ...text, pattern: "^[0-9A-Z]{6}$" }),
        format,
      ],
      responses: {
        200: download("Provider cohort, reports and county evidence, or CSV report rows.", "CoverageFinances", {
          "X-Data-Notice": { description: "Source notices or citations for CSV only.", schema: text },
        }),
        ...errors,
      },
    },
  },
};
