import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { serveCommonsApi } from "../src/data/commons";
import worker from "../worker.js";

const body = (value: unknown) => JSON.stringify(value);

function fixture(t: test.TestContext, loaded = true) {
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
    insert("drug_price_drugs", "generation,drug,rank,body", generation, "J9271", 1, body({ code: "J9271", rank: 1, tag }));
    insert("drug_price_drugs", "generation,drug,rank,body", generation, "J0897", 2, body({ code: "J0897", rank: 2, tag }));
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
        context_sections: { "county-population": { collections: { counties: 3 } } } }));
  }
  const statements: { text: string; args: unknown[] }[] = [];
  const db = {
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => {
        statements.push({ text, args });
        return { results: sql.prepare(text).all(...args as never[]) as T[] };
      };
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const kept = new Map<string, string>();
  const store = {
    async match(key: Request) {
      const cached = kept.get(key.url);
      return cached ? new Response(cached, { headers: { "content-type": "application/json" } }) : undefined;
    },
    async put(key: Request, value: Response) { kept.set(key.url, await value.text()); },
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
