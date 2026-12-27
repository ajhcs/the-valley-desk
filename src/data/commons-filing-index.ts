import indexRelease from "../../scripts/filing-index/release.json";
import type { CommonsDb } from "./commons";
import type { PriceBucket } from "./hospital-price-store";

type IndexVersion = {
  generation: number;
  revision: string;
  sha256: string;
  files: number;
  codes: number;
  links: number;
  bytes: number;
};
type IndexManifest = {
  version: IndexVersion;
  filingMetadataSha256: string;
  glossary: { generation: number; revision: string; systems: string[] };
};
type FilingIndexEnv = {
  DIRECTORY_PUBLIC_ENABLED?: string;
  VALLEY_FILING_INDEX_RELEASE?: string;
  CF_VERSION_METADATA?: { id?: string };
  BUILD_SHA?: string;
  VALLEY_DATA_DB?: CommonsDb;
  VALLEY_PRICE_BUCKET?: PriceBucket;
};
type LiveFiling = { id: string; sha256: string; publisher: string; locations: string; mrf_url: string };

// Pin the reviewed gzip, its sorted filing metadata, and the public glossary
// release in which every compiled key has an individual public page.
const reviewedIndex: IndexManifest = indexRelease;

const headers = {
  "cache-control": "no-store",
  "cdn-cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "x-robots-tag": "noindex, nofollow",
};
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...headers, ...extra } });
const unavailable = () => json({ error: "filing_index_unavailable" }, 503);
const encoder = new TextEncoder();
const approvedIndexes = new WeakMap<CommonsDb, { nonce: string; build?: string; manifest: string }>();

async function sha256(bytes: BufferSource) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function currentIndex(db: CommonsDb, manifest: IndexManifest, trackedGlossary: boolean): Promise<boolean> {
  const { generation, revision, files, codes, links } = manifest.version;
  const glossary = manifest.glossary;
  // While migrating, confirm individual glossary keys directly. The
  // installed migration tracks any writes to the active reviewed glossary.
  const glossaryCheck = trackedGlossary
    ? `NOT EXISTS (SELECT 1 FROM filing_index_dirty_glossary WHERE generation=? AND revision=?)
      AND NOT EXISTS (SELECT 1 FROM filing_index_ineligible_pair
        WHERE glossary_generation=? AND glossary_revision=? AND price_generation=? AND price_revision=?)`
    : `NOT EXISTS (SELECT 1 FROM code_price_postings p
        LEFT JOIN code_meanings m ON m.generation=? AND m.system=substr(p.key,1,instr(p.key,':')-1)
          AND m.code=substr(p.key,instr(p.key,':')+1)
        WHERE p.generation=? AND m.code IS NULL)`;
  const glossaryParams = trackedGlossary
    ? [glossary.generation, glossary.revision, glossary.generation, glossary.revision, generation, revision]
    : [glossary.generation, generation];
  // One live D1 snapshot checks the release pointer and every indexed filing.
  // Sealed builds make their postings immutable. The source and record gates
  // mirror the code-to-file and hospital-price readers.
  const { results } = await db.prepare(`SELECT f.id,f.sha256,s.publisher,
      json_extract(r.fields,'$.locations') locations,json_extract(r.fields,'$.mrf_url') mrf_url
    FROM code_price_link_release l
    CROSS JOIN code_price_link_builds b ON b.generation=l.generation AND b.revision=l.revision AND b.sealed=1
    CROSS JOIN code_meaning_release g ON g.id=1 AND g.generation=? AND g.revision=?
    CROSS JOIN code_price_files f ON f.generation=l.generation
    CROSS JOIN commons_records r ON r.id=f.record_id AND r.source_id=f.source_id AND r.track='hospital-prices'
    CROSS JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id
    WHERE l.id=1 AND l.generation=? AND l.revision=? AND b.file_count=? AND b.code_count=? AND b.posting_count=?
      AND json(json_extract(g.about,'$.systems'))=? AND ${glossaryCheck}
      AND s.active=1 AND r.status='reported' AND r.record_type='hospital-price-file'
      AND json_extract(r.fields,'$.full_price_status')='indexed' AND json_extract(r.fields,'$.sha256')=f.sha256
      AND json_type(r.fields,'$.mrf_url')='text' AND json_type(r.fields,'$.locations')='array'
    ORDER BY f.id`).bind(glossary.generation, glossary.revision, generation, revision, files, codes, links,
      JSON.stringify(glossary.systems), ...glossaryParams).all<LiveFiling>();
  if (results.length !== files) return false;

  const tuples = await Promise.all(results.map(async ({ id, sha256: fileSha, publisher, locations, mrf_url: sourceUrl }) => {
    const liveId = (await sha256(encoder.encode(sourceUrl))).slice(0, 16);
    if (liveId !== id) throw new Error("Filing ID changed");
    const names = (JSON.parse(locations) as { location: string }[]).map(site => site.location);
    if (!names.every(name => typeof name === "string")) throw new Error("Invalid filing locations");
    return [id, fileSha, publisher, names];
  }));
  return await sha256(encoder.encode(JSON.stringify(tuples))) === manifest.filingMetadataSha256;
}

