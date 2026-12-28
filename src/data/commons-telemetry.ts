import type { Unit } from "./coverage-model";

/** No raw URLs, queries, codes, signed asset URLs, client IDs or exception text. */
export type PriceAttempt = {
  kind: "index" | "metadata" | "codes" | "rows" | "uncoded" | "other";
  digest: string;
  source: "memory" | "edge" | "r2" | "github";
  result: string;
  ms: number;
  bytes?: number;
  expected?: number;
  offset?: number;
  status?: number;
};

/**
 * Why a D1 query failed, as one of a fixed set of names. Messages can quote SQL or values, so only
 * the name is logged. Patterns follow Cloudflare's published D1 errors, most specific first.
 */
const faults = [
  ["import_running", /long-running (?:import|export)/i],
  ["overloaded_queue", /overloaded.*(?:queued|too many requests)/i],
  ["overloaded_resources", /overloaded/i],
  ["cpu_limit", /exceeded its CPU time limit/i],
  ["memory_limit", /exceeded its memory limit/i],
  ["timeout", /exceeded timeout|timed out/i],
  ["reset", /object to be reset|was reset|reset because/i],
  ["connection", /network connection lost|disconnected|cannot resolve D1/i],
  ["missing_table", /no such table/i],
  ["missing_column", /no such column/i],
  ["sql", /SQLITE_/],
] as const;
export type DataFault = (typeof faults)[number][0] | "other";

export function dataFault(error: unknown): DataFault {
  const text = String(error);
  return faults.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";
}

/** These rejections apply to the binding, including any compatibility fallback. */
export function databaseOverloaded(fault: DataFault) {
  return fault === "overloaded_resources" || fault === "overloaded_queue"
    || fault === "cpu_limit" || fault === "memory_limit";
}

export type CommonsTrace = {
  stage: string;
  /** One of the eight validated coverage units. Never copy the raw query here. */
  coverageUnit?: Unit;
  snapshot?: true;
  sharedProjectionFault?: DataFault;
  dataRowsRead: number;
  /** Physical submissions, including rejected ones. Only returned metadata measures rows. */
  dataQueries: number;
  dataResults?: number;
  dataMeasured?: number;
  dataLargeReads?: number;
  dataSkipped?: number;
  dataFailures: number;
  /** At most one SELECT can wait for an import and try again per request. */
  dataImportRetries?: number;
  /** Queries sent and not yet answered. */
  dataWaiting: number;
  /** The slowest query as the Worker waited for it, and the time D1 itself reports for that query. */
  dataSlowestMs: number;
  dataSlowestRunMs: number;
  dataFaults: Partial<Record<DataFault, number>>;
  retries: number;
  attempts: PriceAttempt[];
  filingCheck?: { requests: number; ids: number; owner: boolean; ms: number };
  filingTransportFallback?: boolean;
  filingUnavailable?: "overload" | "timeout" | "queue";
  mode?: "directory" | "record" | "code" | "uncoded" | "rows" | "codes" | "file";
};

// Workers advance Date.now() only at I/O, so CPU work can read as 0 or be added to the wait that follows it.
// Time outside SQL is therefore an upper bound on queueing and transport.
// A clock that steps back adds nothing.
type Clock = { open: number; at: number; wall: number; sum: number };
const clock = (): Clock => ({ open: 0, at: 0, wall: 0, sum: 0 });
/** Overlapping waits count once in wall and once each in sum. Waits still open count up to now. */
function advance(c: Clock, now: number, change = 0) {
  const passed = c.open ? Math.max(0, now - c.at) : 0;
  c.wall += passed;
  c.sum += passed * c.open;
  c.at = now;
  c.open += change;
}

// Held beside the trace, which is logged whole. A trace built elsewhere has no clocks and is not timed.
type Waits = { data: Clock; shared: Clock; directory: Clock; any: Clock; joins: number; timed: number; run: number; failed: number };
const clocks = new WeakMap<object, Waits>();

/** Times one physical call to the Commons database, until the returned function is called once with its outcome. */
export function timeCall(trace?: CommonsTrace) {
  const w = trace && clocks.get(trace);
  const start = Date.now();
  if (w) for (const c of [w.data, w.any]) advance(c, start, 1);
  return (duration: unknown, failed: boolean) => {
    if (!w) return;
    const now = Date.now(), waited = Math.max(0, now - start);
    for (const c of [w.data, w.any]) advance(c, now, -1);
    if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0) {
      w.timed += waited;
      w.run += duration;
    }
    if (failed) w.failed += waited;
  };
}

/** Times one wait for another caller's projection. That caller's own trace holds the D1 call. */
export function timeShared(trace?: CommonsTrace) {
  const w = trace && clocks.get(trace);
  if (w) {
    w.joins++;
    for (const c of [w.shared, w.any]) advance(c, Date.now(), 1);
  }
  return () => {
    if (w) for (const c of [w.shared, w.any]) advance(c, Date.now(), -1);
  };
}

/** Times a step that waits for the directory database, which has its own binding and is not counted in the data fields. */
export async function timeDirectory<T>(trace: object | undefined, work: T | PromiseLike<T>): Promise<T> {
  const w = trace && clocks.get(trace);
  if (w) for (const c of [w.directory, w.any]) advance(c, Date.now(), 1);
  try {
    return await work;
  } finally {
    if (w) for (const c of [w.directory, w.any]) advance(c, Date.now(), -1);
  }
}

