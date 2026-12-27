import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../worker.js";
import { compile, plan, QueryError } from "../src/data/commons-query";
import { commonsDatasets } from "../src/data/commons-datasets";
import { readdirSync } from "node:fs";

function commons() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  db.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  db.exec(`
    INSERT INTO datasets VALUES('regional:cdc-swc5-untb','PLACES county','CDC','https://data.cdc.gov/d/swc5-untb','Public Domain','Cite PLACES','Source: CDC. No endorsement.','observations','2026-12-01','2025-12-04',4,'r1');
    INSERT INTO datasets VALUES('regional:pa-hospitals-2025','Hospitals','PA DOH','https://example.org/h',NULL,'Cite DOH','Provided by PA DOH.','places','2026-12-01',NULL,2,'r1');
    INSERT INTO measures VALUES('cdc-swc5-untb/diabetes-ageadjprv','regional:cdc-swc5-untb','Diagnosed diabetes among adults (Age-adjusted prevalence)','%','Health Outcomes','DIABETES/AgeAdjPrv','["county"]','2022','2023',4);
    INSERT INTO measures VALUES('cdc-swc5-untb/obesity-ageadjprv','regional:cdc-swc5-untb','Obesity among adults (Age-adjusted prevalence)','%','Health Outcomes','OBESITY/AgeAdjPrv','["county"]','2023','2023',0);
    INSERT INTO geographies VALUES('county:42101','county','42101','Philadelphia','42101'),('county:34007','county','34007','Camden','34007'),('county:42017','county','42017','Bucks','42017');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2022','','','','',13.1,12,14.2,0,'42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34007','2023','','','','',9.9,8.6,11.3,0,'34007');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42017','2022','','','','',8.1,7,9.3,0,'42017');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34007','2022','','','','',NULL,NULL,NULL,1,'34007');
    INSERT INTO places VALUES('regional:pa-hospitals-2025','1','Abington Hospital','Hospital','1200 Old York Road','Abington','19001','42091',40.1,-75.1,'','{"Website":"https://www.jeffersonhealth.org"}');
    INSERT INTO places VALUES('regional:pa-hospitals-2025','2','=cmd() Clinic','Hospital','1 Main St','Philadelphia','19104','42101',NULL,NULL,'','{}');
  `);
  const d1 = { prepare(sql: string) { const all = (...a: unknown[]) => ({ results: db.prepare(sql).all(...(a as never[])) }); return { all: async () => all(), bind: (...a: unknown[]) => ({ all: async () => all(...a) }) }; } };
  return { db, env: { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: d1 } as Record<string, unknown> };
}

// Counties where a reviewed Schedule H Part V facility sits, among the filers in roster.json.
const reviewedCounties = ["34005:Burlington", "34015:Gloucester", "34021:Mercer", "42017:Bucks", "42029:Chester", "42045:Delaware", "42091:Montgomery", "42101:Philadelphia"].map((c) => ({ fips: c.slice(0, 5), name: c.slice(6) }));

test("the filter grammar compiles to bounded, parameterized SQL and rejects unsafe or unanchored queries", () => {
  const filters = { op: "and", content: [{ op: "=", content: { field: "measure_id", value: "m" } }, { op: "in", content: { field: "county", value: ["Camden", "42101"] } }, { op: "not", content: { field: "value", value: "missing" } }] };
  const compiled = compile("observations", filters);
  assert.equal(compiled.sql, "(o.measure_id = ? AND o.county_fips IN (?,?) AND CASE WHEN o.suppressed=0 THEN o.value END IS NOT NULL)");
  assert.deepEqual(compiled.args, ["m", "34007", "42101"]);
  assert.equal(compiled.anchored, true);
  assert.match(compile("observations", { op: "=", content: { field: "dataset_id", value: "regional:x" } }).sql, /measure_id IN \(SELECT id FROM measures WHERE dataset_id=\?\)/);
  for (const [bad, message] of [
    [{ op: "=", content: { field: "value; DROP TABLE x", value: 1 } }, /Unknown field/],
    [{ op: "like", content: { field: "geo_name", value: "%" } }, /Unknown operator/],
    [{ op: "in", content: { field: "county", value: ["Allegheny"] } }, /Unknown county/],
    [{ op: "=", content: { field: "value", value: "high" } }, /needs a number/],
    [{ op: "is", content: { field: "value", value: "zero" } }, /missing/],
    [{ op: "and", content: [{ op: "and", content: [{ op: "and", content: [{ op: "and", content: [{ op: "=", content: { field: "period", value: "1" } }] }] }] }] }, /nested too deeply/],
  ] as const) assert.throws(() => compile("observations", bad), message as RegExp);
  assert.throws(() => plan("observations", { filters: { op: "=", content: { field: "county", value: "Bucks" } } }), /Name the measures or datasets/);
  assert.throws(() => plan("observations", { filters: { op: "or", content: [{ op: "=", content: { field: "measure_id", value: "m" } }, { op: "=", content: { field: "period", value: "1" } }] } }), /Name the measures/);
  assert.throws(() => plan("places", { filters: { op: "=", content: { field: "dataset_id", value: "d" } }, size: 10, from: 60000 }), /from can be at most/);
  assert.throws(() => plan("places", { filters: { op: "=", content: { field: "dataset_id", value: "d" } }, sort: ["attributes"] }), /Cannot sort/);
  assert.equal(plan("places", { filters: { op: "=", content: { field: "dataset_id", value: "d" } }, size: 5000 }).size, 1000);
  assert.ok(new QueryError("x") instanceof Error);
});

test("reviewed Commons records carry only loaded sources and paginate on a stable record id", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  db.exec(`
    INSERT INTO commons_sources VALUES('health-measures','cms-test','CMS','Publisher title','https://example.org/data',
      'https://example.org/rights','Publisher attribution','2026-12-02','r1',2,1);
    INSERT INTO commons_records VALUES
      ('health-measures:r1','health-measures','cms-test','facility:012345','facility','health-observation',
       '2025-01-01','2025-12-31','42101','reported','a','https://example.org/data','record a','{"value":0}'),
      ('health-measures:r2','health-measures','cms-test','facility:012345','facility','health-observation',
       '2025-01-01','2025-12-31','42101','unavailable','b','https://example.org/data','record b','{"value":null}');
  `);
  const get = (suffix: string) => worker.fetch(new Request("https://thevalleydesk.org/api/data/v1" + suffix), env, {});
  const source = await (await get("/record-sources")).json();
  assert.equal(source.sources[0].reuse_evidence_url, "https://example.org/rights");
  const page = await (await get("/records?subject_id=facility%3A012345&size=1")).json();
  assert.equal(page.next_after, "health-measures:r1");
  assert.deepEqual(page.records[0].fields, { value: 0 });
  assert.equal(page.sources[0].source_id, "cms-test");
  const next = await (await get("/records?subject_id=facility%3A012345&size=1&after=health-measures%3Ar1")).json();
  assert.equal(next.next_after, null);
  assert.deepEqual(next.records[0].fields, { value: null });
  const filtered = await (await get("/records?track=health-measures&county_fips=34015")).json();
  assert.deepEqual(filtered.records, []);
  const aligned = await get("/records?track=health-measures&county=Gloucester&county_fips=34015");
  assert.deepEqual((await aligned.json()).records, filtered.records);
  for (const suffix of [
    "/records?county=Philadelphia&county_fips=34015",
    "/records?county_fips=42101&county_fips=34015",
    "/records?county_fips=34015&county=Philadelphia",
    "/hospital-finances?county=Bucks&cms_county=42101",
    "/hospital-finances?cms_county=42101&cms_county=42017",
    "/hospital-prices?county=Bucks&county=Philadelphia",
  ]) {
    const denied = await get(suffix);
    assert.equal(denied.status, 400, suffix);
    assert.match(await denied.text(), /Conflicting county/);
  }
  const csv = await get("/records?source_id=cms-test&size=1&format=csv");
  assert.equal(csv.headers.get("x-next-after"), "health-measures:r1");
  assert.equal(csv.headers.get("x-data-notice"), "Publisher attribution");
  assert.match(await csv.text(), /health-measures:r1/);
  assert.equal((await get("/records?size=201")).status, 400);
  assert.equal((await get("/records?status=review")).status, 400);
  db.exec("UPDATE commons_sources SET active=0");
  const held = await get("/records?source_id=cms-test");
  assert.equal(held.headers.get("cache-control"), "no-store");
  assert.deepEqual((await held.json()).records, []);
  assert.deepEqual((await (await get("/record-sources")).json()).sources, []);
});

