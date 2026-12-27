/**
 * A short-lived edge cache for directory responses. A cached response is reused only while the
 * data version it was built from is unchanged, so a removal or a data load takes effect on the
 * next request. One row holds the response and project catalog revisions. Older schemas derive
 * the response version from their removal, visibility and summary tables.
 */
import { campaignTag } from "../data/commons-query";
export type CacheStore = {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
};
type Db = { prepare(sql: string): { all(): Promise<{ results?: unknown[]; success?: boolean }> } };

export const cacheSeconds = 300;
const keyOrigin = "https://directory-cache.invalid";
const original = "x-directory-cache-control";
const nonceHeader = "x-directory-nonce";
export const detailVersionHeader = "x-directory-detail-version";
// The edge cache does not vary on custom request headers, so the variant is part of the key and
// the Vary header is set aside while stored.
const varyHeader = "x-directory-vary";

export const responseRevisionSql = `SELECT response_revision AS responseRevision, revision AS projectRevision
  FROM directory_project_revision WHERE id=1`;

const versionSql = `SELECT
  (SELECT group_concat(github_id) FROM (SELECT github_id FROM public_directory_removals ORDER BY github_id)) projects,
  (SELECT group_concat(id) FROM (SELECT id FROM publication_removals ORDER BY id)) publications,
  (SELECT group_concat(id) FROM (SELECT id FROM study_removals ORDER BY id)) studies,
  (SELECT group_concat(enabled) FROM study_visibility) visibility,
  (SELECT group_concat(id) FROM (SELECT id FROM dataset_removals ORDER BY id)) datasets,
  (SELECT group_concat(enabled) FROM dataset_visibility) dataset_visibility,
  (SELECT group_concat(id) FROM (SELECT id FROM regional_data_removals ORDER BY id)) regional_removals,
  (SELECT group_concat(enabled) FROM regional_data_visibility) regional_visibility,
  (SELECT group_concat(id||':'||coalesce(checked,''),'|') FROM (SELECT id,checked FROM regional_data_checks ORDER BY id)) regional_checks,
  (SELECT group_concat(dataset_id||':'||paper_id,'|') FROM (SELECT dataset_id,paper_id FROM regional_data_publications ORDER BY dataset_id,paper_id)) regional_publications,
  (SELECT first FROM research_summary_kinds WHERE scope_field='data' AND scope_value='' AND kind='directory') revision,
  (SELECT group_concat(kind||':'||n||':'||works||':'||coalesce(added,'')||':'||coalesce(last,''),'|')
     FROM (SELECT * FROM research_summary_kinds WHERE scope_field='' AND scope_value='' ORDER BY kind)) totals`;

const withProjectRevision = versionSql.replace("SELECT\n",
  "SELECT\n  (SELECT revision FROM directory_project_revision WHERE id=1) projectRevision,\n");
