import test from "node:test";
import assert from "node:assert/strict";
import { codeMeaningsMapping } from "../src/data/code-meanings";
import { codeConcept } from "../src/data/commons-code-concepts";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { serveCommonsApi } from "../src/data/commons";
import worker from "../worker.js";

test("the public price dictionary explains both pooled and excluded plan types", () => {
  const mapping = codeMeaningsMapping();
  assert.match(mapping.kinds, /median includes [^.]*negotiated_unknown/);
  assert.match(mapping.kinds, /grouped rates, negotiated_other also includes plans with no stated type.*negotiated_military \(military, VA and other federal programs\) separately and exclude/);
});

const body = (value: unknown) => JSON.stringify(value);

const fileA = "aaaaaaaaaaaaaaaa";
const fileB = "bbbbbbbbbbbbbbbb";
const kindColumns = ["lines", "amounts", "min_ratio", "median_of_line_medians", "max_ratio"];

/** Page rows as ops/code_meanings_d1.py stages them (release about.page_rows = 1): rollups packed as arrays. */
function pageRows(tag: string) {
  const head = (file: string, status: string) => ({ file, name: "Hospital " + file[0], display_name: "Hospital " + file[0].toUpperCase(),
    publisher: "Health", updated: "2026-11-25", ccn: file === fileA ? "390203" : null, county_fips: "42017", in_region: true, convention: "stated", program_340b: status });
  const j9271 = { code: "J9271", rank: 1, brand: "Keytruda", generic: "Pembrolizumab", awp: false, tag, price_files: 2, system: "HCPCS",
    descriptor: "Injection, pembrolizumab, 1 mg", latest_limit: { quarter: "2027-01", payment_limit: "61.536", dosage: "1 MG", limit_basis: "asp", billing_code: "J9271" },
    coinsurance: { quarter: "2027-01", per_unit: "12.307", pct: "20.000", deductible: "292" }, ndcs: [{ ndc: "00006302602", files: 4 }], kind_columns: kindColumns,
    files: [
      { ...head(fileA, "none"), estimated_cost_ratio: "0.6521", kinds: { negotiated: [23, 84, "0.9581", "1.0399", "2.6116"], negotiated_self_pay: [1, 4, "3.5484", "3.5484", "3.5484"] } },
      { ...head(fileB, "unmapped"), estimated_cost_ratio: null, kinds: { gross: [1, 2, "4.0000", "4.0000", "4.0000"] } },
    ] };
  const j0897 = { code: "J0897", rank: 2, brand: "Prolia", tag, price_files: 1, kind_columns: kindColumns,
    files: [{ ...head(fileA, "none"), estimated_cost_ratio: null, kinds: { cash: [1, 1, "2.0000", "2.0000", "2.0000"] } }] };
  const overview = { about: "Overview", collections: {}, source_path: "scripts/regional-data/code-meanings", tag, quarters: ["2026-10", "2027-01"],
    figures: { drugs: 2, negotiated_median_drug: "1.0399", files_with_ratios: 2 },
    drugs: { columns: ["rank", "code", "brand", "neg_median", "cost_median"], rows: [[1, "J9271", "Keytruda", "1.0456", "0.9561"], [2, "J0897", "Prolia", null, null]] },
    county_columns: ["median", "publishers"], by_county: { "42017": { name: "Bucks", state: "PA", files: 2, negotiated: { J9271: ["1.0399", 1] } } },
    files: [{ file: fileA, display_name: "Hospital A", ccn: "390203", county_fips: "42017", program_340b: "none" }] };
  const filePage = { ...head(fileA, "none"), tag, program_340b: { status: "none", dsh_pct: null }, convention: { decision: "stated", drugs_tested: 42 },
    kind_columns: kindColumns, drugs: [
      { drug: "J9271", rank: 1, brand: "Keytruda", awp: false, estimated_cost_ratio: "0.6521", kinds: { negotiated: [23, 84, "0.9581", "1.0399", "2.6116"] } },
      { drug: "J0897", rank: 2, brand: "Prolia", awp: false, estimated_cost_ratio: null, kinds: { cash: [1, 1, "2.0000", "2.0000", "2.0000"] } }] };
  return { j9271, j0897, overview, filePage };
}

