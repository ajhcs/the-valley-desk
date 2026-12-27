import { dialysisSites, opioidTreatmentSites, phillyFoodSites, regionalFoodSites, serviceSiteIds, siteTitles } from "./service-sites";
import { stateListHospital } from "./state-hospital-lists";
import { footnoteText, patientGroup } from "./hospital-quality-words";
import type { PriceBucket, PriceContext } from "./hospital-price-store";
import { databaseOverloaded, dataFault, type CommonsTrace, type DataFault } from "./commons-telemetry";
import { publishedCounty, publishedObservations, snapshotHeaders, snapshotPage } from "./commons-published-fallback";
import { commonsVersion } from "./commons-version";
import { cachedProjection, ProjectionTimeout, type ProjectionCache } from "../ingest/public-projection-cache";
import { DirectoryQueryError } from "../ingest/public-directory-reads";
import { compile, countyCode, countyFull, countyFullByName, countyLabel, countyNames, datasetCountyNames, fields, limits, opensWithoutFilters, operators, plan, present, queryFields, queryLinks, observationKey, QueryError, readRequest, targets, toCsv, type Entity, type QueryRequest } from "./commons-query";
import { openApiPath } from "../ingest/public-directory-openapi";
import { renderDirectoryPage, type DirectoryNav } from "../ingest/public-directory-page";
import { noProjects } from "../ingest/public-directory-data";
import { externalLink, html, partialDate } from "../ingest/public-directory-ui";
import { countyMap, distributionStrips, siteMap, sitePosition, sparkline, trendChart, type Spread } from "./commons-charts";
import { comparisonView } from "./commons-comparisons";
import { recordsView } from "./commons-records-view";
import { hospitalPricesApi, hospitalPricesView, priceRowAddress } from "./commons-hospital-prices";
import { hospitalRateSchedulesView, publishedRateSchedules, rateSchedulesRoute, rateSchedulesView } from "./commons-rate-schedules";
import type { DirectoryContext } from "./coverage-institutions";
import { startDestination } from "./commons-start";
import { commonsNavigation } from "./commons-nav";
import { editionLinks, relatedLinks } from "./commons-edition-links";
import { researchActivityEnabled, researchActivityView } from "./commons-research";
import { coverageApi, coverageView } from "./commons-coverage";
import { hospitalCoverageApi, hospitalCoverageView } from "./commons-hospital-coverage";
import { hospitalIndexView, hospitalReportingView } from "./commons-hospitals";
import { hospitalCompareView, hospitalDirectoryCsv, hospitalDirectoryView, hospitalProfileView } from "./commons-hospital-directory";
import { program340bView } from "./commons-340b-view";
import { codePanelPage, codesView, drugPricesPage, drugPricesView } from "./commons-drug-prices";
import { filingIndexEnabled, serveFilingIndex } from "./commons-filing-index";
import { hospitalTab } from "./commons-hospital-nav";
import { historyApi, historyMapping, historyRoute } from "./commons-history";
import { codeMeaningsApi, codeMeaningsMapping, isCodeMeaningRoute } from "./code-meanings";
import { countyParam, isUnifiedRoute, unifiedApi, unifiedMapping } from "./commons-unified";
import { historyView } from "./commons-history-view";
import { infectionView } from "./commons-infections";
import { cmsMetrics, costReportCredit, costReportReviews, financeView, hospitalFinancesApi, incomeOmission } from "./commons-finance";
import { drawingData, drawingsRoute } from "./commons-drawings";
import { neighborhoodsView } from "./drawing-boundaries";
import { institutionsApi, institutionsMapping, institutionsRoute } from "./commons-hospital-identity";
import { reportingUnit, respiratoryAreas, waterSites, adjustment, displayUnit, earlierPlaces, estimateParts, modelEstimate, observationPeriod, placesConfidence, isPlacesDataset, placesInterval, placesReleases, rankingMeta, rankingsForYear, scaleValue, unitWithEstimate } from "./commons-units";
import { measureCatalog } from "./commons-catalog";
import { lookAlike, mergeTopics, topicGroup, topicLine, topicWords } from "./commons-topics";
import { readmissionSourceView } from "./commons-hospital-comparison";
import { explorerData, explorerView } from "./commons-explorer";
import { cacheKey, defaultCache, forCache, fromCache, type CacheStore } from "../ingest/public-directory-cache";
import { comparableCountyPeriod, countyComparison, countyComparisonGroups, measureAddress, measureViews, measureDownloads, explorerReturn } from "./commons-measure-comparison";
import { missingReviewedSchema, reviewedRecords, reviewedRecordsMapping, reviewSources, reviewedRecordColumns } from "./commons-records";
import { regionalDataPath } from "../ingest/regional-data-contract";
import { asPublished, datasetProvenanceUrl, disclosure, measureDescription, provenance, provenanceParameters, provenanceUrl, withheldFor } from "./commons-provenance";
import { check, costReportMargin, geographyStatus, measureProfile, seriesPeriods } from "./commons-validity";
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
  fields: ["geo_name", "period", "value", "low", "high", "unit", "value_status"],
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

type ReadStatement = { all<T>(): Promise<{ results: T[]; success?: boolean; error?: string; meta?: { rows_read?: number; duration?: number } }> };
type Statement = ReadStatement & { bind(...args: unknown[]): ReadStatement };
export type CommonsDb = {
  prepare(sql: string): Statement;
  projections?: ProjectionCache;
  prices?: PriceContext;
  trace?: Pick<CommonsTrace, "coverageUnit">;
};
type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };
export type CommonsEnv = DirectoryContext & {
  CF_VERSION_METADATA?: { id?: string };
  BUILD_SHA?: string;
  DIRECTORY_PUBLIC_ENABLED?: string;
  COMMONS_GRAPHICS_PAUSED?: string;
  VALLEY_DATA_DB?: CommonsDb;
  FILING_CHECKS?: PriceContext["filingChecks"];
  VALLEY_PRICE_BUCKET?: PriceBucket;
  VALLEY_PRICE_GROUP_RELEASE?: string;
  VALLEY_PRICE_COLUMN_RELEASE?: string;
  VALLEY_FILING_INDEX_RELEASE?: string;
  DATA_RATE_LIMITER?: Limiter;
};

export type DatasetRow = { id: string; title: string; publisher: string; source_url: string; license: string | null; citation: string; notice: string; kind: Entity; loaded: string; source_updated: string | null; row_count: number };
export type MeasureRow = { id: string; dataset_id: string; label: string; unit: string; topic: string; source_field: string; geo_types: string; period_start: string | null; period_end: string | null; n: number };

// Only errors actually returned by the data binding qualify. A similar error
// message from a renderer, query parser or other service is not a D1 failure.
const interruptedReads = new WeakSet<Error>();
const temporary = (fault: DataFault) => fault === "overloaded_queue" || fault === "overloaded_resources" || fault === "timeout";

async function all<T>(db: CommonsDb, sql: string, ...args: unknown[]): Promise<T[]> {
  const statement = db.prepare(sql);
  return (await (args.length ? statement.bind(...args) : statement).all<T>()).results;
}

export { observeCommons } from "./commons-telemetry";
export { commonsVersion };
export type CommonsCache = { trace?: CommonsTrace; store?: CacheStore; waitUntil?: (work: Promise<unknown>) => void };

function withProjections(db: CommonsDb, env: CommonsEnv, cache: CommonsCache, signal: AbortSignal): CommonsDb {
  const store = cache.store ?? defaultCache();
  const build = env.CF_VERSION_METADATA?.id;
  const { trace, waitUntil } = cache;
  let waitedForImport = false;
  let blocked: unknown;
  function measure(stmt: ReadStatement, sql: string): ReadStatement {
    async function attempt<T>() {
      // A cache miss, compatibility path or delayed import retry must not
      // issue another read after this request has already hit overload.
      if (blocked) {
        if (trace) trace.dataSkipped = (trace.dataSkipped ?? 0) + 1;
        throw blocked;
      }
      if (trace) { trace.dataQueries++; trace.dataWaiting++; }
      const start = Date.now();
      let ran = 0;
      try {
        const result = await stmt.all<T>();
        if (trace) {
          trace.dataResults = (trace.dataResults ?? 0) + 1;
          const rows = result.meta?.rows_read;
          if (typeof rows === "number") {
            trace.dataMeasured = (trace.dataMeasured ?? 0) + 1;
            trace.dataRowsRead += rows;
            if (rows >= 5000) trace.dataLargeReads = (trace.dataLargeReads ?? 0) + 1;
          }
        }
        ran = result.meta?.duration ?? 0;
        if (result.success === false) throw Error(result.error || "Commons query unavailable");
        return result;
      } catch (error) {
        const fault = dataFault(error);
        if (databaseOverloaded(fault)) blocked = error;
        if (error instanceof Error && temporary(fault)) interruptedReads.add(error);
        if (trace) {
          trace.dataFailures++;
          trace.dataFaults[fault] = (trace.dataFaults[fault] ?? 0) + 1;
        }
        throw error;
      } finally {
        const waited = Date.now() - start;
        if (trace) trace.dataWaiting--;
        if (trace && waited > trace.dataSlowestMs) {
          trace.dataSlowestMs = waited;
          trace.dataSlowestRunMs = Math.round(ran);
        }
      }
    }
    return { async all<T>() {
      try {
        return await attempt<T>();
      } catch (error) {
        // D1 handles ordinary transient retries. An import can briefly reject even a
        // source-visibility check. Wait once for that specific condition, without
        // increasing the queue on an overloaded database or using an old response.
        if (waitedForImport || dataFault(error) !== "import_running" ||
            !/^\s*SELECT\b/i.test(sql) || sql.includes(";")) throw error;
        waitedForImport = true;
        if (trace) trace.dataImportRetries = 1;
        await new Promise(resolve => setTimeout(resolve, 200 + Math.floor(Math.random() * 200)));
        try {
          return await attempt<T>();
        } catch (retryError) {
          if (dataFault(retryError) === "import_running") blocked = retryError;
          throw retryError;
        }
      }
    } };
  }
  return {
    trace,
    prepare(sql) {
      const stmt = db.prepare(sql);
      return { ...measure(stmt, sql), bind: (...args) => measure(stmt.bind(...args), sql) };
    },
    projections: store && build ? {
      store, build, directoryDb: db, signal, waitUntil,
      // A failed shared read affects each caller, but only one issued the D1 statement.
      sharedFailure(fault) {
        if (trace && (!trace.sharedProjectionFault || databaseOverloaded(fault))) trace.sharedProjectionFault = fault;
      },
    } : db.projections,
    prices: { store, filingChecks: env.FILING_CHECKS, bucket: env.VALLEY_PRICE_BUCKET, groupRelease: env.VALLEY_PRICE_GROUP_RELEASE, columnRelease: env.VALLEY_PRICE_COLUMN_RELEASE, waitUntil, trace },
  };
}

