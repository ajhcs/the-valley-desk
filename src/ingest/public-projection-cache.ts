import { cacheSeconds, type CacheStore } from "./public-directory-cache";

export type ProjectionCache = {
  store: CacheStore;
  build: string;
  directoryDb?: object;
  observe?: (state: "hit" | "miss" | "shared") => void;
  waitUntil?: (work: Promise<unknown>) => void;
};

// Share only immutable projections on the same database binding. The key
// includes build, resolved filters, scope and current generation. Hydration
// and the visibility checks preceding lookup still belong to each reader.
const shareable = new Set(["directory-facet-ids", "directory-union-counts", "directory-list", "directory-search", "organization", "journal-summary", "journal-shelves", "journal-drawing"]);
const pendingBlocks = new WeakMap<object, Map<string, Promise<unknown>>>();

/** Only for public data. The caller supplies all selection inputs and reads
 * a fresh database revision before any lookup. Never reuse a failed read. */
export async function cachedProjection<T>(
  cache: ProjectionCache | undefined, name: string, inputs: unknown,
  revision: () => Promise<unknown>, read: () => Promise<T>, seconds = cacheSeconds,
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
    const hit = await cache.store.match(key);
    if (hit?.ok) {
      const value = await hit.json() as T;
      cache.observe?.("hit");
      return value;
    }
  } catch {
    return read();
  }
  const fill = async () => {
    cache.observe?.("miss");
    const value = await read();
    const save = async () => {
      await cache.store.put(key, Response.json(value, { headers: { "cache-control": "public, max-age=" + seconds } }));
    };
    const saving = save().catch(() => undefined);
    if (cache.waitUntil) cache.waitUntil(saving);
    else await saving;
    return value;
  };

  const db = cache.directoryDb;
  if (!db || !shareable.has(name)) return fill();
  let pending = pendingBlocks.get(db);
  if (!pending) pendingBlocks.set(db, pending = new Map());
  const shared = pending.get(key.url);
  if (shared) {
    cache.observe?.("shared");
    return shared as Promise<T>;
  }
  const work = fill();
  pending.set(key.url, work);
  try {
    cache.waitUntil?.(work.catch(() => undefined));
    return await work;
  } finally {
    pending.delete(key.url);
  }
}