function fixture(t: test.TestContext, loaded = true, pages = false) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) {
    if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  const insert = (table: string, columns: string, ...values: unknown[]) =>
    sql.prepare(`INSERT INTO ${table}(${columns}) VALUES(${values.map(() => "?").join(",")})`).run(...values as never[]);
  for (const generation of [1, 2]) {
    // Generation 1 is an older load still being pruned; only generation 2 may be served.
    const tag = generation === 1 ? "stale" : "current";
    insert("code_meanings", "generation,system,code,body", generation, "HCPCS", "J9271", body({ descriptor: "Injection, pembrolizumab, 1 mg", tag }));
    for (const code of ["J9000", "J9200", "J9201", "J9299", "J9300"]) insert("code_meanings", "generation,system,code,body", generation, "HCPCS", code, body({ tag }));
    insert("code_meanings", "generation,system,code,body", generation, "CPT", "99213", body({ rbcs: { id: "EV000N", category: "E&M" }, tag }));
    insert("code_meanings", "generation,system,code,body", generation, "APR-DRG", "139-2", body({ drg: "139", severity: 2, label_source: "The Valley Desk", tag }));
    insert("code_meanings", "generation,system,code,body", generation, "ICD10CM", "F01.50", body({ tag }));
    const page = pageRows(tag);
    insert("drug_price_drugs", "generation,drug,rank,body", generation, "J9271", 1, body(pages ? page.j9271 : { code: "J9271", rank: 1, tag }));
    insert("drug_price_drugs", "generation,drug,rank,body", generation, "J0897", 2, body(pages ? page.j0897 : { code: "J0897", rank: 2, tag }));
    if (pages) {
      insert("code_meaning_context", "generation,section,collection,key,body", generation, "drug-overview", "", "", body(page.overview));
      insert("code_meaning_context", "generation,section,collection,key,body", generation, "price-file", "", "", body({ about: "Price files", collections: { files: 1 }, tag }));
      insert("code_meaning_context", "generation,section,collection,key,body", generation, "price-file", "files", fileA, body(page.filePage));
    }
    for (const file of ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"]) {
      insert("drug_price_files", "generation,drug,file,body", generation, "J9271", file, body({ drug: "J9271", file, tag }));
      for (let seq = 0; seq < 3; seq++) insert("drug_price_lines", "generation,drug,file,seq,body", generation, "J9271", file, seq, body({ seq, tag }));
    }
    insert("drug_price_files", "generation,drug,file,body", generation, "J0897", "aaaaaaaaaaaaaaaa", body({ drug: "J0897", tag }));
    insert("code_meaning_context", "generation,section,collection,key,body", generation, "county-population", "", "", body({ about: "Counties", tag }));
    for (const fips of ["34005", "34007", "42101"]) insert("code_meaning_context", "generation,section,collection,key,body", generation, "county-population", "counties", fips, body({ fips, tag }));
  }
  if (loaded) {
    insert("code_meaning_release", "id,generation,revision,loaded,about", 1, 2, "f".repeat(64), "2026-12-16",
      body({ counts: {}, references: { asp: { ratio: "0.9434" } }, rule: {}, band: ["0.25", "40"],
        systems: ["APR-DRG", "CPT", "HCPCS", "ICD10CM", "MS-DRG", "NDC"],
        context_sections: { "county-population": { collections: { counties: 3 } },
          ...(pages ? { "drug-overview": { collections: {} }, "price-file": { collections: { files: 1 } } } : {}) },
        ...(pages ? { page_rows: 1, bands: { default: ["0.25", "40"], gross: ["0.8", "40"] } } : {}) }));
  }
  const statements: { text: string; args: unknown[]; rows: number }[] = [];
  const db = {
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => {
        const results = sql.prepare(text).all(...args as never[]) as T[];
        statements.push({ text, args, rows: results.length });
        return { results };
      };
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const kept = new Map<string, Response>();
  const store = {
    async match(key: Request) { return kept.get(key.url)?.clone(); },
    async put(key: Request, value: Response) { kept.set(key.url, value); },
  };
  const api = async (path: string, cached = false) => {
    const origin = "https://thevalleydesk.org";
    return serveCommonsApi(new Request(origin + "/api/data/v1" + path), { VALLEY_DATA_DB: db as never,
      ...(cached ? { CF_VERSION_METADATA: { id: "build" } } : {}) }, origin, cached ? { store } : {});
  };
  return { sql, db, api, statements };
}

test("code meaning routes read only the served generation", async t => {
  const { api } = fixture(t);
  const code = await (await api("/codes/hcpcs/j9271")).json();
  assert.equal(code.descriptor, "Injection, pembrolizumab, 1 mg");
  assert.equal(code.tag, "current");
  const drugs = await (await api("/drug-prices")).json();
  assert.deepEqual(drugs.drugs.map((d: { code: string }) => d.code), ["J9271", "J0897"]);
  assert.ok(drugs.drugs.every((d: { tag: string }) => d.tag === "current"));
  const drug = await (await api("/drug-prices/J9271")).json();
  assert.equal(drug.files.length, 2);
  const lines = await (await api("/drug-prices/J9271/aaaaaaaaaaaaaaaa")).json();
  assert.deepEqual(lines.lines.map((l: { seq: number }) => l.seq), [0, 1, 2]);
  assert.equal(lines.truncated, false);
  const byFile = await (await api("/drug-prices?file=aaaaaaaaaaaaaaaa")).json();
  assert.deepEqual(byFile.drugs.map((d: { drug: string }) => d.drug), ["J0897", "J9271"]);
  const section = await (await api("/code-context?section=county-population")).json();
  assert.equal(section.about, "Counties");
  const item = await (await api("/code-context?section=county-population&collection=counties&key=42101")).json();
  assert.equal(item.item.tag, "current");
});

test("code listings page by key and prefix", async t => {
  const { api } = fixture(t);
  const first = await (await api("/codes?system=HCPCS&prefix=J92&size=2")).json();
  assert.deepEqual(first.codes.map((c: { code: string }) => c.code), ["J9200", "J9201"]);
  assert.equal(first.next_after, "J9201");
  const early = await (await api("/codes?system=HCPCS&prefix=J92&size=2&after=J9000")).json();
  assert.deepEqual(early.codes.map((c: { code: string }) => c.code), ["J9200", "J9201"]);
  const second = await (await api("/codes?system=HCPCS&prefix=J92&size=2&after=J9201")).json();
  assert.deepEqual(second.codes.map((c: { code: string }) => c.code), ["J9271", "J9299"]);
  assert.equal(second.next_after, null);
  const counties = await (await api("/code-context?section=county-population&collection=counties&size=2")).json();
  assert.deepEqual(counties.items.map((i: { key: string }) => i.key), ["34005", "34007"]);
  assert.match(counties.next, /after=34007/);
});

test("code CSV continues with the same system, prefix and page size until all matches are downloaded", async t => {
  const { api, statements } = fixture(t);
  const path = "/codes?system=HCPCS&prefix=J92&size=2";
  const json = await (await api(path)).json();
  const first = await api(path + "&format=csv", true);
  assert.equal(first.headers.get("Access-Control-Allow-Origin"), "*");
  const exposed = first.headers.get("Access-Control-Expose-Headers")!.toLowerCase().split(/,\s*/);
  for (const name of ["content-disposition", "link", "x-next-after"]) assert.ok(exposed.includes(name));
  assert.equal(first.headers.get("X-Next-After"), "J9201");
  assert.equal(first.headers.get("X-Next-After"), json.next_after);
  const link = new URL(/^<([^>]+)>; rel="next"$/.exec(first.headers.get("Link")!)![1]);
  const expected = new URL(json.next);
  expected.searchParams.set("format", "csv");
  assert.equal(link.href, expected.href);
  assert.equal(link.origin + link.pathname, "https://thevalleydesk.org/api/data/v1/codes");
  assert.deepEqual(Object.fromEntries(link.searchParams), { system: "HCPCS", prefix: "J92", size: "2", after: "J9201", format: "csv" });
  const before = statements.length;
  const cached = await api(path + "&format=csv", true);
  assert.equal(statements.length - before, 1);
  assert.equal(cached.headers.get("X-Directory-Cache"), "hit");
  for (const name of ["Link", "X-Next-After", "Access-Control-Expose-Headers", "Content-Type"]) {
    assert.equal(cached.headers.get(name), first.headers.get(name));
  }
  const last = await api("/codes" + link.search);
  assert.match(last.headers.get("Content-Type")!, /^text\/csv/);
  assert.equal(last.headers.get("Link"), null);
  assert.equal(last.headers.get("X-Next-After"), null);
  const codes = async (r: Response) => (await r.text()).trimEnd().split("\r\n").slice(1).map(row => row.split(",")[1]);
  assert.deepEqual(await codes(first), ["J9200", "J9201"]);
  assert.deepEqual(await codes(last), ["J9271", "J9299"]);
});

test("payer CSV flags the same 500-line cutoff as JSON only when more lines exist", async t => {
  const { api, sql } = fixture(t);
  const path = `/drug-prices/J9271/${fileA}`;
  const insert = sql.prepare("INSERT INTO drug_price_lines VALUES (2, 'J9271', ?, ?, ?)");
  for (let seq = 3; seq < 500; seq++) insert.run(fileA, seq, body({ seq }));
  const full = await api(path + "?format=csv");
  assert.equal(full.headers.get("X-Data-Notice"), null);
  insert.run(fileA, 500, body({ seq: 500 }));
  const limited = await api(path + "?format=csv");
  assert.match(limited.headers.get("Access-Control-Expose-Headers")!, /X-Data-Notice/);
  assert.match(limited.headers.get("X-Data-Notice")!, /first 500/i);
  assert.equal(await limited.text(), await full.text());
  const json = await (await api(path)).json();
  assert.equal(json.truncated, true);
  assert.equal(json.lines.length, 500);
});

test("the original code audit preserves missing dates and points to the reviewed inventory", async t => {
  const { api, sql } = fixture(t);
  sql.exec(`UPDATE code_meaning_release SET about=json_set(about,'$.context_sections."price-files"',json('{}'));
    INSERT INTO code_meaning_context VALUES (2,'price-files','','','{"note":"previous note"}'),
      (2,'price-files','files','c01b1e8d0979f48d','{"updated":null}')`);
  for (const suffix of ["", "&collection=files", "&collection=files&key=c01b1e8d0979f48d"]) {
    const body = await (await api("/code-context?section=price-files" + suffix)).json();
    assert.equal(body.captured, "2026-12-15");
    assert.equal(new URL(body.current_files).pathname, "/api/data/v1/hospital-prices");
    assert.match(body.note, /audit did not capture/);
    if (suffix) assert.equal((body.item ?? body.items[0].item).updated, null);
  }
});

test("every statement is a keyed search, never a scan", async t => {
  const { api, sql, statements } = fixture(t);
  for (const path of ["/code-meanings", "/codes/HCPCS/J9271", "/codes?system=HCPCS&prefix=J92", "/codes?system=CPT",
    "/drug-prices", "/drug-prices/J9271", "/drug-prices/J9271/aaaaaaaaaaaaaaaa", "/drug-prices?file=aaaaaaaaaaaaaaaa",
    "/code-context", "/code-context?section=county-population", "/code-context?section=county-population&collection=counties",
    "/code-context?section=county-population&collection=counties&key=34005"]) {
    assert.equal((await api(path)).status, 200, path);
  }
  for (const { text, args } of statements) {
    const plan = sql.prepare("EXPLAIN QUERY PLAN " + text).all(...args as never[]).map((r) => String(r.detail));
    assert.ok(plan.every((step) => !/^SCAN |TEMP B-TREE/.test(step)), text + "\n" + plan.join("\n"));
    // A range read has exactly one lower bound, so the planner cannot seek on a weaker one.
    assert.ok((text.match(/code>=?\?/g) ?? []).length <= 1, text);
  }
});

test("a cached response costs one release read", async t => {
  const { api, statements } = fixture(t);
  assert.equal((await api("/drug-prices/J9271", true)).status, 200);
  const before = statements.length;
  const again = await api("/drug-prices/J9271", true);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).files.length, 2);
  assert.deepEqual(statements.slice(before).map((s) => s.text), ["SELECT generation,revision,loaded,about FROM code_meaning_release WHERE id=1"]);
});

