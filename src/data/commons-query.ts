/**
 * The Valley Data Commons query language: a subset of the NCI Genomic Data Commons filter
 * grammar over harmonized regional values. A filter is a tree of
 *   {"op":"and"|"or","content":[filter, ...]}
 *   {"op":"="|"!="|"<"|"<="|">"|">=","content":{"field":F,"value":V}}
 *   {"op":"in"|"exclude","content":{"field":F,"value":[V, ...]}}
 *   {"op":"is"|"not","content":{"field":F,"value":"missing"}}
 * compiled to parameterized SQL over an allowlist of fields. Every observation query names
 * its measures or datasets at the top level, so the planner can start with an indexed range.
 */

export const countyNames: Record<string, string> = {
  "42017": "Bucks", "42029": "Chester", "42045": "Delaware", "42091": "Montgomery", "42101": "Philadelphia",
  "34005": "Burlington", "34007": "Camden", "34015": "Gloucester", "34021": "Mercer",
};
/** Counties outside the nine that one dataset's rows carry: an IRS filer's mailing county. */
const extraCounties: Record<string, Record<string, string>> = { "regional:irs-990-hospital-filings": {
  "34011": "Cumberland", "42011": "Berks", "42077": "Lehigh", "10003": "New Castle", "12057": "Hillsborough", "26125": "Oakland", "26163": "Wayne",
} };
const allCountyNames: Record<string, string> = Object.assign({}, countyNames, ...Object.values(extraCounties));
const countyByName = new Map(Object.entries(allCountyNames).map(([fips, name]) => [name.toLowerCase(), fips]));
export const countyLabel = (fips: string) => allCountyNames[fips] ?? fips;
/** The nine counties' state, since Delaware, Chester, Mercer, Montgomery and Burlington are names of counties elsewhere too. */
const stateOfPrefix: Record<string, string> = { "42": "PA", "34": "NJ", "10": "DE", "12": "FL", "26": "MI" };
export const countyState = (fips: string) => stateOfPrefix[fips.slice(0, 2)] ?? "";
/** "Delaware County, PA": a county with its state, for where it first appears on a page. */
export const countyFull = (fips: string) => `${countyLabel(fips)} County${countyState(fips) ? ", " + countyState(fips) : ""}`;
/** The same for a county's plain name. A name outside the nine counties is returned as is. */
export const countyFullByName = (name: string) => {
  const fips = countyByName.get(name.toLowerCase().replace(/ county$/, ""));
  return fips && countyState(fips) ? countyFull(fips) : name;
};
/** Every county a dataset's rows can carry, and so every county its filter accepts. */
export const datasetCountyNames = (datasetId: string): Record<string, string> => ({ ...countyNames, ...extraCounties[datasetId] });

export type Entity = "observations" | "places";
type FieldSpec = { sql: string; type: "text" | "number"; description: string; sortable?: boolean; facet?: boolean };