test("measure search distinguishes the city hepatitis labels and keeps text filters bounded", async () => {
  const { db, env } = commons();
  const city = JSON.parse(readFileSync("scripts/regional-data/commons/philadelphia-health-of-the-city.json", "utf8"));
  db.prepare(`INSERT INTO datasets VALUES(?, 'Philadelphia Health of the City', 'Philadelphia', 'https://example.org/city', NULL, 'City', '', 'observations', '2026-12-01', NULL, 0, 'r1')`).run(city.id);
  const insert = db.prepare(`INSERT INTO measures (id,dataset_id,label,topic,source_field,geo_types,n)
    VALUES (?, ?, ?, ?, ?, '["county"]', 0)`);
  for (const type of ["b", "c"]) {
    const field = `count_newly_reported_hepatitis_${type}_cases`;
    insert.run(type, city.id, city.labels[field], "Infections", field);
  }
  const diabetes = "age_adjusted_diabetes_composite_type_2_hospitalization_rate_per_10k";
  insert.run("t2", city.id, city.labels[diabetes], "Hospitalizations", diabetes);
  const search = async (q: string) => {
    const response = await worker.fetch(new Request("https://thevalleydesk.org/api/data/v1/measures?" + new URLSearchParams({ q })), env, {});
    assert.equal(response.status, 200);
    const { total, measures } = await response.json();
    assert.equal(total, measures.length);
    return measures.map((m: { id: string }) => m.id);
  };
  assert.deepEqual(await search("Hepatitis B"), ["b"]);
  assert.deepEqual(await search("Hepatitis C"), ["c"]);
  assert.deepEqual(await search("c"), ["c"]);
  assert.deepEqual(await search("hepat-C / infect city"), ["c"]);
  assert.deepEqual(await search("newly reported hepatitis cases infections city health B ignored"), ["b"]);
  assert.deepEqual(await search("type 2"), ["t2"]);
  assert.deepEqual(await search("type 1"), []);
  assert.deepEqual(await search("%"), []);
  assert.deepEqual(await search("__"), []);
  assert.equal((await search(" ")).length, 5);
});

test("the data API serves measures, observations, places, CSV and its mapping with notices and CORS", async () => {
  const { env } = commons();
  const get = (path: string, init?: RequestInit) => worker.fetch(new Request("https://thevalleydesk.org" + path, init), env, {});
  const index = await get("/api/data/v1");
  assert.equal(index.headers.get("access-control-allow-origin"), "*");
  assert.match(await index.text(), /Valley Data Commons/);
  assert.equal((await get("/api/data/v1/observations", { method: "OPTIONS" })).status, 204);
  const mapping = await (await get("/api/data/v1/_mapping")).json();
  assert.ok(mapping.observations.fields.measure_id && mapping.places.fields.category && mapping.operators.includes("in"));

  const measures = await (await get("/api/data/v1/measures?q=diabetes")).json();
  assert.equal(measures.total, 1);
  assert.deepEqual(measures.measures[0].geo_types, ["county"]);
  assert.equal((await (await get("/api/data/v1/measures?geo_type=tract")).json()).total, 0);

  const filters = JSON.stringify({ op: "and", content: [{ op: "=", content: { field: "measure_id", value: "cdc-swc5-untb/diabetes-ageadjprv" } }, { op: "in", content: { field: "county", value: ["Camden", "Philadelphia"] } }] });
  const result = await (await get("/api/data/v1/observations?" + new URLSearchParams({ filters, fields: "geo_name,period,value,low,high,suppressed,county", sort: "value:desc", facets: "county,period" }))).json();
  assert.equal(result.total, 3);
  assert.deepEqual(result.observations.map((o: { geo_name: string; value: number | null }) => [o.geo_name, o.value]), [["Philadelphia", 13.1], ["Camden", 9.9], ["Camden", null]]);
  assert.equal(result.observations[0].county, "Philadelphia");
  assert.deepEqual(result.facets.county, [{ key: "Camden", n: 2 }, { key: "Philadelphia", n: 1 }]);
  assert.equal(result.sources[0].notice, "Source: CDC. No endorsement.");

  const posted = await get("/api/data/v1/observations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filters: JSON.parse(filters), size: 1 }) });
  assert.equal((await posted.json()).observations.length, 1);
  const unanchored = await get("/api/data/v1/observations?" + new URLSearchParams({ filters: JSON.stringify({ op: "=", content: { field: "county", value: "Bucks" } }) }));
  assert.equal(unanchored.status, 400);
  assert.match((await unanchored.json()).message, /measure_id or dataset_id/);
  assert.equal((await get("/api/data/v1/observations?filters=%7Bnot-json")).status, 400);
  assert.equal((await get("/api/data/v1/datasets", { method: "POST" })).status, 405);

  const csv = await get("/api/data/v1/places?" + new URLSearchParams({ filters: JSON.stringify({ op: "=", content: { field: "dataset_id", value: "regional:pa-hospitals-2025" } }), fields: "name,county,attributes", format: "csv" }));
  assert.equal(csv.headers.get("content-type"), "text/csv; charset=utf-8");
  const body = await csv.text();
  assert.match(body, /^name,county,attributes,dataset_id\r\n/);
  assert.match(body, /'=cmd\(\) Clinic,Philadelphia/, "spreadsheet formulas are neutralized");
  assert.match(body, /Abington Hospital,Montgomery,"\{""Website"":""https:\/\/www.jeffersonhealth.org""\}"/);
  assert.match(csv.headers.get("x-data-notice")!, /Provided by PA DOH/);
  const geographies = await (await get("/api/data/v1/geographies?county=Camden")).json();
  assert.deepEqual(geographies.geographies.map((g: { id: string }) => g.id), ["county:34007"]);
  assert.equal((await get("/api/data/v1/nope")).status, 404);
  assert.equal((await worker.fetch(new Request("https://thevalleydesk.org/api/data/v1/datasets"), { DIRECTORY_PUBLIC_ENABLED: "true" }, {})).status, 503);
});

test("a measure page offers only the counties the measure has values for", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  const get = async (query: string) => (await worker.fetch(new Request("https://thevalleydesk.org/discover/data?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv" + query), env, {})).text();
  const offered = (page: string) => [...page.matchAll(/type="checkbox" name="county" value="([^"]+)"/g)].map((m) => m[1]);
  const held = (db.prepare("SELECT DISTINCT county_fips c FROM observations WHERE measure_id='cdc-swc5-untb/diabetes-ageadjprv'").all() as { c: string }[]).map((r) => r.c);
  const first = offered(await get(""));
  assert.ok(first.length > 1 && first.length < 9);
  assert.equal(first.length, held.length);
  db.exec("DELETE FROM observations WHERE measure_id='cdc-swc5-untb/diabetes-ageadjprv' AND county_fips<>'42101'");
  if (!held.includes("42101")) db.exec("INSERT INTO observations(measure_id,geo_id,period,value,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2023',12,'42101')");
  const city = await get("&comparison=observations");
  assert.deepEqual(offered(city), []);
  assert.match(city, /City of Philadelphia only/);
  // A county named in the address can still be seen and cleared.
  const asked = await get("&county=Camden");
  assert.match(asked, /name="county" value="Camden" checked/);
  assert.doesNotMatch(asked, /name="county" value="Bucks"/);
});

test("county names and codes select the same rows in pages, charts and downloads", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  const get = (path: string) => worker.fetch(new Request(new URL(path, "https://thevalleydesk.org")), env, {});
  const measure = "/discover/data?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv";
  const sites = "/discover/data?places=regional%3Apa-hospitals-2025";
  for (const [path, entity, code, name, total] of [
    [measure, "observations", "34007", "Camden", 2],
    [sites, "places", "42091", "Montgomery", 1],
  ] as const) {
    const page = await (await get(path + "&county=" + code)).text();
    assert.match(page, new RegExp(`name="county" value="${name}" checked`));
    const csv = (html: string) => html.match(/href="([^"]+)">Download CSV<\/a>/)![1]!.replaceAll("&amp;", "&");
    const json = page.match(/href="([^"]+)">JSON<\/a>/)![1]!.replaceAll("&amp;", "&");
    const result = await (await get(json)).json();
    assert.equal(result.total, total);
    assert.deepEqual(result[entity].map((r: { county_fips: string }) => r.county_fips), Array(total).fill(code));
    const rows = (await (await get(csv(page))).text()).trim().split("\r\n").slice(1);
    assert.equal(rows.length, total);
    assert.ok(rows.every(row => row.includes(name)));
    const duplicate = await (await get(path + "&county=+" + name.toLowerCase() + "+&county=" + code)).text();
    assert.equal(csv(duplicate), csv(page));
  }
  const mixed = await (await get(measure + "&comparison=counties&county=42017&county=philadelphia")).text();
  assert.match(mixed, /2022 · 2 of 2 counties reporting/);
  assert.match(await (await get("/discover/data?view=sites&county=camden")).text(), /Sites listed in Camden County/);
  for (const path of [measure, sites, "/discover/data?view=sites"]) {
    for (const county of ["NoSuchCounty", "34011", "34007&county=unknown", "constructor", ""]) {
      const response = await get(path + "&county=" + county);
      assert.equal(response.status, 400, path + " " + county);
      assert.match(await response.text(), /Unknown county/);
    }
  }
  for (const entity of ["observations", "places"] as const) {
    const filter = (value: number) => ({ op: "=", content: { field: "county", value } });
    assert.deepEqual(compile(entity, filter(34007)).args, ["34007"]);
    assert.throws(() => compile(entity, filter(34011)), /Unknown county/);
    assert.throws(() => compile(entity, filter(99999)), /Unknown county/);
  }
});