test("systems come from the release, and codes may carry a dot or a severity", async t => {
  const { api } = fixture(t);
  const apr = await (await api("/codes/apr-drg/139-2")).json();
  assert.equal(apr.codes?.[0]?.tag ?? apr.tag, "current");
  assert.equal((await api("/codes/ICD10CM/F01.50")).status, 200);
  assert.equal((await api("/codes/APR-DRG/-139")).status, 400);
  const refused = await api("/codes?system=APC");
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /APR-DRG, CPT, HCPCS, ICD10CM, MS-DRG, NDC/);
});

test("bad input, unknown keys and an unloaded release answer plainly", async t => {
  const { api } = fixture(t);
  assert.equal((await api("/codes?system=ICD")).status, 400);
  assert.equal((await api("/codes?system=HCPCS&size=101")).status, 400);
  assert.equal((await api("/codes/HCPCS/J0000")).status, 404);
  assert.equal((await api("/drug-prices/J9999")).status, 404);
  assert.equal((await api("/drug-prices/J9271/not-a-file")).status, 400);
  assert.equal((await api("/code-context?section=nope")).status, 404);
  assert.equal((await api("/code-context?section=county-population&key=1")).status, 400);
  const empty = fixture(t, false);
  const unavailable = await empty.api("/codes/HCPCS/J9271");
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers.get("cache-control"), "no-store");
});