export const fields: Record<Entity, Record<string, FieldSpec>> = {
  observations: {
    dataset_id: { sql: "m.dataset_id", type: "text", description: "Regional dataset id, such as regional:cdc-swc5-untb.", facet: true },
    measure_id: { sql: "o.measure_id", type: "text", description: "Measure id, from /measures.", sortable: true },
    measure: { sql: "m.label", type: "text", description: "Measure label, as the publisher names it.", sortable: true },
    topic: { sql: "m.topic", type: "text", description: "Topic of the measure.", facet: true },
    unit: { sql: "m.unit", type: "text", description: "Unit of the value." },
    geo_id: { sql: "o.geo_id", type: "text", description: "Geography id: type and code, such as county:42101 or tract:42101000100.", sortable: true },
    geo_type: { sql: "g.type", type: "text", description: "county, tract, tract-2010, tract-group, block-group, block-group-2010, zcta, place, planning-district, city, municipality, facility, filing-organization, state or nation. State and nation rows are comparison figures and have no county. tract and block-group are 2020 Census boundaries; the -2010 types keep a publisher's 2010 IDs apart.", facet: true, sortable: true },
    geo_code: { sql: "g.code", type: "text", description: "FIPS, GEOID, ZIP, EIN or the publisher's code." },
    geo_name: { sql: "g.name", type: "text", description: "Geography name.", sortable: true },
    county: { sql: "o.county_fips", type: "text", description: "County the geography lies in: a name such as Camden, or its FIPS code.", facet: true, sortable: true },
    period: { sql: "o.period", type: "text", description: "Year, date or date range (start/end) the value covers.", facet: true, sortable: true },
    fiscal_end_year: { sql: "CASE WHEN length(o.period)=21 AND substr(o.period,11,1)='/' THEN substr(o.period,12,4) END", type: "text", description: "Ending year for observations with an exact start/end date." },
    sex: { sql: "o.sex", type: "text", description: "Sex stratum, when the publisher splits by sex.", facet: true },
    race: { sql: "o.race", type: "text", description: "Race or ethnicity stratum.", facet: true },
    age: { sql: "o.age", type: "text", description: "Age stratum.", facet: true },
    other: { sql: "o.other", type: "text", description: "Other publisher dimensions, such as estimate type, report number or IRS return reference.", facet: true },
    value: { sql: "CASE WHEN o.suppressed=0 THEN o.value END", type: "number", description: "Null when the publisher omits or suppresses the value or reports only a range.", sortable: true },
    low: { sql: "o.low", type: "number", description: "Lower confidence limit or range bound. For documented levels, match measure_id in sources[].uncertainty.measure_ids." },
    high: { sql: "o.high", type: "number", description: "Upper confidence limit or range bound. For documented levels, match measure_id in sources[].uncertainty.measure_ids." },
    suppressed: { sql: "o.suppressed", type: "number", description: "1 when the publisher suppressed the value." },
    marks: { sql: "o.marks", type: "text", description: "What the publisher or the loader says about the value, such as unreliable, preliminary, modeled or calculated. Empty when nothing is said." },
    value_status: { sql: "CASE WHEN o.suppressed<>0 THEN 'suppressed' WHEN o.value IS NOT NULL THEN 'reported' WHEN o.low IS NOT NULL OR o.high IS NOT NULL THEN 'bounds_only' ELSE 'not_reported' END",
      type: "text", description: "Availability in this release: reported (including zero), suppressed, bounds_only or not_reported.", facet: true },
  },
  places: {
    dataset_id: { sql: "p.dataset_id", type: "text", description: "Regional dataset id.", facet: true },
    id: { sql: "p.id", type: "text", description: "Site identifier for this list. Some identifiers apply to one edition only." },
    name: { sql: "p.name", type: "text", description: "Site name.", sortable: true },
    category: { sql: "p.category", type: "text", description: "Publisher category.", facet: true, sortable: true },
    address: { sql: "p.address", type: "text", description: "Street address." },
    city: { sql: "p.city", type: "text", description: "City or municipality.", facet: true, sortable: true },
    zip: { sql: "p.zip", type: "text", description: "ZIP code.", facet: true },
    county: { sql: "p.county_fips", type: "text", description: "County: a name such as Bucks, or its FIPS code.", facet: true, sortable: true },
    lat: { sql: "p.lat", type: "number", description: "Latitude (WGS 84) from the publisher or a reviewed location match." },
    lon: { sql: "p.lon", type: "number", description: "Longitude (WGS 84) from the publisher or a reviewed location match." },
    date: { sql: "p.date", type: "text", description: "The publisher's date for the record, such as a sample date.", sortable: true },
    attributes: { sql: "p.attributes", type: "text", description: "Other public attributes, as a JSON object." },
  },
};
export const operators = ["and", "or", "=", "!=", "<", "<=", ">", ">=", "in", "exclude", "is", "not"] as const;
/** count: exact totals stop here; facets are computed only when no more rows than this match. */
export const limits = { size: 1000, defaultSize: 100, from: 50000, leaves: 24, depth: 4, values: 300, count: 10000, facetBuckets: 50 };