test("the explorer finds measures, shows values with their source notice, and lists sites", async () => {
  const { env } = commons();
  const text = async (path: string) => (await worker.fetch(new Request("https://thevalleydesk.org" + path), env, {})).text();
  const landing = await text("/discover/data?q=diabetes");
  assert.match(landing, /<nav class="commons-sections" aria-label="Data Commons"><a href="\/discover\/data" aria-current="location">Regional data<\/a>/);
  assert.match(landing, /<nav class="commons-tabs" aria-label="Regional data">[\s\S]*?view=measures" aria-current="page"/);
  assert.match(landing, /href="\/discover\/data\?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv">Diagnosed diabetes/);
  assert.match(landing, /view=hospital-index">Hospital care<\/a>/);
  const page = await text("/discover/data?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv&county=Camden&county=Philadelphia&sort=value");
  assert.match(page, /<h1>Diagnosed diabetes among adults \(Age-adjusted prevalence\)<\/h1>/);
  assert.match(page, /<th scope="row">Philadelphia<\/th><td>Philadelphia County, PA<\/td><td>2022<\/td><td class="num">13.1<\/td><td class="num">12–14.2<\/td>/);
  assert.match(page, /<td class="num">Suppressed<\/td>/);
  assert.match(page, /<svg viewBox="0 0 640 44" role="img"/);
  assert.match(page, /Source: CDC\. No endorsement\./);
  assert.match(page, /format=csv/);
  assert.match(page, /<option value="2023">2023<\/option>/);
  const sites = await text("/discover/data?places=regional%3Apa-hospitals-2025&county=Montgomery");
  assert.match(sites, /Abington Hospital/);
  assert.doesNotMatch(sites, /cmd\(\) Clinic/);
  assert.match(sites, /Provided by PA DOH\./);
  const none = await text("/discover/data?places=regional%3Apa-hospitals-2025&county=Bucks");
  assert.match(none, /<strong>0 sites in Bucks County<\/strong>/);
  assert.match(none, /No sites match these filters\./);
  assert.match(none, /Provided by PA DOH\./);
  assert.match(await text("/discover/data?measure=nope"), /not in the data commons/);
  const unavailable = await worker.fetch(new Request("https://thevalleydesk.org/discover/data"), { DIRECTORY_PUBLIC_ENABLED: "true" }, {});
  assert.equal(unavailable.status, 503);
});

test("the Commons nav carries readers from Hospitals to the regional tools and marks their location", async () => {
  const { env } = commons();
  const get = async (path: string) => {
    const response = await worker.fetch(new Request("https://thevalleydesk.org" + path), env, {});
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.doesNotMatch(page, /All tools/);
    return page;
  };
  const hospitals = await get("/discover/data?view=hospital-index");
  assert.match(hospitals, /view=hospital-index" aria-current="location">Hospital care<\/a>/);
  assert.match(hospitals, /<nav class="hospital-nav" aria-label="Hospital data">[\s\S]*?view=hospital-index" aria-current="page"/);

  const regionalEntry = /<a href="([^"]+)">Regional data<\/a>/.exec(hospitals)![1]!;
  const regional = await get(regionalEntry);
  assert.match(regional, /href="\/discover\/data" aria-current="location">Regional data<\/a>/);
  const sitesEntry = /<a href="([^"]+view=sites)">[\s\S]*?<\/svg>Service sites<\/a>/.exec(regional)![1]!;
  const sites = await get(sitesEntry);
  assert.match(sites, /href="\/discover\/data" aria-current="location">Regional data<\/a>/);
  assert.match(sites, /<nav class="commons-tabs" aria-label="Regional data">[\s\S]*?view=sites" aria-current="page"/);
});

test("the PLACES example returns both counties and historical values stay in their own release", async () => {
  const { db, env } = commons();
  db.exec(`
    INSERT INTO datasets VALUES('regional:cdc-fu4u-a9bh','PLACES County Data 2024 release','CDC','https://data.cdc.gov/d/fu4u-a9bh','Public Domain','Cite PLACES 2024','Source: CDC. 2024 release.','observations','2026-12-01','2025-09-11',1,'r2');
    INSERT INTO measures VALUES('cdc-fu4u-a9bh/diabetes-ageadjprv','regional:cdc-fu4u-a9bh','Diagnosed diabetes among adults (Age-adjusted prevalence)','%','Health Outcomes','DIABETES/AgeAdjPrv','["county"]','2022','2022',1);
    INSERT INTO measures VALUES('cdc-swc5-untb/sleep-ageadjprv','regional:cdc-swc5-untb','Short sleep duration among adults (Age-adjusted prevalence)','%','Health Risk Behaviors','SLEEP/AgeAdjPrv','["county"]','2022','2022',2);
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-fu4u-a9bh/diabetes-ageadjprv','county:42101','2022','','','','',14.4,13.1,15.8,0,'42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/sleep-ageadjprv','county:42017','2022','','','','',38.6,37,40.1,0,'42017');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/sleep-ageadjprv','county:34007','2022','','','','',40.8,39.1,42.3,0,'34007');
  `);
  const get = (path: string, init?: RequestInit) => worker.fetch(new Request("https://thevalleydesk.org" + path, init), env, {});
  const { example } = await (await get("/api/data/v1/_mapping")).json();
  const response = await get("/api/data/v1/observations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(example),
  });
  const values = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(values.observations.map((o: { geo_name: string; period: string }) => [o.geo_name, o.period]), [["Camden", "2022"], ["Bucks", "2022"]]);
  const index = await (await get("/discover/data?view=measures&dataset=regional%3Acdc-swc5-untb")).text();
  assert.match(index, /CDC PLACES 2025 coverage/);
  assert.match(await (await get("/discover/data")).text(), /cdc-swc5-untb\/sleep-ageadjprv/, "the API example");
  assert.match(index, /PLACES County Data 2024 release/);
  const empty = await (await get("/discover/data?measure=cdc-swc5-untb%2Fobesity-ageadjprv&county=Bucks")).text();
  assert.match(empty, /CDC PLACES 2025 coverage/);
  assert.match(empty, /No values match these filters/);
  const historical = await (await get("/api/data/v1/measures?q=diabetes&dataset_id=regional:cdc-fu4u-a9bh")).json();
  assert.deepEqual(historical.measures.map((m: { id: string }) => m.id), ["cdc-fu4u-a9bh/diabetes-ageadjprv"]);
});

