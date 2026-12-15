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

export type CommonsTrace = {
  stage: string;
  dataRowsRead: number;
  dataQueries: number;
  dataFailures: number;
  retries: number;
  attempts: PriceAttempt[];
  mode?: "directory" | "record" | "code" | "uncoded" | "rows" | "codes" | "file";
};

const views = new Set(["prices", "coverage", "records", "hospital-coverage", "hospital-index", "hospitals",
  "history", "comparisons", "infections", "explore", "finances", "sites", "measures", "start"]);
const routes = new Set(["hospital-prices", "records", "coverage", "hospital-coverage", "observations",
  "places", "datasets", "geographies", "history", "explorer", "provenance", "hospital-finances"]);

function endpoint(url: URL) {
  const p = url.searchParams;
  const route = url.pathname.split("/")[4] || "";
  if (url.pathname.startsWith("/api/")) return "api/" + (routes.has(route) ? route : "other");
  const view = p.get("view") || "";
  return "page/" + (p.get("measure") ? "measure" : p.get("places") ? "places" :
    views.has(view) ? view : url.search ? "other" : "overview");
}

export async function observeCommons(request: Request, run: (trace: CommonsTrace) => Promise<Response>) {
  const start = Date.now();
  const trace: CommonsTrace = { stage: "handler", dataRowsRead: 0, dataQueries: 0, dataFailures: 0, retries: 0, attempts: [] };
  let status = 500;
  try {
    const response = await run(trace);
    status = response.status;
    return response;
  } finally {
    // Include recovered failures. Routine requests are sampled to bound log volume.
    const fault = status >= 500 || trace.dataFailures > 0 || trace.attempts.some(a => a.result !== "ok" && a.result !== "miss");
    if (fault || Math.random() < 0.01) {
      const colo = (request as Request & { cf?: { colo?: string } }).cf?.colo;
      console.log({
        event: "commons_response", endpoint: endpoint(new URL(request.url)), status,
        colo: colo && /^[A-Z]{3}$/.test(colo) ? colo : "unknown", sampleRate: fault ? 1 : 0.01,
        elapsedMs: Date.now() - start, ...trace,
      });
    }
  }
}
