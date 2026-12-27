import { cachedProjection } from "../ingest/public-projection-cache";
import { checkFiling } from "./filing-checks";
import { displayName } from "./commons-hospital-directory";
import { indexedFileRows, type FileRow } from "./filing-rows";
import { priceCandidates, type ListedSite as Site, type Reporter } from "./hospital-price-names";
import { iconSymbols, iconUse } from "../ingest/public-directory-icons";
import { count, externalLink, html, searchInput } from "../ingest/public-directory-ui";
import type { CommonsDb } from "./commons";
import { backoff } from "./commons-backoff";
import { countyFull, countyLabel, countyNames } from "./commons-query";
import { itemRows, rowPart, type Item, type RowPart } from "./hospital-price-rows";
import { columnRowPart } from "./hospital-price-columns";
import { getHospitalPriceColumn, getHospitalPriceObject } from "./hospital-price-store";

// A keyed existence check per visible filing keeps the drug links in step with
// the active release. No grouping or full scan over payer prices.
async function pricedDrugs(db: CommonsDb, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const result = await db.prepare(`SELECT j.value AS file FROM code_meaning_release r CROSS JOIN json_each(?) j
    WHERE r.id=1 AND EXISTS (SELECT 1 FROM drug_price_files f
      WHERE f.generation=r.generation AND f.file=j.value)`).bind(JSON.stringify(ids)).all<{file:string}>();
  return new Set(result.results.map(row => row.file));
}

type ReadObject = (key: string) => Promise<Uint8Array | null>;
type FileInfo = {
  matched_hospital?: Reporter;
  id: string; prior_file_id?: string; publisher: string; name: string; locations: Site[]; counties: string[]; location_counties: string[]; file_county_fips: string[]; mrf_url: string | null;
  index_url: string | null; sha256: string | null; updated: string | null; original_status: string;
  source_id: string; record_id: string; unavailable_reason: string | null;
  price_projection?: string; full_price_status: string; full_price_reason: string | null; full_price_evidence_url: string | null; full_price_lookup_url: string | null;
  links: { page: string; hospital: string; drug_prices: string };
};
type Meta = { sha256: string; projection: string; layout?: string; format: "csv" | "json"; row_count: number; shard_count: number; uncoded_count: number;
  rate_guidance?: string; local_label_rows?: number; code_count: number; code_page_count: number; columns: string[] | null; index_buckets: string[]; metadata: unknown };
type Runs = { count: number; shards: [number, number][] };
type CodeIndex = { codes: Record<string, Runs> };
type Summary = Omit<Meta, "index_buckets" | "columns" | "metadata">;
type ReadPage = {
  mode: "files" | "file" | "codes" | "rows" | "record"; files?: FileInfo[]; file?: FileInfo; summary?: Summary;
  columns?: string[] | null; metadata?: unknown; codes?: [string, number][]; matches?: number; rows?: (Item & { shard?: number })[];
  shard?: number; next?: Record<string, string>; message?: string;
};
const api = "/api/data/v1/hospital-prices";
const pagePath = "/discover/data";
const prefix = "hospital-prices/v1";
const digest = /^[a-f0-9]{64}$/;
const pageKey = (n: number) => String(n).padStart(6, "0");
const formatError = () => { throw new Error("Price index object failed validation"); };
// This inventory contains only published bucket IDs. It schedules reads but
// cannot authorize a code or row. Every request still checks current metadata.
const recentCodeBuckets = new Map<string, readonly string[]>();
const codeBucketLimit = 64;
class PriceRequestError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function link(params: Record<string, string> = {}, json = false) {
  const qs = new URLSearchParams(json ? [] : [["view", "prices"]]);
  for (const [key, value] of Object.entries(params)) if (value !== "") qs.set(key, value);
  return (json ? api : pagePath) + (qs.size ? "?" + qs : "");
}
const rowPosition = /^(0|[1-9][0-9]{0,8})$/;
/**
 * A price row has one page and one JSON address: its file, revision, record and shard. Rows were once
 * linked again under every code, list and county that led to them, which gave crawlers over 100 million
 * addresses to follow. Those addresses lead here without a database or storage read.
 */
export function priceRowAddress(params: URLSearchParams, json = false) {
  if (params.has("include_linked")) return "";
  if (!["code", "uncoded", "browse", "size", "offset", "county"].some(key => params.has(key))) return "";
  if (params.has("browse") && params.get("browse") !== "rows" || params.has("code") && params.has("uncoded")) return "";
  const [file, sha256, record, shard] = ["file", "sha256", "record", "shard"].map(key => params.get(key) ?? "") as [string, string, string, string];
  if (!/^[a-f0-9]{16}$/.test(file) || !digest.test(sha256) || !rowPosition.test(record) || !rowPosition.test(shard)) return "";
  const kept = json ? [] : ["variant", "payer_page"].filter(key => rowPosition.test(params.get(key) ?? "")).map(key => [key, params.get(key)!]);
  return link({ file, sha256, record, shard, ...Object.fromEntries(kept) }, json);
}
function integer(params: URLSearchParams, key: string, fallback: number, max = 1_000_000_000) {
  const value = params.get(key);
  if (!value) return fallback;
  if (!/^(0|[1-9][0-9]*)$/.test(value) || Number(value) > max) throw new PriceRequestError(400, "Invalid " + key + ".");
  return Number(value);
}
export function priceDirectoryRevision(entries: unknown[]) {
  return sha(JSON.stringify(entries));
}

async function sha(s: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(bytes, (v) => v.toString(16).padStart(2, "0")).join("");
}

function files(db: CommonsDb) {
  // Every price-file or source edit rotates the directory revision in 0017.
  // Missing authority bypasses the cache. A directory hit never authorizes
  // a file, code, or record request.
  return cachedProjection(db.projections, "hospital-prices", null, async () => {
    const { results } = await db.prepare("SELECT nonce FROM price_directory_revision WHERE id=1").all<{ nonce: string }>();
    return results[0]?.nonce;
  }, () => readFiles(db));
}

async function readFiles(db: CommonsDb) {
  const rows = (await db.prepare(`SELECT r.id,r.source_id,r.status,r.fields,s.publisher
    FROM commons_records r JOIN commons_sources s USING (track,source_id)
    WHERE s.active=1 AND r.record_type='hospital-price-file' AND r.track='hospital-prices' ORDER BY r.id`)
    .all<{ id: string; source_id: string; status: string; fields: string; publisher: string }>()).results;
  return Promise.all(rows.map(priceFile));
}

