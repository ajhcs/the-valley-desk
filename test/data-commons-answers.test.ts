import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsPage } from "../src/data/commons";
import { displayUnit } from "../src/data/commons-units";
import { serveDirectorySearch } from "../src/ingest/public-directory-search";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  sql.exec(`
    INSERT INTO geographies VALUES('county:34007','county','34007','Camden','34007');
    INSERT INTO geographies VALUES('tract:34007000100','tract','34007000100','Tract 1','34007');
    INSERT INTO geographies VALUES('facility:390111','facility','390111','Example Medical Center','42101');
  `);
  const addDataset = sql.prepare("INSERT INTO datasets VALUES(?,?,'Publisher','https://example.com/','','Citation',?,'observations','2026-12-01',NULL,1,'r1')");
  const addMeasure = sql.prepare("INSERT INTO measures VALUES(?,?,?,?,'Health',?,?,?,?,1)");
  const addRow = sql.prepare("INSERT INTO observations VALUES(?,?,?,'','','',?,?,?,?,0,?)");
  const chr = "county-health-rankings-2025";
  addDataset.run("regional:" + chr, "2025 County Health Rankings National Data", "CHR credit");
  addMeasure.run(chr + "/v060", "regional:" + chr, "Diabetes Prevalence", "", "v060", '["county"]', null, null);
  addRow.run(chr + "/v060", "county:34007", "", "", 0.101, 0.088, 0.115, "34007");
  for (const [name, year, geography] of [
    ["cdc-swc5-untb", "2025", "county"], ["cdc-fu4u-a9bh", "2024", "county"], ["cdc-cwsq-ngmh", "2025", "tract"],
  ] as const) {
    addDataset.run("regional:" + name, "PLACES " + geography + " " + year + " release", "CDC credit " + year);
    const period = year === "2025" ? "2023" : "2022";
    for (const [code, adjustment] of [["ageadjprv", "Age-adjusted"], ["crdprv", "Crude"]]) {
      const id = name + "/diabetes-" + code;
      addMeasure.run(id, "regional:" + name, "Diagnosed diabetes among adults (" + adjustment + " prevalence)", "%", code, JSON.stringify([geography]), period, period);
      addRow.run(id, geography === "county" ? "county:34007" : "tract:34007000100", period, "", 9.9, 8.6, 11.3, "34007");
    }
  }
  const cms = "cms-hospital-cost-report-2022";
  addDataset.run("regional:" + cms, "CMS 2022 release", "CMS notice");
  addMeasure.run(cms + "/net-patient-revenue", "regional:" + cms, "Net Patient Revenue", "USD", "Net Patient Revenue", '["facility"]', null, null);
  addRow.run(cms + "/net-patient-revenue", "facility:390111", "2022-07-01/2023-06-30", "793539", 3364264152, null, null, "42101");
  const db = { prepare(query: string) {
    const select = <T>(args: unknown[]) => Promise.resolve({ results: sql.prepare(query).all(...args as never[]) as T[] });
    return { all: <T>() => select<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => select<T>(args) }) };
  } };
  const origin = "https://example.org";
  const nav = { publications: true, studies: true, commons: true };
  const detail = async (measure: string, filters: Record<string, string> = {}) => {
    const req = new Request(origin + "/discover/data?" + new URLSearchParams({ measure, ...filters }));
    const response = await serveCommonsPage(req, { VALLEY_DATA_DB: db }, origin, undefined, nav);
    assert.equal(response.status, 200);
    return response.text();
  };
  const ask = async (q: string) => {
    const response = await serveDirectorySearch(new Request(origin + "/discover/search?" + new URLSearchParams({ q })), db, origin, undefined, nav);
    assert.equal(response.status, 200);
    return response.text();
  };
  return { sql, ask, detail };
}

