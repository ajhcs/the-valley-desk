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
  const fields = { mrf_url: url, locations: [{ location: "A", county_fips: "42101" }] };
  sql.prepare(`INSERT INTO commons_records VALUES('r','hospital-prices','hospital','price-file:a','hospital_price_file',
    'hospital-price-file',NULL,NULL,NULL,'reported','file',?,'published file',?)`).run(url, JSON.stringify(fields));
  const name = "query_hospital_prices";
  const file = (await call(name, {})).files[0].id;
  assert.ok((await call(name, { file })).message);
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
    if (body.mode === "codes") assert.match(body.next, /page=1/);
    if (body.mode === "rows") {
      assert.equal(body.rows[0].v[0], "Visit");
      validator.parse({ ...body, columns: null, rows: [{ n: 1, c: [["0450", null]], v: '{"description":"Visit"}' }] });
      assert.equal(validator.safeParse({ ...body, rows: [{ n: 1, c: [["0450"]], v: ["Visit"] }] }).success, false);
    }
  }
  assert.equal(validator.safeParse({ mode: "rows", next: null }).success, false);
});
