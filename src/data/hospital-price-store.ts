import release from "../../scripts/regional-data/hospital-full-prices/price-release.json";
import groupsRelease from "../../scripts/regional-data/hospital-full-prices/groups-release.json";
import factsRelease from "../../scripts/regional-data/hospital-full-prices/facts-release.json";
import factsFiles from "../../scripts/regional-data/hospital-full-prices/facts-files.json";
import columnsRelease from "../../scripts/regional-data/hospital-full-prices/columns-release.json";
import bundledRanges from "../../scripts/regional-data/hospital-full-prices/columns-ranges.json";
import { Buffer } from "node:buffer";
import { columnInflateLimit, columnPricesSupported, columnRowLimit } from "./hospital-price-columns";
import type { CacheStore } from "../ingest/public-directory-cache";
import type { CommonsTrace, PriceAttempt } from "./commons-telemetry";

type IndexEntry = [part: number, offset: number, size: number, sha256: string];
type Index = Record<string, IndexEntry>;
type Release = { r2Only?: boolean; version: number; tag: string; bucketHashes: string[] };
type Range = { offset: number; length: number };
type BackingSource = "r2" | "github";
export type PriceBucket = {
  get(key: string, options?: { range: Range }): Promise<{ body: ReadableStream<Uint8Array> } | null>;
};
/** A fresh context per request, shared by that request's price reads. */
export type PriceContext = {
  filingChecks?: import("./filing-checks").FilingNamespace;
  store?: CacheStore;
  bucket?: PriceBucket;
  groupRelease?: string;
  columnRelease?: string;
  waitUntil?: (work: Promise<unknown>) => void;
  trace?: CommonsTrace;
  retried?: boolean;
};
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
const sha = async (bytes: Uint8Array<ArrayBuffer>) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
const hashPattern = /^[a-f0-9]{64}$/;
const indexLimit = 8 * 1024 * 1024;
const cachedIndexLimit = 8;
const cachedLocationLimit = 1024;

class AssetError extends Error {
  constructor(readonly reason: string, message: string, readonly transient = false, readonly bytes?: number) { super(message); }
}