test("a query with no rows still names the datasets it targeted, in JSON, the CSV header and MCP", async () => {
  const { db, env } = commons();
  db.exec("UPDATE datasets SET notice='Source: CDC. For Pennsylvania, the 2025 release carries over five 2022 BRFSS measures.' WHERE id='regional:cdc-swc5-untb'");
  const statements: string[] = [];
  const d1 = env.VALLEY_DATA_DB as { prepare(sql: string): unknown };
  const counted = { ...env, VALLEY_DATA_DB: { prepare: (sql: string) => { statements.push(sql); return d1.prepare(sql); } } };
  const get = (path: string) => worker.fetch(new Request("https://thevalleydesk.org" + path), counted, {});
  const observations = (filters: unknown, extra: Record<string, string> = {}) => get("/api/data/v1/observations?" + new URLSearchParams({ filters: JSON.stringify(filters), ...extra }));
  const obesity = { op: "=", content: { field: "measure_id", value: "cdc-swc5-untb/obesity-ageadjprv" } };

  const byMeasure = await (await observations({ op: "and", content: [obesity, { op: "=", content: { field: "county", value: "Bucks" } }] })).json();
  assert.equal(byMeasure.total, 0);
  assert.deepEqual(byMeasure.sources.map((s: { id: string }) => s.id), ["regional:cdc-swc5-untb"]);
  assert.match(byMeasure.sources[0].notice, /Pennsylvania/);
  assert.equal(byMeasure.sources[0].page, "/discover/regional-data/regional%3Acdc-swc5-untb");
  assert.equal(statements.filter((sql) => /FROM datasets/.test(sql)).length, 1, "one source lookup on the empty path");

  const byDataset = await (await observations({ op: "and", content: [{ op: "in", content: { field: "dataset_id", value: ["regional:cdc-swc5-untb"] } }, { op: "=", content: { field: "period", value: "1999" } }] })).json();
  assert.deepEqual(byDataset.sources.map((s: { id: string }) => s.id), ["regional:cdc-swc5-untb"]);
  const pastTheEnd = await (await observations({ op: "=", content: { field: "measure_id", value: "cdc-swc5-untb/diabetes-ageadjprv" } }, { from: "500" })).json();
  assert.equal(pastTheEnd.total, 4);
  assert.deepEqual(pastTheEnd.sources.map((s: { id: string }) => s.id), ["regional:cdc-swc5-untb"]);
  assert.deepEqual((await (await observations({ op: "=", content: { field: "measure_id", value: "nope" } })).json()).sources, []);

  const csv = await observations(obesity, { format: "csv", fields: "geo_name,period,value" });
  assert.equal(await csv.text(), "geo_name,period,value,dataset_id\r\n");
  assert.match(csv.headers.get("x-data-notice")!, /^regional:cdc-swc5-untb: Source: CDC\. For Pennsylvania/);

  const sites = await get("/api/data/v1/places?" + new URLSearchParams({ format: "csv", filters: JSON.stringify({ op: "and", content: [{ op: "=", content: { field: "dataset_id", value: "regional:pa-hospitals-2025" } }, { op: "=", content: { field: "county", value: "Mercer" } }] }) }));
  assert.match(sites.headers.get("x-data-notice")!, /Provided by PA DOH/);

  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const call = async (name: string, args: Record<string, unknown>) => (await (await worker.fetch(new Request("https://thevalleydesk.org/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: meta } }) }), env, {})).json()).result;
  const values = await call("query_data", { measure_id: "cdc-swc5-untb/obesity-ageadjprv", counties: "Bucks" });
  assert.deepEqual(values.structuredContent.observations, []);
  assert.match(values.structuredContent.sources[0].notice, /Pennsylvania/);
  const none = await call("query_places", { dataset_id: "regional:pa-hospitals-2025", counties: "Mercer" });
  assert.equal(none.structuredContent.sources[0].id, "regional:pa-hospitals-2025");
  const tools = await call("query_data", { measure_id: "cdc-swc5-untb/diabetes-ageadjprv" });
  assert.equal(tools.isError, false);
});

test("PLACES pages name the CDC release and the BRFSS survey year, list the newer release first, and keep the coverage note for empty selections", async () => {
  const { db, env } = commons();
  db.exec(`
    UPDATE datasets SET title='PLACES County Data, 2025 release' WHERE id='regional:cdc-swc5-untb';
    INSERT INTO datasets VALUES('regional:cdc-fu4u-a9bh','PLACES County Data 2024 release','CDC','https://data.cdc.gov/d/fu4u-a9bh','Public Domain','Cite PLACES 2024','Source: CDC. 2024 release.','observations','2026-12-01','2025-09-11',1,'r2');
    INSERT INTO datasets VALUES('regional:acs-2024-poverty','Poverty','Census','https://example.org/p',NULL,'Cite ACS','Source: Census.','observations','2026-12-01',NULL,1,'r1');
    INSERT INTO measures VALUES('cdc-fu4u-a9bh/diabetes-ageadjprv','regional:cdc-fu4u-a9bh','Diagnosed diabetes among adults (Age-adjusted prevalence)','%','Health Outcomes','DIABETES/AgeAdjPrv','["county"]','2022','2022',1);
    INSERT INTO measures VALUES('acs-2024-poverty/below','regional:acs-2024-poverty','People below poverty','people','Income','B17001_002E','["county"]','2020-2024','2020-2024',1);
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-fu4u-a9bh/diabetes-ageadjprv','county:42101','2022','','','','',14.4,13.1,15.8,0,'42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('acs-2024-poverty/below','county:42101','2020-2024','','','','',300000,NULL,NULL,0,'42101');
  `);
  const get = (path: string) => worker.fetch(new Request("https://thevalleydesk.org" + path), env, {});
  const text = async (path: string) => (await get(path)).text();

  const found = await (await get("/api/data/v1/measures?q=diabetes")).json();
  assert.deepEqual(found.measures.map((m: { id: string }) => m.id), ["cdc-swc5-untb/diabetes-ageadjprv", "cdc-fu4u-a9bh/diabetes-ageadjprv"]);
  const listed = (await (await get("/api/data/v1/datasets")).json()).datasets.map((d: { id: string }) => d.id);
  assert.deepEqual(listed, ["regional:pa-hospitals-2025", "regional:cdc-swc5-untb", "regional:cdc-fu4u-a9bh", "regional:acs-2024-poverty"]);
  const landing = await text("/discover/data?q=diabetes");
  const groups = (page: string) => [...page.matchAll(/<section class="catalog-source">([\s\S]*?)<\/section>/g)].map((m) => m[1]);
  const [newer, older] = groups(landing);
  assert.match(newer, /<h3>PLACES County Data, 2025 release<\/h3>/);
  assert.match(newer, /measure=cdc-swc5-untb%2Fdiabetes[\s\S]*?BRFSS survey year<\/span>2022 to 2023[\s\S]*?Geography<\/span>3 counties[\s\S]*?Unit<\/span>%[\s\S]*?Rows<\/span>4/);
  assert.match(older, /<h3>PLACES County Data 2024 release<\/h3>/);
  assert.match(older, /measure=cdc-fu4u-a9bh%2Fdiabetes[\s\S]*?BRFSS survey year<\/span>2022[\s\S]*?Geography<\/span>1 county[\s\S]*?Unit<\/span>%[\s\S]*?Rows<\/span>1/);
  db.exec("UPDATE datasets SET title='PLACES county' WHERE id='regional:cdc-swc5-untb'");
  assert.match(await text("/discover/data?q=diabetes"), /<h3>PLACES county<\/h3><p class="catalog-credit"><span>CDC<\/span>\s*<span>CDC release 2025<\/span>/);
  const [poverty] = groups(await text("/discover/data?q=poverty"));
  assert.match(poverty, /<h3>Poverty<\/h3>/);
  assert.match(poverty, /Period<\/span>2020-2024[\s\S]*?Geography<\/span>1 county[\s\S]*?Unit<\/span>people[\s\S]*?Rows<\/span>1/);

  const current = await text("/discover/data?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv");
  assert.match(current, /<strong>CDC release 2025 · BRFSS survey year 2022\/2023\.<\/strong> The year beside each value is the BRFSS survey year, not the CDC release year\. CSV and JSON give it as <code>period<\/code>; <code>dataset_id<\/code> \(regional:cdc-swc5-untb\) identifies the release\./);
  assert.match(current, /<th scope="col">Survey year<\/th>/);
  assert.match(current, /<label>Survey year <select name="period">/);
  assert.match(current, /Health outcomes \(publisher: Health Outcomes\) · BRFSS survey year 2022 to 2023 · 4 values/);
  assert.doesNotMatch(current, /CDC PLACES 2025 coverage/);
  assert.match(await text("/discover/data?measure=cdc-fu4u-a9bh%2Fdiabetes-ageadjprv"), /<strong>CDC release 2024 · BRFSS survey year 2022\.<\/strong>/);
  const other = await text("/discover/data?measure=acs-2024-poverty%2Fbelow");
  assert.match(other, /<th scope="col">Period<\/th>/);
  assert.doesNotMatch(other, /CDC release|Survey year/);

  const pastTheEnd = await text("/discover/data?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv&page=9");
  assert.match(pastTheEnd, /No rows on this page.*href="\?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv">Return to first page/);
  assert.doesNotMatch(pastTheEnd, /No values match these filters/);
  assert.doesNotMatch(pastTheEnd, /CDC PLACES 2025 coverage/);
  assert.match(pastTheEnd, /Source: CDC\. No endorsement\./, "the source notice stays on an out-of-range page");
  const empty = await text("/discover/data?measure=cdc-swc5-untb%2Fobesity-ageadjprv&page=9");
  assert.match(empty, /CDC PLACES 2025 coverage/);
  assert.match(empty, /<strong>CDC release 2025 · BRFSS survey year 2023\.<\/strong>/);
  assert.match(empty, /Source: CDC\. No endorsement\./);
});

test("the reviewed PLACES records say which BRFSS years each state's values use and which release a dataset is", () => {
  const seed = JSON.parse(readFileSync("scripts/regional-data/seed.json", "utf8")) as { id: string; how_to_use: { caveats: string[] } }[];
  for (const id of ["regional:cdc-swc5-untb", "regional:cdc-cwsq-ngmh", "regional:cdc-eav7-hnsx"]) {
    const caveats = seed.find((r) => r.id === id)!.how_to_use.caveats.join(" ");
    assert.match(caveats, /2023 or 2022 BRFSS survey data/);
    assert.match(caveats, /New Jersey values use the 2023 BRFSS/);
    assert.match(caveats, /Pennsylvania estimates based on the 2023 BRFSS were unavailable/);
  }
  for (const [slug, release] of [["swc5-untb", "2025"], ["cwsq-ngmh", "2025"], ["eav7-hnsx", "2025"], ["fu4u-a9bh", "2024"], ["ai6z-tcin", "2024"]])
    assert.match(JSON.parse(readFileSync(`scripts/regional-data/commons/cdc-${slug}.json`, "utf8")).notice, new RegExp(`period is its BRFSS survey year; this dataset_id is the CDC ${release} release\\.$`));
  assert.match(readFileSync("ops/regional-commons.md", "utf8"), new RegExp(`${Object.keys(commonsDatasets).length} datasets are included`));
});

test("MCP lists and runs the data tools only where the data database is bound", async () => {
  const { db, env } = commons();
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const rpc = async (environment: Record<string, unknown>, method: string, params: Record<string, unknown> = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method };
    if (params.name) headers["mcp-name"] = String(params.name);
    const response = await worker.fetch(new Request("https://thevalleydesk.org/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }) }), environment, {});
    return (await response.json()).result;
  };
  const names = (await rpc(env, "tools/list")).tools.map((t: { name: string }) => t.name);
  const tools = (await rpc(env, "tools/list")).tools as { name: string; inputSchema: { properties: { measure_id?: { description: string } } } }[];
  assert.match(tools.find((t) => t.name === "query_data")!.inputSchema.properties.measure_id!.description, /cdc-swc5-untb\/sleep-ageadjprv/, "the example measure has values in both states");
  assert.ok(["find_measures", "query_data", "query_places", "find_record_sources", "query_records"].every((n) => names.includes(n)));
  assert.ok(!(await rpc({ DIRECTORY_PUBLIC_ENABLED: "true" }, "tools/list")).tools.some((t: { name: string }) => t.name === "query_data"));
  const found = await rpc(env, "tools/call", { name: "find_measures", arguments: { query: "diabetes" } });
  assert.equal(found.structuredContent.measures[0].id, "cdc-swc5-untb/diabetes-ageadjprv");
  const values = await rpc(env, "tools/call", { name: "query_data", arguments: { measure_id: "cdc-swc5-untb/diabetes-ageadjprv", counties: "Bucks, Philadelphia County", sort: "value" } });
  assert.equal(values.isError, false);
  assert.deepEqual(values.structuredContent.observations.map((o: { geo_name: string }) => o.geo_name), ["Philadelphia", "Bucks"]);
  assert.match(values.structuredContent.sources[0].notice, /No endorsement/);
  assert.match(values.structuredContent.url, /\/discover\/data\?measure=/);
  const bad = await rpc(env, "tools/call", { name: "query_data", arguments: { measure_id: "x", counties: "Allegheny" } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /counties must be names/);
  const sites = await rpc(env, "tools/call", { name: "query_places", arguments: { dataset_id: "regional:pa-hospitals-2025", counties: "Montgomery" } });
  assert.equal(sites.structuredContent.places[0].name, "Abington Hospital");
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  db.exec(`INSERT INTO commons_sources VALUES('hospital-quality','stars','CMS','Overall stars','https://example.org/data','https://example.org/reuse','CMS','2026-12-02','r1',7,1)`);
  const insert = db.prepare("INSERT INTO commons_records VALUES(?, 'hospital-quality','stars','facility:123456','facility','score',NULL,NULL,'42101','reported',?,'https://example.org/data','row',?)");
  for (let i = 0; i < 7; i++) insert.run("rating" + i, String(i), JSON.stringify({ measure_id: "OVERALL", value: 3, label: "x".repeat(10000) }));
  const sources = await rpc(env, "tools/call", { name: "find_record_sources", arguments: { query: "hospital stars" } });
  assert.equal(sources.structuredContent.sources[0].source_id, "stars");
  const readRecords = async (args: Record<string, unknown>) => (await rpc(env, "tools/call", { name: "query_records", arguments: { source_id: "stars", ...args } })).structuredContent;
  const firstPage = await readRecords({ county_fips: "42101" });
  assert.ok(firstPage.records.length < 7);
  assert.equal(firstPage.next_after, firstPage.records.at(-1).id);
  const secondPage = await readRecords({ county_fips: "42101", after: firstPage.next_after });
  assert.deepEqual([...firstPage.records, ...secondPage.records].map((r: { id: string }) => r.id), Array.from({ length: 7 }, (_, i) => "rating" + i));
  assert.equal(secondPage.next_after, null);
  assert.equal((await readRecords({ county_fips: "34015" })).records.length, 0);
  assert.equal((await readRecords({ measure_id: "OTHER" })).records.length, 0);
  assert.equal((await readRecords({ measure_id: "OVERALL", size: 1 })).records.length, 1);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await readRecords({})).records.length, 0);
  assert.equal((await rpc(env, "tools/call", { name: "find_record_sources" })).structuredContent.total, 0);
});

test("the Worker's list of loaded datasets matches the reviewed mappings", () => {
  const included = Object.fromEntries(readdirSync("scripts/regional-data/commons").filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(`scripts/regional-data/commons/${f}`, "utf8"))).filter((m) => m.include).map((m) => [m.id, m.kind]));
  assert.deepEqual(commonsDatasets, included);
});

test("hospital filings are filterable by EIN and link to the loaded IRS provenance", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  const dataset = "regional:irs-990-hospital-filings";
  const measure = "irs-990-hospital-filings/financial-assistance";
  const chop = "202511269349301781";
  const cooper = "202503219349324655";
  db.exec(`
    INSERT INTO datasets VALUES('${dataset}','IRS Form 990 and Schedule H','IRS','https://www.irs.gov/',NULL,'Cite IRS','County is the reviewed mailing county.','observations','2026-12-01',NULL,2,'r1');
    INSERT INTO measures VALUES('${measure}','${dataset}','Schedule H financial assistance','USD','Hospital community benefits','financial-assistance','["filing-organization"]','2023-07-01','2024-12-31',2);
    INSERT INTO measures VALUES('irs-990-hospital-filings/total-revenue','${dataset}','Form 990 total revenue','USD','Nonprofit finances','IRS990/CYTotalRevenueAmt','["filing-organization"]','2023-07-01/2024-06-30','2024-01-01/2024-12-31',2);
    INSERT INTO geographies VALUES
      ('filing-organization:231352166','filing-organization','231352166','CHOP','42101'),
      ('filing-organization:210634462','filing-organization','210634462','The Cooper Health System','34007');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
      ('${measure}','filing-organization:231352166','2023-07-01/2024-06-30','','','','${chop}',7485010,NULL,NULL,0,'42101'),
      ('${measure}','filing-organization:210634462','2024-01-01/2024-12-31','','','','${cooper}',41484501,NULL,NULL,0,'34007');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) SELECT 'irs-990-hospital-filings/total-revenue',geo_id,period,sex,race,age,other,NULL,NULL,NULL,suppressed,county_fips FROM observations WHERE measure_id='${measure}';
  `);
  const get = (path: string) => worker.fetch(new Request("https://thevalleydesk.org" + path), env, {});
  const params = new URLSearchParams({
    filters: JSON.stringify({ op: "and", content: [
      { op: "=", content: { field: "measure_id", value: measure } },
      { op: "=", content: { field: "geo_id", value: "filing-organization:231352166" } },
    ] }),
    fields: "geo_code,period,other,value",
  });
  const { observations, total } = await (await get("/api/data/v1/observations?" + params)).json();
  assert.equal(total, 1);
  assert.deepEqual(observations, [{ geo_code: "231352166", period: "2023-07-01/2024-06-30", other: chop, value: 7485010, dataset_id: dataset }]);
  assert.match(await (await get("/api/data/v1/observations?format=csv&" + params)).text(), new RegExp(chop + ",7485010"));
  const page = await (await get("/discover/data?" + new URLSearchParams({ measure, geo_id: "filing-organization:231352166" }))).text();
  assert.match(page, /Filing organization <select name="geo_id">/);
  assert.match(page, /Mailing county/);
  assert.match(page, new RegExp(`/api/data/v1/irs-990/filings\\?object_id=${chop}`));
  assert.doesNotMatch(page, new RegExp(`/api/data/v1/irs-990/filings\\?object_id=${cooper}`));
  const { filings } = await (await get("/api/data/v1/irs-990/filings?object_id=" + cooper)).json();
  assert.equal(filings.length, 1);
  assert.equal(filings[0].ein, "210634462");
  assert.match(filings[0].archive, /2025_TEOS_XML_11A\.zip$/);
  assert.match(filings[0].member, new RegExp(cooper + "_public\\.xml$"));
  assert.match(filings[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(filings[0].values, undefined);
  assert.equal(filings[0].schedule_h_present, true);
  assert.deepEqual(await (await get("/api/data/v1/irs-990/filings?fiscal_end_year=2010")).json(), { filings: [], reviewed_facility_counties: reviewedCounties });
  assert.equal((await get("/api/data/v1/irs-990/filings?fiscal_end_year=bad")).status, 400);
  assert.deepEqual(await (await get("/api/data/v1/irs-990/filings?object_id=200000000000000000")).json(), { filings: [], reviewed_facility_counties: reviewedCounties });
  assert.match(page, /· 2023-07-01 to 2024-12-31 ·/);
  assert.match(page, /<th scope="col">IRS return<\/th><th scope="col" class="num">Organization total \(IRS return\)<\/th>/);
  assert.equal((await get("/api/data/v1/irs-990/filings?object_id=invalid")).status, 400);
  db.exec(`
    INSERT INTO geographies VALUES('filing-organization:210635001','filing-organization','210635001','Virtua Our Lady of Lourdes Hospital, Inc.','34005');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('irs-990-hospital-filings/total-revenue','filing-organization:210635001','2019-07-01/2019-12-31','','','','pdf-2022030819703689',162268248,NULL,NULL,0,'34005');
  `);
  const historical = await (await get("/api/data/v1/irs-990/filings?return_id=pdf-2022030819703689&fiscal_end_year=2019")).json();
  assert.equal(historical.filings.length, 1);
  assert.equal(historical.filings[0].object_id, null);
  assert.equal(historical.filings[0].source_format, "pdf");
  assert.deepEqual(historical.filings[0].verified_lines["total-revenue"], { page: 1, line: "Form 990 Part I line 12 CY" });
  const year = { op: "and", content: [{ op: "=", content: { field: "measure_id", value: "irs-990-hospital-filings/total-revenue" } }, { op: "=", content: { field: "fiscal_end_year", value: "2019" } }] };
  const results = await (await get("/api/data/v1/observations?" + new URLSearchParams({ filters: JSON.stringify(year) }))).json();
  assert.deepEqual(results.observations.map((r: { value: number }) => r.value), [162268248]);
});

test("Gloucester facility coverage selects filers without changing their mailing county or duplicating amounts", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  const measure = "irs-990-hospital-filings/total-community-benefits";
  db.exec(`
    INSERT INTO datasets VALUES('regional:irs-990-hospital-filings','IRS Form 990 and Schedule H','IRS','https://www.irs.gov/',NULL,'Cite IRS','Filing-organization amounts.','observations','2026-12-01',NULL,3,'r1');
    INSERT INTO measures VALUES('${measure}','regional:irs-990-hospital-filings','Total community benefits','USD','Hospital community benefits','total-community-benefits','["filing-organization"]','2023-07-01','2024-12-31',3);
    INSERT INTO measures VALUES('irs-990-hospital-filings/total-revenue','regional:irs-990-hospital-filings','Form 990 total revenue','USD','Nonprofit finances','IRS990/CYTotalRevenueAmt','["filing-organization"]','2023-07-01/2024-06-30','2024-01-01/2024-12-31',3);
    INSERT INTO geographies VALUES
      ('filing-organization:221773439','filing-organization','221773439','Kennedy University Hospital, Inc.','42101'),
      ('filing-organization:210634484','filing-organization','210634484','Inspira Medical Centers, Inc.','34011'),
      ('filing-organization:231352166','filing-organization','231352166','CHOP','42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
      ('${measure}','filing-organization:221773439','2023-07-01/2024-06-30','','','','202521349349308057',69232025,NULL,NULL,0,'42101'),
      ('${measure}','filing-organization:210634484','2024-01-01/2024-12-31','','','','202523189349306272',176111982,NULL,NULL,0,'34011'),
      ('${measure}','filing-organization:231352166','2023-07-01/2024-06-30','','','','202511269349301781',549843476,NULL,NULL,0,'42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) SELECT 'irs-990-hospital-filings/total-revenue',geo_id,period,sex,race,age,other,NULL,NULL,NULL,suppressed,county_fips FROM observations WHERE measure_id='${measure}';
  `);
  const get = (path: string) => worker.fetch(new Request("https://thevalleydesk.org" + path), env, {});
  const { filings, reviewed_facility_counties } = await (await get("/api/data/v1/irs-990/filings?facility_county=Gloucester&fiscal_end_year=2024")).json();
  assert.deepEqual(reviewed_facility_counties, reviewedCounties);
  assert.deepEqual((await (await get("/api/data/v1/irs-990/filings?facility_county=34015&fiscal_end_year=2024")).json()).filings, filings);
  assert.deepEqual(filings.map((f: { ein: string; county_fips: string }) => [f.ein, f.county_fips]), [["210634484", "34011"], ["221773439", "42101"]]);
  assert.deepEqual(filings[0].facilities.map((f: { section: string; name: string }) => [f.section, f.name]), [
    ["A", "Inspira Medical Center Mullica Hill"], ["D", "Inspira Health Center Woodbury"],
  ]);
  assert.equal(filings[1].facilities[0].state_license, "10802");
  // A county nobody has reviewed is not a county with no filers: Cooper and Kennedy have hospitals in Camden.
  const unreviewed = await get("/api/data/v1/irs-990/filings?facility_county=Camden");
  assert.equal(unreviewed.status, 400);
  const detail = await unreviewed.json();
  assert.equal(detail.error, "facility_county_not_reviewed");
  assert.equal(detail.filings, undefined);
  assert.match(detail.message, /have not been reviewed for Camden County.+Reviewed facility counties: Burlington, Gloucester, Mercer, Bucks, Chester, Delaware, Montgomery, Philadelphia\./);
  assert.deepEqual(detail.facility_county, { fips: "34007", name: "Camden" });
  assert.deepEqual(detail.reviewed_facility_counties, reviewedCounties);
  const outside = await get("/api/data/v1/irs-990/filings?facility_county=Cumberland");
  assert.equal(outside.status, 400);
  assert.equal((await outside.json()).error, "invalid_query");
  const page = await (await get("/discover/data?" + new URLSearchParams({ measure, facility_county: "34015" }))).text();
  // The explorer takes the county's name as the API does, and offers only reviewed counties.
  const byName = await (await get("/discover/data?" + new URLSearchParams({ measure, facility_county: "Gloucester" }))).text();
  assert.equal(byName.replaceAll("facility_county=Gloucester", "facility_county=34015"), page);
  assert.deepEqual([...page.matchAll(/<select name="facility_county"[^>]*>(.*?)<\/select>/g)].map((m) => [...m[1]!.matchAll(/<option value="(\d+)"/g)].map((o) => o[1])), [["34005", "34015", "34021", "42017", "42029", "42045", "42091", "42101"]]);
  assert.match(page, /id="facility-county-note">[^<]*lists a reviewed facility in this county\. Mailing county can differ\. Amounts cover the whole filing organization\. Reviewed counties: Burlington, Gloucester, Mercer, Bucks, Chester, Delaware, Montgomery, Philadelphia\./);
  assert.match(page, /<th scope="col">Reviewed facility in Gloucester County<\/th>/);
  assert.match(page, /Inspira Medical Centers, Inc\.<\/th><td>Cumberland County, NJ<\/td><td>Inspira Medical Center Mullica Hill, Mullica Hill<br>Inspira Health Center Woodbury, Woodbury<\/td>/);
  assert.match(page, /Kennedy University Hospital, Inc\.<\/th><td>Philadelphia County, PA<\/td><td>Jefferson Washington Township Hospital, Turnersville<\/td>/);
  const all = await (await get("/discover/data?" + new URLSearchParams({ measure }))).text();
  assert.doesNotMatch(all, /Reviewed facility in/);
  const camden = await get("/discover/data?" + new URLSearchParams({ measure, facility_county: "Camden" }));
  assert.equal(camden.status, 200);
  const camdenPage = await camden.text();
  assert.match(camdenPage, /<p class="data-notice" role="status">Facility links have not been reviewed for Camden County/);
  assert.doesNotMatch(camdenPage, /No values match|<table class="data-table"/);
  assert.equal((await get("/discover/data?" + new URLSearchParams({ measure, facility_county: "Atlantis" }))).status, 400);

  // Mailing county: every county the facet returns filters this dataset, by name and by FIPS code.
  const byCounty = async (value: string, id = measure) => get("/api/data/v1/observations?" + new URLSearchParams({ facets: "county", fields: "geo_code,county",
    filters: JSON.stringify({ op: "and", content: [{ op: "=", content: { field: "measure_id", value: id } }, ...(value ? [{ op: "=", content: { field: "county", value } }] : [])] }) }));
  const facet = (await (await byCounty("")).json()).facets.county as { key: string }[];
  assert.deepEqual(facet.map((f) => f.key), ["Philadelphia", "Cumberland"]);
  for (const value of ["Cumberland", "cumberland", "34011"]) {
    const response = await byCounty(value);
    assert.equal(response.status, 200, value);
    assert.deepEqual((await response.json()).observations, [{ geo_code: "210634484", county: "Cumberland", county_fips: "34011", dataset_id: "regional:irs-990-hospital-filings" }]);
  }
  const byDataset = { op: "and", content: [{ op: "in", content: { field: "dataset_id", value: ["regional:irs-990-hospital-filings"] } }, { op: "in", content: { field: "county", value: ["34011", "Philadelphia"] } }] };
  assert.equal((await (await get("/api/data/v1/observations?filters=" + encodeURIComponent(JSON.stringify(byDataset)))).json()).observations.length, (await (await byCounty("")).json()).total * 2); // the fixture loads two measures over the same three filings
  // Other datasets keep the nine counties, alone or beside the IRS dataset.
  assert.equal((await byCounty("Cumberland", "cdc-swc5-untb/diabetes-ageadjprv")).status, 400);
  assert.throws(() => compile("observations", { op: "and", content: [{ op: "in", content: { field: "dataset_id", value: ["regional:irs-990-hospital-filings", "regional:cdc-swc5-untb"] } }, { op: "=", content: { field: "county", value: "Cumberland" } }] }), /Unknown county "Cumberland"/);
  assert.throws(() => compile("observations", { op: "=", content: { field: "county", value: "34011" } }), /Unknown county/);
  assert.throws(() => compile("places", { op: "and", content: [{ op: "=", content: { field: "dataset_id", value: "regional:pa-hospitals-2025" } }, { op: "=", content: { field: "county", value: "Cumberland" } }] }), /Unknown county/);
  assert.match(all, /<input type="checkbox" name="county" value="Cumberland">/);
  const mailed = await (await get("/discover/data?" + new URLSearchParams({ measure, county: "Cumberland" }))).text();
  const mailedByCode = await (await get("/discover/data?" + new URLSearchParams({ measure, county: "34011" }))).text();
  assert.match(mailedByCode, /name="county" value="Cumberland" checked/);
  assert.match(mailedByCode, /<h2>Observations<\/h2><span>1 value<\/span>/);
  assert.match(mailed, /<h2>Observations<\/h2><span>1 value<\/span>/);
  assert.match(mailed, /Inspira Medical Centers, Inc\.<\/th><td>Cumberland County, NJ<\/td>/);
  assert.doesNotMatch(await (await get("/discover/data?measure=cdc-swc5-untb%2Fdiabetes-ageadjprv")).text(), /value="Cumberland"/);
  for (const filing of JSON.parse(readFileSync("scripts/regional-data/irs-990/filings.json", "utf8")) as { county_fips: string | null }[])
    if (filing.county_fips) assert.doesNotThrow(() => compile("observations", { op: "and", content: [{ op: "=", content: { field: "measure_id", value: measure } }, { op: "=", content: { field: "county", value: filing.county_fips } }] }));
  assert.match(page, /<option value="34015" selected>Gloucester<\/option>/);
  assert.match(page, /<h2>Observations<\/h2><span>2 values<\/span>/);
  assert.match(page, /Inspira Medical Centers, Inc\.<\/th><td>Cumberland County, NJ<\/td>/);
  assert.match(page, /Kennedy University Hospital, Inc\.<\/th><td>Philadelphia County, PA<\/td>/);
  assert.doesNotMatch(page, /object_id=202511269349301781/);
});

test("GET and POST flag only facets with more than 50 groups", async t => {
  const { db, env } = commons();
  t.after(() => db.close());
  const url = "https://thevalleydesk.org/api/data/v1/observations";
  const filters = { op: "=", content: { field: "measure_id", value: "cdc-swc5-untb/obesity-ageadjprv" } };
  const insert = db.prepare("INSERT INTO observations(measure_id,geo_id,period,county_fips) VALUES(?,'county:34007',?,'34007')");
  const periods = Array.from({ length: 50 }, (_, i) => String(1950 + i));
  for (const period of periods) insert.run(filters.content.value, period);
  for (const count of [50, 51]) {
    if (count === 51) insert.run(filters.content.value, "2000");
    for (const request of [
      new Request(url + "?" + new URLSearchParams({ filters: JSON.stringify(filters), facets: "period,county", size: "1" })),
      new Request(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ filters, facets: ["period", "county"], size: 1 }) }),
    ]) {
      const result = await (await worker.fetch(request, env, {})).json();
      assert.equal(result.total, count);
      assert.deepEqual(result.facets.period, periods.map(key => ({ key, n: 1 })));
      assert.deepEqual(result.facets.county, [{ key: "Camden", n: count }]);
      assert.deepEqual(result.facets_truncated, count === 51 ? ["period"] : undefined);
      assert.equal(result.facets_skipped, undefined);
      assert.equal(result.total_is_lower_bound, undefined);
    }
  }
});

