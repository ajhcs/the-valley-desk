import { QueryError } from "../data/commons-query";
import { dataFault, type DataFault } from "../data/commons-telemetry";
import { DirectoryQueryError } from "./public-directory-reads";
import { cacheSeconds, type CacheStore } from "./public-directory-cache";

export type ProjectionCache = {
  store: CacheStore;
  build: string;
  directoryDb?: object;
  signal?: AbortSignal;
  sharedFailure?: (fault: DataFault) => void;
  /** Called when this caller joins another's read. The returned function is called when its wait ends, however it ends. */
  sharedWait?: () => () => void;
  observe?: (state: "hit" | "miss" | "shared") => void;
  waitUntil?: (work: Promise<unknown>) => void;
};

// Each caller verifies its own generation. Share only the JSON that would
// enter the public cache, never a D1 promise, Response, stream or user state.
const shareable = new Set([
  "directory-facet-ids", "directory-union-counts", "directory-list", "directory-search",
  "organization", "journal-summary", "journal-shelves", "journal-drawing",
  "place-list-counties", "hospital-prices", "drawing-studies", "measure-options",
]);
type Block = { until: number; result?: { json: string } | { query: string } | { fault: DataFault } };
// D1 stops a query at 30 seconds. A shorter wait would fail readers whose answer is still coming.
const longestRead = 30_000;
// A pending entry is a key and a deadline. Finished text has its own limit in save().
const mostPending = 512;
const pendingBlocks = new WeakMap<object, Map<string, Block>>();

export class ProjectionTimeout extends Error {}

// Timers belong to the waiting request. A disconnected owner may never
// settle its I/O, so bound the wait and never replay a burst on timeout.
async function receive<T>(block: Block, { signal, sharedFailure }: ProjectionCache, decode: (json: string) => T): Promise<T> {
  for (let delay = 2; ; delay = Math.min(32, delay * 2)) {
    signal?.throwIfAborted();
    const result = block.result;
    if (result) {
      if ("json" in result) return decode(result.json);
      if ("query" in result) throw new QueryError(result.query);
      sharedFailure?.(result.fault);
      throw new DirectoryQueryError(undefined, result.fault);
    }
    const left = block.until - Date.now();
    if (left <= 0) {
      sharedFailure?.("timeout");
      throw new ProjectionTimeout("Public projection timed out");
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(delay, left)));
  }
}

/** Only for public data. The caller supplies all selection inputs and reads
 * a fresh database revision before any lookup. Never reuse a failed read. */
export async function cachedProjection<T>(
  cache: ProjectionCache | undefined, name: string, inputs: unknown,
  revision: () => Promise<unknown>, read: () => Promise<T>, seconds = cacheSeconds,
): Promise<T> {
  return project(cache, name, inputs, revision, read, seconds, {
    encode: JSON.stringify, decode: JSON.parse, hit: async r => await r.json() as T,
  });
}

// These two large, fixed public drawings are only ever returned as JSON.
// Share the immutable text and construct each Response in its own request.
export async function cachedStudiesJSON(
  cache: ProjectionCache | undefined, selection: "cohorts" | "recruitment",
  revision: () => Promise<unknown>, read: () => Promise<object>,
): Promise<string> {
  return project(cache, "drawing-studies", selection, revision, async () => JSON.stringify(await read()), 86400, {
    encode: text => text, decode: text => text,
    // A corrupt cached response must still be a miss.
    hit: async r => JSON.stringify(await r.json()),
  });
}

async function project<T>(
  cache: ProjectionCache | undefined, name: string, inputs: unknown,
  revision: () => Promise<unknown>, read: () => Promise<T>, seconds: number,
  format: { encode(value: T): string; decode(json: string): T; hit(response: Response): Promise<T> },
): Promise<T> {
  if (!cache?.build) return read();
  let key: Request;
  try {
    const version = await revision();
    if (!version) return read();
    const bytes = new TextEncoder().encode(JSON.stringify([cache.build, name, inputs, version]));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const id = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    key = new Request("https://directory-cache.invalid/projection/" + id);
  } catch {
    return read();
  }
  try {
    const hit = await cache.store.match(key);
    if (hit?.ok) {
      const value = await format.hit(hit);
      cache.observe?.("hit");
      return value;
    }
  } catch {
    // A cache outage is still a miss under the verified key. Let cold readers share one fill.
  }
  cache.signal?.throwIfAborted();
  const db = cache.directoryDb;
  let pending: Map<string, Block> | undefined;
  let block: Block | undefined;
  if (db && shareable.has(name)) {
    pending = pendingBlocks.get(db);
    if (!pending) pendingBlocks.set(db, pending = new Map());
    const now = Date.now();
    for (const [id, item] of pending) if (item.until <= now) pending.delete(id);
    const shared = pending.get(key.url);
    if (shared) {
      cache.observe?.("shared");
      const ended = cache.sharedWait?.();
      try {
        return await receive<T>(shared, cache, format.decode);
      } finally {
        ended?.();
      }
    }
    if (pending.size < mostPending) {
      block = { until: now + longestRead };
      pending.set(key.url, block);
    }
  }
  const release = () => {
    if (block && pending?.get(key.url) === block) pending.delete(key.url);
  };
  const fill = async () => {
    cache.observe?.("miss");
    let value: T;
    try {
      value = await read();
    } catch (error) {
      if (block) block.result = error instanceof QueryError ? { query: error.message }
        : { fault: error instanceof DirectoryQueryError ? error.fault : dataFault(error) };
      release();
      throw error;
    }
    const save = async () => {
      // The key names its generation, so a late answer is still correct. Keep it unless newer work took over.
      const current = pending?.get(key.url);
      if (block && current && current !== block) return;
      // Past its deadline, another reader may have already stored a replacement.
      if (block && Date.now() >= block.until && (await cache.store.match(key))?.ok) return;
      const json = format.encode(value);
      if (json === undefined) return;
      if (block) {
        block.result = { json };
        // Reserve no more text across pending cache writes than the original
        // 32 compact entries. A study drawing can use the otherwise idle space.
        let held = 0;
        for (const item of pending!.values()) {
          if (item.result && "json" in item.result) held += item.result.json.length;
        }
        if (held > 32 * 64 * 1024 || (name !== "drawing-studies" && json.length > 64 * 1024)) release();
      }
      await cache.store.put(key, new Response(json, { headers: {
        "content-type": "application/json", "cache-control": "public, max-age=" + seconds,
      } }));
    };
    const saving = save().catch(() => undefined).finally(() => {
      if (block) block.result ??= { fault: "other" };
      release();
    });
    if (cache.waitUntil) cache.waitUntil(saving);
    else await saving;
    return value;
  };
  const work = fill();
  if (block) cache.waitUntil?.(work.catch(() => undefined));
  return work;
}
