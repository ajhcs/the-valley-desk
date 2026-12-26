import {
  array, csv, failure, flag, integer, json, nullable, number, query, rateLimit, record, ref,
  segment, success, text, unavailable,
} from "./shared";
import {
  asOfStates, categoryLabels, historyParameters, researchLabels, roleLabels, serviceLabels, stageLabels,
} from "../../data/commons-history";

const options = (...values: string[]) => ({ ...text, enum: values });
const maybeText = nullable(text);
const fips = { ...text, pattern: "^[0-9]{5}$" };
const status = options("reported", "suppressed", "unavailable");
const date = { ...text, format: "date" };
const partialDate = { ...text, pattern: "^[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?$" };
const precision = options("day", "month", "year");
const category = options(...Object.keys(categoryLabels));
const service = options(...Object.keys(serviceLabels));
const stage = options(...Object.keys(stageLabels));
const site = { ...text, pattern: "^[a-z]{2}:[A-Za-z0-9._-]{1,120}$" };
const eventId = { ...text, pattern: "^[a-z0-9][a-z0-9:._-]{0,159}$" };
const stageFields = {
  stage, service, site_id: maybeText, date_kind: options("point", "interval"),
  date_start: nullable(partialDate), date_end: nullable(partialDate), precision,
  date_low: nullable(date), date_high: nullable(date), began_by: nullable(date),
  knowable_from: nullable(date), planned: nullable(ref("ReviewedPlan")),
  status: options("confirmed", "reported", "disputed"), source_ids: array(text), note: maybeText,
  evidence_reports_occurrence: maybeText,
};
const citationFields = {
  source_id: text, title: text, publisher: text, url: text, published: nullable(partialDate),
  locator: text, access: options("open", "link-only"), retrieved: nullable(partialDate),
};
const eventFields = {
  event_id: eventId, category, change: text, title: text, summary: text, county_fips: array(fips),
  date_low: nullable(date), date_high: nullable(date), knowable_from: nullable(date),
  sites: array(record({ site_id: maybeText, name: text, role: options(...Object.keys(roleLabels)), roster_match: flag })),
  organizations: array(record({
    name: text, role: options("owner", "operator", "acquirer", "seller", "payer", "regulator"), ein: maybeText, ccn: maybeText,
  })),
  stages: array(ref("ReviewedStage")), sources: array(ref("ReviewedCitation")),
  competing_evidence: array(record({ claim: text, source_ids: array(text), resolution: text })),
  related_research: array(record({ kind: options(...Object.keys(researchLabels)), ref: text, note: maybeText })),
  reviewed: record({ date }), page: text, api: text, citation: text,
};

export const schemas = {
  ReviewedSource: record({
    track: text, source_id: text, publisher: text, title: text, url: text, reuse_evidence_url: text,
    attribution: maybeText, loaded: text, revision: text, row_count: integer,
  }),
  ReviewedCount: record({
    source_column: text, meaning: text, value: nullable(integer), as_reported: text,
  }, ["source_column", "meaning", "value"]),
  ReviewedFields: {
    description: "Keys vary by source. For CMS hospital readmission rows with READM_30_HF, value is the rate in percent and count.value is eligible Medicare discharges. A null result is not zero.",
    ...record({
      facility_id: text, facility_name_as_reported: text, state_as_reported: text, county_as_reported: maybeText,
      measure_id: text, measure_label: text, source_column: text, unit: maybeText,
      value: { anyOf: [number, text, { type: "null" }] }, count: ref("ReviewedCount"),
      source_value: maybeText, reason_not_reported: maybeText, publisher_release: text,
      source_details: { type: "object", additionalProperties: maybeText },
      footnotes: array({ anyOf: [text, integer] }), footnote_column: text, footnote_crosswalk_url: text, facility_identity_source_url: text,
      hospital_links: array(record({ county_fips: fips, facility_id: text, name: text, site_id: text }, [])),
    }, []),
    additionalProperties: true,
  },
  ReviewedRecord: record({
    id: text, track: text, source_id: text, subject_id: text, subject_type: text, record_type: text,
    period_start: maybeText, period_end: maybeText, county_fips: nullable(fips), status,
    source_record_id: text, source_url: text, source_locator: text, fields: ref("ReviewedFields"),
  }),
  ReviewedRecords: record({
    records: array(ref("ReviewedRecord")), sources: array(ref("ReviewedSource")), next_after: maybeText,
  }),
  ReviewedPlan: record({
    date_start: partialDate, date_end: nullable(partialDate), precision, date_low: date, date_high: date,
    knowable_from: nullable(date), source_ids: array(text), note: maybeText,
  }),
  ReviewedStage: {
    description: "A point happened once within the bounds. An interval spans both bounds. knowable_from dates public evidence of occurrence. A plan has its own publication date.",
    ...record({
      ...stageFields, as_of_state: options(...Object.keys(asOfStates)), as_of_public: flag,
      as_of_plan_public: { ...flag, description: "Present with as_of when this stage has a plan." },
    }, Object.keys(stageFields)),
  },
  ReviewedCitation: record({ ...citationFields, as_of_public: nullable(flag) }, Object.keys(citationFields)),
  ReviewedEvent: record({ ...eventFields, as_of: date, as_of_note: text }, Object.keys(eventFields)),
  ReviewedHistory: record({
    total: integer, page: integer, size: integer, next_page: nullable(integer), events: array(ref("ReviewedEvent")),
    filters: record({ site, county: fips, service, category, stage, research: text, as_of: date, date_from: date, date_to: date }, []),
  }),
};

