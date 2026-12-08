import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { commonsVersion, serveCommonsApi, type CommonsDb } from "../src/data/commons";
import { explorerCatalog, explorerData, explorerSubject, explorerView } from "../src/data/commons-explorer";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  const measure = db.prepare("INSERT INTO measures VALUES(?,?,?,?,?,?,?,NULL,NULL,9)");
  measure.run("county-health-rankings-2025/v060", "regional:county-health-rankings-2025", "Diabetes Prevalence", "", "County health", "v060", '["county"]');
  measure.run("county-health-rankings-2025/v063", "regional:county-health-rankings-2025", "Median Household Income", "", "County health", "v063", '["county"]');
  measure.run("cdc-fu4u-a9bh/sleep-ageadjprv", "regional:cdc-fu4u-a9bh", "Short sleep duration among adults (Age-adjusted prevalence)", "%", "Health Risk Behaviors", "sleep", '["county"]');
  measure.run("cdc-fu4u-a9bh/sleep-crdprv", "regional:cdc-fu4u-a9bh", "Short sleep duration among adults (Crude prevalence)", "%", "Health Risk Behaviors", "sleep", '["county"]');
  measure.run("cdc-fu4u-a9bh/isolation-ageadjprv", "regional:cdc-fu4u-a9bh", "Feeling socially isolated among adults (Age-adjusted prevalence)", "%", "Health-Related Social Needs", "isolation", '["county"]');
  measure.run("acs-2024-poverty/total", "regional:acs-2024-poverty", "Total <script>", "estimate", "American Community Survey", "B17001_001E", '["county","tract"]');
  measure.run("county-health-rankings-2025/tract-only", "regional:county-health-rankings-2025", "Tract only", "", "County health", "x", '["tract"]');
  const value = db.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,value,suppressed,county_fips) VALUES(?,?,?,?,?,?,?)");
  const counties = ["42017", "42029", "42045", "42091", "42101"];
  counties.forEach((fips, i) => {
    value.run("county-health-rankings-2025/v060", "county:" + fips, "", "", 0.08 + i / 100, 0, fips);
    value.run("cdc-fu4u-a9bh/sleep-ageadjprv", "county:" + fips, "2022", "", 30 + i, 0, fips);
    value.run("cdc-fu4u-a9bh/sleep-ageadjprv", "county:" + fips, "2022", "Female", 99, 0, fips);
    value.run("cdc-fu4u-a9bh/sleep-crdprv", "county:" + fips, "2022", "", 31 + i, 0, fips);
    value.run("cdc-fu4u-a9bh/isolation-ageadjprv", "county:" + fips, "2022", "", i < 2 ? 12 + i : null, i < 2 ? 0 : 1, fips);
  });
  // A tract value, and a county with too few neighbours to compare, stay out.
  value.run("county-health-rankings-2025/v060", "tract:42101000100", "", "", 0.5, 0, "42101");
  value.run("county-health-rankings-2025/v063", "county:42101", "", "", 60196, 0, "42101");
  db.exec("INSERT INTO datasets VALUES('regional:county-health-rankings-2025','CHR','UW','https://example.org',NULL,'c','', 'observations','2026-12-01',NULL,9,'r1')");
  const d1: CommonsDb = { prepare(sql) {
    const all = async <T>(...args: unknown[]) => ({ results: db.prepare(sql).all(...args as never[]) as T[] });
    return { all, bind: (...args) => ({ all: <T>() => all<T>(...args) }) };
  } };
  return { d1, db };
}

test("explorer subjects group measures by what they describe, not by publisher", () => {
  assert.equal(explorerSubject("Drug Overdose Deaths"), "injury");
  assert.equal(explorerSubject("Mental Health Providers"), "mental");
  assert.equal(explorerSubject("Primary Care Physicians"), "care");
  assert.equal(explorerSubject("Median Household Income"), "money");
  assert.equal(explorerSubject("% Rural"), "people");
  assert.equal(explorerSubject("Life Expectancy"), "outcomes");
  assert.equal(explorerSubject("Binge drinking among adults", "Health Risk Behaviors"), "behaviors");
  assert.equal(explorerSubject("Feeling socially isolated among adults", "Health-Related Social Needs"), "money");
  assert.equal(explorerSubject("Lack of social and emotional support among adults", "Health-Related Social Needs"), "mental");
});

