import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { cmsMetrics } from "../src/data/commons-finance";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  sql.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  const slug = "net-income-from-service-to-patients";
  const addDataset = sql.prepare("INSERT INTO datasets VALUES(?,?,?,'https://data.cms.gov/','',?,'CMS notice','observations','2026-12-01',NULL,1,'r1')");
  const addMeasure = sql.prepare(`INSERT INTO measures VALUES(?,?,?,'USD','Hospital finances','Net Income from Service to Patients','["facility"]',NULL,NULL,1)`);
  const addGeo = sql.prepare("INSERT INTO geographies VALUES(?,'facility',?,?,?)");
  const addValue = sql.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES(?,?,?,'','','',?,?,NULL,NULL,?,?)");
  for (const year of ["2022", "2024"]) {
    const name = `cms-hospital-cost-report-${year}`;
    addDataset.run("regional:" + name, "Cost report " + year, "CMS", "CMS " + year);
    addMeasure.run(name + "/" + slug, "regional:" + name, "Net income from service to patients");
  }
  const value = (year: string, ccn: string, id: string, amount: number | null, county: string, suppressed = 0) =>
    addValue.run(`cms-hospital-cost-report-${year}/${slug}`, `facility:${ccn}`, `${year}-07-01/${Number(year) + 1}-06-30`, id, amount, suppressed, county);
  for (let n = 1; n <= 8; n++) addGeo.run("facility:00" + n, "00" + n, "Hospital " + n, n < 8 ? "42101" : "34015");
  value("2022", "001", "h1-a", 200, "42101");
  value("2024", "001", "h1-b", 100, "42101");
  value("2024", "002", "h2-a", 999_999, "42101");
  value("2024", "002", "h2-b", 800_000, "42101");
  value("2024", "003", "h3-a", null, "42101");
  value("2024", "004", "h4-a", 0, "42101");
  value("2024", "005", "h5-a", -5, "42101");
  value("2024", "006", "h6-a", 123_456, "42101", 1);
  value("2022", "007", "h7-a", 11, "42101");
  value("2024", "008", "h8-a", 321, "34015");
  const db = { prepare(query: string) {
    const select = <T>(args: unknown[]) => Promise.resolve({ results: sql.prepare(query).all(...args as never[]) as T[] });
    return { all: <T>() => select<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => select<T>(args) }) };
  } };
  const get = (params: string) => serveCommonsPage(new Request("https://example.org/discover/data?view=finances&cms_metric=" + slug + params), { VALLEY_DATA_DB: db }, "https://example.org");
  const counts = async (params: string) => {
    const response = await serveCommonsApi(new Request("https://example.org/api/data/v1/hospital-finances?cms_metric=" + slug + params), { VALLEY_DATA_DB: db }, "https://example.org");
    assert.equal(response.status, 200);
    const data = await response.json() as { facilities: number; providers_with_value: number };
    return [data.facilities, data.providers_with_value];
  };
  return { sql, get, counts, addDataset, addMeasure, value };
}

test("three-file cohorts require reported values from one fiscal report per release and comparable periods for change", async (t) => {
  const { sql, get, counts, addDataset, addMeasure, value } = fixture();
  t.after(() => sql.close());
  assert.equal((await get("&cms_cohort=invalid")).status, 400);
  assert.deepEqual(await counts("&cms_cohort=reported"), [0, 0]);
  const metric = "net-income-from-service-to-patients";
  const middle = "cms-hospital-cost-report-2023";
  addDataset.run("regional:" + middle, "2023", "CMS", "CMS 2023");
  addMeasure.run(middle + "/" + metric, "regional:" + middle, "Net income");
  value("2023", "001", "h1-mid", 0, "42101");
  assert.deepEqual(await counts("&cms_cohort=reported"), [1, 1]);
  assert.deepEqual(await counts("&cms_cohort=complete"), [0, 0]);
  for (const year of [2022, 2023, 2024]) {
    const dataset = "cms-hospital-cost-report-" + year;
    for (const [key, label] of cmsMetrics) {
      if (key === metric) continue;
      addMeasure.run(dataset + "/" + key, "regional:" + dataset, label);
      sql.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) SELECT ?,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips FROM observations WHERE geo_id='facility:001' AND measure_id=?")
        .run(dataset + "/" + key, dataset + "/" + metric);
    }
  }
  assert.deepEqual(await counts("&cms_cohort=complete"), [1, 1]);
  assert.match(await (await get("&cms_cohort=complete")).text(), /2022–24 change -\$100/);
  sql.exec("UPDATE observations SET other='split' WHERE measure_id='cms-hospital-cost-report-2023/total-assets'");
  assert.deepEqual(await counts("&cms_cohort=complete"), [0, 0]);
  sql.exec("UPDATE observations SET other='h1-mid',suppressed=1 WHERE other='split'");
  assert.deepEqual(await counts("&cms_cohort=complete"), [0, 0]);
  sql.exec("UPDATE observations SET period='2023-08-01/2024-07-31' WHERE other='h1-mid'");
  assert.match(await (await get("&cms_cohort=reported")).text(), /Fiscal periods overlap or have a gap/);
});

