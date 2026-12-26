import {
  array, csv, exportHeaders, failure, flag, integer, json, nullable, number, query, rateLimit, record, ref,
  requiredSourceFields, sourceFields, success, text, unavailable,
} from "./shared";

const strings = array(text);
const dictionary = (schema: object) => ({ type: "object", additionalProperties: schema });
const labels = dictionary(text);
const uri = { ...text, format: "uri" };
const link = { ...text, format: "uri-reference" };
const counties = { county: nullable(text), county_fips: nullable(text) };
const byPeriod = (schema: object) => ({
  ...dictionary(dictionary(schema)), description: "Keyed first by period and then by county FIPS code.",
});
const subject = { ...text, enum: ["outcomes", "behaviors", "care", "mental", "injury", "money", "place", "school", "people"] };
const fieldMapping = record({
  fields: dictionary(record({
    type: { ...text, enum: ["text", "number"] }, description: text, sortable: { const: true }, facet: { const: true },
  }, ["type", "description"])),
  required: text,
});
const routeMapping = { description: text, parameters: labels };
const placeFields = ["dataset_id", "id", "name", "category", "address", "city", "zip", "county", "lat", "lon", "date"];
const columns = { ...text, enum: [...placeFields, "attributes"] };
const facets = { ...text, enum: ["dataset_id", "category", "city", "zip", "county"] };
const sort = { ...text, pattern: "^(name|category|city|county|date)(:(asc|desc))?$" };
const formats = { ...text, enum: ["json", "csv"] };
const from = { ...integer, minimum: 0, maximum: 50000, default: 0 };
const size = { ...integer, minimum: 0, default: 100, maximum: Number.MAX_SAFE_INTEGER };
const sizeNote = "Rows requested. Values above 1,000 return at most 1,000 rows. Use zero for counts only.";
const sortNote = "Sort within each dataset by name, category, city, county or date. Append :desc for descending order. Ties use name then id.";
const facetNote = "Counts by dataset_id, category, city, zip or county. At most 50 groups per field for up to 10,000 matches.";
const selectionNote = "Select columns from /api/data/v1/_mapping. Results always include dataset_id.";
const list = (items: object, description: string) => ({ oneOf: [text, array(items)], description: "Comma-separated names or an array. " + description });
const whole = (bounds: object) => ({ oneOf: [bounds, { ...text, pattern: "^[0-9]+$" }] });
const atom = { type: ["string", "number"] };
const strict = (properties: Record<string, object>) => ({ ...record(properties), additionalProperties: false });
const predicate = (operators: string[], value: object) => strict({
  op: { ...text, enum: operators }, content: strict({ field: { ...text, enum: placeFields }, value }),
});
const filter = ref("GeographyPlaceFilter");
const example = { op: "=", content: { field: "dataset_id", value: "regional:pa-hospitals-2025" } };
const placeResponses = {
  200: {
    description: "One page. CSV includes county_fips and water system identifiers where applicable only with the default columns.",
    headers: exportHeaders,
    content: { ...json(ref("GeographyPlaces")), ...csv },
  },
  400: failure("Invalid query, missing dataset condition or malformed request."),
  429: rateLimit, 503: unavailable,
};

export const paths = {
  "/api/data/v1/places": {
    get: {
      operationId: "getCommonsPlaces", summary: "Query site lists with a URL-encoded JSON filter",
      parameters: [
        { name: "filters", in: "query", required: true, content: { "application/json": { schema: filter, example } } },
        query("fields", "Comma-separated columns. " + selectionNote),
        query("sort", "Comma-separated terms. " + sortNote),
        query("facets", "Comma-separated fields. " + facetNote),
        query("from", "Zero-based offset.", from), query("size", sizeNote, size),
        query("format", "Response format.", { ...formats, default: "json" }),
      ],
      responses: placeResponses,
    },
    post: {
      operationId: "queryCommonsPlaces", summary: "Run a read-only site query with a JSON body",
      parameters: [query("format", "Only URL option. Must agree with the body if both specify a format. Defaults to JSON.", formats)],
      requestBody: { required: true, content: { "application/json": {
        schema: ref("GeographyPlaceQuery"), example: { filters: example, fields: ["name", "county", "attributes"], size: 5 },
      } } },
      responses: placeResponses,
    },
  },
  "/api/data/v1/geographies": {
    get: {
      operationId: "listCommonsGeographies", summary: "List geography identifiers by type and county",
      parameters: [
        query("type", "Exact geography type, such as county or tract."),
        query("county", "One of the nine regional county names without a suffix (case insensitive) or its FIPS code."),
        query("from", "Zero-based offset. Pass next_from with the same filters to continue.", { ...integer, minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0 }),
      ],
      responses: {
        200: success("Up to 5,000 geographies ordered by county FIPS, type, code and ID.", ref("GeographyPage")),
        400: failure("Unknown county or invalid offset."), 503: unavailable,
      },
    },
  },
  "/api/data/v1/_mapping": {
    get: {
      operationId: "getCommonsMapping", summary: "Discover query fields, operators, limits and route parameters",
      responses: { 200: success("Query reference with an observations example.", ref("GeographyMapping")), 503: unavailable },
    },
  },
  "/api/data/v1/explorer": {
    get: {
      operationId: "getCommonsExplorer", summary: "Read the county explorer’s subjects, measures and values",
      responses: { 200: success("County series with units, ranges and comparison rules.", ref("GeographyExplorer")), 429: rateLimit, 503: unavailable },
    },
  },
};

