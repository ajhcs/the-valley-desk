/** Request spans report elapsed time. Workers freeze the clock during CPU-only
 * work, so use the Worker trace's CPU time for that part of the request. */
const pages = new Set(["publication", "study", "dataset", "institution", "county", "topic", "lab", "work", "works", "new", "regional-data"]);

/** A fixed page name. Paths and queries are never logged. */
function pageName(path: string) {
  if (path === "/") return "home";
  if (path.startsWith("/api/")) return "api";
  const name = path.split("/")[2] ?? "";
  return pages.has(name) ? name : "other";
}

/** Requests this slow are rare, so every one is logged. */
export const slowMs = 5000;

/** `exposed` also sends the spans to the reader in a Server-Timing header. */
export class DirectoryTimings {
  private readonly started = performance.now();
  private readonly spans: string[] = [];

  constructor(private readonly exposed: boolean, private readonly path: string) {}

  start(name: string) {
    const started = performance.now();
    return (state?: "warm" | "cold" | "fallback") => {
      const duration = (performance.now() - started).toFixed(1);
      this.spans.push(name + ";dur=" + duration + (state ? ';desc="' + state + '"' : ""));
    };
  }

  async measure<T>(name: string, work: () => Promise<T>): Promise<T> {
    const end = this.start(name);
    try { return await work(); }
    finally { end(); }
  }

  finish(response: Response) {
    const elapsed = performance.now() - this.started;
    this.spans.push("directory;dur=" + elapsed.toFixed(1));
    if (elapsed >= slowMs) {
      console.log({ event: "directory_slow", page: pageName(this.path), status: response.status, elapsedMs: Math.round(elapsed), spans: this.spans.join(", ") });
    }
    if (!this.exposed) return response;
    const headers = new Headers(response.headers);
    headers.append("server-timing", this.spans.join(", "));
    return new Response(response.body, { status: response.status, headers });
  }
}
