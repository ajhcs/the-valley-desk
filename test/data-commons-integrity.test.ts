// Public-output integrity: a missing, suppressed, corrected, withdrawn or link-only value must read
// the same in the measure table, the single-value profile, CSV and JSON exports, the API, the
// provenance trace and the assistant's MCP tools.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import worker from "../worker.js";
import { provenanceCommons } from "./data-commons-fixture-provenance";

const origin = "https://thevalleydesk.org";
const measure = "cdc-swc5-untb/diabetes-ageadjprv";
const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };

function surfaces(env: Record<string, unknown>) {
  const fetch = (path: string) => worker.fetch(new Request(origin + path), env, {});
  const filters = (geo: string) => encodeURIComponent(JSON.stringify({ op: "and", content: [{ op: "=", content: { field: "measure_id", value: measure } }, { op: "=", content: { field: "geo_id", value: geo } }] }));
  const mcp = async (name: string, args: Record<string, unknown>) => {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name };
    const response = await worker.fetch(new Request(origin + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: meta } }) }), env, {});
    return (await response.json()).result;
  };
  return {
    fetch, mcp,
    /** One value as every surface reports it. */
    async read(geo: string, period: string) {
      const table = await (await fetch(`/discover/data?measure=${encodeURIComponent(measure)}&sort=value`)).text();
      const profile = await (await fetch(`/discover/data?measure=${encodeURIComponent(measure)}&geo_id=${encodeURIComponent(geo)}`)).text();
      const json = await (await fetch(`/api/data/v1/observations?filters=${filters(geo)}`)).json();
      const csv = await (await fetch(`/api/data/v1/observations?filters=${filters(geo)}&fields=geo_id,period,value,suppressed&format=csv`)).text();
      const assistant = (await mcp("query_data", { measure_id: measure, geo_id: geo })).structuredContent;
      const trace = await (await fetch(`/api/data/v1/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=${encodeURIComponent(geo)}&period=${period}`)).json();
      const traced = (await mcp("trace_value", { measure_id: measure, geo_id: geo, period })).structuredContent;
      return { table, profile, json, csv, assistant, trace, traced };
    },
  };
}

const cell = (html: string, place: string) => new RegExp(`<th scope="row">${place}</th>(?:(?!</tr>).)*?<td class="num">([^<]*)</td>`, "s").exec(html)?.[1];

test("a suppressed value reads as suppressed, with no number, on every surface", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const read = await surfaces(env).read("county:34007", "2023");
  assert.equal(cell(read.table, "Camden"), "Suppressed");
  assert.equal(read.json.observations[0].value_status, "suppressed");
  assert.match(read.profile, /publisher withheld the estimate/);
  assert.match(read.profile, /<p class="measure-value"><strong>Suppressed<\/strong>/);
  assert.deepEqual([read.json.observations[0].value, read.json.observations[0].suppressed], [null, 1]);
  assert.equal(read.csv.trim().split("\n")[1], "county:34007,2023,,1,regional:cdc-swc5-untb");
  assert.deepEqual([read.assistant.observations[0].value, read.assistant.observations[0].suppressed], [null, 1]);
  assert.deepEqual([read.trace.value.value, read.trace.value.suppressed, read.trace.value.status], [null, true, "current"]);
  assert.deepEqual(read.traced.value, read.trace.value);
  // A suppressed value enters no calculation: the county comparison counts it as missing, never as zero.
  const comparison = await (await surfaces(env).fetch(`/discover/data?measure=${encodeURIComponent(measure)}&comparison=counties&geo_type=county&period=2023`)).text();
  assert.doesNotMatch(comparison, /Camden<\/th>\s*<td class="measure-figure">0/);
});

test("a value the publisher left blank reads as not reported, never as zero", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  db.exec(`INSERT INTO geographies VALUES('county:42017','county','42017','Bucks','42017');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('${measure}','county:42017','2023','','','','',NULL,NULL,NULL,0,'42017');`);
  const read = await surfaces(env).read("county:42017", "2023");
  assert.equal(cell(read.table, "Bucks"), "Not reported");
  assert.equal(read.json.observations[0].value_status, "not_reported");
  assert.match(read.table, /Why values are missing/);
  assert.match(read.profile, /<strong>Not reported<\/strong>/);
  assert.deepEqual([read.json.observations[0].value, read.json.observations[0].suppressed], [null, 0]);
  assert.equal(read.csv.trim().split("\n")[1], "county:42017,2023,,0,regional:cdc-swc5-untb");
  assert.equal(read.assistant.observations[0].value, null);
  assert.deepEqual([read.trace.value.value, read.trace.value.suppressed], [null, false]);
  db.exec("UPDATE observations SET low=0,high=6 WHERE geo_id='county:42017'");
  const bounds = await surfaces(env).read("county:42017", "2023");
  assert.equal(bounds.json.observations[0].value_status, "bounds_only");
  assert.equal(cell(bounds.table, "Bucks"), "Limits only");
  assert.match(bounds.profile, /without a point estimate/);
  db.exec("UPDATE observations SET value=0 WHERE geo_id='county:42017'");
  const zero = await surfaces(env).read("county:42017", "2023");
  assert.equal(zero.json.observations[0].value_status, "reported");
  assert.equal(cell(zero.table, "Bucks"), "0");
});