export const schemas = {
  GeographyPage: record({
    geographies: { ...array(record({ id: text, type: text, code: text, name: text, ...counties })), maxItems: 5000 },
    next_from: integer,
  }, ["geographies"]),
  GeographyPlaceFilter: {
    description: "Use = or in on dataset_id alone or directly inside the outer and. Filter county by name or FIPS. attributes is output only. Use at most 24 conditions and four levels including the root.",
    oneOf: [
      strict({ op: { ...text, enum: ["and", "or"] }, content: { ...array(filter), minItems: 1 } }),
      predicate(["=", "!=", "<", "<=", ">", ">="], atom),
      predicate(["in", "exclude"], { ...array(atom), minItems: 1, maxItems: 300 }),
      predicate(["is", "not"], { const: "missing" }),
    ],
  },
  GeographyPlaceQuery: {
    description: "JSON body limited to 32,768 characters. Use each key once.",
    ...record({
      filters: filter, fields: list(columns, selectionNote), sort: list(sort, sortNote), facets: list(facets, facetNote),
      from: { ...whole(from), description: "Zero-based offset up to 50,000." }, size: { ...whole(size), description: sizeNote }, format: formats,
    }, ["filters"]),
    additionalProperties: false,
  },
  GeographyPlace: record({
    dataset_id: text, id: text, name: text, category: text, address: text, city: text, zip: text, ...counties,
    lat: nullable(number), lon: nullable(number), date: text,
    attributes: { type: "object", additionalProperties: true, description: "Publisher-specific site attributes." },
    pwsid: nullable(text),
  }, ["dataset_id"]),
  GeographyPlaceSource: record(sourceFields, requiredSourceFields),
  GeographyPlaces: {
    description: "Replay the page via page_api or get all columns via detail_api. For URLs over 16,384 characters use post_body at post_api. Water system totals cover the whole selection when only the drinking water systems dataset is named.",
    ...record({
      total: { ...integer, maximum: 10000 }, total_is_lower_bound: { const: true }, from: integer, size: integer,
      places: array(ref("GeographyPlace")), sources: array(ref("GeographyPlaceSource")),
      selection: record({ filters: filter, fields: array(columns), sort: array(sort), facets: array(facets), from: integer, size: integer }),
      page_api: uri, detail_api: uri, post_api: uri, post_body: ref("GeographyPlaceQuery"),
      facets: dictionary({ ...array(record({ key: text, n: integer })), maxItems: 50 }),
      facets_truncated: array(facets), facets_skipped: text, distinct_water_systems: integer,
      lead_sampling_period_end: record({ before_2023: integer, since_2023: integer, unknown: integer }),
    }, ["total", "from", "size", "places", "sources", "selection"]),
  },
  GeographyExplorer: record({
    subjects: array(record({ id: subject, name: text })), measures: array(ref("GeographyExplorerMeasure")),
  }),
  GeographyExplorerMeasure: record({
    id: text, label: text, unit: text, subject, source: text, displayUnit: text,
    factor: { ...number, description: "Multiply a source value by this factor for display." },
    sourceYears: text, href: link, periods: byPeriod(number), money: flag,
    ranges: byPeriod({ ...array(number), minItems: 2, maxItems: 2, description: "Lower and upper bounds." }),
    rangeKind: { ...text, enum: ["published", "calculated", "none"] }, modelEstimate: flag,
    preliminary: strings, calculated: text, provenance: link, other: byPeriod(text),
    rules: record({
      trend: nullable(text), trendNote: nullable(text), areal: flag, counts: flag, scope: text, withheldAssociations: labels,
    }, ["trend", "trendNote", "areal", "counts", "scope"]),
  }, ["id", "label", "unit", "subject", "source", "displayUnit", "factor", "href", "periods", "rangeKind", "modelEstimate", "rules", "provenance"]),
  GeographyMapping: record({
    operators: strings,
    limits: record({ size: integer, defaultSize: integer, from: integer, leaves: integer, depth: integer, values: integer, count: integer, facetBuckets: integer }),
    geographies: record({ page_size: integer, continuation: text }), observations: fieldMapping, places: fieldMapping,
    records: record({ filters: strings, measure_id: text, hospital_links: text, size: integer, pagination: text, fields: strings }),
    institutions: record({ ...routeMapping, uses: labels, decisions: labels, statuses: labels }),
    hospital_finances: record(routeMapping), hospital_prices: record(routeMapping), hospital_rate_schedules: record({ description: text }),
    irs_filings: record(routeMapping), coverage: record(routeMapping), provenance: record(routeMapping),
    history: record({
      ...routeMapping, routes: labels, event_parameters: strings, categories: strings, stages: strings, services: strings,
      as_of_states: labels, precision: text, date_kind: text, planned: text, knowable_from: text, evidence_reports_occurrence: text, research: text,
    }),
    unified: record({ description: text, identifiers: text, conventions: text, routes: labels, caution: text }),
    code_meanings: record({ description: text, routes: labels, ratio: text, kinds: text, estimated_cost: text }),
    example: ref("ObservationQuery"),
  }),
};
