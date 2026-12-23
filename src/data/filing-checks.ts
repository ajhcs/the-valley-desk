import type { CommonsDb } from "./commons";
import type { DataFault } from "./commons-telemetry";
import { indexedFileRows, type IndexedFileRow } from "./filing-rows";

export type FilingNamespace = {
  idFromName(name: string): unknown;
  get(id: unknown, options: { locationHint: string }): { fetch(url: string, init: RequestInit): Promise<Response> };
};

type Reply = {
  requests: number; ids: number; owner: boolean; ms: number; retried: boolean;
  rowsRead: number; queued?: boolean; row?: IndexedFileRow | null; fault?: DataFault;
};

export async function checkFiling(db: CommonsDb, id: string, html: boolean) {
  if (!/^[a-f0-9]{16}$/.test(id)) return;
  const { filingChecks, trace } = db.prices ?? {};
  const direct = async () => (await indexedFileRows(db, [id], html)).get(id);
  if (!filingChecks) return direct();

  // Two coordinators share bursts across locations. Each gets only a public
  // filing identifier and whether any drug links need to be checked.
  const shard = parseInt(id[0]!, 16) % 2;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let response: Response;
  const timeout = new Error("Filing coordinator timed out");
  try {
    const key = filingChecks.idFromName("filings-v1-" + shard);
    const request = filingChecks.get(key, { locationHint: "enam" }).fetch("https://filing.invalid/check", {
      method: "POST", body: JSON.stringify({ id, html }),
    });
    response = await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timeout), 8000);
    })]);
  } catch (error) {
    if (error === timeout || (error as { overloaded?: boolean })?.overloaded) {
      if (trace) trace.filingUnavailable = error === timeout ? "timeout" : "overload";
      throw error;
    }
    // Transport failure still requires a new authoritative D1 read.
    if (trace) trace.filingTransportFallback = true;
    return direct();
  } finally {
    clearTimeout(timer);
  }
  const reply = await response.json() as Reply;
  const { requests, ids, owner, ms, retried } = reply;
  if (trace && reply.queued) trace.filingUnavailable = "queue";
  if (trace && !reply.queued) {
    trace.filingCheck = { requests, ids, owner, ms };
    if (owner) {
      trace.dataQueries += retried ? 2 : 1;
      trace.dataRowsRead += reply.rowsRead ?? 0;
    }
    if (retried) trace.dataImportRetries = 1;
  }
  if (!response.ok || reply.fault || reply.row === undefined) {
    if (trace) {
      const fault = reply.fault ?? "other";
      trace.dataFailures++;
      trace.dataFaults[fault] = (trace.dataFaults[fault] ?? 0) + 1;
    }
    throw new Error("Filing publication check unavailable");
  }
  if (reply.row && (reply.row.status !== "reported" || (reply.row.file_id && reply.row.file_id !== id)))
    throw new Error("Invalid filing response");
  return reply.row ?? undefined;
}