async function priceFile(row: FileRow): Promise<FileInfo> {
  const f = JSON.parse(row.fields);
  const facts = f.price_projection === "hospital-price-facts-v1";
  const held = row.status !== "reported";
  const status = held ? "unavailable" : f.full_price_status || "pending";
  const lookup = facts || status !== "indexed" ? f.full_price_lookup_url || null : null;
  const hideSource = !!lookup || held;
  const locations: Site[] = hideSource ? f.locations.map(({ location, county_fips }: Site) => ({ location, county_fips })) : f.locations;
  const locationCounties = [...new Set(locations.map((site) => site.county_fips))];
  const fileCounties: string[] = typeof f.file_county_fips === "string" ? [f.file_county_fips] : f.file_county_fips ?? [];
  // The directory can name local campuses even when the extent of the publisher file is unassigned.
  const counties = fileCounties.length ? [...new Set(fileCounties)] : locationCounties;
  // Preserve links to a previously listed disclosure when a hospital rotates its file URL.
  const prior = f.full_price_status === "indexed" && f.prior_index_file_url;
  const id = (await sha(f.mrf_url)).slice(0, 16);
  return { id, publisher: row.publisher,
    ...(prior ? { prior_file_id: (await sha(prior)).slice(0, 16) } : {}),
    ...(facts ? { price_projection: f.price_projection } : {}),
    name: f.hospital_name_as_reported || locations.map((site) => site.location).join(" / "),
    locations, counties, location_counties: locationCounties, file_county_fips: fileCounties, mrf_url: hideSource || facts ? null : f.mrf_url, index_url: hideSource ? null : f.index_url ?? null,
    sha256: f.sha256 ?? null, updated: f.last_updated_on ?? null, original_status: row.status,
    source_id: row.source_id, record_id: row.id, unavailable_reason: f.reason ?? null,
    full_price_status: status, full_price_reason: f.full_price_reason ?? null, full_price_evidence_url: f.full_price_evidence_url ?? null, full_price_lookup_url: lookup,
    // The unified card resolves this file id to its hospital where the CCN crosswalk links them (404 otherwise).
    links: { page: link({ file: id, sha256: status === "indexed" && digest.test(f.sha256) ? f.sha256 : "" }),
      hospital: "/api/data/v1/hospitals/" + id, drug_prices: "/api/data/v1/drug-prices?file=" + id } };
}

function matchOrder(f: FileInfo) {
  return f.matched_hospital?.basis === "listed_location" ? 0 : f.matched_hospital ? 1 : 2;
}

// A profile alone cannot establish publication. Recheck the sealed locator,
// active source, reported record, current URL and digest before linking.
export async function namedPriceFiles(db: CommonsDb, text: string, inDirectory = false, county = "") {
  const linked = await priceCandidates(db, text, inDirectory);
  if (!linked) return;
  const rows = await indexedFileRows(db, linked.requested, false, undefined, linked.release);
  const available: FileInfo[] = [];
  for (const [id, row] of rows) {
    if (linked.sources.get(id) !== row.source_id) continue;
    const file = await priceFile(row);
    if (file.id !== id || file.full_price_status !== "indexed" || !file.sha256 || file.sha256 !== row.sha256 || !digest.test(file.sha256)) continue;
    const match = linked.match(file.locations, county);
    if (match) available.push({ ...file, matched_hospital: match });
  }
  if (available.length) return { hospital: linked.hospital, where: linked.where, files: available.sort((a, b) => matchOrder(a) - matchOrder(b)) };
}

async function indexedFile(db: CommonsDb, id: string, html: boolean) {
  const row = await checkFiling(db, id, html);
  if (!row) return;
  const file = await priceFile(row);
  if (file.id === id && file.full_price_status === "indexed" && file.sha256 === row.sha256) {
    return { file, hasDrugs: row.has_drugs === 1 };
  }
}

async function open(get: ReadObject, path: string) {
  const bytes = await get(prefix + "/" + path);
  if (!bytes) throw new PriceRequestError(503, "The published price index is temporarily unavailable.");
  const stream = new Response(new Uint8Array(bytes).buffer).body!;
  return new Response(path.endsWith(".gz") ? stream.pipeThrough(new DecompressionStream("gzip")) : stream);
}

async function read<T>(get: ReadObject, path: string): Promise<T> {
  return (await open(get, path)).json() as Promise<T>;
}

function nextShard(ranges: [number, number][], start: number) {
  for (const [lo, hi] of ranges) if (hi >= start) return Math.max(start, lo);
  return null;
}

// The optional code index duplicates only reviewed rows from sparse postings.
// Its source shard coordinates also work if a subsequent request uses the primary index.
const nativeShardLimit = 12;
async function groupedRows(get: ReadObject, path: string, bucket: string, code: string, matches: Runs) {
  const count = matches.shards.reduce((n, [lo, hi]) => n + hi - lo + 1, 0);
  if (count < 2 || matches.count > 12 * count) return;
  const prefix = path + "groups/" + bucket;
  try {
    const directory = await read<Record<string, number>>(get, prefix + ".json.gz");
    if (!Object.hasOwn(directory, code)) return;
    const part = directory[code]!;
    if (!Number.isSafeInteger(part) || part < 0) return;
    const block = await read<Record<string, [number, Item][]>>(get, prefix + "/" + pageKey(part) + ".json.gz");
    if (!Object.hasOwn(block, code) || block[code]!.length !== matches.count) return;
    const groups = new Map<number, Item[]>();
    let previous = -1;
    for (const [shard, row] of block[code]!) {
      if (row.n <= previous || !row.c.some(([value]) => value === code)) return;
      previous = row.n;
      if (!groups.has(shard)) groups.set(shard, []);
      groups.get(shard)!.push(row);
    }
    if (groups.size !== count) return;
    for (const [lo, hi] of matches.shards) for (let i = lo; i <= hi; i++) if (!groups.has(i)) return;
    return groups;
  } catch {
    // Absent or unverifiable auxiliary data cannot substitute for a source row.
    // Retry through the original pinned objects, whose errors still fail the request.
    return undefined;
  }
}