test("wide queries stop counting at 10,000, skip facets, and count without joins when they can", async () => {
  const { db, env } = commons();
  const insert = db.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/obesity-ageadjprv',?,'2023','','','','',?,NULL,NULL,0,?)");
  db.exec("BEGIN");
  for (let i = 0; i < 10050; i++) {
    const county = i % 2 ? "42101" : "34007";
    db.prepare("INSERT OR IGNORE INTO geographies VALUES(?, 'tract', ?, ?, ?)").run(`tract:${county}${String(i).padStart(6, "0")}`, `${county}${String(i).padStart(6, "0")}`, `Tract ${i}`, county);
    insert.run(`tract:${county}${String(i).padStart(6, "0")}`, i, county);
  }
  db.exec("COMMIT");
  const measure = { op: "=", content: { field: "measure_id", value: "cdc-swc5-untb/obesity-ageadjprv" } };
  const lean = plan("observations", { filters: measure, facets: ["county", "geo_type"] });
  assert.doesNotMatch(lean.count.sql, /JOIN/);
  assert.doesNotMatch(lean.facets[0]!.sql, /JOIN/);
  assert.match(lean.facets[1]!.sql, /JOIN geographies/, "a geography facet still needs the join");
  assert.match(plan("observations", { filters: { op: "and", content: [measure, { op: "=", content: { field: "geo_type", value: "tract" } }] } }).count.sql, /JOIN/);
  const get = async (filters: unknown) => (await worker.fetch(new Request("https://thevalleydesk.org/api/data/v1/observations?" + new URLSearchParams({ filters: JSON.stringify(filters), facets: "county", size: "1" })), env, {})).json();
  const wide = await get(measure);
  assert.equal(wide.total, 10000);
  assert.equal(wide.total_is_lower_bound, true);
  assert.equal(wide.facets, undefined);
  assert.equal(wide.facets_truncated, undefined);
  assert.match(wide.facets_skipped, /10,000 or fewer/);
  const narrow = await get({ op: "and", content: [measure, { op: "<", content: { field: "value", value: 100 } }] });
  assert.equal(narrow.total, 100);
  assert.deepEqual(narrow.facets.county, [{ key: "Camden", n: 50 }, { key: "Philadelphia", n: 50 }]);
});

