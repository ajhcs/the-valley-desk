import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../worker.js";
import { check, costReportChange, costReportDecisionCount, measureProfile, unitClass, type Side } from "../src/data/commons-validity";
import { disclosure, nativeRow } from "../src/data/commons-provenance";

const migrations = readdirSync("migrations-data").filter((name) => /^000[1-5]_/.test(name)).sort();

/** A Commons database in the shape the loader leaves after two releases of one dataset. */
export function provenanceCommons({ withProvenance = true } = {}) {
  const db = new DatabaseSync(":memory:");
  for (const name of migrations) db.exec(readFileSync("migrations-data/" + name, "utf8"));
  db.exec(`
    INSERT INTO datasets VALUES('regional:cdc-swc5-untb','PLACES county','CDC','https://data.cdc.gov/d/swc5-untb','Public Domain','Cite PLACES','Source: CDC. No endorsement.','observations','2026-12-05','2025-12-04',3,'r2');
    INSERT INTO measures VALUES('cdc-swc5-untb/diabetes-ageadjprv','regional:cdc-swc5-untb','Diagnosed diabetes among adults (Age-adjusted prevalence)','%','Health Outcomes','DIABETES/AgeAdjPrv','["county"]','2022','2023',3);
    INSERT INTO geographies VALUES('county:42101','county','42101','Philadelphia','42101'),('county:34007','county','34007','Camden','34007'),('county:34021','county','34021','Mercer','34021');
    INSERT INTO observations VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2022','','','','',13.4,12.2,14.6,0,'42101');
    INSERT INTO observations VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34007','2023','','','','',NULL,NULL,NULL,1,'34007');
    INSERT INTO observations VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34021','2023','','','','',9.1,8,10.2,0,'34021');
  `);
  if (withProvenance) {
    db.exec(readFileSync("migrations-data/0007_value_provenance.sql", "utf8"));
    // The backfill made r2 the first release; rewrite it as the loader records two loads.
    db.exec(`
      DELETE FROM commons_releases;
      INSERT INTO commons_releases VALUES('regional:cdc-swc5-untb@r1',1,'regional:cdc-swc5-untb','r1','cdc-places-county','PLACES 2025 release','https://data.cdc.gov/d/swc5-untb',
        '[{"url":"https://data.cdc.gov/resource/swc5-untb.json","platform":"socrata"}]','2025-12-04','2026-12-01','2022','2023',2,'abc','superseded','regional:cdc-swc5-untb@r2','2026-12-05','','loader');
      INSERT INTO commons_releases VALUES('regional:cdc-swc5-untb@r2',2,'regional:cdc-swc5-untb','r2','cdc-places-county','PLACES 2025 release','https://data.cdc.gov/d/swc5-untb',
        '[{"url":"https://data.cdc.gov/resource/swc5-untb.json","platform":"socrata"}]','2025-12-04','2026-12-05','2022','2023',3,'abc','current',NULL,NULL,'','loader');
      INSERT INTO commons_measure_provenance VALUES('cdc-swc5-untb/diabetes-ageadjprv','regional:cdc-swc5-untb@r1',1,'d1','DIABETES/AgeAdjPrv','%',
        '{"platform":"socrata","source":"https://data.cdc.gov/resource/swc5-untb.json","match":[{"field":"locationid","from":"geo_code"},{"field":"measureid","value":"DIABETES"},{"field":"datavaluetypeid","value":"AgeAdjPrv"},{"field":"year","from":"period"}],"value_field":"data_value","low_field":"low_confidence_limit","high_field":"high_confidence_limit"}',
        'Value as published, read as a number. Interval as published. Period is year.','[]');
      -- r2 corrected Philadelphia (13.1 -> 13.4) and added Mercer.
      INSERT INTO commons_value_versions VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2022','','','','',1,'regional:cdc-swc5-untb@r1',13.1,12,14.2,0,0);
      INSERT INTO commons_value_versions VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34021','2023','','','','',1,'regional:cdc-swc5-untb@r1',NULL,NULL,NULL,0,1);
    `);
  }
  const d1 = { prepare(sql: string) { const all = (...a: unknown[]) => ({ results: db.prepare(sql).all(...(a as never[])) }); return { all: async () => all(), bind: (...a: unknown[]) => ({ all: async () => all(...a) }) }; } };
  return { db, env: { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: d1 } as Record<string, unknown> };
}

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
  // ACS: one vintage, no trend; County Health Rankings proportions are proportions.
  assert.match((check("trend", acs) as { reason: string }).reason, /Overlapping 5-year/);
  assert.equal(unitClass("county-health-rankings-2025/v060", ""), "proportion");
  assert.equal(unitClass("county-health-rankings-2025/v001", ""), "unstated");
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