test("cost report comparisons keep release years, CCNs and separate reports, including missing and suppressed amounts", async (t) => {
  const { sql, get, counts } = fixture();
  t.after(() => sql.close());
  const response = await get("&cms_rows=all");
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /8 reporting providers .*6 with a reported amount/);
  assert.deepEqual(await counts(""), [8, 6]);
  assert.deepEqual(await counts("&cms_county=42101"), [7, 5]);
  assert.deepEqual(await counts("&cms_county=34015"), [1, 1]);
  const matrix = page.match(/<table class="finance-matrix"[\s\S]*?<\/table>/)![0];
  assert.match(matrix, /2022 file/);
  assert.doesNotMatch(matrix, /2023 file/);
  assert.match(matrix, /2024 file/);
  const names = [...matrix.matchAll(/<th scope="row">Hospital (\d)/g)].map((m) => m[1]);
  assert.deepEqual(names.slice(0, 4), ["8", "1", "4", "5"]);
  assert.match(matrix, /CCN 001 · Philadelphia/);
  assert.match(matrix, /period=2024-07-01%2F2025-06-30&amp;other=h2-a/);
  assert.match(matrix, /other=h2-b/);
  assert.match(matrix, /\$999,999/);
  assert.match(matrix, />Not reported<\/a>/);
  assert.match(matrix, />No report<\/span>/);
  assert.match(matrix, />Suppressed<\/a>/);
  assert.doesNotMatch(matrix, /123,456/);
  assert.match(matrix, />\$0<\/a>/);
  assert.match(matrix, /class="finance-amount negative"/);
  assert.match(page, /CMS notice/);
  assert.doesNotMatch(page, /Latest-year revenue, all filers/);
});

test("finance filters and display limits are shareable and preserve a no-results selection", async (t) => {
  const { sql, get } = fixture();
  t.after(() => sql.close());
  const regional = await (await get("")).text();
  assert.match(regional, /Show all 8 providers/);
  assert.match(regional, /<details class="finance-source"><summary>Source files and reporting periods<\/summary>[\s\S]*?Bars share one dollar scale\.[\s\S]*?CMS notice[\s\S]*?<\/details>/);
  const county = await (await get("&cms_county=34015")).text();
  assert.match(county, /Gloucester County, NJ · Net income from service to patients/);
  assert.match(county, /from_finances=cms_metric%3Dnet-income-from-service-to-patients%26cms_county%3D34015/);
  assert.match(county, /All filing organizations<\/strong> · The facility county filter applies only to CMS cost reports/);
  assert.match(await (await get("&cms_rows=all")).text(), /from_finances=cms_metric%3Dnet-income-from-service-to-patients%26cms_rows%3Dall/);
  assert.match(county, /1 reporting provider \(CCN\) · 1 with a reported amount/);
  assert.match(county, /<th scope="row">Hospital 8/);
  assert.doesNotMatch(county, /<th scope="row">Hospital 1/);
  assert.match(await (await get("&cms_county=42017")).text(), /No facility reports match/);
  assert.equal((await get("&cms_county=bad")).status, 400);
});

test("filer timelines show gaps and both fiscal periods when two end in one year", async (t) => {
  const { sql, get } = fixture();
  t.after(() => sql.close());
  const add = sql.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('irs-990-hospital-filings/total-revenue','filing-organization:210635001',?,'','','',?,?,NULL,NULL,0,'34007')");
  add.run("2012-01-01/2012-12-31", "201303199349303680", 10);
  add.run("2013-07-01/2014-06-30", "201511349349305081", 11);
  add.run("2018-07-01/2019-06-30", "202001959349304065", 12);
  add.run("2019-07-01/2019-12-31", "pdf-2022030819703689", 13);
  const page = await (await get("&filer=210635001")).text();
  assert.match(page, /data-tip="2013\nRevenue: not reported"/);
  assert.match(page, /data-tip="Jun 2019\nRevenue: \$12"/);
  assert.match(page, /data-tip="Dec 2019\nRevenue: \$13"/);
});

