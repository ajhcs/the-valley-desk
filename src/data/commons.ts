import { compile, countyLabel, countyNames, datasetCountyNames, fields, limits, operators, plan, present, QueryError, readRequest, targets, toCsv, type Entity, type QueryRequest } from "./commons-query";
import { renderDirectoryPage, type DirectoryNav } from "../ingest/public-directory-page";
import { directoryCatalog } from "../ingest/public-directory-data";
import { externalLink, html } from "../ingest/public-directory-ui";
import { regionalDataPath } from "../ingest/regional-data-contract";
import irsFilings from "../../scripts/regional-data/irs-990/filings.json" with { type: "json" };
import irsRoster from "../../scripts/regional-data/irs-990/roster.json" with { type: "json" };

export const commonsApi = "/api/data/v1";
export const commonsPath = "/discover/data";
const irsDatasetId = "regional:irs-990-hospital-filings";
const irsFilingsRoute = "/irs-990/filings";
const irsTraceMeasure = "irs-990-hospital-filings/total-revenue";
const cmsCostReportId = "regional:cms-hospital-cost-report-2024";
/** Counties whose facility-to-filer links are in the hand-reviewed roster. Elsewhere, no link is not "no filers". */
export const irsReviewedFacilityCounties = [...new Set((irsRoster as { facilities?: { county_fips: string }[] }[]).flatMap((filer) => (filer.facilities ?? []).map((facility) => facility.county_fips)))].sort();
const reviewedFacilityCounties = irsReviewedFacilityCounties.map((fips) => ({ fips, name: countyLabel(fips) }));

function irsFacilityObjectIds(county: string) {
  return irsFilings.filter((filing) => filing.facilities.some((facility) => facility.county_fips === county)).map((filing) => filing.return_id);
}

const places2025Datasets = new Set(["regional:cdc-swc5-untb", "regional:cdc-cwsq-ngmh", "regional:cdc-eav7-hnsx"]);
const placesCoverageNote = `<p class="data-source"><strong>CDC PLACES 2025 coverage.</strong> Pennsylvania has the five measures carried over from the 2022 BRFSS. The CDC reports that Pennsylvania estimates based on the 2023 BRFSS were unavailable. <a href="https://www.cdc.gov/places/current-release-notes/">CDC release notes</a></p>`;
// The CDC release each PLACES dataset carries. Its values' periods are BRFSS survey years.
const placesReleases: Record<string, string> = { "regional:cdc-swc5-untb": "2025", "regional:cdc-cwsq-ngmh": "2025", "regional:cdc-eav7-hnsx": "2025", "regional:cdc-fu4u-a9bh": "2024", "regional:cdc-ai6z-tcin": "2024" };
const span = (start: string, end: string | null) => start === end || !end ? start : `${start} to ${end}`;
// Releases of one dataset list together, newest first: a title ending "2025 release" sorts ahead of its "2024 release".
const releaseOrder = (title: string) => `CASE WHEN ${title} GLOB '*[0-9][0-9][0-9][0-9] release' THEN rtrim(replace(substr(${title},1,length(${title})-12),',','')) ELSE ${title} END,CASE WHEN ${title} GLOB '*[0-9][0-9][0-9][0-9] release' THEN substr(${title},-12,4) END DESC`;
const observationsExample = {
  filters: {
    op: "and",
    content: [
      { op: "=", content: { field: "measure_id", value: "cdc-swc5-untb/sleep-ageadjprv" } },
      { op: "in", content: { field: "county", value: ["Bucks", "Camden"] } },
    ],
  },
  fields: ["geo_name", "period", "value", "low", "high"],
  sort: ["value:desc"],
};

/** A facility county by name or FIPS code: one of the nine. */
function facilityCountyFips(value: string) {
  const key = value.trim().toLowerCase();
  const fips = Object.keys(countyNames).find((code) => code === key || countyNames[code]!.toLowerCase() === key);
  if (!fips) throw new QueryError(`Unknown facility county "${value}". Use one of the nine county names or FIPS codes.`);
  return fips;
}

const facilityCountyNotReviewed = (fips: string) =>
  `Facility links have not been reviewed for ${countyLabel(fips)} County, so this filter cannot say which filing organizations have facilities there. Reviewed facility counties: ${reviewedFacilityCounties.map((c) => c.name).join(", ") || "none"}.`;

type Statement = { bind(...args: unknown[]): { all<T>(): Promise<{ results: T[] }> }; all<T>(): Promise<{ results: T[] }> };
export type CommonsDb = { prepare(sql: string): Statement };
type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };
export type CommonsEnv = { VALLEY_DATA_DB?: CommonsDb; DATA_RATE_LIMITER?: Limiter };

export type DatasetRow = { id: string; title: string; publisher: string; source_url: string; license: string | null; citation: string; notice: string; kind: Entity; loaded: string; source_updated: string | null; row_count: number };
export type MeasureRow = { id: string; dataset_id: string; label: string; unit: string; topic: string; source_field: string; geo_types: string; period_start: string | null; period_end: string | null; n: number };

async function all<T>(db: CommonsDb, sql: string, ...args: unknown[]): Promise<T[]> {
  const statement = db.prepare(sql);
  return (await (args.length ? statement.bind(...args) : statement).all<T>()).results;
}

export const isCommonsPath = (path: string) => path === commonsApi || path.startsWith(commonsApi + "/") || path === commonsPath || path === commonsPath + "/";

