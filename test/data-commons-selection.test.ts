import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { serveCommonsApi } from "../src/data/commons";

const origin = "https://thevalleydesk.org";
const base = origin + "/api/data/v1/";
const measure = "cdc-swc5-untb/sleep-ageadjprv";
const eq = (field: string, value: unknown) => ({ op: "=", content: { field, value } });
const and = (...content: unknown[]) => ({ op: "and", content });
const sleep = eq("measure_id", measure);
const county = eq("county", "Philadelphia");
const selection = (filters: unknown) => "filters=" + encodeURIComponent(JSON.stringify(filters));
const post = (body: string) => ({ method: "POST", headers: { "content-type": "application/json" }, body });

function fixture(t: test.TestContext) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  sql.exec(`
    INSERT INTO datasets(id,title,publisher,source_url,citation,notice,kind,loaded,row_count,revision)
      VALUES('regional:cdc-swc5-untb','PLACES','CDC','https://example.org','CDC','Notice','observations','2026-12-01',3,'r1');
    INSERT INTO commons_releases(id,seq,dataset_id,revision,source_url,loaded,row_count,status)
      VALUES('regional:cdc-swc5-untb@fixture',1,'regional:cdc-swc5-untb','r1','https://example.org','2026-12-01',3,'current');
    INSERT INTO measures VALUES('${measure}','regional:cdc-swc5-untb','Sleep','%','Health','SLEEP','["county"]','2022','2022',3);
    INSERT INTO geographies VALUES('county:42101','county','42101','Philadelphia','42101'),('county:34005','county','34005','Burlington','34005');
    INSERT INTO observations(measure_id,geo_id,period,sex,value,suppressed,county_fips,marks) VALUES
      ('${measure}','county:42101','2022','',42.7,0,'42101','preliminary'),
      ('${measure}','county:34005','2022','',34.7,0,'34005',''),
      ('${measure}','county:42101','2022','F',93.0,1,'42101','withheld');
    INSERT INTO commons_unified_release(id,generation,revision,loaded,about) VALUES(1,1,'revision','2026-12-01','{}');
    INSERT INTO commons_entities(generation,kind,id,body) VALUES(1,'county','42101','{"links":{"observations":"/api/data/v1/observations?filters=incomplete"}}');
    INSERT INTO commons_search(name,terms,generation,kind,id,weight) VALUES('Sleep','Health',1,'dataset','regional:cdc-swc5-untb',1);
    INSERT INTO commons_aliases(generation,alias,kind,id) VALUES(1,'sleep','dataset','regional:cdc-swc5-untb');
  `);
  const statements: string[] = [];
  const db = { prepare(text: string) {
    statements.push(text);
    const all = async (...args: unknown[]) => {
      assert.ok(args.length <= 100);
      return { results: sql.prepare(text).all(...args as never[]) };
    };
    return { all, bind: (...args: unknown[]) => ({ all: () => all(...args) }) };
  } };
  const api = (path: string, init?: RequestInit) => serveCommonsApi(new Request(new URL(path, base), init), { VALLEY_DATA_DB: db as never }, origin);
  return { api, statements, sql };
}