export class QueryError extends Error {
  constructor(message: string) { super(message); }
}

type Filter = { op: string; content: unknown };
type Leaf = { field: string; value: unknown };

const unknownCounty = (value: string) => new QueryError(`Unknown county "${value}". Use one of the nine county names or FIPS codes.`);

/** Accept only names and FIPS codes from the counties available for this selection. */
export function countyCode(value: string | number, choices = countyNames) {
  const key = String(value).trim().toLowerCase();
  const code = countyByName.get(key) ?? key;
  if (!Object.hasOwn(choices, code)) throw unknownCounty(String(value));
  return code;
}

/** `outside` collects counties beyond the nine; compile() accepts them only for a dataset that carries them. */
function scalar(entity: Entity, field: string, value: unknown, outside: Map<string, string>): string | number {
  if (field === "county" && (typeof value === "string" || typeof value === "number")) {
    const code = countyCode(value, allCountyNames);
    if (!Object.hasOwn(countyNames, code)) outside.set(code, String(value));
    return code;
  }
  const spec = fields[entity][field]!;
  if (spec.type === "number") {
    const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
    if (!Number.isFinite(n)) throw new QueryError(`${field} needs a number.`);
    return n;
  }
  if (typeof value !== "string" && typeof value !== "number") throw new QueryError(`${field} needs a text value.`);
  if (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER) throw new QueryError(`Quote long ${field} identifiers as text.`);
  const text = String(value);
  if (text.length > 300) throw new QueryError(`${field} value is too long.`);
  return text;
}

/** Compile a filter tree. Returns SQL with ? placeholders and its arguments. */
export function compile(entity: Entity, filter: unknown) {
  // Reserve the last two bindings for LIMIT and OFFSET. Only pay for JSON
  // expansion when the complete predicate would exceed D1's 100 bindings.
  const plain = compileFilter(entity, filter, false);
  return plain.args.length > 98 ? compileFilter(entity, filter, true) : plain;
}