test("a corrected value shows only the correction; the earlier value is reachable only as of its release", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const read = await surfaces(env).read("county:42101", "2022");
  assert.equal(cell(read.table, "Philadelphia"), "13.4");
  assert.match(read.profile, /<strong>13\.4%<\/strong>/);
  assert.equal(read.json.observations[0].value, 13.4);
  assert.match(read.csv, /county:42101,2022,13\.4,0/);
  assert.equal(read.assistant.observations[0].value, 13.4);
  for (const surface of [read.table, read.profile, read.csv, JSON.stringify(read.json), JSON.stringify(read.assistant)]) assert.doesNotMatch(surface, /13\.1\b/);
  assert.equal(read.trace.value.value, 13.4);
  assert.equal(read.trace.value.versions[0].value, 13.1);
  const earlier = await (await surfaces(env).fetch(`/api/data/v1/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022&as_of=2026-12-02`)).json();
  assert.equal(earlier.value.value, 13.1);
  // The page discloses the trace for the value it shows.
  assert.match(read.profile, /<details class="figure-source"><summary>Source and calculation<\/summary>/);
  assert.match(read.profile, /provenance\?measure_id=cdc-swc5-untb%2Fdiabetes-ageadjprv&amp;geo_id=county%3A42101&amp;period=2022/);
});

test("a withdrawn dataset leaves every surface, and its trace says so", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const sql = execFileSync("python3", ["-B", "ops/commons_provenance.py", "withdraw", "regional:cdc-swc5-untb", "Publisher retracted the file."], { encoding: "utf8" });
  db.exec(sql);
  const { fetch, mcp } = surfaces(env);
  assert.match(await (await fetch(`/discover/data?measure=${encodeURIComponent(measure)}`)).text(), /not in the data commons/);
  const json = await (await fetch(`/api/data/v1/observations?filters=${encodeURIComponent(JSON.stringify({ op: "=", content: { field: "measure_id", value: measure } }))}`)).json();
  assert.equal(json.total, 0);
  assert.equal((await mcp("find_measures", { query: "diabetes" })).structuredContent.total, 0);
  assert.equal((await mcp("query_data", { measure_id: measure })).structuredContent.total, 0);
  const datasets = await (await fetch("/api/data/v1/datasets")).json();
  assert.ok(!datasets.datasets.some((d: { id: string }) => d.id === "regional:cdc-swc5-untb"));
  const trace = await (await fetch(`/api/data/v1/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022`)).json();
  assert.equal(trace.release.status, "withdrawn");
  assert.equal(trace.release.note, "Publisher retracted the file.");
  assert.equal(trace.measure.in_current_release, false);
  assert.deepEqual([trace.value.status, trace.value.value], ["withdrawn", null]);
  const before = await (await fetch(`/api/data/v1/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022&as_of=2026-12-06`)).json();
  assert.deepEqual([before.value.status, before.value.value], ["withdrawn_later", 13.4]);
});

test("a held reviewed-record source and a link-only dataset publish no values anywhere", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  db.exec(`INSERT INTO commons_sources VALUES('health-measures','held','CMS','Held source','https://example.org/data','https://example.org/rights','CMS','2026-12-02','r1',1,0);
    INSERT INTO commons_records VALUES('health-measures:h1','health-measures','held','facility:012345','facility','health-observation','2025-01-01','2025-12-31','42101','reported','a','https://example.org/data','row','{"value":5}');`);
  const { fetch, mcp } = surfaces(env);
  assert.ok(!(await (await fetch("/api/data/v1/record-sources")).json()).sources.some((s: { source_id: string }) => s.source_id === "held"));
  assert.equal((await (await fetch("/api/data/v1/records?source_id=held")).json()).records.length, 0);
  assert.doesNotMatch(await (await fetch("/discover/data?view=records&id=health-measures%3Ah1")).text(), /"value":5|>5</);
  assert.equal((await mcp("find_record_sources", { query: "held" })).structuredContent.total, 0);
  assert.equal((await mcp("query_records", { source_id: "held" })).structuredContent.records.length, 0);
  // NJDEP's terms make its contaminated sites link-only: a directory listing, never Commons values.
  const linkOnly = "regional:nj-contaminated-sites";
  assert.equal((await fetch(`/api/data/v1/provenance?dataset_id=${linkOnly}`)).status, 404);
  const places = await (await fetch(`/api/data/v1/places?filters=${encodeURIComponent(JSON.stringify({ op: "=", content: { field: "dataset_id", value: linkOnly } }))}`)).json();
  assert.deepEqual([places.total, places.places.length], [0, 0]);
  assert.equal((await mcp("query_places", { dataset_id: linkOnly })).structuredContent.total, 0);
  assert.equal((await mcp("find_measures", { dataset_id: linkOnly })).structuredContent.total, 0);
});
