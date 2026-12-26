import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { callTool, definitionsFor } from "../src/assistant/tools";
import { hospitalPricesApi } from "../src/data/commons-hospital-prices";

async function fixture(t: test.TestContext) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const name of ["0003_reviewed_records", "0009_code_meanings", "0010_commons_unified"]) {
    sql.exec(readFileSync("migrations-data/" + name + ".sql", "utf8"));
  }
  const dataDb = { prepare(text: string) {
    const all = async <T>(...args: unknown[]) => ({ results: sql.prepare(text).all(...args as never[]) as T[] });
    return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
  } };
  const context = { dataDb, origin: "https://thevalleydesk.org", publicationsEnabled: true };
  const tools = await definitionsFor(context);
  const schema = (name: string) => z.fromJSONSchema(tools.find(tool => tool.name === name)!.outputSchema);
  const call = async (name: string, args: object) => {
    const result = await callTool(name, args, context);
    assert.equal(result.isError, false, result.content[0].text.slice(0, 160));
    const body = JSON.parse(result.content[0].text);
    schema(name).parse(body);
    return body;
  };
  return { sql, dataDb, call, schema };
}

test("context schema distinguishes section summaries, cursors and exact keys", async t => {
  const { sql, call, schema } = await fixture(t);
  sql.exec(`
    INSERT INTO code_meaning_release VALUES(1,1,'r1','2026-12-01','{"context_sections":{"population":{"collections":{"counties":2}}}}');
    INSERT INTO code_meaning_context VALUES
      (1,'population','','','{"collections":{"counties":2}}'),
      (1,'population','counties','34007','{"fips":"34007"}'),
      (1,'population','counties','42101','{"split_into":"counties/42101","parts":2}');
  `);
  const name = "query_code_context";
  await call(name, {});
  await call(name, { section: "population" });
  const args = { section: "population", collection: "counties" };
  const first = await call(name, { ...args, size: 1 });
  assert.equal(first.next_after, "34007");
  const last = await call(name, { ...args, size: 1, after: first.next_after });
  assert.equal(last.next_after, null);
  const single = await call(name, { ...args, key: last.items[0].key });
  assert.deepEqual(single.item, last.items[0].item);
  assert.equal(schema(name).safeParse({ ...args, key: "42101" }).success, false);
});

test("hospital and 340B schemas distinguish cards, ambiguous aliases and pages", async t => {
  const { sql, call, schema } = await fixture(t);
  sql.exec(`
    INSERT INTO commons_unified_release VALUES(1,1,'r1','2026-12-01','{}');
    INSERT INTO commons_entities VALUES
      (1,'hospital','facility:390174','{"id":"facility:390174","name":"Example"}'),
      (1,'340b','','{"as_of":"2026-12-01","counties":[{"county_fips":"42101"}]}'),
      (1,'340b','dsh','{"lanes":{"participating":[]}}'),
      (1,'340b-entity','facility:390174','{"id":"facility:390174","as_of":"2026-12-01","counties":["42101"],"registrations":[]}');
    INSERT INTO commons_entity_items VALUES
      (1,'340b-entity','facility:390174','contract-pharmacies','active:a','{"pharmacy":"A","status":"active"}'),
      (1,'340b-entity','facility:390174','contract-pharmacies','active:b','{"pharmacy":"B","status":"active"}'),
      (1,'340b','','events','audit:2025:a','{"kind":"audit","date":"2025","record_id":"a"}');
    INSERT INTO commons_aliases VALUES (1,'shared','hospital','a'), (1,'shared','hospital','b');
  `);
  const id = "facility:390174";
  await call("get_hospital", { id });
  const list = { id, list: "contract-pharmacies", size: 1 };
  const first = await call("get_hospital", list);
  assert.equal(first.next_after, "active:a");
  assert.equal((await call("get_hospital", { ...list, after: first.next_after })).next, null);
  for (const view of ["overview", "dsh"]) await call("query_340b", { view });
  const events = await call("query_340b", { view: "events" });
  assert.equal(events.events[0].date_precision, "fiscal_year");
  const valid = (extra: object) => schema("query_340b").safeParse({ ...events, events: [{ ...events.events[0], ...extra }] }).success;
  assert.ok(valid({ amount_usd: null }) && valid({ amount_usd: 0 }));
  assert.equal(valid({ amount_usd: "unknown" }), false);
  assert.equal(valid({ date_precision: "estimated" }), false);
  await call("query_340b", { view: "entity", id });
  for (const name of ["get_hospital", "query_340b"]) {
    const reply = await call(name, { id: "shared", ...(name === "query_340b" && { view: "entity" }) });
    assert.equal(reply.choices.length, 2);
    assert.equal(schema(name).safeParse({ error: "ambiguous" }).success, false);
  }
});