const withoutRegional = versionSql.replace(/\n {2}\(SELECT group_concat\([^\n]*regional_data_[^\n]*/g, "");
const withoutDatasets = withoutRegional.replace(/\n {2}\(SELECT group_concat\([^\n]*dataset_[^\n]*/g, "");

async function digest(text: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function legacyVersion(db: Db) {
  try {
    return await db.prepare(withProjectRevision).all();
  } catch (error) {
    if (!/no such table: (directory_project_revision|dataset_|regional_data_)/i.test(String(error))) throw error;
    try {
      return await db.prepare(versionSql).all();
    } catch (legacyError) {
      if (!/no such table: (dataset_|regional_data_)/i.test(String(legacyError))) throw legacyError;
      try { return await db.prepare(withoutRegional).all(); }
      catch (fallbackError) {
        if (!/no such table: dataset_/i.test(String(fallbackError))) throw fallbackError;
        return await db.prepare(withoutDatasets).all();
      }
    }
  }
}

/** Names the state of the removals, visibility switches and stored counts. Undefined on a schema without both revisions. */
export function revisionOf(row: unknown) {
  const { responseRevision, projectRevision } = (row ?? {}) as Record<string, unknown>;
  return responseRevision && projectRevision ? `${responseRevision}:${projectRevision}` : undefined;
}

/** The data version, or undefined when it cannot be read; callers then skip the cache. */
export async function dataVersion(db: Db | undefined, build: string) {
  if (!db) return undefined;
  try {
    let result;
    try {
      result = await db.prepare(responseRevisionSql).all();
    } catch (error) {
      if (!/no such (?:column: response_revision|table: directory_project_revision)\b/i.test(String(error))) throw error;
      result = await legacyVersion(db);
    }
    if (result.success === false) return undefined;
    return await versionFromRow(result.results?.[0], build);
  } catch {
    return undefined;
  }
}

export async function versionFromRow(row: unknown, build: string) {
  if (!row || typeof row !== "object") return undefined;
  const projectRevision = "projectRevision" in row ? row.projectRevision : undefined;
  // A missing row on a migrated database prevents serving an unverifiable cached response.
  if ("projectRevision" in row && (typeof projectRevision !== "string" || !projectRevision)) return undefined;
  if ("responseRevision" in row && (typeof row.responseRevision !== "string" || !row.responseRevision)) return undefined;
  return {
    response: await digest(build + "\n" + JSON.stringify(row)),
    projectRevision: typeof projectRevision === "string" ? projectRevision : undefined,
    revision: revisionOf(row),
  };
}

/** Attribution belongs to the incoming navigation. Keep it out of directory links
 * and out of the response cache key. The landing counter reads the original request. */
export function directoryUrl(request: Request) {
  const url = new URL(request.url);
  if (url.search && url.pathname.startsWith("/discover/")) {
    const kept = [...url.searchParams].filter(([key]) => !campaignTag.test(key));
    if (kept.length !== url.searchParams.size) url.search = new URLSearchParams(kept).toString();
  }
  return url;
}

export function cacheKey(request: Request, version: string, variant: string) {
  const url = directoryUrl(request);
  return new Request(`${keyOrigin}/${version}/${variant}${url.pathname}${url.search}`);
}

/** Restores a cached response for this request, giving cached HTML this request's nonce. */
export async function fromCache(cached: Response, nonce: string | undefined) {
  const headers = new Headers(cached.headers);
  const control = headers.get(original);
  const stored = headers.get(nonceHeader);
  const vary = headers.get(varyHeader);
  headers.delete(original);
  headers.delete(nonceHeader);
  headers.delete(detailVersionHeader);
  headers.delete(varyHeader);
  if (vary) headers.set("vary", vary);
  headers.delete("age");
  if (control) {
    headers.set("cache-control", control);
    headers.set("cdn-cache-control", control);
  }
  headers.set("x-directory-cache", "hit");
  let body: BodyInit | null = cached.body;
  if (stored && nonce && (headers.get("content-type") ?? "").includes("text/html")) {
    body = (await cached.text()).replaceAll(stored, nonce);
  }
  return new Response(body, { status: cached.status, headers });
}

/** A copy of a fresh response that the edge cache will keep for `cacheSeconds`. */
export async function forCache(response: Response, nonce: string | undefined) {
  const headers = new Headers(response.headers);
  headers.set(original, response.headers.get("cache-control") ?? "no-store");
  if (nonce) headers.set(nonceHeader, nonce);
  headers.set("cache-control", `public, max-age=${cacheSeconds}`);
  headers.delete("cdn-cache-control");
  headers.delete("set-cookie");
  const vary = headers.get("vary");
  if (vary) headers.set(varyHeader, vary);
  headers.delete("vary");
  return new Response(await response.clone().arrayBuffer(), { status: response.status, headers });
}

export function defaultCache(): CacheStore | undefined {
  const store = (globalThis as { caches?: { default?: CacheStore } }).caches?.default;
  return store;
}