async function takeBytes(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new AssetError("empty", "Empty price asset response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch {
      throw new AssetError("body_transport", "Price asset stream interrupted", true, size);
    }
    const { done, value } = chunk;
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new AssetError("oversize", "Oversize price asset response");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function objectKind(key: string): PriceAttempt["kind"] {
  if (key.endsWith("/meta.json.gz")) return "metadata";
  if (key.includes("/rows/") || key.includes("/groups/")) return "rows";
  if (key.includes("/codes/") || key.includes("/codes-page/")) return "codes";
  return key.endsWith("/uncoded.json.gz") ? "uncoded" : "other";
}

function createPriceAssetReader(tag: string, r2Only: boolean, fetcher: typeof fetch, allowRetry = true) {
  const base = "https://github.com/ajhcs/the-valley-desk/releases/download/" + tag + "/";
  const headers = { "Accept-Encoding": "identity", "User-Agent": "ValleyDesk-Hospital-Prices/1" };

  async function asset(
    ctx: PriceContext, kind: PriceAttempt["kind"], name: string, expected: string, range?: Range, limit = indexLimit,
  ) {
    if (!hashPattern.test(expected)) throw new AssetError("manifest", "Invalid price digest");
    const cacheKey = new Request("https://directory-cache.invalid/prices/" + tag + "/" + expected);
    const attempt = async (source: "edge" | "r2" | "github") => {
      const start = Date.now();
      const log: PriceAttempt = { kind, source, digest: expected.slice(0, 24), ms: 0, result: "ok",
        offset: range?.offset, expected: range?.length };
      const controller = new AbortController();
      const timer = source === "github" ? setTimeout(() => controller.abort(), 6000) : undefined;
      try {
        let response: Response;
        if (source === "edge") {
          const cached = await ctx.store!.match(cacheKey);
          if (!cached) { log.result = "miss"; return null; }
          if (cached.status !== 200) {
            await cached.body?.cancel();
            throw new AssetError("cache_status", "Unexpected price cache response");
          }
          response = cached;
        } else if (source === "r2") {
          const object = await ctx.bucket!.get(tag + "/" + name, range ? { range } : undefined).catch(() => {
            throw new AssetError("transport", "Price asset read failed", true);
          });
          if (!object) throw new AssetError("missing", "Price asset missing from bucket");
          response = new Response(object.body);
        } else {
          const end = range && range.offset + range.length - 1;
          response = await fetcher(base + name, {
            redirect: "follow", signal: controller.signal,
            headers: range ? { ...headers, Range: "bytes=" + range.offset + "-" + end } : headers,
          }).catch(() => {
            throw new AssetError(controller.signal.aborted ? "timeout" : "transport", "Price asset unavailable", true);
          });
          log.status = response.status;
          const valid = range ? response.status === 206 &&
            response.headers.get("content-range")?.startsWith("bytes " + range.offset + "-" + end + "/") :
            response.status === 200;
          if (!valid) {
            await response.body?.cancel().catch(() => undefined);
            const retry = [408, 500, 502, 503, 504].includes(response.status) && !response.headers.has("retry-after");
            throw new AssetError(response.status === 206 || response.status === 200 ? "range" : "http",
              range ? "Price asset range unavailable" : "Price release index unavailable", retry);
          }
        }
        const bytes = await takeBytes(response, range?.length ?? limit);
        log.bytes = bytes.length;
        if (range && bytes.length !== range.length) throw new AssetError("length", "Price object verification failed");
        if (await sha(bytes) !== expected) throw new AssetError("digest", range ?
          "Price object verification failed" : "Price index verification failed");
        return bytes;
      } catch (error) {
        log.result = "read_error";
        if (error instanceof AssetError) {
          log.result = controller.signal.aborted && error.transient ? "timeout" : error.reason;
          if (error.bytes !== undefined) log.bytes = error.bytes;
        }
        throw error;
      } finally {
        clearTimeout(timer);
        log.ms = Date.now() - start;
        ctx.trace?.attempts.push(log);
      }
    };
    if (ctx.store) {
      const hit = await attempt("edge").catch(() => null);
      if (hit) return hit;
    }
    const readBacking = async (source: BackingSource) => {
      try {
        return await attempt(source);
      } catch (error) {
        // At most one extra backing read across both stores and all assets.
        if (!allowRetry || ctx.retried || !(error instanceof AssetError && error.transient)) throw error;
        ctx.retried = true;
        if (ctx.trace) ctx.trace.retries++;
        await new Promise(resolve => setTimeout(resolve, 80 + Math.random() * 120));
        return attempt(source);
      }
    };
    // A private mirror is optional. Never fall back to a different release.
    let bytes = ctx.bucket ? await readBacking("r2").catch(() => null) : null;
    if (!bytes && r2Only) throw new AssetError("missing", "Private price facts unavailable");
    if (!bytes) bytes = await readBacking("github");
    if (!bytes) throw new AssetError("missing", "Missing price asset");
    if (ctx.store) {
      // Store a complete verified logical object, never an HTTP 206 response.
      const object = new Response(bytes, { headers: {
        "Content-Type": "application/octet-stream", "Cache-Control": "public, max-age=86400",
      } });
      const work = Promise.resolve().then(() => ctx.store!.put(cacheKey, object)).catch(() => undefined);
      if (ctx.waitUntil) ctx.waitUntil(work);
      else await work;
    }
    return bytes;
  }

  return asset;
}

/** The public handler verifies the current file and withdrawal state before
 * calling this reader. Each layer must independently satisfy the pinned digest. */
export function createHospitalPriceReader(revision: Release, fetcher: typeof fetch = fetch) {
  const { r2Only, version, tag } = revision;
  const bucketHashes = revision.bucketHashes.slice();
  const indexes = new Map<number, Index>();
  const pendingIndexes = new WeakMap<PriceContext, Map<number, Promise<Index>>>();
  // Keep small verified locations after their much larger index is evicted.
  const locations = new Map<string, { pack: string; expected: string; offset: number; length: number; indexHash: string }>();
  const asset = createPriceAssetReader(tag, !!r2Only, fetcher);

  function traceIndexHit(ctx: PriceContext, hash: string) {
    ctx.trace?.attempts.push({ kind: "index", source: "memory", result: "ok", digest: hash.slice(0, 24), ms: 0 });
  }

  function loadIndex(bucket: number, suffix: string, hash: string, ctx: PriceContext) {
    const pending = pendingIndexes.get(ctx) ?? new Map<number, Promise<Index>>();
    const existing = pending.get(bucket);
    if (existing) return existing;

    const work = (async () => {
      try {
        const bytes = await asset(ctx, "index", "index-" + suffix + ".bin", hash);
        const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"));
        const table = JSON.parse(new TextDecoder().decode(await takeBytes(new Response(stream), 32 * 1024 * 1024))) as Index;
        indexes.delete(bucket);
        indexes.set(bucket, table);
        if (indexes.size > cachedIndexLimit) indexes.delete(indexes.keys().next().value!);
        return table;
      } finally {
        pending.delete(bucket);
        if (!pending.size) pendingIndexes.delete(ctx);
      }
    })();
    pending.set(bucket, work);
    pendingIndexes.set(ctx, pending);
    return work;
  }

  async function locate(key: string, ctx: PriceContext) {
    const cached = locations.get(key);
    if (cached) {
      locations.delete(key);
      locations.set(key, cached);
      traceIndexHit(ctx, cached.indexHash);
      return cached;
    }

    const bucket = parseInt((await sha(new TextEncoder().encode(key))).slice(0, 2), 16) % 32;
    const suffix = String(bucket).padStart(2, "0");
    const hash = bucketHashes[bucket];
    let table = indexes.get(bucket);
    if (!table) {
      if (ctx.trace) ctx.trace.stage = "release_index";
      table = await loadIndex(bucket, suffix, hash, ctx);
    } else {
      indexes.delete(bucket);
      indexes.set(bucket, table);
      traceIndexHit(ctx, hash);
    }

    if (ctx.trace) ctx.trace.stage = "locate";
    if (!Object.hasOwn(table, key)) return null;
    const [part, offset, length, expected] = table[key];
    if (!Number.isSafeInteger(part) || part < 0 || !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(length) || length <= 0 || !Number.isSafeInteger(offset + length) ||
        typeof expected !== "string" || !hashPattern.test(expected)) {
      throw new AssetError("manifest", "Invalid price object location");
    }
    const location = {
      pack: "data-" + suffix + "-" + String(part).padStart(3, "0") + ".pack",
      expected, offset, length, indexHash: hash,
    };
    // Another request can finish reading this index while this one is waiting.
    locations.delete(key);
    locations.set(key, location);
    if (locations.size > cachedLocationLimit) locations.delete(locations.keys().next().value!);
    return location;
  }

  return async (key: string, ctx: PriceContext = {}): Promise<Uint8Array<ArrayBuffer> | null> => {
    if (!key.startsWith("hospital-prices/v1/") || key.includes("..") || key.length > 512) return null;
    if (version !== 1 || bucketHashes.length !== 32 || !/^hospital-prices-[a-f0-9]{24}$/.test(tag)) {
      throw new Error("Price release unavailable");
    }
    const location = await locate(key, ctx);
    if (!location) return null;
    const kind = objectKind(key);
    if (ctx.trace) ctx.trace.stage = kind;
    const { pack, expected, offset, length } = location;
    const bytes = await asset(ctx, kind, pack, expected, { offset, length });
    if (ctx.trace) ctx.trace.stage = "decode_" + kind;
    return bytes;
  };
}

const fullReader = createHospitalPriceReader(release);
const factsReader = createHospitalPriceReader({ ...factsRelease, r2Only: true });
// Grouped blocks are private and valid only for the exact pair of input releases.
const groupReader = groupsRelease.sources[0] === release.tag && groupsRelease.sources[1] === factsRelease.tag
  ? createHospitalPriceReader({ ...groupsRelease, r2Only: true }) : null;
const factsDigests = new Set(factsFiles.map(file => file.sha256));

export function getHospitalPriceObject(key: string, ctx?: PriceContext) {
  if (key.includes("/groups/")) {
    return ctx?.groupRelease === groupsRelease.tag && ctx.bucket && groupReader ? groupReader(key, ctx) : Promise.resolve(null);
  }
  const digest = key.match(/^hospital-prices\/v1\/files\/([0-9a-f]{64})\//)?.[1];
  return digest && factsDigests.has(digest) ? factsReader(key, ctx) : fullReader(key, ctx);
}

type ColumnFilePin = {
  id: string;
  source: string;
  rowCount: number;
  shardCount: number;
  indexSha256: string;
};
export type HospitalPriceColumnRelease = {
  version: number;
  tag: string;
  codec: string;
  r2Only: boolean;
  sources: readonly string[];
  files: Readonly<Record<string, ColumnFilePin>>;
};
/** Identity and counts from the current listing and authenticated gzip metadata. */
export type HospitalPriceColumnFile = {
  id: string;
  sha256: string;
  projection: string;
  rowCount: number;
  shardCount: number;
};
type ColumnFrame = [offset: number, length: number, sha256: string, inflatedBytes: number, rowCount: number];
const columnIndexLimit = 1024 * 1024;
const columnFrameLimit = 4 * 1024 * 1024;
const columnPackLimit = 512 * 1024 * 1024;

function readColumnIndex(index: unknown, pin: ColumnFilePin): ColumnFrame[] {
  if (!Array.isArray(index) || index.length !== pin.shardCount) throw new Error("Invalid column price index");
  let end = 0, totalRows = 0;
  for (const frame of index) {
    if (!Array.isArray(frame) || frame.length !== 5) throw new Error("Invalid column price range");
    const [offset, length, expected, inflated, rows] = frame;
    if (offset !== end || !Number.isSafeInteger(length) || length < 1 || length > columnFrameLimit
        || typeof expected !== "string" || !hashPattern.test(expected)
        || !Number.isSafeInteger(inflated) || inflated < 1 || inflated > columnInflateLimit
        || !Number.isSafeInteger(rows) || rows < 1 || rows > columnRowLimit) throw new Error("Invalid column price range");
    end += length;
    totalRows += rows;
    if (end > columnPackLimit) throw new Error("Oversize column price pack");
  }
  if (totalRows !== pin.rowCount) throw new Error("Invalid column price row count");
  return index;
}

// Verify the compact table against the exact same immutable index as R2.
// Decode just the requested filing on a cold isolate, never the whole catalog.
async function unpackRanges(encoded: string, pin: ColumnFilePin) {
  const table = Buffer.from(encoded, "base64");
  if (table.length !== pin.shardCount * 40) throw new Error("Incomplete column ranges");
  const frames: ColumnFrame[] = [];
  let offset = 0;
  for (let at = 0; at < table.length; at += 40) {
    const length = table.readUIntLE(at, 3);
    frames.push([offset, length, table.toString("hex", at + 8, at + 40), table.readUIntLE(at + 3, 3), table.readUInt16LE(at + 6)]);
    offset += length;
  }
  if (await sha(new TextEncoder().encode(JSON.stringify(frames))) !== pin.indexSha256) {
    throw new Error("Column index digest mismatch");
  }
  return readColumnIndex(frames, pin);
}

/** The overlay is optional and has no GitHub origin. Its manifest must identify
 * both source releases and the checked, current filing before any cached read. */
export function createHospitalPriceColumnReader(revision: HospitalPriceColumnRelease, compact: Readonly<Record<string, string>> = bundledRanges) {
  const { tag, files, sources } = revision;
  const enabled = columnPricesSupported && revision.version === 1 && revision.codec === "rank-columns-zstd-v1" && revision.r2Only
    && /^hospital-price-columns-[a-f0-9]{24}$/.test(tag)
    && sources.length === 2 && sources[0] === release.tag && sources[1] === factsRelease.tag;
  const asset = createPriceAssetReader(tag, true, fetch, false);
  const indexes = new Map<string, ColumnFrame[]>();
  const pendingIndexes = new WeakMap<PriceContext, Map<string, Promise<ColumnFrame[]>>>();

  return async (file: HospitalPriceColumnFile, shard: number, ctx?: PriceContext) => {
    if (!enabled || ctx?.columnRelease !== tag || !ctx.bucket || !hashPattern.test(file.sha256)
        || !Object.hasOwn(files, file.sha256) || !Number.isSafeInteger(shard) || shard < 0 || shard >= file.shardCount) return null;
    const pin = files[file.sha256]!;
    const source = file.projection === "hospital-price-facts-v1" ? "facts"
      : file.projection === "hospital-price-fields-v1" ? "fields" : undefined;
    if (!source || source !== pin.source || pin.id !== file.id || pin.shardCount !== file.shardCount
        || pin.rowCount !== file.rowCount || factsDigests.has(file.sha256) !== (source === "facts")) return null;

    const path = "files/" + file.sha256;
    let index = indexes.get(file.sha256);
    if (index) {
      ctx.trace?.attempts.push({ kind: "index", source: "memory", result: "ok", digest: pin.indexSha256.slice(0, 24), ms: 0 });
    } else {
      const pending = pendingIndexes.get(ctx) ?? new Map<string, Promise<ColumnFrame[]>>();
      let work = pending.get(file.sha256);
      if (!work) {
        work = (async () => {
          try {
            if (ctx.trace) ctx.trace.stage = "release_index";
            if (Object.hasOwn(compact, pin.indexSha256)) {
              const verified = await unpackRanges(compact[pin.indexSha256]!, pin);
              ctx.trace?.attempts.push({ kind: "index", source: "memory", result: "ok", digest: pin.indexSha256.slice(0, 24), ms: 0 });
              return verified;
            }
            const bytes = await asset(ctx, "index", path + "/index.json", pin.indexSha256, undefined, columnIndexLimit);
            return readColumnIndex(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), pin);
          } finally {
            pending.delete(file.sha256);
            if (!pending.size) pendingIndexes.delete(ctx);
          }
        })();
        pending.set(file.sha256, work);
        pendingIndexes.set(ctx, pending);
      }
      index = await work;
    }
    indexes.delete(file.sha256);
    indexes.set(file.sha256, index);
    if (indexes.size > cachedIndexLimit) indexes.delete(indexes.keys().next().value!);

    if (ctx.trace) ctx.trace.stage = "rows";
    const [offset, length, expected, inflatedBytes, rowCount] = index[shard]!;
    const bytes = await asset(ctx, "rows", path + "/rows.pack", expected, { offset, length });
    if (ctx.trace) ctx.trace.stage = "decode_rows";
    return { bytes, inflatedBytes, rowCount };
  };
}

export const getHospitalPriceColumn = createHospitalPriceColumnReader(columnsRelease);