test("a restated opening balance or a twofold jump is marked on the return, with the filer's reason or none", async (t) => {
  const { sql, get } = fixture();
  t.after(() => sql.close());
  const chester = await (await get("&filer=230469150")).text();
  assert.match(chester, /Opening assets restated: \$413,944,360 at Jun 2023, reopened at \$548,163,514\. The filer says certain prior-year balances were restated to match the current presentation\./);
  const kennedy = await (await get("&filer=221773439")).text();
  assert.match(kennedy, /Charity care and Medicaid together fell from \$36\.4M to \$13\.6M \(0\.38×\) since Jun 2021\. Filer gives no reason/);
  const capital = await (await get("&filer=223548695")).text();
  assert.match(capital, /Charity care and Medicaid together fell from \$40\.8M to \$19\.9M \(0\.49×\) since Dec 2013\. The filer says New Jersey expanded Medicaid in January 2014/);
  // The lines a page uses are described in plain words.
  assert.match(chester, /<summary>What each line counts<\/summary>[\s\S]*Unreimbursed Medicaid<\/th><td>Schedule H Part I<\/td><td>What it cost to treat Medicaid patients beyond what Medicaid paid\./);
});

test("the University of Pennsylvania's whole-university return is never shown as a hospital's or Penn Medicine's", async (t) => {
  const { sql, get } = fixture();
  t.after(() => sql.close());
  const hub = await (await get("")).text();
  assert.match(hub, /filer=231352685">University of Pennsylvania<\/a><span class="muted"> EIN 231352685<\/span><small><strong class="identity-flag">Whole university, including its hospital<\/strong><\/small>/);
  assert.doesNotMatch(hub, /Trustees of the University of Pennsylvania/);
  const page = await (await get("&filer=231352685")).text();
  assert.match(page, /<h1>University of Pennsylvania<\/h1>/);
  assert.match(page, /These amounts cover the whole university, including the Hospital of the University of Pennsylvania\. They are not Penn Medicine&#39;s\./);
  // Jefferson's hospitals file their own returns, so the university's return is the university only.
  assert.match(hub, /University only; its hospitals file separately/);
  assert.match(await (await get("&filer=231352651")).text(), /These amounts cover the university only\. The Jefferson hospitals file their own returns\./);
  // A hospital operator's own page keeps the plain wording.
  const chop = await (await get("&filer=231352166")).text();
  assert.match(chop, /Every amount here covers the whole organization, not one hospital or county\./);
});

test("amounts the reviewed history questions are marked, left out of the ranking and never read as a real loss", async (t) => {
  const { sql, get } = fixture();
  t.after(() => sql.close());
  const history = "cms-hospital-cost-report-history/patient-care-net-income";
  const mark = (ccn: string, id: string, marks: string) => sql.prepare(`INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips,marks)
    SELECT ?,geo_id,period,sex,race,age,'report '||other,value,NULL,NULL,0,county_fips,? FROM observations WHERE geo_id=? AND other=?`).run(history, marks, "facility:" + ccn, id);
  mark("008", "h8-a", "review: net patient revenue differs from the state's by more than half (PHC4 fiscal 2025: 48400000)");
  mark("005", "h5-a", "patient revenue not reported");
  sql.exec("UPDATE observations SET period='2024-10-01/2025-06-30' WHERE other='h4-a'");
  const page = await (await get("&cms_rows=all")).text();
  const matrix = page.match(/<table class="finance-matrix"[\s\S]*?<\/table>/)![0];
  const row = (n: string) => matrix.match(new RegExp(`<tr[^>]*><th scope="row">Hospital ${n}[\\s\\S]*?</tr>`))![0];
  assert.match(row("8"), /\$321[\s\S]*State report gives \$48\.4M in patient revenue/);
  assert.match(row("5"), />Not reported<\/a>[\s\S]*No patient revenue in this report/);
  assert.doesNotMatch(row("5"), /-\$5/);
  assert.match(row("4"), /Short period \(273 days\)/);
  // Hospital 1 has the only full-year amount with nothing to check, so it leads.
  assert.equal(matrix.match(/<th scope="row">Hospital (\d)/)![1], "1");
});
