import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { provenanceCommons } from "./data-commons-fixture-provenance";
import worker from "../worker.js";
import { check, costReportChange, costReportDecisionCount, measureProfile, measureRules, seriesPeriods, unitClass, type Side } from "../src/data/commons-validity";
import { disclosure, nativeRow, provenanceParams } from "../src/data/commons-provenance";

const origin = "https://thevalleydesk.org";
const get = (env: Record<string, unknown>, suffix: string) => worker.fetch(new Request(origin + "/api/data/v1" + suffix), env, {});
const measure = "cdc-swc5-untb/diabetes-ageadjprv";

test("a value's provenance names its release, native row, transformation and corrections", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const response = await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  const body = await response.json();
  assert.equal(body.release.id, "regional:cdc-swc5-untb@r2");
  assert.equal(body.release.edition, "PLACES 2025 release");
  assert.deepEqual(body.releases.map((r: { status: string }) => r.status), ["superseded", "current"]);
  assert.equal(body.value.value, 13.4);
  assert.equal(body.value.status, "current");
  assert.deepEqual(body.value.versions, [{ release: "regional:cdc-swc5-untb@r1", superseded_by: "regional:cdc-swc5-untb@r2", value: 13.1, low: 12, high: 14.2, suppressed: false }]);
  assert.equal(body.value.native_row.query, "https://data.cdc.gov/resource/swc5-untb.json?locationid=42101&measureid=DIABETES&datavaluetypeid=AgeAdjPrv&year=2022");
  assert.equal(body.value.native_row.value_field, "data_value");
  assert.match(body.description.transformation, /Interval as published/);
  assert.equal(body.comparability.unit_class, "percent");
  assert.equal(body.comparability.scope, "population");
  assert.equal(body.comparability.geography.boundary, "county-2020");
  assert.equal(body.comparability.operations.trend.valid, false);
  assert.match(body.comparability.operations.trend.reason, /does not support tracking change/);
  assert.equal(body.comparability.operations.difference.note, "Difference in percentage points.");
  assert.equal(body.comparability.operations.sum.valid, false);
});

test("as_of reads the value a superseded release published, and keys it had not added", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const earlier = await (await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022&as_of=2026-12-02`)).json();
  assert.equal(earlier.release.id, "regional:cdc-swc5-untb@r1");
  assert.equal((earlier.value.value), 13.1);
  assert.equal(earlier.value.status, "superseded");
  const absent = await (await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:34021&period=2023&as_of=2026-12-02`)).json();
  assert.equal(absent.value.status, "absent");
  assert.equal(absent.value.value, null);
  const before = await (await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&as_of=2026-11-01`)).json();
  assert.equal(before.release, null);
  assert.match(before.note, /No release/);
  const suppressed = await (await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:34007&period=2023`)).json();
  assert.equal(suppressed.value.suppressed, true);
  assert.equal(suppressed.value.value, null);
});

test("as_of before the first recorded release shows no value, through the API and trace_value", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const key = { measure_id: measure, geo_id: "county:42101", period: "2022", as_of: "2026-11-30" };
  const body = await (await get(env, "/provenance?" + new URLSearchParams(key))).json();
  assert.equal(body.release, null);
  assert.equal(body.value.status, "not_yet_recorded");
  assert.deepEqual([body.value.value, body.value.low, body.value.high, body.value.suppressed, body.value.release], [null, null, null, false, null]);
  assert.match(body.value.message, /recorded in the Commons/);
  assert.match(body.value.message, /not the days the publisher released the data/);
  // The first release's own day reads it.
  const first = await (await get(env, "/provenance?" + new URLSearchParams({ ...key, as_of: "2026-12-01" }))).json();
  assert.deepEqual([first.release.id, first.value.value, first.value.status], ["regional:cdc-swc5-untb@r1", 13.1, "superseded"]);
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "trace_value" };
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const call = await worker.fetch(new Request(origin + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trace_value", arguments: key, _meta: meta } }) }), env, {});
  const traced = (await call.json()).result.structuredContent;
  assert.deepEqual(traced.value, body.value);
  assert.equal(traced.release, null);
});

