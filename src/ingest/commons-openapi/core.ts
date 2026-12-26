import { array, flag, integer, nullable, number, record, ref, success, text, unavailable } from "./shared";

const strings = array(text);
const maybeText = nullable(text);
const locator = { platform: text, source: text, value_field: maybeText };
const values = {
  value: nullable(number), low: nullable(number), high: nullable(number), suppressed: flag,
  coded_as_missing: array({ ...text, enum: ["value", "low", "high"] }), marks: text, note: text,
};
const key = record({
  measure_id: text, geo_id: text, geo_name: maybeText, period: text,
  sex: text, race: text, age: text, other: text,
});
const decision = {
  anyOf: [
    record({ valid: { const: true }, note: text }, ["valid"]),
    record({ valid: { const: false }, reason: text }),
  ],
};
const release = ref("CommonsRelease");
const linkMap = { type: "object", additionalProperties: text };

export const schemas = {
  CommonsIndex: record({
    name: text, description: text, documentation: text, openapi: text,
    start_here: linkMap, endpoints: {
      ...linkMap,
      description: "Entry points and examples. Replace {event_id} with the encoded event ID. The filing index is optional.",
    },
    uncertainty: text, selected_fields: text, replay: text, filters: text,
  }),
  CommonsRelease: record({
    id: text, dataset_id: text, revision: text, series: maybeText, edition: maybeText,
    status: { ...text, enum: ["current", "superseded", "withdrawn"] },
    loaded: { ...text, description: "Day recorded by the Commons. See loaded_note for reconstructed history." },
    source_updated: maybeText, coverage: nullable(record({ start: text, end: maybeText })),
    row_count: integer, source_url: text,
    source_files: array(record({ url: text, platform: text, path: text, sha256: text }, [])),
    mapping_sha256: maybeText, superseded_by: maybeText, superseded_on: maybeText,
    recorded_by: text, loaded_note: text, note: text,
  }, ["id", "dataset_id", "revision", "series", "edition", "status", "loaded", "source_updated", "coverage",
    "row_count", "source_url", "source_files", "mapping_sha256", "superseded_by", "superseded_on", "recorded_by"]),
  CommonsValueTrace: record({
    key, ...values,
    status: { ...text, enum: ["current", "not_found", "not_yet_recorded", "absent", "superseded", "withdrawn", "withdrawn_later"] },
    message: text, release: maybeText,
    native_row: nullable(record({
      ...locator, query: maybeText,
      match: array(record({ field: text, value: text, as_converted: flag }, ["field", "value"])),
      low_field: text, high_field: text, moe_field: text,
    }, ["platform", "source", "query", "match", "value_field"])),
    versions: array(record({
      release: text, superseded_by: maybeText, absent: flag, ...values,
    }, ["release", "superseded_by"])),
  }, ["key", "value", "low", "high", "suppressed", "status", "release", "native_row", "versions"]),
  CommonsReportingUnit: record({
    unit: text, county_role: text,
    county_sum_valid: { ...flag, description: "When false, counties may select overlapping populations or the same reporting area. Use identity before counting." },
    identity: { anyOf: [text, strings] }, system_dataset: text, unique_residents_available: flag, county_to_area: linkMap, note: text,
  }, ["unit", "county_role", "county_sum_valid", "identity", "note"]),
  CommonsComparability: record({
    reporting_unit: ref("CommonsReportingUnit"),
    scope: text, scope_definition: maybeText, unit_class: text, unit_class_label: text, period_kind: text,
    series: text, edition: maybeText,
    geography: record({ type: text, boundary: text, status: text, note: text }, ["type", "boundary", "status"]),
    operations: { type: "object", additionalProperties: decision },
  }, ["scope", "scope_definition", "unit_class", "period_kind", "series", "edition", "operations"]),
  CommonsProvenance: record({
    dataset: nullable(record({
      id: text, title: text, publisher: text, source_url: text, license: maybeText, citation: text,
      notice: text, kind: text, loaded: text, source_updated: maybeText, row_count: integer, page: text,
    })),
    as_of: maybeText, requested_release: text, provenance_recorded: flag,
    release: nullable(release), releases: array(release), same_day_releases: strings, note: text,
    measure: record({
      id: text, label: maybeText, unit: text, source_field: maybeText, in_current_release: flag,
      display_unit: text, display_factor: number, source_years: text, documentation: text,
      uncertainty: ref("CommonsInterval"), geo_types: nullable(strings),
    }, ["id", "label", "unit", "source_field", "in_current_release", "geo_types"]),
    description: nullable(record({
      described_in: text, transformation: text, limitations: strings, native_row: record({ ...locator, fields: strings }),
    })),
    comparability: ref("CommonsComparability"),
    value: ref("CommonsValueTrace"),
  }, ["dataset", "as_of", "provenance_recorded", "release", "releases"]),
};

export const paths = {
  "/api/data/v1": { get: {
    operationId: "getCommonsIndex", summary: "Find Data Commons entry points, examples and field-selection rules",
    responses: { 200: success("Public endpoints and query guidance.", ref("CommonsIndex")), 503: unavailable },
  } },
};