/** Serves a response from the edge cache while the commons version is unchanged, and builds it otherwise. */
async function cachedCommons(request: Request, db: CommonsDb, build: string, variant: string, cache: CommonsCache, nonce: string | undefined, make: () => Promise<Response>, extra = "") {
  const store = cache.store ?? defaultCache();
  const version = store && request.method.toUpperCase() === "GET" ? await commonsVersion(db, build, extra) : undefined;
  if (!store || !version) return make();
  const key = cacheKey(request, version, variant);
  const hit = await store.match(key).catch(() => undefined);
  if (hit) return fromCache(hit, nonce);
  const response = await make();
  if (response.status === 200) {
    const saving = forCache(response, nonce).then((copy) => store.put(key, copy)).catch(() => undefined);
    if (cache.waitUntil) cache.waitUntil(saving); else await saving;
  }
  return response;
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

function retryAfter(response: Response, seconds: number) {
  response.headers.set("retry-after", String(seconds));
  response.headers.append("access-control-expose-headers", "retry-after");
  return response;
}

export async function datasets(db: CommonsDb): Promise<DatasetRow[]> {
  return all<DatasetRow>(db, `SELECT id,title,publisher,source_url,license,citation,notice,kind,loaded,source_updated,row_count FROM datasets ORDER BY ${releaseOrder("title")},title`);
}

/** Find measures by words, topic, dataset, geography level or county. */
export async function findMeasures(db: CommonsDb, options: { q?: string; topic?: string; dataset_id?: string; geo_type?: string; counties?: readonly string[]; period?: string; rankLabel?: boolean; size?: number; from?: number; catalog?: boolean }) {
  const where: string[] = [];
  const args: unknown[] = [];
  const subject = (options.q ?? "").toLowerCase();
  const words = (subject.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
  if (!options.rankLabel && subject.trim() && !words.length) where.push("0");
  for (const word of words) {
    if (options.rankLabel) {
      where.push("(lower(m.label) LIKE ? OR lower(d.title) LIKE ? OR lower(m.topic) LIKE ?)");
      args.push(`%${word}%`, `%${word}%`, `%${word}%`);
    } else if (/^[a-z0-9]$/.test(word)) {
      // Match the C in "hepatitis C", never the c in "cases". Pad both ends for edge tokens.
      where.push("lower(' ' || m.label || ' ' || d.title || ' ' || m.topic || ' ') GLOB ?");
      args.push(`*[^a-z0-9]${word}[^a-z0-9]*`);
    } else {
      where.push("(instr(lower(m.label), ?) OR instr(lower(d.title), ?) OR instr(lower(m.topic), ?))");
      args.push(word, word, word);
    }
  }
  if (options.dataset_id) { where.push("m.dataset_id=?"); args.push(options.dataset_id); }
  if (options.geo_type) { where.push("EXISTS(SELECT 1 FROM json_each(m.geo_types) WHERE value=?)"); args.push(options.geo_type); }
  // Each probe uses (measure_id,county_fips,period). A comparison needs rows for each named county.
  const requested = options.counties ?? [];
  const coverage = requested.length ? requested.map((county) => [county]) : options.period ? [Object.keys(countyNames)] : [];
  // CHR snapshot rows have a blank period key. Match a documented single
  // year at search time without assigning a synthetic period to observations.
  const snapshots = options.rankLabel && options.period ? rankingsForYear(options.period) : [];
  const periodKey = snapshots.length
    ? "CASE WHEN coalesce(m.period_start,'')='' AND coalesce(m.period_end,'')='' AND m.id IN (SELECT value FROM json_each(?)) THEN '' ELSE ? END"
    : "?";
  for (const group of coverage) {
    where.push(`EXISTS(SELECT 1 FROM observations o WHERE o.measure_id=m.id AND o.county_fips IN (${group.map(() => "?").join(",")})${options.period ? " AND o.period=" + periodKey : ""})`);
    args.push(...group);
    if (snapshots.length) args.push(JSON.stringify(snapshots));
    if (options.period) args.push(options.period);
  }
  // The topic plot keeps the other filters so each link opens the count shown.
  const topicWhere = [...where, "m.topic<>''"];
  const topicArgs = [...args];
  // One short topic list: a topic stands for every publisher word grouped under it.
  if (options.topic) {
    const words = topicWords(options.topic);
    where.push(`m.topic COLLATE NOCASE IN (${words.map(() => "?").join(",")})`);
    args.push(...words);
  }
  const size = Math.min(Math.max(options.size ?? 50, 1), 200);
  // The ranked search window is bounded. Catalog and API offsets must reach the last measure.
  const from = Math.min(Math.max(options.from ?? 0, 0), options.rankLabel ? 5000 : Number.MAX_SAFE_INTEGER);
  const filter = where.length ? " WHERE " + where.join(" AND ") : "";
  const rankWords = options.rankLabel ? words : [];
  const rank = rankWords.length ? rankWords.map(() => "(lower(m.label) LIKE ?)").join(" + ") + " DESC," : "";
  // Search pages count a PLACES measure and its earlier releases once. The
  // geography, measure key, adjustment, label and unit must all agree. Ranking
  // groups before paging keeps every release on its measure's page.
  const group = `CASE WHEN m.dataset_id IN (${Object.keys(placesReleases).map((id) => `'${id}'`).join(",")})
    THEN json_array('PLACES',m.geo_types,m.label,m.unit,substr(m.id,instr(m.id,'/')))
    ELSE json_array(d.title,m.label,m.id) END`;
  const data = `FROM measures m JOIN datasets d ON d.id=m.dataset_id${filter}`;
  const search = `WITH ranked AS (
    SELECT m.id,dense_rank() OVER (ORDER BY (m.geo_types LIKE '%"county"%') DESC,
      (m.geo_types LIKE '%"tract"%') DESC,${rank}${group}) AS position ${data}
    ) SELECT m.*,d.title AS dataset_title,d.notice,d.citation,r.position
    FROM ranked r JOIN measures m ON m.id=r.id JOIN datasets d ON d.id=m.dataset_id
    WHERE r.position>? AND r.position<=? ORDER BY r.position,m.id`;
  const [rows, total, topics] = await Promise.all([
    all<MeasureRow & { dataset_title: string; position?: number; notice?: string; citation?: string }>(db,
      options.rankLabel ? search : `SELECT m.*,d.title AS dataset_title ${data} ORDER BY ${releaseOrder("d.title")},d.title,d.id,m.label,m.id LIMIT ? OFFSET ?`,
      ...rankWords.map((word) => `%${word}%`), ...args, ...(options.rankLabel ? [from, from + size] : [size, from])),
    all<{ n: number; lines: number | null; earlier: number | null }>(db, `SELECT count(${options.rankLabel ? "DISTINCT " + group : "*"}) AS n,
      sum(m.dataset_id=?) AS lines,sum(m.dataset_id IN (${earlierPlaces.map(() => "?").join(",") || "''"})) AS earlier ${data}`, irsDatasetId, ...earlierPlaces, ...args),
    options.catalog && (options.q || options.geo_type || options.dataset_id)
      ? all<{ topic: string; n: number }>(db, `SELECT min(m.topic) AS topic,count(*) AS n FROM measures m JOIN datasets d ON d.id=m.dataset_id WHERE ${topicWhere.join(" AND ")} GROUP BY m.topic COLLATE NOCASE`, ...topicArgs).then(mergeTopics)
      : undefined,
  ]);
  // Resolve the editions once per page. The ranked HTML list shows no bounds.
  const intervalDatasets = options.rankLabel ? [] : [...new Set(rows.map(m => m.dataset_id).filter(isPlacesDataset))];
  const releases = await currentReleases(db, intervalDatasets);
  // Tax form lines and earlier PLACES releases are counted apart from the measures a reader looks for.
  const apart = { tax_form_lines: total[0]?.lines ?? 0, earlier_places_releases: total[0]?.earlier ?? 0 };
  return { total: total[0]?.n ?? 0, from, size, ...(options.catalog ? { apart } : {}), ...(topics ? { topics } : {}), measures: rows.map((m) => ({
    ...m, topic_group: topicGroup(m.topic), geo_types: JSON.parse(m.geo_types) as string[],
    uncertainty: placesInterval(m.dataset_id, m.id, m.unit, releases.get(m.dataset_id)),
    ...(options.rankLabel && options.period && { searchPeriod: !m.period_start && !m.period_end && snapshots.includes(m.id) ? "" : options.period }),
  })) };
}

type SourceRelease = { id: string; edition: string | null; loaded: string; recorded_by: string };
type CurrentRelease = SourceRelease & { series: string | null };

export type QueryResult = {
  distinct_water_systems?: number;
  lead_sampling_period_end?: { before_2023: number; since_2023: number; unknown: number };
  total: number; total_is_lower_bound?: true; from: number; size: number; facets_skipped?: string;
  observations?: Record<string, unknown>[]; places?: Record<string, unknown>[];
  facets?: Record<string, { key: string; n: number }[]>;
  facets_truncated?: string[];
  sources: (DatasetRow & { page: string; provenance: string; release?: SourceRelease; uncertainty?: typeof placesConfidence & { measure_ids: string[] } })[];
};

type Releases = Awaited<ReturnType<typeof currentReleases>>;

// Reuse D1's JSON expansion for large pages and multi-dataset source lookups.
function sourceIds(values: string[]) {
  return values.length > 40
    ? { sql: "SELECT value FROM json_each(?)", args: [JSON.stringify(values)] }
    : { sql: values.map(() => "?").join(","), args: values };
}

/** The datasets behind a query's rows, with their releases in force. */
async function querySources(db: CommonsDb, request: QueryRequest, ids: string[]): Promise<[DatasetRow[], Releases]> {
  const page = sourceIds(ids);
  const columns = "SELECT id,title,publisher,source_url,license,citation,notice,loaded,source_updated FROM datasets WHERE ";
  if (ids.length) return Promise.all([all<DatasetRow>(db, `${columns}id IN (${page.sql})`, ...page.args), currentReleases(db, ids)]);
  // With no rows to name the datasets, the sources are the ones the request names, so their notices still reach the reader.
  const named = targets(request.filters);
  if (!named.datasets.length && !named.measures.length) return [[], new Map()];
  const datasets = sourceIds(named.datasets), measures = sourceIds(named.measures);
  const sources = await all<DatasetRow>(db, columns + [named.datasets.length ? `id IN (${datasets.sql})` : "", named.measures.length ? `id IN (SELECT dataset_id FROM measures WHERE id IN (${measures.sql}))` : ""].filter(Boolean).join(" OR ") + " ORDER BY id", ...datasets.args, ...measures.args);
  // An empty page has no limits to label. Keep the release notice without re-reading dataset revisions.
  return [sources, await currentReleases(db, sources.map((s) => s.id), false)];
}

const irsFilerByReturn = new Map(irsFilings.map((filing) => [filing.return_id, "filing-organization:" + filing.ein]));

/** One tax return belongs to one filer. Naming the filer lets the primary key find its values; the return alone reads the whole dataset. */
export function nameFiler(entity: Entity, request: QueryRequest): QueryRequest {
  type Node = { op?: string; content?: unknown };
  const top = request.filters as Node | undefined;
  if (entity !== "observations" || top?.op !== "and" || !Array.isArray(top.content)) return request;
  const { datasets } = targets(top);
  if (datasets.length !== 1 || datasets[0] !== irsDatasetId) return request;
  const leaf = (top.content as Node[]).find((node) => (node?.op === "=" || node?.op === "in") && (node.content as { field?: string } | undefined)?.field === "other");
  // Validate the original tree before adding an optimization. A full predicate
  // budget is valid and can run without the inferred filer restriction.
  if (!leaf || compile(entity, top).leaves === limits.leaves) return request;
  const returns = [(leaf.content as { value: unknown }).value].flat();
  const filers = [...new Set(returns.map((id) => irsFilerByReturn.get(String(id))))];
  if (!filers.length || filers.length > 40 || filers.includes(undefined)) return request;
  return { ...request, filters: { op: "and", content: [...top.content, { op: "in", content: { field: "geo_id", value: filers } }] } };
}

/** Run a bounded observations or places query. `known` is the source of a page that has already read the only dataset it asks about. */
export async function query(db: CommonsDb, entity: Entity, request: QueryRequest, known?: [DatasetRow[], Releases]): Promise<QueryResult> {
  const planned = plan(entity, nameFiler(entity, request));
  const [rows, count] = await Promise.all([
    all<Record<string, unknown>>(db, planned.page.sql, ...planned.page.args),
    all<{ n: number }>(db, planned.count.sql, ...planned.count.args),
  ]);
  const total = count[0]?.n ?? 0;
  // Facets read every matching row, so they wait until the count shows the match is bounded.
  const faceted = planned.facets.length > 0 && total <= limits.count;
  const facets = faceted ? await Promise.all(planned.facets.map((f) => all<{ key: string; n: number }>(db, f.sql, ...f.args))) : [];
  // One extra group distinguishes a complete set of 50 from a longer distribution.
  const truncated = facets.flatMap((groups, i) => groups.length > limits.facetBuckets ? [planned.facets[i]!.field] : []);
  const ids = [...new Set(rows.map((r) => r.dataset_id as string))];
  const [sources, released] = known ?? await querySources(db, request, ids);
  // Preserve projection and CSV columns. One source can contain measures
  // with different kinds of limits, so name only the applicable IDs on this page.
  const intervals = new Map<string, Set<string>>();
  if (entity === "observations" && ids.some(isPlacesDataset)) {
    for (const row of rows) {
      const { dataset_id, measure_id, unit } = row;
      if (typeof dataset_id !== "string" || typeof measure_id !== "string" || typeof unit !== "string") continue;
      const matches = intervals.get(dataset_id) ?? new Set<string>();
      if (matches.has(measure_id) || !placesInterval(dataset_id, measure_id, unit, released.get(dataset_id))) continue;
      matches.add(measure_id);
      intervals.set(dataset_id, matches);
    }
  }
  const placeTargets = entity === "places" ? targets(request.filters).datasets : [];
  let systems: number | undefined;
  let leadPeriods: QueryResult["lead_sampling_period_end"];
  if (placeTargets.length === 1 && placeTargets[0] === waterSites) {
    // Count over the exact selection, independent of the page or projected fields.
    const where = compile("places", request.filters);
    const [count] = await all<{ n: number; older: number; recent: number }>(db,
      `WITH systems AS (
        SELECT json_extract(p.attributes,'$."Federal system ID (PWSID)"') AS pwsid,
          max(substr(json_extract(p.attributes,'$."Lead, system tap 90th percentile (mg/L)"'),-10)) AS ending
        FROM places p WHERE ${where.sql} GROUP BY pwsid
      ) SELECT count(*) AS n, count(CASE WHEN date(ending)<'2023-01-01' THEN 1 END) AS older,
        count(CASE WHEN date(ending)>='2023-01-01' THEN 1 END) AS recent FROM systems WHERE pwsid IS NOT NULL`, ...where.args);
    if (count) {
      systems = count.n;
      leadPeriods = { before_2023: count.older, since_2023: count.recent, unknown: count.n - count.older - count.recent };
    }
  }
  return {
    total: Math.min(total, limits.count), total_is_lower_bound: total > limits.count || undefined,
    from: planned.from, size: planned.size,
    ...(systems !== undefined && { distinct_water_systems: systems, lead_sampling_period_end: leadPeriods }),
    [entity]: rows.map((row) => {
      const out = present(row);
      if (!request.fields?.length) {
        if (row.dataset_id === respiratoryAreas) out.health_service_area = /health service area (\d+)/i.exec(String(row.marks))?.[1] ?? null;
        if (row.dataset_id === waterSites) out.pwsid = (out.attributes as Record<string, string>)?.["Federal system ID (PWSID)"] ?? null;
      }
      return out;
    }),
    ...(faceted ? { facets: Object.fromEntries(planned.facets.map((f, i) => [
      f.field, facets[i]!.slice(0, limits.facetBuckets).map((b) => ({ key: f.field === "county" ? countyLabel(b.key) : b.key, n: b.n })),
    ])) } : {}),
    ...(truncated.length ? { facets_truncated: truncated } : {}),
    ...(planned.facets.length && !faceted ? { facets_skipped: `Facets are computed when ${limits.count.toLocaleString("en-US")} or fewer values match. Narrow the filters to see them.` } : {}),
    sources: sources.map((s) => ({
      ...s, reporting_unit: reportingUnit(s.id), page: regionalDataPath(s.id), provenance: datasetProvenanceUrl("", s.id),
      ...(released.has(s.id) ? { release: sourceRelease(released.get(s.id)!) } : {}),
      ...(intervals.has(s.id) ? { uncertainty: { ...placesConfidence, measure_ids: [...intervals.get(s.id)!].sort() } } : {}),
    })),
  };
}

function sourceRelease({ id, edition, loaded, recorded_by }: CurrentRelease): SourceRelease {
  return { id, edition, loaded, recorded_by };
}

/** Each dataset's release in force, once migration 0007 is applied. */
export async function currentReleases(db: CommonsDb, ids: string[], checkIntervals = true): Promise<Map<string, CurrentRelease>> {
  if (!ids.length) return new Map();
  try {
    const page = sourceIds(ids);
    // Only matched PLACES revisions can describe intervals. Keep the existing
    // release links for every dataset, even when the method is unknown.
    const series = checkIntervals && ids.some(isPlacesDataset)
      ? "CASE WHEN r.revision=(SELECT d.revision FROM datasets d WHERE d.id=r.dataset_id) AND r.id=r.dataset_id || '@' || r.revision THEN r.series END"
      : "NULL";
    const found = await all<CurrentRelease & { dataset_id: string }>(db,
      `SELECT r.dataset_id,r.id,r.edition,r.loaded,r.recorded_by,${series} AS series
       FROM commons_releases r WHERE r.status='current' AND r.dataset_id IN (${page.sql})`, ...page.args);
    return new Map(found.map(({ dataset_id, ...r }) => [dataset_id, { ...r, edition: r.edition || null }]));
  } catch (error) {
    if (/no such table: commons_releases/.test(String((error as Error)?.message ?? error))) return new Map();
    throw error;
  }
}

function mapping() {
  const describe = (entity: Entity) => Object.fromEntries(Object.entries(fields[entity]).map(([name, spec]) => [name, { type: spec.type, description: spec.description, ...(spec.sortable ? { sortable: true } : {}), ...(spec.facet ? { facet: true } : {}) }]));
  return {
    operators,
    limits,
    geographies: { page_size: 5000, continuation: "Pass next_from as from with the same type and county filters." },
    observations: { fields: describe("observations"), required: "An \"=\" or \"in\" condition on measure_id or dataset_id at the top level." },
    places: { fields: describe("places"), required: "An \"=\" or \"in\" condition on dataset_id at the top level." },
    records: reviewedRecordsMapping(),
    institutions: institutionsMapping,
    hospital_finances: {
      description: "The hospital finance comparison: one row per CMS cost-report value, with the report's county decision. county_flag is UNRESOLVED where no reviewed record confirms the county.",
      parameters: { cms_cohort: "all (default), reported for the selected measure in each 2022–24 release, or complete for all six measures on one report per release.", cms_metric: "Cost-report measure slug: " + [...cmsMetrics.keys()].join(", ") + ".", cms_county: "Optional facility county FIPS code (county takes a name or FIPS).", ccn: "Optional CMS Certification Number: one hospital's rows.", format: "json (default) or csv." },
    },
    hospital_prices: {
      description: "Hospital price transparency files (machine-readable standard charge files) for the region: the file directory, one file's summary, its billing codes, and the published rows for one exact code. Rows are the publisher's own cells. Each file links to its hospital card (/hospitals/{file id}) and its drug ratios (/drug-prices?file=).",
      parameters: { county: "Optional county, name or FIPS.", file: "Price file id (16 hex).", sha256: "Optional pin; a different current file answers 409.", browse: "codes, rows or file.", code: "An exact billing code as the file writes it.", uncoded: "1 for rows without a code.", page: "0-based page of codes.", size: "Rows per page, 1–50.", record: "One row by its number, n. Send file, sha256 and the row's shard (or the page's shard) with it. A code or other filter sent as well answers 301 with the row's own address.", shard: "The file part that holds the row or continues a list." },
    },
    hospital_rate_schedules: { description: "Published inpatient rate schedules tied to their hospital price-file records. No parameters." },
    irs_filings: { description: "Reviewed IRS Form 990 hospital filings.", parameters: { object_id: "18-digit e-file object id.", return_id: "Return id.", fiscal_end_year: "Four-digit year.", facility_county: "County name or FIPS." } },
    coverage: {
      description: "Evidence available for a question. Search and result filters leave the county denominator unchanged.",
      parameters: {
        unit: "hospital (default), county, municipality, tract, institution, organization, service or other.",
        county: "County name or FIPS code.", question: "Choose an id from questions for this unit.",
        require: "Repeat for each required hospital domain instead of question.", period: "Observation period for a measure.",
        q: "Name, location or identifier.", id: "Exact entry id.", find: "Measure keywords for geographic units.",
        list: "Set service-sites for service listings only, or a place dataset ID. Omit for all place records.", show: "found, gaps or one (a single missing input).",
        page: "One-based, 12 rows per page.", format: "json (default) or csv.", scope: "page or all (CSV, up to 5000 non-service rows).",
      },
    },
    history: historyMapping(),
    unified: unifiedMapping(),
    code_meanings: codeMeaningsMapping(),
    provenance: {
      description: "Where one value came from and how it was made: its release, the publisher's native row, the loader's transformation and limits, earlier published versions and the calculations it supports. dataset_id alone returns the release history.",
      parameters: Object.fromEntries(provenanceParameters.map((p) => [p.name, p.description])),
    },
    example: observationsExample,
  };
}

/**
 * Every route takes a county by name or FIPS as `county`. Older routes read their own parameter
 * (`county_fips` on records, `cms_county` on finances, FIPS-only `county` on hospital prices), so the
 * shared form is translated here, once, before they parse.
 */
function countyAliases(params: URLSearchParams, route: string) {
  const own: Record<string, string> = { "/records": "county_fips", "/hospital-finances": "cms_county", "/hospital-prices": "county" };
  const target = own[route];
  if (!target) return;
  const fips = countyParam(params);
  if (target === "county") {
    if (fips) params.set(target, fips);
    return;
  }
  // The older FIPS-only parameters also cover records from outside the region.
  // Preserve them on their own. Never use one silently in place of a requested county.
  const explicit = new Set(params.getAll(target));
  if (explicit.size > 1 || (fips && explicit.size && !explicit.has(fips))) {
    throw new QueryError("Conflicting county filters. Supply one county.");
  }
  if (fips) {
    params.set(target, fips);
    params.delete("county");
  }
}

function index(origin: string, filings: boolean) {
  return {
    name: "Valley Data Commons",
    description: "One query layer over the reviewed regional public datasets for the nine-county Delaware Valley. Values are reformatted from each publisher's own data, never changed; every response names its sources, citations and required notices.",
    documentation: origin + commonsPath + "#api",
    openapi: origin + openApiPath,
    start_here: {
      graphics: origin + commonsApi + "/graphics?q=emergency",
      research_questions: origin + commonsApi + "/answers",
      search: origin + commonsApi + "/search?q=keytruda",
      resolve: origin + commonsApi + "/resolve?id=390174",
      hospital: origin + commonsApi + "/hospitals/facility:390174",
      program_340b: origin + commonsApi + "/340b",
      county: origin + commonsApi + "/counties/philadelphia",
    },
    endpoints: {
      mapping: origin + commonsApi + "/_mapping",
      graphics: origin + commonsApi + "/graphics",
      answers: origin + commonsApi + "/answers",
      search: origin + commonsApi + "/search?q=",
      resolve: origin + commonsApi + "/resolve?id=",
      hospitals: origin + commonsApi + "/hospitals",
      program_340b: origin + commonsApi + "/340b",
      program_340b_events: origin + commonsApi + "/340b/events",
      counties: origin + commonsApi + "/counties",
      datasets: origin + commonsApi + "/datasets",
      measures: origin + commonsApi + "/measures?q=sleep",
      geographies: origin + commonsApi + "/geographies?type=county",
      observations: origin + commonsApi + "/observations",
      places: origin + commonsApi + "/places",
      records: origin + commonsApi + "/records",
      hospital_prices: origin + commonsApi + "/hospital-prices",
      ...(filings ? { filing_index: origin + commonsApi + "/filing-index" } : {}),
      hospital_rate_schedules: origin + commonsApi + rateSchedulesRoute,
      coverage: origin + commonsApi + "/coverage",
      hospital_coverage: origin + commonsApi + "/hospital-coverage",
      hospital_site_coverage_csv: origin + commonsApi + "/hospital-coverage?format=csv&layout=sites",
      record_sources: origin + commonsApi + "/record-sources",
      irs_filings: origin + commonsApi + irsFilingsRoute,
      institutions: origin + commonsApi + institutionsRoute,
      code_meanings: origin + commonsApi + "/code-meanings",
      codes: origin + commonsApi + "/codes?system=HCPCS&prefix=J92",
      drug_prices: origin + commonsApi + "/drug-prices",
      code_context: origin + commonsApi + "/code-context",
      hospital_finances: origin + commonsApi + "/hospital-finances",
      history: origin + commonsApi + historyRoute,
      history_event: origin + commonsApi + historyRoute + "/{event_id}",
      provenance: origin + commonsApi + "/provenance?measure_id=cdc-swc5-untb/sleep-ageadjprv&geo_id=county:42101&period=2022",
    },
    uncertainty: "Join an observation to sources by dataset_id. Where documented, sources[].uncertainty identifies the measure_ids whose low and high are confidence limits. Check level_percent and method_url. For projected rows use observation_context[index].measure_id. A missing limit stays missing.",
    selected_fields: "With fields on observations, join each JSON row to observation_context by zero-based index for its period, reporting groups, availability and provenance. In CSV request the context columns you need or follow detail_api.",
    replay: "Use page_api for this page or detail_api for all columns. For oversized URLs, POST post_body as application/json to post_api. Remove fields for all columns or set format to csv for the same page as CSV.",
    filters: "GDC-style JSON: {\"op\":\"and\",\"content\":[{\"op\":\"=\",\"content\":{\"field\":\"measure_id\",\"value\":\"...\"}}]}. GET with ?filters=<JSON> or POST a JSON body with filters, fields, sort (field:asc|desc), from, size (at most 1000), facets and format.",
  };
}

/** /api/data/v1/* */
export async function serveCommonsApi(request: Request, env: CommonsEnv, origin: string, cache: CommonsCache = {}): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const route = url.pathname.slice(commonsApi.length).replace(/\/$/, "") || "/";
  if (method === "OPTIONS" && route !== "/filing-index") return new Response(null, { status: 204, headers: { ...headers, "access-control-max-age": "86400" } });
  const db = env.VALLEY_DATA_DB && withProjections(env.VALLEY_DATA_DB, env, cache, request.signal);
  if (!db) return problem(503, "commons_unavailable", "The data commons is not available.");
  const readOnly = method === "GET" || method === "HEAD";
  if (route === "/filing-index") {
    if (env.DATA_RATE_LIMITER && !(await env.DATA_RATE_LIMITER.limit({ key: request.headers.get("cf-connecting-ip") ?? "unknown" })).success) {
      return new Response(null, { status: 429, headers: { "cache-control": "no-store", "retry-after": "60" } });
    }
    return serveFilingIndex(request, env, undefined, db);
  }
  if (!readOnly && !(method === "POST" && (route === "/observations" || route === "/places"))) return problem(405, "method_not_allowed", "Use GET, or POST for observations and places.");
  const row = route === "/hospital-prices" && priceRowAddress(url.searchParams, true);
  if (row) return new Response(null, { status: 301, headers: { ...headers, "cache-control": "public, max-age=86400", location: row } });
  if (env.DATA_RATE_LIMITER && (route === "/observations" || route === "/places" || route === "/records" || route === "/explorer" || route === "/coverage" || route === "/hospital-prices" || route === "/hospital-coverage" || route === "/provenance" || route === rateSchedulesRoute || route === institutionsRoute || route === "/hospital-finances" || route === historyRoute || route.startsWith(historyRoute + "/") || isCodeMeaningRoute(route) || isUnifiedRoute(route))) {
    const key = request.headers.get("cf-connecting-ip") ?? "unknown";
    if (!(await env.DATA_RATE_LIMITER.limit({ key })).success)
      return retryAfter(problem(429, "rate_limited", "Too many queries. Wait a minute and try again."), 60);
  }
  let observationFilters: unknown;
  try {
    countyAliases(url.searchParams, route);
    if (isUnifiedRoute(route)) {
      const answer = await unifiedApi(request, db, route, origin, env.CF_VERSION_METADATA?.id ?? "", cache);
      return method === "HEAD" ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
    }
    if (isCodeMeaningRoute(route)) {
      const answer = await codeMeaningsApi(request, db, route, origin, env.CF_VERSION_METADATA?.id ?? "", cache);
      return method === "HEAD" ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
    }
    if (route === historyRoute || route.startsWith(historyRoute + "/")) {
      const answer = await historyApi(db, route, url.searchParams, origin);
      return method === "HEAD" ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
    }
    if (route.startsWith(drawingsRoute + "/")) {
      // What a drawing is made from. One stored copy whatever the query string, until the data or the Worker changes.
      const answer = await cachedCommons(new Request(url.origin + url.pathname.replace(/\/$/, "")), db, env.CF_VERSION_METADATA?.id ?? "", "api", cache, undefined, async () => {
        const data = await drawingData(db, route.slice(drawingsRoute.length + 1));
        return data ? json(data, 200, { "cache-control": "public, max-age=3600" }) : problem(404, "not_found", "No drawing with that address.");
      });
      return method === "HEAD" ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
    }
    switch (route) {
      case "/": return json(index(origin, filingIndexEnabled(env)));
      case "/_mapping": return json(mapping());
      // One stored copy whatever the query string or read method, so a varied address cannot force a rebuild.
      // Browsers do not keep it: it carries reviewed-record values, which leave at once when a source is withdrawn.
      case "/explorer": return await cachedCommons(new Request(url.origin + url.pathname), db, env.CF_VERSION_METADATA?.id ?? "", "api", cache, undefined, async () => json(await explorerData(db), 200, { "cache-control": "no-store" }));
      case "/datasets": return json({ datasets: (await datasets(db)).map((d) => ({ ...d, page: origin + regionalDataPath(d.id), provenance: datasetProvenanceUrl(origin, d.id) })) });
      case rateSchedulesRoute: {
        const response = json(await publishedRateSchedules(db), 200, { "cache-control": "no-store" });
        return method === "HEAD" ? new Response(null, { headers: response.headers }) : response;
      }
      case "/coverage":
      case "/hospital-prices":
      case "/hospital-coverage": {
        const answer = route === "/coverage" ? await coverageApi(db, url.searchParams, env) : route === "/hospital-prices" ? await hospitalPricesApi(db, url.searchParams) : await hospitalCoverageApi(db, url.searchParams);
        if (answer.status === 503 && method === "GET") return relatedLinks(answer, request, env);
        return method === "HEAD" ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
      }
      case institutionsRoute:
      case "/hospital-finances": {
        const answer = route === institutionsRoute ? await institutionsApi(db, url.searchParams) : await hospitalFinancesApi(db, all as never, url.searchParams);
        return method === "HEAD" ? new Response(null, { status: answer.status, headers: answer.headers }) : answer;
      }
      case "/record-sources": return json(await reviewSources(db), 200, { "cache-control": "no-store" });
      case "/provenance": {
        const answer = await provenance(db, url.searchParams, origin);
        return answer ? json(answer) : problem(404, "not_found", "No measure or dataset with that ID.");
      }
      case "/records": {
        const result = await reviewedRecords(db, url.searchParams);
        if (url.searchParams.get("format") === "csv") {
          const notices = result.sources.map((s) => s.attribution || s.publisher).join(" | ");
          return new Response(toCsv(result.records, [...reviewedRecordColumns]), { headers: {
            ...headers,
            "cache-control": "no-store",
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="valley-data-records.csv"',
            "access-control-expose-headers": "x-data-notice, x-next-after",
            "x-data-notice": notices.replace(/[^\x20-\x7e]/g, "-").slice(0, 2000),
            ...(result.next_after ? { "x-next-after": result.next_after } : {}),
          } });
        }
        return json(result, 200, { "cache-control": "no-store" });
      }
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
        const pageNumber = (name: "size" | "from", minimum: number) => {
          const values = p.getAll(name);
          if (values.length > 1) throw new QueryError(`Supply ${name} only once.`);
          const raw = values[0];
          if (!raw) return undefined;
          const n = Number(raw);
          if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n < minimum)
            throw new QueryError(`${name} must be a whole number from ${minimum} to ${Number.MAX_SAFE_INTEGER}.`);
          return n;
        };
        return json(await findMeasures(db, {
          q: p.get("q") ?? undefined, topic: p.get("topic") ?? undefined,
          dataset_id: p.get("dataset_id") ?? undefined, geo_type: p.get("geo_type") ?? undefined,
          size: pageNumber("size", 1), from: pageNumber("from", 0),
        }));
      }
      case "/geographies": {
        const type = url.searchParams.get("type");
        const county = url.searchParams.get("county");
        const fips = county ? Object.entries(countyNames).find(([code, name]) => code === county || name.toLowerCase() === county.toLowerCase())?.[0] : undefined;
        if (county && !fips) throw new QueryError("Unknown county.");
        const from = Number(url.searchParams.get("from") || 0);
        if (!Number.isSafeInteger(from) || from < 0) throw new QueryError("from must be a nonnegative integer.");
        const where: string[] = [], args: string[] = [];
        if (type !== null) { where.push("type=?"); args.push(type); }
        if (fips) { where.push("county_fips=?"); args.push(fips); }
        const rows = await all<Record<string, unknown>>(db, `SELECT id,type,code,name,county_fips AS county FROM geographies
          ${where.length ? "WHERE " + where.join(" AND ") : ""}
          ORDER BY county_fips,type,code,id LIMIT 5001 OFFSET ?`, ...args, from);
        return json({ geographies: rows.slice(0, 5000).map(present), ...(rows.length > 5000 && { next_from: from + 5000 }) });
      }
      case "/observations":
      case "/places": {
        const entity = route.slice(1) as Entity;
        const body = await readRequest(request, url);
        if (entity === "observations" && method === "GET") observationFilters = body.filters;
        const columns = queryFields(entity, body);
        // Keep explicit projections intact. Read the key and quality fields in
        // the same query so a projected value has an aligned evidence record.
        const context = [...observationKey, "unit", "marks", "value_status"];
        const projected = entity === "observations" && body.fields?.length && body.format !== "csv";
        const result = await query(db, entity, projected ? { ...body, fields: [...columns, ...context] } : body);
        const links = queryLinks(origin, entity, body);
        if (body.format === "csv") {
          const rows = result[entity] ?? [];
          if (!body.fields?.length && columns.includes("county")) columns.push("county_fips");
          if (!body.fields?.length && result.sources.some(s => s.id === respiratoryAreas)) columns.push("health_service_area");
          if (!body.fields?.length && result.sources.some(s => s.id === waterSites)) columns.push("pwsid");
          const notices = result.sources.map((s) => `${s.id}: ${s.notice || s.citation}`).join(" | ");
          return new Response(toCsv(rows, columns), { headers: { ...headers, "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="valley-data-${entity}.csv"`,
            "access-control-expose-headers": "link, x-data-notice",
            ...(links.detail_api && links.detail_api.length <= 8192 && { link: `<${links.detail_api}>; rel="describedby"` }),
            "x-data-notice": notices.replace(/[^\x20-\x7e]/g, "-").slice(0, 2000) } });
        }
        const releases = new Map(result.sources.map(s => [s.id, s.release?.id]));
        const evidence = result.observations?.map((row, index) => {
          const key = Object.fromEntries(observationKey.map(k => [k, String(row[k] ?? "")]));
          const provenance = provenanceUrl(origin, String(row.measure_id), { ...key, release: releases.get(String(row.dataset_id)) });
          if (!projected) { row.provenance = provenance; return; }
          const values = Object.fromEntries(context.map(key => [key, row[key]]));
          for (const key of context) if (!columns.includes(key)) delete row[key];
          return { index, ...values, provenance };
        });
        return json({ ...result, ...links, ...(projected && { observation_context: evidence }) });
      }
      default: return problem(404, "not_found", "Unknown data route. See " + commonsApi + ".");
    }
  } catch (error) {
    if (error instanceof QueryError) return problem(400, "invalid_query", error.message);
    // Spread retries for both the reader and its waiters. Only a direct D1
    // interruption qualifies for the separately dated observations snapshot.
    const interrupted = error instanceof Error && interruptedReads.has(error);
    const backoff = interrupted || error instanceof ProjectionTimeout ||
      (error instanceof DirectoryQueryError && temporary(error.fault));
    const seconds = backoff ? 30 + Math.floor(Math.random() * 31) : 0;
    if (observationFilters && interrupted) {
      const snapshot = publishedObservations(origin, url.searchParams, observationFilters);
      // A dated edition has its own schema. Never claim the live API succeeded.
      if (snapshot) return retryAfter(json({ error: "commons_unavailable",
        message: "Live observations are unavailable. A saved CDC PLACES 2025 edition is included.", snapshot },
        503, { ...snapshotHeaders(snapshot), "access-control-expose-headers": "x-data-freshness, x-data-checked-at, x-data-release" }), seconds);
    }
    const response = relatedLinks(problem(503, "commons_unavailable", "The data commons could not answer. Try again shortly."), request, env);
    return backoff ? retryAfter(response, seconds) : response;
  }
}

