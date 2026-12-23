/** Request spans report elapsed time. Workers freeze the clock during CPU-only
 * work, so use the Worker trace's CPU time for that part of the request. */
const pages = new Set(["publication", "study", "dataset", "institution", "county", "topic", "lab", "work", "works", "new", "regional-data"]);

/** A fixed page name. Paths and queries are never logged. */
export function pageName(path: string) {
  if (path === "/sitemap.xml") return "sitemapIndex";
  if (path.startsWith("/discover/sitemap/")) return "sitemapPart";
  if (path.startsWith("/api/directory/")) {
    const name = path.split("/")[3];
    return ["listings", "publications", "studies", "datasets", "projects", "regional-data"].includes(name) ? "api-" + name : "api";
  }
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
  private readonly open: string[] = [];
  // A reader who gives up ends the request before `finish`, so name the unfinished step while it waits.
  private readonly waiting = setTimeout(() => this.log("directory_waiting", { waitingFor: this.open.join(", ") || "unknown" }), slowMs);

  constructor(private readonly exposed: boolean, private readonly path: string) {}

  start(name: string) {
    const started = performance.now();
    this.open.push(name);
    return (state?: "warm" | "cold" | "fallback") => {
      this.open.splice(this.open.indexOf(name), 1);
      const duration = (performance.now() - started).toFixed(1);
      this.spans.push(name + ";dur=" + duration + (state ? ';desc="' + state + '"' : ""));
    };
  }

  async measure<T>(name: string, work: () => Promise<T>): Promise<T> {
    const end = this.start(name);
    try { return await work(); }
    finally { end(); }
  }

  private log(event: string, detail: Record<string, unknown>) {
    console.log({ event, page: pageName(this.path), ...detail, elapsedMs: Math.round(performance.now() - this.started), spans: this.spans.join(", ") });
  }

  stop() { clearTimeout(this.waiting); }

  finish(response: Response) {
    const elapsed = performance.now() - this.started;
    this.spans.push("directory;dur=" + elapsed.toFixed(1));
    if (elapsed >= slowMs) this.log("directory_slow", { status: response.status });
    if (!this.exposed) return response;
    const headers = new Headers(response.headers);
    headers.append("server-timing", this.spans.join(", "));
    return new Response(response.body, { status: response.status, headers });
  }
}