test("price schema covers unavailable and indexed files, code counts and compact source rows", async t => {
  const { sql, dataDb, call, schema } = await fixture(t);
  const url = "https://example.org/charges.csv", sha256 = "a".repeat(64);
  sql.prepare("INSERT INTO commons_sources VALUES('hospital-prices','hospital','Hospital','Files',?,?,NULL,'2026-12-02','r',1,1)").run(url, url);
  const fields = { mrf_url: url, locations: [{ location: "A", county_fips: "42101", source_page: url + "?source" }] };
  sql.prepare(`INSERT INTO commons_records VALUES('r','hospital-prices','hospital','price-file:a','hospital_price_file',
    'hospital-price-file',NULL,NULL,NULL,'reported','file',?,'published file',?)`).run(url, JSON.stringify(fields));
  const name = "query_hospital_prices";
  const directory = await call(name, {});
  const [listed] = directory.files;
  const file = listed.id;
  const definition = (await definitionsFor({ dataDb, origin: "https://example.org", publicationsEnabled: true }))
    .find(tool => tool.name === name)!.outputSchema as any;
  // A typed client retaining only declared fields still has the citation and the site.
  const item = z.fromJSONSchema(definition.properties.files.items);
  assert.deepEqual(item.parse(listed), listed);
  const linked = { ...listed, matched_hospital: { id: "facility:123456", name: "Reporter",
    basis: "listed_location", location: "A", county_fips: "42101" } };
  assert.deepEqual(item.parse(linked), linked);
  assert.equal(item.safeParse({ ...linked, matched_hospital: { ...linked.matched_hospital, basis: "guess" } }).success, false);
  assert.equal(schema(name).safeParse({ ...directory, directory_sha256: "2026-12-01" }).success, false);
  assert.equal(listed.links.page, "/discover/data?view=prices&file=" + file);
  assert.ok((await call(name, { file })).message);
  sql.prepare("UPDATE commons_records SET fields=?").run(JSON.stringify({ ...fields, sha256, full_price_status: "lookup_only" }));
  assert.ok((await call(name, { file, sha256 })).message);
  const stale = await callTool(name, { file, sha256: "b".repeat(64) }, { dataDb, origin: "https://example.org", publicationsEnabled: true });
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, /revision changed/);
  sql.prepare("UPDATE commons_records SET fields=?").run(JSON.stringify({ ...fields, sha256, full_price_status: "indexed" }));
  // Use the tool's underlying serializer with a local reader for the indexed objects.
  const bucket = createHash("sha256").update("0450").digest("hex").slice(0, 2);
  const objects = new Map<string, object>([
    ["meta", { sha256, projection: "hospital-price-fields-v1", format: "csv", row_count: 1, shard_count: 1,
      uncoded_count: 0, code_count: 2, code_page_count: 2, index_buckets: [bucket], columns: ["Description"] }],
    ["codes-page/000000", { codes: [["0450", 1]] }],
    ["codes/" + bucket, { codes: { "0450": { count: 1, shards: [[0, 0]] } } }],
    ["rows/000000", { rows: [{ n: 1, c: [["0450", "RC"]], v: ["Visit"] }] }],
  ]);
  const validator = schema(name);
  for (const args of [{ file }, { file, browse: "codes" }, { file, code: "0450" }]) {
    const response = await hospitalPricesApi(dataDb, new URLSearchParams(args), async path => {
      const key = path.slice(("hospital-prices/v1/files/" + sha256 + "/").length, -".json.gz".length);
      const object = objects.get(key);
      return object ? gzipSync(JSON.stringify(object)) : null;
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    validator.parse(body);
    assert.equal(body.file.links.page, "/discover/data?view=prices&file=" + file + "&sha256=" + sha256);
    if (body.mode === "codes") assert.match(body.next, /page=1/);
    if (body.mode === "rows") {
      assert.equal(body.rows[0].v[0], "Visit");
      validator.parse({ ...body, columns: null, rows: [{ n: 1, c: [["0450", null]], v: '{"description":"Visit"}' }] });
      assert.equal(validator.safeParse({ ...body, rows: [{ n: 1, c: [["0450"]], v: ["Visit"] }] }).success, false);
    }
  }
  assert.equal(validator.safeParse({ mode: "rows", next: null }).success, false);
});

test("an assistant can recover every filing with bounded pages and notice a changed directory", async t => {
  const { sql, dataDb, call } = await fixture(t);
  const tool = "query_hospital_prices", url = "https://example.org/filings/";
  sql.prepare("INSERT INTO commons_sources VALUES('hospital-prices','reports','Publisher','Charges',?,?,NULL,'2026-12-02','r',90,1)").run(url, url);
  const add = sql.prepare(`INSERT INTO commons_records VALUES(?,'hospital-prices','reports',?,'hospital_price_file',
    'hospital-price-file',NULL,NULL,NULL,'reported','file',?,'published file',?)`);
  for (let i = 0; i < 90; i++) {
    const address = url + i;
    add.run("r" + i, "price-file:" + i, address, JSON.stringify({
      locations: [{ location: (i === 0 ? "Meadow" : "Riverside") + " Hospital #" + i + " – 中心".repeat(40), county_fips: "42101" }],
      mrf_url: address, full_price_status: "pending",
    }));
  }
  const source = await (await hospitalPricesApi(dataDb, new URLSearchParams())).json();
  const entries = [], digest = createHash("sha256").update(JSON.stringify(source.files)).digest("hex");
  let next = 0, second = 0;
  do {
    const reply = await call(tool, next ? { offset: next, directory_sha256: digest } : {});
    assert.equal(reply.mode, "files");
    assert.equal(reply.directory_sha256, digest);
    assert.equal(reply.total, 90);
    assert.equal(reply.offset, entries.length);
    assert.equal(reply.next, null);
    assert.ok(Buffer.byteLength(JSON.stringify(reply)) <= 60_000);
    entries.push(...reply.files);
    assert.equal(reply.next_offset, entries.length < 90 ? entries.length : null);
    assert.equal(reply.truncated, entries.length < 90);
    if (!next) second = reply.next_offset;
    next = reply.next_offset;
  } while (next !== null);
  assert.ok(second > 0 && second < 90);
  assert.deepEqual(entries, source.files);
  assert.equal((await call(tool, { q: "Meadow", access: "publisher", county: "Philadelphia" })).total, 1);
  assert.equal((await call(tool, { q: "Meadow", access: "indexed" })).total, 0);
  const error = async (args: object) => {
    const result = await callTool(tool, args, { dataDb, origin: "https://example.org", publicationsEnabled: true });
    assert.equal(result.isError, true);
    return result.content[0].text;
  };
  assert.match(await error({ offset: second }), /directory_sha256/);
  assert.match(await error({ sha256: digest }), /Remove sha256/);
  assert.match(await error({ file: source.files[0].id, sha256: "A".repeat(64) }), /64-character/);
  assert.match(await error({ offset: second, directory_sha256: "2026-12-01" }), /64-character/);
  assert.match(await error({ offset: second, directory_sha256: digest, q: "Meadow" }), /changed/);
  assert.match(await error({ file: source.files[0].id, q: "Meadow" }), /Remove q/);
  assert.match(await error({ offset: 90, directory_sha256: digest }), /No items/);
  sql.exec("DELETE FROM commons_records WHERE id='r0'");
  assert.match(await error({ offset: second, directory_sha256: digest }), /changed/);
  const current = await call(tool, {});
  assert.equal(current.total, 89);
  assert.notEqual(current.directory_sha256, digest);
});