const headers = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "cache-control": "public, max-age=300",
  "x-robots-tag": "noindex",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });
const problem = (status: number, error: string, message: string, detail: Record<string, unknown> = {}) => json({ error, message, ...detail }, status, { "cache-control": "no-store" });

export async function datasets(db: CommonsDb): Promise<DatasetRow[]> {
  return all<DatasetRow>(db, `SELECT id,title,publisher,source_url,license,citation,notice,kind,loaded,source_updated,row_count FROM datasets ORDER BY ${releaseOrder("title")},title`);
}

/** Find measures by words, topic, dataset, geography level or county. */
export async function findMeasures(db: CommonsDb, options: { q?: string; topic?: string; dataset_id?: string; geo_type?: string; size?: number; from?: number }) {
  const where: string[] = [];
  const args: unknown[] = [];
  const words = (options.q ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 1).slice(0, 8);
  for (const word of words) {
    where.push("(lower(m.label) LIKE ? OR lower(d.title) LIKE ? OR lower(m.topic) LIKE ?)");
    args.push(`%${word}%`, `%${word}%`, `%${word}%`);
  }
  if (options.topic) { where.push("m.topic=?"); args.push(options.topic); }
  if (options.dataset_id) { where.push("m.dataset_id=?"); args.push(options.dataset_id); }
  if (options.geo_type) { where.push("EXISTS(SELECT 1 FROM json_each(m.geo_types) WHERE value=?)"); args.push(options.geo_type); }
  const size = Math.min(Math.max(options.size ?? 50, 1), 200);
  const from = Math.min(Math.max(options.from ?? 0, 0), 5000);
  const filter = where.length ? " WHERE " + where.join(" AND ") : "";
  const [rows, total] = await Promise.all([
    all<MeasureRow & { dataset_title: string }>(db, `SELECT m.*,d.title AS dataset_title FROM measures m JOIN datasets d ON d.id=m.dataset_id${filter} ORDER BY ${releaseOrder("d.title")},d.title,m.label LIMIT ? OFFSET ?`, ...args, size, from),
    all<{ n: number }>(db, `SELECT count(*) AS n FROM measures m JOIN datasets d ON d.id=m.dataset_id${filter}`, ...args),
  ]);
  return { total: total[0]?.n ?? 0, from, size, measures: rows.map((m) => ({ ...m, geo_types: JSON.parse(m.geo_types) as string[] })) };
}

export type QueryResult = {
  total: number; total_is_lower_bound?: true; from: number; size: number; facets_skipped?: string;
  observations?: Record<string, unknown>[]; places?: Record<string, unknown>[];
  facets?: Record<string, { key: string; n: number }[]>;
  sources: (DatasetRow & { page: string })[];
};

/** Run a bounded observations or places query. */
export async function query(db: CommonsDb, entity: Entity, request: QueryRequest): Promise<QueryResult> {
  const planned = plan(entity, request);
  const [rows, count] = await Promise.all([
    all<Record<string, unknown>>(db, planned.page.sql, ...planned.page.args),
    all<{ n: number }>(db, planned.count.sql, ...planned.count.args),
  ]);
  const total = count[0]?.n ?? 0;
  // Facets read every matching row, so they wait until the count shows the match is bounded.
  const faceted = planned.facets.length > 0 && total <= limits.count;
  const facets = faceted ? await Promise.all(planned.facets.map((f) => all<{ key: string; n: number }>(db, f.sql, ...f.args))) : [];
  const ids = [...new Set(rows.map((r) => r.dataset_id as string))];
  // With no rows to name the datasets, the sources are the ones the request names, so their notices still reach the reader.
  const named = ids.length ? { datasets: [], measures: [] } : targets(request.filters);
  const marks = (values: string[]) => values.map(() => "?").join(",");
  const sourceColumns = "SELECT id,title,publisher,source_url,license,citation,notice,loaded,source_updated FROM datasets WHERE ";
  const sources = ids.length
    ? await all<DatasetRow>(db, `${sourceColumns}id IN (${marks(ids)})`, ...ids)
    : named.datasets.length || named.measures.length
      ? await all<DatasetRow>(db, sourceColumns + [named.datasets.length ? `id IN (${marks(named.datasets)})` : "", named.measures.length ? `id IN (SELECT dataset_id FROM measures WHERE id IN (${marks(named.measures)}))` : ""].filter(Boolean).join(" OR ") + " ORDER BY id", ...named.datasets, ...named.measures)
      : [];
  return {
    total: Math.min(total, limits.count), total_is_lower_bound: total > limits.count || undefined,
    from: planned.from, size: planned.size,
    [entity]: rows.map(present),
    ...(faceted ? { facets: Object.fromEntries(planned.facets.map((f, i) => [f.field, facets[i]!.map((b) => ({ key: f.field === "county" ? countyLabel(b.key) : b.key, n: b.n }))])) } : {}),
    ...(planned.facets.length && !faceted ? { facets_skipped: `Facets are computed when ${limits.count.toLocaleString("en-US")} or fewer values match. Narrow the filters to see them.` } : {}),
    sources: sources.map((s) => ({ ...s, page: regionalDataPath(s.id) })),
  };
}

function mapping() {
  const describe = (entity: Entity) => Object.fromEntries(Object.entries(fields[entity]).map(([name, spec]) => [name, { type: spec.type, description: spec.description, ...(spec.sortable ? { sortable: true } : {}), ...(spec.facet ? { facet: true } : {}) }]));
  return {
    operators,
    limits,
    observations: { fields: describe("observations"), required: "An \"=\" or \"in\" condition on measure_id or dataset_id at the top level." },
    places: { fields: describe("places"), required: "An \"=\" or \"in\" condition on dataset_id at the top level." },
    example: observationsExample,
  };
}