function compileFilter(entity: Entity, filter: unknown, packed: boolean) {
  let leaves = 0;
  const args: (string | number)[] = [];
  const outside = new Map<string, string>();
  // Compare mandatory equality/list conditions after normalization. Never
  // intersect alternatives across OR branches or assume publisher coverage.
  const constraints = new Map<string, Set<string | number>>();
  const intersect = (field: string, values: (string | number)[]) => {
    const prior = constraints.get(field);
    const allowed = new Set(prior ? values.filter(v => prior.has(v)) : values);
    if (!allowed.size) throw new QueryError(`Conflicting filters on "${field}". Use one "in" list for alternatives.`);
    constraints.set(field, allowed);
  };
  const walk = (node: unknown, depth: number, required: boolean): string => {
    if (depth > limits.depth) throw new QueryError("The filter is nested too deeply.");
    if (!node || typeof node !== "object" || Array.isArray(node)) throw new QueryError("Each filter is an object with op and content.");
    onlyKeys(node, ["op", "content"]);
    const { op, content } = node as Filter;
    if (typeof op !== "string") throw new QueryError("Each filter needs a string operator.");
    if (op === "and" || op === "or") {
      if (!Array.isArray(content) || !content.length) throw new QueryError(`"${op}" needs a list of filters.`);
      return "(" + content.map((child) => walk(child, depth + 1, required && op === "and")).join(op === "and" ? " AND " : " OR ") + ")";
    }
    if (!operators.includes(op as (typeof operators)[number])) throw new QueryError(`Unknown operator "${op}".`);
    if (++leaves > limits.leaves) throw new QueryError(`A filter can have at most ${limits.leaves} conditions.`);
    const leaf = content as Leaf;
    if (!leaf || typeof leaf !== "object" || typeof leaf.field !== "string") throw new QueryError("Each condition needs content.field and content.value.");
    onlyKeys(leaf, ["field", "value"]);
    const spec = Object.hasOwn(fields[entity], leaf.field) && fields[entity][leaf.field];
    if (!spec || leaf.field === "attributes") throw new QueryError(`Unknown field "${leaf.field}". See /api/data/v1/_mapping.`);
    if (op === "is" || op === "not") {
      if (leaf.value !== "missing") throw new QueryError(`"${op}" takes the value "missing".`);
      // A filing without a source county stores the empty string and presents it as null.
      if (entity === "observations" && leaf.field === "county") return `nullif(o.county_fips,'') IS ${op === "is" ? "" : "NOT "}NULL`;
      return `${spec.sql} IS ${op === "is" ? "" : "NOT "}NULL`;
    }
    if (op === "in" || op === "exclude") {
      if (!Array.isArray(leaf.value) || !leaf.value.length || leaf.value.length > limits.values) throw new QueryError(`"${op}" takes a list of 1 to ${limits.values} values.`);
      const values = leaf.value.map((v) => scalar(entity, leaf.field, v, outside));
      if (required && op === "in") intersect(leaf.field, values);
      // Each validated list now costs one binding, with at most 24 leaves.
      const list = packed ? "SELECT value FROM json_each(?)" : values.map(() => "?").join(",");
      if (packed) args.push(JSON.stringify(values));
      else args.push(...values);
      if (entity === "observations" && leaf.field === "dataset_id" && op === "in")
        return `o.measure_id IN (SELECT id FROM measures WHERE dataset_id IN (${list}))`;
      return `${spec.sql} ${op === "in" ? "IN" : "NOT IN"} (${list})`;
    }
    const value = scalar(entity, leaf.field, leaf.value, outside);
    if (required && op === "=") intersect(leaf.field, [value]);
    if (entity === "observations" && leaf.field === "dataset_id" && op === "=") {
      args.push(value);
      return "o.measure_id IN (SELECT id FROM measures WHERE dataset_id=?)";
    }
    args.push(value);
    return `${spec.sql} ${op} ?`;
  };
  if (filter === undefined || filter === null || (typeof filter === "object" && !Array.isArray(filter) && !Object.keys(filter).length)) return { sql: "1=1", args, anchored: false };
  const sql = walk(filter, 1, true);
  const named = anchors(entity, filter as Filter);
  // A county outside the nine is a value only where every dataset one top-level condition names carries it.
  for (const [fips, value] of outside) {
    if (!named.some((ids) => ids.length > 0 && ids.every((id) => extraCounties[id]?.[fips]))) throw unknownCounty(value);
  }
  return { sql, args, anchored: named.length > 0, leaves };
}

/** The datasets each top-level measure or dataset condition names. One such condition lets an index bound the read. */
function anchors(entity: Entity, filter: Filter): string[][] {
  const keys = entity === "observations" ? ["measure_id", "dataset_id"] : ["dataset_id"];
  const top = filter.op === "and" && Array.isArray(filter.content) ? filter.content as Filter[] : [filter];
  return top.filter((f) => (f.op === "=" || f.op === "in") && keys.includes((f.content as Leaf)?.field)).map((f) => {
    const { field, value } = f.content as Leaf;
    return (Array.isArray(value) ? value : [value]).map((v) => field === "measure_id" ? "regional:" + String(v).split("/")[0] : String(v));
  });
}

/** The datasets and measures a filter names at its top level: what a query targets even when no row matches. */
export function targets(filter: unknown): { datasets: string[]; measures: string[] } {
  const node = filter as Filter | undefined;
  const top = node?.op === "and" && Array.isArray(node.content) ? node.content as Filter[] : node ? [node] : [];
  const named = (field: string) => [...new Set(top.filter((f) => (f?.op === "=" || f?.op === "in") && (f.content as Leaf)?.field === field)
    .flatMap((f) => (f.content as Leaf).value).filter((v): v is string => typeof v === "string"))];
  return { datasets: named("dataset_id"), measures: named("measure_id") };
}

