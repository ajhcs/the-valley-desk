import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { callTool, definitionsFor, limits } from "../src/assistant/tools";
import { serveCommonsApi } from "../src/data/commons";

function fixture(t: test.TestContext) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) {
    if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  sql.exec("CREATE TABLE regional_data_visibility(id INTEGER,enabled INTEGER); INSERT INTO regional_data_visibility VALUES(1,1)");
  const db = {
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => ({ results: sql.prepare(text).all(...args as never[]) as T[] });
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const origin = "https://thevalleydesk.org";
  const context = { origin, db, dataDb: db, publicationsEnabled: true };
  const api = async (path: string) => {
    const response = await serveCommonsApi(new Request(new URL(path, origin)), { VALLEY_DATA_DB: db }, origin, {});
    assert.equal(response.status, 200);
    return response.json();
  };
  const call = async (name: string, args: object, error?: RegExp) => {
    const result = await callTool(name, args, context);
    const text = result.content[0].text;
    assert.equal(result.isError, !!error, text.slice(0, 200));
    if (error) { assert.match(text, error); return; }
    const parsed = JSON.parse(text);
    assert.deepEqual(parsed, JSON.parse(JSON.stringify(result.structuredContent)));
    return parsed;
  };
  return { sql, context, call, api };
}

test("find_measures continues beyond 100 pages and marks the last page", async t => {
  const { sql, call } = fixture(t);
  sql.exec(`
    INSERT INTO datasets VALUES('regional:example','Example','Source','https://example.org/','Public Domain',
      'Cite Example','','observations','2026-12-01',NULL,5050,'1');
    WITH RECURSIVE ids(n) AS (SELECT 5050 UNION ALL SELECT n-1 FROM ids WHERE n>1)
    INSERT INTO measures SELECT printf('example/item-%04d',n),'regional:example','Item','people',
      'Economy','source','["county"]','2025','2025',1 FROM ids;
  `);
  const read = (page: number) => call("find_measures", { query: "item", page });
  const prior = await read(100);
  assert.deepEqual([prior.total, prior.page, prior.next_page], [5050, 100, 101]);
  assert.equal(prior.measures.at(-1).id, "example/item-5000");
  const last = await read(prior.next_page);
  assert.deepEqual([last.page, last.next_page, last.measures.length], [101, null, 50]);
  assert.equal(last.measures[0].id, "example/item-5001");
  assert.deepEqual((await read(102)).measures, []);
});

test("regional visibility retains Commons schemas and refuses mismatched selectors", async t => {
  const { sql, context, call, api } = fixture(t);
  sql.exec(`
    INSERT INTO commons_unified_release VALUES(1,1,'test','2026-12-01','{}');
    INSERT INTO commons_search(name,terms,generation,kind,id,county_fips,weight)
      VALUES('Jefferson Abington','hospital',1,'hospital','facility:390231','42091',1);
    INSERT INTO commons_entities VALUES(1,'340b','','{"counties":[]}');
    INSERT INTO commons_entity_items VALUES(1,'340b','','events','audit:2025','{"kind":"audit","record_id":"example"}');
  `);
  const tools = await definitionsFor(context);
  assert.equal(tools.length, 20);
  assert.match(tools.find(t => t.name === "find_measures")!.inputSchema.properties.query.description!, /first eight terms.*stand alone/);
  assert.deepEqual(tools.find(t => t.name === "find_editions")!.inputSchema.properties.kind.enum, ["answer", "graphic"]);
  assert.equal((await call("find_editions", { kind: "graphic", id: "plan-limits" })).total, 1);
  assert.ok(tools.find(tool => tool.name === "search")!.inputSchema.properties.kind.enum!.includes("regional-data"));
  for (const args of [{ q: "Abington" }, { q: "Abington", kind: "hospital" }]) {
    const hits = await call("search_commons", args);
    assert.equal(hits.results[0].id, "facility:390231");
    assert.deepEqual(hits.results, (await api("/api/data/v1/search?q=Abington")).results);
  }
  const dated = await call("search_commons", { q: "uninsured poverty" });
  assert.deepEqual(dated.related_editions, (await api("/api/data/v1/search?q=uninsured+poverty")).related_editions);
  assert.equal(dated.related_editions[0].table.name, "counties.csv");
  assert.deepEqual((await call("query_340b", { view: "overview" })).counties, []);
  assert.equal((await call("query_340b", { view: "events", kind: "audit" })).events[0].record_id, "example");
  await call("search_commons", { q: "diabetes", kind: "measure" }, /find_measures/);
  await call("query_340b", { view: "overview", kind: "audit" }, /Remove kind/);
  await call("query_data", { measure_id: "example", county: "Philadelphia" }, /Unknown argument.*counties/);
  await call("query_data", { measure_id: "example", counties: "," }, /counties must/);
  await call("query_history", { event_id: "fixture:1", county: "42101" }, /Remove county/);
  await call("query_history", { constructor: "oops" }, /Unknown argument/);
  await call("get_hospital", { id: "390231", after: "oops" }, /Remove after/);
  await call("lookup_codes", { system: "CPT", code: "12345", prefix: "99" }, /Remove prefix/);
});

test("history pages preserve every ID in REST order even with ties, long text and a short final page", async t => {
  const { sql, call, api } = fixture(t);
  for (let i = 0; i < 23; i++) {
    const id = "fixture:" + i;
    const record = { event_id: id, sites: [], stages: [], sources: [], change: "closed", reviewed: { date: "2025-01-01" },
      summary: "é".repeat(i === 0 ? 35000 : 3500) };
    sql.prepare("INSERT INTO history_events VALUES(?, 'closure','closed','summary',?,?,NULL,'2025-01-01',?)")
      .run(id, i === 1 ? null : "2024", "2024", JSON.stringify(record));
    sql.prepare("INSERT INTO history_event_counties VALUES('42101',?)").run(id);
  }
  const rest = (await api("/api/data/v1/history?county=42101&size=30")).events;
  assert.equal(rest.length, 23);
  for (const size of [1, 7, 10]) {
    const ids: string[] = [];
    let page = 1;
    while (page) {
      const reply = await call("query_history", { county: "42101", page, size });
      assert.ok(Buffer.byteLength(JSON.stringify(reply)) <= limits.resultBytes);
      assert.equal(reply.events.length, Math.min(size, 23 - ids.length));
      assert.ok(!reply.next_page || reply.next_page === page + 1);
      for (const event of reply.events) ids.push(event.event_id);
      page = reply.next_page;
    }
    assert.deepEqual(ids, rest.map((e: any) => e.event_id));
  }
  await call("query_history", { event_id: "fixture:0" }, /60000 bytes.*history\/fixture%3A0/);
  await call("query_history", { projection: "full" }, /60000 bytes.*history\?/);
  const detail = await call("query_history", { event_id: "fixture:1" });
  assert.deepEqual(detail.events[0], rest.at(-1));
  const summary = await call("query_history", { event_id: "fixture:1", projection: "summary", as_of: "2026-12-01" });
  assert.match(summary.events[0].api, /as_of=2026-12-01/);
  assert.ok(summary.events[0].as_of_note);
});

test("single-row observation pages preserve marks, selection and exact blanks through both links", async t => {
  const { sql, call, api } = fixture(t);
  sql.exec(`
    INSERT INTO datasets VALUES('regional:example','Synthetic','Example','https://example.org',NULL,'Example','','observations','2026-12-01',NULL,2,'r1');
    INSERT INTO measures VALUES('example/amount','regional:example','Amount','USD','Finance','AMOUNT','["county"]','2021','2021',2);
    INSERT INTO geographies VALUES('county:42101','county','42101','Philadelphia','42101');
    INSERT INTO observations(measure_id,geo_id,period,other,value,county_fips,marks) VALUES
      ('example/amount','county:42101','2021','',1,'42101','replaced by a later return'),
      ('example/amount','county:42101','2021','later',2,'42101','');
  `);
  const args = { measure_id: "example/amount", size: 1, counties: "Philadelphia" };
  for (const page of [1, 2]) {
    const result = await call("query_data", { ...args, page });
    assert.equal(result.selection.from, page - 1);
    const row = result.observations[0];
    assert.equal(row.measure_id, args.measure_id);
    assert.equal(row.value_status, "reported");
    assert.equal(row.marks, page === 1 ? "replaced by a later return" : "");
    assert.equal(row.value, page);
    for (const link of [result.page_api, result.detail_api]) {
      const replay = await api(link);
      assert.equal(replay.observations.length, 1);
      for (const key of Object.keys(row)) assert.deepEqual(replay.observations[0][key], row[key]);
    }
  }
  assert.equal((await call("query_data", { ...args, other: "" })).total, 2);
  const ordinary = await call("query_data", { ...args, page: 2 });
  assert.ok(ordinary.url);
  assert.equal((await api(ordinary.api)).observations.length, 2);
  for (const blank_policy of ["exact", " EXACT "]) {
    const exact = await call("query_data", { ...args, other: "", blank_policy });
    assert.equal(exact.total, 1);
    assert.equal("url" in exact, false);
    for (const link of [exact.api, exact.page_api, exact.detail_api]) {
      const replay = await api(link);
      assert.equal(replay.total, 1);
      assert.equal(replay.observations[0].other, "");
    }
  }
  await call("query_data", { ...args, other: null, blank_policy: "exact" }, /cannot be blank/);
});

test("340B disclosure searches preserve filing scope and match hospital and county together", async t => {
  const { sql, call, api } = fixture(t);
  sql.exec(`INSERT INTO commons_unified_release VALUES(1,1,'test','2026-12-01','{}');
    INSERT INTO commons_sources VALUES('drug-pricing-340b-disclosures','irs','IRS','Returns','https://example.org','https://example.org',NULL,'2026-12-01','r',2,1);`);
  const links = [{ county_fips: "42091", facility_id: "facility:390329" }, { county_fips: "42101", facility_id: "facility:390142" }];
  for (const [id, date] of [["filing-a", "2018-06-30"], ["filing-b", "2024-06-30"]]) {
    const entity = { kind: "disclosure", subject_id: "irs-return:" + id, record_id: id, amount_usd: null, scope: "filing_organization",
      counties: links.map(l => l.county_fips), county_fips: id === "filing-b" ? "42101" : null, entity_ids: links.map(l => l.facility_id), date, period_end: date };
    sql.prepare("INSERT INTO commons_entity_items VALUES(1,'340b','','events',?,?)")
      .run("disclosure:" + date + ":" + id, JSON.stringify(entity));
    sql.prepare(`INSERT INTO commons_records VALUES(?,'drug-pricing-340b-disclosures','irs',?,'organization','filing',NULL,?,NULL,
      'reported',?,'https://example.org','Part III',?)`)
      .run(id, entity.subject_id, date, id, JSON.stringify({ hospital_links: links }));
  }
  const args = { view: "events", kind: "disclosure", size: 1, county: "Montgomery", subject_id: "facility:390329" };
  const first = await call("query_340b", args);
  assert.equal(first.events[0].record_id, "filing-b");
  assert.equal(first.events[0].amount_usd, null);
  assert.equal(first.events[0].date_basis, "period end");
  assert.equal(first.events[0].scope, "filing_organization");
  assert.deepEqual(first, await api("/api/data/v1/340b/events?county=Montgomery&size=1&kind=disclosure&subject_id=facility:390329"));
  const last = await call("query_340b", { ...args, after: first.next_after });
  assert.equal(last.events[0].record_id, "filing-a");
  assert.equal(last.next_after, null);
  // A county derived for the event cannot assign the original reporting organization a county.
  assert.deepEqual((await call("query_340b", { ...args, county: "Philadelphia", subject_id: "irs-return:filing-b" })).events, []);
  assert.deepEqual((await call("query_340b", { ...args, county: "Philadelphia" })).events, []);
  assert.deepEqual((await call("query_340b", { ...args, subject_id: "facility:390142" })).events, []);
  for (const query of ["county=Philadelphia", "county=42091", "subject_id=facility:390329", "subject_id=facility:390142"]) {
    assert.equal((await api("/api/data/v1/340b/events?kind=disclosure&" + query)).events.length, 2);
  }
});