test("conflicting and unrecognized selections, malformed trees and repeated JSON keys stop before SQL", async t => {
  const { api, statements } = fixture(t);
  const valid = selection(sleep);
  const invalid = [valid + "&county=Philadelphia", valid + "&coumty=Philadelphia", valid + "&release=r1",
    valid + "&" + selection(county), selection(county) + "&" + valid, valid + "&size=1&size=2",
    valid + "&format=xml", valid + "&from=50001", valid + "&sort=value:desc:extra", valid + "&fields=constructor",
    selection(and(sleep, eq("constructor", "x"))), selection(and(sleep, county, eq("county", 34005))),
    selection(and(sleep, eq("other", 202243189349312274))), selection({ ...sleep, county: "Philadelphia" }),
    selection(and(sleep, { op: "=", content: { ...county.content, county: "Camden" } })),
    "filters=" + encodeURIComponent(JSON.stringify(sleep).replace('"field"', '"fi\\u0065ld":"county","field"'))];
  for (const params of invalid) {
    const response = await api("observations?" + params);
    assert.equal(response.status, 400, params);
    assert.equal((await response.json()).error, "invalid_query");
  }
  for (const body of ['{"filters":{},"filters":' + JSON.stringify(sleep) + '}', JSON.stringify({ filters: sleep, county: "Philadelphia" }),
    JSON.stringify({ filters: sleep, fields: false }), JSON.stringify({ filters: sleep, size: null })]) {
    assert.equal((await api("observations", post(body))).status, 400);
  }
  assert.equal((await api("observations?county=Bucks", post(JSON.stringify({ filters: sleep })))).status, 400);
  assert.equal((await api("places?" + selection(eq("dataset_id", "x")) + "&city=Camden")).status, 400);
  assert.deepEqual(statements, []);
});

test("one normalized county selection preserves blank strata, evidence and projections on replay", async t => {
  const { api, statements } = fixture(t);
  const filters = and(sleep, county, eq("county", 42101), eq("sex", ""));
  const params = selection(filters);
  const body = await (await api("observations?" + params + "&" + params + "&size=1&fields=value&facets=county,county&sort=value:desc&utm_medium=test")).json();
  assert.deepEqual(body.observations, [{ value: 42.7, dataset_id: "regional:cdc-swc5-untb" }]);
  assert.equal(body.total, 1);
  assert.equal(body.selection.filters.content[1].content.value, "42101");
  assert.equal(statements.filter(sql => sql.includes("GROUP BY")).length, 1);
  const context = body.observation_context[0];
  assert.deepEqual([context.measure_id, context.unit, context.marks, context.value_status], [measure, "%", "preliminary", "reported"]);
  assert.equal(new URL(context.provenance).searchParams.get("release"), "regional:cdc-swc5-untb@fixture");
  assert.equal((await api(context.provenance)).status, 200);
  assert.deepEqual(await (await api(body.page_api)).json(), body);
  const full = await (await api(body.detail_api)).json();
  assert.equal(full.observations[0].provenance, context.provenance);
  const csv = await api("observations", post(JSON.stringify({ filters, format: "csv", fields: ["value"] })));
  assert.match(csv.headers.get("link")!, /rel="describedby"/);
  assert.equal(await csv.text(), "value,dataset_id\r\n42.7,regional:cdc-swc5-untb\r\n");
});

test("page links keep ordering, suppression and source notices even after the last page", async t => {
  const { api } = fixture(t);
  for (const [from, value] of [42.7, 34.7, null, undefined].entries()) {
    const body = await (await api("observations?" + selection(eq("dataset_id", "regional:cdc-swc5-untb")) + "&size=1&sort=value:desc&from=" + from)).json();
    assert.equal(body.observations[0]?.value, value);
    assert.equal(body.sources[0].notice, "Notice");
    assert.deepEqual(await (await api(body.page_api)).json(), body);
  }
  const filters = and(eq("dataset_id", "regional:irs-990-hospital-filings"), eq("other", "201121379349300522"), ...Array(22).fill(eq("sex", "")));
  assert.equal((await api("observations?" + selection(filters))).status, 200);
  const ids = [...Array.from({ length: 101 }, (_, i) => "regional:x-" + i), "regional:cdc-swc5-untb"];
  const many = await (await api("observations?" + selection({ op: "in", content: { field: "dataset_id", value: ids } }) + "&size=0")).json();
  assert.equal(many.sources[0].notice, "Notice");
});