// Explorer -----------------------------------------------------------------------------------

const readmissionsId = "regional:cms-hospital-readmissions-2026-11";
/** Table headings by dataset, so a CMS facility cost-report value and an IRS organization total do not read as the same kind of figure. */
const defaultColumnLabels = { place: "Place", county: "County", group: "Group", value: "Value" };
const columnLabels: Record<string, typeof defaultColumnLabels> = {
  [irsDatasetId]: { place: "Filing organization", county: "Mailing county", group: "IRS return", value: "Organization total (IRS return)" },
  [cmsCostReportId]: { place: "Hospital", county: "County", group: "CMS report record number", value: "Facility value (CMS cost report)" },
  [readmissionsId]: { place: "Hospital", county: "County", group: "CMS note", value: "Readmission rate (%)" },
};
export const geoLabels: Record<string, string> = { county: "County", municipality: "Municipality", tract: "Census tract", "tract-2010": "Census tract (2010 boundaries)", "tract-group": "CDC tract reporting area", "block-group": "Block group", "block-group-2010": "Block group (2010 boundaries)", zcta: "ZIP code", place: "City or town", "planning-district": "Planning district", city: "City", facility: "Healthcare facility", "filing-organization": "Filing organization", state: "State", nation: "United States" };
const numberFormat = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 15 });
const fmt = (v: unknown) => typeof v === "number" ? numberFormat.format(v) : v == null ? "" : String(v);
const fmtMeasure = (v: unknown, unit: string) => unit === "ratio" && typeof v === "number" ? String(v) : fmt(v);

function sourceNote(sources: { id: string; title: string; notice: string; citation: string; source_url: string; source_updated?: string | null }[]) {
  return sources.map((s) => `<p class="data-source"><a href="${commonsPath}?view=measures&amp;source_q=${encodeURIComponent(s.id)}#sources">${html(s.title)}</a>. ${html(costReportCredit(s.id, s.notice || s.citation))}${externalLink(s.source_url, "Publisher’s source") ? " " + externalLink(s.source_url, "Publisher’s source") + "." : ""}${s.source_updated ? ` Publisher's update ${html(s.source_updated)}.` : ""}</p>`).join("");
}

function comparisonReturn(measure: MeasureRow, from: URLSearchParams) {
  const cms = measure.id.match(/^cms-hospital-cost-report-\d{4}\/(.+)$/)?.[1];
  if (!cms || !cmsMetrics.has(cms)) {
    const fallback = new URLSearchParams({ view: "measures", dataset: measure.dataset_id });
    return `<a data-results-back href="${commonsPath}?${html(fallback.toString())}">Back to results</a>`;
  }
  const back = new URLSearchParams({ view: "finances", cms_metric: cms });
  const county = from.get("cms_county");
  if (county && Object.hasOwn(countyNames, county)) back.set("cms_county", county);
  if (from.get("cms_rows") === "all") back.set("cms_rows", "all");
  const cohort = from.get("cms_cohort");
  if (cohort === "reported" || cohort === "complete") back.set("cms_cohort", cohort);
  return `<a${from.get("cms_metric") === cms ? " data-results-back" : ""} href="${commonsPath}?${html(back.toString())}#facilities">Back to comparison</a>`;
}

const missingValues = {
  unavailable: ["Unavailable in this review", "Net patient revenue is missing. Check the original report to see whether CMS supplied income figures."],
  excluded: ["Excluded by the Desk", "CMS supplied an income amount. The Desk excludes it when the report has no net patient revenue figure."],
  suppressed: ["Suppressed", "The publisher withheld the estimate. Any published limits still apply."],
  no_revenue: ["Not calculated", "Net patient revenue is missing, so the Desk has no denominator for this margin."],
  no_income: ["Not calculated", "CMS left net income blank, so the Desk has no amount to divide."],
  no_margin: ["Not calculated", "The Desk could not calculate this margin. Check net income and revenue in the original report."],
  bounds_only: ["Limits only", "The source gives a range or a limit without a point estimate."],
  not_reported: ["Not reported", "This release has no value or limits for this record. The notes may explain why."],
} as const;

function missingValue(row: Record<string, unknown>, measure: string) {
  if (row.suppressed) return missingValues.suppressed;
  if (row.value != null) return null;
  if (row.value_status === "bounds_only") return missingValues.bounds_only;
  if (measure === costReportMargin) {
    const marks = String(row.marks).split(" · ");
    return marks.includes("patient revenue not reported") ? missingValues.no_revenue
      : marks.includes("not reported") ? missingValues.no_income : missingValues.no_margin;
  }
  if (/^regional:cms-hospital-cost-report-(?:history|\d{4})$/.test(String(row.dataset_id))) {
    return missingValues[incomeOmission(String(row.marks).split(" · "))];
  }
  return missingValues.not_reported;
}

function singleAnswer(measure: MeasureRow, row: Record<string, unknown>, showSuppressedRange: boolean) {
  const { scale, qualifier, format } = estimateParts(measure.id, measure.unit);
  const reported = typeof row.value === "number" && !row.suppressed;
  const missing = missingValue(row, measure.id);
  const value = missing ? missing[0] : format(row.value as number);
  const limits = !row.suppressed || showSuppressedRange;
  const low = limits && typeof row.low === "number" ? format(row.low) : "";
  const high = limits && typeof row.high === "number" ? format(row.high) : "";
  const interval = low && high ? "Interval " + low + "–" + high : low ? "Lower limit " + low : high ? "Upper limit " + high : "";
  const location = row.geo_type === "county" ? countyFullByName(String(row.county || row.geo_name))
    : row.geo_type === "filing-organization" ? row.geo_name + " · Filing organization"
    : [row.geo_name, row.county && row.county + " County"].filter(Boolean).join(" · ");
  const group = [row.sex, row.race, row.age, !["facility", "filing-organization"].includes(String(row.geo_type)) && row.other].filter(Boolean);
  const context = [qualifier, modelEstimate(measure.dataset_id) && "Model estimate", adjustment(measure.id, measure.label), observationPeriod(measure.dataset_id, String(row.period || ""), measure.id),
    reported && !scale.unit && "Unit not stated", ...group, row.marks].filter(Boolean).join(" · ");
  return `<section class="measure-answer" aria-label="Selected observation">
    <p class="measure-location">${html(location)}</p>
    <p class="measure-value"><strong>${html(value)}</strong>${interval ? `<span>${html(interval)}</span>` : ""}</p>
    ${missing ? `<p>${missing[1]} This observation is excluded from numeric comparisons.</p>` : ""}
    <p>${html(context)}</p>
    ${scale.factor === 100 && reported ? `<p class="muted">Source proportion ${html(fmt(row.value))} · Shown as a percentage</p>` : ""}
  </section>`;
}

/** One county per row, in the requested order. The plot spans the reported intervals. */
function countyPlot(rows: Record<string, unknown>[], unit: string, modelled = false) {
  const points = rows.flatMap(r => {
    if (r.suppressed || typeof r.value !== "number") return [];
    const hasRange = typeof r.low === "number" && typeof r.high === "number" && r.low <= r.high;
    return [{ name: countyFullByName(String(r.county || r.geo_name)), value: r.value,
      low: hasRange ? Number(r.low) : r.value, high: hasRange ? Number(r.high) : r.value }];
  });
  const min = Math.min(...points.map(p => Math.min(p.low, p.value)));
  const max = Math.max(...points.map(p => Math.max(p.high, p.value)));
  const at = (value: number) => max > min ? 100 * (value - min) / (max - min) : 50;
  const scale = min === max ? "" : `<div class="county-axis"><span>${html(plotLabel(min))}</span><span>${html(plotLabel(max))}</span></div>`;
  const intervals = points.some(p => p.low !== p.high);
  return `<figure class="data-chart"><div class="county-plot">
    <span>County</span>${scale || "<span></span>"}<span>${html(unit && unit.length <= 10 ? unit : "Value")}</span>
    ${points.map(p => {
      const range = p.low === p.high ? "" : `<i style="left:${at(p.low)}%;width:${at(p.high) - at(p.low)}%"></i>`;
      const hint = [p.name, fmtMeasure(p.value, unit), range && `${fmtMeasure(p.low, unit)}–${fmtMeasure(p.high, unit)}`].filter(Boolean).join(" · ");
      return `<div data-tip="${html(hint)}"><span>${html(p.name)}</span><span class="county-span" aria-hidden="true">${range}<b style="left:${at(p.value)}%"></b></span><strong>${html(plotLabel(p.value))}</strong></div>`;
    }).join("")}</div>${intervals ? `<figcaption>Dots show ${modelled ? "model estimates" : "estimates"}. Bars show reported intervals.</figcaption>` : ""}</figure>`;
}

// Keep small nonzero values legible. Raw observations and exports retain publisher precision.
const plotLabel = (v: number) => v.toLocaleString("en-US", Math.abs(v) < 1
  ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: Math.abs(v) < 10 ? 2 : 1 });