test("search groups PLACES releases by geography and adjustment before paging and previews only exact county matches", async (t) => {
  const { sql, ask } = fixture();
  t.after(() => sql.close());
  const page = await ask("Diabetes in Camden County");
  assert.match(page, /County measures[\s\S]*10\.1%[\s\S]*Age-adjusted · 2023 survey · 2025 release[\s\S]*Earlier release[\s\S]*Age-adjusted · 2022 survey · 2024 release[\s\S]*Crude · 2023 survey · 2025 release[\s\S]*Census tract measures/);
  assert.match(page, /CHR credit/);
  assert.match(page, /CDC credit 2025/);
  assert.match(page, /Search the original wording/);
  assert.doesNotMatch(page, /Next measures/);
  assert.equal(page.match(/<strong>9\.9%<\/strong>/g)?.length, 4);
  sql.exec("INSERT INTO observations VALUES('county-health-rankings-2025/v060','county:34007','','Female','','','',0.909,NULL,NULL,0,'34007')");
  assert.doesNotMatch(await ask("Diabetes in Camden County"), /10\.1%|90\.9%/);
});

test("a single estimate keeps source values, intervals, credit, period and exports distinct", async (t) => {
  const { sql, detail } = fixture();
  t.after(() => sql.close());
  const page = await detail("county-health-rankings-2025/v060", { county: "Camden" });
  assert.match(page, /Camden County[\s\S]*10\.1%[\s\S]*8\.8%–11\.5%[\s\S]*Period not stated · 2025 release[\s\S]*0\.101/);
  assert.match(page, /Download CSV[\s\S]*JSON[\s\S]*CHR credit[\s\S]*Show raw observation[\s\S]*0\.088–0\.115[\s\S]*same query through the API/);
  const cdc = await detail("cdc-swc5-untb/diabetes-ageadjprv", { county: "Camden" });
  assert.match(cdc, /9\.9%[\s\S]*8\.6%–11\.3%[\s\S]*Age-adjusted · 2023 survey · 2025 release/);
  assert.deepEqual(displayUnit("county-health-rankings-2025/v147", ""), { unit: "years", factor: 1 });
  assert.deepEqual(displayUnit("county-health-rankings-2025/v060", "%"), { unit: "%", factor: 1 });
  assert.deepEqual(displayUnit("county-health-rankings-2025/v004", ""), { unit: "", factor: 1 });
  assert.deepEqual(displayUnit("other/v060", ""), { unit: "", factor: 1 });
});

test("a suppressed value and its confidence limits are hidden in summaries and search", async (t) => {
  const { sql, ask, detail } = fixture();
  t.after(() => sql.close());
  sql.exec("UPDATE observations SET suppressed=1 WHERE measure_id='county-health-rankings-2025/v060'");
  for (const page of [await ask("Diabetes in Camden"), await detail("county-health-rankings-2025/v060")]) {
    assert.match(page, /Suppressed/);
    assert.doesNotMatch(page, /10\.1%|8\.8%|11\.5%|0\.101|0\.088|0\.115/);
  }
});

test("facility details lead with the exact amount and fiscal period and preserve the comparison only", async (t) => {
  const { sql, detail } = fixture();
  t.after(() => sql.close());
  const page = await detail("cms-hospital-cost-report-2022/net-patient-revenue", {
    geo_id: "facility:390111", period: "2022-07-01/2023-06-30", other: "793539",
    from_finances: "cms_metric=net-patient-revenue&cms_county=42101&cms_rows=all&unwanted=unsafe",
  });
  assert.match(page, /href="\/discover\/data\?view=finances&amp;cms_metric=net-patient-revenue&amp;cms_county=42101&amp;cms_rows=all#facilities">Back to comparison/);
  assert.match(page, /Example Medical Center[\s\S]*\$3,364,264,152[\s\S]*Fiscal period 2022-07-01 to 2023-06-30[\s\S]*CMS notice[\s\S]*793539/);
  assert.match(page, /\$3,364,264,152[\s\S]*aria-label="Hospital data"[\s\S]*view=hospital-index&amp;county=42101/);
  assert.match(page, /desk-hospitals\.css/);
});

test("an empty county search keeps the original words and offers editing, a profile, and two examples", async (t) => {
  const { sql, ask } = fixture();
  t.after(() => sql.close());
  const page = await ask("zzzz in Camden County");
  assert.match(page, /value="zzzz in Camden County"/);
  assert.match(page, /href="#directory-search">Edit search[\s\S]*\/discover\/county\/camden[\s\S]*Diabetes in Camden County[\s\S]*Clinical trials about asthma/);
});