test("stored county cards give an executable template, and search directs readers to exact records", async t => {
  const { api } = fixture(t);
  const card = await (await api("counties/Philadelphia")).json();
  assert.equal(card.links.observations, undefined);
  const template = card.observations_template;
  const filters = JSON.parse(JSON.stringify(template.filters).replace("{measure_id}", measure));
  const body = await (await api(template.path + "?" + selection(filters))).json();
  assert.deepEqual(body.observations.map((r: { county: string }) => r.county), ["Philadelphia", "Philadelphia"]);
  const unsupported = await api("search?q=sleep&kind=measure");
  assert.equal(unsupported.status, 400);
  assert.match((await unsupported.json()).message, /measures\?q=sleep/);
  const dataset = await (await api("search?q=sleep&kind=dataset")).json();
  assert.equal(dataset.results[0].href, origin + "/api/directory/regional-data/regional%3Acdc-swc5-untb");
  const url = base + "provenance?dataset_id=regional%3Acdc-swc5-untb";
  assert.equal(dataset.results[0].provenance, url);
  const release = await (await api(url)).json();
  assert.equal(release.dataset.id, dataset.results[0].id);
  assert.equal(release.release.id, "regional:cdc-swc5-untb@fixture");
  const list = await (await api("datasets")).json();
  assert.equal(list.datasets[0].provenance, url);
  const resolved = await (await api("resolve?id=" + encodeURIComponent(list.datasets[0].id))).json();
  assert.deepEqual(resolved.matches, [{ kind: "dataset", id: list.datasets[0].id, href: dataset.results[0].href, provenance: url }]);
  assert.deepEqual((await (await api("resolve?id=sleep")).json()).matches, resolved.matches);
  assert.equal((await api("resolve?id=regional%3Aunknown")).status, 404);
  const csv = await (await api("search?q=sleep&kind=dataset&format=csv")).text();
  assert.equal(csv.split("\r\n")[0], "kind,id,name,county_fips,county,href");
});

test("the value trace masks suppressed current and historical numbers while retaining bounds", async t => {
  const { api, statements, sql } = fixture(t);
  assert.equal((await api("provenance?measure_id=a&measure_id=b")).status, 400);
  assert.deepEqual(statements, []);
  sql.exec(`INSERT INTO commons_value_versions(measure_id,geo_id,period,sex,release_seq,release_id,value,low,high,suppressed)
    VALUES('${measure}','county:42101','2022','F',0,'regional:cdc-swc5-untb@old',91,1,9,1)`);
  const page = await (await api("observations?" + selection(and(sleep, eq("sex", "F"))))).json();
  const trace = await (await api(page.observations[0].provenance)).json();
  assert.equal(trace.value.value, null);
  assert.equal(trace.value.suppressed, true);
  const old = trace.value.versions[0];
  assert.deepEqual([old.value, old.low, old.high, old.suppressed], [null, 1, 9, true]);
});

test("one-row projections retain distinct replaced and replacement filing evidence", async t => {
  const { api, sql } = fixture(t);
  const id = "irs-990-hospital-filings/fixture";
  sql.exec(`INSERT INTO measures VALUES('${id}','regional:irs-990-hospital-filings','Reported expense','USD','Schedule H','fixture','["filing-organization"]','2021','2021',2);
    INSERT INTO geographies VALUES('filing-organization:fixture','filing-organization','fixture','Fixture','34005');
    INSERT INTO observations(measure_id,geo_id,period,other,value,county_fips,marks) VALUES
      ('${id}','filing-organization:fixture','2021','202243189349312274',28699828,'34005','replaced by a later return'),
      ('${id}','filing-organization:fixture','2021','202343179349306639',60258813,'34005','')`);
  for (const [from, value] of [28699828, 60258813].entries()) {
    const body = await (await api("observations?" + selection(eq("measure_id", id)) + "&fields=value&size=1&from=" + from)).json();
    const evidence = body.observation_context[0];
    assert.equal(body.observations[0].value, value);
    assert.equal(evidence.marks, from ? "" : "replaced by a later return");
    assert.equal(evidence.value_status, "reported");
    assert.equal(new URL(evidence.provenance).searchParams.get("other"), from ? "202343179349306639" : "202243189349312274");
    assert.deepEqual((await (await api(body.detail_api)).json()).observations[0].marks, evidence.marks);
  }
});