/** A small server-drawn bar chart: one bar per row, labeled, with its interval when present. */
function chart(rows: Record<string, unknown>[], unit: string) {
  // A state or national total would flatten the bars of the places inside it. The table keeps it.
  const wider = (r: Record<string, unknown>) => r.geo_type === "state" || r.geo_type === "nation";
  const mixed = rows.some(wider) && !rows.every(wider);
  const reported = rows.filter((r) => typeof r.value === "number" && !r.suppressed && !(mixed && wider(r)));
  const bars = reported.slice(0, 30);
  const labelOther = new Set(bars.map((r) => r.other)).size > 1;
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
    return [place, r.period, r.sex, r.race, r.age, labelOther ? r.other : ""].filter(Boolean).join(" · ");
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
    return `<g><title>${html(`${label}: ${values[i]}${unit ? " " + unit : ""}${r.marks ? " · " + r.marks : ""}`)}</title><text x="${labelWidth - 8}" y="${y + 14}" text-anchor="end">${html(label.length > labelLength ? label.slice(0, labelLength - 1) + "…" : label)}</text><rect x="${Math.min(zero, end)}" y="${y + 4}" width="${Math.max(1, Math.abs(end - zero))}" height="12" class="chart-bar"/>${interval}<text x="${(v < 0 ? Math.min(end, typeof r.low === "number" ? x(r.low) : end) : Math.max(end, typeof r.high === "number" ? x(r.high) : end)) + (v < 0 ? -gap : gap)}" y="${y + 14}" text-anchor="${v < 0 ? "end" : "start"}">${html(values[i]!)}</text></g>`;
  }).join("");
  const caption = [reported.length > bars.length ? `First ${bars.length} reported values on this page.` : "",
    bars.some(r => typeof r.low === "number" && typeof r.high === "number") ? "Lines show reported intervals." : ""].filter(Boolean).join(" ");
  return `<figure class="data-chart"><svg viewBox="0 0 ${width} ${bars.length * rowHeight}" role="img" aria-label="Bar chart of the values shown in the table${unit ? ", in " + html(unit) : ""}">${zeroLine}${items}</svg>${caption ? `<figcaption>${caption}</figcaption>` : ""}</figure>`;
}

/** Keep links, controls, charts and exports on the same validated county selection. */
function normalizeCounties(params: URLSearchParams, choices = countyNames) {
  const requested = params.getAll("county");
  const names = [...new Set(requested.map(value => choices[countyCode(value, choices)]!))];
  if (requested.every((value, index) => value === names[index])) return names;
  params.delete("county");
  for (const name of names) params.append("county", name);
  return names;
}

function filterTree(params: URLSearchParams, measure: string, facilityCounty: string | undefined, benchmark: boolean) {
  const content: unknown[] = [{ op: "=", content: { field: "measure_id", value: measure } }];
  const counties = params.getAll("county");
  if (counties.length) content.push({ op: "in", content: { field: "county", value: counties } });
  for (const field of ["geo_id", "geo_type", "period", "fiscal_end_year", "sex", "race", "age", "other"]) {
    const value = params.get(field);
    if (value || (benchmark && countyComparisonGroups.some((group) => group === field))) content.push({ op: "=", content: { field, value: value ?? "" } });
  }
  if (facilityCounty) {
    const ids = irsFacilityObjectIds(facilityCounty);
    // An IRS observation always has an Object ID. An empty ID matches an empty coverage selection.
    content.push(ids.length ? { op: "in", content: { field: "other", value: ids } } : { op: "=", content: { field: "other", value: "" } });
  }
  return { op: "and", content };
}

/**
 * The values a measure has in each of several fields, up to 60 a field in sorted order. One pass
 * over the measure's observations answers every field; asking field by field read them once
 * each, and again through the geography join (about 15,000 rows a page view against 1,500).
 */
async function distinct(db: CommonsDb, names: string[], measure: string) {
  const [row] = await all<Record<string, string>>(db,
    `SELECT ${names.map((name, i) => `json_group_array(DISTINCT ${fields.observations[name]!.sql}) AS c${i}`).join(",")} FROM observations o WHERE o.measure_id=?`, measure);
  return names.map((_, i) => {
    const values = JSON.parse(row?.[`c${i}`] ?? "[]") as (string | null)[];
    // Empty and missing values sort first and count toward the 60, as they did in the sorted query.
    const sorted = values.sort((a, b) => a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1).slice(0, 60);
    return sorted.filter((v): v is string => v !== "" && v !== null);
  });
}

type PageMeasure = MeasureRow & {
  dataset_title: string; notice: string; citation: string; license: string | null; source_url: string; publisher: string;
  source_updated: string | null; loaded: string; revision?: string; row_count?: number; generation?: number | null;
};

// Read the readiness mark in the same statement as the measure, without another D1 statement.
// Small measures keep the indexed lookup. During corrections every request reads live until the
// summaries are ready again, when the new generation retires the previous options.
async function pageMeasure(db: CommonsDb, id: string) {
  const read = (extra = "") => all<PageMeasure>(db, `SELECT m.*,d.title AS dataset_title,d.notice,d.citation,d.license,
    d.source_url,d.publisher,d.source_updated,d.loaded${extra} FROM measures m JOIN datasets d ON d.id=m.dataset_id WHERE m.id=?`, id);
  if (!db.projections?.build) return read();
  try {
    return await read(`,d.revision,d.row_count,CASE WHEN m.n>=256 THEN
      (SELECT generation FROM commons_answer_epoch JOIN geo_history_ready USING(id) WHERE id=1) END AS generation`);
  } catch (error) {
    if (!/no such table: (?:main\.)?(?:commons_answer_epoch|geo_history_ready)\b/i.test(String(error))) throw error;
    return read();
  }
}

/** What a measure's page needs whatever the selection turns out to show, read side by side. */
async function measureReads(db: CommonsDb, measure: string, dataset: string, params: URLSearchParams, details: Promise<PageMeasure[]>) {
  const chosen = new URLSearchParams(params);
  normalizeCounties(chosen, datasetCountyNames(dataset));
  const isIrs = dataset === irsDatasetId;
  const names = isIrs ? ["county", "fiscal_end_year"] : ["county", "period", "sex", "race", "age", "other"];
  return Promise.all([
    cachedProjection(db.projections, "measure-options", [measure, names], async () => {
      const [row] = await details;
      return row?.generation == null ? undefined : [row.dataset_id, row.revision, row.loaded, row.row_count, row.generation];
    }, () => distinct(db, names, measure)),
    isIrs ? all<{ id: string; code: string; name: string }>(db,
      "SELECT DISTINCT g.id,g.code,g.name FROM observations o JOIN geographies g ON g.id=o.geo_id WHERE o.measure_id=? ORDER BY g.name,g.code LIMIT 300", measure) : [],
    (chosen.get("geo_type") || "county") === "county" && !chosen.get("geo_id") ? comparableCountyPeriod(db, measure, chosen) : null,
    measureDescription(db, measure),
    currentReleases(db, [dataset]),
  ]);
}

/** What a selection covers, shown above its results: source, period, geography and dates. */
const coveragePanel = (rows: [string, string][]) => `<dl class="data-coverage">${rows.map(([term, detail]) => `<div><dt>${html(term)}</dt><dd>${html(detail)}</dd></div>`).join("")}</dl>`;
const countyFips = (name: unknown) => Object.keys(countyNames).find((fips) => countyNames[fips] === name);
const marks = (values: unknown[]) => values.map(() => "?").join(",");
const median = (sorted: number[]) => sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)]! + sorted[Math.ceil((sorted.length - 1) / 2)]!) / 2 : null;

type MeasureContext = { params: URLSearchParams; rows: Record<string, unknown>[]; total: number; periods: string[]; geoTypes: string[]; isIrs: boolean; filingNames: Map<string, string> };

// Read all matching weeks before pagination. A page sorted by county may
// otherwise show only one area or count three copies of the same series.
async function weeklyAreas(db: CommonsDb, filters: unknown) {
  const where = compile("observations", filters);
  const rows = await all<{ period: string; marks: string; value: number | null }>(db,
    `SELECT DISTINCT o.period,o.marks,CASE WHEN o.suppressed=0 THEN o.value END AS value
     FROM observations o JOIN measures m ON m.id=o.measure_id JOIN geographies g ON g.id=o.geo_id
     WHERE ${where.sql} ORDER BY o.period DESC`, ...where.args);
  const areas = new Set<string>();
  const weeks = new Map<string, Map<string, string>>();
  for (const row of rows) {
    const area = /health service area (\d+)/i.exec(row.marks)?.[1];
    if (!area) return "";
    const week = weeks.get(row.period) ?? new Map<string, string>();
    if (week.has(area)) return '<p>Conflicting area records. See the individual rows below.</p>';
    areas.add(area);
    week.set(area, row.value === null ? "Unavailable" : row.marks.split(" · ")[0]!);
    weeks.set(row.period, week);
  }
  const ids = [...areas].sort((a, b) => Number(a) - Number(b));
  const table = (entries: [string, Map<string, string>][]) => `<div class="table-scroll"><table class="data-table">
    <thead><tr><th scope="col">Week ending</th>${ids.map(id => `<th scope="col">Health Service Area ${id}</th>`).join("")}</tr></thead>
    <tbody>${entries.map(([period, week]) => `<tr><th scope="row">${html(period)}</th>${ids.map(id => `<td>${html(week.get(id) ?? "Unavailable")}</td>`).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
  const history = [...weeks];
  return table(history.slice(0, 6)) + (history.length > 6 ? `<details><summary>Earlier weeks (${history.length - 6})</summary>${table(history.slice(6))}</details>` : "");
}

/**
 * The charts a selection's shape calls for, beyond the ranked bars: a county map when it is one value
 * per county, a trend when the measure spans periods, and a spread by county when it covers many
 * small areas. Each reads a bounded slice through the measure's own index.
 */
async function measureInsights(db: CommonsDb, measure: MeasureRow, context: MeasureContext) {
  const { params, rows } = context;
  const unit = measure.unit;
  const out: string[] = [];
  const numeric = rows.filter((r) => typeof r.value === "number" && !r.suppressed);
  if (context.isIrs) {
    const filer = params.get("geo_id");
    if (filer && !params.get("fiscal_end_year") && numeric.length > 1) {
      // One point per fiscal period end; where a period has more than one return, the latest filed is drawn.
      const byEnd = new Map<string, number>();
      for (const row of [...numeric].sort((a, b) => String(a.other) < String(b.other) ? -1 : 1)) byEnd.set(String(row.period).split("/").at(-1)!, row.value as number);
      const name = context.filingNames.get(filer) ?? "Filing organization";
      out.push(trendChart([{ name: measure.label, points: [...byEnd.entries()].map(([end, value]) => ({ key: end, label: end.slice(0, 4), value })) }], {
        unit, name: `${name}: ${measure.label} by fiscal year`,
        caption: `${html(name)}. Each point is a fiscal year, placed at the calendar year it ended. Where a year has an amended return, the latest return is drawn; the table lists every return.`,
      }));
    }
    return { lead: out.join(""), map: "", replaces: false };
  }
  const strata = ["sex", "race", "age", "other"].map((field) => params.get(field) ?? "");
  const counties = params.getAll("county").map(countyFips).filter((fips): fips is string => Boolean(fips));
  const inCounties = counties.length ? ` AND o.county_fips IN (${marks(counties)})` : "";
  const oneSlice = new Set(numeric.map((r) => [r.period, r.sex, r.race, r.age, r.other].join("|"))).size === 1;
  let map = "";
  if (oneSlice && numeric.length >= 3 && numeric.length === context.total && numeric.every((r) => r.geo_type === "county")) {
    map = (countyMap(numeric.map((r) => ({ fips: String(r.county_fips ?? countyFips(r.geo_name) ?? ""), name: String(r.county ?? r.geo_name), value: r.value as number })), {
      unit, name: `${measure.label} by county${numeric[0]!.period ? ", " + numeric[0]!.period : ""}`, format: plotLabel,
      caption: numeric.length < Object.keys(countyNames).length ? `${numeric.length} counties reporting` : "",
    }));
  }
  const type = params.get("geo_type") || (context.geoTypes.length === 1 ? context.geoTypes[0]! : context.geoTypes.includes("county") ? "county" : "");
  const geo = params.get("geo_id");
  const spanning = Boolean(type) && context.periods.length > 1 && !params.get("period");
  const smallAreas = ["tract", "tract-2010", "block-group", "block-group-2010", "zcta"].includes(type) && context.total > 60 && !geo;
  const period = params.get("period") || context.periods.at(-1) || measure.period_end || "";
  const [seriesRows, values] = await Promise.all([
    spanning ? all<{ name: string; period: string; value: number | null }>(db,
      `SELECT g.name,o.period,CASE WHEN o.suppressed=0 THEN o.value END AS value FROM observations o JOIN geographies g ON g.id=o.geo_id WHERE o.measure_id=? AND o.geo_id>=? AND o.geo_id<? AND o.sex=? AND o.race=? AND o.age=? AND o.other=?${geo ? " AND o.geo_id=?" : ""}${inCounties} ORDER BY o.period LIMIT 400`,
      measure.id, type + ":", type + ";", ...strata, ...(geo ? [geo] : []), ...counties) : [],
    smallAreas ? all<{ county_fips: string; value: number }>(db,
      `SELECT o.county_fips,o.value FROM observations o WHERE o.measure_id=? AND o.geo_id>=? AND o.geo_id<? AND o.period=? AND o.sex=? AND o.race=? AND o.age=? AND o.other=? AND o.value IS NOT NULL AND o.suppressed=0${inCounties} LIMIT 6000`,
      measure.id, type + ":", type + ";", period, ...strata, ...counties) : [],
  ]);
  if (spanning) {
    let series = seriesRows;
    const places = [...new Set(series.map((r) => r.name))];
    const spans = new Set(series.map((r) => r.period)).size;
    const trend = check("trend", { ...measureProfile(measure.id, measure.dataset_id, unit), geo_type: type });
    // One series needs periods of one length that do not overlap; others are named, not drawn.
    const aligned = seriesPeriods([...new Set(series.map((r) => r.period))]);
    const withheld = !trend.ok ? trend.reason : aligned.reason;
    if (withheld && series.length < 400 && spans > 1) out.push(`<p class="measure-withheld" role="note">Change over time is not shown. ${html(withheld)} Choose one period to compare places.</p>`);
    else if (aligned.dropped.length && aligned.keep.length > 1) {
      series = series.filter((r) => aligned.keep.includes(r.period));
      out.push(`<p class="measure-withheld" role="note">Left out of the trend: ${html(aligned.dropped.join(", "))}, which ${aligned.dropped.length === 1 ? "covers" : "cover"} a different length of time from the other periods.</p>`);
    }
    if (!withheld && series.length < 400 && new Set(series.map((r) => r.period)).size > 1 && places.length >= 1 && places.length <= 12) {
      const lines = places.map((name) => ({ name, points: series.filter((r) => r.name === name).map((r) => ({ key: r.period, label: r.period, value: r.value })) }));
      const scope = strata.filter(Boolean).join(" · ");
      if (places.length <= 3) out.push(trendChart(lines, { unit, name: `${measure.label} over time`, caption: `${html([geoLabels[type] ?? type, scope].filter(Boolean).join(" · "))}. A break in a line means the publisher gave no value for that period.` }));
      else {
        const periods = [...new Set(series.map((r) => r.period))].sort();
        out.push(`<figure class="viz viz-sparks"><ul>${lines.map((line) => {
          const path = periods.map((period) => line.points.find((p) => p.key === period)?.value ?? null);
          const last = [...line.points].reverse().find((p) => typeof p.value === "number");
          return `<li><span>${html(line.name)}</span>${sparkline(path, `${line.name}, ${periods[0]} to ${periods.at(-1)}`)}<span class="num">${last ? html(fmtMeasure(last.value, unit)) : ""}</span><span class="muted">${last ? html(last.label) : ""}</span></li>`;
        }).join("")}</ul><figcaption>${html(periods[0]!)} to ${html(periods.at(-1)!)}${scope ? ` · ${html(scope)}` : ""}. Each line has its own scale, so compare shapes, not heights. The figure is the latest value. Choose up to three counties to see them on one axis.</figcaption></figure>`);
      }
    }
  }
  if (smallAreas) {
    if (values.length > 60 && values.length < 6000) {
      const low = Math.min(...values.map((v) => v.value)), high = Math.max(...values.map((v) => v.value));
      const bins = 34;
      const spreads: Spread[] = Object.keys(countyNames).map((fips) => {
        const own = values.filter((v) => v.county_fips === fips).map((v) => v.value).sort((a, b) => a - b);
        const counts = Array.from({ length: bins }, () => 0);
        for (const v of own) counts[Math.min(bins - 1, Math.floor(((v - low) / (high - low || 1)) * bins))]!++;
        return { name: countyNames[fips]!, counts, median: median(own), total: own.length };
      });
      // "Census tract (2010 boundaries)" takes its plural before the bracket.
      const areas = (geoLabels[type] ?? type).toLowerCase().replace(/y?(?= \(|$)/, (y) => y ? "ies" : "s");
      const absent = counties.length ? [] : spreads.filter((s) => !s.total).map((s) => s.name);
      out.push(distributionStrips(spreads, { min: low, max: high, unit, name: `${measure.label}: spread across ${areas} by county`,
        caption: `${values.length.toLocaleString("en-US")} ${html(areas)} · ${html(period)}. Each strip is one county on a shared scale: the more strongly shaded a cell, the more of that county's ${html(areas)} fall there. The line marks the county's median.${absent.length ? ` The publisher gives no values in this selection for ${html(absent.join(", "))}.` : ""} The table below lists the individual values.` }));
    }
  }
  // The selection-wide charts stand in for the first-page bars unless the reader ordered by value.
  return { lead: out.join(""), map, replaces: out.length > 0 && params.get("sort") !== "value" };
}

// Publisher geography comes from the reviewed list definitions, never from an empty cell.
function siteCoverage(id: string, fips: string) {
  switch (id) {
    case "regional:pa-hospitals-2025":
    case "regional:pa-nursing-homes": return fips.startsWith("42");
    case "regional:nj-acute-care-facilities":
    case "regional:nj-naloxone365": return fips.startsWith("34");
    case phillyFoodSites: return fips === "42101";
    case regionalFoodSites: return fips !== "42101";
    case "regional:hrsa-health-center-sites":
    case dialysisSites:
    case opioidTreatmentSites: return true;
    default: return undefined;
  }
}
const siteCount = (n: number) => n.toLocaleString("en-US");
const siteCounties = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1]));
function siteSourceDate(dataset: DatasetRow) {
  const date = dataset.source_updated;
  return date ? `Publisher update ${partialDate(date) || html(date)}` : "Publisher update date not stated";
}
const sitesHref = (id: string, counties: string[] = [], category = "", page = 1) => {
  const params = new URLSearchParams({ places: id });
  counties.forEach((county) => params.append("county", county));
  if (category) params.set("category", category);
  if (page > 1) params.set("page", String(page));
  return html(commonsPath + "?" + params);
};