type FileLinks = { drugFiles?: Set<string>; readingObjects?: boolean; namesUnavailable?: boolean };
async function priceData(
  db: CommonsDb, params: URLSearchParams, get: ReadObject, links?: FileLinks, getColumn = getHospitalPriceColumn,
): Promise<ReadPage> {
  const county = params.get("county") || "", id = params.get("file") || "";
  if (county && !Object.hasOwn(countyNames, county)) throw new PriceRequestError(400, "Select a regional county.");
  if (params.has("include_linked") && (params.getAll("include_linked").length !== 1 ||
      params.get("include_linked") !== "1" || id || !params.get("q")?.trim()))
    throw new PriceRequestError(400, "Use include_linked=1 with a file directory search term, without a file ID.");
  if ((links || params.has("include_linked")) && !id && ["q", "county", "access", "file"].some(k => params.getAll(k).length > 1))
    throw new PriceRequestError(400, "Supply one value per directory filter.");
  const trace = db.prices?.trace;
  if (trace) {
    trace.stage = "price_directory";
    trace.mode = !id ? "directory" : params.has("record") ? "record" : params.has("code") ? "code"
      : params.has("uncoded") ? "uncoded" : params.get("browse") === "rows" ? "rows"
      : params.get("browse") === "codes" ? "codes" : "file";
  }
  const direct = id ? await indexedFile(db, id, !!links) : undefined;
  if (direct && links) links.drugFiles = new Set(direct.hasDrugs ? [id] : []);
  // A cached directory can suggest a filing, but cannot authorize its objects.
  const selected = (direct ? [direct.file] : await (id ? readFiles(db) : files(db))).filter((f) => !county || f.location_counties.includes(county));
  if (!id) {
    if (["browse", "code", "uncoded", "record", "shard", "offset", "page", "sha256"].some((key) => params.has(key))) {
      throw new PriceRequestError(400, "Select a price file.");
    }
    // The same small file catalog powers both the directory and its JSON.
    // Never fetch a row shard to search the publisher and campus names.
    const q = (params.get("q") || "").trim();
    if (q.length > 160) throw new PriceRequestError(400, "Use up to 160 characters to search files.");
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const access = params.get("access") || "";
    if (!["", "indexed", "publisher", "drugs"].includes(access)) throw new PriceRequestError(400, "Choose a file type from the list.");
    const drugFiles = access === "drugs" ? await pricedDrugs(db, selected.map(f => f.id)) : new Set<string>();
    // Preserve literal REST filters. The reader and assistant also ask for
    // files verified against the named hospital's reporting number.
    let profile: Awaited<ReturnType<typeof namedPriceFiles>>;
    if (q && (links || params.has("include_linked")) && access !== "publisher") {
      try {
        profile = await namedPriceFiles(db, q, true, county);
      } catch (error) {
        if (!links) throw error;
        links.namesUnavailable = true;
      }
    }
    const matches = !words.length && !access ? selected : selected.map(f => {
      const match = profile?.files.find(v => v.id === f.id && v.source_id === f.source_id && v.record_id === f.record_id && v.sha256 === f.sha256);
      return match?.matched_hospital && f.original_status === "reported" && f.full_price_status === "indexed"
        ? { ...f, matched_hospital: match.matched_hospital } : f;
    }).filter(f => {
      if (access === "indexed" && f.full_price_status !== "indexed") return false;
      if (access === "publisher" && f.full_price_status === "indexed") return false;
      if (access === "drugs" && !drugFiles.has(f.id)) return false;
      if (!words.length || f.matched_hospital) return true;
      const text = [f.name, f.publisher, f.id, ...f.locations.map(site => site.location)].join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    });
    if (profile) matches.sort((a, b) => matchOrder(a) - matchOrder(b));
    return { mode: "files", files: matches };
  }
  const file = selected.find((f) => f.id === id) ?? selected.find((f) => f.prior_file_id === id);
  if (!file) throw new PriceRequestError(404, "This price file is unavailable for this selection.");
  const pinned = params.get("sha256");
  if (pinned && pinned !== file.sha256) throw new PriceRequestError(409, "The file revision changed. Reopen its current index.");
  if ((params.has("code") || params.has("uncoded") || params.has("record")) && params.has("browse") && params.get("browse") !== "rows") throw new PriceRequestError(400, "Code or item selection requires row browsing.");
  const mode = params.get("browse") || (params.has("code") || params.has("uncoded") || params.has("record") ? "rows" : "file");
  if (!["codes","rows","file"].includes(mode)) throw new PriceRequestError(400, "Choose codes or rows.");
  if (file.full_price_status !== "indexed" || !file.sha256 || !digest.test(file.sha256)) {
    const message = file.full_price_reason || file.unavailable_reason || (file.original_status === "reported"
      ? "The publisher disclosure is available. Full price fields have not been released in the Commons."
      : "This price index is currently unavailable.");
    if (mode !== "file") throw new PriceRequestError(404, message);
    return { mode: "file", file, message };
  }
  let code = params.get("code")?.trim() || "";
  const uncoded = params.get("uncoded") || "";
  if ((params.has("code") && !code) || code.length > 500 || (params.has("uncoded") && uncoded !== "1") || (uncoded && code)) {
    throw new PriceRequestError(400, "Choose one exact code or uncoded items.");
  }
  const path = "files/" + file.sha256 + "/";
  if (links) links.readingObjects = true;
  const projection = file.price_projection ?? "hospital-price-fields-v1";
  const inventoryKey = projection + "/" + file.sha256;
  const codeIndex = (bucket: string) => read<CodeIndex | null>(get, path + "codes/" + bucket + ".json.gz");
  let readingMetadata = true;
  let readingCodeIndex = false;
  const metadata = read<Meta>(get, path + "meta.json.gz").finally(() => { readingMetadata = false; });
  const knownBuckets = code && mode === "rows" && params.has("record") ? recentCodeBuckets.get(inventoryKey) : undefined;
  const firstBucket = knownBuckets && sha(code).then(hash => hash.slice(0, 2)).catch(() => undefined);
  const firstIndex = firstBucket?.then(async bucket => {
    if (!readingMetadata || !bucket || !knownBuckets?.includes(bucket)) return undefined;
    readingCodeIndex = true;
    try {
      return { index: await codeIndex(bucket) };
    } catch (error) {
      return { error };
    } finally {
      readingCodeIndex = false;
      if (readingMetadata && trace) trace.stage = "metadata";
    }
  });
  const meta = await metadata;
  if (meta.projection !== projection || meta.sha256 !== file.sha256 || !["csv", "json"].includes(meta.format) || !Array.isArray(meta.index_buckets)
    || ![meta.shard_count, meta.row_count, meta.uncoded_count, meta.code_count, meta.code_page_count].every((v) => Number.isSafeInteger(v) && v >= 0)) formatError();
  recentCodeBuckets.delete(inventoryKey);
  if (recentCodeBuckets.size >= codeBucketLimit) recentCodeBuckets.delete(recentCodeBuckets.keys().next().value!);
  recentCodeBuckets.set(inventoryKey, meta.index_buckets.slice(0, 256).filter(bucket => typeof bucket === "string" && /^[a-f0-9]{2}$/.test(bucket)));
  const summary = {
    ...(file.price_projection ? { rate_guidance: "Formula text and notes omitted. A formula_required flag or percentage indicates a conditional rate. Check the basis and units before comparing." } : {}),
    layout: meta.layout, projection: meta.projection, sha256: meta.sha256, format: meta.format, row_count: meta.row_count, shard_count: meta.shard_count, code_count: meta.code_count,
    code_page_count: meta.code_page_count, uncoded_count: meta.uncoded_count };
  const base = { file: id, sha256: file.sha256, ...(county ? { county } : {}) };
  if (mode === "file") return { mode, file, summary, metadata: meta.metadata };
  if (mode === "codes") {
    const page = integer(params, "page", 0);
    if (page >= Math.max(1, meta.code_page_count)) throw new PriceRequestError(404, "Code page unavailable.");
    const list = meta.code_page_count ? await read<{ codes: [string, number][] }>(get, path + "codes-page/" + pageKey(page) + ".json.gz") : { codes: [] };
    return { mode, file, summary, codes: list.codes,
      next: page + 1 < meta.code_page_count ? { ...base, browse: "codes", page: String(page + 1) } : undefined };
  }
  let matches: Runs = { count: meta.row_count, shards: meta.shard_count ? [[0, meta.shard_count - 1]] : [] };
  if (uncoded) matches = meta.uncoded_count ? await read<Runs>(get, path + "uncoded.json.gz") : { count: 0, shards: [] };
  let bucket = "";
  if (code) {
    const lookupCode = async (value: string, first = false) => {
      bucket = (first ? await firstBucket : undefined) ?? (await sha(value)).slice(0, 2);
      if (!meta.index_buckets.includes(bucket)) return { count: 0, shards: [] };
      if (first && readingCodeIndex && trace) trace.stage = "codes";
      const prefetched = first ? await firstIndex : undefined;
      if (prefetched && "error" in prefetched) throw prefetched.error;
      const index = prefetched ? prefetched.index : await codeIndex(bucket);
      return index && Object.hasOwn(index.codes, value) ? index.codes[value]! : { count: 0, shards: [] };
    };
    matches = await lookupCode(code, !!firstBucket);
    // Some local fields were prose. Exact identifiers still take precedence.
    if (!matches.count && meta.local_label_rows && file.price_projection && code.includes(" ")) {
      code = "TVD-LOCAL-" + (await sha(code)).slice(0, 16);
      matches = await lookupCode(code);
    }
  }
  const size = integer(params, "size", 12, 50);
  if (size < 1) throw new PriceRequestError(400, "Page size must be between 1 and 50.");
  const start = integer(params, "shard", 0), offset = integer(params, "offset", 0);
  const record = params.has("record") ? integer(params, "record", -1) : null;
  let shard = nextShard(matches.shards, start);
  const result: ReadPage = { mode: record === null ? "rows" : "record", file, summary, matches: matches.count, columns: meta.columns, rows: [] };
  if (shard === null) {
    if (start || offset || record !== null) throw new PriceRequestError(404, "No source rows at this position.");
    return result;
  }
  result.shard = shard;
  const filtered = !!(code || uncoded);
  // The existing scanner is faster for unfiltered pages. Only look up a
  // column index when we need to filter a shard and grouping did not suffice.
  let useColumns = filtered && !!db.prices?.columnRelease;
  const columnFile = { id: file.id, sha256: meta.sha256, projection: meta.projection,
    rowCount: meta.row_count, shardCount: meta.shard_count };
  const sourceRows = async (index: number) => {
    if (useColumns) {
      try {
        const packed = await getColumn(columnFile, index, db.prices);
        if (packed) {
          const part = columnRowPart(packed.bytes, {
            code, uncoded: !!uncoded, format: meta.format, columns: meta.columns?.length ?? null,
            inflatedBytes: packed.inflatedBytes, expectedRows: packed.rowCount,
          });
          // Every shard named by the authenticated posting must have a match.
          if (part.length) return part;
        }
      } catch {
        // A missing, corrupt, or unavailable optional pack uses the original row object.
      }
      useColumns = false;
    }
    const part = await open(get, path + "rows/" + pageKey(index) + ".json.gz");
    return rowPart(await part.text(), code, !!uncoded);
  };
  const withNumber = (rows: RowPart, n: number) => {
    for (let i = 0; i < rows.length; i++) if (rows.number(i) === n) return rows.items(i, i + 1)[0];
    return undefined;
  };
  if (record !== null) {
    // Older clients pair each record with the page's starting shard. Source
    // numbers increase across shards. Even the largest page can touch at most
    // 50 matching shards, so a binary search needs at most six extra reads.
    const first = await sourceRows(shard);
    const match = withNumber(first, record);
    if (match) return { ...result, rows: [match] };
    // Without a code there is no list of shards to narrow the search, so it covers the rest of the file.
    if (first.length && record > first.number(first.length - 1)) {
      const candidates: number[] = [], most = filtered ? 49 : meta.shard_count;
      for (const [lo, hi] of matches.shards) {
        for (let s = Math.max(shard + 1, lo); s <= hi && candidates.length < most; s++) candidates.push(s);
        if (candidates.length === most) break;
      }
      let lo = 0, hi = candidates.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const index = candidates[mid]!;
        const rows = await sourceRows(index);
        if (!rows.length) formatError();
        if (record < rows.number(0)) hi = mid - 1;
        else if (record > rows.number(rows.length - 1)) lo = mid + 1;
        else {
          const found = withNumber(rows, record);
          if (found) return { ...result, shard: index, rows: [found] };
          break;
        }
      }
    }
    throw new PriceRequestError(404, "The selected source row is unavailable.");
  }
  // One item always fits in the current source shard. Skip the extra
  // directory and block reads even when this code spans many shards.
  const grouped = code && size > 1 ? await groupedRows(get, path, bucket, code, matches) : undefined;
  const limit = grouped ? size : filtered ? nativeShardLimit : 1;
  const items = result.rows!;
  let skip = offset;
  for (let i = 0; shard !== null && i < limit && items.length < size; i++) {
    const rows = grouped?.has(shard) ? itemRows(grouped.get(shard)!) : await sourceRows(shard);
    if (skip && skip >= rows.length) throw new PriceRequestError(404, "No source rows at this position.");
    if (!rows.length) formatError();
    const batch = rows.items(skip, skip + size - items.length);
    for (const row of batch) items.push(filtered ? { ...row, shard } : row);
    skip += batch.length;
    if (skip === rows.length) {
      shard = nextShard(matches.shards, shard + 1);
      skip = 0;
    }
  }
  if (shard !== null) result.next = { ...base, browse: "rows", ...(code ? { code } : {}), ...(uncoded ? { uncoded } : {}),
    size: String(size), shard: String(shard), offset: String(skip) };
  return result;
}