test("the explorer catalog carries unstratified county values for measures at least three counties report", async () => {
  const measures = await explorerCatalog(fixture().d1);
  assert.deepEqual(measures.map((m) => m.id).sort(), ["cdc-fu4u-a9bh/sleep-ageadjprv", "county-health-rankings-2025/v060"]);
  const sleep = measures.find((m) => m.id === "cdc-fu4u-a9bh/sleep-ageadjprv")!;
  assert.equal(sleep.label, "Short sleep duration among adults");
  assert.equal(sleep.subject, "behaviors");
  assert.equal(sleep.href, "/discover/data?measure=cdc-fu4u-a9bh%2Fsleep-ageadjprv");
  assert.deepEqual(sleep.periods, { "2022": { "42017": 30, "42029": 31, "42045": 32, "42091": 33, "42101": 34 } });
  const diabetes = measures.find((m) => m.id === "county-health-rankings-2025/v060")!;
  assert.deepEqual(Object.keys(diabetes.periods[""]!).sort(), ["42017", "42029", "42045", "42091", "42101"]);
  assert.deepEqual((await explorerData(fixture().d1)).subjects.map((s) => s.id), ["outcomes", "behaviors"]);
});

test("the explorer page is a shell that reads no data and names a fallback without scripts", () => {
  const view = explorerView("/api/data/v1", "n0nce");
  assert.equal(view.status, 200);
  const payload = view.content.match(/<script type="application\/json" id="commons-explorer-data" nonce="n0nce">(.*?)<\/script>/s)![1]!;
  assert.doesNotMatch(payload, /</);
  const data = JSON.parse(payload);
  assert.equal(data.api, "/api/data/v1");
  assert.equal(data.counties.length, 9);
  assert.match(view.content, /<link rel="preload" as="fetch" href="\/api\/data\/v1\/explorer" crossorigin="anonymous">/);
  assert.match(view.content, /<noscript>.*view=measures.*view=comparisons/s);
  for (const chart of ["rank", "relate", "time", "profile", "grid"]) assert.match(view.content, new RegExp(`data-chart="${chart}"`));
});

test("explorer data is served from the edge cache until a dataset or reviewed source changes", async () => {
  const { d1, db } = fixture();
  const kept = new Map<string, Response>();
  let reads = 0;
  const counting: CommonsDb = { prepare(sql) { if (/FROM measures m JOIN observations/.test(sql)) reads++; return d1.prepare(sql); } };
  const cache = { store: { match: async (key: Request) => kept.get(key.url)?.clone(), put: async (key: Request, response: Response) => { kept.set(key.url, response); } } };
  const get = () => serveCommonsApi(new Request("https://example.org/api/data/v1/explorer"), { VALLEY_DATA_DB: counting, CF_VERSION_METADATA: { id: "build-1" } }, "https://example.org", cache);
  const first = await get();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).measures.length, 2);
  const second = await get();
  assert.equal(second.headers.get("x-directory-cache"), "hit");
  assert.equal(second.headers.get("cache-control"), "no-store", "browsers do not keep reviewed-record values");
  assert.equal((await second.json()).measures.length, 2);
  for (const init of [{ url: "?x=1" }, { url: "?anything=else&more=2" }, { url: "", method: "HEAD" }]) {
    const varied = await serveCommonsApi(new Request("https://example.org/api/data/v1/explorer" + init.url, { method: init.method ?? "GET" }), { VALLEY_DATA_DB: counting, CF_VERSION_METADATA: { id: "build-1" } }, "https://example.org", cache);
    assert.equal(varied.headers.get("x-directory-cache"), "hit");
  }
  assert.equal(kept.size, 1, "a varied address stores no second copy");
  assert.equal(reads, 1, "repeat and varied requests read no observations");
  const before = await commonsVersion(d1, "build-1");
  db.exec("UPDATE datasets SET revision='r2'");
  assert.notEqual(await commonsVersion(d1, "build-1"), before);
  assert.equal((await get()).headers.get("x-directory-cache"), null);
  assert.equal(reads, 2);
  db.exec("INSERT INTO commons_sources VALUES('health-measures','x','CMS','t','https://example.org','https://example.org',NULL,'2026-12-02','r1',1,1)");
  const withSource = await commonsVersion(d1, "build-1");
  db.exec("UPDATE commons_sources SET active=0");
  assert.notEqual(await commonsVersion(d1, "build-1"), withSource, "a withdrawn source changes the version");
});
