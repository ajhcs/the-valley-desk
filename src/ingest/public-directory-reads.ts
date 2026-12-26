import { databaseOverloaded, dataFault, type DataFault } from "../data/commons-telemetry";
import type { ResearchDb, Prepared, QueryResult } from "./public-directory-research";

// Statement text is used only to choose a fixed label. Never emit SQL, binds, paths or query strings.
function operation(sql: string) {
  if (sql.includes("research_list_pages")) return "savedList";
  if (sql.includes("research_sitemap_starts")) return "sitemapSeek";
  if (sql.includes("research_pair_pages")) return "pairedList";
  if (sql.includes("research_similar")) return "similar";
  if (sql.includes("research_search")) return "fullText";
  if (/^SELECT (o\.)?id FROM .* LIMIT \? OFFSET \?$/is.test(sql)) return "sortedIds";
  if (sql.includes("json_extract(record,'$.checked')")) return "sitemapSlice";
  if (sql.startsWith("SELECT count(*) n FROM research_visible WHERE kind=")) return "kindCount";
  if (sql.includes("research_summary_")) return "summary";
  if (sql.includes("directory_project_revision") || sql.includes("research_current_snapshot")) return "revision";
  if (sql.includes("FROM regional_data_visibility gate")) return "regionalDetail";
  if (sql.includes("_removals")) return "removals";
  if (sql.includes("research_visible")) return "records";
  if (sql.includes("research_listings")) return "catalog";
  return "other";
}

type Totals = { queries: number; rows: number; dbMs: number; missing: number };
const empty = (): Totals => ({ queries: 0, rows: 0, dbMs: 0, missing: 0 });

/** Preserve a failed result's category across the read helper without propagating the SQL or binds. */
export class DirectoryQueryError extends Error {
  readonly fault: DataFault;
  constructor(detail: unknown, fault = dataFault(detail)) {
    super("Directory query unavailable");
    this.fault = fault;
  }
}

/** One instance per request. Charge shared work only to the request that issues it. */
export class DirectoryReads {
  private readonly total = empty();
  private readonly operations: Record<string, Totals> = {};
  private readonly projections = { hit: 0, miss: 0, shared: 0 };
  private failures = 0;
  private calls = 0;
  private submitted = 0;
  private blocked: unknown;
  private pending = 0;
  private terminal?: { stage: string; fault: DataFault };
  private importRetries = 0;
  private readonly faults: Partial<Record<DataFault, number>> = {};

  private submit(size: number) {
    if (this.blocked) throw this.blocked;
    this.pending++;
    this.calls++;
    this.submitted += size;
  }

  unavailable(stage: string, error: unknown) {
    this.terminal = { stage, fault: error instanceof DirectoryQueryError ? error.fault : dataFault(error) };
  }

  // This is a single request-wide budget, including cases where a shared removal check failed.
  async retryImport(signal: AbortSignal) {
    if (this.terminal?.fault !== "import_running" || this.importRetries || this.blocked || signal.aborted) return false;
    await new Promise(resolve => setTimeout(resolve, 200 + Math.floor(Math.random() * 200)));
    // A parallel metadata read may still be in flight, or have reported overload during the wait.
    if (this.pending || this.blocked || signal.aborted) return false;
    this.importRetries++;
    this.terminal = undefined;
    return true;
  }

  importing() {
    return !this.blocked && this.terminal?.fault === "import_running";
  }

  retryAfter(regionalDetail: boolean) {
    if (this.blocked) return regionalDetail ? "10" : undefined;
    if (!this.importing()) return undefined;
    // Spread client retries across 30–45 seconds on routes without a server retry.
    return regionalDetail ? "5" : String(30 + Math.floor(Math.random() * 16));
  }

  private failed(error: unknown) {
    const fault = dataFault(error);
    this.faults[fault] = (this.faults[fault] ?? 0) + 1;
    this.failures++;
    if (databaseOverloaded(fault)) this.blocked = error;
  }

  projection = (state: "hit" | "miss" | "shared") => { this.projections[state]++; };

  private record(label: string, result: QueryResult) {
    const meta = result.meta;
    if (result.success === false) this.failed("error" in result ? result.error : "Directory query unavailable");
    for (const counter of [this.total, this.operations[label] ??= empty()]) {
      counter.queries++;
      if (typeof meta?.rows_read === "number") counter.rows += meta.rows_read;
      else counter.missing++;
      if (typeof meta?.duration === "number") counter.dbMs += meta.duration;
    }
  }

  observe(db: ResearchDb): ResearchDb {
    // D1 batch requires the original prepared objects. Keep their bindings and ordering intact.
    const raw = new WeakMap<Prepared, { statement: Prepared; label: string }>();
    const wrap = (statement: Prepared, label: string): Prepared => {
      const prepared: Prepared = {
        bind: statement.bind && ((...args) => wrap(statement.bind!(...args), label)),
        all: async () => {
          this.submit(1);
          try {
            const result = await statement.all();
            this.record(label, result);
            return result;
          } catch (error) { this.failed(error); throw error; }
          finally { this.pending--; }
        },
      };
      raw.set(prepared, { statement, label });
      return prepared;
    };
    return {
      identity: db,
      prepare: sql => wrap(db.prepare(sql), operation(sql)),
      batch: db.batch && (async statements => {
        const entries = statements.map(item => raw.get(item)!);
        this.submit(entries.length);
        try {
          const results = await db.batch!(entries.map(item => item.statement));
          results.forEach((result, i) => this.record(entries[i]?.label ?? "other", result));
          return results;
        } catch (error) { this.failed(error); throw error; }
        finally { this.pending--; }
      }),
    };
  }

  finish(route: string, response: Response | undefined, elapsedMs: number) {
    const status = response?.status ?? 0;
    const cache = response?.headers.get("x-directory-cache");
    if (this.terminal) console.error("directory_unavailable", this.terminal.stage, this.terminal.fault);
    const always = this.pending > 0 || this.importRetries > 0 || this.total.rows >= 5000
      || this.failures > 0 || status === 0 || status === 410 || status >= 500 || elapsedMs >= 5000;
    if (!always && Math.random() >= 0.01) return;
    console.log({
      event: "directory_reads", route, status, elapsedMs: Math.round(elapsedMs),
      cache: cache === "hit" || cache === "miss" ? cache : "bypass",
      projections: this.projections, sampleRate: always ? 1 : 0.01,
      // Parallel reads can outlive a failed sibling. Their final row counts are unknown at this point.
      calls: this.calls, submitted: this.submitted, pendingCalls: this.pending,
      faults: this.faults, importRetries: this.importRetries,
      terminalFault: this.terminal?.fault, terminalStage: this.terminal?.stage,
      httpFailure: status >= 500, overloaded: Boolean(this.blocked || (this.terminal && databaseOverloaded(this.terminal.fault))),
      ...this.total, failures: this.failures, operations: this.operations,
    });
  }
}
