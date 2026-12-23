import type { CommonsDb } from "./commons";
import { dataFault } from "./commons-telemetry";
import { indexedFileRows } from "./filing-rows";

type Entry = { since: number; id: string; html: boolean; deliver: (response: Response) => void };
type Context = { waitUntil(work: Promise<unknown>): void };

// Only the named Durable Object receives checks. No HTTP route, object
// storage, price bucket, client identifiers or caller-supplied SQL.
export default { fetch: () => new Response(null, { status: 404 }) };

export class FilingChecks {
  private readonly waiting: Entry[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private running = 0;
  private readonly ctx: Context;
  private readonly db: CommonsDb;

  constructor(ctx: Context, env: { VALLEY_DATA_DB: CommonsDb }) {
    this.ctx = ctx;
    this.db = env.VALLEY_DATA_DB;
  }

  async fetch(request: Request) {
    if (request.method !== "POST" || request.url !== "https://filing.invalid/check")
      return new Response(null, { status: 404 });
    const body = await request.json().catch(() => null) as { id?: unknown; html?: unknown } | null;
    const id = body?.id, html = body?.html;
    if (typeof id !== "string" || !/^[a-f0-9]{16}$/.test(id) || typeof html !== "boolean")
      return new Response(null, { status: 400 });

    if (this.waiting.length >= 256) return this.busy();
    return new Promise<Response>(deliver => {
      this.waiting.push({ id, html, deliver, since: Date.now() });
      if (this.waiting.length === 1 || this.waiting.length === 32) this.drain();
    });
  }

  private busy() {
    return Response.json({ fault: "overloaded_queue", queued: true }, { status: 503 });
  }

  // Bound active reads and queued callers separately. While D1 is busy,
  // fill larger groups instead of accumulating many small, sealed queries.
  private drain() {
    clearTimeout(this.timer);
    this.timer = undefined;
    while (this.waiting.length && this.running < 2) {
      const age = Date.now() - this.waiting[0]!.since;
      if (age >= 7000) {
        this.waiting.shift()!.deliver(this.busy());
        continue;
      }
      if (age < 12 && this.waiting.length < 32) {
        this.timer = setTimeout(() => this.drain(), 12 - age);
        return;
      }
      // Detach synchronously before the first SQL attempt. Later arrivals
      // cannot inherit this snapshot, even for the very same filing.
      const entries = this.waiting.splice(0, 32);
      this.running++;
      this.ctx.waitUntil(this.read(entries).finally(() => {
        this.running--;
        this.drain();
      }));
    }
  }

  private async read(entries: Entry[]) {
    const ids = [...new Set(entries.map(entry => entry.id))];
    const html = entries.some(entry => entry.html);
    const start = Date.now();
    let retried = false;
    let rowsRead = 0;
    const lookup = () => indexedFileRows(this.db, ids, html, n => { rowsRead += n; });
    const info = (index: number) => ({ requests: entries.length, ids: ids.length, owner: index === 0, ms: Date.now() - start, rowsRead, retried });
    try {
      let rows;
      try {
        rows = await lookup();
      } catch (error) {
        // Match the Worker's bounded SELECT retry during a database import.
        // Never fan out a rejected batch into individual queries.
        if (dataFault(error) !== "import_running") throw error;
        retried = true;
        await new Promise(resolve => setTimeout(resolve, 200 + Math.floor(Math.random() * 200)));
        rows = await lookup();
      }
      entries.forEach(({ id, deliver }, i) => deliver(Response.json({ ...info(i), row: rows.get(id) ?? null })));
    } catch (error) {
      const fault = dataFault(error);
      entries.forEach(({ deliver }, i) => deliver(Response.json({ ...info(i), fault }, { status: 503 })));
    }
  }
}
