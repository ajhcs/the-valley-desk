import type { CommonsDb } from "./commons";
import { countyNames, QueryError, toCsv } from "./commons-query";
import { cacheKey, defaultCache, forCache, fromCache, type CacheStore } from "../ingest/public-directory-cache";

/**
 * The unified Commons layer (migrations-data/0010, loaded by ops/commons_unified_d1.py): one card per
 * hospital, price file, county and 340B covered entity, aliases that resolve any identifier to its card,
 * and one search across names, drugs and billing codes. Every read is by key or a short key range, the
 * search reads the small name index before the large code index, and the release revision versions the
 * edge cache, so a cache hit reads one row.
 */
export const unifiedRoutes = ["/search", "/resolve", "/hospitals", "/340b", "/counties"] as const;
export const isUnifiedRoute = (route: string) => unifiedRoutes.some((r) => route === r || route.startsWith(r + "/"));

type Release = { generation: number; revision: string; loaded: string; about: string };
type Body = { body: string };
type Row = Record<string, unknown>;
type Cache = { store?: CacheStore; waitUntil?: (work: Promise<unknown>) => void };

const base = "/api/data/v1";
const textLimit = 200;
const kinds = ["hospital", "price-file", "county", "340b-entity", "drug", "code", "measure", "dataset"] as const;
const eventKinds = ["audit", "disclosure", "remedy", "policy"] as const;
const statuses = ["active", "ended", "future"] as const;
const idPattern = /^[A-Za-z0-9][A-Za-z0-9:._ -]{0,119}$/;
const headers = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "cache-control": "public, max-age=300",
  "x-robots-tag": "noindex",
};
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: status === 200 ? headers : { ...headers, "cache-control": "no-store" },
});
const notFound = (message: string) => answer({ error: "not_found", message }, 404);

async function rows<T>(db: CommonsDb, sql: string, ...args: unknown[]) {
  return (await db.prepare(sql).bind(...args).all<T>()).results;
}

async function release(db: CommonsDb): Promise<Release | undefined> {
  try {
    return (await db.prepare("SELECT generation,revision,loaded,about FROM commons_unified_release WHERE id=1").all<Release>()).results[0];
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?commons_unified_release\b/i.test(error.message)) return undefined;
    throw error;
  }
}

function text(params: URLSearchParams, name: string, pattern?: RegExp) {
  const value = params.get(name);
  if (value === null) return undefined;
  if (!value || value.length > textLimit || /[\u0000-\u001f\u007f]/.test(value) || (pattern && !pattern.test(value))) {
    throw new QueryError(`Invalid ${name}.`);
  }
  return value;
}

function size(params: URLSearchParams, fallback = 50, most = 100) {
  const raw = params.get("size");
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!/^\d{1,3}$/.test(raw) || n < 1 || n > most) throw new QueryError(`size must be between 1 and ${most}.`);
  return n;
}

function oneOf<T extends string>(params: URLSearchParams, name: string, allowed: readonly T[]) {
  const value = params.get(name);
  if (value === null) return undefined;
  if (!(allowed as readonly string[]).includes(value)) throw new QueryError(`${name} must be one of ${allowed.join(", ")}.`);
  return value as T;
}

/** A county by FIPS or name, as every Commons route should accept it. */
export function countyParam(params: URLSearchParams, name = "county") {
  const value = params.get(name);
  if (value === null) return undefined;
  if (Object.hasOwn(countyNames, value)) return value;
  const fips = Object.keys(countyNames).find((f) => countyNames[f].toLowerCase() === value.trim().toLowerCase().replace(/ county$/, ""));
  if (!fips) throw new QueryError(`${name} must be one of the nine counties, by name or FIPS (${Object.values(countyNames).join(", ")}).`);
  return fips;
}

function format(params: URLSearchParams) {
  return oneOf(params, "format", ["json", "csv"] as const) ?? "json";
}

