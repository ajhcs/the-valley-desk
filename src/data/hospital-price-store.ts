import release from "../../scripts/regional-data/hospital-full-prices/price-release.json";

type Index = Record<string, [part: number, offset: number, size: number, sha256: string]>;
type Release = { version: number; tag: string; bucketHashes: string[] };
const hex = (bytes: Uint8Array) => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");

async function digest(bytes: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

async function takeBytes(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty price asset response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error("Oversize price asset response");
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

/** Each content-addressed release pins both the lookup tables and each individual byte range. */
export function createHospitalPriceReader(revision: Release, fetcher: typeof fetch = fetch) {
  const indexes = new Map<number, Index>();
  const base = "https://github.com/ajhcs/the-valley-desk/releases/download/" + revision.tag + "/";
  const headers = { "Accept-Encoding": "identity", "User-Agent": "ValleyDesk-Hospital-Prices/1" };
  async function index(bucket: number): Promise<Index> {
    const response = await fetcher(base + "index-" + String(bucket).padStart(2, "0") + ".bin", { headers, redirect: "follow" });
    if (!response.ok) throw new Error("Price release index unavailable");
    const bytes = await takeBytes(response, 8 * 1024 * 1024);
    if (hex(await digest(bytes)) !== revision.bucketHashes[bucket]) throw new Error("Price index verification failed");
    const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(new TextDecoder().decode(await takeBytes(new Response(stream), 32 * 1024 * 1024)));
  }
  return async (key: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    if (!key.startsWith("hospital-prices/v1/") || key.includes("..") || key.length > 512) return null;
    if (revision.version !== 1 || revision.bucketHashes.length !== 32 || !/^hospital-prices-[a-f0-9]{24}$/.test(revision.tag)) {
      throw new Error("Price release unavailable");
    }
    const bucket = (await digest(new TextEncoder().encode(key)))[0]! % revision.bucketHashes.length;
    let table = indexes.get(bucket);
    if (!table) {
      // Worker requests can share parsed data, but each request owns its in-flight I/O.
      table = await index(bucket);
      if (indexes.size >= 8) indexes.delete(indexes.keys().next().value!);
      indexes.set(bucket, table);
    }
    if (!Object.hasOwn(table, key)) return null;
    const [part, offset, size, expected] = table[key]!;
    const end = offset + size - 1;
    const pack = "data-" + String(bucket).padStart(2, "0") + "-" + String(part).padStart(3, "0") + ".pack";
    const response = await fetcher(base + pack, { redirect: "follow", headers: { ...headers, Range: "bytes=" + offset + "-" + end } });
    if (response.status !== 206 || !response.headers.get("content-range")?.startsWith("bytes " + offset + "-" + end + "/")) {
      await response.body?.cancel();
      throw new Error("Price asset range unavailable");
    }
    const bytes = await takeBytes(response, size);
    if (bytes.length !== size || hex(await digest(bytes)) !== expected) throw new Error("Price object verification failed");
    return bytes;
  };
}

export const getHospitalPriceObject = createHospitalPriceReader(release);