test("the explorer charts signed values around zero, including an all-negative county selection", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  db.exec(`
    INSERT INTO datasets VALUES('regional:dvrpc-chstp-priority-score','CHSTP Priority Score','DVRPC','https://example.org/chstp',NULL,'Cite DVRPC','Source: DVRPC.','observations','2026-12-01',NULL,4,'r1');
    INSERT INTO measures VALUES('dvrpc-chstp-priority-score/eta-score','regional:dvrpc-chstp-priority-score','eta_score: access gap × transit access need rank','score','Transit accessibility','eta_score','["block-group"]','2024','2024',4);
    INSERT INTO geographies VALUES
      ('block-group:421010001011','block-group','421010001011','Block group 1, tract 000101','42101'),
      ('block-group:421010001012','block-group','421010001012','Block group 2, tract 000101','42101'),
      ('block-group:340057001021','block-group','340057001021','Block group 1, tract 700102','34005'),
      ('block-group:340057001031','block-group','340057001031','Block group 1, tract 700103','34005');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
      ('dvrpc-chstp-priority-score/eta-score','block-group:421010001011','2024','','','','',-6,NULL,NULL,0,'42101'),
      ('dvrpc-chstp-priority-score/eta-score','block-group:421010001012','2024','','','','',-9,NULL,NULL,0,'42101'),
      ('dvrpc-chstp-priority-score/eta-score','block-group:340057001021','2024','','','','',0,NULL,NULL,0,'34005'),
      ('dvrpc-chstp-priority-score/eta-score','block-group:340057001031','2024','','','','',8,NULL,NULL,0,'34005');
  `);
  const measure = "dvrpc-chstp-priority-score%2Feta-score";
  const get = async (county: string) => {
    const response = await worker.fetch(new Request(`https://thevalleydesk.org/discover/data?measure=${measure}&sort=value${county}`), env, {});
    assert.equal(response.status, 200);
    const body = await response.text();
    const [, zeroPosition] = body.match(/<line x1="([^"]+)" [^>]+class="chart-zero"/) ?? [];
    assert.ok(zeroPosition);
    const bars = [...body.matchAll(/<rect x="([^"]+)" y="[^"]+" width="([^"]+)" height="12" class="chart-bar"/g)];
    return { zero: Number(zeroPosition), bars: bars.map(([, start, width]) => [Number(start), Number(width)]) };
  };
  const mixed = await get("");
  assert.equal(mixed.bars.length, 4);
  assert.equal(mixed.bars[0]![0], mixed.zero);
  assert.ok(mixed.bars[0]![1]! > 1);
  assert.deepEqual(mixed.bars[1], [mixed.zero, 1]);
  assert.ok(mixed.bars[2]![0]! < mixed.zero);
  assert.ok(mixed.bars[3]![0]! < mixed.bars[2]![0]!);

  const negative = await get("&county=Philadelphia");
  assert.equal(negative.bars.length, 2);
  for (const [start, width] of negative.bars) {
    assert.ok(Math.abs(start! + width! - negative.zero) < 1e-6);
  }
});