/** Bodies hold API paths; the answer gives them with the origin, so a client can follow them as they are. */
function absolute(value: unknown, origin: string): unknown {
  if (typeof value === "string") return value.startsWith(base + "/") ? origin + value : value;
  if (Array.isArray(value)) return value.map((v) => absolute(v, origin));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, absolute(v, origin)]));
  return value;
}

const parse = (row: Body, origin: string) => absolute(JSON.parse(row.body), origin) as Row;
const seg = (s: string) => encodeURIComponent(s).replaceAll("%3A", ":");

function href(kind: string, id: string) {
  switch (kind) {
    case "hospital": return `${base}/hospitals/${seg(id)}`;
    case "price-file": return `${base}/hospital-prices?file=${id}`;
    case "county": return `${base}/counties/${id}`;
    case "340b-entity": return `${base}/340b/entities/${seg(id)}`;
    case "drug": return `${base}/drug-prices/${id}`;
    case "code": { const [system, code] = id.split(":"); return `${base}/codes/${system}/${seg(code ?? "")}`; }
    case "measure": return `${base}/measures?q=${encodeURIComponent(id)}`;
    case "dataset": return `${base}/datasets`;
    default: return `${base}/resolve?id=${encodeURIComponent(id)}`;
  }
}

function csv(list: Row[], columns: string[], name: string) {
  const extra = [...new Set(list.flatMap((r) => Object.keys(r)))].filter((k) => !columns.includes(k)).sort();
  return new Response(toCsv(list, [...columns, ...extra]), { headers: { ...headers,
    "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
}

function page(list: Row[], keyOf: (r: Row) => string, n: number, next: (after: string) => string) {
  const items = list.slice(0, n);
  const more = list.length > n ? keyOf(list[n - 1]) : null;
  return { items, next_after: more, next: more ? next(more) : null };
}

/** FTS5 query from free text: each word as a quoted prefix term, all required. */
export function ftsQuery(q: string) {
  const words = (q.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 2 || /\d/.test(w)).slice(0, 8);
  return words.length ? words.map((w) => `"${w}"*`).join(" ") : undefined;
}

async function entity(db: CommonsDb, generation: number, kind: string, id: string) {
  return (await rows<Body>(db, "SELECT body FROM commons_entities WHERE generation=? AND kind=? AND id=?", generation, kind, id))[0];
}

/** An entity by its own id, or by any alias. Several matches are answered with the choices. */
async function lookup(db: CommonsDb, generation: number, kind: string, raw: string): Promise<{ body?: Body; id?: string; choices?: { kind: string; id: string }[] }> {
  if (!idPattern.test(raw)) throw new QueryError("Invalid id.");
  const direct = await entity(db, generation, kind, raw);
  if (direct) return { body: direct, id: raw };
  const found = await rows<{ kind: string; id: string }>(db, "SELECT kind,id FROM commons_aliases WHERE generation=? AND alias=?", generation, raw.trim().toLowerCase());
  const mine = found.filter((f) => f.kind === kind);
  if (mine.length === 1) {
    const body = await entity(db, generation, kind, mine[0].id);
    return body ? { body, id: mine[0].id } : {};
  }
  return mine.length > 1 ? { choices: mine } : found.length ? { choices: found } : {};
}

function ambiguous(choices: { kind: string; id: string }[], origin: string) {
  return answer({ error: "ambiguous", message: "This identifier names more than one entity; choose one.",
    choices: choices.map((c) => ({ ...c, href: origin + href(c.kind, c.id) })) }, 300);
}

async function search(db: CommonsDb, generation: number, params: URLSearchParams, origin: string) {
  const q = text(params, "q");
  const match = q ? ftsQuery(q) : undefined;
  if (!match) throw new QueryError("q needs a word of two or more letters, or a number.");
  const kind = oneOf(params, "kind", kinds);
  const county = countyParam(params);
  const system = text(params, "system", /^[A-Z0-9-]{2,16}$/);
  if (system && kind !== "code") throw new QueryError("A code system requires kind=code.");
  const n = size(params, 20, 50);
  const where = ["generation=?"]; const args: unknown[] = [generation];
  if (kind) { where.push("kind=?"); args.push(kind); }
  if (county) { where.push("county_fips=?"); args.push(county); }
  if (system) { where.push("id>=? AND id<?"); args.push(system + ":", system + ";"); }
  const sql = (table: string) => `SELECT kind,id,name,county_fips FROM ${table} WHERE ${table} MATCH ? AND ${where.join(" AND ")} ORDER BY bm25(${table},10.0,2.0)*weight LIMIT ?`;
  type Hit = { kind: string; id: string; name: string; county_fips: string | null };
  let hits: Hit[] = [];
  if (kind !== "code") hits = await rows<Hit>(db, sql("commons_search"), match, ...args, n);
  if ((kind === "code" || (!kind && hits.length < n)) && !county) hits = hits.concat(await rows<Hit>(db, sql("commons_code_search"), match, ...args, n - hits.length));
  const results = hits.map((h) => ({ kind: h.kind, id: h.id, name: h.name, county_fips: h.county_fips,
    county: h.county_fips ? countyNames[h.county_fips] ?? null : null, href: origin + href(h.kind, h.id) }));
  if (format(params) === "csv") return csv(results, ["kind", "id", "name", "county_fips", "county", "href"], "commons-search");
  return answer({ q, results, note: results.length === n ? "More may match; narrow with kind or county, or add a word." : null });
}

async function resolve(db: CommonsDb, generation: number, params: URLSearchParams, origin: string) {
  const raw = text(params, "id", idPattern);
  if (!raw) throw new QueryError("Give id.");
  const found = await rows<{ kind: string; id: string }>(db, "SELECT kind,id FROM commons_aliases WHERE generation=? AND alias=?", generation, raw.trim().toLowerCase());
  if (!found.length) return notFound("No entity has this identifier. Try /search?q=.");
  return answer({ id: raw, matches: found.map((f) => ({ ...f, href: origin + href(f.kind, f.id) })) });
}

const hospitalStatuses = ["open", "closed", "program", "unit", "all"] as const;
const hospitalTypes = ["acute", "cancer", "childrens", "critical_access", "psychiatric", "rehabilitation", "long_term",
  "veterans", "defense", "federal", "state_institution", "transplant", "unit", "other"] as const;
const hospitalData = ["prices", "drug_prices", "finances", "quality", "program_340b"] as const;

export function hospitalCsv(items: Row[]) {
  return csv(items.map((r) => ({ ...r, ...Object.fromEntries(Object.entries((r.data as Row) ?? {}).map(([k, v]) => ["has_" + k, v])) })),
    ["id", "ccn", "name", "type", "status", "city", "county_fips", "county", "sites", "stars", "price_files", "has_340b",
      "has_prices", "has_drug_prices", "has_finances", "has_quality", "has_program_340b", "parent", "href"], "commons-hospitals");
}

async function hospitalRows(db: CommonsDb, generation: number, origin: string, low = "", strict = false, limit?: number) {
  const found = await rows<Body & { key: string }>(db,
    `SELECT key,body FROM commons_entity_items WHERE generation=? AND kind='list' AND id='hospitals' AND collection='rows' AND key${strict ? ">" : ">="}? AND key<? ORDER BY key${limit ? " LIMIT ?" : ""}`,
    generation, low, "\uffff", ...(limit ? [limit] : []));
  return found.map((r) => ({ ...parse(r, origin), _key: r.key } as Row & { _key: string }));
}

/** The directory needs the whole regional roster for its counts, sorts and export.
 * Read that short key range once. Search the hospital index without the public
 * autocomplete limit, since several names can point to one hospital. */
export async function hospitalDirectoryData(db: CommonsDb, q: string, origin: string) {
  const match = q ? ftsQuery(q) : undefined;
  if (q && !match) throw new QueryError("Enter at least two letters or a number.");
  const current = await release(db);
  if (!current) return;
  const generation = current.generation;
  const matches = new Map<string, string>();
  if (match) {
    const hits = await rows<{ id: string; name: string }>(db,
      `SELECT id,name FROM commons_search WHERE commons_search MATCH ? AND generation=? AND kind='hospital'
       ORDER BY bm25(commons_search,10.0,2.0)*weight`, match, generation);
    for (const hit of hits) if (!matches.has(hit.id)) matches.set(hit.id, hit.name);
    if (/\d/.test(q)) {
      const aliases = await rows<{ id: string }>(db,
        "SELECT id FROM commons_aliases WHERE generation=? AND alias=? AND kind='hospital'", generation, q.toLowerCase());
      for (const { id } of aliases) matches.set(id, "");
    }
    if (!matches.size) return { rows: [] as Row[], matches };
  }
  const list = await hospitalRows(db, generation, origin);
  return { rows: list.filter(r => !match || matches.has(String(r.id))).map(({ _key, ...r }) => r), matches };
}

async function hospitals(db: CommonsDb, generation: number, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  if (!parts.length) {
    const county = countyParam(params);
    const n = size(params);
    const start = text(params, "after");
    const status = oneOf(params, "status", hospitalStatuses) ?? "open";
    const type = oneOf(params, "type", hospitalTypes);
    const has = oneOf(params, "has", hospitalData);
    // One key range with one lower bound, so the primary key seeks on it. The list holds about 115 rows, so a
    // county, status, type or data filter reads it whole and filters it: a county also lists the campuses of
    // hospitals filed in another county (row.counties).
    const low = start ?? "", strict = Boolean(start);
    const filtered = status !== "all" || Boolean(county || type || has);
    const list = (await hospitalRows(db, generation, origin, low, strict, filtered ? 1000 : n + 1))
      .filter((r) => (status === "all" || r.status === status || (status === "open" && r.status === "listed"))
        && (!county || r.county_fips === county || ((r.counties as string[] | undefined) ?? []).includes(county)) && (!type || r.type === type)
        && (!has || Boolean((r.data as Row | undefined)?.[has])));
    const query = { ...(county ? { county } : {}), ...(status !== "open" ? { status } : {}), ...(type ? { type } : {}), ...(has ? { has } : {}) };
    const out = page(list, (r) => String(r._key), n, (a) => origin + `${base}/hospitals?` + new URLSearchParams({ ...query, after: a, size: String(n) }));
    const items = out.items.map(({ _key, ...r }): Row => ({ ...r, href: origin + href("hospital", String(r.id)) }));
    if (format(params) === "csv") return hospitalCsv(items);
    return answer({ hospitals: items, next_after: out.next_after, next: out.next });
  }
  const [id, sub] = parts;
  if (parts.length > 2 || (sub && sub !== "contract-pharmacies")) return notFound("Unknown hospital route.");
  const found = await lookup(db, generation, "hospital", id);
  if (found.choices) return ambiguous(found.choices, origin);
  if (!found.body || !found.id) return notFound("No hospital has this identifier. Try /search?q=&kind=hospital.");
  if (!sub) return answer(parse(found.body, origin));
  return contractPharmacies(db, generation, found.id, params, origin, `${base}/hospitals/${seg(found.id)}/contract-pharmacies`);
}

async function contractPharmacies(db: CommonsDb, generation: number, id: string, params: URLSearchParams, origin: string, path: string) {
  const status = oneOf(params, "status", statuses);
  const n = size(params);
  const start = text(params, "after");
  const low = start ?? (status ? status + ":" : "");
  const high = status ? status + ";" : "￿";
  const found = await rows<Body & { key: string }>(db,
    `SELECT key,body FROM commons_entity_items WHERE generation=? AND kind='340b-entity' AND id=? AND collection='contract-pharmacies' AND key${start ? ">" : ">="}? AND key<? ORDER BY key LIMIT ?`,
    generation, id, low, high, n + 1);
  const list = found.map((r) => ({ ...parse(r, origin), _key: r.key } as Row & { _key: string }));
  const out = page(list, (r) => String(r._key), n, (a) => origin + path + "?" + new URLSearchParams({ ...(status ? { status } : {}), after: a, size: String(n) }));
  const items = out.items.map(({ _key, ...r }) => r);
  if (format(params) === "csv") return csv(items, ["pharmacy", "chain", "city", "state", "county_fips", "status", "begin", "end", "record_id"], "contract-pharmacies");
  return answer({ id, contract_pharmacies: items, next_after: out.next_after, next: out.next });
}

async function program340b(db: CommonsDb, generation: number, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  if (!parts.length || (parts.length === 1 && parts[0] === "dsh")) {
    const row = await entity(db, generation, "340b", parts[0] ?? "");
    if (!row) return notFound("340B is not loaded.");
    const body = parse(row, origin);
    const county = countyParam(params);
    if (county && Array.isArray(body.counties)) body.counties = (body.counties as Row[]).filter((c) => c.county_fips === county);
    return answer(body);
  }
  if (parts[0] === "events" && parts.length === 1) {
    const kind = oneOf(params, "kind", eventKinds);
    const county = countyParam(params);
    const subject = text(params, "subject_id", idPattern);
    const n = size(params);
    const start = text(params, "after");
    const low = kind ? kind + ":" : "";
    const high = start ?? (kind ? kind + ";" : "￿");
    // Each kind holds at most a few hundred events; with a county or subject filter the kind is read whole.
    const filtered = Boolean(county || subject);
    const found = await rows<Body & { key: string }>(db,
      `SELECT key,body FROM commons_entity_items WHERE generation=? AND kind='340b' AND id='' AND collection='events' AND key>=? AND key<? ORDER BY key DESC LIMIT ?`,
      generation, low, high, filtered ? 1000 : n + 1);
    const list = found.map((r) => ({ ...parse(r, origin), _key: r.key } as Row & { _key: string }))
      .filter((r) => (!county || r.county_fips === county) && (!subject || r.subject_id === subject));
    const out = page(list, (r) => String(r._key), n, (a) => origin + `${base}/340b/events?` + new URLSearchParams({ ...(kind ? { kind } : {}), ...(county ? { county } : {}), ...(subject ? { subject_id: subject } : {}), after: a, size: String(n) }));
    const items = out.items.map(({ _key, ...r }) => r);
    if (format(params) === "csv") return csv(items, ["kind", "date", "title", "entity", "county_fips", "subject_id", "amount_usd", "record_id", "source_url"], "340b-events");
    return answer({ events: items, next_after: out.next_after, next: out.next });
  }
  if (parts[0] === "entities" && parts.length >= 2 && parts.length <= 3) {
    if (parts[2] && parts[2] !== "contract-pharmacies") return notFound("Unknown 340B route.");
    const found = await lookup(db, generation, "340b-entity", parts[1]);
    if (found.choices) return ambiguous(found.choices, origin);
    if (!found.body || !found.id) return notFound("No 340B covered entity has this identifier.");
    if (!parts[2]) return answer(parse(found.body, origin));
    return contractPharmacies(db, generation, found.id, params, origin, `${base}/340b/entities/${seg(found.id)}/contract-pharmacies`);
  }
  return notFound("Unknown 340B route.");
}

async function counties(db: CommonsDb, generation: number, route: string, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  if (!parts.length) {
    return answer({ counties: Object.entries(countyNames).map(([fips, name]) => ({ fips, name, href: origin + href("county", fips) })) });
  }
  if (parts.length > 1) return notFound("Unknown county route.");
  const fips = countyParam(new URLSearchParams({ county: parts[0] }));
  const row = fips && await entity(db, generation, "county", fips);
  return row ? answer(parse(row, origin)) : notFound("No card for this county.");
}

const unavailable = () => answer({ error: "commons_unified_unavailable", message: "The unified Commons layer is not loaded yet." }, 503);

async function dispatch(db: CommonsDb, current: Release, route: string, url: URL, origin: string) {
  const g = current.generation;
  if (route === "/search") return search(db, g, url.searchParams, origin);
  if (route === "/resolve") return resolve(db, g, url.searchParams, origin);
  if (route === "/hospitals" || route.startsWith("/hospitals/")) return hospitals(db, g, route, url.searchParams, origin);
  if (route === "/340b" || route.startsWith("/340b/")) return program340b(db, g, route, url.searchParams, origin);
  if (route === "/counties" || route.startsWith("/counties/")) return counties(db, g, route, origin);
  return notFound("Unknown route.");
}

export async function unifiedApi(request: Request, db: CommonsDb, route: string, origin: string, build: string, cache: Cache = {}) {
  const url = new URL(request.url);
  const current = await release(db);
  if (!current) return unavailable();
  const make = () => dispatch(db, current, route, url, origin);
  const store = cache.store ?? defaultCache();
  if (!store || !build || request.method.toUpperCase() !== "GET") return make();
  const key = cacheKey(new Request(url.origin + url.pathname + url.search), current.revision.slice(0, 32) + "." + build, "unified");
  const hit = await store.match(key).catch(() => undefined);
  if (hit) return fromCache(hit, undefined);
  const response = await make();
  if (response.status === 200) {
    const saving = forCache(response, undefined).then((copy) => store.put(key, copy)).catch(() => undefined);
    if (cache.waitUntil) cache.waitUntil(saving); else await saving;
  }
  return response;
}

/** The same answers as the routes, as data, for MCP tools: { status, body }. */
export async function unifiedData(db: CommonsDb, path: string, origin: string) {
  return unifiedReader(db, origin)(path);
}

/** One release lookup per rendered page, even when its sections read concurrently. */
export function unifiedReader(db: CommonsDb, origin: string) {
  const snapshot = release(db);
  return async (path: string) => {
    const current = await snapshot;
    const url = new URL(origin + "/api/data/v1" + path);
    const route = url.pathname.slice("/api/data/v1".length);
    const response = current ? await dispatch(db, current, route, url, origin) : unavailable();
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
}

/** What `_mapping` says about these routes. */
export function unifiedMapping() {
  return {
    description: "One way into everything in the Commons: search by name, resolve any identifier, and read one precomputed card per hospital, county and 340B covered entity that links to every related route (records, prices, drug ratios, finances, history, coverage). Every route reads by key.",
    identifiers: "A hospital is facility:<CCN>. A bare CCN, provider:/reporter:cms-cost-report:<CCN>, a price-file id, a roster site id, a 340B id and (where it files for one hospital) an EIN all resolve to it. Counties take a name or FIPS everywhere.",
    conventions: "Lists page with after → next_after and an absolute next URL; size 1–100 (default 50); format=csv on lists; errors are {error, message}; links in answers are absolute.",
    routes: {
      "/search?q=&kind=&county=&size=&format=": "Names of hospitals, sites, price files, counties, 340B entities and drugs, then public titles of billing codes (never CPT, NUBC, ADA or APR-DRG text). kind: " + kinds.join(", ") + ".",
      "/resolve?id=": "What any identifier names, with links.",
      "/hospitals?county=&after=&size=&format=": "The region's hospitals (Medicare providers), with price-file and 340B flags.",
      "/hospitals/{any id}": "One hospital's card: identity, sites, price files, drug-price summary, 340B, quality and links to every related route.",
      "/hospitals/{any id}/contract-pharmacies?status=&after=&size=&format=": "Its 340B contract pharmacies (status active, ended or future).",
      "/340b?county=": "Regional 340B overview: figures with trends, counties, registrations and contracts by year, reasons registrations ended, audits, DSH summary.",
      "/340b/dsh": "Hospitals against the 11.75% DSH threshold (8% for rural referral and sole community hospitals).",
      "/340b/entities/{any id}": "One covered entity (hospital or other).",
      "/340b/entities/{any id}/contract-pharmacies": "Its contract pharmacies.",
      "/340b/events?kind=&county=&subject_id=&after=&size=&format=": "HRSA audits, hospital disclosures, Medicare remedy payments and policy items, newest first.",
      "/counties": "The nine counties with links to their cards.",
      "/counties/{fips or name}": "County cards: population, hospitals, price files, 340B and links.",
    },
    caution: "340B ceiling prices are confidential by statute and are not in the Commons.",
  };
}
