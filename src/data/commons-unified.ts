import type { CommonsDb } from "./commons";
import { relatedAnswers } from "./commons-answers";
import { hospitalDisclosureTrack, hospitalRecordFilter } from "./commons-records";
import { datasetProvenanceUrl } from "./commons-provenance";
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

function pathSegment(value: string) {
  try { return decodeURIComponent(value); }
  catch { throw new QueryError("Invalid percent encoding in the URL path."); }
}

const base = "/api/data/v1";
const textLimit = 200;
const kinds = ["hospital", "price-file", "county", "340b-entity", "drug", "code", "dataset"] as const;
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
  const values = params.getAll(name);
  if (!values.length) return undefined;
  const codes = new Set(values.map(value => countyValue(value, name)));
  if (codes.size !== 1) throw new QueryError(`Conflicting ${name} parameters. Supply one county.`);
  return [...codes][0];
}

function countyValue(value: string, name: string) {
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
    case "dataset": return `/api/directory/regional-data/${encodeURIComponent(id)}`;
    default: return `${base}/resolve?id=${encodeURIComponent(id)}`;
  }
}

function csv(list: Row[], columns: string[], name: string) {
  const extra = [...new Set(list.flatMap((r) => Object.keys(r)))].filter((k) => !columns.includes(k)).sort();
  return new Response(toCsv(list, [...columns, ...extra]), { headers: { ...headers,
    "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
}

/** Give CSV readers the same continuation and filters as the corresponding JSON page. */
function pagedCsv(response: Response, next: string | null, after: string | null) {
  if (next && after) {
    const url = new URL(next);
    url.searchParams.set("format", "csv");
    response.headers.set("Link", `<${url.href}>; rel="next"`);
    response.headers.set("X-Next-After", after);
    response.headers.set("Access-Control-Expose-Headers", "Link, X-Next-After");
  }
  return response;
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
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (key === "county") continue; // countyParam reconciles equivalent names and FIPS codes.
    if (!["q", "kind", "system", "size", "format"].includes(key)) throw new QueryError(`Unknown search parameter: ${key}.`);
    if (seen.has(key)) throw new QueryError(`Supply ${key} only once.`);
    seen.add(key);
  }
  const q = text(params, "q");
  const match = q ? ftsQuery(q) : undefined;
  if (!match) throw new QueryError("q needs a word of two or more letters, or a number.");
  if (params.get("kind") === "measure") throw new QueryError(`Measures use ${base}/measures?q=${encodeURIComponent(q!)}.`);
  const kind = oneOf(params, "kind", kinds);
  const county = countyParam(params);
  if (kind === "code" && county) throw new QueryError("Billing codes have no county filter. Omit county.");
  const system = text(params, "system", /^[A-Z0-9-]{2,16}$/);
  if (system && kind !== "code") throw new QueryError("A code system requires kind=code.");
  const n = size(params, 20, 50);
  const output = format(params);
  const where = ["generation=?"]; const args: unknown[] = [generation];
  if (kind) { where.push("kind=?"); args.push(kind); }
  if (county) { where.push("county_fips=?"); args.push(county); }
  if (system) { where.push("id>=? AND id<?"); args.push(system + ":", system + ";"); }
  const sql = (table: "commons_search" | "commons_code_search", extra = "") =>
    `SELECT kind,id,name,county_fips FROM ${table} WHERE ${table} MATCH ? AND ${where.join(" AND ")}${extra} ORDER BY bm25(${table},10.0,2.0)*weight LIMIT ?`;
  type Hit = { kind: string; id: string; name: string; county_fips: string | null };
  let hits: Hit[] = [];
  if (kind !== "code") {
    // The regional publisher can withdraw a dataset between name-index rebuilds.
    // Check membership before LIMIT so an invisible hit never consumes a result slot.
    const membership = !kind || kind === "dataset"
      ? " AND (kind<>'dataset' OR EXISTS (SELECT 1 FROM datasets d WHERE d.id=commons_search.id))" : "";
    hits = await rows<Hit>(db, sql("commons_search", membership), match, ...args, n);
  }
  if ((kind === "code" || (!kind && hits.length < n)) && !county) hits = hits.concat(await rows<Hit>(db, sql("commons_code_search"), match, ...args, n - hits.length));
  const results = hits.map((h) => ({ kind: h.kind, id: h.id, name: h.name, county_fips: h.county_fips,
    county: h.county_fips ? countyNames[h.county_fips] ?? null : null, href: origin + href(h.kind, h.id),
    ...(output === "json" && h.kind === "dataset" ? { provenance: datasetProvenanceUrl(origin, h.id) } : {}) }));
  if (output === "csv") return csv(results, ["kind", "id", "name", "county_fips", "county", "href"], "commons-search");
  return answer({ q, results, ...(!kind && !county && relatedAnswers(q, origin)), note: results.length === n ? "More may match; narrow with kind or county, or add a word." : null });
}

async function resolve(db: CommonsDb, generation: number, params: URLSearchParams, origin: string) {
  for (const key of params.keys()) {
    if (key !== "id") throw new QueryError(`Unknown resolve parameter: ${key}. Supply only id.`);
  }
  if (params.getAll("id").length !== 1) throw new QueryError("Supply exactly one id.");
  const raw = text(params, "id", idPattern);
  if (!raw) throw new QueryError("Give id.");
  const alias = raw.trim().toLowerCase();
  // Regional datasets can change between unified index builds. Use the current
  // catalog's primary key to return the directory entry and the release history.
  type Match = { kind: string; id: string };
  const found = alias.startsWith("regional:")
    ? await rows<Match>(db, "SELECT 'dataset' AS kind,id FROM datasets WHERE id=?", alias)
    : await rows<Match>(db, "SELECT kind,id FROM commons_aliases WHERE generation=? AND alias=?", generation, alias);
  if (!found.length) return notFound("No entity has this identifier. Try /search?q=.");
  return answer({ id: raw, matches: found.map((f) => ({ ...f, href: origin + href(f.kind, f.id),
    ...(f.kind === "dataset" ? { provenance: datasetProvenanceUrl(origin, f.id) } : {}) })) });
}

const hospitalStatuses = ["open", "closed", "program", "unit", "all"] as const;
const hospitalTypes = ["acute", "cancer", "childrens", "critical_access", "psychiatric", "rehabilitation", "long_term",
  "veterans", "defense", "federal", "state_institution", "transplant", "unit", "other"] as const;
const hospitalData = ["prices", "drug_prices", "finances", "quality", "program_340b"] as const;

export function hospitalCsv(items: Row[]) {
  return csv(items.map((r) => ({ ...r, ...Object.fromEntries(Object.entries((r.data as Row) ?? {}).map(([k, v]) => ["has_" + k, v])) })),
    ["id", "ccn", "name", "type", "status", "city", "county_fips", "county", "sites", "stars", "price_files", "has_340b",
      "has_prices", "has_drug_prices", "has_finances", "has_quality", "has_program_340b", "parent", "href",
      "campuses", "counties", "data", "elsewhere", "parent_name", "reporting_note"], "commons-hospitals");
}

// The roster identifies pa:campus-christianacare-aston by a shared price file
// (scripts/regional-data/hospital-coverage/roster/identities.jsonl). Preserve that narrower evidence.
// Older list rows count direct links only. Read each card's reviewed, same-generation
// campus list by primary key, without loading prices, records or inpatient statistics.
function linkedSites(sites: Row[]) {
  return [...new Map(sites.filter(s => s.site_id).map(s => [s.site_id, {
    ...s, relationship: s.site_id === "pa:campus-christianacare-aston" ? "shared-price-file" : s.relationship,
  } as Row])).values()];
}

export const campusScope = "Aston and West Grove share a price file. This does not establish that they report Medicare quality, beds or costs together.";

async function hospitalRows(db: CommonsDb, generation: number, origin: string, low = "", strict = false, limit?: number) {
  const found = await rows<Body & { key: string; linked: string | null }>(db,
    `SELECT i.key,i.body,json_extract(h.body,'$.covers.campuses') AS linked
      FROM commons_entity_items i LEFT JOIN commons_entities h
        ON h.generation=i.generation AND h.kind='hospital' AND h.id=json_extract(i.body,'$.id')
      WHERE i.generation=? AND i.kind='list' AND i.id='hospitals' AND i.collection='rows'
        AND i.key${strict ? ">" : ">="}? AND i.key<? ORDER BY i.key${limit ? " LIMIT ?" : ""}`,
    generation, low, "\uffff", ...(limit ? [limit] : []));
  return found.map(r => {
    const row = parse(r, origin);
    const campuses = linkedSites(JSON.parse(r.linked || "[]")).filter(s => s.kind === "campus");
    if (campuses.length) {
      row.campuses = campuses;
      row.counties = [...new Set([row.county_fips, ...((row.counties as string[]) ?? []), ...campuses.map(s => s.county_fips)]
        .filter(code => typeof code === "string" && Object.hasOwn(countyNames, code)))];
      const elsewhere = campuses.filter(s => s.county_fips && s.county_fips !== row.county_fips);
      if (elsewhere.length) row.elsewhere = elsewhere;
      if (campuses.some(s => s.relationship === "shared-price-file")) row.reporting_note = campusScope;
    }
    return { ...row, _key: r.key } as Row & { _key: string };
  });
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
  const parts = route.split("/").slice(2).map(pathSegment);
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
    if (format(params) === "csv") return pagedCsv(hospitalCsv(items), out.next, out.next_after);
    return answer({ hospitals: items, next_after: out.next_after, next: out.next });
  }
  const [id, sub] = parts;
  if (parts.length > 2 || (sub && sub !== "contract-pharmacies")) return notFound("Unknown hospital route.");
  const found = await lookup(db, generation, "hospital", id);
  if (found.choices) return ambiguous(found.choices, origin);
  if (!found.body || !found.id) return notFound("No hospital has this identifier. Try /search?q=&kind=hospital.");
  if (!sub) {
    const card = parse(found.body, origin);
    const covers = card.covers as Row | undefined;
    if (covers && Array.isArray(covers.campuses)) {
      const sites = linkedSites(covers.campuses);
      covers.campuses = sites;
      covers.count = sites.filter(s => s.kind === "campus").length;
      if (sites.some(s => s.relationship === "shared-price-file")) covers.note = campusScope;
      card.counties = [...new Set([card.county_fips, ...((card.counties as string[]) ?? []),
        ...sites.filter(s => s.kind === "campus").map(s => s.county_fips)].filter(code => typeof code === "string" && Object.hasOwn(countyNames, code)))];
    }
    return answer(card);
  }
  return contractPharmacies(db, generation, found.id, params, origin, `${base}/hospitals/${seg(found.id)}/contract-pharmacies`);
}

async function contractPharmacies(db: CommonsDb, generation: number, id: string, params: URLSearchParams, origin: string, path: string) {
  for (const name of ["status", "size", "after", "format"]) {
    if (params.getAll(name).length > 1) throw new QueryError(`Supply ${name} only once.`);
  }
  const status = oneOf(params, "status", statuses);
  const n = size(params);
  const start = text(params, "after");
  // A cursor from a lower status range would include contracts outside the requested filter.
  if (status && start && !start.startsWith(status + ":")) throw new QueryError("Invalid after for this contract status.");
  const low = start ?? (status ? status + ":" : "");
  const high = status ? status + ";" : "￿";
  const found = await rows<Body & { key: string }>(db,
    `SELECT key,body FROM commons_entity_items WHERE generation=? AND kind='340b-entity' AND id=? AND collection='contract-pharmacies' AND key${start ? ">" : ">="}? AND key<? ORDER BY key LIMIT ?`,
    generation, id, low, high, n + 1);
  const list = found.map((r) => ({ ...parse(r, origin), _key: r.key } as Row & { _key: string }));
  const out = page(list, (r) => String(r._key), n, (a) => origin + path + "?" + new URLSearchParams({ ...(status ? { status } : {}), after: a, size: String(n) }));
  const items = out.items.map(({ _key, ...r }) => r);
  if (format(params) === "csv") {
    // Keep optional fields in the same columns even when a page has no exceptions.
    const response = csv(items, ["pharmacy", "chain", "city", "state", "county_fips", "status", "begin", "end", "record_id",
      "cancelled_before_start", "contract_id", "county", "county_match", "dates_out_of_order", "id_340b",
      "no_longer_in_opais_since", "parent_company", "registered_outside", "store", "store_closed", "street", "zip"], "contract-pharmacies");
    return pagedCsv(response, out.next, out.next_after);
  }
  return answer({ id, contract_pharmacies: items, next_after: out.next_after, next: out.next });
}

// The event key starts with a kind, so sorting by key alone groups remedies ahead of later policies.
// Constrain the generation and kind by index, then sort the small ledger before taking a page.
function eventDetails(row: Body, origin: string) {
  const event = parse(row, origin);
  const date = event.date;
  event.date_precision = !date ? "unknown" : event.kind === "audit" && String(date).length === 4
    ? "fiscal_year" : String(date).length === 4 ? "year" : "day";
  if (event.kind === "disclosure" && !event.date_basis) {
    // Older cards omitted document_date. A coincident period start cannot tell us
    // whether the issuer dated the document or the builder used its last fallback.
    event.date_basis = !date ? null : event.period_end === date ? "period end"
      : event.period_start === date ? "period start or document date" : "document date";
  } else if (event.kind === "audit") {
    event.date_basis = "audit fiscal year";
  } else if (event.kind === "remedy" && !event.date_basis) {
    event.date_basis = !date ? null : event.period_end === date ? "period end or final rule publication" : "final rule publication";
  }
  return event;
}

async function events340b(db: CommonsDb, generation: number, params: URLSearchParams, origin: string) {
  for (const key of params.keys()) {
    if (key === "county") continue;
    if (!["kind", "subject_id", "size", "after", "format"].includes(key)) throw new QueryError(`Unknown event parameter: ${key}.`);
    if (params.getAll(key).length !== 1) throw new QueryError(`Supply ${key} only once.`);
  }
  const kind = oneOf(params, "kind", eventKinds);
  const county = countyParam(params);
  const subject = text(params, "subject_id", idPattern);
  const n = size(params);
  const output = format(params);
  const start = text(params, "after");
  // The selected generation is immutable. Bind the ordinal to its filters so cursors from
  // older releases, other kinds or other hospitals cannot broaden a request.
  const prefix = ["e1", generation, kind, county, subject, ""].join("|");
  const offset = start ? Number(start.slice(prefix.length)) : 0;
  if (start && (!Number.isSafeInteger(offset) || offset < 1 || start !== prefix + offset)) {
    throw new QueryError("Invalid after for this 340B selection or release. Restart without after.");
  }
  const where = ["i.generation=?", "i.kind='340b'", "i.id=''", "i.collection='events'"];
  const args: unknown[] = [generation];
  if (kind) {
    where.push("i.key>=? AND i.key<?");
    args.push(kind + ":", kind + ";");
  }
  if (county && subject) {
    // Two counties and two hospitals on one IRS filing do not imply four links.
    // Use the same direct or linked pair as /records?hospital_links=1.
    const pair = hospitalRecordFilter(county, subject);
    where.push(`((json_extract(i.body,'$.kind')<>'disclosure' AND json_extract(i.body,'$.county_fips')=? AND json_extract(i.body,'$.subject_id')=?)
      OR (i.key>='disclosure:' AND i.key<'disclosure;' AND EXISTS (
        SELECT 1 FROM commons_records r JOIN commons_sources s ON s.track=r.track AND s.source_id=r.source_id
        WHERE r.id=json_extract(i.body,'$.record_id') AND s.active=1 AND r.track=? AND ${pair.where}
      )))`);
    args.push(county, subject, hospitalDisclosureTrack, ...pair.args);
  } else if (county) {
    where.push("(json_extract(i.body,'$.county_fips')=? OR EXISTS (SELECT 1 FROM json_each(i.body,'$.counties') WHERE value=?))");
    args.push(county, county);
  } else if (subject) {
    where.push(`(json_extract(i.body,'$.subject_id')=? OR
      (i.key>='disclosure:' AND i.key<'disclosure;' AND EXISTS (SELECT 1 FROM json_each(i.body,'$.entity_ids') WHERE value=?)))`);
    args.push(subject, subject);
  }
  // YYYY-MM-DD and YYYY sort lexically. Exact days precede coarse years within the same
  // year. A fiscal year is not an invented January 1. Record ID breaks same-date ties.
  const found = await rows<Body>(db, `SELECT i.body FROM commons_entity_items i WHERE ${where.join(" AND ")}
    ORDER BY coalesce(json_extract(i.body,'$.date'),'') DESC, json_extract(i.body,'$.record_id') DESC, i.key DESC
    LIMIT ? OFFSET ?`, ...args, n + 1, offset);
  if (start && !found.length) throw new QueryError("Invalid after. Restart without after.");
  const events = found.slice(0, n).map((row) => eventDetails(row, origin));
  const after = found.length > n ? prefix + (offset + n) : null;
  const query = new URLSearchParams(params);
  if (after) query.set("after", after);
  const next = after ? origin + base + "/340b/events?" + query : null;
  if (output === "csv") {
    const response = csv(events, ["kind", "date", "title", "entity", "county_fips", "subject_id", "amount_usd", "record_id", "source_url",
      "date_precision", "date_basis", "scope", "amount_kind", "period_start", "period_end", "counties", "entity_ids"], "340b-events");
    return pagedCsv(response, next, after);
  }
  return answer({ events, next_after: after, next });
}

async function program340b(db: CommonsDb, generation: number, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(pathSegment);
  if (!parts.length || (parts.length === 1 && parts[0] === "dsh")) {
    const row = await entity(db, generation, "340b", parts[0] ?? "");
    if (!row) return notFound("340B is not loaded.");
    const body = parse(row, origin);
    const county = countyParam(params);
    if (county && Array.isArray(body.counties)) body.counties = (body.counties as Row[]).filter((c) => c.county_fips === county);
    return answer(body);
  }
  if (parts[0] === "events" && parts.length === 1) return events340b(db, generation, params, origin);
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
  const parts = route.split("/").slice(2).map(pathSegment);
  if (!parts.length) {
    return answer({ counties: Object.entries(countyNames).map(([fips, name]) => ({ fips, name, href: origin + href("county", fips) })) });
  }
  if (parts.length > 1) return notFound("Unknown county route.");
  const fips = countyParam(new URLSearchParams({ county: parts[0] }));
  const row = fips && await entity(db, generation, "county", fips);
  if (!row) return notFound("No card for this county.");
  const card = parse(row, origin);
  // Earlier stored cards included a URL with only a county condition. It
  // cannot be executed until a measure is selected.
  const links = card.links as Row | undefined;
  if (links) delete links.observations;
  card.observations_template = { path: origin + base + "/observations", requires: "measure_id", filters: { op: "and", content: [
    { op: "=", content: { field: "county", value: fips } },
    { op: "=", content: { field: "measure_id", value: "{measure_id}" } },
  ] } };
  card.observations_note = "Replace {measure_id} with a measure from /api/data/v1/measures. Send the complete filters object as a single parameter.";
  return answer(card);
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
  // program340b decodes path segments. Escaped spellings of the same endpoint
  // must obey the same generation and membership checks as its canonical URL.
  const events = route.startsWith("/340b/") && pathSegment(route.slice("/340b/".length)) === "events";
  const make = async () => {
    const result = await dispatch(db, current, route, url, origin);
    // A browser cannot recheck the current generation before following an event cursor.
    // The internal cache below can, even when an identical restage retains its digest.
    if (events) {
      result.headers.set("cache-control", "no-store");
      result.headers.set("cdn-cache-control", "no-store");
    }
    return result;
  };
  const params = url.searchParams;
  const liveCatalog = (route === "/search" && (!params.has("kind") || params.get("kind") === "dataset"))
    || (route === "/resolve" && params.get("id")?.trim().toLowerCase().startsWith("regional:"));
  // The unified revision alone cannot prove that a dataset or a reviewed hospital link
  // is still present. These answers need current membership, including on a warm cache.
  if (liveCatalog || (events && params.has("subject_id") && params.has("county"))) {
    const response = await make();
    response.headers.set("cache-control", "no-store");
    response.headers.set("cdn-cache-control", "no-store");
    return response;
  }
  const store = cache.store ?? defaultCache();
  if (!store || !build || request.method.toUpperCase() !== "GET") return make();
  const version = current.generation + "." + current.revision.slice(0, 32) + "." + build;
  const key = cacheKey(new Request(url.origin + url.pathname + url.search), version, "unified");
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
    conventions: "Lists page with after → next_after and an absolute next URL; size 1–100 (default 50); format=csv on lists. Hospital, pharmacy contract and 340B event CSV pages supply Link and X-Next-After headers when more rows remain. Errors are {error, message}; links in answers are absolute.",
    routes: {
      "/search?q=&kind=&county=&system=&size=&format=": "Names of hospitals, sites, price files, counties, 340B entities, datasets and drugs, then public titles of billing codes (never CPT, NUBC, ADA or APR-DRG text). kind: " + kinds.join(", ") + ". Use system only with kind=code. Omit county for code searches. Supply each parameter once.",
      "/resolve?id=": "Resolve one identifier to all matching entities, with links. Regional dataset IDs include a provenance URL. Supply id once and omit other parameters.",
      "/hospitals?county=&after=&size=&format=": "The region's hospitals (Medicare providers), with price-file and 340B flags.",
      "/hospitals/{any id}": "One hospital's card: identity, sites, price files, drug-price summary, 340B, quality and links to every related route.",
      "/hospitals/{any id}/contract-pharmacies?status=&after=&size=&format=": "Its 340B pharmacy contracts (status active, ended or future). Keep status unchanged when paging.",
      "/340b?county=": "Regional 340B overview: figures with trends, counties, registrations and contracts by year, reasons registrations ended, audits, DSH summary.",
      "/340b/dsh": "Hospitals against the 11.75% DSH threshold (8% for rural referral and sole community hospitals).",
      "/340b/entities/{any id}": "One covered entity (hospital or other).",
      "/340b/entities/{any id}/contract-pharmacies": "Its pharmacy contracts. Accepts status, size, after and format. Keep status unchanged when paging.",
      "/340b/events?kind=&county=&subject_id=&after=&size=&format=": "HRSA audits, hospital disclosures, Medicare remedies and policy items. Descending year, exact days before year-only or fiscal years, undated last, then descending record ID for ties. A disclosure can match several hospitals or counties but appears once. Amounts belong to the filing. Pass next_after with the same filters. CSV supplies Link and X-Next-After headers.",
      "/counties": "The nine counties with links to their cards.",
      "/counties/{fips or name}": "County cards: population, hospitals, price files, 340B and links.",
    },
    caution: "340B ceiling prices are confidential by statute and are not in the Commons.",
  };
}
