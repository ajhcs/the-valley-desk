import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.js";
import { placesInterval } from "../src/data/commons-units";
import { provenanceCommons } from "./data-commons-fixture-provenance";

const origin = "https://thevalleydesk.org";
const dataset = "regional:cdc-swc5-untb";
const measure = "cdc-swc5-untb/diabetes-ageadjprv";
const interval = { kind: "confidence_interval", level_percent: 95, method_url: "https://www.cdc.gov/places/methodology/index.html" };
const sourceInterval = { ...interval, measure_ids: [measure] };
const selection = (id: string) => ({ op: "=", content: { field: "dataset_id", value: id } });
const observations = (filters: object, params = "") => "observations?filters=" + encodeURIComponent(JSON.stringify(filters)) + params;

function fixture(t: TestContext, withProvenance = true) {
  const { db, env } = provenanceCommons({ withProvenance });
  t.after(() => db.close());
  const fetch = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + path, init), env, {});
  const api = async (path: string, init?: RequestInit) => {
    const response = await fetch("/api/data/v1/" + path, init);
    assert.equal(response.status, 200, path);
    return response.json();
  };
  return { db, api, fetch };
}

test("tract releases document crude prevalence only", () => {
  for (const [key, year] of [["cdc-cwsq-ngmh", 2025], ["cdc-ai6z-tcin", 2024]]) {
    const id = "regional:" + key;
    const load = { id: id + "@test", edition: "PLACES " + year + " release", series: "cdc-places-tract", recorded_by: "loader" };
    assert.deepEqual(placesInterval(id, key + "/diabetes-crdprv", "%", load), interval);
    assert.equal(placesInterval(id, key + "/diabetes-ageadjprv", "%", load), undefined);
    assert.equal(placesInterval(id, key + "/diabetes-crdprv", "people", load), undefined);
    assert.equal(placesInterval(id, measure, "%", load), undefined);
  }
});

test("OpenAPI keeps uncertainty optional and requires the join keys on source intervals", async t => {
  const { fetch } = fixture(t);
  const { components: { schemas } } = await (await fetch("/api/openapi.json")).json();
  const item = schemas.CommonsMeasures.properties.measures.items;
  const source = schemas.CommonsObservations.properties.sources.items;
  for (const schema of [source, item]) {
    const limits = schema.properties.uncertainty;
    assert.ok(!schema.required.includes("uncertainty"));
    assert.equal(limits.properties.kind.const, interval.kind);
    assert.equal(limits.properties.level_percent.type, "number");
    assert.equal(limits.properties.method_url.format, "uri");
    assert.deepEqual(limits.required.slice().sort(), (schema === source ? Object.keys(sourceInterval) : Object.keys(interval)).sort());
  }
  assert.equal(source.properties.uncertainty.properties.measure_ids.items.type, "string");
});

test("PLACES confidence follows the selected load even when the measure description carries forward", async t => {
  const { api, db } = fixture(t);
  assert.deepEqual((await api("measures?q=diabetes")).measures[0].uncertainty, interval);
  const trace = "provenance?measure_id=" + measure + "&geo_id=county:42101&period=2022";
  for (const [revision, value, low, high] of [["r1", 13.1, 12, 14.2], ["r2", 13.4, 12.2, 14.6]]) {
    const body = await api(trace + "&release=" + dataset + "@" + revision);
    assert.equal(body.release.id, dataset + "@" + revision);
    assert.deepEqual([body.value.value, body.value.low, body.value.high], [value, low, high]);
    assert.deepEqual(body.measure.uncertainty, interval);
  }
  db.exec("UPDATE commons_releases SET edition='Unknown' WHERE revision='r1'");
  assert.ok(!("uncertainty" in (await api(trace + "&as_of=2026-12-02")).measure));
  assert.deepEqual((await api(trace)).measure.uncertainty, interval);
  assert.ok(!("uncertainty" in (await api(trace + "&as_of=2026-11-30")).measure));
});