test("list membership, nested alternatives, empty matches and literal JSON text survive replay", async t => {
  const { api } = fixture(t);
  const filters = and(sleep, { op: "or", content: [county, eq("county", 34005)] },
    { op: "in", content: { field: "county", value: ["Burlington", "Philadelphia"] } }, eq("sex", ""));
  for (const [tree, expected] of [[filters, 2], [and(sleep, eq("other", 'a "field": { "x": "quoted" } 🌱')), 0]] as const) {
    const response = await api("observations", post(JSON.stringify({ filters: tree, size: 1001 })));
    const body = await response.json();
    assert.equal(body.total, expected);
    assert.equal(body.size, 1000);
    assert.deepEqual(await (await api(body.page_api)).json(), body);
  }
});

test("large encoded selections replay through POST with the same page, detail and CSV", async t => {
  const { api } = fixture(t);
  const ids = Array.from({length: 240}, (_, i) => "abc def ghi jkl mno pqr stu vwx yz # abcde efgh ijkl !!!!" + i);
  ids.push("county:42101", "county:34005");
  const filters = and(sleep, {op: "in", content: {field: "geo_id", value: ids}});
  const request = { filters, sort: ["value:desc"], fields: ["value"], from: 1, size: 1 };
  const body = await (await api("observations", post(JSON.stringify(request)))).json();
  assert.equal(body.observations[0].value, 34.7);
  assert.equal(body.page_api, undefined);
  assert.equal(body.detail_api, undefined);
  assert.equal(body.post_api, base + "observations");
  const replay = (data: object) => api(body.post_api, post(JSON.stringify(data)));
  assert.deepEqual(await (await replay(body.post_body)).json(), body);
  const clamped = await (await replay({ ...request, size: 1001 })).json();
  assert.equal(clamped.post_body.size, 1000);
  assert.equal(clamped.post_body.size, clamped.size);
  assert.deepEqual(await (await replay(clamped.post_body)).json(), clamped);
  const detail = await (await replay({...body.post_body, fields: undefined})).json();
  assert.equal(detail.observations[0].geo_id, "county:34005");
  const csv = await replay({...body.post_body, format: "csv"});
  assert.equal(csv.headers.has("link"), false);
  assert.equal(await csv.text(), "value,dataset_id\r\n34.7,regional:cdc-swc5-untb\r\n");
});

test("provenance validates calendar dates and complete value keys before SQL and keeps explicit release precedence", async t => {
  const { api, statements, sql } = fixture(t);
  const path = "provenance?measure_id=" + measure;
  const key = "&geo_id=county:42101&period=2022";
  const release = "&release=regional:cdc-swc5-untb@fixture";
  for (const query of [
    ...["period=2022", "period=", "sex=M", "race=A", "age=20", "other=x", "geo_id=county:42101", "geo_id=&period=2022",
      "as_of=2026-02-31", "as_of=2025-02-29", "as_of=2026-13-01", "as_of=2026-04-31" + release,
      "as_of=2026-02-28&as_of=2026-03-01"].map(param => path + "&" + param),
    "provenance?dataset_id=regional:cdc-swc5-untb" + key,
  ]) assert.equal((await api(query)).status, 400, query);
  assert.deepEqual(statements, []);
  const dated = path + key + "&as_of=2024-02-29";
  assert.equal((await (await api(dated)).json()).release, null);
  const exact = await (await api(dated + release)).json();
  assert.equal(exact.as_of, null);
  assert.equal(exact.requested_release, "regional:cdc-swc5-untb@fixture");
  assert.equal(exact.value.value, 42.7);
  sql.exec("UPDATE observations SET period=''");
  const undated = await (await api(path + "&geo_id=county:42101&period=&sex=")).json();
  assert.equal(undated.value.value, 42.7);
});