test("MCP tools answer from the same routes", async t => {
  const { db } = fixture(t);
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: db };
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const rpc = async (method: string, params: Record<string, unknown> = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method };
    if (params.name) headers["mcp-name"] = String(params.name);
    const response = await worker.fetch(new Request("https://thevalleydesk.org/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }) }), env as never, {} as never);
    return (await response.json()).result;
  };
  const names = ((await rpc("tools/list")).tools as { name: string }[]).map((tool) => tool.name);
  for (const name of ["lookup_codes", "query_drug_prices", "query_code_context"]) assert.ok(names.includes(name), name);
  const call = (name: string, args: Record<string, unknown>) => rpc("tools/call", { name, arguments: args });
  const one = await call("lookup_codes", { system: "hcpcs", code: "J9271" });
  assert.equal(one.isError, false);
  assert.equal(one.structuredContent.codes[0].descriptor, "Injection, pembrolizumab, 1 mg");
  const page = await call("lookup_codes", { system: "HCPCS", prefix: "J92", size: 2 });
  assert.equal(page.structuredContent.next_after, "J9201");
  const lines = await call("query_drug_prices", { drug: "J9271", file: "aaaaaaaaaaaaaaaa" });
  assert.equal(lines.structuredContent.lines.length, 3);
  const listed = await call("query_drug_prices", {});
  assert.equal(listed.structuredContent.drugs.length, 2);
  const sections = await call("query_code_context", {});
  assert.ok("county-population" in sections.structuredContent.sections);
  const items = await call("query_code_context", { section: "county-population", collection: "counties", size: 2 });
  assert.equal(items.structuredContent.next_after, "34007");
  assert.equal((await call("lookup_codes", { system: "ICD9", code: "1" })).isError, true);
  assert.equal((await call("query_drug_prices", { drug: "J9999" })).isError, true);
});