test("a later measure description does not establish confidence for an earlier release", async t => {
  const { api, db } = fixture(t);
  db.exec("UPDATE commons_measure_provenance SET release_id='regional:cdc-swc5-untb@r2', release_seq=2");
  const trace = "provenance?measure_id=" + measure;
  const old = await api(trace + "&as_of=2026-12-02");
  assert.equal(old.release.id, dataset + "@r1");
  assert.equal(old.description, null);
  assert.ok(!("uncertainty" in old.measure));
  assert.deepEqual((await api(trace)).measure.uncertainty, interval);
});

test("projecting away the measure preserves interval context on GET and POST without changing CSV", async t => {
  const { api, fetch } = fixture(t);
  const filters = selection(dataset);
  const path = observations(filters, "&fields=value&sort=value:desc&size=1");
  const csv = await fetch("/api/data/v1/" + path + "&format=csv");
  assert.equal(await csv.text(), "value,dataset_id\r\n13.4,regional:cdc-swc5-untb\r\n");
  const posted = await api("observations", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ filters, fields: ["value"], sort: "value:desc", size: 1 }),
  });
  const page = await api(path);
  assert.deepEqual(posted, page);
  assert.deepEqual(page.observations, [{ value: 13.4, dataset_id: dataset }]);
  const context = page.observation_context[0];
  assert.deepEqual([context.index, context.measure_id, context.unit, context.period], [0, measure, "%", "2022"]);
  assert.equal(new URL(context.provenance).searchParams.get("release"), dataset + "@r2");
  assert.ok(!("uncertainty" in context));
  assert.deepEqual(page.sources[0].uncertainty, sourceInterval);
  const empty = await api(path + "&from=3");
  assert.deepEqual(empty.observations, []);
  assert.ok(!("uncertainty" in empty.sources[0]));
});

test("each source names only modeled percentages represented on this page, once per measure", async t => {
  const { api, db } = fixture(t);
  const earlier = "regional:cdc-fu4u-a9bh";
  const historical = "cdc-fu4u-a9bh/diabetes-ageadjprv";
  const combined = "regional:cdc-places-place-2024-2025";
  const population = "cdc-places-place-2024-2025/places-total-population";
  const crude = "cdc-places-place-2024-2025/diabetes-crude";
  const adjusted = "cdc-places-place-2024-2025/diabetes-age-adjusted";
  db.exec(`
    INSERT INTO datasets VALUES('${combined}','PLACES by place','CDC','https://www.cdc.gov/places/','Public Domain','Cite PLACES','','observations','2026-12-07','2025-12-01',3,'places');
    INSERT INTO commons_releases VALUES('${combined}@places',4,'${combined}','places','cdc-places','2024 and 2025 releases','https://www.cdc.gov/places/',
      '[]','2025-12-01','2026-12-07','2020','2023',3,'abc','current',NULL,NULL,'','loader');
    INSERT INTO geographies VALUES('place:4260000','place','4260000','Philadelphia','42101');
    INSERT INTO measures VALUES
      ('${population}','${combined}','Total population','people','Population','totalpopulation','["place"]','2020','2020',1),
      ('${crude}','${combined}','Diabetes','percent of adults','Health Outcomes','DIABETES/CrdPrv','["place"]','2023','2023',1),
      ('${adjusted}','${combined}','Diabetes','percent of adults','Health Outcomes','DIABETES/AgeAdjPrv','["place"]','2023','2023',1);
    INSERT INTO observations(measure_id,geo_id,period,value,low,high,county_fips) VALUES
      ('${population}','place:4260000','2020',1500000,NULL,NULL,'42101'),
      ('${crude}','place:4260000','2023',15,14,16,'42101'),
      ('${adjusted}','place:4260000','2023',14,13,15,'42101');
    INSERT INTO datasets VALUES('${earlier}','PLACES 2024','CDC','https://data.cdc.gov/d/fu4u-a9bh','Public Domain','Cite PLACES','','observations','2026-12-06','2024-12-01',1,'old');
    INSERT INTO commons_releases VALUES('${earlier}@old',3,'${earlier}','old','cdc-places-county','PLACES 2024 release','https://data.cdc.gov/d/fu4u-a9bh',
      '[]','2024-12-01','2026-12-06','2022','2022',1,'abc','current',NULL,NULL,'','loader');
    INSERT INTO measures VALUES('${historical}','${earlier}','Diabetes','%','Health Outcomes','DIABETES/AgeAdjPrv','["county"]','2022','2022',1);
    INSERT INTO observations(measure_id,geo_id,period,value,low,high,county_fips) VALUES('${historical}','county:42101','2022',11,10,12,'42101');
  `);
  const path = observations({ op: "in", content: { field: "dataset_id", value: [dataset, earlier, combined] } }, "&sort=value:desc");
  const first = await api(path + "&size=1");
  assert.equal(first.observations[0].measure_id, population);
  for (const source of first.sources) assert.ok(!("uncertainty" in source));
  assert.ok(!("uncertainty" in (await api("measures?q=population")).measures[0]));
  const all = await api(path);
  assert.equal(all.observations.length, 7);
  for (const row of all.observations) assert.ok(!("uncertainty" in row));
  const byDataset = Object.fromEntries(all.sources.map((s: { id: string; uncertainty?: unknown }) => [s.id, s.uncertainty]));
  assert.deepEqual(byDataset, {
    [dataset]: sourceInterval,
    [earlier]: { ...interval, measure_ids: [historical] },
    [combined]: { ...interval, measure_ids: [adjusted, crude] },
  });
  assert.deepEqual((await api("measures?dataset_id=" + earlier)).measures[0].uncertainty, interval);
});