test("CMS cost-report values are labelled as facility figures with their report record number", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  const measure = "cms-hospital-cost-report-2024/net-patient-revenue";
  db.exec(`
    INSERT INTO datasets VALUES('regional:cms-hospital-cost-report-2024','Hospital Provider Cost Report','CMS','https://data.cms.gov/',NULL,'Cite CMS','Source: CMS.','observations','2026-12-01',NULL,2,'r1');
    INSERT INTO measures VALUES('${measure}','regional:cms-hospital-cost-report-2024','Net Patient Revenue','USD','Hospital finances','Net Patient Revenue','["facility"]','2023-07-01','2024-12-31',2);
    INSERT INTO geographies VALUES('facility:390111','facility','390111','Hospital A','42101'),('facility:310014','facility','310014','Hospital B','34007');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
      ('${measure}','facility:390111','2023-07-01/2024-06-30','','','','827301',8131937980,NULL,NULL,0,'42101'),
      ('${measure}','facility:310014','2024-01-01/2024-12-31','','','','830122',2550029191,NULL,NULL,0,'34007');
  `);
  const page = await (await worker.fetch(new Request("https://thevalleydesk.org/discover/data?measure=" + encodeURIComponent(measure)), env, {})).text();
  assert.match(page, /<th scope="col">Hospital<\/th><th scope="col">County<\/th><th scope="col">Period<\/th><th scope="col">CMS report record number<\/th><th scope="col" class="num">Facility value \(CMS cost report\)<\/th>/);
  assert.match(page, /<label>CMS report record number <select name="other">/);
  assert.match(page, /<td>827301<\/td><td class="num">8,131,937,980<\/td>/);
  assert.doesNotMatch(page, />Group<|Other group|Organization total|irs-990\/filings/);
  assert.match(page, /· 2023-07-01 to 2024-12-31 ·/);
});