export type QueryRequest = { filters?: unknown; fields?: string[]; sort?: string[]; from?: number; size?: number; facets?: string[]; format?: "json" | "csv" };

const hint = 'Use a single filters object. For example, filters={"op":"and","content":[{"op":"=","content":{"field":"dataset_id","value":"regional:cdc-swc5-untb"}},{"op":"=","content":{"field":"county","value":"Philadelphia"}}]}.';
const queryKeys = ["filters", "fields", "sort", "from", "size", "facets", "format"];
/** Tags that sharing and advertising tools add to a link. They never select data. */
export const campaignTag = /^(?:utm_[a-z0-9_]+|gclid|fbclid|msclkid)$/i;

/** Campaign tags on a shared URL must not change the default data selection. */
export function opensWithoutFilters(params: URLSearchParams, selector: "measure" | "view") {
  for (const key of params.keys()) if (key !== selector && !campaignTag.test(key)) return false;
  return true;
}

function onlyKeys(obj: object, allowed: string[]) {
  for (const key of Object.keys(obj)) if (!allowed.includes(key))
    throw new QueryError(`Unexpected parameter "${key}". ${key === "release" ? "Use /api/data/v1/provenance for release lookups." : hint}`);
}

// JSON.parse validates syntax but keeps only the final occurrence of each key.
// Tokenize strings in full so braces, escaped keys and quoted text stay distinct.
function uniqueJson(raw: string, label: string) {
  let result;
  try { result = JSON.parse(raw); } catch { throw new QueryError(label + " is not valid JSON."); }
  const stack: Set<string>[] = [];
  for (const [token, suffix] of raw.matchAll(/"(?:[^"\\]|\\[\s\S])*"(\s*:)?|[{}]/g)) {
    if (token === "{") stack.push(new Set());
    else if (token === "}") stack.pop();
    else if (suffix) {
      const key = JSON.parse(token.slice(0, -suffix.length));
      const seen = stack.at(-1)!;
      if (seen.has(key)) throw new QueryError(`Repeated JSON member "${key}". ${hint}`);
      seen.add(key);
    }
  }
  return result;
}

export async function readRequest(request: Request, url: URL): Promise<QueryRequest> {
  const post = request.method === "POST";
  let source: Record<string, unknown> = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (campaignTag.test(key)) continue;
    if (post && key !== "format") throw new QueryError(`Put "${key}" inside the POST body. ${hint}`);
    if (Object.hasOwn(source, key) && source[key] !== value) throw new QueryError(`Conflicting "${key}" parameters. ${hint}`);
    source[key] = value;
  }
  if (post) {
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") throw new QueryError("POST a JSON body.");
    const body = await request.text();
    if (body.length > 32_768) throw new QueryError("The request body is too large.");
    const data = uniqueJson(body, "The body");
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new QueryError("The body must be a JSON object.");
    if (source.format !== undefined && data.format !== undefined && source.format !== data.format) throw new QueryError("Conflicting format parameters.");
    source = { ...source, ...data };
  }
  onlyKeys(source, queryKeys);
  if (!post && typeof source.filters === "string") source.filters = uniqueJson(source.filters, "filters");
  const format = source.format;
  if (format !== undefined && format !== "" && format !== "json" && format !== "csv") throw new QueryError("Use format=json or format=csv.");
  const list = (v: unknown, name: string) => {
    if (v === undefined || v === "") return undefined;
    const parts = typeof v === "string" ? v.split(",") : v;
    if (!Array.isArray(parts) || parts.some((part) => typeof part !== "string" || !part.trim() || part.includes(",")))
      throw new QueryError(`${name} must be a list of field names.`);
    return [...new Set<string>(parts.map((part: string) => part.trim()))];
  };
  const number = (v: unknown, name: string) => {
    if (v === undefined || v === "") return undefined;
    if (!(typeof v === "number" || typeof v === "string" && /^\d+$/.test(v)) || !Number.isSafeInteger(Number(v)) || Number(v) < 0)
      throw new QueryError(`${name} must be a whole number.`);
    return Number(v);
  };
  return { filters: source.filters, fields: list(source.fields, "fields"), sort: list(source.sort, "sort"), from: number(source.from, "from"),
    size: number(source.size, "size"), facets: list(source.facets, "facets"), format: format || "json" };
}