function index(origin: string) {
  return {
    name: "Valley Data Commons",
    description: "One query layer over the reviewed regional public datasets for the nine-county Delaware Valley. Values are reformatted from each publisher's own data, never changed; every response names its sources, citations and required notices.",
    documentation: origin + commonsPath + "#api",
    endpoints: {
      mapping: origin + commonsApi + "/_mapping",
      datasets: origin + commonsApi + "/datasets",
      measures: origin + commonsApi + "/measures?q=sleep",
      geographies: origin + commonsApi + "/geographies?type=county",
      observations: origin + commonsApi + "/observations",
      places: origin + commonsApi + "/places",
      irs_filings: origin + commonsApi + irsFilingsRoute,
    },
    filters: "GDC-style JSON: {\"op\":\"and\",\"content\":[{\"op\":\"=\",\"content\":{\"field\":\"measure_id\",\"value\":\"...\"}}]}. GET with ?filters=<JSON> or POST a JSON body with filters, fields, sort (field:asc|desc), from, size (at most 1000), facets and format.",
  };
}

/** /api/data/v1/* */
export async function serveCommonsApi(request: Request, env: CommonsEnv, origin: string): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: { ...headers, "access-control-max-age": "86400" } });
  const route = url.pathname.slice(commonsApi.length).replace(/\/$/, "") || "/";
  const db = env.VALLEY_DATA_DB;
  if (!db) return problem(503, "commons_unavailable", "The data commons is not available.");
  const readOnly = method === "GET" || method === "HEAD";
  if (!readOnly && !(method === "POST" && (route === "/observations" || route === "/places"))) return problem(405, "method_not_allowed", "Use GET, or POST for observations and places.");
  if (env.DATA_RATE_LIMITER && (route === "/observations" || route === "/places")) {
    const key = request.headers.get("cf-connecting-ip") ?? "unknown";
    if (!(await env.DATA_RATE_LIMITER.limit({ key })).success) return problem(429, "rate_limited", "Too many queries. Wait a minute and try again.");
  }
  try {
    switch (route) {
      case "/": return json(index(origin));
      case "/_mapping": return json(mapping());
      case "/datasets": return json({ datasets: (await datasets(db)).map((d) => ({ ...d, page: origin + regionalDataPath(d.id) })) });
      case irsFilingsRoute: {
        const objectId = url.searchParams.get("object_id");
        if (objectId !== null && !/^\d{18}$/.test(objectId)) throw new QueryError("Invalid IRS Object ID.");
        const returnId = url.searchParams.get("return_id");
        if (returnId !== null && !/^(?:\d{18}|pdf-\d{16})$/.test(returnId)) throw new QueryError("Invalid IRS return reference.");
        if (objectId && returnId && objectId !== returnId) throw new QueryError("The two IRS return references differ.");
        const selected = returnId ?? objectId;
        const fiscalYear = url.searchParams.get("fiscal_end_year");
        if (fiscalYear !== null && !/^\d{4}$/.test(fiscalYear)) throw new QueryError("Invalid fiscal end year.");
        const facilityCounty = url.searchParams.get("facility_county");
        const county = facilityCounty === null ? undefined : facilityCountyFips(facilityCounty);
        if (county && !irsReviewedFacilityCounties.includes(county))
          return problem(400, "facility_county_not_reviewed", facilityCountyNotReviewed(county), { facility_county: { fips: county, name: countyLabel(county) }, reviewed_facility_counties: reviewedFacilityCounties });
        const linked = county ? new Set(irsFacilityObjectIds(county)) : undefined;
        const rows = await all<{ object_id: string }>(db,
          "SELECT other AS object_id FROM observations WHERE measure_id=? AND (? IS NULL OR other=?)",
          irsTraceMeasure, selected, selected);
        const loaded = new Set(rows.map((r) => r.object_id));
        const filings = irsFilings.filter((filing) => loaded.has(filing.return_id) && (!linked || linked.has(filing.return_id))
          && (!fiscalYear || filing.period_end.startsWith(fiscalYear + "-")));
        return json({ filings, reviewed_facility_counties: reviewedFacilityCounties });
      }
      case "/measures": {
        const p = url.searchParams;
        const number = (name: string) => p.get(name) ? Number(p.get(name)) : undefined;
        return json(await findMeasures(db, { q: p.get("q") ?? undefined, topic: p.get("topic") ?? undefined, dataset_id: p.get("dataset_id") ?? undefined, geo_type: p.get("geo_type") ?? undefined, size: number("size"), from: number("from") }));
      }
      case "/geographies": {
        const type = url.searchParams.get("type");
        const county = url.searchParams.get("county");
        const fips = county ? Object.entries(countyNames).find(([code, name]) => code === county || name.toLowerCase() === county.toLowerCase())?.[0] : undefined;
        if (county && !fips) throw new QueryError("Unknown county.");
        const rows = await all<Record<string, unknown>>(db, `SELECT id,type,code,name,county_fips AS county FROM geographies WHERE (?1 IS NULL OR type=?1) AND (?2 IS NULL OR county_fips=?2) ORDER BY county_fips,type,code LIMIT 5000`, type, fips ?? null);
        return json({ geographies: rows.map(present) });
      }
      case "/observations":
      case "/places": {
        const entity = route.slice(1) as Entity;
        const body = await readRequest(request, url);
        const format = request.method === "POST" ? undefined : url.searchParams.get("format");
        const result = await query(db, entity, body);
        if (format === "csv") {
          const rows = result[entity] ?? [];
          const columns = body.fields?.length ? [...new Set([...body.fields, "dataset_id"])] : Object.keys(rows[0] ?? fields[entity]);
          const notices = result.sources.map((s) => `${s.id}: ${s.notice || s.citation}`).join(" | ");
          return new Response(toCsv(rows, columns), { headers: { ...headers, "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="valley-data-${entity}.csv"`, "x-data-notice": notices.replace(/[^\x20-\x7e]/g, "-").slice(0, 2000) } });
        }
        return json(result);
      }
      default: return problem(404, "not_found", "Unknown data route. See " + commonsApi + ".");
    }
  } catch (error) {
    if (error instanceof QueryError) return problem(400, "invalid_query", error.message);
    return problem(503, "commons_unavailable", "The data commons could not answer. Try again shortly.");
  }
}

// Explorer -----------------------------------------------------------------------------------

/** Table headings by dataset, so a CMS facility cost-report value and an IRS organization total do not read as the same kind of figure. */
const defaultColumnLabels = { place: "Place", county: "County", group: "Group", value: "Value" };
const columnLabels: Record<string, typeof defaultColumnLabels> = {
  [irsDatasetId]: { place: "Filing organization", county: "Mailing county", group: "IRS return", value: "Organization total (IRS return)" },
  [cmsCostReportId]: { place: "Hospital", county: "County", group: "CMS report record number", value: "Facility value (CMS cost report)" },
};
const geoLabels: Record<string, string> = { county: "County", tract: "Census tract", "block-group": "Block group", zcta: "ZIP code", place: "City or town", "planning-district": "Planning district", city: "City", facility: "Healthcare facility", "filing-organization": "Filing organization" };
const fmt = (v: unknown) => typeof v === "number" ? (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : String(Math.round(v * 1000) / 1000)) : v === null || v === undefined ? "" : String(v);
const fmtMeasure = (v: unknown, unit: string) => unit === "ratio" && typeof v === "number" ? String(v) : fmt(v);

function sourceNote(sources: { id: string; title: string; notice: string; citation: string; source_url: string; source_updated?: string | null; loaded?: string }[]) {
  return sources.map((s) => `<p class="data-source"><a href="${html(regionalDataPath(s.id))}">${html(s.title)}</a>. ${html(s.notice || s.citation)}${s.loaded ? ` Loaded ${html(s.loaded)}${s.source_updated ? `; publisher's update ${html(s.source_updated)}` : ""}.` : ""}</p>`).join("");
}

/** A small server-drawn bar chart: one bar per row, labeled, with its interval when present. */
function chart(rows: Record<string, unknown>[], unit: string) {
  const bars = rows.filter((r) => typeof r.value === "number").slice(0, 30);
  if (bars.length < 2) return "";
  const min = Math.min(...bars.map((r) => Math.min(r.value as number, typeof r.low === "number" ? r.low : 0)));
  const max = Math.max(...bars.map((r) => Math.max(r.value as number, typeof r.high === "number" ? r.high : 0)));
  const lower = Math.min(min, 0);
  const upper = Math.max(max, 0);
  if (lower === upper) return "";
  // Text is 11px (directory.css). These widths per character err wide, so the reserved space holds the text.
  const rowHeight = 22, width = 640, gap = 6, minPlot = 150, maxLabel = 300, valueChar = 7, labelChar = 5.8;
  const labels = bars.map((r) => {
    const place = r.geo_type === "county" || !r.county ? r.geo_name : `${r.geo_name}, ${r.county}`;
    return [place, r.period, r.sex, r.race, r.age].filter(Boolean).join(" · ");
  });
  const values = bars.map((r) => fmtMeasure(r.value, unit));
  // Each side of the plot keeps room for its longest value label: negatives sit left of their bar, the rest right.
  const gutter = (negative: boolean) => Math.max(8, ...bars.map((r, i) => ((r.value as number) < 0) === negative ? values[i]!.length * valueChar + gap + 4 : 0));
  const leftGutter = lower < 0 ? gutter(true) : 0, rightGutter = gutter(false);
  const labelWidth = Math.min(Math.max(...labels.map((l) => l.length)) * labelChar + 12, maxLabel, width - leftGutter - rightGutter - minPlot);
  const labelLength = Math.floor((labelWidth - 12) / labelChar);
  const plotLeft = labelWidth + leftGutter;
  const plotWidth = width - plotLeft - rightGutter;
  const x = (v: number) => plotLeft + ((v - lower) / (upper - lower)) * plotWidth;
  const zero = x(0);
  const zeroLine = lower < 0 ? `<line x1="${zero}" x2="${zero}" y1="0" y2="${bars.length * rowHeight}" class="chart-zero"/>` : "";
  const items = bars.map((r, i) => {
    const y = i * rowHeight;
    const v = r.value as number;
    const end = x(v);
    const label = labels[i]!;
    const interval = typeof r.low === "number" && typeof r.high === "number" ? `<line x1="${x(r.low)}" x2="${x(r.high)}" y1="${y + 10}" y2="${y + 10}" class="chart-interval"/>` : "";
    return `<g><title>${html(`${label}: ${values[i]}${unit ? " " + unit : ""}`)}</title><text x="${labelWidth - 8}" y="${y + 14}" text-anchor="end">${html(label.length > labelLength ? label.slice(0, labelLength - 1) + "…" : label)}</text><rect x="${Math.min(zero, end)}" y="${y + 4}" width="${Math.max(1, Math.abs(end - zero))}" height="12" class="chart-bar"/>${interval}<text x="${end + (v < 0 ? -gap : gap)}" y="${y + 14}" text-anchor="${v < 0 ? "end" : "start"}">${html(values[i]!)}</text></g>`;
  }).join("");
  return `<figure class="data-chart"><svg viewBox="0 0 ${width} ${bars.length * rowHeight}" role="img" aria-label="Bar chart of the values shown in the table${unit ? ", in " + html(unit) : ""}">${zeroLine}${items}</svg><figcaption>${unit ? html(unit) + ". " : ""}Lines show confidence limits or ranges where the publisher gives them.</figcaption></figure>`;
}

function filterTree(params: URLSearchParams, measure: string, countyChoices: string[], facilityCounty: string | undefined) {
  const content: unknown[] = [{ op: "=", content: { field: "measure_id", value: measure } }];
  const counties = params.getAll("county").filter((c) => countyChoices.includes(c));
  if (counties.length) content.push({ op: "in", content: { field: "county", value: counties } });
  for (const field of ["geo_id", "geo_type", "period", "fiscal_end_year", "sex", "race", "age", "other"]) {
    const value = params.get(field);
    if (value) content.push({ op: "=", content: { field, value } });
  }
  if (facilityCounty) {
    const ids = irsFacilityObjectIds(facilityCounty);
    // An IRS observation always has an Object ID. An empty ID matches an empty coverage selection.
    content.push(ids.length ? { op: "in", content: { field: "other", value: ids } } : { op: "=", content: { field: "other", value: "" } });
  }
  return { op: "and", content };
}

async function distinct(db: CommonsDb, field: string, measure: string) {
  const sql = fields.observations[field]!.sql;
  const rows = await all<{ v: string }>(db, `SELECT DISTINCT ${sql} AS v FROM observations o JOIN geographies g ON g.id=o.geo_id WHERE o.measure_id=? ORDER BY 1 LIMIT 60`, measure);
  return rows.map((r) => r.v).filter((v) => v !== "" && v !== null);
}

async function explorer(db: CommonsDb, url: URL, origin: string) {
  const params = url.searchParams;
  const measureId = params.get("measure");
  const datasetId = params.get("places");
  if (measureId) {
    const [measure] = await all<MeasureRow & { dataset_title: string; notice: string; citation: string; source_url: string }>(db,
      "SELECT m.*,d.title AS dataset_title,d.notice,d.citation,d.source_url FROM measures m JOIN datasets d ON d.id=m.dataset_id WHERE m.id=?", measureId);
    if (!measure) return { status: 404, title: "Measure not found", content: `<p>That measure is not in the data commons. <a href="${commonsPath}">Search the measures</a>.</p>` };
    const geoTypes = JSON.parse(measure.geo_types) as string[];
    const isIrs = measure.dataset_id === irsDatasetId;
    const facetFields = isIrs ? ["fiscal_end_year"] : ["period", "sex", "race", "age", "other"];
    const [[periods, sexes, races, ages, others], filers] = await Promise.all([
      Promise.all(facetFields.map((f) => distinct(db, f, measure.id))),
      isIrs ? all<{ id: string; code: string; name: string }>(db,
        "SELECT DISTINCT g.id,g.code,g.name FROM observations o JOIN geographies g ON g.id=o.geo_id WHERE o.measure_id=? ORDER BY g.name,g.code LIMIT 300", measure.id) : [],
    ]);
    const filingNames = new Map(filers.map((filer) => [filer.id, `${filer.name} (EIN ${filer.code})`]));
    const labels = columnLabels[measure.dataset_id] ?? defaultColumnLabels;
    const countyChoices = Object.values(datasetCountyNames(measure.dataset_id));
    // The control sends the FIPS code; a name works as it does in the API.
    const facilityCounty = isIrs && params.get("facility_county") ? facilityCountyFips(params.get("facility_county")!) : undefined;
    const facilityReviewed = !facilityCounty || irsReviewedFacilityCounties.includes(facilityCounty);
    const filters = filterTree(params, measure.id, countyChoices, facilityCounty);
    const page = Math.max(1, Math.min(500, Number(params.get("page")) || 1));
    const sort = params.get("sort") === "value" ? ["value:desc"] : ["geo_name:asc"];
    const result = await query(db, "observations", { filters, fields: ["geo_name", "geo_type", "county", "period", "sex", "race", "age", "other", "value", "low", "high", "suppressed"], sort, size: 100, from: (page - 1) * 100 });
    const rows = result.observations ?? [];
    const release = placesReleases[measure.dataset_id];
    const periodLabel = release ? "Survey year" : "Period";
    const surveyYears = periods.length ? periods : [measure.period_start, measure.period_end].filter((p, i, list): p is string => Boolean(p) && list.indexOf(p) === i);
    const releaseNote = release ? `<p class="data-source"><strong>CDC release ${release}${surveyYears.length ? ` · BRFSS survey year ${html(surveyYears.join("/"))}` : ""}.</strong> The year beside each value is the BRFSS survey year, not the CDC release year. CSV and JSON give it as <code>period</code>; <code>dataset_id</code> (${html(measure.dataset_id)}) identifies the release.</p>` : "";
    const select = (name: string, label: string, values: string[], words: (v: string) => string = (v) => v) => values.length > 1
      ? `<label>${label} <select name="${name}"><option value="">All</option>${values.map((v) => `<option value="${html(v)}"${params.get(name) === v ? " selected" : ""}>${html(words(v))}</option>`).join("")}</select></label>` : "";
    const apiQuery = `${origin}${commonsApi}/observations?filters=${encodeURIComponent(JSON.stringify(filters))}&size=1000`;
    const strata = (r: Record<string, unknown>) => [r.sex, r.race, r.age, r.other].filter(Boolean).map((v) => html(String(v))).join(" · ");
    const showStrata = rows.some((r) => r.sex || r.race || r.age || r.other);
    const filingLink = (source: string) => commonsApi + irsFilingsRoute + (source.startsWith("pdf-") ? "?return_id=" : "?object_id=") + encodeURIComponent(source);
    const showFacilities = Boolean(facilityCounty) && facilityReviewed;
    // The reviewed facilities in the chosen county that a row's return lists, with the city as filed.
    const facilities = (r: Record<string, unknown>) => (irsFilings.find((filing) => filing.return_id === r.other)?.facilities ?? [])
      .filter((facility) => facility.county_fips === facilityCounty)
      .map((facility) => html(`${facility.name}, ${facility.city.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase())}`)).join("<br>");
    const table = rows.length ? `<div class="table-scroll"><table class="data-table">
      <thead><tr><th scope="col">${labels.place}</th><th scope="col">${labels.county}</th>${showFacilities ? `<th scope="col">Reviewed facility in ${html(countyLabel(facilityCounty!))} County</th>` : ""}<th scope="col">${periodLabel}</th>${showStrata ? `<th scope="col">${labels.group}</th>` : ""}<th scope="col" class="num">${labels.value}</th><th scope="col" class="num">Interval</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row">${html(String(r.geo_name))}</th><td>${html(String(r.county ?? ""))}</td>${showFacilities ? `<td>${facilities(r)}</td>` : ""}<td>${html(String(r.period || ""))}</td>${showStrata ? `<td>${isIrs ? `<a href="${filingLink(String(r.other))}">${strata(r)}</a>` : strata(r)}</td>` : ""}<td class="num">${r.suppressed ? "Suppressed" : html(fmtMeasure(r.value, measure.unit))}</td><td class="num">${typeof r.low === "number" ? html(fmt(r.low)) + "–" + (typeof r.high === "number" ? html(fmt(r.high)) : "") : ""}</td></tr>`).join("")}</tbody>
    </table></div>` : facilityReviewed ? "<p>No values match these filters.</p>" : "";
    const pages = Math.ceil(result.total / 100);
    const pager = pages > 1 ? `<p class="data-pager">${page > 1 ? `<a href="?${new URLSearchParams([...params.entries()].filter(([k]) => k !== "page").concat([["page", String(page - 1)]]))}">Previous</a> · ` : ""}Page ${page} of ${pages}${page < pages ? ` · <a href="?${new URLSearchParams([...params.entries()].filter(([k]) => k !== "page").concat([["page", String(page + 1)]]))}">Next</a>` : ""}</p>` : "";
    return {
      status: 200, title: measure.label,
      content: `<p class="record-kind"><a href="${commonsPath}">Data commons</a> · <a href="${html(regionalDataPath(measure.dataset_id))}">${html(measure.dataset_title)}</a></p>
      <h1>${html(measure.label)}</h1>
      <p class="lede">${html([measure.unit, measure.topic].filter(Boolean).join(" · "))}${measure.period_start ? ` · ${release ? "BRFSS survey year " : ""}${html(span(measure.period_start, measure.period_end))}` : ""} · ${measure.n.toLocaleString("en-US")} values</p>
      ${result.total === 0 && places2025Datasets.has(measure.dataset_id) ? placesCoverageNote : ""}
      <form class="data-filters" method="get" action="${commonsPath}">
        <input type="hidden" name="measure" value="${html(measure.id)}">
        <fieldset><legend>${isIrs ? "Mailing counties" : "Counties"}</legend>${countyChoices.map((c) => `<label class="check"><input type="checkbox" name="county" value="${c}"${params.getAll("county").includes(c) ? " checked" : ""}> ${c}</label>`).join("")}</fieldset>
        ${isIrs && reviewedFacilityCounties.length ? `<label>Verified facility county <select name="facility_county" aria-describedby="facility-county-note"><option value="">All</option>${reviewedFacilityCounties.map((c) => `<option value="${c.fips}"${facilityCounty === c.fips ? ' selected' : ''}>${html(c.name)}</option>`).join("")}</select></label>
        <p class="muted filter-note" id="facility-county-note">Verified facility county finds filing organizations whose return lists a reviewed facility in that county. Their mailing county can differ: Gloucester returns organizations that mail from Philadelphia and Cumberland. Amounts cover the whole filing organization, not the facility or the county. Reviewed facilities are a subset of the sites each return lists, and only ${html(reviewedFacilityCounties.map((c) => c.name).join(", "))} ${reviewedFacilityCounties.length === 1 ? "has" : "have"} been reviewed.</p>` : ""}
        ${select("geo_type", "Geography", geoTypes, (v) => geoLabels[v] ?? v)}
        ${select("geo_id", "Filing organization", [...filingNames.keys()], (id) => filingNames.get(id) ?? id)}
        ${isIrs ? select("fiscal_end_year", "Fiscal year end", [...(periods ?? [])].reverse())
          : `${select("period", periodLabel, periods ?? [])}${select("sex", "Sex", sexes ?? [])}${select("race", "Race or ethnicity", races ?? [])}${select("age", "Age", ages ?? [])}${select("other", labels === defaultColumnLabels ? "Other group" : labels.group, others ?? [])}`}
        <label>Order <select name="sort"><option value="">By place</option><option value="value"${params.get("sort") === "value" ? " selected" : ""}>Highest value first</option></select></label>
        <button class="button primary" type="submit">Show values</button>
      </form>
      ${facilityReviewed ? "" : `<p class="data-notice" role="status">${html(facilityCountyNotReviewed(facilityCounty!))}</p>`}
      <p>${result.total.toLocaleString("en-US")}${result.total_is_lower_bound ? "+" : ""} values. <a href="${html(apiQuery)}&format=csv">Download CSV</a> · <a href="${html(apiQuery)}">JSON</a></p>
      ${releaseNote}
      ${chart(rows, measure.unit)}
      ${table}${pager}
      ${isIrs ? `<details class="use-snippet"><summary>IRS source fields</summary><p>${html(measure.source_field)}</p></details>` : ""}
      <details class="use-snippet"><summary>The same query through the API</summary><pre><code>curl -s ${html(JSON.stringify(apiQuery))}</code></pre></details>
      ${sourceNote(result.sources)}`,
    };
  }
  if (datasetId) {
    const [dataset] = (await datasets(db)).filter((d) => d.id === datasetId && d.kind === "places");
    if (!dataset) return { status: 404, title: "Dataset not found", content: `<p>That dataset has no sites in the data commons. <a href="${commonsPath}">See the datasets</a>.</p>` };
    const content: unknown[] = [{ op: "=", content: { field: "dataset_id", value: dataset.id } }];
    const counties = params.getAll("county").filter((c) => Object.values(countyNames).includes(c));
    if (counties.length) content.push({ op: "in", content: { field: "county", value: counties } });
    const page = Math.max(1, Math.min(500, Number(params.get("page")) || 1));
    const result = await query(db, "places", { filters: { op: "and", content }, sort: ["name:asc"], size: 100, from: (page - 1) * 100, facets: ["category"] });
    const rows = result.places ?? [];
    const apiQuery = `${origin}${commonsApi}/places?filters=${encodeURIComponent(JSON.stringify({ op: "and", content }))}&size=1000`;
    const pages = Math.ceil(result.total / 100);
    return {
      status: 200, title: dataset.title,
      content: `<p class="record-kind"><a href="${commonsPath}">Data commons</a> · <a href="${html(regionalDataPath(dataset.id))}">About this dataset</a></p>
      <h1>${html(dataset.title)}</h1>
      <form class="data-filters" method="get" action="${commonsPath}"><input type="hidden" name="places" value="${html(dataset.id)}">
        <fieldset><legend>Counties</legend>${Object.values(countyNames).map((c) => `<label class="check"><input type="checkbox" name="county" value="${c}"${params.getAll("county").includes(c) ? " checked" : ""}> ${c}</label>`).join("")}</fieldset>
        <button class="button primary" type="submit">Show sites</button></form>
      <p>${result.total.toLocaleString("en-US")} sites. <a href="${html(apiQuery)}&format=csv">Download CSV</a> · <a href="${html(apiQuery)}">JSON</a></p>
      ${rows.length ? "" : "<p>No sites match these filters.</p>"}
      <div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Name</th><th scope="col">Category</th><th scope="col">Address</th><th scope="col">County</th><th scope="col">Date</th><th scope="col">Details</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row">${html(String(r.name))}</th><td>${html(String(r.category || ""))}</td><td>${html([r.address, r.city, r.zip].filter(Boolean).join(", "))}</td><td>${html(String(r.county))}</td><td>${html(String(r.date || ""))}</td><td>${Object.entries(r.attributes as Record<string, string>).map(([k, v]) => `${html(k)}: ${/^https?:\/\//.test(v) ? externalLink(v, v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)) || html(v) : html(v)}`).join("<br>")}</td></tr>`).join("")}</tbody></table></div>
      ${pages > 1 ? `<p class="data-pager">Page ${page} of ${pages}${page < pages ? ` · <a href="?${new URLSearchParams([...params.entries()].filter(([k]) => k !== "page").concat([["page", String(page + 1)]]))}">Next</a>` : ""}</p>` : ""}
      ${sourceNote(result.sources.length ? result.sources : [dataset])}`,
    };
  }
  const q = params.get("q") ?? "";
  const topic = params.get("topic") ?? "";
  const geoType = params.get("geo_type") ?? "";
  const datasetFilter = params.get("dataset") ?? "";
  const measuresPage = Math.max(1, Math.min(26, Number.parseInt(params.get("measures_page") ?? "", 10) || 1));
  const [list, found, topics] = await Promise.all([
    datasets(db),
    findMeasures(db, { q, topic: topic || undefined, geo_type: geoType || undefined, dataset_id: datasetFilter || undefined, size: 200, from: (measuresPage - 1) * 200 }),
    all<{ topic: string; n: number }>(db, "SELECT topic,count(*) AS n FROM measures WHERE topic<>'' GROUP BY topic ORDER BY topic"),
  ]);
  const searched = Boolean(q || topic || geoType || datasetFilter);
  const measurePageUrl = (page: number) => {
    const link = new URLSearchParams(params);
    link.set("measures_page", String(page));
    return html("?" + link.toString());
  };
  const measuresPager = measuresPage > 1 || found.total > found.size
    ? `<p class="data-pager">${measuresPage > 1 ? `<a href="${measurePageUrl(measuresPage - 1)}">Previous measures</a> · ` : ""}Page ${measuresPage}${found.from + found.size < found.total && measuresPage < 26 ? ` · <a href="${measurePageUrl(measuresPage + 1)}">Next measures</a>` : ""}</p>` : "";
  return {
    status: 200, title: "Regional data commons",
    content: `<h1>Regional data commons</h1>
      <p class="lede">One place to query the values inside the regional datasets: health measures, population, overdose, infectious disease and sites, for counties, tracts, ZIP codes and more across the nine-county Delaware Valley. Values come straight from each publisher, reformatted and never changed, with its citation and notice.</p>
      ${list.some((d) => places2025Datasets.has(d.id)) ? placesCoverageNote : ""}
      <form class="data-filters" method="get" action="${commonsPath}" role="search">
        <label>Find a measure <input type="search" name="q" value="${html(q)}" placeholder="diabetes, poverty, overdose"></label>
        <label>Topic <select name="topic"><option value="">All topics</option>${topics.map((t) => `<option${t.topic === topic ? " selected" : ""}>${html(t.topic)}</option>`).join("")}</select></label>
        <label>Geography <select name="geo_type"><option value="">Any</option>${Object.entries(geoLabels).map(([k, v]) => `<option value="${k}"${k === geoType ? " selected" : ""}>${v}</option>`).join("")}</select></label>
        ${datasetFilter ? `<input type="hidden" name="dataset" value="${html(datasetFilter)}">` : ""}
        <button class="button primary" type="submit">Find measures</button>
      </form>
      <h2>${searched ? `${found.total.toLocaleString("en-US")} measures` : "Measures"}</h2>
      <ul class="plain-list data-measures">${found.measures.map((m) => `<li><a href="${commonsPath}?measure=${encodeURIComponent(m.id)}">${html(m.label)}</a> <span class="muted">${html(m.dataset_title)}${placesReleases[m.dataset_id] && !m.dataset_title.includes(placesReleases[m.dataset_id] + " release") ? ` · CDC release ${placesReleases[m.dataset_id]}` : ""} · ${m.geo_types.map((g) => geoLabels[g] ?? g).join(", ")}${m.period_start ? ` · ${placesReleases[m.dataset_id] ? "BRFSS survey year " : ""}${html(span(m.period_start, m.period_end))}` : ""}</span></li>`).join("")}</ul>
      ${measuresPager}
      <h2>Datasets</h2>
      <ul class="plain-list">${list.map((d) => `<li>${d.kind === "places" ? `<a href="${commonsPath}?places=${encodeURIComponent(d.id)}">${html(d.title)}</a>` : `<a href="${commonsPath}?dataset=${encodeURIComponent(d.id)}">${html(d.title)}</a>`} <span class="muted">${html(d.publisher)} · ${d.row_count.toLocaleString("en-US")} ${d.kind === "places" ? "sites" : "values"} · <a href="${html(regionalDataPath(d.id))}">about</a></span></li>`).join("")}</ul>
      <section id="api" class="record-section"><h2>API</h2>
        <p>The same data is available as JSON or CSV at <code>${html(origin + commonsApi)}</code>, with filters in the style of the NCI Genomic Data Commons. Start with <a href="${commonsApi}/_mapping">the field mapping</a>, find a measure at <a href="${commonsApi}/measures?q=sleep">/measures</a>, then query values:</p>
        <pre><code>${html(`curl -s -X POST ${origin}${commonsApi}/observations \\
  -H 'content-type: application/json' \\
  -d '${JSON.stringify(observationsExample)}'`)}</code></pre>
        <p>AI agents can use the same queries through the MCP tools <code>find_measures</code>, <code>query_data</code> and <code>query_places</code> at <a href="/discover/connect">${html(origin)}/mcp</a>.</p>
      </section>`,
  };
}

/** /discover/data */
export async function serveCommonsPage(request: Request, env: CommonsEnv, origin: string, nonce?: string, nav: DirectoryNav = {}): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const url = new URL(request.url);
  let status = 200, title = "Regional data commons", content = "";
  try {
    if (!env.VALLEY_DATA_DB) throw new Error("unavailable");
    ({ status, title, content } = await explorer(env.VALLEY_DATA_DB, url, origin));
  } catch (error) {
    status = error instanceof QueryError ? 400 : 503;
    content = `<h1>Regional data commons</h1><p>${error instanceof QueryError ? html(error.message) : "The data commons is not available right now. Try again shortly."}</p>`;
  }
  const body = renderDirectoryPage(
    { kind: "research", title, summary: "Query the values in the Delaware Valley's regional public datasets in one place: health measures, population, overdose, infectious disease and sites, with each publisher's citation.", path: commonsPath, canonical: url.search ? undefined : commonsPath, robots: url.search ? "noindex, follow" : undefined, content: `<article class="frame page data-page">${content}</article>` },
    directoryCatalog, origin, nonce, nav,
  );
  return new Response(method === "HEAD" ? null : body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 ? "public, max-age=300" : "no-store" } });
}

export { compile };