test("a value page links its trace on the site it is served from", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const page = await (await worker.fetch(new Request(origin + `/discover/data?measure=${encodeURIComponent(measure)}&geo_id=county:42101`), env, {})).text();
  const link = /<dt>Trace<\/dt><dd><a href="([^"]+)">Provenance \(JSON\)<\/a>/.exec(page)?.[1];
  assert.ok(link, "the disclosure has a trace link");
  assert.match(link!, /^\/api\/data\/v1\/provenance\?measure_id=/);
});

test("provenance refuses malformed requests and answers before migration 0007", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  assert.equal((await get(env, "/provenance")).status, 400);
  assert.equal((await get(env, "/provenance?measure_id=x/y&as_of=yesterday")).status, 400);
  assert.equal((await get(env, "/provenance?measure_id=x/y")).status, 404);
  assert.equal((await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101`)).status, 400);
  const history = await (await get(env, "/provenance?dataset_id=regional:cdc-swc5-untb")).json();
  assert.equal(history.releases.length, 2);
  const old = provenanceCommons({ withProvenance: false });
  t.after(() => old.db.close());
  const body = await (await get(old.env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022`)).json();
  assert.equal(body.provenance_recorded, false);
  assert.equal(body.value.value, 13.4);
  assert.equal(body.description, null);
  // Query results name each source's release once it is recorded.
  const filters = JSON.stringify({ op: "=", content: { field: "measure_id", value: measure } });
  const result = await (await get(env, "/observations?filters=" + encodeURIComponent(filters))).json();
  assert.equal(result.sources[0].release.id, "regional:cdc-swc5-untb@r2");
  assert.equal(result.sources[0].provenance, "/api/data/v1/provenance?dataset_id=regional%3Acdc-swc5-untb");
  const index = await (await get(env, "/")).json();
  assert.match(index.endpoints.provenance, /\/provenance\?measure_id=/);
});

test("two releases loaded the same day stay distinguishable through release and same_day_releases", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  // A second load on 2026-12-05 corrected Philadelphia again (13.4 -> 13.6).
  db.exec(`
    UPDATE commons_releases SET status='superseded', superseded_by='regional:cdc-swc5-untb@r3', superseded_on='2026-12-05' WHERE id='regional:cdc-swc5-untb@r2';
    INSERT INTO commons_releases VALUES('regional:cdc-swc5-untb@r3',3,'regional:cdc-swc5-untb','r3','cdc-places-county','PLACES 2025 release','https://data.cdc.gov/d/swc5-untb',
      '[]','2025-12-04','2026-12-05','2022','2023',3,'abc','current',NULL,NULL,'','loader');
    INSERT INTO commons_value_versions(measure_id,geo_id,period,sex,race,age,other,release_seq,release_id,value,low,high,suppressed,absent) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2022','','','','',2,'regional:cdc-swc5-untb@r2',13.4,12.2,14.6,0,0);
    UPDATE observations SET value=13.6 WHERE geo_id='county:42101';
  `);
  const key = `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022`;
  const day = await (await get(env, key + "&as_of=2026-12-05")).json();
  assert.equal(day.release.id, "regional:cdc-swc5-untb@r3");
  assert.equal(day.value.value, 13.6);
  assert.deepEqual(day.same_day_releases, ["regional:cdc-swc5-untb@r2", "regional:cdc-swc5-untb@r3"]);
  assert.match(day.note, /Pass release to read an earlier one/);
  const earlier = await (await get(env, key + "&release=" + encodeURIComponent("regional:cdc-swc5-untb@r2"))).json();
  assert.equal(earlier.release.id, "regional:cdc-swc5-untb@r2");
  assert.equal(earlier.value.value, 13.4);
  assert.equal(earlier.value.status, "superseded");
  assert.equal(earlier.same_day_releases, undefined);
  const first = await (await get(env, key + "&release=" + encodeURIComponent("regional:cdc-swc5-untb@r1"))).json();
  assert.equal(first.value.value, 13.1);
  assert.equal((await get(env, key + "&release=" + encodeURIComponent("regional:cdc-swc5-untb@nope"))).status, 400);
  assert.equal((await get(env, key + "&release=not-a-release")).status, 400);
  // One release a day: no same-day note.
  assert.equal((await (await get(env, key + "&as_of=2026-12-02")).json()).same_day_releases, undefined);
});