export const observationKey = ["measure_id", "geo_id", "period", "sex", "race", "age", "other"];

export function queryFields(entity: Entity, query: QueryRequest) {
  const chosen = query.fields?.length ? query.fields : Object.keys(fields[entity]);
  for (const f of chosen) if (!Object.hasOwn(fields[entity], f)) throw new QueryError(`Unknown field "${f}". See /api/data/v1/_mapping.`);
  return [...new Set([...chosen, "dataset_id"])];
}

/** Serialize the validated page and an unprojected version with identical ordering. */
export function queryLinks(origin: string, entity: Entity, query: QueryRequest) {
  const outside = new Map<string, string>();
  const normalize = (node: Filter): Filter => {
    if (Array.isArray(node.content)) return { op: node.op, content: node.content.map(normalize) };
    const { field, value } = node.content as Leaf;
    const convert = (v: unknown) => node.op === "is" || node.op === "not" ? v : scalar(entity, field, v, outside);
    return { op: node.op, content: { field, value: Array.isArray(value) ? value.map(convert) : convert(value) } };
  };
  const selection = { filters: normalize(query.filters as Filter), fields: queryFields(entity, query),
    sort: (query.sort ?? []).map(s => s.includes(":") ? s : s + ":asc"), facets: query.facets ?? [],
    from: query.from ?? 0, size: Math.min(query.size ?? limits.defaultSize, limits.size) };
  const params = new URLSearchParams({ filters: JSON.stringify(selection.filters), size: String(selection.size), from: String(selection.from) });
  if (selection.sort.length) params.set("sort", selection.sort.join(","));
  if (selection.facets.length) params.set("facets", selection.facets.join(","));
  const path = origin + "/api/data/v1/" + entity + "?";
  const detail_api = path + params;
  if (query.fields?.length) params.set("fields", selection.fields.join(","));
  const page_api = path + params;
  // Percent encoding can push a valid JSON request past the 16 KiB URL
  // limit. Keep the original filters, omit defaults and compact lists so
  // the replay stays within the POST body limit even near that boundary.
  if (page_api.length > 16_384) {
    const post_body = {
      filters: query.filters, fields: query.fields?.join(","), sort: query.sort?.join(","),
      facets: query.facets?.join(","), from: query.from, size: query.size === undefined ? undefined : selection.size,
    };
    return { selection, post_api: origin + "/api/data/v1/" + entity, post_body };
  }
  return { selection, page_api, detail_api };
}

const tables: Record<Entity, string> = {
  observations: "observations o JOIN measures m ON m.id=o.measure_id JOIN geographies g ON g.id=o.geo_id",
  places: "places p",
};
const defaultSort: Record<Entity, string> = { observations: "o.measure_id,o.geo_id,o.period,o.sex,o.race,o.age,o.other", places: "p.dataset_id,p.name,p.id" };

