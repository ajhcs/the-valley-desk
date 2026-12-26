import test from "node:test";
import assert from "node:assert/strict";
import { provenanceCommons } from "./data-commons-fixture-provenance";
import { serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { measureRules, measureProfile } from "../src/data/commons-validity";
import { respiratoryAreas, waterCounty, waterSites } from "../src/data/commons-units";

const origin = "https://example.org";
const measure = "nj-respiratory-ed-county-nssp/ed-covid-level";
const rules = (slug: string) => measureRules(measureProfile("sdwa-drinking-water-county/" + slug, waterCounty, "people"), "county");

test("water totals overlap and only violation years are annual", () => {
  for (const slug of ["sdwa-community-population", "sdwa-lead-above-action-level", "sdwa-active-systems", "ucmr5-systems-tested"]) {
    assert.equal(rules(slug).sum?.ok, false);
    assert.equal(rules(slug).trend?.ok, false);
  }
  assert.equal(rules("sdwa-violations").trend?.ok, true);
  assert.equal(rules("sdwa-violations").sum?.ok, false);
  const area = measureRules(measureProfile(measure, respiratoryAreas, "activity level (1 very low to 5 very high)"), "county");
  assert.equal(area.rank?.ok, false);
  assert.equal(area.sum?.ok, false);
});

test("count distinct PWSID over the selection, preserve rows and expose the two CDC series", async t => {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const add = db.prepare("INSERT INTO datasets VALUES(?,?,'Publisher','https://example.org','','Cite','Notice',?,'2026-12-01',NULL,3,'r1')");
  add.run(waterCounty, "Water systems by county", "observations");
  const pop = "sdwa-drinking-water-county/sdwa-community-population";
  db.prepare(`INSERT INTO measures VALUES(?,?,'System populations','people','Water','pop','["county"]','2026Q3','2026Q3',1)`).run(pop, waterCounty);
  const provenance = await serveCommonsApi(new Request(origin + "/api/data/v1/provenance?measure_id=" + pop), env, origin);
  const profile = (await provenance.json()).comparability;
  assert.equal(profile.operations.sum.valid, false);
  assert.equal(profile.operations.trend.valid, false);
  assert.equal(profile.reporting_unit.identity, "PWSID");
  add.run(waterSites, "Water systems", "places");
  add.run(respiratoryAreas, "NSSP", "observations");
  db.prepare(`INSERT INTO measures VALUES(?,?,'COVID-19 ED visits','activity level (1 very low to 5 very high)','Health','level','["county"]','2022-10-01','2022-10-01',3)`).run(measure, respiratoryAreas);
  db.exec("INSERT INTO geographies VALUES('county:34005','county','34005','Burlington','34005')");
  for (const fips of ["34005", "34007", "34021"]) {
    const id = fips === "34021" ? "other" : "NJ0327001";
    db.prepare("INSERT INTO places(dataset_id,id,name,county_fips,attributes) VALUES(?,?,?,?,?)")
      .run(waterSites, id + ":" + fips, id, fips, JSON.stringify({ "Federal system ID (PWSID)": id }));
    db.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,suppressed,county_fips,marks) VALUES(?,?,'2022-10-01','','','','',?,0,?,?)")
      .run(measure, "county:" + fips, fips === "34021" ? null : 4, fips,
        (fips === "34021" ? "health service area 126" : "High · health service area 23") + " · modeled category");
  }
  const api = (entity: string, dataset: string, extra: Record<string, string> = {}) => {
    const content: object[] = [{ op: "=", content: { field: "dataset_id", value: dataset } }];
    if (entity === "places") content.push({ op: "in", content: { field: "county", value: ["Burlington", "Camden"] } });
    return serveCommonsApi(new Request(origin + "/api/data/v1/" + entity + "?" +
      new URLSearchParams({ filters: JSON.stringify({ op: "and", content }), ...extra })), env, origin);
  };
  const water = await (await api("places", waterSites, { size: "1" })).json();
  assert.equal(water.total, 2);
  assert.equal(water.distinct_water_systems, 1);
  assert.deepEqual(water.lead_sampling_period_end, { before_2023: 0, since_2023: 0, unknown: 1 });
  assert.equal(water.places[0].pwsid, "NJ0327001");
  assert.equal(water.sources[0].reporting_unit.county_sum_valid, false);
  const cdc = await (await api("observations", respiratoryAreas)).json();
  assert.deepEqual(cdc.observations.map((r: { health_service_area: string }) => r.health_service_area).sort(), ["126", "23", "23"]);
  const csv = await (await api("observations", respiratoryAreas, { format: "csv" })).text();
  assert.match(csv, /health_service_area\r/);
  assert.match(csv, /health service area 126/);
  const page = await serveCommonsPage(new Request(origin + "/discover/data?comparison=counties&measure=" + measure), env, origin);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Health Service Area 23<\/th><th scope="col">Health Service Area 126/);
  assert.match(html, /<td>High<\/td><td>Unavailable<\/td>/);
  assert.doesNotMatch(html, /Compare counties<\/a>/);
});