type ServiceAddress = { dataset_id: string; id: string; name: string; address: string; city: string; zip: string;
  county_fips: string; lat: number | null; lon: number | null; precision?: string; origin?: string; review?: string; name_note?: string };
const addressColumns = `dataset_id,id,name,address,city,zip,county_fips,lat,lon,
  json_extract(attributes,'$."Address review"') AS review,
  json_extract(attributes,'$."Name note"') AS name_note,
  json_extract(attributes,'$."Coordinate source"') AS origin,
  json_extract(attributes,'$."Coordinate precision"') AS precision`;

function addressMap(entries: ServiceAddress[], heading: string, combined: boolean) {
  const sites = entries.map((row, index) => {
    const street = row.address || "Street address unavailable";
    const address = [street, row.city && !street.toLowerCase().includes(row.city.toLowerCase()) && row.city,
      row.zip && !street.includes(row.zip) && row.zip].filter(Boolean).join(", ");
    return { ...row, index, mapped: !!sitePosition(row.lat, row.lon), address, note: address };
  });
  const mapped = sites.filter(site => site.mapped);
  const off = sites.filter(site => !site.mapped);
  const map = siteMap(mapped, {name: heading});
  const breakdown = combined && new Set(sites.map(s => s.county_fips)).size > 1
    ? `<details class="service-counts"><summary>Map coverage by county</summary>
      <table class="data-table"><thead><tr><th>County</th><th>On map</th><th>Off map</th><th>Total</th></tr></thead>
      <tbody>${siteCounties.map(([fips, name]) => {
        const total = sites.filter(s => s.county_fips === fips).length;
        const missing = off.filter(s => s.county_fips === fips).length;
        return `<tr><th scope="row"><a href="${commonsPath}?view=sites&amp;map=1&amp;county=${fips}">${html(name)}</a></th><td>${siteCount(total - missing)}</td><td>${siteCount(missing)}</td><td>${siteCount(total)}</td></tr>`;
      }).join("")}</tbody></table></details>` : "";
  const list = [...off, ...mapped].map(s => {
    const county = countyNames[s.county_fips];
    const source = combined ? `<a href="${sitesHref(s.dataset_id, county ? [county] : [])}">${html(siteTitles[s.dataset_id]!)}</a>` : "";
    const status = s.mapped ? `<a href="#pin-${s.index}" aria-label="Locate ${html(s.name)} on map">On map</a>` :
      s.lat == null || s.lon == null ? "No coordinates" : "Outside map";
    return `<li id="address-${s.index}" tabindex="-1" data-site-key="${html(s.id)}"><strong>${html(s.name)}</strong>${s.name_note ? `<p class="site-address-note">${html(s.name_note)}</p>` : ""}<span>${html(s.address)}</span>
      ${[stateListHospital(s.dataset_id, s.id)?.closed, s.review].filter(Boolean).map((note) => `<p class="site-address-note"><strong>${html(note!)}</strong></p>`).join("")}
      <div class="site-address-links"><span>${county ? html(county) + " County" : "County unassigned"}</span><span>${status}</span>${source}</div>
      ${s.origin ? `<p class="site-address-note">Coordinates from ${html(s.origin)}${s.precision ? " (" + html(s.precision) + ")" : ""}</p>` : ""}</li>`;
  }).join("");
  return `<div class="service-pair"><div><h2 id="location-map" tabindex="-1">Locations</h2>
      <p><strong>${siteCount(mapped.length)} on map</strong> · ${siteCount(off.length)} off map</p>
      ${map || '<p class="site-map-note">Map unavailable for these addresses.</p>'}
      ${map ? `<p class="site-map-note">Select a dot to find its address. Locations can overlap.</p>
      <p class="site-selected-note">One location selected. Select the dot to return to its address. <a href="#location-map">Show all locations</a></p>` : ""}</div>
    <div><h2>All ${siteCount(sites.length)} entries</h2>
      ${off.length ? '<p class="site-map-note">Addresses without a visible pin come first.</p>' : ""}
      <ol class="service-addresses" tabindex="0" aria-label="Addresses in the selection">${list}</ol></div></div>${breakdown}`;
}

async function placeReleaseChange(db: CommonsDb, dataset: DatasetRow) {
  type Load = { loaded: string; row_count: number; status: string };
  let history: Load[];
  try {
    history = await all<Load>(db, "SELECT loaded,row_count,status FROM commons_releases WHERE dataset_id=? ORDER BY seq DESC LIMIT 2", dataset.id);
  } catch (error) {
    if (/no such table: commons_releases/.test(String(error))) return "";
    throw error;
  }
  const [now, prior] = history;
  if (now?.status !== "current" || prior?.status !== "superseded" || now.loaded !== dataset.loaded || now.row_count !== dataset.row_count) return "";
  const delta = now.row_count - prior.row_count;
  const change = !delta ? "Same row count. Individual records may have changed."
    : `${siteCount(Math.abs(delta))} ${delta > 0 ? "more" : "fewer"} ${Math.abs(delta) === 1 ? "entry" : "entries"} in the full list.`;
  return `<p class="site-map-note"><strong>Last two versions.</strong> ${siteCount(prior.row_count)} → ${siteCount(now.row_count)} entries. ${change}
    <a href="${commonsApi}/provenance?dataset_id=${encodeURIComponent(dataset.id)}">Release history (JSON)</a></p>`;
}

async function sitesInsights(db: CommonsDb, dataset: DatasetRow, counties: string[], category: string, result: QueryResult, rows: Record<string, unknown>[]) {
  const ends = result.lead_sampling_period_end;
  if (dataset.id === waterSites && ends) return {
    hasMap: false, caption: reportingUnit(waterSites)!.note,
    chart: `<p class="site-map-note"><strong>Latest reported lead sampling periods by system.</strong>
      ${siteCount(ends.before_2023)} ended before 2023, ${siteCount(ends.since_2023)} end in 2023 or later and ${siteCount(ends.unknown)} have no reported end date.
      Record dates describe system updates. A historical result cannot establish current household water safety.</p>`,
  };
  const noun = serviceSiteIds.has(dataset.id) ? "sites" : "records";
  const fips = counties.map(countyFips).filter((f): f is string => Boolean(f));
  const countyClause = fips.length ? ` AND county_fips IN (${marks(fips)})` : "";
  const categoryClause = category ? " AND category=?" : "";
  const categoryArgs = category ? [category] : [];
  const fullMap = result.total <= 2000;
  const paired = fullMap && serviceSiteIds.has(dataset.id);
  const [selectionPoints, byCounty] = await Promise.all([
    result.total && fullMap ? all<ServiceAddress>(db,
      `SELECT ${addressColumns} FROM places WHERE dataset_id=?${countyClause}${categoryClause}
        ORDER BY name,id LIMIT 2000`, dataset.id, ...fips, ...categoryArgs) : [],
    !counties.length && dataset.row_count <= 5000 ? all<{ county_fips: string; n: number }>(db,
      `SELECT county_fips,count(*) AS n FROM places WHERE dataset_id=?${categoryClause} GROUP BY county_fips`, dataset.id, ...categoryArgs) : [],
  ]);
  const points = fullMap ? selectionPoints.filter(p => p.lat != null && p.lon != null) : rows.flatMap((r) => typeof r.lat === "number" && typeof r.lon === "number"
    ? [{ name: String(r.name), city: String(r.city ?? ""), address: String(r.address ?? ""), zip: String(r.zip ?? ""), lat: r.lat, lon: r.lon }] : []);
  const scope = fullMap ? "in this selection" : "on this page";
  const coordinateSource = dataset.id === opioidTreatmentSites ? "the Census Geocoder" :
    dataset.id === dialysisSites ? "the Census Geocoder or New Jersey address points" :
    dataset.id.startsWith("regional:nj-") ? "the source or a reviewed address match" : "the publisher";
  const caption = `${siteCount(points.length)} of ${siteCount(fullMap ? result.total : rows.length)} ${noun} ${scope} have coordinates from ${coordinateSource}.`;
  const map = paired ? "" : siteMap(points.map((p) => ({ ...p, note: [p.address, p.city, p.zip].filter(Boolean).join(", ") })), {
    name: `${dataset.title}: ${noun} ${scope} on the county map`,
  });
  const countyRows = siteCounties.filter(([code]) => siteCoverage(dataset.id, code) !== false || byCounty.some((r) => r.county_fips === code)).map(([code, name]) => ({ label: name, value: byCounty.find((c) => c.county_fips === code)?.n ?? 0, href: sitesHref(dataset.id, [name], category) })).sort((a, b) => b.value - a.value);
  const top = Math.max(1, ...countyRows.map((r) => r.value));
  const countyChart = byCounty.length ? `<section class="site-counties"><h2>${category ? "County counts for this category" : "County counts for the whole list"}</h2>
    <ol>${countyRows.map((r) => `<li><a href="${r.href}" data-tip="${html(r.label)}: ${siteCount(r.value)}"><span>${html(r.label)}</span><svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect width="100" height="6" class="site-track"/><rect width="${100 * r.value / top}" height="6" class="site-fill"/></svg><b>${siteCount(r.value)}</b></a></li>`).join("")}</ol></section>` : "";
  const location = map ? `<div class="site-location"><h2>${fullMap ? "Locations" : "Locations on this page"}</h2>${map}</div>`
    : points.length ? `<p class="site-map-note">Available coordinates fall outside the regional map.</p>` : "";
  if (paired && selectionPoints.length) return {
    hasMap: selectionPoints.some(p => sitePosition(p.lat, p.lon)), caption,
    chart: `<div id="site-map" tabindex="-1">${addressMap(selectionPoints, dataset.title, false)}${countyChart}</div>`,
  };
  return {
    hasMap: Boolean(map), caption: result.total && rows.length ? caption : "",
    chart: `<div class="site-insights" id="site-map" tabindex="-1">${location}${countyChart}</div>`,
  };
}

async function sitesIndex(db: CommonsDb, params: URLSearchParams) {
  if (params.getAll("county").length === 1 && params.get("county") === "all") params.delete("county");
  const counties = normalizeCounties(params);
  if (counties.length > 1) throw new QueryError("Select one county to compare site lists.");
  const selectedCounty = siteCounties.find(([, name]) => name === counties[0]);
  const list = (await datasets(db)).filter((d) => d.kind === "places");
  const comparable = list.filter((d) => serviceSiteIds.has(d.id) && d.row_count <= 5000);
  const more = list.filter((d) => !comparable.includes(d));
  const showMap = params.get("map") === "1";
  const mapLink = (open: boolean) => `${commonsPath}?view=sites${open ? "&amp;map=1" : ""}${selectedCounty ? "&amp;county=" + selectedCounty[0] : ""}`;
  const addresses = showMap && comparable.length ? await all<ServiceAddress>(db,
    `SELECT ${addressColumns} FROM places WHERE dataset_id IN (${marks(comparable)})${selectedCounty ? " AND county_fips=?" : ""}
      ORDER BY name,dataset_id,id LIMIT 2001`, ...comparable.map(d => d.id), ...(selectedCounty ? [selectedCounty[0]] : [])) : [];
  // Only the small service lists. The covering places_county index supplies the cells.
  const counts = comparable.length ? await all<{dataset_id: string; county_fips: string; n: number}>(db,
    `SELECT dataset_id,county_fips,count(*) AS n FROM places WHERE dataset_id IN (${marks(comparable)}) GROUP BY dataset_id,county_fips`, ...comparable.map((d) => d.id)) : [];
  const countyForm = `<form class="site-index-filter" action="${commonsPath}" method="get"><input type="hidden" name="view" value="sites">
    ${showMap ? '<input type="hidden" name="map" value="1">' : ""}
    <label>County <select name="county"><option value="all">All nine counties</option>${siteCounties.map(([, name]) => `<option${name === selectedCounty?.[1] ? " selected" : ""}>${html(name)}</option>`).join("")}</select></label><button type="submit">${showMap ? "Update map" : "Show lists"}</button>
    <a href="${mapLink(!showMap)}">${showMap ? "Show lists only" : "Map and addresses"}</a>
    ${selectedCounty ? `<a href="${commonsPath}?view=sites${showMap ? "&amp;map=1" : ""}">All counties</a>` : ""}</form>`;
  const cell = (dataset: DatasetRow, [fips, county]: [string, string]) => {
    const n = counts.find((r) => r.dataset_id === dataset.id && r.county_fips === fips)?.n ?? 0;
    const knownTotal = counts.reduce((total, row) => total + (row.dataset_id === dataset.id ? row.n : 0), 0);
    const coverage = siteCoverage(dataset.id, fips);
    const state = n ? "" : coverage === false ? "Outside coverage" : coverage === undefined || knownTotal !== dataset.row_count ? "Unknown" : "";
    const share = !state && dataset.row_count ? n / dataset.row_count * 100 : null;
    return { dataset, n, county, state, share };
  };
  const focus = selectedCounty ? comparable.map((d) => cell(d, selectedCounty))
    .sort((a, b) => b.n - a.n || a.state.localeCompare(b.state) || a.dataset.title.localeCompare(b.dataset.title)) : [];
  const sourceRows = (sources: typeof focus, noun = "sites") => `<ul class="site-source-list">${sources.map(({ dataset, n, state, share, county }) => {
    const href = sitesHref(dataset.id, county && !state ? [county] : []);
    const description = county ? `${siteCount(n)} entries in ${html(county)} County in ${html(dataset.title)}` : `${siteCount(n)} ${noun} in ${html(dataset.title)}`;
    return `<li class="site-source">
      <div><h3><a href="${href}">${html(dataset.title)}</a></h3><p class="site-publisher">${html(dataset.publisher)}</p></div>
      <p class="site-source-date">${siteSourceDate(dataset)}</p>
      <div class="site-source-count">${state ? `<strong>${state}</strong>`
        : `<a href="${href}" aria-label="${description}"><strong>${siteCount(n)}</strong> ${n === 1 ? noun.slice(0, -1) : noun}</a>`}
        ${share === null ? "" : `<span><b>${share.toLocaleString("en-US", { maximumFractionDigits: 1 })}%</b> of the publisher’s list</span>`}
      </div>
    </li>`;
  }).join("")}</ul>`;
  const totalRows = (sources: DatasetRow[]) => sources.map(dataset => ({ dataset, n: dataset.row_count, county: "", state: "", share: null }));
  const rows = selectedCounty ? "" : comparable.map((d) => {
    const cells = siteCounties.map((county) => cell(d, county));
    const max = Math.max(1, ...cells.map((r) => r.n));
    return `<tr><th scope="row"><a href="${sitesHref(d.id)}">${html(d.title)}</a><span class="site-matrix-publisher">${html(d.publisher)}</span></th>
      <td class="site-total">${siteCount(d.row_count)}<span class="sr-only"> in whole list</span></td>
      ${cells.map(({ county, n, state }) => `<td class="site-cell${n ? "" : " site-zero"}">${state
        ? `<div class="site-missing" title="${state}"><span>${html(county)}</span><b aria-hidden="true">${state === "Unknown" ? "?" : "—"}</b><span class="sr-only">${state}</span></div>`
        : `<a href="${sitesHref(d.id, [county])}" data-site-tone="${n ? Math.ceil(4 * n / max) : 0}" aria-label="${html(d.title)}, ${county} County, ${siteCount(n)} listed sites"><span>${html(county)}</span>${siteCount(n)}</a>`}</td>`).join("")}</tr>`;
  }).join("");
  return {
    status: 200, title: "Find service sites",
    content: `<h1>Find service sites</h1>
      ${comparable.length ? `<section class="site-index" aria-labelledby="site-lists-h">${countyForm}
      ${showMap ? `<p class="site-map-note">Each entry counts once within its source list. The same address may appear on several lists. A missing pin tells you about the address data, not service availability.</p>
        ${addresses.length > 2000 ? "<p>Select one county or a source list below to map up to 2,000 entries.</p>" :
          addresses.length ? addressMap(addresses, "Service locations by county", true) : "<p>No entries in this county.</p>"}` : ""}
      <div class="site-index-head"><h2 id="site-lists-h">${selectedCounty ? `Sites listed in ${html(selectedCounty[1])} County` : "Service site lists"}</h2>
        <a href="${commonsPath}?view=coverage&amp;unit=service&amp;list=service-sites${selectedCounty ? "&amp;county=" + selectedCounty[0] : ""}">Check address coverage</a></div>
      <p class="site-index-note">Open a list to find addresses and view its map. Locations can appear on several publishers’ lists.</p>
      ${selectedCounty ? "" : `<details class="site-comparison"><summary>Compare all nine counties</summary>
        <p class="site-index-note">0 means no entries. A dash means the county is outside the publisher’s coverage. A question mark means coverage is unknown. Shading compares counties within each source list.</p>
        <div class="site-matrix-wrap"><table class="site-matrix"><caption class="sr-only">Service locations reported by each publisher and county</caption><thead><tr><th scope="col">Publisher’s list</th><th scope="col">Total</th>${siteCounties.map(([, name]) => `<th scope="col">${name}</th>`).join("")}</tr></thead>
        <tbody>${rows}</tbody></table></div></details>`}
      ${sourceRows(selectedCounty ? focus : totalRows(comparable))}</section>` : ""}
      ${more.length ? `<section class="site-more"><h2>More location datasets</h2>${sourceRows(totalRows(more), "records")}</section>` : ""}
      ${!list.length ? "<p>No site lists are available.</p>" : ""}`,
  };
}