function failure(error: unknown) {
  return error instanceof PriceRequestError ? { status: error.status, message: error.message }
    : { status: 503, message: "Hospital price data are temporarily unavailable." };
}

export async function hospitalPricesApi(
  db: CommonsDb, params: URLSearchParams, get: ReadObject = key => getHospitalPriceObject(key, db.prices),
  getColumn = getHospitalPriceColumn,
) {
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*", "x-robots-tag": "noindex" };
  try {
    const data = await priceData(db, params, get, undefined, getColumn);
    return Response.json({ ...data, next: data.next ? link(data.next, true) : null }, { headers });
  } catch (e) {
    const { status, message } = failure(e);
    // `error` keeps the text it always carried; `message` matches the other Commons routes.
    return backoff(Response.json({ error: message, message }, { status, headers }), e);
  }
}

type Values = Record<string, unknown>;
type PriceVariant = { fields: Values; payers: Values[] };
const scalar = (v: unknown): string => v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
const display = (v: unknown) => scalar(v).trim() ? html(scalar(v)) : "Not stated";
const amountLabels: Record<string, string> = {
  gross_charge: "Gross charge (USD)", gross: "Gross charge (USD)", discounted_cash: "Discounted cash price (USD)",
  negotiated_dollar: "Negotiated amount (USD)", standard_charge_dollar: "Negotiated amount (USD)",
  negotiated_percentage: "Negotiated percentage", standard_charge_percentage: "Negotiated percentage",
  min: "Minimum negotiated amount (USD)", max: "Maximum negotiated amount (USD)",
  minimum: "Minimum negotiated amount (USD)", maximum: "Maximum negotiated amount (USD)",
  source_payer_plan_label: "Payer and plan", formula_required: "Depends on a formula", estimated_discounted_cash: "Estimated discounted cash (USD)",
  median_amount: "Median amount (USD)", estimated_amount: "Estimated amount (USD)",
};
const titleFor = (key: string) => {
  const normalized = key.toLowerCase().replace(/^standard_charge\|/, "");
  return Object.hasOwn(amountLabels, normalized) ? amountLabels[normalized]! : normalized.replaceAll("_", " ").replaceAll("|", " · ").replace(/^./, (s) => s.toUpperCase());
};
// Preserve the exact reported decimal, including significant digits beyond cents.
// Group the whole part as text so long amounts never pass through floating point.
function dollars(value: unknown) {
  const raw = scalar(value);
  const parts = /^(-?)(\d{1,32})(?:\.(\d+))?$/.exec(raw);
  if (!parts) return display(value);
  const whole = parts[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (parts[3] ?? "").padEnd(2, "0");
  return `<data value="${html(raw)}">${parts[1]}$${whole}.${cents}</data>`;
}

function payerLabel(value: unknown) {
  const parts = scalar(value).split("|").map(v => v.trim());
  return parts.length === 2 && parts[0] && parts[0] === parts[1] ? parts[0] : parts.join(" · ");
}

const anchor = (text: string, params: Record<string, string> = {}, json = false, fragment = "") => `<a href="${html(link(params, json) + fragment)}">${html(text)}</a>`;
const object = (x: unknown): Values => x && typeof x === "object" && !Array.isArray(x) ? x as Values : {};

function itemPrices(row: Item, columns: string[] | null, layout?: string): PriceVariant[] {
  if (typeof row.v === "string") {
    const item = JSON.parse(row.v);
    return (Array.isArray(item.standard_charges) ? item.standard_charges : []).map((charge: Values) => {
      const { payers_information: payers, ...fields } = charge;
      return { fields, payers: Array.isArray(payers) ? payers.map(object) : [] };
    });
  }
  const fields: Values = Object.create(null);
  if (layout === "eagleville-charges") {
    const header = (columns || []).map((name) => name.trim().toLowerCase());
    const lastAmount = header.indexOf("max negotiated rate");
    if (lastAmount < 0) return formatError();
    const aliases: Record<string, string> = { "gross charges": "gross_charge", "self pay cash price": "discounted_cash",
      "min negotiated rate": "minimum", "max negotiated rate": "maximum", "type": "type" };
    const payers: Values[] = [];
    for (const [i, key] of header.entries()) {
      const value = row.v[i];
      if (value == null || !value.trim()) continue;
      if (Object.hasOwn(aliases, key)) fields[aliases[key]!] = value;
      else if (i > lastAmount) payers.push({ source_payer_plan_label: columns![i], negotiated_dollar: value });
    }
    return [{ fields, payers }];
  }
  const wide = new Map<string, Values>();
  for (const [index, source] of (columns || []).entries()) {
    const label = source.trim(), parts = label.split("|"), value = row.v[index];
    if (value == null || !value.trim()) continue;
    if (parts[0]?.toLowerCase() === "standard_charge" && parts.length >= 3) {
      const payerPlan = parts.slice(1, -1).join("|");
      const rates = wide.get(payerPlan) || { source_payer_plan_label: payerPlan };
      rates[parts.at(-1)!.toLowerCase()] = value;
      wide.set(payerPlan, rates);
    } else fields[label.toLowerCase()] = value;
  }
  const payers = [...wide.values()];
  if (fields.payer_name || fields.plan_name) {
    const rate = Object.fromEntries(Object.entries(fields).filter(([k]) => /^(payer_name|plan_name|estimated_amount|methodology)$|negotiated|percentile|allowed_amount|formula_required|standard_charge\|(methodology|count|median_amount)/i.test(k)));
    payers.unshift(rate);
  }
  return [{ fields, payers }];
}

function itemPreview(row: Item, columns: string[] | null, layout?: string) {
  const variants = itemPrices(row, columns, layout);
  if (variants.length !== 1) return { rates: count(variants.length) + " charge variants", payer: "" };
  const { fields, payers } = variants[0]!;
  const rates: [string, unknown][] = [
    ["Gross", fields.gross_charge ?? fields["standard_charge|gross"]],
    ["Cash", fields.discounted_cash ?? fields["standard_charge|discounted_cash"]],
  ];
  let payer = "";
  if (payers.length === 1) {
    const p = payers[0]!;
    payer = [p.payer_name, p.plan_name, payerLabel(p.source_payer_plan_label)].filter(Boolean).map(scalar).join(" · ");
    const conditional = p.formula_required || p["standard_charge|formula_required"]
      || p.standard_charge_percentage || p.negotiated_percentage || p["standard_charge|negotiated_percentage"];
    rates.push([conditional ? "Negotiated (conditional)" : "Negotiated", p.standard_charge_dollar ?? p.negotiated_dollar ?? p["standard_charge|negotiated_dollar"]]);
  } else if (payers.length > 1) payer = count(payers.length) + " payer entries";
  return { rates: rates.filter(([,v]) => scalar(v).trim()).map(([label,v]) => `<span class="charge"><span>${label}</span> <b>${dollars(v)}</b></span>`).join(""), payer };
}

/** D202: price files of hospitals outside the nine counties. Penn Medicine Princeton is in Plainsboro; its file also covers Princeton House in Mercer County. */
const outsideRegion: Record<string, string> = { "6003faeadb2be3b5": "Middlesex County, NJ" };

const homepage = (url: string | null | undefined) => !!url && /^https:\/\/[^/?#]+\/?$/i.test(url);

function fileHeading(f: FileInfo, drugFiles = new Set<string>()) {
  const home = homepage(f.full_price_lookup_url);
  const publisherLink = externalLink(f.full_price_lookup_url, home ? "Hospital homepage" : "Hospital price lookup")
    || externalLink(f.mrf_url, f.sha256 ? "Original price file" : "Publisher file link");
  const links = [externalLink(f.index_url, "Publisher disclosure"),
    externalLink(f.full_price_evidence_url, "Source access and reuse terms")].filter(Boolean);
  const scope = f.locations.map((s) => `<li>${html(s.location)}, ${html(countyFull(s.county_fips))}
    ${s.source_page ? "<br>" + externalLink(s.source_page, "Hospital price transparency page") : ""}</li>`).join("");
  const indexed = f.full_price_status === "indexed";
  const title = displayName(f.name);
  const samePublisher = (s: string) => s.toLowerCase().replace(/^the /, "").replace(/[’']/g, "");
  const publisher = [samePublisher(f.publisher) !== samePublisher(title) && f.publisher, f.updated && "Updated " + f.updated].filter(Boolean).join(". ");
  const drug = drugFiles.has(f.id) ? `<a href="${html(pagePath + "?" + new URLSearchParams({ view: "drug-prices", file: f.id }))}">Drug prices vs. Medicare</a>` : "";
  return `<h1>${html(title)}</h1>${publisher ? `<p>${html(publisher)}</p>` : ""}${outsideRegion[f.id] ? `<p><b>${html(outsideRegion[f.id]!)}, outside the region</b>: the hospital is not in the nine counties</p>` : ""}
    ${publisherLink || drug ? `<p>${[drug, publisherLink].filter(Boolean).join(" · ")}${home && publisherLink ? " · Look for “price transparency” on the hospital’s site." : ""}</p>` : ""}
    <details class="methods"${indexed ? "" : " open"}><summary>Sources and methods</summary>
      ${title !== f.name ? `<p>Filed as ${html(f.name)}</p>` : ""}
      ${links.length ? `<p>${links.join("<br>")}</p>` : ""}
      ${f.price_projection ? "<p>This index includes the published amounts and codes. For service descriptions, notes and formulas, see the publisher’s file. Compare rates with matching units and payment terms. A patient’s bill depends on their coverage and care.</p>" : ""}
      ${f.file_county_fips.length ? "" : "<p>County filters use named hospital locations. The full file’s geographic extent is unassigned.</p>"}
      <strong>Reporting locations (${count(f.locations.length)})</strong><ul>${scope}</ul>
    </details>`;
}

type Extract = { id: string; source_id: string; subject_id: string; county_fips: string | null; scope: string; items: number; sample_items: number; download: string; retrieved: string | null; same_file: number };
const extractTrack = "hospital-price-extracts";
function extractLink(label: string, fields: Record<string,string> = {}) {
  return `<a href="${html(pagePath + "?" + new URLSearchParams({ view: "records", track: extractTrack, ...fields }))}">${html(label)}</a>`;
}

/** D283: closed hospitals whose standardized prices are still offered, with the closing date and the date of the prices. */
const closedExtracts: Record<string, string> = { "facility:390116": "Closed 1 July 2025; prices dated December 2024" };

async function standardizedExtracts(db: CommonsDb, county: string, file?: FileInfo) {
  const all = (await db.prepare(`SELECT r.id,r.source_id,r.subject_id,r.county_fips,
      json_extract(r.fields,'$.file_scope_name') AS scope, json_extract(r.fields,'$.standardized_item_count') AS items, json_extract(r.fields,'$.selected_item_count') AS sample_items,
      json_extract(r.fields,'$.full_extract_url') AS download, json_extract(r.fields,'$.retrieved_on') AS retrieved,
      json_extract(r.fields,'$.hospital_source_url')=(SELECT json_extract(fields,'$.mrf_url') FROM commons_records WHERE id=?) AS same_file
    FROM commons_records r JOIN commons_sources s USING (track,source_id)
    WHERE s.active=1 AND r.track=? AND r.record_type='hospital-price-extract-inventory' AND r.status='reported'
      AND json_extract(r.fields,'$.full_extract_url') IS NOT NULL
    ORDER BY scope COLLATE NOCASE,r.id`).bind(file?.record_id || "", extractTrack).all<Extract>()).results;
  if (!all.length) return file ? "" : "<p>No standardized downloads are available.</p>";
  const query = { record_type: "hospital-price-extract-inventory", status: "reported", ...(county ? { county_fips: county } : {}) };
  const browse = extractLink("Browse standardized price records" + (county ? " for " + countyFull(county) : file ? " for all hospitals" : ""), query);
  let rows = all.filter((row) => !county || row.county_fips === county);
  if (file) {
    // A publisher group can cover multiple sites. Use only exact source URLs or a reviewed site crosswalk.
    let subjects: { source: string; subject: string }[] = [];
    try {
      subjects = (await db.prepare(`SELECT DISTINCT json_extract(e.value,'$.source_id') AS source, json_extract(e.value,'$.subject_id') AS subject
        FROM hospital_coverage_sites s, json_each(s.domains,'$.prices.matches') e
        WHERE EXISTS (SELECT 1 FROM json_each(s.domains,'$.prices.matches') p
          WHERE json_extract(p.value,'$.source_id')='hospital-price-corpus' AND json_extract(p.value,'$.subject_id')=?)`)
        .bind("price-file:" + file.id).all<{source:string;subject:string}>()).results;
    } catch (error) {
      if (!String(error).includes("no such table: hospital_coverage_sites")) throw error;
    }
    rows = all.filter((row) => row.same_file || subjects.some((s) => s.source === row.source_id && s.subject === row.subject_id));
    if (!rows.length) return "";
  }
  const records = rows.map((r) => `<li>
    <strong>${extractLink(r.scope || r.subject_id, { id:r.id })}</strong>
    <span>${[count(r.items) + " items", r.county_fips && html(countyFull(r.county_fips)), closedExtracts[r.subject_id] && "<b>" + html(closedExtracts[r.subject_id]!) + "</b>", r.retrieved && "Retrieved " + html(r.retrieved)].filter(Boolean).join(" · ")}</span>
    <div class="hospital-actions">${externalLink(r.download, "Download JSONL.gz")}${r.sample_items ? extractLink("Sample records", { source_id:r.source_id,subject_id:r.subject_id,record_type:"hospital-price-extract-item" }) : ""}</div></li>`).join("");
  const table = records ? `<ul class="hospital-files">${records}</ul>` : "";
  return `<section class="price-extracts"><h2>Hospital Ledger standardized prices (CC0)</h2>
    <p>${browse}</p>
    ${file && county ? "<p>The downloads below cover matching sites across the file, including any outside the selected county.</p>" : ""}
    ${file ? table : records ? `<details><summary>Standardized downloads (${count(rows.length)})</summary>${table}</details>` : "<p>No standardized downloads are available in this county.</p>"}</section>`;
}

// The separate standardized inventory is organized by county and site, not
// by the publisher directory's name or file-type filters.
const filteredDirectory = (params: URLSearchParams) => Boolean(params.get("q")?.trim() || params.get("access"));

function fileDirectory(data: ReadPage, params: URLSearchParams, extracts: string, drugFiles: Set<string>, namesUnavailable = false) {
  const county = params.get("county") || "";
  const items = data.files || [];
  const options = Object.entries(countyNames).sort((a, b) => a[1].localeCompare(b[1])).map(([fips, name]) =>
    `<option value="${fips}"${county === fips ? " selected" : ""}>${html(name)}</option>`).join("");
  const q = (params.get("q") || "").trim();
  const access = params.get("access") || "";
  const types = [["", "All files"], ["indexed", "Indexed prices"], ["drugs", "Drug prices"], ["publisher", "Publisher only"]] as const;
  const clear = county || q || access ? anchor("Clear") : "";
  const indexedCount = items.filter(f => f.full_price_status === "indexed").length;
  const factsCount = items.filter(f => f.full_price_status === "indexed" && f.price_projection).length;
  const publisherCount = items.length - indexedCount;
  const downloads = filteredDirectory(params)
    ? anchor(county ? "Downloads for " + countyFull(county) : "All standardized downloads", { county }, false, "#standardized")
    : '<a href="#standardized">Standardized downloads</a>';
  const breakdown = [
    indexedCount && count(indexedCount) + " searchable " + (indexedCount === 1 ? "file" : "files"),
    publisherCount && count(publisherCount) + " publisher " + (publisherCount === 1 ? "listing" : "listings"),
  ].filter(Boolean).join(" and ");
  return `<div class="price-catalog">${iconSymbols(["hospital-drugs", "hospital-prices"])}<h1>Hospital price files</h1>
    <p>Find a hospital’s posted charges or <a href="${pagePath}?view=codes">look up a service across hospitals</a>.</p>
    <form id="research-form" class="research-search" action="${pagePath}" method="get" role="search">
      <input type="hidden" name="view" value="prices">
      ${searchInput(q, "Hospital, publisher or file ID", { accessibleLabel: "Find a hospital, campus, publisher or file ID", maxLength: 160 })}
    </form>
    <div class="filter-row"><div class="filter-controls">
      <label${county ? ' class="is-set"' : ""}><span class="sr-only">Hospital location</span><select name="county" form="research-form"><option value="">All counties</option>${options}</select></label>
      <label${access ? ' class="is-set"' : ""}><span class="sr-only">File type</span><select name="access" form="research-form">${types.map(([key, label]) => `<option value="${key}"${key === access ? " selected" : ""}>${label}</option>`).join("")}</select></label>
      <button class="button secondary filter-submit" type="submit" form="research-form">Apply</button>
      ${clear}<span class="price-directory-json"><a href="${html(link({ county, q, access, include_linked: q && !namesUnavailable ? "1" : "" }, true))}" aria-label="Download file directory (JSON)">JSON</a></span>
    </div></div>
    ${namesUnavailable ? "<p>Hospital name links are temporarily unavailable. These results match the words in the file directory.</p>" : ""}
    <div class="price-count"><h2>${count(items.length)} publisher ${items.length === 1 ? "file" : "files"}${county ? " in " + html(countyFull(county)) : ""}</h2>
      ${downloads}</div>
    ${items.length ? `<details class="price-audit"><summary>${breakdown}</summary>
      <p>${indexedCount ? `Files with source fields (${count(indexedCount - factsCount)}) · Files with prices and codes only (${count(factsCount)}). ` : ""}One file can cover multiple hospitals.</p>
      <p>The gross charge is the list price. Cash prices apply to self-pay patients. Negotiated rates depend on the insurer and plan. Match the care setting, service and billing unit before comparing amounts.</p>
      <a href="${pagePath}?view=coverage&amp;unit=hospital&amp;question=full_indexed">Check which hospital sites have indexed files</a></details>` : ""}
    ${items.length ? "" : `<p>No files match. ${anchor("Show all files")}</p>`}
    <ul class="hospital-files publisher-files">${items.map((f) => {
      const sites = f.locations.map((site) => site.location).join(" / ");
      const indexed = f.full_price_status === "indexed";
      const page = f.full_price_lookup_url || f.locations.find(p => p.source_page)?.source_page || f.index_url;
      const lookup = indexed ? "" : externalLink(page, homepage(page) ? "Hospital homepage" : "Open publisher lookup");
      const type = indexed ? f.price_projection ? "Prices by code" : "Standard charges"
        : lookup && !homepage(page) ? "Publisher lookup" : f.original_status === "reported" ? "Publisher disclosure" : "Unavailable";
      const drug = drugFiles.has(f.id) ? `<a href="${pagePath}?view=drug-prices&amp;file=${f.id}">${iconUse("hospital-drugs")}Drug prices</a>` : "";
      const match = f.matched_hospital;
      const matchedSite = match?.location && f.locations.length > 1 ? " · " + match.location : "";
      const matchedBy = match?.basis === "listed_location" ? "Listed location" + matchedSite
        : match ? "Same reporting number as " + match.name : "";
      const outsideCounty = outsideRegion[f.id];
      const places = outsideCounty ? "" : f.location_counties.map(id => countyLabel(id)).join(", ");
      return `<li><div><strong>${anchor(sites || f.name, { file: f.id, county })}</strong>
        <div class="price-facts">${matchedBy ? `<span>${html(matchedBy)}</span>` : ""}<span>${html(type)}</span>${outsideCounty ? `<span>${html(outsideCounty)}, outside the region</span>` : ""}${places ? `<span>${html(places)} ${f.location_counties.length > 1 ? "counties" : "County"}</span>` : ""}${f.updated ? `<span>Updated ${html(f.updated)}</span>` : ""}</div></div><div class="hospital-actions">${drug}${lookup}${indexed ? `<a href="${html(link({ file: f.id, county }))}">${iconUse("hospital-prices")}View prices</a>` : ""}</div></li>`;
    }).join("")}</ul></div>${extracts ? `<div id="standardized">${extracts}</div>` : ""}`;
}

// Keep the literal. A bare number may occur in more than one vocabulary.
function codeMeaning(code: string, label: string) {
  return /^[a-z0-9][a-z0-9.-]{0,15}$/i.test(code) && /\d/.test(code)
    ? `<a href="${pagePath}?view=codes&amp;code=${encodeURIComponent(code)}">${html(label)}</a>` : "";
}

function codeForm(base: Record<string, string>, code: string) {
  return `<form class="rr-form is-row file-search" action="${pagePath}"><input type="hidden" name="view" value="prices">
    ${Object.entries(base).map(([key, v]) => `<input type="hidden" name="${key}" value="${html(v)}">`).join("")}
    <label><span>Exact service code</span><input type="search" name="code" value="${html(code)}" maxlength="500" required></label>
    <button class="button primary">Find code</button></form>`;
}

function sourceFields(values: Values) {
  return `<dl class="rr-fields price-fields">${Object.entries(values).map(([key, value]) => {
    const label = titleFor(key);
    return `<div><dt>${html(label)}</dt><dd>${label.endsWith("(USD)") ? dollars(value) : display(value)}</dd></div>`;
  }).join("")}</dl>`;
}

/** Use the union on this page. File layouts and the columns available to each plan vary. */
function payerTable(rows: Values[]) {
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  const identity = ["payer_name", "plan_name", "source_payer_plan_label"];
  const columns = [...identity.filter(key => keys.includes(key)), ...keys.filter(key => !identity.includes(key))];
  const numeric = (key: string) => titleFor(key).endsWith("(USD)") || /amount|percentage|percentile|count$/.test(key) ? ' class="num"' : "";
  const header = columns.map(key => `<th scope="col"${numeric(key)}>${html(titleFor(key))}</th>`).join("");
  const body = rows.map(row => `<tr>${columns.map((key, i) => {
    const value = !Object.hasOwn(row, key) ? "—"
      : key === "source_payer_plan_label" ? display(payerLabel(row[key]))
      : titleFor(key).endsWith("(USD)") ? dollars(row[key]) : display(row[key]);
    return i === 0 ? `<th scope="row">${value}</th>` : `<td${numeric(key)}>${value}</td>`;
  }).join("")}</tr>`).join("");
  return `<div class="table-scroll" role="region" tabindex="0" aria-label="Published payer rates"><table class="data-table payer-table"><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function rowDetail(data: ReadPage, params: URLSearchParams, row: Item, base: Record<string, string>) {
  const variants = itemPrices(row, data.columns || null, data.summary?.layout);
  const selected = integer(params, "variant", 0);
  const payerPage = integer(params, "payer_page", 0);
  if (selected >= Math.max(1, variants.length)) throw new PriceRequestError(404, "Charge variant unavailable.");
  const variant = variants[selected], payers = variant?.payers || [], perPage = 15;
  if (payerPage && payerPage * perPage >= payers.length) throw new PriceRequestError(404, "Payer page unavailable.");
  const position: Record<string, string> = { file: base.file!, sha256: base.sha256!, record: String(row.n), shard: String(data.shard) };
  const codes = row.c.map(([c, type]) => `${type ? html(type) + " " : ""}${anchor(c, { ...base, code: c })} ${codeMeaning(c, "Look up meaning")}`).join("<br>");
  const options = variants.map((v, i) => `<option value="${i}"${selected === i ? " selected" : ""}>${i + 1}${v.fields.setting ? " · " + html(scalar(v.fields.setting)) : ""}</option>`).join("");
  const variantForm = variants.length > 1 ? `<form id="charge-variant" class="data-filters" action="${pagePath}#charge-variant"><input type="hidden" name="view" value="prices">
    ${Object.entries(position).map(([k, v]) => `<input type="hidden" name="${k}" value="${html(v)}">`).join("")}
    <label>Charge variant<select name="variant">${options}</select></label><button class="button">Show variant</button></form>` : "";
  const source = data.summary?.format === "csv" ? "CSV record " : "JSON item ";
  const fieldOrder = ["gross_charge", "standard_charge|gross", "discounted_cash", "standard_charge|discounted_cash", "minimum", "standard_charge|min", "maximum", "standard_charge|max"];
  const orderedFields: Values = {};
  const variantFields = variant?.fields || {};
  for (const key of fieldOrder) if (Object.hasOwn(variantFields, key)) orderedFields[key] = variantFields[key];
  for (const [key, value] of Object.entries(variantFields)) {
    if (key === "code" || key.startsWith("code|") || (payers.length && ["payer_name","plan_name"].includes(key))) continue;
    orderedFields[key] = value;
  }
  let itemFields = "";
  if (typeof row.v === "string") {
    const { code_information, standard_charges, ...fields } = JSON.parse(row.v);
    if (Object.keys(fields).length) itemFields = sourceFields(fields);
  }
  // A button, not a link: following it is a reader's choice, so crawlers do not fetch every row twice.
  const rowJson = `<form class="row-json" action="${api}">${Object.entries(position).map(([k, v]) => `<input type="hidden" name="${k}" value="${html(v)}">`).join("")}<button>Published price fields (JSON)</button></form>`;
  return `<h2>${source}${row.n}</h2>
    <p>${codes || "Uncoded item"}${payers.length ? `<br><a href="#payer-rates">Payer rates (${count(payers.length)})</a>` : ""}</p>${rowJson}
    ${itemFields}${variantForm}${variant ? sourceFields(orderedFields) : "<p>No standard-charge entries supplied for this item.</p>"}
    ${payers.length ? `<section id="payer-rates"><h3>Published payer rates</h3><p>${count(payers.length)} ${payers.length === 1 ? "entry" : "entries"} for this charge variant</p>
      ${payerTable(payers.slice(payerPage * perPage, (payerPage + 1) * perPage))}
      <nav aria-label="Payer rate pages">${payerPage ? anchor("Previous payer rates", { ...position, variant: String(selected), payer_page: String(payerPage - 1) }, false, "#payer-rates") : ""}
      ${(payerPage + 1) * perPage < payers.length ? anchor("Next payer rates", { ...position, variant: String(selected), payer_page: String(payerPage + 1) }, false, "#payer-rates") : ""}</nav></section>` : ""}`;
}

function filePage(data: ReadPage, params: URLSearchParams, drugFiles: Set<string>) {
  const file = data.file!, summary = data.summary;
  const county = params.get("county") || "", code = params.get("code") || "", uncoded = params.get("uncoded") || "";
  const base = { file: file.id, ...(file.sha256 ? { sha256: file.sha256 } : {}), ...(county ? { county } : {}) };
  const head = fileHeading(file, drugFiles);
  if (!summary) return head + `<h2>${file.original_status === "reported" ? "Publisher disclosure" : "File unavailable"}</h2><p class="data-notice">${html(data.message || "The price index is unavailable.")}</p>
    ${file.unavailable_reason && file.unavailable_reason !== data.message ? "<p>" + html(file.unavailable_reason) + "</p>" : ""}`;
  const nav = `<nav class="commons-shortcuts" aria-label="Price file contents">
    ${anchor("Service codes (" + count(summary.code_count) + " distinct)", { ...base, browse: "codes" })}
    ${anchor("All price items (" + count(summary.row_count) + ")", { ...base, browse: "rows" })}
    ${summary.uncoded_count ? anchor("Uncoded items (" + count(summary.uncoded_count) + ")", { ...base, uncoded: "1" }) : ""}</nav>`;
  let body = "";
  if (data.mode === "codes") {
    body = `<h2 id="price-results">Service codes</h2><div class="table-scroll code-counts"><table class="data-table"><thead><tr><th scope="col">Published code</th><th class="num" scope="col">Source items</th></tr></thead><tbody>
      ${data.codes!.map(([value, n]) => `<tr><th scope="row">${anchor(value, { ...base, code: value })}</th><td class="num">${count(n)}</td></tr>`).join("")}</tbody></table></div>`;
  } else if (data.mode === "rows") {
    // Search the literal across systems. A publisher's service code is
    // not enough to infer the vocabulary, even when it looks like CPT.
    const search = " " + codeMeaning(code, "Search billing codes");
    body = `<h2 id="price-results">${code ? "Service code " + html(code) : uncoded ? "Uncoded items" : "All price items"}</h2>
      <p>${count(data.matches ?? 0)} matching source ${data.matches === 1 ? "item" : "items"}${(data.rows?.length ?? 0) < (data.matches ?? 0) ? ` · ${count(data.rows?.length ?? 0)} on this page` : ""}${search}</p>
      ${data.rows?.length ? `<div class="table-scroll" role="region" tabindex="0" aria-labelledby="price-results"><table class="data-table charge-list" role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Source item</th><th scope="col" role="columnheader">Service codes</th><th scope="col" role="columnheader">Charges (USD)</th><th scope="col" role="columnheader">Payer or plan</th></tr></thead>
      <tbody role="rowgroup">${data.rows.map((r) => {
        const preview = itemPreview(r, data.columns || null, summary.layout);
        const label = (summary.format === "csv" ? "CSV record " : "JSON item ") + r.n;
        return `<tr role="row"><th role="rowheader" scope="row">${anchor(label, { file: base.file, sha256: base.sha256!, record: String(r.n), shard: String(r.shard ?? data.shard) })}</th>
          <td role="cell">${r.c.map(([v, t]) => {
            const text = [t, v].filter(Boolean).join(" ");
            return codeMeaning(v, text) || html(text);
          }).join("<br>") || "Uncoded"}</td>
          <td role="cell"><span class="compact-label" aria-hidden="true">Charges (USD)</span>${preview.rates || "—"}</td><td role="cell"><span class="compact-label" aria-hidden="true">Payer or plan</span>${html(preview.payer) || "—"}</td></tr>`;
      }).join("")}</tbody></table></div>` : ""}`;
  } else if (data.mode === "record") body = rowDetail(data, params, data.rows![0]!, base);
  const previous = data.mode === "codes" && Number(params.get("page")) > 0
    ? anchor("← Previous codes", { ...base, browse: "codes", page: String(Number(params.get("page")) - 1) }, false, "#price-results") + " · " : "";
  const query = Object.fromEntries(params.entries());
  delete query.view;
  const audit = data.mode === "file" ? `<section class="price-audit"><h2>What’s in this file</h2>
    <p>${count(summary.row_count)} items, each one line of the hospital’s file: ${count(summary.row_count - summary.uncoded_count)} with a service code and ${count(summary.uncoded_count)} uncoded. The ${count(summary.code_count)} service codes are the distinct codes those items use.
      ${summary.uncoded_count ? "Browse uncoded items separately to see charges a code search would miss." : ""} A posted code is not a comparable price.</p>
    <p>Check the unit, setting and plan for each rate. A listed price alone cannot tell you what you will owe.</p></section>` : "";
  const paging = data.mode === "record" ? "" : `<p>${previous}${data.next ? anchor(data.mode === "codes" ? "Next codes →" : "Next price items →", data.next, false, "#price-results") + " · " : ""}${anchor("Page JSON", query, true)}</p>`;
  return head + codeForm(base, code) + nav + audit + body + paging;
}

export async function hospitalPricesView(db: CommonsDb, params: URLSearchParams, get: ReadObject = key => getHospitalPriceObject(key, db.prices)) {
  const crumb = params.has("file") ? `<p class="record-kind">${anchor("All hospital price files")}</p>` : "";
  const links: FileLinks = {};
  try {
    const data = await priceData(db, params, get, links);
    links.readingObjects = false;
    if (db.prices?.trace) db.prices.trace.stage = "price_render";
    const extracts = (data.mode === "files" && !filteredDirectory(params)) || (data.mode === "file" && data.file?.original_status === "reported")
      ? await standardizedExtracts(db, params.get("county") || "", data.file) : "";
    const ids = data.files?.map(f => f.id) ?? (data.file ? [data.file.id] : []);
    const drugFiles = links.drugFiles ?? (data.mode === "files" && params.get("access") === "drugs" ? new Set(ids) : await pricedDrugs(db, ids));
    const content = data.mode === "files" ? fileDirectory(data, params, extracts, drugFiles, links.namesUnavailable) : filePage(data, params, drugFiles) + extracts;
    return { status: 200, title: data.file ? displayName(data.file.name) : "Hospital standard charges", content: `<div class="rr-view${data.file ? " price-detail" : ""}">${crumb}${content}</div>` };
  } catch (e) {
    const { status, message } = failure(e);
    // Never turn a rejected D1 lookup into two more reads of the full catalog.
    const id = params.get("file");
    const file = status === 503 && id && links.readingObjects
      ? links.drugFiles ? (await indexedFile(db, id, false).catch(() => undefined))?.file
        : (await readFiles(db).catch(() => [])).find(f => f.id === id)
      : undefined;
    return { status, title: "Hospital standard charges", content: crumb + (file ? fileHeading(file) : "<h1>Hospital standard charges</h1>") + `<p>${html(message)}</p>` };
  }
}