const noControls = "^[^\\u0000-\\u001f\\u007f]+$";
const filter = { ...text, minLength: 1, maxLength: 300, pattern: noControls };
const slug = { ...filter, pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" };
const size = { ...integer, minimum: 1, maximum: 200, default: 50 };
const format = { ...options("json", "csv"), default: "json" };
const historyFormat = query("format", historyParameters.format, format);
const errors = { 400: failure("Invalid query parameters."), 429: rateLimit, 503: unavailable };
const download = (description: string, schema: object, headers: Record<string, object> = {}) => ({
  description, content: { ...json(schema), ...csv },
  headers: { "Content-Disposition": { description: "CSV attachment filename.", schema: text }, ...headers },
});

export const paths = {
  "/api/data/v1/record-sources": {
    get: {
      operationId: "listReviewedSources", summary: "List active reviewed sources by track and source ID",
      responses: {
        200: success("All active sources.", record({ sources: array(ref("ReviewedSource")) })), 503: unavailable,
      },
    },
  },
  "/api/data/v1/records": {
    get: {
      operationId: "listReviewedRecords", summary: "Read reviewed publisher records in ascending ID order",
      description: "Combine exact filters. Match each row to its source by track and source_id. For the next page, repeat the filters and pass next_after as after.",
      parameters: [
        query("id", "Record ID.", filter), query("track", "Track from record-sources.", slug),
        query("source_id", "Source from record-sources, such as cms-hospital-readmissions-2026-11.", slug),
        query("subject_id", "Subject identifier, such as facility:310014.", filter),
        query("record_type", "Record type within the collection.", filter),
        query("county_fips", "Five-digit county code. May be outside the region. All supplied county filters must agree.", fips),
        query("county", "One of the nine regional counties by FIPS or name, optionally ending in County."),
        query("status", "Reporting status.", status),
        query("measure_id", "Exact fields.measure_id, such as READM_30_HF. Requires source_id.", filter),
        query("hospital_links", "Also match 340B disclosures where a single hospital link satisfies the supplied county and facility subject filters.", options("1")),
        query("after", "Exclusive record ID cursor.", filter), query("size", "Records per page.", size),
        query("format", "Use csv for one row per record with fields encoded as JSON. Other values return JSON.", format),
      ],
      responses: {
        200: download("Records and their page's sources, or a CSV of records.", ref("ReviewedRecords"), {
          "X-Next-After": { description: "CSV cursor for the next page, omitted on the last page.", schema: text },
          "X-Data-Notice": { description: "CSV attribution or publisher notices.", schema: { ...text, maxLength: 2000 } },
        }),
        ...errors,
      },
    },
  },
  "/api/data/v1/history": {
    get: {
      operationId: "listReviewedHistory", summary: "Find reviewed hospital events",
      description: "Service, stage, date range and as_of must match the same stage. Results retain every stage of each event, ordered by event date_low descending, undated last.",
      parameters: [
        query("site", historyParameters.site, site), query("county", historyParameters.county),
        query("service", historyParameters.service, service), query("category", historyParameters.category, category),
        query("stage", historyParameters.stage, stage),
        query("research", historyParameters.research, { ...text, maxLength: 500, pattern: noControls }),
        query("as_of", historyParameters.as_of, date), query("date_from", historyParameters.date_from, partialDate),
        query("date_to", historyParameters.date_to, partialDate), historyFormat,
        query("page", historyParameters.page, { ...integer, minimum: 1, maximum: 1000, default: 1 }),
        query("size", historyParameters.size, size),
      ],
      responses: {
        200: download("Event page with normalized filters, or one CSV row per stage.", ref("ReviewedHistory")), ...errors,
      },
    },
  },
  "/api/data/v1/history/{event_id}": {
    get: {
      operationId: "getReviewedEvent", summary: "Read a reviewed hospital event and its evidence",
      parameters: [
        { ...segment("event_id", "Event ID from history."), schema: eventId },
        query("as_of", "Annotate stages and sources by public availability on this date. The full event is returned even before its first public stage.", date),
        historyFormat,
      ],
      responses: {
        200: download("Full event, or one CSV row per stage.", record({ event: ref("ReviewedEvent") })),
        ...errors, 404: failure("Unknown or malformed event ID."),
      },
    },
  },
};