test("_mapping and the API index name the code meaning routes", async t => {
  const { api } = fixture(t);
  const mapping = await (await api("/_mapping")).json();
  assert.ok(Object.keys(mapping.code_meanings.routes).some((route: string) => route.startsWith("/drug-prices")));
  const index = await (await api("/")).json();
  for (const key of ["code_meanings", "codes", "drug_prices", "code_context"]) assert.ok(index.endpoints[key], key);
});

test("drug ratios link each hospital row to its unified card, and lists export as CSV", async t => {
  const { api } = fixture(t);
  const drug = await (await api("/drug-prices/J9271")).json();
  assert.equal(drug.files[0].links.hospital, "https://thevalleydesk.org/api/data/v1/hospitals/aaaaaaaaaaaaaaaa");
  assert.equal(drug.files[0].links.lines, "https://thevalleydesk.org/api/data/v1/drug-prices/J9271/aaaaaaaaaaaaaaaa");
  const csv = await api("/drug-prices/J9271?format=csv");
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  assert.equal((await csv.text()).trim().split("\r\n").length, 3);
  const codes = await (await api("/codes?system=HCPCS&prefix=J92&format=csv")).text();
  assert.match(codes.split("\r\n")[0], /^system,code,/);
  assert.equal((await api("/drug-prices?format=xml")).status, 400);
});

test("each drug page is one keyed row plus the release row", async t => {
  const { api, sql, statements } = fixture(t, true, true);
  const cost = async (path: string) => {
    const before = statements.length;
    const response = await api(path);
    assert.equal(response.status, 200, path);
    const used = statements.slice(before);
    return { statements: used.length, rows: used.reduce((n, s) => n + s.rows, 0), body: await response.json() };
  };
  for (const path of ["/drug-prices", "/drug-prices/J9271", "/drug-prices?file=" + fileA]) {
    const read = await cost(path);
    assert.deepEqual([read.statements, read.rows], [2, 2], path);
  }
  // drugs= reads its drugs in one IN (…) statement on the primary key: one row per drug found.
  const several = await cost("/drug-prices?drugs=J9271,j0897,J9271,J9999");
  assert.deepEqual([several.statements, several.rows], [2, 3]);
  // Payer lines keep their head row and one row per line.
  const lines = await cost(`/drug-prices/J9271/${fileA}`);
  assert.deepEqual([lines.statements, lines.rows], [3, 5]);
  for (const { text, args } of statements) {
    const plan = sql.prepare("EXPLAIN QUERY PLAN " + text).all(...args as never[]).map((r) => String(r.detail));
    assert.ok(plan.every((step) => !/^SCAN |TEMP B-TREE/.test(step)), text + "\n" + plan.join("\n"));
  }
});

