import type { CommonsDb } from "./commons";
import { activeCodeFilings, groupCodeFilings, missingFilingSchema, type Posting } from "./commons-code-filings";
import { limitOverview, limitRegional } from "./drug-price-minimum";
import { countyAudit, countyComparison, filingContext } from "./drug-county-comparison";
import { countyNames, QueryError, toCsv } from "./commons-query";
import capturedFiles from "../../scripts/regional-data/code-meanings/price-files.json" with { type: "json" };
import displayNames from "../../scripts/regional-data/code-meanings/drugs/display-names.json" with { type: "json" };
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
const drugsLimit = 10;
const pagePartsLimit = 64;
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
function csvOf(list: Record<string, unknown>[], first: string[], name: string, extra: Record<string, string> = {}) {
  const rest = [...new Set(list.flatMap((r) => Object.keys(r)))].filter((k) => !first.includes(k)).sort();
  return new Response(toCsv(list, [...first, ...rest]), { headers: { ...headers, ...extra,
    "access-control-expose-headers": ["Content-Disposition", ...Object.keys(extra)].join(", "),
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
const correctedNames = new Map<string, { brand?: string; generic?: string }>(Object.entries(displayNames));
/** Medicare's file cuts, shortens or misstates some drug names. The reviewed name replaces them wherever a stored row carries one. */
function withDrugNames(row: Record<string, unknown>) {
  const fixed = "brand" in row || "generic" in row ? correctedNames.get(String(row.code ?? row.drug)) : undefined;
  return fixed ? { ...row, ...fixed } : row;
}
/** The same names in a page row that lists many drugs: as objects, or as columns and rows. */
function withListedDrugNames(body: Record<string, unknown>) {
  const { drugs } = body;
  if (Array.isArray(drugs)) return { ...body, drugs: drugs.map(withDrugNames) };
  const table = drugs as { columns?: unknown; rows?: unknown } | undefined;
  if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) return body;
  const [code, brand, generic] = ["code", "brand", "generic"].map((name) => (table.columns as string[]).indexOf(name)) as [number, number, number];
  return { ...body, drugs: { ...table, rows: (table.rows as unknown[][]).map((row) => {
    const fixed = correctedNames.get(String(row[code]));
    return fixed ? row.map((v, i) => (i === brand ? fixed.brand : i === generic ? fixed.generic : undefined) ?? v) : row;
  }) } };
}
const parse = (row: Body) => withDrugNames(JSON.parse(row.body) as Record<string, unknown>);

/** The loader compresses large materialized pages to keep each page in one D1 row. */
async function parsePage(row: Body, loadParts?: (count: number) => Promise<string[]>) {
  const body = parse(row);
  if (typeof body.gzip_page !== "string") return withListedDrugNames(body);
  let encoded = body.gzip_page;
  if (body.gzip_page_parts !== undefined) {
    const count = body.gzip_page_parts;
    if (!loadParts || typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > pagePartsLimit) {
      throw new Error("Invalid compressed drug-price page.");
    }
    encoded += (await loadParts(count)).join("");
  }
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream("gzip"));
  return withListedDrugNames(withDrugNames(await new Response(stream).json() as Record<string, unknown>));
}

async function rows<T>(db: CommonsDb, sql: string, ...args: unknown[]) {
  return (await db.prepare(sql).bind(...args).all<T>()).results;
}

const missingGlossary = (error: unknown) => error instanceof Error && /no such table: (?:main\.)?code_meaning_release\b/i.test(error.message);

async function release(db: CommonsDb): Promise<Release | undefined> {
  try {
    return (await db.prepare("SELECT generation,revision,loaded,about FROM code_meaning_release WHERE id=1").all<Release>()).results[0];
  } catch (error) {
    if (missingGlossary(error)) return undefined;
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

/** An unqualified billing code can occur in more than one vocabulary.
 * Seek the full primary key for each loaded system, including codes
 * that cannot be found through the public name index. */
export async function exactCodeMatches(db: CommonsDb, code: string) {
  if (!codePattern.test(code)) return [];
  try {
    const found = await rows<Body & { system: string; code: string }>(db,
      `SELECT DISTINCT c.system,c.code,c.body FROM code_meaning_release r
       CROSS JOIN json_each(coalesce(nullif(r.about -> '$.systems','null'),?2)) s
       CROSS JOIN code_meanings c ON c.generation=r.generation AND c.system=s.value AND c.code=?1
       WHERE r.id=1 ORDER BY c.system`, code.toUpperCase(), JSON.stringify(defaultSystems));
    return found.map(r => ({ ...parse(r), system: r.system, code: r.code }));
  } catch (error) {
    if (missingGlossary(error)) return [];
    throw error;
  }
}

/** Read the glossary entry and its live price filings in the same statement.
 * Emit filings as separate rows to avoid duplicating a large definition or
 * packing all of a code's filings into one D1 row. */
export async function readCodePanel(db: CommonsDb, sys: string, code: string) {
  type Header = Release & { body: string | null; priced: number | null; listed: string | null };
  type Read = (Header & { posting: null }) | { posting: string };
  const query = (filings: boolean) => rows<Read>(db, `WITH active AS MATERIALIZED (
    SELECT r.generation,r.revision,r.loaded,r.about,c.body,
      CASE WHEN c.system IN ('HCPCS','CPT') THEN EXISTS(
        SELECT 1 FROM drug_price_drugs d WHERE d.generation=r.generation AND d.drug=c.code
      ) END AS priced,
      CASE WHEN c.system='NDC' AND json_array_length(c.body,'$.asp_hcpcs')>0 THEN (
        SELECT json_group_array(m.code) FROM code_meanings m
        WHERE m.generation=r.generation AND m.system='HCPCS'
          AND m.code IN (SELECT value FROM json_each(c.body,'$.asp_hcpcs'))
      ) END AS listed
    FROM code_meaning_release r LEFT JOIN code_meanings c ON c.generation=r.generation AND c.system=?1 AND c.code=?2
    WHERE r.id=1
  )
  SELECT *, NULL posting FROM active
  ${filings ? `UNION ALL
  SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL, json_object('file_id',file_id,'sha256',sha256,'raw',raw,'publisher',publisher,
    'reported_name',reported_name,'locations',locations,'updated',updated)
    FROM (${activeCodeFilings} ORDER BY file_id,raw)
    WHERE EXISTS (SELECT 1 FROM active WHERE body IS NOT NULL)` : ''}`, sys, code, ...(filings ? [`${sys}:${code}`] : []));
  let found: Read[];
  try {
    try { found = await query(true); }
    catch (error) {
      if (!missingFilingSchema(error)) throw error;
      found = await query(false);
    }
  } catch (error) {
    if (missingGlossary(error)) return undefined;
    throw error;
  }
  const header = found.find(row => row.posting === null);
  if (!header) return undefined;
  const { body: encoded, priced, listed, posting: _, ...current } = header;
  system(sys, JSON.parse(current.about));
  if (encoded === null) return { current };
  const body = JSON.parse(encoded) as Json;
  if (listed !== null) body.listed_hcpcs = JSON.parse(listed);
  const postings = found.flatMap(row => row.posting === null ? [] : [JSON.parse(row.posting) as Posting]);
  return { current, body: { system: sys, code, ...body, ...(priced ? { has_drug_prices: true } : {}) },
    filings: groupCodeFilings(postings) };
}

/** The landing page needs the live index count and its original audit summary. */
export async function readCodeIndex(db: CommonsDb) {
  try {
    const [row] = await rows<Release & { body: string | null }>(db, `SELECT r.generation,r.about,c.body
      FROM code_meaning_release r LEFT JOIN code_meaning_context c ON c.generation=r.generation
        AND c.section='code-outcomes' AND c.collection='' AND c.key=''
      WHERE r.id=1`);
    if (!row) return { about: {}, summary: {} };
    const about = JSON.parse(row.about) as Json;
    const sections = (about.context_sections ?? {}) as Json;
    const summary = row.body !== null && "code-outcomes" in sections
      ? await parseContextPage(db, row.generation, "code-outcomes", "", "", { body: row.body }) : {};
    return { about, summary };
  } catch (error) {
    if (missingGlossary(error)) return { about: {}, summary: {} };
    throw error;
  }
}

/** The smallest string greater than every string starting with prefix (codes are ASCII). */
const after = (prefix: string) => prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);

async function codes(db: CommonsDb, generation: number, about: Record<string, unknown>, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  if (parts.length === 2) {
    const [sys, code] = [system(parts[0], about), parts[1]];
    if (!codePattern.test(code)) throw new QueryError("Invalid code.");
    // A payment limit alone says nothing about inclusion in the comparison set.
    const [row] = await rows<Body & { priced: number }>(db,
      `SELECT c.body, CASE WHEN c.system IN ('HCPCS','CPT') THEN EXISTS(
        SELECT 1 FROM drug_price_drugs d WHERE d.generation=c.generation AND d.drug=c.code
      ) END AS priced FROM code_meanings c WHERE c.generation=? AND c.system=? AND c.code=?`, generation, sys, code.toUpperCase());
    if (!row) return notFound("No hospital price file lists this code.");
    const body = parse(row);
    // Crosswalks also reference codes outside the hospital files. Only offer
    // drill-downs for codes present in this release, in one bounded query.
    if (sys === "NDC" && Array.isArray(body.asp_hcpcs) && body.asp_hcpcs.length) {
      const found = await rows<{ code: string }>(db,
        "SELECT code FROM code_meanings WHERE generation=? AND system='HCPCS' AND code IN (SELECT value FROM json_each(?))",
        generation, JSON.stringify(body.asp_hcpcs));
      body.listed_hcpcs = found.map(r => r.code);
    }
    return answer({ system: sys, code: code.toUpperCase(), ...body, ...(row.priced ? { has_drug_prices: true } : {}) });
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
  const cursor = found.length > n ? page.at(-1)!.code : null;
  const next = cursor ? origin + "/api/data/v1/codes?" + new URLSearchParams({
    system: sys, ...(prefix ? { prefix } : {}), after: cursor, size: String(n),
  }) : null;
  if (wantsCsv(params)) {
    const links = next && cursor ? { Link: `<${next}&format=csv>; rel="next"`, "X-Next-After": cursor } : undefined;
    return csvOf(page.map((r) => ({ system: sys, code: r.code, ...parse(r) })), ["system", "code"], `codes-${sys}`, links);
  }
  return answer({ system: sys, codes: page.map((r) => ({ code: r.code, ...parse(r) })), next_after: cursor, next });
}

type Json = Record<string, unknown>;
const kindColumns = ["lines", "amounts", "min_ratio", "median_of_line_medians", "max_ratio"];
/** Page rows store each rollup as [lines, amounts, min, median, max]; the API serves the drug_price_files object shape. */
function kindsOf(kinds: unknown, columns: unknown) {
  const names = Array.isArray(columns) ? columns as string[] : kindColumns;
  return Object.fromEntries(Object.entries((kinds ?? {}) as Json).map(([kind, value]) =>
    [kind, Array.isArray(value) ? Object.fromEntries(names.map((name, i) => [name, value[i]])) : value]));
}
const withKinds = (list: unknown, columns: unknown): Json[] => ((list ?? []) as Json[]).map((entry) => ({ ...entry, kinds: kindsOf(entry.kinds, columns) }));
/** A drug row of a page-row generation: the head, and each hospital file with its rollup and links. */
function drugPage(body: Json, origin: string): { drug: Json; files: Json[] } {
  const { files, kind_columns: columns, ...head } = body;
  const drug = "regional" in head ? { ...head, regional: limitRegional(head.regional) } : head;
  const code = String(drug.code);
  return { drug, files: withKinds(files, columns).map((f) => ({ drug: code, ...f, ...fileLinks(origin, code, f.file) })) };
}
/** The overview row stores its drug list as columns and rows (null = no value) and county medians as arrays. */
function overviewPage(raw: Json) {
  const body = limitOverview(raw);
  const { drugs, by_county: byCounty, county_columns: countyColumns, collections: _c, source_path: _s, ...rest } = body;
  const table = (drugs ?? { columns: [], rows: [] }) as { columns: string[]; rows: unknown[][] };
  const list = table.rows.map((row) => Object.fromEntries(table.columns.map((c, i) => [c, row[i]]).filter(([, v]) => v !== null && v !== undefined)));
  const columns = (countyColumns ?? ["median", "publishers"]) as string[];
  const counties = Object.fromEntries(Object.entries((byCounty ?? {}) as Record<string, Json>).map(([fips, county]) => [fips, {
    ...county, negotiated: Object.fromEntries(Object.entries((county.negotiated ?? {}) as Record<string, unknown[]>).map(([drug, v]) =>
      [drug, Object.fromEntries(columns.map((c, i) => [c, v[i]]))])),
  }]));
  return { ...rest, drugs: list, by_county: counties };
}
/** drugs=a,b,…: at most ten distinct drug codes, upper-cased, in the order given. */
function drugList(raw: string) {
  const list = [...new Set(raw.split(",").map((d) => d.trim().toUpperCase()).filter(Boolean))];
  if (!list.length || list.length > drugsLimit || !list.every((d) => codePattern.test(d))) {
    throw new QueryError(`drugs must list 1 to ${drugsLimit} drug codes separated by commas.`);
  }
  return list;
}
const contextRow = async (db: CommonsDb, generation: number, section: string, collection: string, key: string) =>
  (await rows<Body>(db, "SELECT body FROM code_meaning_context WHERE generation=? AND section=? AND collection=? AND key=?", generation, section, collection, key))[0];

function contextChunks(parts: (Body & { key: string | number })[], count: number) {
  if (parts.length !== count) throw new Error("Incomplete compressed drug-price page.");
  return parts.map((part, i) => {
    const { gzip_page: chunk } = parse(part);
    if (part.key !== String(i + 1).padStart(3, "0") || typeof chunk !== "string") {
      throw new Error("Invalid compressed drug-price page part.");
    }
    return chunk;
  });
}

function parseContextPage(db: CommonsDb, generation: number, section: string, collection: string, key: string, row: Body) {
  return parsePage(row, async (count) => {
    const parts = await rows<Body & { key: string }>(db,
      "SELECT key,body FROM code_meaning_context WHERE generation=? AND section=? AND collection=? ORDER BY key LIMIT ?",
      generation, section, `~page:${collection}:${key}`, count + 1);
    return contextChunks(parts, count);
  });
}

function drugFilePage(body: Json) {
  const { drugs, kind_columns: columns, ...head } = body;
  return { head, drugs: withKinds(drugs, columns) };
}

const drugPageGeneration = "COALESCE(json_type(r.about,'$.page_rows') IN ('integer','real') AND json_extract(r.about,'$.page_rows')=1,0)";

/** One database round trip for SSR. The release, page and any dependent rows come from one snapshot. */
async function drugPricePageRows(db: CommonsDb, join: string, payload: string, extra: string, ...args: unknown[]) {
  // Separate result rows keep large, compressed page chunks inside D1's per-row limit.
  const sql = `SELECT 0 AS part,r.revision AS key,${payload} AS body,
    ${drugPageGeneration} AND json_type(r.about,'$.bands') IS NOT NULL AS published
    FROM code_meaning_release r
    ${join}
    WHERE r.id=1
    ${extra}`;
  try {
    return await rows<{ body: string | null; part: number; key: string | number; published: 0 | 1 }>(db, sql, ...args);
  } catch (error) {
    if (error instanceof Error && /no such table: (?:main\.)?code_meaning_release\b/i.test(error.message)) return [];
    throw error;
  }
}

function selectedDrugPriceRows(db: CommonsDb, drug: string | undefined, file: string | undefined) {
  if (drug && file) {
    return drugPricePageRows(db,
      "LEFT JOIN drug_price_files p ON p.generation=r.generation AND p.drug=? AND p.file=?", "p.body",
      `UNION ALL SELECT 1,seq,body,0 FROM (
         SELECT l.seq,l.body FROM drug_price_lines l
         WHERE l.generation=(
           SELECT r.generation FROM code_meaning_release r WHERE r.id=1 AND EXISTS (
             SELECT 1 FROM drug_price_files p WHERE p.generation=r.generation AND p.drug=? AND p.file=?
           )
         ) AND l.drug=? AND l.file=?
         ORDER BY l.seq LIMIT ?
       )`, drug, file, drug, file, drug, file, lineLimit + 1);
  }
  if (drug) {
    return drugPricePageRows(db,
      "LEFT JOIN drug_price_drugs p ON p.generation=r.generation AND p.drug=?", "p.body", "", drug);
  }
  const [section, collection, key] = file ? ["price-file", "files", file] : ["drug-overview", "", ""];
  // Older generations have no complete HTML file page. A known file is still different from an unknown file.
  const payload = file ? `COALESCE(p.body,(SELECT '{}' FROM drug_price_files INDEXED BY drug_price_files_file
    WHERE NOT ${drugPageGeneration} AND generation=r.generation AND file=? LIMIT 1))` : "p.body";
  return drugPricePageRows(db,
    `LEFT JOIN code_meaning_context p ON ${drugPageGeneration} AND p.generation=r.generation AND p.section=? AND p.collection=? AND p.key=?`,
    payload,
    `UNION ALL SELECT 1,key,body,0 FROM (
       SELECT p.key,p.body FROM code_meaning_context p
       WHERE p.generation=(
         SELECT r.generation FROM code_meaning_release r WHERE r.id=1 AND ${drugPageGeneration} AND EXISTS (
           SELECT 1 FROM code_meaning_context h WHERE h.generation=r.generation AND h.section=? AND h.collection=? AND h.key=?
             AND json_type(h.body,'$.gzip_page_parts') IS NOT NULL
         )
       ) AND p.section=? AND p.collection=?
       ORDER BY p.key LIMIT ?
     )`, ...(file ? [file] : []), section, collection, key, section, collection, key,
    section, `~page:${collection}:${key}`, pagePartsLimit + 1);
}

/** The four browser views only need the selected drug, hospital file or overview. */
export async function readDrugPricePage(db: CommonsDb, drug: string | undefined, file: string | undefined, origin: string) {
  const result = await selectedDrugPriceRows(db, drug, file);
  const head = result.find(row => row.part === 0);
  if (!head) return { status: 503 as const };
  if (head.body === null) return { status: drug || file ? 404 as const : 503 as const };
  const row = { body: head.body };
  const extra = result.filter((row): row is typeof row & Body => row.part === 1 && row.body !== null)
    .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  if (drug && file) {
    return { status: 200 as const, body: { ...filingContext(parse(row), head.key), ...payerLinesPage(extra) } };
  }
  if (!head.published) return { status: 503 as const };
  if (drug) return { status: 200 as const, body: drugPage(await parsePage(row), origin) };
  const body = await parsePage(row, async (count) => contextChunks(extra, count));
  if (!file) return { status: 200 as const, body: { ...overviewPage(body), county_audit: countyAudit(body.county_audit, head.key) } };
  const page = drugFilePage(body);
  return { status: 200 as const, body: { ...page.head, file, drugs: page.drugs } };
}

function payerLinesPage(lines: Body[]) {
  return { lines: lines.slice(0, lineLimit).map(parse), truncated: lines.length > lineLimit };
}

async function drugPrices(db: CommonsDb, generation: number, revision: string, about: Record<string, unknown>, route: string, params: URLSearchParams, origin: string) {
  const parts = route.split("/").slice(2).map(decodeURIComponent);
  const { references, rule, band, bands, plan_groups } = about;
  const county = params.get("county");
  if (county !== null && (!Object.hasOwn(countyNames, county) || parts.length || params.has("file") || params.has("drugs"))) {
    throw new QueryError("Use a regional county FIPS code with the drug overview.");
  }
  // A generation staged with page rows serves each drug page from one row; an older one is read row by row.
  const pages = about.page_rows === 1;
  if (!parts.length) {
    const file = text(params, "file", filePattern);
    const several = text(params, "drugs");
    if (file && several) throw new QueryError("Use file or drugs, not both.");
    if (several) {
      const wanted = drugList(several);
      // One keyed read per drug, in a single statement on the primary key.
      const found = await rows<Body & { drug: string }>(db,
        `SELECT drug,body FROM drug_price_drugs WHERE generation=? AND drug IN (${wanted.map(() => "?").join(",")})`, generation, ...wanted);
      const byCode = new Map(await Promise.all(found.map(async (r) => [r.drug, await parsePage(r)] as const)));
      const list = wanted.filter((d) => byCode.has(d)).map((d) => {
        const page = drugPage(byCode.get(d)!, origin);
        return { ...page.drug, files: page.files } as Json & { files: Json[] };
      });
      if (!list.length) return notFound("None of these drugs is in the drug set.");
      const missing = wanted.filter((d) => !byCode.has(d));
      if (wantsCsv(params)) {
        return csvOf(list.flatMap(({ files, ...drug }) => files.map((f) => ({ ...f, brand: drug.brand, rank: drug.rank }))),
          ["drug", "brand", "file", "display_name", "program_340b"], "drug-prices-" + list.map((d) => d.code).join("-"));
      }
      return answer({ drugs: list, missing, references, band, bands });
    }
    if (file) {
      if (pages) {
        const row = await contextRow(db, generation, "price-file", "files", file);
        if (!row) return notFound("No ratios for this price file.");
        const { head, drugs: list } = drugFilePage(await parseContextPage(db, generation, "price-file", "files", file, row));
        if (wantsCsv(params)) return csvOf(list.map((d) => ({ ...d, file })), ["drug", "file", "rank", "brand"], `drug-prices-${file}`);
        return answer({ ...head, file, drugs: list, references, band, bands, links: fileLinks(origin, undefined, file).links });
      }
      // Named index: without statistics the planner may otherwise walk the whole generation.
      const found = await rows<Body>(db, "SELECT body FROM drug_price_files INDEXED BY drug_price_files_file WHERE generation=? AND file=? ORDER BY drug", generation, file);
      if (!found.length) return notFound("No ratios for this price file.");
      const list = found.map(parse);
      if (wantsCsv(params)) return csvOf(list, ["drug", "file"], `drug-prices-${file}`);
      return answer({ file, drugs: list, references, links: fileLinks(origin, undefined, file).links });
    }
    const overview = pages ? await contextRow(db, generation, "drug-overview", "", "") : undefined;
    if (overview) {
      const raw = await parseContextPage(db, generation, "drug-overview", "", "", overview);
      const { county_audit: audit, ...regional } = raw;
      const page = overviewPage(regional);
      if (county) {
        if (!page.by_county[county]) return notFound("No county comparison for this release.");
        const data = countyComparison({ ...page, county_audit: countyAudit(audit, revision) }, county);
        return wantsCsv(params) ? csvOf(data.comparisons, ["county", "code", "brand", "publisher_names", "median", "reason"], "drug-prices-" + county)
          : answer({ revision, ...data, references });
      }
      if (wantsCsv(params)) return csvOf(page.drugs, ["rank", "code", "brand", "generic"], "drug-prices");
      return answer({ ...page, references, rule, band, bands, plan_groups });
    }
    if (county) return notFound("No county comparison for this release.");
    // Key order, then rank order here: sorting fifty rows in SQL doubles the rows read.
    const drugs = await rows<Body & { rank: number }>(db, "SELECT rank,body FROM drug_price_drugs WHERE generation=? ORDER BY drug", generation);
    const list = await Promise.all(drugs.sort((a, b) => a.rank - b.rank).map((row) => parsePage(row)));
    if (wantsCsv(params)) return csvOf(list, ["rank", "code", "brand", "generic"], "drug-prices");
    return answer({ drugs: list, references, rule, band });
  }
  const [drug, file] = parts;
  if (!codePattern.test(drug) || parts.length > 2) throw new QueryError("Invalid drug.");
  const code = drug.toUpperCase();
  if (parts.length === 1) {
    const [head] = await rows<Body>(db, "SELECT body FROM drug_price_drugs WHERE generation=? AND drug=?", generation, code);
    if (!head) return notFound("This drug is not in the drug set.");
    let page: { drug: Json; files: Json[] };
    if (pages) {
      page = drugPage(await parsePage(head), origin);
    } else {
      const files = await rows<Body>(db, "SELECT body FROM drug_price_files WHERE generation=? AND drug=? ORDER BY file", generation, code);
      page = { drug: (({ regional, ...d }) => ({ ...d, regional: limitRegional(regional) }))(parse(head)), files: files.map(parse).map((f) => ({ ...f, ...fileLinks(origin, code, f.file) })) };
    }
    if (wantsCsv(params)) return csvOf(page.files, ["drug", "file", "name"], `drug-prices-${code}`);
    return answer({ drug: page.drug, files: page.files, references, ...(pages ? { band, bands } : {}) });
  }
  if (!filePattern.test(file)) throw new QueryError("Invalid file.");
  const [head] = await rows<Body>(db, "SELECT body FROM drug_price_files WHERE generation=? AND drug=? AND file=?", generation, code, file);
  if (!head) return notFound("No ratios for this drug in this price file.");
  const lines = await rows<Body>(db, "SELECT body FROM drug_price_lines WHERE generation=? AND drug=? AND file=? ORDER BY seq LIMIT ?", generation, code, file, lineLimit + 1);
  const page = payerLinesPage(lines);
  if (wantsCsv(params)) {
    const notice = page.truncated ? { "X-Data-Notice": `This export contains only the first ${lineLimit} payer lines.` } : undefined;
    return csvOf(page.lines, ["seq", "payer", "plan", "plan_type", "kind", "ratio"], `drug-prices-${code}-${file}`, notice);
  }
  return answer({ ...filingContext(parse(head), revision), ...fileLinks(origin, undefined, file), ...page, references });
}

async function context(db: CommonsDb, generation: number, about: Record<string, unknown>, params: URLSearchParams, origin: string) {
  const sections = (about.context_sections ?? {}) as Record<string, unknown>;
  const section = text(params, "section", slugPattern);
  if (!section) return answer({ sections });
  if (!(section in sections)) return notFound("Unknown section.");
  // Historical evidence stays as captured. The file directory has the reviewed dates.
  const audit = section === "price-files" ? {
    captured: capturedFiles.retrieved, current_files: origin + "/api/data/v1/hospital-prices",
    note: "Original code audit. A blank update date means the audit did not capture one. See current_files for reviewed dates.",
  } : {};
  const collection = text(params, "collection");
  const key = text(params, "key");
  if (collection?.startsWith("~page:")) return notFound("Unknown collection.");
  if (!collection) {
    if (key) throw new QueryError("Name a collection with key.");
    const [row] = await rows<Body>(db, "SELECT body FROM code_meaning_context WHERE generation=? AND section=? AND collection='' AND key=''", generation, section);
    if (!row) return notFound("Unknown section.");
    const page = await parseContextPage(db, generation, section, "", "", row);
    return answer({ section, ...(section === "drug-overview" ? limitOverview(page as Json) : page), ...audit });
  }
  // Context collections also carry lists and scalar JSON. Only objects can be drug pages.
  const item = async (key: string, row: Body): Promise<unknown> => /^\s*\{/.test(row.body)
    ? parseContextPage(db, generation, section, collection, key, row)
    : JSON.parse(row.body);
  if (key) {
    const [row] = await rows<Body>(db, "SELECT body FROM code_meaning_context WHERE generation=? AND section=? AND collection=? AND key=?", generation, section, collection, key);
    return row ? answer({ section, ...audit, collection, key, item: await item(key, row) }) : notFound("No item with this key.");
  }
  const n = size(params);
  const start = text(params, "after") ?? "";
  const found = await rows<Body & { key: string }>(db,
    "SELECT key,body FROM code_meaning_context WHERE generation=? AND section=? AND collection=? AND key>? ORDER BY key LIMIT ?",
    generation, section, collection, start, n + 1);
  if (!found.length && !start) return notFound("Unknown collection.");
  const page = found.slice(0, n);
  const next = found.length > n ? page.at(-1)!.key : null;
  const items = await Promise.all(page.map(async (r) => ({ key: r.key, item: await item(r.key, r) })));
  return answer({ section, ...audit, collection, items, next_after: next,
    next: next ? origin + "/api/data/v1/code-context?" + new URLSearchParams({ section, collection, after: next, size: String(n) }) : null });
}

const unavailable = () => answer({ error: "code_meanings_unavailable", message: "The code meanings are not loaded yet." }, 503);

async function dispatch(db: CommonsDb, current: Release, route: string, url: URL, origin: string) {
  const about = JSON.parse(current.about) as Record<string, unknown>;
  if (route === "/code-meanings") {
    return answer({ revision: current.revision, loaded: current.loaded, ...about, endpoints: {
      codes: origin + "/api/data/v1/codes?system=HCPCS&prefix=J92",
      code: origin + "/api/data/v1/codes/HCPCS/J9271",
      drug_prices: origin + "/api/data/v1/drug-prices",
      county_drug_prices: origin + "/api/data/v1/drug-prices?county=42101",
      drug: origin + "/api/data/v1/drug-prices/J9271",
      drugs: origin + "/api/data/v1/drug-prices?drugs=J9271,J9299",
      context: origin + "/api/data/v1/code-context",
    } });
  }
  if (route === "/codes" || route.startsWith("/codes/")) return codes(db, current.generation, about, route, url.searchParams, origin);
  if (route === "/drug-prices" || route.startsWith("/drug-prices/")) return drugPrices(db, current.generation, current.revision, about, route, url.searchParams, origin);
  if (route === "/code-context") return context(db, current.generation, about, url.searchParams, origin);
  return notFound("Unknown code meaning route.");
}

/** /api/data/v1/code-meanings, /codes, /drug-prices and /code-context. */
export async function codeMeaningsApi(request: Request, db: CommonsDb, route: string, origin: string, build: string, cache: Cache = {}) {
  const url = new URL(request.url);
  const current = await release(db);
  if (!current) return unavailable();
  const make = () => dispatch(db, current, route, url, origin);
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
  return codeReader(db, origin)(path);
}

/** One release lookup per rendered page, even when its sections read concurrently. */
export function codeReader(db: CommonsDb, origin: string, current?: Release) {
  const snapshot = current ?? release(db);
  return async (path: string) => {
    const current = await snapshot;
    const url = new URL(origin + "/api/data/v1" + path);
    const route = url.pathname.slice("/api/data/v1".length);
    const response = current ? await dispatch(db, current, route, url, origin) : unavailable();
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
}

/** What `_mapping` says about these routes. */
export function codeMeaningsMapping() {
  return {
    description: "Billing codes found in the region's hospital price files with their public meaning and validity, hospital drug prices as ratios to Medicare's Part B payment limit, and the public context around them. Precomputed; every route reads by key.",
    routes: {
      "/code-meanings": "Release, counts, loaded systems, context sections, reference ratios and notices.",
      "/codes?system=&prefix=&after=&size=": "Codes of one system in key order. Use prefix to narrow results and size for up to 100 codes per page. Continue with next_after in JSON or the Link and X-Next-After headers in CSV.",
      "/codes/{system}/{code}": "One code: outcomes across files, validity dates, public descriptor where licensing allows (never CPT text), RBCS category, crosswalks, FDA and RxNorm names, ASP payment limits.",
      "/drug-prices": "The overview page in one row: band figures (negotiated median drug, drugs below 1x, files and price lines including cash prices and gross charges), the Part B limit index by quarter, the drug set (top Part B drugs by 2024 spending) with regional medians by kind and plan type and the estimated-cost range, negotiated medians by county, and the price files for a filter. format=csv lists the drugs.",
      "/drug-prices?county=": "Use county FIPS for one row per drug with publisher names, negotiated median, missing reasons, eligible filing IDs, the reviewed Kindred grouping and the filing-only comparison. JSON includes the filing and review evidence. format=csv lists the comparisons.",
      "/drug-prices?file=": "One hospital price file in one row: publisher, file date, how amounts were read, CCN, drug cost-to-charge, quality, estimated-cost summary, 340B status from the OPAIS CCN mapping (never inferred from a missing DSH value), and every drug it lists in rank order with its rollup.",
      "/drug-prices?drugs=a,b,…": "Up to 10 drugs, each with every hospital file (the same body as /drug-prices/{drug}), in one keyed read. missing names codes not in the drug set.",
      "/drug-prices/{drug}": "One drug's page in one row: descriptor (HCPCS only, never CPT text), RBCS category, Part B limits and coinsurance by quarter, how many listed amounts were compared and why the rest were not, NDCs, and each hospital file rolled up by kind (gross, cash, negotiated by plan type including unstated types) with its estimated cost and 340B status.",
      "/drug-prices/{drug}/{file}": `The first ${lineLimit} payer lines for one drug and price file. If more lines exist, JSON sets truncated to true and CSV includes an X-Data-Notice header.`,
      "/code-context?section=&collection=&key=&after=&size=": "Context sections (population, disease burden, Medicare spending, cost-to-charge, enrollment, patient cost, quality). No section lists them; section alone describes one; collection pages its items; key reads one.",
    },
    ratio: "Amount per HCPCS billing unit divided by the Medicare Part B payment limit for the file's quarter. 1 is the limit. Only for ASP-based limits, 0.9434 represents ASP and 0.7311 represents ASP minus 22.5%. These references do not apply to AWP-based limits.",
    kinds: "Gross and cash prices each have a rollup. The pooled negotiated median includes negotiated_other, negotiated_medicare, negotiated_medicaid and negotiated_unknown (plan type unstated). Where a file names plans, negotiated_other holds commercial and other plans, and plans with no stated type are in negotiated_unknown. Where we keep only grouped rates, negotiated_other also includes plans with no stated type, so the two are not the same measure. A line whose payer is \"Aggregate of reported contracts\" is a grouped rate. We report negotiated_self_pay, negotiated_supplement and negotiated_military (military, VA and other federal programs) separately and exclude them from the pool. Each is {lines, amounts, min_ratio, median_of_line_medians, max_ratio}.",
    estimated_cost: "ESTIMATE. Not an acquisition cost: a hospital's median gross charge ratio times its drug cost-to-charge ratio from its latest Medicare cost report.",
  };
}