/** Totals in ms up to now. Time outside SQL for timed calls is dataCallMs - dataUntimedMs - dataRunMs. */
function waitTotals(w: Waits, start: number, now: number) {
  for (const c of [w.data, w.shared, w.directory, w.any]) advance(c, now);
  return {
    dataWaitMs: w.data.wall,
    /** Less dataWaitMs, this is the overlap between calls. */
    dataCallMs: w.data.sum,
    dataRunMs: Math.round(w.run),
    /** Calls without a D1 duration: most failures, results without metadata and calls still open. */
    dataUntimedMs: w.data.sum - w.timed,
    dataFailedMs: w.failed,
    sharedWaits: w.joins,
    sharedWaitMs: w.shared.wall,
    directoryWaitMs: w.directory.wall,
    /** Everything else: app work, edge cache, limiter, R2, import retry delay. It also holds two D1 paths that
     * are not timed: the readmission and hospital list CSVs, and the filing coordinator. filingCheck.ms covers only
     * the coordinator's own read, without its queue or transport, and is absent when filingUnavailable is set. */
    otherMs: Math.max(0, now - start - w.any.wall),
  };
}

const views = new Set(["prices", "coverage", "records", "hospital-coverage", "hospital-index", "hospitals",
  "history", "comparisons", "infections", "explore", "finances", "sites", "measures", "start", "340b", "drug-prices", "codes"]);
const routes = new Set(["hospital-prices", "filing-index", "records", "coverage", "hospital-coverage", "observations",
  "answers", "graphics", "places", "datasets", "geographies", "history", "explorer", "provenance", "hospital-finances",
  "code-meanings", "codes", "drug-prices", "code-context", "search", "resolve", "hospitals", "340b", "counties"]);

function endpoint(url: URL) {
  const p = url.searchParams;
  const route = url.pathname.split("/")[4] || "";
  if (url.pathname.startsWith("/api/")) return "api/" + (routes.has(route) ? route : "other");
  const view = p.get("view") || "";
  return "page/" + (p.get("measure") ? "measure" : p.get("places") ? "places" :
    views.has(view) ? view : url.search ? "other" : "overview");
}

// A deployment can opt in to deterministic sampling for its own checks.
// This affects logging only. No request header, token or URL is logged.
async function releaseCheck(request: Request, expected?: string) {
  const value = expected && request.headers.get("X-TVD-Release-Check");
  if (!value || !/^[0-9a-f]{64}$/.test(value)) return false;
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") === expected;
  } catch { return false; }
}

/** Requests this slow are rare, so every one is logged. */
export const slowMs = 5000;

const location = (request: Request) => {
  const colo = (request as Request & { cf?: { colo?: string } }).cf?.colo;
  return colo && /^[A-Z]{3}$/.test(colo) ? colo : "unknown";
};

export async function observeCommons(request: Request, run: (trace: CommonsTrace) => Promise<Response>, checkDigest?: string) {
  const start = Date.now();
  const trace: CommonsTrace = { stage: "handler", dataRowsRead: 0, dataQueries: 0, dataResults: 0, dataMeasured: 0, dataLargeReads: 0, dataFailures: 0, dataWaiting: 0, dataSlowestMs: 0, dataSlowestRunMs: 0, dataFaults: {}, retries: 0, attempts: [] };
  const waits: Waits = { data: clock(), shared: clock(), directory: clock(), any: clock(), joins: 0, timed: 0, run: 0, failed: 0 };
  clocks.set(trace, waits);
  let status = 500;
  // A reader who gives up ends the request without reaching the log below.
  const waiting = setTimeout(() => {
    const now = Date.now();
    console.log({
      event: "commons_waiting", endpoint: endpoint(new URL(request.url)), colo: location(request),
      elapsedMs: now - start, ...trace, ...waitTotals(waits, start, now),
    });
  }, slowMs);
  try {
    const response = await run(trace);
    status = response.status;
    if (response.headers.get("x-data-freshness") === "snapshot") trace.snapshot = true;
    return response;
  } finally {
    clearTimeout(waiting);
    // Include recovered failures. Routine requests are sampled to bound log volume.
    const fault = status >= 500 || trace.filingTransportFallback || trace.dataFailures > 0 || trace.attempts.some(a => a.result !== "ok" && a.result !== "miss");
    const now = Date.now(), elapsedMs = now - start;
    // Taken with elapsedMs, before the check below can wait.
    const totals = waitTotals(waits, start, now);
    // A coalesced filing check can recover an import on another request's D1 budget.
    const always = fault || status === 410 || Boolean(trace.filingUnavailable || trace.sharedProjectionFault)
      || (trace.dataImportRetries ?? 0) > 0 || elapsedMs >= slowMs;
    const probe = await releaseCheck(request, checkDigest);
    if (always || probe || Math.random() < 0.01) {
      console.log({
        event: "commons_response", endpoint: endpoint(new URL(request.url)), status,
        httpFailure: status >= 500, overloaded: Object.keys(trace.dataFaults).some(key => databaseOverloaded(key as DataFault))
          || Boolean(trace.sharedProjectionFault && databaseOverloaded(trace.sharedProjectionFault)),
        colo: location(request), sampleRate: always || probe ? 1 : 0.01, probe,
        elapsedMs, ...trace, ...totals,
      });
    }
  }
}