/** Plan a bounded query: page SQL, count SQL and facet SQL, all parameterized. */
export function plan(entity: Entity, query: QueryRequest) {
  const where = compile(entity, query.filters);
  if (!where.anchored)
    throw new QueryError(entity === "observations"
      ? "Name the measures or datasets: add an \"=\" or \"in\" condition on measure_id or dataset_id at the top level of filters. Find them at /api/data/v1/measures."
      : "Name the dataset: add an \"=\" or \"in\" condition on dataset_id at the top level of filters. Find them at /api/data/v1/datasets.");
  const known = fields[entity];
  const chosen = queryFields(entity, query);
  const select = chosen.map((f) => `${known[f]!.sql} AS ${f}`).join(",");
  // Sites sort within their dataset first, so the (dataset_id, name, id) index serves name order.
  const lead = entity === "places" ? "p.dataset_id," : "";
  const order = query.sort?.length ? lead + query.sort.map((s) => {
    if (s.split(":").length > 2) throw new QueryError("Use field:asc or field:desc.");
    const [name, direction = "asc"] = s.split(":");
    if (!known[name!]?.sortable) throw new QueryError(`Cannot sort by "${name}".`);
    if (direction !== "asc" && direction !== "desc") throw new QueryError("Sort direction is asc or desc.");
    return `${known[name!]!.sql} ${direction.toUpperCase()}`;
  }).join(",") + "," + defaultSort[entity] : defaultSort[entity];
  const size = Math.min(query.size ?? limits.defaultSize, limits.size);
  const from = query.from ?? 0;
  if (![query.size ?? size, from].every(n => Number.isSafeInteger(n) && n >= 0)) throw new QueryError("size and from must be nonnegative whole numbers.");
  if (from > limits.from) throw new QueryError(`from can be at most ${limits.from}; narrow the filters instead.`);
  // Counts and facets that touch only the values table skip the joins to measures and geographies.
  const lean = entity === "observations" && !/\b[mg]\./.test(where.sql);
  const countFrom = lean ? "observations o" : tables[entity];
  const facets = (query.facets ?? []).map((f) => {
    if (!known[f]?.facet) throw new QueryError(`Cannot facet by "${f}".`);
    const from = lean && known[f]!.sql.startsWith("o.") ? "observations o" : tables[entity];
    return { field: f, sql: `SELECT ${known[f]!.sql} AS key,count(*) AS n FROM ${from} WHERE ${where.sql} GROUP BY 1 ORDER BY n DESC,1 LIMIT ${limits.facetBuckets + 1}` };
  });
  // A dataset anchor already restricts the page to existing measures. Check
  // geography membership before slicing, even if a load left an orphaned row.
  // Unary plus keeps SQLite from probing every measure/geography pair.
  // The outer joins now have to fetch labels for at most one page.
  const lateLabels = lean && query.sort?.length && order.startsWith(fields.observations.value!.sql + " ") &&
    !/\b[mg]\./.test(order) && targets(query.filters).datasets.length > 0;
  const page = lateLabels
    ? `WITH page AS MATERIALIZED (
        SELECT o.* FROM observations o WHERE ${where.sql}
          AND +o.geo_id IN (SELECT id FROM geographies)
        ORDER BY ${order} LIMIT ? OFFSET ?
      ) SELECT ${select} FROM page o JOIN measures m ON m.id=o.measure_id
        JOIN geographies g ON g.id=o.geo_id ORDER BY ${order}`
    : `SELECT ${select} FROM ${tables[entity]} WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`;
  return {
    page: { sql: page, args: [...where.args, size, from] },
    count: { sql: `SELECT count(*) AS n FROM (SELECT 1 FROM ${countFrom} WHERE ${where.sql} LIMIT ${limits.count + 1})`, args: where.args },
    facets: facets.map((f) => ({ field: f.field, sql: f.sql, args: where.args })),
    size, from,
  };
}

/** A row as served: county names instead of FIPS codes, attributes parsed. */
export function present(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  if (typeof out.county === "string") {
    out.county_fips = out.county || null;
    out.county = out.county ? countyLabel(out.county) : null;
  }
  if (typeof out.attributes === "string") {
    try { out.attributes = JSON.parse(out.attributes); } catch { out.attributes = {}; }
  }
  return out;
}

export function toCsv(rows: Record<string, unknown>[], columns: string[]) {
  const cell = (v: unknown) => {
    const text = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    // Guard spreadsheet formula injection and quote as needed.
    const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d/.test(text) ? "'" + text : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  return [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