for (const [reason, change] of [
  ["pre-migration database", ""],
  ["mismatched revision", "revision='stale'"],
  ["backfilled release", "recorded_by='backfill'"],
  ["unknown edition", "edition=''"],
  ["wrong edition for the dataset", "edition='PLACES 2024 release'"],
  ["wrong series for the dataset", "series='cdc-places-tract'"],
]) {
  test("interval metadata omitted with " + reason, async t => {
    const { api, db } = fixture(t, Boolean(change));
    if (change) db.exec("UPDATE commons_releases SET " + change + " WHERE revision='r2'");
    assert.ok(!("uncertainty" in (await api("measures?q=diabetes")).measures[0]));
    assert.ok(!("uncertainty" in (await api("provenance?measure_id=" + measure)).measure));
    assert.ok(!("uncertainty" in (await api(observations(selection(dataset)))).sources[0]));
  });
}

test("a non-PLACES dataset cannot inherit a confidence level from matching release text or bounds", async t => {
  const { api, db } = fixture(t);
  const other = "regional:cdc-p56q-jrxg";
  const id = "cdc-p56q-jrxg/diabetes-ageadjprv";
  db.exec(`
    UPDATE datasets SET id='${other}';
    UPDATE measures SET id='${id}', dataset_id='${other}';
    UPDATE observations SET measure_id='${id}';
    UPDATE commons_releases SET id='${other}@' || revision, dataset_id='${other}' WHERE revision='r2';
  `);
  assert.ok(!("uncertainty" in (await api("measures?q=diabetes")).measures[0]));
  assert.ok(!("uncertainty" in (await api("provenance?measure_id=" + id)).measure));
  const page = await api(observations(selection(other)));
  assert.equal(page.total, 3);
  assert.ok(!("uncertainty" in page.sources[0]));
});

test("assistant tools expose the same confidence information as the HTTP API", async t => {
  const { fetch } = fixture(t);
  async function call(name: string, args: Record<string, string>) {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name };
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
    const response = await fetch("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta } }) });
    const { result } = await response.json();
    assert.equal(result.isError, false, name);
    return result.structuredContent;
  }
  const found = await call("find_measures", { query: "diabetes" });
  const page = await call("query_data", { measure_id: measure });
  const trace = await call("trace_value", { measure_id: measure, geo_id: "county:42101", period: "2022" });
  assert.deepEqual(found.measures[0].uncertainty, interval);
  assert.deepEqual(page.sources[0].uncertainty, sourceInterval);
  assert.deepEqual(trace.measure.uncertainty, interval);
});