test("page rows are served whole, with rollups as objects", async t => {
  const { api } = fixture(t, true, true);
  const overview = await (await api("/drug-prices")).json();
  assert.equal(overview.tag, "current");
  assert.equal(overview.figures.negotiated_median_drug, "1.0399");
  assert.deepEqual(overview.drugs, [{ rank: 1, code: "J9271", brand: "Keytruda", neg_median: "1.0456", cost_median: "0.9561" },
    { rank: 2, code: "J0897", brand: "Prolia" }]);
  // D135: one publisher is below the minimum of three: the count stays, the median goes.
  assert.deepEqual(overview.by_county["42017"].negotiated.J9271, { median: null, publishers: 1 });
  assert.deepEqual(overview.band, ["0.25", "40"]);
  assert.deepEqual(overview.bands.gross, ["0.8", "40"]);
  assert.equal(overview.collections, undefined);
  const drug = await (await api("/drug-prices/J9271")).json();
  assert.equal(drug.drug.tag, "current");
  assert.equal(drug.drug.files, undefined);
  assert.equal(drug.drug.latest_limit.payment_limit, "61.536");
  assert.equal(drug.files.length, 2);
  assert.deepEqual(drug.files[0].kinds.negotiated, { lines: 23, amounts: 84, min_ratio: "0.9581", median_of_line_medians: "1.0399", max_ratio: "2.6116" });
  assert.equal(drug.files[0].drug, "J9271");
  assert.equal(drug.files[0].program_340b, "none");
  assert.equal(drug.files[1].program_340b, "unmapped");
  assert.equal(drug.files[0].links.lines, `https://thevalleydesk.org/api/data/v1/drug-prices/J9271/${fileA}`);
  const file = await (await api("/drug-prices?file=" + fileA)).json();
  assert.equal(file.tag, "current");
  assert.equal(file.program_340b.status, "none");
  assert.deepEqual(file.drugs.map((d: { drug: string }) => d.drug), ["J9271", "J0897"]);
  assert.equal(file.drugs[1].kinds.cash.median_of_line_medians, "2.0000");
  assert.equal(file.links.hospital, "https://thevalleydesk.org/api/data/v1/hospitals/" + fileA);
  assert.equal((await api("/drug-prices?file=cccccccccccccccc")).status, 404);
  // The overview row is also the drug-overview context section's description.
  const section = await (await api("/code-context?section=drug-overview")).json();
  assert.equal(section.figures.drugs, 2);
});

test("drugs= lists up to ten drugs in the order asked", async t => {
  const { api } = fixture(t, true, true);
  const both = await (await api("/drug-prices?drugs=j0897,J9271,J9999")).json();
  assert.deepEqual(both.drugs.map((d: { code: string }) => d.code), ["J0897", "J9271"]);
  assert.deepEqual(both.missing, ["J9999"]);
  assert.equal(both.drugs[1].files[0].kinds.negotiated.lines, 23);
  assert.equal((await api("/drug-prices?drugs=J9999")).status, 404);
  assert.equal((await api("/drug-prices?drugs=" + Array.from({ length: 11 }, (_, i) => "J90" + String(i).padStart(2, "0")).join(","))).status, 400);
  assert.equal((await api("/drug-prices?drugs=J9271,bad code")).status, 400);
  assert.equal((await api("/drug-prices?drugs=,")).status, 400);
  assert.equal((await api(`/drug-prices?drugs=J9271&file=${fileA}`)).status, 400);
  const csv = await api("/drug-prices?drugs=J9271,J0897&format=csv");
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  const rows = (await csv.text()).trim().split("\r\n");
  assert.equal(rows.length, 4);   // header + two J9271 files + one J0897 file
  assert.match(rows[0], /^drug,brand,file,display_name,program_340b,/);
});

test("page-row CSV exports keep one line per drug or file", async t => {
  const { api } = fixture(t, true, true);
  assert.equal((await (await api("/drug-prices?format=csv")).text()).trim().split("\r\n").length, 3);
  assert.equal((await (await api("/drug-prices/J9271?format=csv")).text()).trim().split("\r\n").length, 3);
  const byFile = (await (await api(`/drug-prices?file=${fileA}&format=csv`)).text()).trim().split("\r\n");
  assert.equal(byFile.length, 3);
  assert.match(byFile[0], /^drug,file,rank,brand,/);
});

