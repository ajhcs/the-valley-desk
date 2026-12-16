import type { CommonsDb } from "./commons";
import { QueryError, toCsv } from "./commons-query";
import { cacheKey, defaultCache, forCache, fromCache, type CacheStore } from "../ingest/public-directory-cache";

/**
 * Code meanings, drug price ratios and their public context (migrations-data/0009, loaded by
 * ops/code_meanings_d1.py). Every read is by primary key or a short key range on a table built for
 * that page, so a response reads about as many rows as it returns plus the one release row, and the
 * release revision alone versions the edge cache.
 */
export const codeMeaningRoutes = ["/code-meanings", "/codes", "/drug-prices", "/code-context"] as const;
export const isCodeMeaningRoute = (route: string) => codeMeaningRoutes.some((r) => route === r || route.startsWith(r + "/"));

type Release = { generation: number; revision: string; loaded: string; about: string };
type Body = { body: string };
type Cache = { store?: CacheStore; waitUntil?: (work: Promise<unknown>) => void };

const defaultSystems = ["CPT", "HCPCS", "MS-DRG", "NDC"];
const systemPattern = /^[A-Z0-9-]{2,16}$/;
const codePattern = /^[A-Za-z0-9][A-Za-z0-9.-]{0,15}$/; // ICD-10-CM keeps its dot; APR-DRG pairs a DRG and severity with "-"
const filePattern = /^[a-f0-9]{16}$/;
const slugPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const textLimit = 200;
const lineLimit = 500;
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
/** CSV of a list answer: the named columns first, then every other field in name order (objects as JSON). */
function csvOf(list: Record<string, unknown>[], first: string[], name: string) {
  const rest = [...new Set(list.flatMap((r) => Object.keys(r)))].filter((k) => !first.includes(k)).sort();
  return new Response(toCsv(list, [...first, ...rest]), { headers: { ...headers,
    "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}.csv"` } });
}
const wantsCsv = (params: URLSearchParams) => {
  const f = params.get("format");
  if (f !== null && f !== "json" && f !== "csv") throw new QueryError("format must be json or csv.");
  return f === "csv";
};
/** Each hospital row links to its unified hospital card and its payer lines. */
const fileLinks = (origin: string, drug: string | undefined, file: unknown) => typeof file === "string" ? { links: {
  hospital: origin + "/api/data/v1/hospitals/" + file,
  ...(drug ? { lines: origin + `/api/data/v1/drug-prices/${drug}/${file}` } : {}),
  hospital_prices: origin + "/api/data/v1/hospital-prices?file=" + file,
} } : {};
const parse = (row: Body) => JSON.parse(row.body) as Record<string, unknown>;

async function rows<T>(db: CommonsDb, sql: string, ...args: unknown[]) {
  return (await db.prepare(sql).bind(...args).all<T>()).results;
}

async function release(db: CommonsDb): Promise<Release | undefined> {
  try {
    return (await db.prepare("SELECT generation,revision,loaded,about FROM code_meaning_release WHERE id=1").all<Release>()).results[0];
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?code_meaning_release\b/i.test(error.message)) return undefined;
    throw error;
  }
}

function size(params: URLSearchParams, fallback = 50, most = 100) {
  const raw = params.get("size");
  if (raw === null) return fallback;
  const n = Number(raw);
  if (!/^\d{1,3}$/.test(raw) || n < 1 || n > most) throw new QueryError(`size must be between 1 and ${most}.`);
  return n;
}

function text(params: URLSearchParams, name: string, pattern?: RegExp) {
  const value = params.get(name);
  if (value === null) return undefined;
  if (!value || value.length > textLimit || /[\u0000-\u001f\u007f]/.test(value) || (pattern && !pattern.test(value))) {
    throw new QueryError(`Invalid ${name}.`);
  }
  return value;
}

/** The loaded systems come from the release, so a new vocabulary needs a load, not a deploy. */
function system(value: string | undefined, about: Record<string, unknown>) {
  const systems = Array.isArray(about.systems) ? about.systems as string[] : defaultSystems;
  const upper = value?.toUpperCase();
  const found = upper && systemPattern.test(upper) ? systems.find((s) => s === upper) : undefined;
  if (!found) throw new QueryError("system must be one of " + systems.join(", ") + ".");
  return found;
}

/** The smallest string greater than every string starting with prefix (codes are ASCII). */
const after = (prefix: string) => prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);

async function codes(db: CommonsDb, generation: number, about: Record<string, unknown>, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  if (parts.length === 2) {
    const [sys, code] = [system(parts[0], about), parts[1]];
    if (!codePattern.test(code)) throw new QueryError("Invalid code.");
    const [row] = await rows<Body>(db, "SELECT body FROM code_meanings WHERE generation=? AND system=? AND code=?", generation, sys, code.toUpperCase());
    return row ? answer({ system: sys, code: code.toUpperCase(), ...parse(row) }) : notFound("No hospital price file lists this code.");
  }
  if (parts.length) return notFound("Use /codes?system=… or /codes/{system}/{code}.");
  const sys = system(text(params, "system"), about);
  const prefix = text(params, "prefix", codePattern)?.toUpperCase();
  const start = text(params, "after", codePattern)?.toUpperCase() ?? "";
  const n = size(params);
  // One lower bound only: given two, D1's planner can seek on the weaker one and walk the whole system.
  const where = ["generation=?", "system=?"];
  const args: unknown[] = [generation, sys];
  if (prefix && start < prefix) { where.push("code>=?"); args.push(prefix); } else { where.push("code>?"); args.push(start); }
  if (prefix) { where.push("code<?"); args.push(after(prefix)); }
  const found = await rows<Body & { code: string }>(db, `SELECT code,body FROM code_meanings WHERE ${where.join(" AND ")} ORDER BY code LIMIT ?`, ...args, n + 1);
  const page = found.slice(0, n);
  const next = found.length > n ? page.at(-1)!.code : null;
  const query = (key: string) => new URLSearchParams({ system: sys, ...(prefix ? { prefix } : {}), after: key, size: String(n) });
  if (wantsCsv(params)) return csvOf(page.map((r) => ({ system: sys, code: r.code, ...parse(r) })), ["system", "code"], `codes-${sys}`);
  return answer({ system: sys, codes: page.map((r) => ({ code: r.code, ...parse(r) })), next_after: next,
    next: next ? origin + "/api/data/v1/codes?" + query(next) : null });
}

async function drugPrices(db: CommonsDb, generation: number, about: Record<string, unknown>, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  const { references, rule, band } = about;
  if (!parts.length) {
    const file = text(params, "file", filePattern);
    if (file) {
      // Named index: without statistics the planner may otherwise walk the whole generation.
      const found = await rows<Body>(db, "SELECT body FROM drug_price_files INDEXED BY drug_price_files_file WHERE generation=? AND file=? ORDER BY drug", generation, file);
      if (!found.length) return notFound("No ratios for this price file.");
      const list = found.map(parse);
      if (wantsCsv(params)) return csvOf(list, ["drug", "file"], `drug-prices-${file}`);
      return answer({ file, drugs: list, references, links: fileLinks(origin, undefined, file).links });
    }
    // Key order, then rank order here: sorting fifty rows in SQL doubles the rows read.
    const drugs = await rows<Body & { rank: number }>(db, "SELECT rank,body FROM drug_price_drugs WHERE generation=? ORDER BY drug", generation);
    const list = drugs.sort((a, b) => a.rank - b.rank).map(parse);
    if (wantsCsv(params)) return csvOf(list, ["rank", "code", "brand", "generic"], "drug-prices");
    return answer({ drugs: list, references, rule, band });
  }
  const [drug, file] = parts;
  if (!codePattern.test(drug) || parts.length > 2) throw new QueryError("Invalid drug.");
  const code = drug.toUpperCase();
  if (parts.length === 1) {
    const [head] = await rows<Body>(db, "SELECT body FROM drug_price_drugs WHERE generation=? AND drug=?", generation, code);
    if (!head) return notFound("This drug is not in the drug set.");
    const files = await rows<Body>(db, "SELECT body FROM drug_price_files WHERE generation=? AND drug=? ORDER BY file", generation, code);
    const list = files.map(parse).map((f) => ({ ...f, ...fileLinks(origin, code, f.file) }));
    if (wantsCsv(params)) return csvOf(list, ["drug", "file", "name"], `drug-prices-${code}`);
    return answer({ drug: parse(head), files: list, references });
  }
  if (!filePattern.test(file)) throw new QueryError("Invalid file.");
  const [head] = await rows<Body>(db, "SELECT body FROM drug_price_files WHERE generation=? AND drug=? AND file=?", generation, code, file);
  if (!head) return notFound("No ratios for this drug in this price file.");
  const lines = await rows<Body>(db, "SELECT body FROM drug_price_lines WHERE generation=? AND drug=? AND file=? ORDER BY seq LIMIT ?", generation, code, file, lineLimit + 1);
  const kept = lines.slice(0, lineLimit).map(parse);
  if (wantsCsv(params)) return csvOf(kept, ["seq", "payer", "plan", "plan_type", "kind", "ratio"], `drug-prices-${code}-${file}`);
  return answer({ ...parse(head), ...fileLinks(origin, undefined, file), lines: kept, truncated: lines.length > lineLimit, references });
}

async function context(db: CommonsDb, generation: number, about: Record<string, unknown>, params: URLSearchParams, origin: string) {
  const sections = (about.context_sections ?? {}) as Record<string, unknown>;
  const section = text(params, "section", slugPattern);
  if (!section) return answer({ sections });
  if (!(section in sections)) return notFound("Unknown section.");
  const collection = text(params, "collection");
  const key = text(params, "key");
  if (!collection) {
    if (key) throw new QueryError("Name a collection with key.");
    const [row] = await rows<Body>(db, "SELECT body FROM code_meaning_context WHERE generation=? AND section=? AND collection='' AND key=''", generation, section);
    return row ? answer({ section, ...parse(row) }) : notFound("Unknown section.");
  }
  if (key) {
    const [row] = await rows<Body>(db, "SELECT body FROM code_meaning_context WHERE generation=? AND section=? AND collection=? AND key=?", generation, section, collection, key);
    return row ? answer({ section, collection, key, item: parse(row) }) : notFound("No item with this key.");
  }
  const n = size(params);
  const start = text(params, "after") ?? "";
  const found = await rows<Body & { key: string }>(db,
    "SELECT key,body FROM code_meaning_context WHERE generation=? AND section=? AND collection=? AND key>? ORDER BY key LIMIT ?",
    generation, section, collection, start, n + 1);
  if (!found.length && !start) return notFound("Unknown collection.");
  const page = found.slice(0, n);
  const next = found.length > n ? page.at(-1)!.key : null;
  return answer({ section, collection, items: page.map((r) => ({ key: r.key, item: parse(r) })), next_after: next,
    next: next ? origin + "/api/data/v1/code-context?" + new URLSearchParams({ section, collection, after: next, size: String(n) }) : null });
}

/** /api/data/v1/code-meanings, /codes, /drug-prices and /code-context. */
export async function codeMeaningsApi(request: Request, db: CommonsDb, route: string, origin: string, build: string, cache: Cache = {}) {
  const url = new URL(request.url);
  const current = await release(db);
  if (!current) return answer({ error: "code_meanings_unavailable", message: "The code meanings are not loaded yet." }, 503);
  const make = async () => {
    const about = JSON.parse(current.about) as Record<string, unknown>;
    if (route === "/code-meanings") {
      return answer({ revision: current.revision, loaded: current.loaded, ...about, endpoints: {
        codes: origin + "/api/data/v1/codes?system=HCPCS&prefix=J92",
        code: origin + "/api/data/v1/codes/HCPCS/J9271",
        drug_prices: origin + "/api/data/v1/drug-prices",
        drug: origin + "/api/data/v1/drug-prices/J9271",
        context: origin + "/api/data/v1/code-context",
      } });
    }
    if (route === "/codes" || route.startsWith("/codes/")) return codes(db, current.generation, about, route, url.searchParams, origin);
    if (route === "/drug-prices" || route.startsWith("/drug-prices/")) return drugPrices(db, current.generation, about, route, url.searchParams, origin);
    if (route === "/code-context") return context(db, current.generation, about, url.searchParams, origin);
    return notFound("Unknown code meaning route.");
  };
  const store = cache.store ?? defaultCache();
  if (!store || !build || request.method.toUpperCase() !== "GET") return make();
  const key = cacheKey(new Request(url.origin + url.pathname + url.search), current.revision.slice(0, 32) + "." + build, "codes");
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
export async function codeMeaningsData(db: CommonsDb, path: string, origin: string) {
  const url = new URL(origin + "/api/data/v1" + path);
  const route = url.pathname.slice("/api/data/v1".length);
  const response = await codeMeaningsApi(new Request(url), db, route, origin, "", {});
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

/** What `_mapping` says about these routes. */
export function codeMeaningsMapping() {
  return {
    description: "Billing codes found in the region's hospital price files with their public meaning and validity, hospital drug prices as ratios to Medicare's Part B payment limit, and the public context around them. Precomputed; every route reads by key.",
    routes: {
      "/code-meanings": "Release, counts, loaded systems, context sections, reference ratios and notices.",
      "/codes?system=&prefix=&after=&size=": "Codes of one system in key order (size at most 100; continue with next_after). prefix narrows to codes starting with it.",
      "/codes/{system}/{code}": "One code: outcomes across files, validity dates, public descriptor where licensing allows (never CPT text), RBCS category, crosswalks, FDA and RxNorm names, ASP payment limits.",
      "/drug-prices": "The drug set (top Part B drugs by 2024 spending) with regional median ratios by kind of amount and plan type. file=<price file id> lists one hospital's drugs instead.",
      "/drug-prices/{drug}": "One drug at each hospital, rolled up by kind (gross, cash, negotiated by Medicare, Medicaid and other plans).",
      "/drug-prices/{drug}/{file}": "The payer lines behind one hospital's figures for one drug.",
      "/code-context?section=&collection=&key=&after=&size=": "Context sections (population, disease burden, Medicare spending, cost-to-charge, enrollment, patient cost, quality). No section lists them; section alone describes one; collection pages its items; key reads one.",
    },
    ratio: "Amount per HCPCS billing unit divided by the Medicare Part B payment limit for the file's quarter (ASP plus 6%, or 95% of AWP for vaccines). 1 is Medicare's limit, 0.9434 is ASP, 0.7311 is ASP minus 22.5%.",
  };
}
