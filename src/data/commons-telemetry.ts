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
  let text: string;
  try { text = String(error); } catch { return "other"; }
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
  coverageMode?: "list" | "detail" | "csv";
  /** Counties, municipalities and tracts only. "measure" can name an unknown measure. An unknown preset is left out. */
  coverageQuestion?: "preset" | "measure";
  snapshot?: true;
  sharedProjectionFault?: DataFault;
  dataRowsRead: number;
  /** Submissions visible to the Worker, including rejections. D1's own retries are invisible. */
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
// Wait minus rounded SQL time is a diagnostic residual. It can include transport or even be slightly negative.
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
type Waits = {
  data: Clock; shared: Clock; directory: Clock; any: Clock;
  latest: number; joins: number; timed: number; run: number; failed: number;
  directoryStepFault?: DataFault;
  steps: CoverageStep[]; failedStep?: CoverageStep;
};
/** The database steps of a geographic coverage answer. "measure" checks a chosen measure before its values
 * are read. "sources" then reads what is active, so a withdrawal in between still hides the values. */
type CoverageStep = "measure" | "totals" | "periods" | "points" | "sources" | "find" | "history" | "boundary";
const clocks = new WeakMap<object, Waits>();

/** All overlapping intervals use the same clock. A backward step must not count an interval twice. */
function timestamp(w: Waits) {
  w.latest = Math.max(w.latest, Date.now());
  return w.latest;
}

/** Times one Commons binding call, until the returned function is called once with its outcome. */
export function timeCall(trace?: CommonsTrace) {
  const w = trace && clocks.get(trace);
  const start = w ? timestamp(w) : 0;
  if (w) for (const c of [w.data, w.any]) advance(c, start, 1);
  return (duration: unknown, failed: boolean) => {
    if (!w) return;
    const now = timestamp(w), waited = now - start;
    for (const c of [w.data, w.any]) advance(c, now, -1);
    if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0) {
      w.timed += waited;
      w.run += duration;
    }
    if (failed) w.failed += waited;
  };
}

function step(w: Waits, c: Clock, change: 1 | -1) {
  const now = timestamp(w);
  advance(c, now, change);
  advance(w.any, now, change);
}

/** Times one wait for another caller's projection. That caller's own trace holds the D1 call. */
export function timeShared(trace?: CommonsTrace) {
  const w = trace && clocks.get(trace);
  if (w) {
    w.joins++;
    step(w, w.shared, 1);
  }
  return () => {
    if (w) step(w, w.shared, -1);
  };
}

/** Names a coverage step while it is open and keeps the first one to fail. The caller waits on the
 * original promise, so this adds no turn of its own. A step can recover from a missing table. */
export function coverageStep<T>(trace: object | undefined, name: CoverageStep, work: Promise<T>): Promise<T> {
  const w = trace && clocks.get(trace);
  if (w) {
    w.steps.push(name);
    const close = () => { w.steps.splice(w.steps.indexOf(name), 1); };
    work.then(close, () => { close(); w.failedStep ??= name; });
  }
  return work;
}

function directoryStepFault(error: unknown): DataFault {
  try {
    // DirectoryQueryError retains a category but deliberately discards the original detail.
    // Only return a name from the fixed list, even for a foreign error with a fault property.
    if (error instanceof Error && "fault" in error) {
      const label = error.fault;
      const known = faults.find(([name]) => name === label);
      if (known) return known[0];
    }
    return dataFault(error);
  } catch { return "other"; } // Opaque rejections must propagate unchanged.
}

/** Times a step that waits for the directory database, which has its own binding and is not counted in the data fields. */
export async function timeDirectory<T>(trace: object | undefined, work: T | PromiseLike<T>): Promise<T> {
  const w = trace && clocks.get(trace);
  if (w) step(w, w.directory, 1);
  try {
    return await work;
  } catch (error) {
    // This step includes rendering. Keep its bounded category separate from Commons binding faults.
    if (w) {
      const fault = directoryStepFault(error);
      if (!w.directoryStepFault || databaseOverloaded(fault)) w.directoryStepFault = fault;
    }
    throw error;
  } finally {
    if (w) step(w, w.directory, -1);
  }
}

/** Copy the counters and timings together. Sibling calls can finish while the release check awaits. */
function snapshot(trace: CommonsTrace, w: Waits, start: number) {
  const now = timestamp(w);
  for (const c of [w.data, w.shared, w.directory, w.any]) advance(c, now);
  return {
    ...trace,
    dataFaults: { ...trace.dataFaults },
    attempts: trace.attempts.map(attempt => ({ ...attempt })),
    ...(trace.filingCheck && { filingCheck: { ...trace.filingCheck } }),
    elapsedMs: now - start,
    dataWaitMs: w.data.wall,
    /** Sum of call waits. Each concurrent call contributes separately. */
    dataCallMs: w.data.sum,
    dataRunMs: Math.round(w.run),
    /** Calls without a D1 duration: most failures, results without metadata and calls still open. */
    dataUntimedMs: w.data.sum - w.timed,
    dataFailedMs: w.failed,
    sharedWaits: w.joins,
    sharedWaitMs: w.shared.wall,
    directoryWaitMs: w.directory.wall,
    ...(w.directoryStepFault && { directoryStepFault: w.directoryStepFault }),
    ...(w.failedStep && { coverageFailedStep: w.failedStep }),
    ...(w.steps.length && { coverageOpenSteps: [...w.steps] }),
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
  const waits: Waits = { data: clock(), shared: clock(), directory: clock(), any: clock(), latest: start, joins: 0, timed: 0, run: 0, failed: 0, steps: [] };
  clocks.set(trace, waits);
  let status = 500;
  // A reader who gives up ends the request without reaching the log below.
  const waiting = setTimeout(() => {
    console.log({
      event: "commons_waiting", endpoint: endpoint(new URL(request.url)), colo: location(request),
      ...snapshot(trace, waits, start),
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
    const event = snapshot(trace, waits, start);
    const fault = status >= 500 || event.filingTransportFallback || event.dataFailures > 0 || event.attempts.some(a => a.result !== "ok" && a.result !== "miss");
    // A coalesced filing check can recover an import on another request's D1 budget.
    const always = fault || status === 410 || Boolean(event.filingUnavailable || event.sharedProjectionFault)
      || (event.dataImportRetries ?? 0) > 0 || event.elapsedMs >= slowMs;
    const probe = await releaseCheck(request, checkDigest);
    if (always || probe || Math.random() < 0.01) {
      console.log({
        event: "commons_response", endpoint: endpoint(new URL(request.url)), status,
        httpFailure: status >= 500, overloaded: Object.keys(event.dataFaults).some(key => databaseOverloaded(key as DataFault))
          || Boolean(event.sharedProjectionFault && databaseOverloaded(event.sharedProjectionFault)),
        colo: location(request), sampleRate: always || probe ? 1 : 0.01, probe,
        ...event,
      });
    }
  }
}