test("the chart keeps long value labels and organization names inside its frame", async (t) => {
  const { db, env } = commons();
  t.after(() => db.close());
  const long = "Presbyterian Medical Center of the University of Pennsylvania Health System";
  db.exec(`
    INSERT INTO datasets VALUES('regional:x-finance','Finance','X','https://example.org/x',NULL,'Cite X','Source: X.','observations','2026-12-01',NULL,6,'r1');
    INSERT INTO measures VALUES('x-finance/net','regional:x-finance','Net income','USD','Hospital finances','net','["facility"]','2023-07-01','2024-06-30',6);
    INSERT INTO geographies VALUES
      ('facility:1','facility','1','${long}','42101'),
      ('facility:2','facility','2','Hospital B','34007'),
      ('facility:3','facility','3','Hospital C','42017');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
      ('x-finance/net','facility:1','2023-07-01/2024-06-30','','','','p',8131937980,NULL,NULL,0,'42101'),
      ('x-finance/net','facility:2','2023-07-01/2024-06-30','','','','p',176111982,NULL,NULL,0,'34007'),
      ('x-finance/net','facility:3','2023-07-01/2024-06-30','','','','p',1234,NULL,NULL,0,'42017'),
      ('x-finance/net','facility:1','2023-07-01/2024-06-30','','','','n',-8131937980,NULL,NULL,0,'42101'),
      ('x-finance/net','facility:2','2023-07-01/2024-06-30','','','','n',-176111982,NULL,NULL,0,'34007'),
      ('x-finance/net','facility:3','2023-07-01/2024-06-30','','','','n',-12,NULL,NULL,0,'42017');
  `);
  // An 11px digit is at most about 6.6px wide and a comma about 3.5px; label text averages about 5.3px a character.
  const digits = (text: string) => [...text].reduce((w, c) => w + (c === "," ? 3.5 : 6.6), 0);
  const draw = async (other: string) => {
    const body = await (await worker.fetch(new Request(`https://thevalleydesk.org/discover/data?measure=x-finance%2Fnet&sort=value${other && "&other=" + other}`), env, {})).text();
    const [, width] = body.match(/<svg viewBox="0 0 (\d+) \d+" role="img"/) ?? [];
    const rows = [...body.matchAll(/<g><title>([^<]*)<\/title><text x="([^"]+)" y="[^"]+" text-anchor="end">([^<]*)<\/text><rect x="([^"]+)" y="[^"]+" width="([^"]+)" height="12" class="chart-bar"\/><text x="([^"]+)" y="[^"]+" text-anchor="(start|end)">([^<]*)<\/text><\/g>/g)]
      .map(([, title, labelEnd, label, barStart, barWidth, valueX, anchor, value]) => ({ title: title!, labelEnd: Number(labelEnd), label: label!, barStart: Number(barStart), barEnd: Number(barStart) + Number(barWidth), valueX: Number(valueX), anchor, value: value! }));
    for (const row of rows) {
      const [left, right] = row.anchor === "start" ? [row.valueX, row.valueX + digits(row.value)] : [row.valueX - digits(row.value), row.valueX];
      assert.ok(right <= Number(width), `${row.value} ends at ${right} of ${width}`);
      assert.ok(left >= row.labelEnd, `${row.value} starts at ${left}, over the row label ending at ${row.labelEnd}`);
      assert.ok(row.anchor === "start" ? left >= row.barEnd : right <= row.barStart, `${row.value} sits beside its bar`);
      assert.ok(row.labelEnd - row.label.length * 5.5 >= 0, `"${row.label}" fits left of ${row.labelEnd}`);
      assert.ok(row.barEnd - row.barStart >= 1 && row.barStart >= row.labelEnd);
    }
    return { width: Number(width), rows, plot: Math.max(...rows.map((r) => r.barEnd)) - Math.min(...rows.map((r) => r.barStart)) };
  };
  const positive = await draw("p");
  assert.equal(positive.width, 640);
  assert.deepEqual(positive.rows.map((r) => [r.value, r.anchor]), [["8,131,937,980", "start"], ["176,111,982", "start"], ["1,234", "start"]]);
  assert.ok(positive.plot >= 150);
  // The full name, county and fiscal period stay available to hover and assistive technology when the row label is cut.
  assert.equal(positive.rows[0]!.title, `${long}, Philadelphia · 2023-07-01/2024-06-30: 8,131,937,980 USD`);
  assert.match(positive.rows[0]!.label, /^Presbyterian Medical Center of the Univers.*…$/);
  assert.ok(positive.rows[0]!.label.length > 34);
  assert.equal(positive.rows[1]!.label, "Hospital B, Camden · 2023-07-01/2024-06-30");
  const negative = await draw("n");
  assert.deepEqual(negative.rows.map((r) => [r.value, r.anchor]), [["-12", "end"], ["-176,111,982", "end"], ["-8,131,937,980", "end"]]);
  assert.ok(negative.plot >= 150);
  const mixed = await draw("");
  assert.equal(mixed.rows.length, 6);
  assert.deepEqual([mixed.rows[0]!.value, mixed.rows[5]!.value], ["8,131,937,980", "-8,131,937,980"]);
  assert.ok(mixed.plot >= 150);
  assert.equal(mixed.rows[0]!.barStart, mixed.rows[5]!.barEnd, "bars meet at the zero baseline");
});