test("query_drug_prices reads several drugs and the overview from page rows", async t => {
  const { db, sql } = fixture(t, true, true);
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: db };
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const call = async (args: Record<string, unknown>) => {
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "query_drug_prices" };
    const response = await worker.fetch(new Request("https://thevalleydesk.org/mcp", { method: "POST", headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "query_drug_prices", arguments: args, _meta: meta } }) }), env as never, {} as never);
    return (await response.json()).result;
  };
  const several = await call({ drugs: "J9271,J0897" });
  assert.equal(several.isError, false);
  assert.deepEqual(several.structuredContent.drugs.map((d: { code: string }) => d.code), ["J9271", "J0897"]);
  const overview = await call({});
  assert.equal(overview.structuredContent.drugs.length, 2);
  assert.equal(overview.structuredContent.by_county, undefined);
  assert.equal((await call({ drugs: "J9271", drug: "J9271" })).isError, true);
  const large = pageRows("current").j9271;
  large.files = Array.from({ length: 220 }, () => large.files[0]);
  sql.prepare("UPDATE drug_price_drugs SET body=? WHERE generation=2 AND drug='J9271'").run(body(large));
  const compact = await call({ drugs: "J9271,J0897" });
  assert.equal(compact.isError, false);
  assert.ok(Buffer.byteLength(compact.content[0].text) <= 60000);
  const summary = compact.structuredContent;
  assert.equal(summary.projection, "regional");
  assert.deepEqual(summary.drugs.map((d: { code: string }) => d.code), ["J9271", "J0897"]);
  assert.equal(summary.drugs[0].files, undefined);
  assert.equal(summary.drugs[0].files_omitted, 220);
  assert.equal(summary.drugs[0].latest_limit.payment_limit, "61.536");
  assert.equal(new URL(summary.full_api).searchParams.get("drugs"), "J9271,J0897");
  assert.match(summary.instructions, /next_offset/);
  const detailed = await call({ drug: "J9271" });
  assert.equal(detailed.isError, false);
  assert.ok(detailed.structuredContent.next_offset > 0);
});

test("compressed drug pages preserve JSON and CSV with the same keyed reads", async t => {
  const { sql, api, statements } = fixture(t, true, true);
  const routes = [
    "/drug-prices",
    "/drug-prices?format=csv",
    "/drug-prices/J9271",
    "/drug-prices?drugs=J0897,J9271",
    `/drug-prices?file=${fileA}`,
    "/code-context?section=drug-overview",
    `/code-context?section=price-file&collection=files&key=${fileA}`,
    "/code-context?section=price-file&collection=files",
  ];
  const saved = new Map<string, { text: string; reads: number }>();
  for (const route of routes) {
    statements.length = 0;
    const response = await api(route);
    assert.equal(response.status, 200, route);
    saved.set(route, { text: await response.text(), reads: statements.reduce((count, stmt) => count + stmt.rows, 0) });
  }
  const pack = (text: string) => body({ gzip_page: gzipSync(text).toString("base64") });
  const contexts = sql.prepare("SELECT section,collection,key,body FROM code_meaning_context WHERE generation=2 AND section IN ('drug-overview','price-file')").all() as
    { section: string; collection: string; key: string; body: string }[];
  const writeContext = sql.prepare("UPDATE code_meaning_context SET body=? WHERE generation=2 AND section=? AND collection=? AND key=?");
  for (const row of contexts) writeContext.run(pack(row.body), row.section, row.collection, row.key);
  const drugs = sql.prepare("SELECT drug,body FROM drug_price_drugs WHERE generation=2").all() as { drug: string; body: string }[];
  const writeDrug = sql.prepare("UPDATE drug_price_drugs SET body=? WHERE generation=2 AND drug=?");
  for (const row of drugs) writeDrug.run(pack(row.body), row.drug);

  for (const route of routes) {
    statements.length = 0;
    const response = await api(route);
    assert.equal(response.status, 200, route);
    assert.deepEqual({ text: await response.text(), reads: statements.reduce((count, stmt) => count + stmt.rows, 0) }, saved.get(route), route);
  }
});