test("a withdrawn release reads only what it published, even after a reload", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  // r2 withdrawn on 2026-12-09 (its values archived), then r4 reloaded on 2026-12-12 with a new county.
  db.exec(`
    INSERT INTO commons_value_versions(measure_id,geo_id,period,sex,race,age,other,release_seq,release_id,value,low,high,suppressed,absent) SELECT measure_id,geo_id,period,sex,race,age,other,2,'regional:cdc-swc5-untb@r2',value,low,high,suppressed,0 FROM observations;
    UPDATE commons_releases SET status='withdrawn', superseded_on='2026-12-09', note='Retracted.' WHERE id='regional:cdc-swc5-untb@r2';
    INSERT INTO commons_releases VALUES('regional:cdc-swc5-untb@r4',4,'regional:cdc-swc5-untb','r4','cdc-places-county','PLACES 2025 release','https://data.cdc.gov/d/swc5-untb',
      '[]','2025-12-04','2026-12-12','2022','2023',4,'abc','current',NULL,NULL,'','loader');
    INSERT INTO geographies VALUES('county:42045','county','42045','Delaware','42045');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42045','2022','','','','',11.0,10,12,0,'42045');
  `);
  const added = `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42045&period=2022`;
  assert.equal((await (await get(env, added)).json()).value.status, "current");
  for (const asOf of ["2026-12-02", "2026-12-06", "2026-12-10"]) {
    const body = await (await get(env, added + "&as_of=" + asOf)).json();
    assert.equal(body.value.value, null, asOf);
    assert.notEqual(body.value.status, "current", asOf);
  }
  const before = await (await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022&as_of=2026-12-06`)).json();
  assert.equal(before.value.value, 13.4);
  assert.equal(before.value.status, "withdrawn_later");
  const during = await (await get(env, `/provenance?measure_id=${encodeURIComponent(measure)}&geo_id=county:42101&period=2022&as_of=2026-12-10`)).json();
  assert.equal(during.value.status, "withdrawn");
  assert.equal(during.value.value, null);
});

// Every number in a response, with its path: an archived code must not be one of them.
function numbersEqual(x: unknown, code: number, path = "$"): string[] {
  if (typeof x === "number") return x === code ? [path] : [];
  if (Array.isArray(x)) return x.flatMap((v, i) => numbersEqual(v, code, `${path}[${i}]`));
  if (x && typeof x === "object") return Object.entries(x).flatMap(([k, v]) => numbersEqual(v, code, `${path}.${k}`));
  return [];
}
const traceValue = async (env: Record<string, unknown>, args: Record<string, string>) => {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": "trace_value" };
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const call = await worker.fetch(new Request(origin + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "trace_value", arguments: args, _meta: meta } }) }), env, {});
  return (await call.json()).result;
};

test("an archived publisher missing-data code reads as no value, never as a number, through the API and trace_value", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  db.exec(`
    UPDATE commons_measure_provenance SET locator=json_set(locator,'$.missing_codes',json('[-99999]'));
    UPDATE commons_value_versions SET value=-99999, low=-99999, high=12.5 WHERE geo_id='county:42101';
  `);
  const key = { measure_id: measure, geo_id: "county:42101", period: "2022" };
  const asOf = await (await get(env, "/provenance?" + new URLSearchParams({ ...key, as_of: "2026-12-02" }))).json();
  const byRelease = await (await get(env, "/provenance?" + new URLSearchParams({ ...key, release: "regional:cdc-swc5-untb@r1" }))).json();
  const current = await (await get(env, "/provenance?" + new URLSearchParams(key))).json();
  const traced = await traceValue(env, { ...key, release: "regional:cdc-swc5-untb@r1" });
  for (const [label, body] of [["as_of", asOf], ["release", byRelease], ["trace_value", traced.structuredContent]] as const) {
    assert.deepEqual(numbersEqual(body, -99999), [], label);
    assert.deepEqual([body.value.value, body.value.low, body.value.high, body.value.release], [null, null, 12.5, "regional:cdc-swc5-untb@r1"], label);
    assert.deepEqual(body.value.coded_as_missing, ["value", "low"], label);
    assert.match(body.value.note, /coded -99999 for no data/, label);
    assert.match(body.value.note, /not a measurement/, label);
  }
  // The text the model reads carries no code as a number either.
  assert.deepEqual(numbersEqual(JSON.parse(traced.content[0].text), -99999), []);
  // Today's value is untouched; the earlier version is listed, read the same way.
  assert.equal(current.value.value, 13.4);
  assert.equal(current.value.note, undefined);
  assert.deepEqual(current.value.versions[0], { release: "regional:cdc-swc5-untb@r1", superseded_by: "regional:cdc-swc5-untb@r2", value: null, low: null, high: 12.5,
    coded_as_missing: ["value", "low"], note: current.value.versions[0].note, suppressed: false });
  assert.match(current.value.versions[0].note, /coded -99999 for no data/);
  assert.deepEqual(numbersEqual(current, -99999), []);
  // The archive still records what the release loaded.
  assert.deepEqual({ ...db.prepare("SELECT value,low,high FROM commons_value_versions WHERE geo_id='county:42101'").get() }, { value: -99999, low: -99999, high: 12.5 });
});

test("a code reads as no value even when the release in force was described before its mapping named the code", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  // r1's description names no code (as a backfilled or older release); only r2's does.
  db.exec(`
    INSERT INTO commons_measure_provenance SELECT measure_id,'regional:cdc-swc5-untb@r2',2,'d2',source_field,unit,json_set(locator,'$.missing_codes',json('[-99999]')),transformation,limitations
      FROM commons_measure_provenance WHERE release_id='regional:cdc-swc5-untb@r1';
    UPDATE commons_value_versions SET value=-99999, low=-99999, high=-99999 WHERE geo_id='county:42101';
  `);
  const key = { measure_id: measure, geo_id: "county:42101", period: "2022", as_of: "2026-12-02" };
  for (const body of [await (await get(env, "/provenance?" + new URLSearchParams(key))).json(), (await traceValue(env, key)).structuredContent]) {
    assert.equal(body.description.described_in, "regional:cdc-swc5-untb@r1");
    assert.deepEqual([body.value.value, body.value.low, body.value.high], [null, null, null]);
    assert.deepEqual(body.value.coded_as_missing, ["value", "low", "high"]);
    assert.deepEqual(numbersEqual(body, -99999), []);
  }
});

test("a backfilled release says its date is the last load before tracking began, not the first", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  db.exec("UPDATE commons_releases SET recorded_by='backfill', mapping_sha256=NULL WHERE id='regional:cdc-swc5-untb@r1'");
  const key = { measure_id: measure, geo_id: "county:42101", period: "2022", as_of: "2026-11-30" };
  const body = await (await get(env, "/provenance?" + new URLSearchParams(key))).json();
  assert.equal(body.value.status, "not_yet_recorded");
  assert.match(body.value.message, /dated 2026-12-01, was backfilled when release tracking began/);
  assert.match(body.value.message, /may have served this dataset before that date/);
  assert.equal(body.note, body.value.message);
  assert.match(body.releases[0].loaded_note, /last load before then, not its first/);
  assert.equal(body.releases[1].loaded_note, undefined);
  assert.deepEqual((await traceValue(env, key)).structuredContent.value, body.value);
  // A loader-recorded first release keeps the plain wording.
  db.exec("UPDATE commons_releases SET recorded_by='loader' WHERE id='regional:cdc-swc5-untb@r1'");
  const plain = await (await get(env, "/provenance?" + new URLSearchParams(key))).json();
  assert.doesNotMatch(plain.value.message, /backfilled/);
  assert.match(plain.value.message, /not the days the publisher released the data/);
  // The page gives the publisher's date only; load dates stay in the provenance record.
  const page = (path: string) => worker.fetch(new Request(origin + path), env, {}).then((r) => r.text());
  const measurePage = `/discover/data?measure=${encodeURIComponent(measure)}&geo_id=county:42101`;
  const shown = await page(measurePage);
  assert.match(shown, /Source and calculation/);
  assert.doesNotMatch(shown, /loaded 20\d\d|last load before/i);
});

test("trace_value traces a value published without a period, as query_data returns it", async (t) => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  db.exec("INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34007','','','','','',7.5,NULL,NULL,0,'34007')");
  const api = await (await get(env, "/provenance?" + new URLSearchParams({ measure_id: measure, geo_id: "county:34007", period: "" }))).json();
  assert.deepEqual([api.value.value, api.value.status, api.value.key.period], [7.5, "current", ""]);
  // A single-row page must link to that exact value, including the blank period.
  db.exec("DELETE FROM observations WHERE geo_id='county:34007' AND period<>''");
  const page = await (await worker.fetch(new Request(origin + `/discover/data?measure=${encodeURIComponent(measure)}&geo_id=county:34007`), env, {})).text();
  const link = /<dt>Trace<\/dt><dd><a href="([^"]+)">Provenance \(JSON\)<\/a>/.exec(page)?.[1];
  assert.ok(link);
  const url = new URL(link.replaceAll("&amp;", "&"), origin);
  const followed = await worker.fetch(new Request(url), env, {});
  assert.equal(followed.status, 200);
  assert.equal(url.searchParams.get("period"), "");
  assert.deepEqual((await followed.json()).value, api.value);
  // An empty argument is dropped before the tool runs; the tool reads a missing period as none.
  for (const args of [{ measure_id: measure, geo_id: "county:34007" }, { measure_id: measure, geo_id: "county:34007", period: "" }]) {
    const result = await traceValue(env, args);
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    assert.deepEqual(result.structuredContent.value, api.value);
  }
  // The API still asks for period explicitly.
  assert.equal((await get(env, "/provenance?" + new URLSearchParams({ measure_id: measure, geo_id: "county:34007" }))).status, 400);
});

test("native rows compose publisher queries without inventing converted fields", () => {
  const arcgis = nativeRow({ platform: "arcgis", source: "https://x/FeatureServer/0/query", match: [{ field: "GEOID10", from: "geo_code" }, { field: "START", from: "period_start" }], value_field: "HVI" },
    { geo_id: "tract-2010:42101000100", geo_type: "tract-2010", geo_name: "", period: "2023-01-01/2023-12-31", sex: "", race: "", age: "", other: "" });
  assert.equal(arcgis.query, "https://x/FeatureServer/0/query?where=GEOID10%3D%2742101000100%27&outFields=*&f=json");
  assert.deepEqual(arcgis.match![1], { field: "START", value: "2023-01-01", as_converted: true });
  const census = nativeRow({ platform: "census", source: "https://www2.census.gov/x.dat", match: [{ field: "GEO_ID", from: "geo_code", prefix_by_type: { tract: "1400000US" } }], value_field: "B17001_E002" },
    { geo_id: "tract:42101000100", geo_type: "tract", geo_name: "", period: "2020-2024", sex: "", race: "", age: "", other: "" });
  assert.equal(census.query, null);
  assert.deepEqual(census.match, [{ field: "GEO_ID", value: "1400000US42101000100" }]);
  assert.match(disclosure({ source: { title: "T", href: "/x" }, calculation: "As published." }), /^<details class="figure-source"><summary>Source and calculation<\/summary>/);
});

const side = (measureId: string, datasetId: string, unit: string, extra: Partial<Side> = {}): Side => ({ ...measureProfile(measureId, datasetId, unit), ...extra });

test("the validity registry withholds calculations the data cannot support", () => {
  const places = side("cdc-swc5-untb/diabetes-ageadjprv", "regional:cdc-swc5-untb", "%", { geo_type: "county", period: "2023" });
  const places2024 = side("cdc-fu4u-a9bh/diabetes-ageadjprv", "regional:cdc-fu4u-a9bh", "%", { geo_type: "county", period: "2023" });
  assert.deepEqual(check("difference", places, { ...places }), { ok: true, note: "Difference in percentage points." });
  assert.equal(check("trend", places).ok, false);
  const mixed = check("difference", places, places2024);
  assert.equal(mixed.ok, false);
  assert.match((mixed as { reason: string }).reason, /re-models every estimate/);
  assert.match((check("difference", places, { ...places, period: "2022" }) as { reason: string }).reason, /change over time/);
  assert.equal((check("sum", places, places) as { reason: string }).reason, "Only counts and dollar amounts add; percentages, rates and scores do not.");
  // 2010 and 2020 tract boundaries never meet.
  const heat = side("philadelphia-heat-vulnerability/hvi-score", "regional:philadelphia-heat-vulnerability", "index score", { geo_type: "tract-2010" });
  const acs = side("acs-2024-poverty/b17001-002", "regional:acs-2024-poverty", "estimate", { geo_type: "tract" });
  assert.match((check("association", heat, acs) as { reason: string }).reason, /different boundaries/);
  assert.match((check("difference", heat, { ...heat, geo_type: "tract" }) as { reason: string }).reason, /2010 and 2020 Census boundaries/);
  // Scope: a Medicare provider's dollars are not a county's; ranks and ratings have no differences.
  const cost = side("cms-hospital-cost-report-2024/net-patient-revenue", "regional:cms-hospital-cost-report-2024", "USD", { geo_type: "facility", period: "2024-01-01/2024-12-31" });
  const people = side("acs-2024-poverty/b17001-001", "regional:acs-2024-poverty", "estimate", { geo_type: "county", period: "2020-2024" });
  assert.match((check("per-capita", cost, people) as { reason: string }).reason, /not a total for the area's residents/);
  assert.match((check("sum", cost, { ...cost }) as { reason: string }).reason, /Fiscal years differ/);
  assert.equal(check("trend", cost).ok, false);
  assert.match((check("association", cost, people) as { reason: string }).reason, /Facility and organization figures/);
  const stars = side("cms-hospital-overall-stars-2026-11/x", "regional:cms-hospital-overall-stars-2026-11", "stars");
  assert.match((check("difference", stars, { ...stars }) as { reason: string }).reason, /positions, not amounts/);
  const decile = side("dvrpc-chstp-priority-score/x", "regional:dvrpc-chstp-priority-score", "decile rank (1–10)");
  assert.equal(decile.unit_class, "rank");
  // Values: suppression and ranges stop a calculation with the reason.
  assert.equal((check("difference", { ...places, suppressed: 1, value: null }, { ...places, value: 2 }) as { reason: string }).reason, "The publisher suppressed this value.");
  assert.match((check("rank", { ...places, value: null, low: 6, high: 7.9 }) as { reason: string }).reason, /range/);
  // ACS: no trend across 5-year estimates; one-year estimates may trend. County Health Rankings proportions are proportions.
  assert.match((check("trend", side("acs-income/x", "regional:acs-income", "households", { geo_type: "tract" })) as { reason: string }).reason, /Overlapping 5-year/);
  assert.match((check("trend", acs) as { note: string }).note, /no one-year figures for 2020/);
  assert.equal(side("economy-trends/population", "regional:economy-trends", "people").scope, "county-residents");
  assert.equal(side("economy-trends/qcew-jobs-10-all", "regional:economy-trends", "jobs").scope, "county-workplace");
  assert.equal(unitClass("county-health-rankings-2025/v060", ""), "proportion");
  assert.equal(unitClass("county-health-rankings-2025/v001", ""), "rate");
  const chr = (code: string) => side("county-health-rankings-2025/" + code, "regional:county-health-rankings-2025", "");
  assert.equal(check("sum", chr("v063"), chr("v063")).ok, false);
  assert.equal(check("per-capita", chr("v169"), chr("v051")).ok, false);
  assert.equal(check("difference", chr("v005"), chr("v004")).ok, false);
  assert.equal(check("difference", chr("v004"), chr("v004")).ok, true);
  assert.equal(check("ratio", chr("v124"), chr("v124")).ok, false);
  assert.equal(unitClass("cdc-p56q-jrxg/x", "deaths per 100,000,people"), "rate");
  // Reviewed county series: current dollars are named, not adjusted.
  const pay = side("series:health-care-pay", "", "Current dollars per job", { geo_type: "county" });
  assert.deepEqual(check("trend", pay), { ok: true, note: "Current dollars, not adjusted for inflation." });
});

test("no cost-report change between reports is admitted: 176 decisions, none admitted", () => {
  assert.deepEqual(costReportDecisionCount, { total: 176, admitted: 0 });
  const decisions = JSON.parse(readFileSync("scripts/regional-data/provenance/comparability.json", "utf8")).cost_report_comparisons.decisions;
  const first = decisions[0];
  assert.match((costReportChange(first.ccn, first.prior_report, first.later_report) as { reason: string }).reason, /campus allocation is unverified/);
  assert.match((costReportChange("999999") as { reason: string }).reason, /Not reviewed/);
});

test("a trend keeps periods of one length and never draws overlapping windows", () => {
  // Philadelphia's poverty series mixes single years with one 5-year estimate.
  assert.deepEqual(seriesPeriods(["2016", "2017-2021", "2018", "2017"]), { keep: ["2016", "2017", "2018"], dropped: ["2017-2021"], reason: null });
  // CDC injury surveillance: calendar years, then a later 12-month window that does not overlap them.
  assert.deepEqual(seriesPeriods(["2023", "2024", "2025-06-01/2026-05-31"]).dropped, []);
  assert.match(seriesPeriods(["2024", "2024-07-01/2025-06-30"]).reason!, /overlap/);
  assert.deepEqual(seriesPeriods(["Q1", "Q2"]), { keep: ["Q1", "Q2"], dropped: [], reason: null });
  assert.deepEqual(seriesPeriods([]), { keep: [], dropped: [], reason: null });
});

test("_mapping documents every parameter the Commons routes added in this release read", async () => {
  const body = await (await get({ DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: provenanceCommons().env.VALLEY_DATA_DB }, "/_mapping")).json();
  const read = (file: string) => new Set([...readFileSync(file, "utf8").matchAll(/\bparams\.get\("([a-z_]+)"\)/g)].map((m) => m[1]!));
  // The finance page's own controls (filer, cms_rows) are page parameters, not API parameters.
  const routes: [string, string, Record<string, unknown>, string[]][] = [
    ["/provenance", "src/data/commons-provenance.ts", body.provenance.parameters, ["sex", "race", "age", "other"]],
    ["/institutions", "src/data/commons-hospital-identity.ts", body.institutions.parameters, []],
    ["/hospital-finances", "src/data/commons-finance.ts", { ...body.hospital_finances.parameters, filer: "page", cms_rows: "page" }, []],
    ["/history", "src/data/commons-history.ts", body.history.parameters, ["service", "category", "stage", "page", "size"]],
  ];
  for (const [route, file, documented, alsoRead] of routes) {
    for (const name of [...read(file), ...alsoRead]) assert.ok(Object.hasOwn(documented, name), `${route}: ${name} is read but missing from _mapping`);
  }
  assert.deepEqual(Object.keys(body.provenance.parameters).sort(), [...provenanceParams].sort());
});

test("PA overdose locators identify one county in older and newly described releases", () => {
  const source = "https://data.pa.gov/resource/azzc-q64m.json";
  const county = { field: "county", from: "geo_name" };
  const prior = [{ field: "estimate_description", value: "Any Drug Overdose Deaths" }, { field: "year", from: "period" }];
  const key = { geo_id: "county:42101", geo_type: "county", geo_name: "Philadelphia", period: "2024", sex: "", race: "", age: "", other: "" };
  for (const match of [prior, [county, ...prior]]) {
    const locator = { platform: "socrata", source, match, value_field: "count" };
    assert.deepEqual(nativeRow(locator).fields, ["county", "estimate_description", "year"]);
    for (const [code, name] of Object.entries({ "42017": "Bucks", "42029": "Chester", "42045": "Delaware", "42091": "Montgomery", "42101": "Philadelphia" })) {
      const row = nativeRow(locator, { ...key, geo_id: "county:" + code, geo_name: name });
      assert.equal(row.query, source + "?county=" + name + "&estimate_description=Any+Drug+Overdose+Deaths&year=2024");
      assert.deepEqual(row.match, [{ field: "county", value: name }, prior[0], { field: "year", value: "2024" }]);
    }
    assert.equal(nativeRow(locator, { ...key, geo_name: "" }).query, null);
    assert.equal(nativeRow(locator, { ...key, geo_id: "county:34007", geo_name: "Camden" }).query, null);
  }
  assert.equal(prior.length, 2);
  const other = nativeRow({ platform: "socrata", source: "https://example.org/other.json", match: [county, ...prior] }, key);
  assert.deepEqual(other.match![0], { field: "county", value: "Philadelphia", as_converted: true });
  assert.equal(other.query, "https://example.org/other.json?estimate_description=Any+Drug+Overdose+Deaths&year=2024");
});

test("place of death stays distinct from residence and other death definitions", () => {
  const deaths = (id: string) => side(id, "regional:" + id.split("/")[0], "deaths", { geo_type: "county", period: "2024" });
  const pa = deaths("pa-estimated-drug-overdose-deaths/any-drug-overdose-deaths");
  const city = deaths("philadelphia-health-of-the-city/count-drug-overdose-deaths-by-drugs-involved");
  const resident = deaths("philadelphia-health-of-the-city/count-deaths");
  for (const row of [pa, city, deaths("cdc-kn79-hsxy/covid-death"), deaths("cdc-kn79-hsxy/total-death")]) {
    assert.equal(row.scope, "death-occurrence");
    assert.equal(measureRules(row, "county")["per-capita"]?.ok, false);
    for (const [a, b] of [[row, resident], [resident, row]] as const) {
      assert.match((check("per-capita", a, b) as { reason: string }).reason, /where people died/);
    }
  }
  assert.equal(resident.scope, "population");
  assert.equal(deaths("cdc-overdose-injury-series/drug-overdose-deaths-12mo-provisional").scope, "population");
  assert.equal(deaths("nj-overdose-deaths/njcares-suspected-drug-deaths").scope, "county-basis-unstated");
  for (const op of ["rank", "trend", "difference", "ratio", "sum", "association"] as const) {
    for (const other of [city, resident]) {
      assert.equal(check(op, pa, other).ok, false);
      assert.equal(check(op, other, pa).ok, false);
    }
  }
  assert.equal(check("rank", pa, pa).ok, true);
  assert.equal(check("trend", pa, { ...pa, period: "2023" }).ok, true);
  assert.equal(check("sum", pa, pa).ok, true);
  const covid = deaths("cdc-kn79-hsxy/covid-death");
  const total = deaths("cdc-kn79-hsxy/total-death");
  for (const [a, b] of [[covid, total], [total, covid]] as const) {
    assert.match((check("sum", a, b) as { reason: string }).reason, /counts can overlap/);
  }
  assert.equal(check("sum", total, total).ok, true);
  assert.match((check("sum", city, city) as { reason: string }).reason, /already includes the drug groups/);
  assert.equal(measureRules(city, "county").sum?.ok, false);
});