async function explorer(db: CommonsDb, url: URL, origin: string, nonce?: string, directory?: CommonsEnv) {
  const params = url.searchParams;
  const measureId = params.get("measure");
  const datasetId = params.get("places");
  const view = params.get("view") ?? "";
  if (!measureId && !datasetId) {
    if (view === "research") return researchActivityView(directory ?? {});
    if (view === "neighborhoods") return neighborhoodsView(db, commonsApi);
    if (view === "coverage") return coverageView(db, params, directory);
    if (view === "records") return recordsView(db, params);
    if (view === "prices") return hospitalPricesView(db, params);
    if (view === rateSchedulesView) return hospitalRateSchedulesView(db, params);
    if (view === "hospital-coverage") return hospitalCoverageView(db, params);
    if (view === "hospital-index") return hospitalDirectoryView(db, params, origin);
    if (view === "hospital-sites") return hospitalIndexView(db, params, await datasets(db));
    if (view === "hospital") return hospitalProfileView(db, params, origin);
    if (view === "readmission-source") return readmissionSourceView(db, params, origin);
    if (view === "compare") return hospitalCompareView(db, params, origin);
    if (view === "340b") return program340bView(db, params, origin);
    if (view === drugPricesView) return drugPricesPage(db, params, origin);
    if (view === codesView) return codePanelPage(db, params, origin, filingIndexEnabled(directory ?? {}));
    if (view === "hospitals") return hospitalReportingView(db, params, await datasets(db));
    if (view === "comparisons") return comparisonView(db, url);
    if (view === "infections") return infectionView(db, params);
    if (view === "history") return historyView(db, params, origin);
  }
  if (!measureId && !datasetId && view === "finances") return financeView(db, all as never, params, { commons: commonsPath, api: commonsApi }, reviewedFacilityCounties);
  if (!measureId && !datasetId && view === "sites") return sitesIndex(db, params);
  if (measureId) {
    // The loader names a measure after its dataset, so what its page needs is read along with the measure.
    const assumed = "regional:" + measureId.split("/")[0];
    const details = pageMeasure(db, measureId);
    const [found, ahead] = await Promise.allSettled([
      details, measureReads(db, measureId, assumed, params, details),
    ]);
    if (found.status === "rejected") throw found.reason;
    const [measure] = found.value;
    if (!measure) return { status: 404, title: "Measure not found", content: `<p>That measure is not in the data commons. <a href="${commonsPath}?view=measures">Search the measures</a>.</p>` };
    const countyOptions = datasetCountyNames(measure.dataset_id);
    normalizeCounties(params, countyOptions);
    const geoTypes = JSON.parse(measure.geo_types) as string[];
    const isIrs = measure.dataset_id === irsDatasetId;
    const isCostReport = /^regional:cms-hospital-cost-report-\d{4}$/.test(measure.dataset_id);
    const annualIncome = isCostReport && measure.id.endsWith("/net-income-from-service-to-patients");
    const fromFinances = new URLSearchParams(isCostReport ? params.get("from_finances") ?? "" : "");
    const reporting = reportingUnit(measure.dataset_id);
    const countyEligible = !reporting && geoTypes.includes("county") && (!params.get("geo_type") || params.get("geo_type") === "county") && !params.get("geo_id");
    if (measure.dataset_id === assumed && ahead.status === "rejected") throw ahead.reason;
    const [[heldCounties, periods, sexes, races, ages, others], filers, countyPeriod, description, releases] =
      measure.dataset_id === assumed && ahead.status === "fulfilled" ? ahead.value : await measureReads(db, measure.id, measure.dataset_id, params, details);
    const comparable = countyEligible ? countyPeriod : null;
    const filingNames = new Map(filers.map((filer) => [filer.id, `${filer.name} (EIN ${filer.code})`]));
    const labels = columnLabels[measure.dataset_id.replace(/^regional:cms-hospital-cost-report-\d{4}$/, cmsCostReportId)] ?? defaultColumnLabels;
    // Only counties the measure has values for are offered. A county the address asks for stays, so a reader can clear it.
    const countyChoices = Object.entries(countyOptions).filter(([fips, name]) => heldCounties!.includes(fips) || params.getAll("county").includes(name)).map(([, name]) => name);
    const soleCounty = !isIrs && heldCounties!.length === 1 && !geoTypes.some((g) => g === "state" || g === "nation") ? heldCounties![0]! : "";
    const onlyIn = soleCounty && (soleCounty === "42101" ? "City of Philadelphia only" : countyFull(soleCounty) + " only");
    // The control sends the FIPS code; a name works as it does in the API.
    const facilityCounty = isIrs && params.get("facility_county") ? facilityCountyFips(params.get("facility_county")!) : undefined;
    const facilityReviewed = !facilityCounty || irsReviewedFacilityCounties.includes(facilityCounty);
    // A measure mixing tracts and counties opens on a single geography level. An explicit
    // observation view or a reader's filters always retain the requested scope.
    const defaultGeography = geoTypes.length > 1 && opensWithoutFilters(params, "measure");
    const defaultCountyView = defaultGeography && comparable;
    const benchmark = Boolean(countyEligible && (params.get("comparison") === "counties" || defaultCountyView));
    const views = measureViews(commonsPath, params, comparable?.period ?? null, benchmark);
    // Without a year to compare, a measure that also has state, national or small-area rows still opens on counties.
    if (!benchmark && defaultGeography && countyEligible) params.set("geo_type", "county");
    if (benchmark) {
      params.set("comparison", "counties");
      params.set("geo_type", "county");
      if (comparable) params.set("period", comparable.period);
    }
    const fromMap = params.has("from_explorer") && params.get("geo_id")?.startsWith("county:") === true;
    const filters = filterTree(params, measure.id, facilityCounty, benchmark || fromMap);
    const page = benchmark && comparable ? 1 : Math.max(1, Math.min(500, Number.parseInt(params.get("page") ?? "", 10) || 1));
    const sort = params.get("sort") === "value" ? ["value:desc"] : ["geo_name:asc"];
    const result = await query(db, "observations", { filters, fields: ["geo_id", "geo_name", "geo_type", "county", "period", "sex", "race", "age", "other", "value", "low", "high", "suppressed", "marks", "value_status"], sort, size: 100, from: (page - 1) * 100 },
      [[{ ...measure, id: measure.dataset_id, title: measure.dataset_title, kind: "observations", row_count: 0 }], releases]);
    const rows = result.observations ?? [];
    let reviewLoaded = false;
    if (isCostReport && rows.length) {
      const review = await costReportReviews(db, all as never, measure.id.split("/")[1]!, "");
      reviewLoaded = review.loaded;
      for (const row of rows) {
        const found = review({ geo_id: row.geo_id, period: row.period, other: row.other });
        if (!found) continue;
        row.marks = [row.marks, ...found.notes].filter(Boolean).join(" · ");
        if (found.withheld) Object.assign(row, { value: null, value_status: "not_reported" });
      }
    }
    // The readmissions file keeps its footnote number in the group field. Print what the footnote says as the row's note.
    const isReadmissions = measure.dataset_id === readmissionsId;
    if (isReadmissions) for (const row of rows) if (row.other) row.marks = [row.marks, footnoteText(readmissionsId, row.other)].filter(Boolean).join(" · ");
    const counted = patientGroup(measure.dataset_id, measure.source_field);
    const release = placesReleases[measure.dataset_id];
    const confidence = placesInterval(measure.dataset_id, measure.id, measure.unit, releases.get(measure.dataset_id));
    const sourceYears = rankingMeta(measure.id)?.sourceYears;
    const periodLabel = release ? "Survey year" : "Period";
    const surveyYears = periods.length ? periods : [measure.period_start, measure.period_end].filter((p, i, list): p is string => Boolean(p) && list.indexOf(p) === i);
    const releaseNote = release ? `<p class="data-source"><strong>CDC release ${release}${surveyYears.length ? ` · BRFSS survey year ${html(surveyYears.join("/"))}` : ""}.</strong> The year beside each value is the BRFSS survey year, not the CDC release year. CSV and JSON give it as <code>period</code>; <code>dataset_id</code> (${html(measure.dataset_id)}) identifies the release.</p>` : "";
    const select = (name: string, label: string, values: string[], words: (v: string) => string = (v) => v) => {
      const current = params.get(name);
      const group = countyComparisonGroups.some((field) => field === name);
      if (!current && (group ? !values.length : values.length < 2)) return "";
      const choices = current && !values.includes(current) ? [current, ...values] : values;
      return `<label>${label} <select name="${name}"><option value="">${(benchmark || fromMap) && group ? "Unstratified" : "All"}</option>${choices.map((v) => `<option value="${html(v)}"${current === v ? " selected" : ""}>${html(words(v))}</option>`).join("")}</select></label>`;
    };
    const { apiQuery, downloads } = measureDownloads(`${origin}${commonsApi}/observations?filters=${encodeURIComponent(JSON.stringify(filters))}&sort=${encodeURIComponent(sort.join(","))}`, result, rows.length, limits.size);
    const strata = (r: Record<string, unknown>) => [r.sex, r.race, r.age, !isReadmissions && r.other].filter(Boolean).map((v) => html(String(v))).join(" · ");
    const showStrata = rows.some((r) => r.sex || r.race || r.age || (!isReadmissions && r.other));
    const filingLink = (source: string) => commonsApi + irsFilingsRoute + (source.startsWith("pdf-") ? "?return_id=" : "?object_id=") + encodeURIComponent(source);
    const showFacilities = Boolean(facilityCounty) && facilityReviewed;
    // The reviewed facilities in the chosen county that a row's return lists, with the city as filed.
    const facilities = (r: Record<string, unknown>) => (irsFilings.find((filing) => filing.return_id === r.other)?.facilities ?? [])
      .filter((facility) => facility.county_fips === facilityCounty)
      .map((facility) => html(`${facility.name}, ${facility.city.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase())}`)).join("<br>");
    const showsSuppressedRange = measure.dataset_id === "regional:cdc-psx4-wq38" || measure.dataset_id === "regional:cdc-4day-mt2f";
    const hasMarks = rows.some((r) => r.marks);
    const hasInterval = rows.some((r) => (!r.suppressed || showsSuppressedRange) && (typeof r.low === "number" || typeof r.high === "number"));
    const interval = (r: Record<string, unknown>) => {
      if (r.suppressed && !showsSuppressedRange) return "";
      if (typeof r.low === "number" && typeof r.high === "number") return html(fmt(r.low)) + "–" + html(fmt(r.high));
      if (typeof r.low === "number") return "Lower " + html(fmt(r.low));
      if (typeof r.high === "number") return "Upper " + html(fmt(r.high));
      return "";
    };
    const table = rows.length ? `<div class="table-scroll"><table class="data-table">
      <thead><tr><th scope="col">${labels.place}</th><th scope="col">${labels.county}</th>${showFacilities ? `<th scope="col">Reviewed facility in ${html(countyLabel(facilityCounty!))} County</th>` : ""}<th scope="col">${periodLabel}</th>${showStrata ? `<th scope="col">${labels.group}</th>` : ""}<th scope="col" class="num">${labels.value}</th>${hasInterval ? '<th scope="col" class="num">Interval</th>' : ""}${hasMarks ? '<th scope="col">Note</th>' : ""}</tr></thead>
      <tbody>${rows.map((r) => `<tr><th scope="row">${html(String(r.geo_name))}</th><td>${html(countyFullByName(String(r.county ?? "")))}</td>${showFacilities ? `<td>${facilities(r)}</td>` : ""}<td>${html(String(r.period || sourceYears || "Period not stated"))}</td>${showStrata ? `<td>${isIrs ? `<a href="${filingLink(String(r.other))}">${strata(r)}</a>` : strata(r)}</td>` : ""}<td class="num">${missingValue(r, measure.id)?.[0] ?? html(fmtMeasure(r.value, measure.unit))}</td>${hasInterval ? `<td class="num">${interval(r)}</td>` : ""}${hasMarks ? `<td>${html(String(r.marks || ""))}</td>` : ""}</tr>`).join("")}</tbody>
    </table></div>` : page > 1 ? "" : facilityReviewed ? "<p>No values match these filters. There is no matching record in this release. Broaden the filters to check what was collected.</p>" : "";
    const answer = !benchmark && rows.length === 1 && result.total === 1 ? singleAnswer(measure, rows[0]!, showsSuppressedRange) : "";
    const extent = measure.period_start ? span(measure.period_start, measure.period_end) : sourceYears || "Period not stated";
    const checks = geoTypes.filter(g => ["county", "municipality", "tract"].includes(g)).map(unit => {
      const p = new URLSearchParams({ view: "coverage", unit, question: "measure:" + measure.id });
      const id = params.get("geo_id");
      if (id?.startsWith(unit + ":")) p.set("id", id);
      if (params.getAll("county").length === 1) p.set("county", params.get("county")!);
      if (params.get("period") && (geoTypes.length === 1 || params.get("geo_type") === unit || id?.startsWith(unit + ":")))
        p.set("period", params.get("period")!);
      // A custom report can lead to every tract and its history. Request
      // it explicitly while keeping the same shareable GET address.
      const inputs = Array.from(p, ([key, value]) => `<input type="hidden" name="${key}" value="${html(value)}">`).join("");
      return `<form method="get" action="${commonsPath}">${inputs}<button type="submit" aria-label="Check research coverage by ${geoLabels[unit]!.toLowerCase()}">${geoLabels[unit]}</button></form>`;
    });
    const coverage = coveragePanel([
      ["Source", `${measure.publisher}${release ? ` · CDC release ${release}` : ""}`],
      ["Full measure", [topicLine(measure.topic), (release ? "BRFSS survey year " : "") + extent,
        `${measure.n.toLocaleString("en-US")} ${measure.n === 1 ? "value" : "values"}`].filter(Boolean).join(" · ")],
      [release ? "BRFSS survey years" : isIrs || isCostReport ? "Fiscal periods" : "Observation period",
        measure.period_start || sourceYears ? extent : "Not stated by the publisher"],
      ["Geography", [geoTypes.map((g) => geoLabels[g] ?? g).join(", "), onlyIn].filter(Boolean).join(" · ")],
      ["Publisher's update", measure.source_updated ?? "Not stated"],
    ]);
    const scale = displayUnit(measure.id, measure.unit);
    // Only the presentation copy is scaled. The table and exports stay on the publisher's scale.
    const plot = scale.factor === 1 ? rows : rows.map((row) => {
      const copy = { ...row };
      for (const field of ["value", "low", "high"]) if (typeof row[field] === "number") copy[field] = scaleValue(row[field], scale.factor);
      return copy;
    });
    const profile = measureProfile(measure.id, measure.dataset_id, measure.unit);
    const shownType = params.get("geo_type") || (geoTypes.length === 1 ? geoTypes[0]! : undefined);
    const differs = benchmark ? check("difference", { ...profile, geo_type: "county" }, { ...profile, geo_type: "county" }) : null;
    const single = answer ? rows[0]! : null;
    const sourceRelease = result.sources.find((s) => s.id === measure.dataset_id)?.release;
    const geoNote = shownType ? geographyStatus(shownType)?.note : undefined;
    const figureSource = disclosure({
      source: { title: measure.dataset_title, href: `${commonsPath}?dataset=${encodeURIComponent(measure.dataset_id)}`, publisher: measure.publisher,
        release: sourceRelease?.edition ?? null, updated: measure.source_updated },
      calculation: [description?.transformation ?? asPublished,
        scale.factor === 100_000 ? "The chart and estimates multiply the source rate per resident by 100,000. Downloads retain the source rate." : "",
        differs?.ok ? "Each difference is the county's value minus the reference county's, for the same period and group." + (differs.note ? " " + differs.note : "") : ""].filter(Boolean).join(" "),
      limits: [...(counted ? ["Who is counted: " + counted.text] : []), ...(description?.limitations ?? []), ...(geoNote ? [geoNote] : []), ...(profile.scope === "medicare-provider" ? ["Values are for a Medicare provider (CCN), which can cover several campuses."] : []),
        ...(profile.scope === "filing-organization" ? ["Amounts cover the whole filing organization."] : [])],
      withheld: withheldFor({ ...profile }, shownType),
      // Page links are site-relative, like the source link, so a preview links to its own API.
      trace: provenanceUrl("", measure.id, single ? { geo_id: String(single.geo_id), period: String(single.period ?? ""), sex: String(single.sex ?? ""), race: String(single.race ?? ""), age: String(single.age ?? ""), other: String(single.other ?? "") } : undefined),
    }, `${coverage}
      ${checks.length ? `<div class="measure-checks">Check research coverage by ${checks.join("")}</div>` : ""}${releaseNote}
      ${sourceNote(result.sources)}`);
    let chartBody = "";
    let mapped = false;
    if (reporting) {
      chartBody = `<p class="data-source"><strong>County lookup.</strong> ${html(reporting.note)}</p>`;
      if (measure.dataset_id === respiratoryAreas && result.total) chartBody += await weeklyAreas(db, filters);
    } else if (benchmark) {
      chartBody = countyComparison(commonsPath, params, plot, scale.unit, comparable?.period ?? null, differs && !differs.ok ? differs.reason : undefined);
    } else if (!answer) {
      const insights = await measureInsights(db, { ...measure, unit: scale.unit }, { params, rows: plot, total: result.total, periods, geoTypes, isIrs, filingNames });
      mapped = Boolean(insights.map);
      chartBody = insights.lead + (insights.map
        ? `<div class="viz-pair">${insights.map}${countyPlot(plot, scale.unit, modelEstimate(measure.dataset_id))}</div>`
        : insights.replaces ? "" : chart(plot, scale.unit));
    }
    const reset = commonsPath + "?" + new URLSearchParams({ measure: measure.id, comparison: "observations" });
    const activeFilters = ["county", "geo_type", "period", "sex", "race", "age", "other", "geo_id", "fiscal_end_year", "facility_county"].flatMap((key) =>
      params.getAll(key).filter(Boolean).map((value) => {
        if (key === "geo_type") return geoLabels[value] ?? value;
        if (key === "geo_id") return filingNames.get(value) ?? value;
        if (key === "other" && isReadmissions) return footnoteText(readmissionsId, value) ?? value;
        if (key === "facility_county" && facilityCounty) return countyLabel(facilityCounty) + " facility county";
        return value;
      }));
    const pages = Math.ceil(result.total / 100);
    const pageHref = (n: number) => {
      const next = measureAddress(params);
      // On a mixed-geography measure a bare address can open a county
      // comparison instead of the paginated observation table.
      if (geoTypes.length > 1 && next.size === 1) next.set("comparison", "observations");
      if (n > 1) next.set("page", String(n));
      return html("?" + next);
    };
    const more = result.total_is_lower_bound ? rows.length === result.size : page < pages;
    const pager = page > 1 && !rows.length ? `<p class="data-pager">No rows on this page. <a href="${pageHref(1)}">Return to first page</a></p>`
      : page > 1 || more ? `<p class="data-pager">${page > 1 ? `<a href="${pageHref(page - 1)}">Previous</a> · ` : ""}Page ${page}${result.total_is_lower_bound ? "" : " of " + pages}${more ? page < 500 ? ` · <a href="${pageHref(page + 1)}">Next</a>` : " · Narrow the filters to see more rows." : ""}</p>` : "";
    return {
      status: 200, title: measure.label,
      content: `${explorerReturn(params) || (answer ? `<p class="measure-back">${comparisonReturn(measure, fromFinances)}</p>` : "")}
      <h1>${html(measure.label)}</h1>
      ${answer || `<p class="lede">${html([unitWithEstimate(measure.dataset_id, scale.unit), (measure.period_start || sourceYears) && (release ? "BRFSS survey year " : "") + extent, onlyIn, counted?.short].filter(Boolean).join(" · "))}</p>`}
      ${answer && counted ? `<p class="lede">${html(counted.short)}</p>` : ""}
      ${lookAlike(measure.label, measure.id) ? `<p class="lede">${html(lookAlike(measure.label, measure.id))}</p>` : ""}
      <div class="measure-toolbar">${views}
      <details class="measure-tools"><summary>Filters${activeFilters.length ? ` · ${activeFilters.length}` : ""}</summary>
      <form class="data-filters" method="get" action="${commonsPath}">
        <input type="hidden" name="measure" value="${html(measure.id)}">
        ${params.has("from_explorer") ? `<input type="hidden" name="from_explorer" value="${html(params.get("from_explorer")!)}">` : ""}
        <input type="hidden" name="comparison" value="${benchmark ? "counties" : "observations"}">
        ${benchmark && params.get("reference") ? `<input type="hidden" name="reference" value="${html(params.get("reference")!)}">` : ""}
        ${countyChoices.length > 1 || params.getAll("county").length ? `<fieldset><legend>${isIrs ? "Mailing counties" : "Counties"}</legend>${countyChoices.map((c) => `<label class="check"><input type="checkbox" name="county" value="${c}"${params.getAll("county").includes(c) ? " checked" : ""}> ${c}</label>`).join("")}</fieldset>` : ""}
        ${isIrs && reviewedFacilityCounties.length ? `<label>Verified facility county <select name="facility_county" aria-describedby="facility-county-note"><option value="">All</option>${reviewedFacilityCounties.map((c) => `<option value="${c.fips}"${facilityCounty === c.fips ? ' selected' : ''}>${html(c.name)}</option>`).join("")}</select></label>
        <p class="muted filter-note" id="facility-county-note">Filing organizations whose return lists a reviewed facility in this county. Mailing county can differ. Amounts cover the whole filing organization. Reviewed counties: ${html(reviewedFacilityCounties.map((c) => c.name).join(", "))}.</p>` : ""}
        ${select("geo_type", "Geography", geoTypes, (v) => geoLabels[v] ?? v)}
        ${select("geo_id", isIrs ? "Filing organization" : "Geography ID", [...filingNames.keys()], (id) => filingNames.get(id) ?? id)}
        ${isIrs ? select("fiscal_end_year", "Fiscal year end", [...(periods ?? [])].reverse())
          : `${select("period", periodLabel, periods ?? [])}${select("sex", "Sex", sexes ?? [])}${select("race", "Race or ethnicity", races ?? [])}${select("age", "Age", ages ?? [])}${select("other", labels === defaultColumnLabels ? "Other group" : labels.group, others ?? [], (v) => isReadmissions ? footnoteText(readmissionsId, v) ?? v : v)}`}
        <label>Order <select name="sort"><option value="">By place</option><option value="value"${params.get("sort") === "value" ? " selected" : ""}>Highest value first</option></select></label>
        <button class="button primary" type="submit">Show values</button>
        ${activeFilters.length ? `<a href="${html(reset)}">Clear filters</a>` : ""}
      </form></details></div>
      ${facilityReviewed ? "" : `<p class="data-notice" role="status">${html(facilityCountyNotReviewed(facilityCounty!))}</p>`}
      ${result.total === 0 && places2025Datasets.has(measure.dataset_id) ? placesCoverageNote : ""}
      ${!answer && !benchmark && activeFilters.length ? `<p class="measure-scope">${activeFilters.map(html).join(" · ")}</p>` : ""}
      ${rows.length && measure.id === costReportMargin && (!answer || !String(single?.marks).includes("net patient revenue alone")) ? `<p class="data-notice"><strong>Check the denominator.</strong> When CMS leaves other income blank, the Desk divides net income by net patient revenue alone. Compare the same fiscal dates. Check the notes before ranking providers.</p>` : ""}
      ${chartBody}
      ${annualIncome && rows.length && !reviewLoaded ? `<p class="data-notice"><strong>CMS amounts as filed.</strong> The Desk’s review isn’t available for this page right now. When net patient revenue is missing, some reports show a loss equal to operating expense. Check that figure in the same report before using patient-care income.</p>` : ""}
      ${annualIncome && reviewLoaded ? `<p class="data-notice"><strong>Two ways to check patient-care income.</strong> This page applies the Desk’s review. When net patient revenue is missing, some reports show a loss and others leave income blank. The annual file links below, including the CSV, JSON and source trace, keep CMS amounts as filed. To see exclusions when net patient revenue is missing, open the <a href="${commonsPath}?view=finances&amp;cms_metric=net-income-from-service-to-patients&amp;cms_rows=all#facilities">reviewed comparison for all providers</a>. Match the provider number, report and dates. Its downloads include <code>review_note</code>.</p>` : ""}
      <div class="measure-results"><h2>Observations</h2><span>${result.total.toLocaleString("en-US")}${result.total_is_lower_bound ? "+" : ""} ${result.total === 1 ? "value" : "values"}</span>${downloads}</div>
      ${isIrs ? `<p class="muted">Amounts cover the whole filing organization. <a href="${commonsPath}?view=finances">Hospital finances</a> has a profile for each one.</p>` : ""}
      ${confidence ? `<p class="data-source">Where available, the lower and upper limits give the <a href="${confidence.method_url}">${confidence.level_percent}% confidence interval</a> for the modeled prevalence.</p>` : ""}
      ${figureSource}
      ${scale.factor === 100 && !answer ? '<p class="muted">Charts show percentages. Source observations and downloads use proportions.</p>' : ""}
      ${!answer && rows.some((r) => missingValue(r, measure.id)) ? `<details class="measure-raw"><summary>Why values are missing</summary>
        ${[...new Set(rows.map((r) => missingValue(r, measure.id)))].map(m => m ? `<p><strong>${m[0]}</strong> · ${m[1]}</p>` : "").join("")}
        <p>Only reported values enter numeric comparisons. A reported zero counts. ${annualIncome && reviewLoaded ? "For the reviewed amounts, check <code>value_status</code> and <code>review_note</code> in the comparison download." : "Check <code>value_status</code> and <code>marks</code> in the download for availability and any notes."}</p></details>` : ""}
      ${(answer || benchmark || mapped) && rows.length ? `<details class="measure-raw"><summary>${scale.factor === 100_000 ? "Source rates per resident" : annualIncome && reviewLoaded ? "Show reviewed observation" : answer ? "Show raw observation" : hasInterval ? "Show values and intervals" : "Show source observations"}</summary>${table}</details>` : table}${pager}
      ${isIrs ? `<details class="use-snippet"><summary>IRS source fields</summary><p>${html(measure.source_field)}</p></details>` : ""}
      <details class="use-snippet"><summary>The same query through the API</summary><pre><code>curl -s ${html(JSON.stringify(apiQuery))}</code></pre></details>`,
    };
  }
  if (datasetId) {
    const dataset = (await datasets(db)).find((d) => d.id === datasetId && d.kind === "places");
    if (!dataset) return { status: 404, title: "Dataset not found", content: `<p>That dataset has no sites in the data commons. <a href="${commonsPath}?view=sites">See the site lists</a>.</p>` };
    const noun = serviceSiteIds.has(dataset.id) ? "sites" : "records";
    const content: unknown[] = [{ op: "=", content: { field: "dataset_id", value: dataset.id } }];
    const counties = normalizeCounties(params);
    const category = params.get("category") ?? "";
    if (counties.length) content.push({ op: "in", content: { field: "county", value: counties } });
    if (category) content.push({ op: "=", content: { field: "category", value: category } });
    const pageSize = 100;
    const lastPage = Math.floor(limits.from / pageSize) + 1;
    const page = Math.max(1, Math.min(lastPage, Math.trunc(Number(params.get("page"))) || 1));
    const filters = { op: "and", content };
    const offset = (page - 1) * pageSize;
    const result = await query(db, "places", { filters, sort: ["name:asc"], size: pageSize + 1, from: offset, facets: category ? [] : ["category"] }, [[dataset], new Map()]);
    const rows = (result.places ?? []).slice(0, pageSize);
    const hasNext = (result.places?.length ?? 0) > pageSize;
    const categories = (result.facets?.category ?? []).filter((r) => r.key);
    const [sitesFigure, changes] = await Promise.all([sitesInsights(db, dataset, counties, category, result, rows), placeReleaseChange(db, dataset)]);
    const pageUrl = (number: number) => sitesHref(dataset.id, counties, category, number);
    const pageExport = result.total > limits.size;
    const exportParams = new URLSearchParams({ filters: JSON.stringify(filters), sort: "name:asc", size: String(pageExport ? pageSize : limits.size) });
    if (pageExport) exportParams.set("from", String(offset));
    const apiQuery = html(`${origin}${commonsApi}/places?${exportParams}`);
    const details = (attrs: unknown) => Object.entries((attrs ?? {}) as Record<string, string>).map(([k, v]) => `<div><dt>${html(k)}</dt><dd>${/^https?:\/\//.test(v) ? externalLink(v, v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 45)) || html(v) : html(v)}</dd></div>`).join("");
    const scoped = Boolean(counties.length || category);
    const countText = siteCount(result.total) + (result.total_is_lower_bound ? "+" : "");
    const pageCount = Math.ceil(result.total / pageSize);
    const countyLabel = counties.length === 1 ? counties[0] + " County" : counties.join(", ");
    const covered = siteCounties.filter(([fips]) => siteCoverage(dataset.id, fips) !== false);
    const outside = counties.filter((name) => siteCoverage(dataset.id, countyFips(name)!) === false);
    const coverageNote = outside.length ? `Outside publisher coverage for ${outside.join(", ")}.` :
      dataset.id === regionalFoodSites ? "Summer meal sites ran in the 2025 season. Pennsylvania commodity food sites were listed in 2022. Check with the site before you go." :
      dataset.id === "regional:hrsa-health-center-sites" ? "Only selected HRSA Health Center Program sites with published addresses are included." :
      "This publisher’s list may omit locations. Check availability with the provider.";
    const heading = siteTitles[dataset.id] ?? dataset.title;
    // The two food lists cover different counties, so each links to the other.
    const otherFood = dataset.id === phillyFoodSites ? regionalFoodSites : dataset.id === regionalFoodSites ? phillyFoodSites : "";
    const companion = otherFood && (await datasets(db)).some((d) => d.id === otherFood)
      ? ` <a href="${sitesHref(otherFood)}">${html(siteTitles[otherFood]!)}</a>` : "";
    const chooseCounty = covered.length > 1, chooseCategory = categories.length > 1 || Boolean(category);
    const countSummary = result.distinct_water_systems !== undefined
      ? `${siteCount(result.distinct_water_systems)} distinct water systems · ${countText} system–county records`
      : `${countText} ${result.total === 1 ? noun.slice(0, -1) : noun}${countyLabel ? " in " + countyLabel : ""}`;
    const back = commonsPath + "?view=sites" + (counties.length === 1 ? "&county=" + encodeURIComponent(counties[0]!) : "");
    return {
      status: 200, title: dataset.title,
      content: `<div class="site-list"><nav class="site-crumbs" aria-label="Service site list"><a href="${html(back)}">Find service sites</a><a href="#site-source">Source information</a></nav>
      <header class="site-head"><div><h1>${html(heading)}</h1>
      <p class="site-release"><span>${html(dataset.publisher)}</span><span>${siteSourceDate(dataset)}</span></p></div>
      ${chooseCounty || chooseCategory ? `<details class="site-choose"><summary>${!chooseCounty ? "Filter by category" : (counties.length ? "Change county" : "Filter by county") + (chooseCategory ? " or category" : "")}</summary>
        <form class="site-filters" method="get" action="${commonsPath}"><input type="hidden" name="places" value="${html(dataset.id)}">
        ${chooseCounty ? `<fieldset><legend>Counties</legend><div>${covered.map(([, c]) => `<label><input type="checkbox" name="county" value="${c}"${counties.includes(c) ? " checked" : ""}>${c}</label>`).join("")}</div></fieldset>` : ""}
        ${chooseCategory ? `<label class="site-category">Category <select name="category"><option value="">All categories</option>${category ? `<option selected>${html(category)}</option>` : categories.map((r) => `<option value="${html(r.key)}">${html(r.key)} (${siteCount(r.n)})</option>`).join("")}</select></label>` : ""}
        <button class="button primary" type="submit">Show ${noun}</button></form>
      </details>` : ""}</header>
      <div class="site-summary"><strong>${html(countSummary)}</strong>${category ? `<span>Category: ${html(category)}</span>` : ""}
        ${scoped ? `<span>${siteCount(dataset.row_count)} in the full list</span><a href="${sitesHref(dataset.id)}">Clear filters</a>` : ""}</div>
      <p class="site-map-note">${html(coverageNote)}${companion}</p>
      ${changes}
      <nav class="site-jump" aria-label="Locations">${sitesFigure.hasMap ? '<a href="#site-map">Map</a>' : '<span>Map unavailable</span>'}<a href="#site-addresses">Addresses</a></nav>
      ${sitesFigure.caption ? `<p class="site-map-note">${html(sitesFigure.caption)}</p>` : ""}
      ${sitesFigure.chart}
      <section id="site-addresses" tabindex="-1"><div class="site-result-count"><h2>Addresses</h2><div class="site-downloads">
        ${pageExport && !rows.length ? "" : `<a href="${apiQuery}&amp;format=csv">${pageExport ? "Download this page as CSV" : "Download CSV"}</a>
        <a href="${apiQuery}">${pageExport ? "Page JSON" : "JSON"}</a>`}</div></div>
      ${rows.length ? '<label class="site-toggle"><input type="checkbox" aria-controls="site-table"> Table view</label>' : ""}
      ${rows.length ? `<div class="table-scroll"><table class="data-table site-results" id="site-table"><thead><tr><th scope="col">Name</th><th scope="col">Category</th><th scope="col">Address</th><th scope="col">County</th><th scope="col">${dataset.id === waterSites ? "Record date" : "Date"}</th><th scope="col">Details</th></tr></thead>
      <tbody>${rows.map((r) => {
        const fields = details(r.attributes);
        const attrs = r.attributes as Record<string, string> | null;
        const sample = dataset.id === waterSites ? attrs?.["Lead, system tap 90th percentile (mg/L)"] : null;
        const sampleNote = dataset.id === waterSites
          ? `<br><small>Lead 90th percentile (mg/L) · ${html(sample ?? "Unknown")}</small>` : "";
        const review = (r.attributes as Record<string, string> | null)?.["Address review"];
        const nameNote = (r.attributes as Record<string, string> | null)?.["Name note"];
        const listed = stateListHospital(dataset.id, r.id);
        const identity = !listed ? "" : [listed.closed && `<strong>${html(listed.closed)}</strong>`,
          listed.ccn ? `Medicare number <a href="${commonsPath}?view=hospital&amp;id=${encodeURIComponent(listed.ccn)}">${html(listed.ccn)}</a>` : html(listed.reason ?? "")]
          .filter(Boolean).map((line) => `<br><small>${line}</small>`).join("");
        // Some publishers already include city, state and postal code in the address.
        const street = String(r.address ?? "").trim();
        const parts = street.toLowerCase().split(/\s*,\s*/);
        const city = String(r.city ?? "").trim(), zip = String(r.zip ?? "").trim();
        const address = [street, !parts.includes(city.toLowerCase()) && city,
          !street.split(/[\s,]+/).includes(zip) && zip].filter(Boolean).join(", ");
        return `<tr><th scope="row">${html(String(r.name))}${nameNote ? `<br><small>${html(nameNote)}</small>` : ""}${identity}${sampleNote}</th><td>${r.category ? `<a href="${sitesHref(dataset.id, counties, String(r.category))}">${html(String(r.category))}</a>` : ""}</td><td>${html(address)}${review ? `<br><strong>${html(review)}</strong>` : ""}</td><td>${html(String(r.county ?? ""))}</td><td>${html(String(r.date || ""))}</td><td>${fields ? `<details><summary>Details<span class="sr-only"> for ${html(String(r.name))}</span></summary><dl>${fields}</dl></details>` : ""}</td></tr>`;
      }).join("")}</tbody></table></div>` : `<p>${page > 1 ? `No entries on this page. <a href="${pageUrl(1)}">First page</a>.` : "No sites match these filters."}</p>`}
      ${rows.length && (hasNext || page > 1) ? `<nav class="data-pager" aria-label="Site list pages">${page > 1 ? `<a href="${pageUrl(page - 1)}">Previous</a> · ` : ""}Page ${page}${result.total_is_lower_bound ? "" : ` of ${pageCount}`}${hasNext && page < lastPage ? ` · <a href="${pageUrl(page + 1)}">Next</a>` : ""}${hasNext && page === lastPage ? " · Narrow the county or category to see more entries." : ""}</nav>` : ""}</section>
      <section id="site-source" tabindex="-1"><h2>Source information</h2>
        ${coveragePanel([["Source", dataset.publisher], [noun === "sites" ? "Sites" : "Records", siteCount(dataset.row_count)], ["Publisher's update", dataset.source_updated ?? "Not stated"]])}
        ${sourceNote(result.sources.length ? result.sources : [dataset])}
      </section></div>`,
    };
  }
  const q = params.get("q") ?? "";
  const topic = params.get("topic") ?? "";
  const geoType = params.get("geo_type") ?? "";
  const datasetFilter = params.get("dataset") ?? "";
  const pageSize = 40;
  // Links from the original catalog used pages of 200. Keep their first result stable.
  const legacyOffset = (Number(params.get("measures_page") || 1) - 1) * 200;
  const requestedOffset = Number(params.get("measures_from") ?? legacyOffset);
  const measuresFrom = Number.isSafeInteger(requestedOffset) && requestedOffset > 0 ? requestedOffset : 0;
  const searched = Boolean(q || topic || geoType || datasetFilter);
  const sample = queryLinks("", "observations", observationsExample).page_api;
  const api = `<section id="api" class="record-section"><h2>API</h2>
        <p>Open the <a href="${commonsApi}">Data Commons index</a> for examples or the <a href="${openApiPath}">OpenAPI 3.1 description</a> for parameters and response fields. To find short sleep estimates, <a href="${commonsApi}/measures?q=sleep">look up the measure</a> and check the <a href="${commonsApi}/_mapping">available filters</a>. You can request JSON or CSV.</p>
        ${sample ? `<p>For Bucks and Camden counties, <a href="${html(sample)}">open the short sleep estimates as JSON</a> or <a href="${html(sample)}&amp;format=csv" download>download the CSV</a>. The age-adjusted percentages cover adults who sleep less than seven hours a day. Low and high give the 95% confidence interval. Check <code>value_status</code> for missing estimates and use JSON for the source and release.</p>` : ""}
        <pre tabindex="0" role="region" aria-label="Short sleep query with curl"><code>${html(`curl -s -X POST ${origin}${commonsApi}/observations \\
  -H 'content-type: application/json' \\
  -d '${JSON.stringify(observationsExample)}'`)}</code></pre>
        <p><a href="/discover/connect">Connect an assistant</a> to <code>${html(origin)}/mcp</code>. Use <code>find_editions</code> for dated answers or <code>find_measures</code> to explore the catalog. For more than 50 measures, follow <code>next_page</code> with the same filters until it is <code>null</code>. Retrieve the values with <code>query_data</code> and check each source with <code>trace_value</code>.</p>
      </section>`;
  // The commons opens on the explorer. It reads nothing here: its script asks for the cached data set.
  if (view === "explore" || (!searched && view !== "measures")) return explorerView(commonsApi, nonce,
    `<details class="commons-disclosure" id="api"><summary>API and downloads</summary>${api.replace(' id="api"', "")}</details>`, params, editionLinks(url, directory, true));
  const [list, found, topics] = await Promise.all([
    datasets(db),
    findMeasures(db, { q, topic: topic || undefined, geo_type: geoType || undefined, dataset_id: datasetFilter || undefined, size: pageSize, from: measuresFrom, catalog: true }),
    all<{ topic: string; n: number }>(db, "SELECT min(topic) AS topic,count(*) AS n FROM measures WHERE topic<>'' GROUP BY measures.topic COLLATE NOCASE").then(mergeTopics),
  ]);
  // The index lists one short set of topics. Measure pages and the API keep the publisher's own word.
  const displayTopic = (raw: string) => topicGroup(raw);
  const searchForm = `<form class="data-filters" method="get" action="${commonsPath}" role="search">
        <input type="hidden" name="view" value="measures">
        <label>Find a measure <input type="search" name="q" value="${html(q)}" placeholder="diabetes, poverty, overdose"></label>
        <label>Topic <select name="topic"><option value="">All topics</option>${topics.map((t) => `<option${t.topic === displayTopic(topic) ? " selected" : ""}>${html(t.topic)}</option>`).join("")}</select></label>
        <label>Geography <select name="geo_type"><option value="">Any</option>${Object.entries(geoLabels).map(([k, v]) => `<option value="${k}"${k === geoType ? " selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Dataset <select name="dataset"><option value="">All datasets</option>${list.filter((d) => d.kind === "observations").map((d) => `<option value="${html(d.id)}"${d.id === datasetFilter ? " selected" : ""}>${html(d.title)}</option>`).join("")}</select></label>
        <button class="button primary" type="submit">Find measures</button>
      </form>${places2025Datasets.has(datasetFilter) ? placesCoverageNote : ""}`;
  const datasetLink = (d: DatasetRow) => d.kind === "places" ? `<a href="${commonsPath}?places=${encodeURIComponent(d.id)}">${html(d.title)}</a>` : `<a href="${commonsPath}?dataset=${encodeURIComponent(d.id)}">${html(d.title)}</a>`;
  const indexParams = new URLSearchParams(params);
  if (topic) indexParams.set("topic", displayTopic(topic));
  const filteredTopics = found.topics?.map((t) => ({ ...t, topic: displayTopic(t.topic) }));
  // Nine observations could also represent several years for fewer counties.
  // Verify the actual geography on this page, bounded to small county series.
  const small = found.measures.filter((m) => m.n <= 9 && m.geo_types.length === 1 && m.geo_types[0] === "county");
  const coverage = small.length ? await all<{ measure_id: string; n: number }>(db,
    `SELECT measure_id,count(DISTINCT county_fips) AS n FROM observations WHERE measure_id IN (${marks(small)}) AND county_fips IN (${marks(Object.keys(countyNames))}) GROUP BY measure_id`,
    ...small.map((m) => m.id), ...Object.keys(countyNames)) : [];
  const countyCoverage = new Map(coverage.map((r) => [r.measure_id, r.n]));
  return measureCatalog({ directory, found, list, topics: filteredTopics ?? topics, countyCoverage, params: indexParams, searchForm, api, datasetLink,
    geoLabels, placesReleases, commonsPath, filtered: searched });
}

/** /discover/data */
export async function serveCommonsPage(request: Request, env: CommonsEnv, origin: string, nonce?: string, nav: DirectoryNav | Promise<DirectoryNav> = {}, cache: CommonsCache = {}): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const url = new URL(request.url);
  const earlier = earlierAddress(url.searchParams);
  if (earlier) return new Response(null, { status: 302, headers: { location: earlier, "cache-control": "no-store" } });
  // The page reads a measure or place list before its view, so only a plain price address is a row.
  const row = url.searchParams.get("view") === "prices" && !url.searchParams.get("measure") && !url.searchParams.get("places") && priceRowAddress(url.searchParams);
  if (row) return new Response(null, { status: 301, headers: { location: row, "cache-control": "public, max-age=86400" } });
  return buildCommonsPage(request, env, origin, nonce, nav, cache);
}

/** The commons once opened on one county comparison and a source list. Their addresses lead to what replaced them. */
function earlierAddress(params: URLSearchParams) {
  if (params.has("view") || params.has("measure") || params.has("places")) return "";
  const source = params.get("source_q");
  if (source) return commonsPath + "?" + new URLSearchParams({ view: "measures", source_q: source.slice(0, 100) }) + "#sources";
  const compare = params.get("compare");
  if (!compare) return "";
  const next = new URLSearchParams({ view: "explore", a: "series:" + compare.slice(0, 100) });
  for (const [from, to] of [["year", "period"], ["reference", "county"]] as const) if (params.get(from)) next.set(to, params.get(from)!.slice(0, 20));
  return commonsPath + "?" + next;
}

async function buildCommonsPage(request: Request, env: CommonsEnv, origin: string, nonce: string | undefined, nav: DirectoryNav | Promise<DirectoryNav>, cache: CommonsCache): Promise<Response> {
  const method = request.method.toUpperCase();
  const url = new URL(request.url);
  const view = url.searchParams.get("view") ?? "";
  let status = 200, title = "Data Commons", content = "";
  let freshness: Record<string, string> | undefined;
  try {
    if (!env.VALLEY_DATA_DB) throw new Error("unavailable");
    if (view === "start") return new Response(null, {
      status: 303, headers: { location: startDestination(url.searchParams), "cache-control": "no-store" },
    });
    if (view === "readmission-source" && url.searchParams.get("format") === "csv") {
      const selection = await readmissionSourceView(env.VALLEY_DATA_DB, url.searchParams, origin);
      if ("csv" in selection) return new Response(method === "HEAD" ? null : selection.csv, { headers: {
        "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
        "content-disposition": 'attachment; filename="hospital-readmissions-selection.csv"',
      } });
      return new Response(method === "HEAD" ? null : "Selection unavailable", { status: selection.status });
    }
    if (view === "hospital-index" && url.searchParams.get("format") === "csv") {
      const csv = await hospitalDirectoryCsv(env.VALLEY_DATA_DB, url.searchParams, origin);
      return method === "HEAD" ? new Response(null, csv) : csv;
    }
    ({ status, title, content } = await explorer(withProjections(env.VALLEY_DATA_DB, env, cache, request.signal), url, origin, nonce, env));
  } catch (error) {
    // The explorer normalizes its URL in place. Match the original selection.
    const snapshot = error instanceof Error && !(error instanceof QueryError) && interruptedReads.has(error)
      ? publishedCounty(origin, new URL(request.url).searchParams) : undefined;
    if (snapshot) {
      ({ title, content } = snapshotPage(snapshot));
      freshness = snapshotHeaders(snapshot);
    } else if ((view === "records" || view === "infections") && missingReviewedSchema(error)) {
      status = url.searchParams.has("id") ? 404 : 200;
      title = view === "records" ? "Reviewed records" : "Hospital infection comparisons";
      content = `<h1>${title}</h1><p>No reviewed records are available for this view. <a href="${commonsPath}">Explore the data commons</a>.</p>`;
    } else {
      status = error instanceof QueryError ? 400 : 503;
      content = `<h1>Data Commons</h1><p>${error instanceof QueryError ? html(error.message) : "The data commons is not available right now. Try again shortly."}</p>`;
    }
  }
  if (status === 503 && method === "GET") content += editionLinks(new URL(request.url), env);
  const p = url.searchParams;
  const section = view === "readmission-source" ? "compare" : p.get("measure") ? "measure" : p.get("places") ? "sites"
    : ["coverage", "records", "hospital-index", "hospital-sites", "hospital", "compare", "340b", "hospitals", "prices", rateSchedulesView, drugPricesView, codesView, "hospital-coverage", "infections", "finances", "sites", "comparisons", "neighborhoods", "explore", "history", "research"].includes(view) ? view
    : view === "measures" || ["q", "topic", "dataset", "geo_type"].some((key) => p.get(key)) ? "catalog" : "explore";
  const sectionSheets: Record<string, string> = {
    coverage: "commons-coverage.css", catalog: "commons-catalog.css", finances: "commons-finance.css", infections: "commons-infections.css",
    measure: "commons-measure.css", explore: "commons-explorer.css", records: "commons-reviewed-records.css", "hospital-index": "commons-hospital-directory.css", "hospital-sites": "commons-reviewed-records.css", hospital: "commons-hospital-directory.css", compare: "commons-hospital-directory.css", prices: "commons-reviewed-records.css", [drugPricesView]: "commons-reviewed-records.css", [codesView]: "commons-reviewed-records.css", "hospital-coverage": "commons-reviewed-records.css", hospitals: "commons-reviewed-records.css", sites: "commons-sites.css", history: "commons-reviewed-records.css",
  };
  const stylesheets = ["commons.css"];
  if (sectionSheets[section]) stylesheets.push(sectionSheets[section]);
  if (section === "history" || (section === "hospital-coverage" && p.has("site"))) stylesheets.push("commons-history.css");
  const hospitalSection = Boolean(hospitalTab(section));
  const costReport = section === "measure" && /^cms-hospital-cost-report-\d{4}\//.test(p.get("measure") ?? "");
  if (hospitalSection || costReport || (section === "records" && p.has("id"))) stylesheets.push("desk-hospitals.css");
  if (section === "340b") stylesheets.push("commons-340b.css"); // after desk-hospitals.css, which it refines
  if (section === drugPricesView || section === codesView) stylesheets.push("commons-pricing.css"); // likewise
  const scripts = section === "explore" ? ["commons-explorer.js"] : [];
  if (section === "sites" && content.includes('id="pin-')) scripts.push("commons-sites.js");
  if (section === codesView && content.includes('id="filing-compare"')) {
    stylesheets.push("commons-filings.css");
    scripts.push("commons-filings.js");
  }
  const drawing = /data-drawing="([a-z]+)"/.exec(content)?.[1];
  if (drawing) { stylesheets.push(`drawing-${drawing}.css`); scripts.push(`drawing-${drawing}.js`); }
  content = commonsNavigation(costReport ? "finances" : section, hospitalSection || costReport, researchActivityEnabled(env),
    (costReport ? new URLSearchParams(p.get("from_finances") ?? "").get("cms_county") : p.get(section === "finances" ? "cms_county" : "county")) || "") + content;
  const hasReviewedRecords = (section === "catalog" && !!env.VALLEY_DESK_DB) || ["research", "coverage", "records", "comparisons", "infections", "hospital-sites", "hospitals", "prices", rateSchedulesView, "hospital-coverage", "history", codesView, drugPricesView, "compare", "hospital-index"].includes(section);
  const body = renderDirectoryPage(
    { kind: "research", title, stylesheets, scripts, summary: "Compare counties and hospitals in the Delaware Valley. Explore regional measures, service sites, finances and reviewed publisher records.", path: commonsPath, canonical: url.search ? undefined : commonsPath, robots: url.search ? "noindex, follow" : undefined, content: `<article class="frame page data-page">${content}</article>` },
    noProjects, origin, nonce, { ...await nav, at: url.pathname + url.search }, env.CF_VERSION_METADATA?.id,
  );
  return new Response(method === "HEAD" ? null : body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": status === 200 && !hasReviewedRecords ? "public, max-age=300" : "no-store", ...freshness } });
}

export { compile };