test("an oversize drug overview reads its remaining parts by key", async t => {
  const { sql, api, statements } = fixture(t, true, true);
  const before = await (await api("/drug-prices")).json();
  const page = sql.prepare("SELECT body FROM code_meaning_context WHERE section='drug-overview' AND generation=2").get() as { body: string };
  const encoded = gzipSync(page.body).toString("base64");
  const cut = Math.floor(encoded.length / 2);
  sql.prepare("UPDATE code_meaning_context SET body=? WHERE section='drug-overview' AND generation=2")
    .run(body({ gzip_page: encoded.slice(0, cut), gzip_page_parts: 1 }));
  sql.prepare("INSERT INTO code_meaning_context VALUES (2,'drug-overview','~page::','001',?)")
    .run(body({ gzip_page: encoded.slice(cut) }));

  statements.length = 0;
  const after = await api("/drug-prices");
  assert.equal(after.status, 200);
  assert.deepEqual(await after.json(), before);
  assert.equal(statements.reduce((count, stmt) => count + stmt.rows, 0), 3);
  assert.ok(statements.some(stmt => stmt.args.includes("~page::") && stmt.rows === 1));
  assert.equal((await api("/code-context?section=drug-overview&collection=~page::")).status, 404);
});

test("a stay group last used in an older version is named as retired, with its last fiscal year", () => {
  const fact = (key: string) => codeConcept("MS-DRG", "999", { versions: { [key]: { title: "SPINAL FUSION", type: "SURG", mdc: "08" } } })
    ?.facts.find((f) => f.label === "Retired")?.value;
  assert.equal(fact("42"), "After fiscal year 2025");
  assert.equal(fact("43"), "After fiscal year 2026");
  assert.equal(fact("44"), undefined);
});

test("a stay group with no CMS record in any version says it is not in the current list", () => {
  const labels = (code: string) => codeConcept("MS-DRG", code, { versions: {} })?.facts.map((f) => f.label) ?? [];
  assert.ok(labels("043").includes("Not in the current list"));
  const historical = Object.keys(JSON.parse(readFileSync("scripts/regional-data/hospital-payers/historical-ms-drg.json", "utf8")))[0]!;
  assert.ok(labels(historical).includes("Historical code"));
  assert.ok(!labels(historical).includes("Not in the current list"));
});

test("the corrected drug names hold no blank, billing code or billing unit", () => {
  const names = JSON.parse(readFileSync("scripts/regional-data/code-meanings/drugs/display-names.json", "utf8")) as Record<string, { brand?: string; generic?: string }>;
  assert.equal(names.J2426?.brand, "Invega Sustenna");
  for (const [code, name] of Object.entries(names)) for (const text of [name.brand, name.generic]) {
    if (text === undefined) continue;
    assert.ok(text.trim(), code + " has a blank name");
    assert.doesNotMatch(text, /\b[A-Z]\d{4}\b|per square centimeter/, code);
  }
});

test("context pages and key lookups preserve source values alongside object rows", async t => {
  const { api, sql } = fixture(t, true, true);
  sql.exec(`UPDATE code_meaning_release SET about=json_set(about,'$.context_sections."county-burden"',json('{}'))`);
  const rows = [
    { key: "race", item: "All Races" },
    { key: "region", item: ["A", "B"] },
    { key: "rows", item: { count: 2 } },
    { key: "synthetic-null", item: null },
    { key: "synthetic-number", item: 0 },
    { key: "synthetic-flag", item: false },
  ].sort((a, b) => a.key.localeCompare(b.key));
  const insert = sql.prepare("INSERT INTO code_meaning_context VALUES (2,'county-burden','cancer',?,?)");
  const path = "/code-context?section=county-burden&collection=cancer";
  for (const { key, item } of rows) {
    insert.run(key, body(item));
    const response = await api(path + "&key=" + key);
    assert.equal(response.status, 200, key);
    assert.deepEqual((await response.json()).item, item);
  }
  assert.deepEqual((await (await api(path)).json()).items, rows);
  insert.run("invalid", "broken");
  assert.equal((await api(path + "&key=invalid")).status, 503);
});

test("payer CSV retains median_ratio for rows with a separate sequence key", async t => {
  const { api, sql } = fixture(t);
  const line = { amounts: 4, kind: "cash", max_ratio: "16.8919", median_ratio: "10.1534", min_ratio: "1.8572",
    payer: null, plan: null, plan_group: null, plan_type: null };
  sql.prepare("UPDATE drug_price_lines SET body=? WHERE generation=2 AND drug='J9271' AND file=? AND seq=0").run(body(line), fileA);
  const csv = await api(`/drug-prices/J9271/${fileA}?format=csv`);
  assert.equal(csv.status, 200);
  const [header, first] = (await csv.text()).split("\r\n");
  const index = header.split(",").indexOf("median_ratio");
  assert.equal(first.split(",")[index], line.median_ratio);
});