async function readStamp(db: CommonsDb): Promise<{ nonce?: string } | undefined> {
  try {
    const { results } = await db.prepare("SELECT nonce FROM filing_index_stamp WHERE id=1").all<{ nonce: string }>();
    const nonce = results.length === 1 ? results[0]?.nonce : undefined;
    return { nonce: typeof nonce === "string" && /^[a-f0-9]{64}$/.test(nonce) ? nonce : undefined };
  } catch (error) {
    if (!(error instanceof Error && /no such table: (?:main\.)?filing_index_stamp\b/i.test(error.message))) throw error;
    return undefined;
  }
}

async function authorizeIndex(db: CommonsDb, binding: CommonsDb, env: FilingIndexEnv, manifest: IndexManifest, check: boolean) {
  // Sample the nonce BEFORE the live check. A write in either direction
  // between the two statements must never make this check approve a new nonce.
  const stamp = await readStamp(db);
  const nonce = stamp?.nonce;
  const approved = approvedIndexes.get(binding);
  const build = env.CF_VERSION_METADATA?.id ?? env.BUILD_SHA;
  const manifestKey = JSON.stringify(manifest);
  if (check && nonce && approved?.nonce === nonce && approved.build === build && approved.manifest === manifestKey) return "stamp";

  const current = await currentIndex(db, manifest, stamp !== undefined);
  if (current && nonce) approvedIndexes.set(binding, { nonce, build, manifest: manifestKey });
  else approvedIndexes.delete(binding);

  // #205 only. Remove after glossary 7 is active. The digest pins JSON.stringify
  // of the entire reviewed gen-7 manifest, including the exact object, counts,
  // filing metadata and systems independently recompiled from both glossaries.
  // Always recheck every filing for 6. Never stamp a 6 result as a 7 approval.
  if (!current && stamp !== undefined && manifest === reviewedIndex &&
      await sha256(encoder.encode(manifestKey)) === "e0beaebc4ced4076f877eef030aa1f6b408a9136a62454d40178de6c58dc7729") {
    const previous = { ...manifest, glossary: { ...manifest.glossary, generation: 6,
      revision: "0161961829bd6c38b1a80f544054b23bd0c422df0226343840302e716614a64e" } };
    return await currentIndex(db, previous, true) ? "full" : undefined;
  }
  return current ? "full" : undefined;
}

export function filingIndexEnabled(env: FilingIndexEnv, manifest = reviewedIndex) {
  return env.DIRECTORY_PUBLIC_ENABLED === "true" && env.VALLEY_FILING_INDEX_RELEASE === manifest.version.revision;
}

async function indexBytes(bucket: PriceBucket, version: IndexVersion) {
  const object = await bucket.get("filing-index/v1/" + version.sha256 + ".bin.gz");
  if (!object?.body) return undefined;
  const bytes = new Uint8Array(version.bytes);
  const reader = object.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.byteLength) {
        await reader.cancel();
        return undefined;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return length === version.bytes && await sha256(bytes) === version.sha256 ? bytes : undefined;
}

export async function serveFilingIndex(request: Request, env: FilingIndexEnv, manifest = reviewedIndex, measuredDb = env.VALLEY_DATA_DB): Promise<Response> {
  const url = new URL(request.url);
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (!filingIndexEnabled(env, manifest) || (origin !== null && origin !== url.origin)
      || site === "cross-site" || site === "same-site") {
    return json({ error: "not_found" }, 404);
  }
  if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405, { allow: "GET" });
  const check = url.searchParams.size === 1 && url.searchParams.get("check") === "1";
  if (url.searchParams.size && !check) return json({ error: "invalid_query" }, 400);
  if (!env.VALLEY_DATA_DB || !measuredDb || !env.VALLEY_PRICE_BUCKET) return unavailable();

  const { version } = manifest;
  try {
    const bytes = check ? undefined : await indexBytes(env.VALLEY_PRICE_BUCKET, version);
    if (!check && !bytes) return unavailable();
    // Authorize after object I/O. The light check answers whether an already
    // verified copy is still authorized, without fetching another copy.
    const authority = await authorizeIndex(measuredDb, env.VALLEY_DATA_DB, env, manifest, check);
    if (!authority) return unavailable();
    if (!bytes) return json(version, 200, { "x-index-authority": authority });
    return new Response(bytes, { headers: {
      ...headers,
      "content-type": "application/octet-stream",
      "x-index-authority": authority,
      "x-index-sha256": version.sha256,
      "x-index-revision": version.revision,
    } });
  } catch {
    return unavailable();
  }
}
