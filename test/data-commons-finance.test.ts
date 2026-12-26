import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { cmsMetrics, costReportReviews } from "../src/data/commons-finance";
import { measureProfile, measureRules } from "../src/data/commons-validity";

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
  return { db, sql, get, counts, addDataset, addMeasure, value };
}

test("cost report marks separate an excluded amount, a source blank and the margin denominator", async (t) => {
  const { sql, db, get, addDataset, addMeasure } = fixture();
  t.after(() => sql.close());
  const base = "cms-hospital-cost-report-history";
  const history = "regional:" + base;
  const margin = base + "/total-margin";
  const income = base + "/patient-care-net-income";
  const omitted = "The Desk excluded a filed amount · patient revenue not reported";
  const blank = "CMS left this income field blank · patient revenue not reported";
  const assumption = "calculated · CMS left other income blank. The Desk used net patient revenue alone as the denominator.";
  addDataset.run(history, "Cost report history", "CMS", "CMS history");
  addMeasure.run(income, history, "Income from patient care");
  sql.prepare(`INSERT INTO measures VALUES(?,?,'Total margin','percent of total revenue','Hospital finances','total-margin','["facility"]',NULL,NULL,2)`).run(margin, history);
  const insert = sql.prepare(`INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips,marks)
    VALUES(?,?,'2024-07-01/2025-06-30','','','',?,?,NULL,NULL,0,'42101',?)`);
  insert.run(income, "facility:005", "report h5-a", null, omitted);
  insert.run(income, "facility:003", "report h3-a", null, blank);
  insert.run(margin, "facility:001", "report 1", 0, "calculated");
  insert.run(margin, "facility:002", "report 2", -5, assumption);
  const origin = "https://example.org";
  const page = async (measure: string, geo = "") => {
    const query = new URLSearchParams({ measure, ...(geo && { geo_id: geo }) });
    const r = await serveCommonsPage(new Request(origin + "/discover/data?" + query), { VALLEY_DATA_DB: db }, origin);
    assert.equal(r.status, 200);
    return r.text();
  };
  const excluded = await page(income, "facility:005");
  assert.match(excluded, /<strong>Excluded by the Desk<\/strong>/);
  assert.match(excluded, /CMS supplied an income amount/);
  const absent = await page(income, "facility:003");
  assert.match(absent, /<strong>Not reported<\/strong>/);
  assert.doesNotMatch(absent, /Excluded by the Desk/);
  const both = await page(income);
  assert.match(both, /<td class="num">Excluded by the Desk<\/td>/);
  assert.match(both, /<td class="num">Not reported<\/td>/);
  assert.match(await page(margin), /Check the denominator\.[\s\S]*same fiscal dates/);
  assert.match(await page(margin, "facility:002"), /net patient revenue alone/);
  assert.doesNotMatch((await page(margin, "facility:001")).match(/<section class="measure-answer"[\s\S]*?<\/section>/)![0], /other income blank/);
  const finance = await (await get("&cms_rows=all")).text();
  assert.match(finance, />Excluded by the Desk<\/a>/);
  assert.match(finance, /CMS left this income field blank/);
  assert.doesNotMatch(finance, /Net income reads “Not reported”/);
  assert.doesNotMatch(both, /The reason is unknown/);
  assert.doesNotMatch(finance, />-\$5<\/a>/);

  const annual = "cms-hospital-cost-report-2024/net-income-from-service-to-patients";
  // Without any review row, the page must not say it applied a review.
  const saved = sql.prepare("SELECT marks,measure_id,geo_id FROM observations WHERE measure_id=?").all(income);
  sql.prepare("UPDATE observations SET marks='' WHERE measure_id=?").run(income);
  const unreviewed = await page(annual, "facility:005");
  assert.match(unreviewed, /<strong>CMS amounts as filed\.<\/strong>/);
  assert.doesNotMatch(unreviewed, /applies the Desk’s review|Show reviewed observation|Excluded by the Desk/);
  for (const row of saved) sql.prepare("UPDATE observations SET marks=? WHERE measure_id=? AND geo_id=?").run(row.marks!, row.measure_id!, row.geo_id!);
  assert.doesNotMatch(await page(annual, "facility:999"), /isn’t available for this page|applies the Desk’s review/);
  const reviewed = await page(annual, "facility:005");
  assert.doesNotMatch(reviewed, /<strong>CMS amounts as filed\.<\/strong>/);
  assert.match(reviewed, /<strong>Excluded by the Desk<\/strong>/);
  assert.match(reviewed, /annual file links.*as filed/);
  assert.match(reviewed, /<summary>Show reviewed observation<\/summary>/);
  assert.doesNotMatch(reviewed, /Show raw observation/);
  assert.match(reviewed, /view=finances&amp;cms_metric=net-income-from-service-to-patients&amp;cms_rows=all#facilities/);
  assert.doesNotMatch(both, /annual file links/);
  const params = new URLSearchParams({ fields: "value", filters: JSON.stringify({
    op: "in", content: { field: "measure_id", value: [margin, income] },
  }) });
  const api = async () => {
    const r = await serveCommonsApi(new Request(origin + "/api/data/v1/observations?" + params), { VALLEY_DATA_DB: db }, origin);
    assert.equal(r.status, 200);
    return r;
  };
  const response = await (await api()).json();
  assert.deepEqual(response.observations.map((r: { value: number | null }) => r.value), [null, null, 0, -5]);
  assert.deepEqual(response.observation_context.map((r: { marks: string }) => r.marks), [blank, omitted, "calculated", assumption]);
  assert.deepEqual(response.observation_context.map((r: { value_status: string }) => r.value_status), ["not_reported", "not_reported", "reported", "reported"]);
  params.set("format", "csv");
  assert.equal((await (await api()).text()).split("\r\n")[0], "value,dataset_id");
  params.set("fields", "other,value,marks");
  const csv = await (await api()).text();
  assert.ok(csv.includes("report h5-a,," + omitted));
  assert.ok(csv.includes("report 2,-5," + assumption));

  // The annual source preserves the amount. Only the reviewed export excludes it.
  params.set("filters", JSON.stringify({ op: "=", content: { field: "measure_id", value: annual } }));
  assert.match(await (await api()).text(), /h5-a,-5,/);
  const comparison = await serveCommonsApi(new Request(origin + "/api/data/v1/hospital-finances?cms_metric=net-income-from-service-to-patients"),
    { VALLEY_DATA_DB: db }, origin);
  const { rows } = await comparison.json();
  const filed = rows.find((r: { report_record: string }) => r.report_record === "h5-a");
  assert.equal(filed.value, null);
  assert.equal(filed.value_status, "not_reported");
  assert.match(filed.review_note, /excluded a filed amount/);
  const download = new Request(origin + "/api/data/v1/hospital-finances?cms_metric=net-income-from-service-to-patients&format=csv");
  const reviewedCsv = await (await serveCommonsApi(download, { VALLEY_DATA_DB: db }, origin)).text();
  assert.match(reviewedCsv, /,review_note\r?\n/);
  assert.match(reviewedCsv, /,h5-a,2024-07-01,2025-06-30,,not_reported,.*The Desk excluded a filed amount.*Net patient revenue missing/);
  assert.match(reviewedCsv, /,h3-a,2024-07-01,2025-06-30,,not_reported,.*CMS left this income field blank.*Net patient revenue missing/);

  const rules = measureRules(measureProfile(margin, history, "percent of total revenue"), "facility");
  const rank = rules.rank!;
  assert.ok(rank.ok);
  assert.match(rank.note!, /identical fiscal periods.*reported other income/);

  // Before the first refresh, an older mark alone cannot tell us if CMS filed a loss.
  sql.prepare("UPDATE observations SET marks=? WHERE measure_id=? AND geo_id=?")
    .run("patient revenue not reported", income, "facility:005");
  for (const measure of [income, annual]) {
    const unknown = await page(measure, "facility:005");
    assert.match(unknown, /<strong>Unavailable in this review<\/strong>/);
    assert.doesNotMatch(unknown, /CMS left this income field blank|The Desk excluded a filed amount/);
  }
  assert.match(await page(margin, "facility:001"), /Check the denominator\./);
  sql.prepare("UPDATE observations SET value=NULL,marks=? WHERE measure_id=? AND geo_id=?").run("calculated · patient revenue not reported", margin, "facility:001");
  assert.match(await page(margin, "facility:001"), /<strong>Not calculated<\/strong>[\s\S]*no denominator for this margin/);
  sql.prepare("UPDATE observations SET marks=? WHERE measure_id=? AND geo_id=?").run("calculated · not reported", margin, "facility:001");
  assert.match(await page(margin, "facility:001"), /<strong>Not calculated<\/strong>[\s\S]*CMS left net income blank/);
  sql.prepare("UPDATE observations SET marks='calculated' WHERE measure_id=? AND geo_id=?").run(margin, "facility:001");
  const unexplained = await page(margin, "facility:001");
  assert.match(unexplained, /<strong>Not calculated<\/strong>[\s\S]*could not calculate this margin/);
  assert.doesNotMatch(unexplained, /CMS left net income blank/);
  assert.doesNotMatch(await page(margin, "facility:002"), /Check the denominator\./);
});

test("credits distinguish a filed loss from a blank even when the preceding release remains active", async (t) => {
  const { sql, db, get } = fixture();
  t.after(() => sql.close());
  const old = "Where net patient revenue is blank the file still prints this figure (the expense as a loss); that figure is not revenue-based and the cost-report history table (regional:cms-hospital-cost-report-history) holds it as missing.";
  const source = "regional:cms-hospital-cost-report-2024";
  const update = sql.prepare("UPDATE datasets SET notice=? WHERE id=?");
  const origin = "https://example.org";
  const request = new Request(origin + "/discover/data?measure=cms-hospital-cost-report-2024%2Fnet-income-from-service-to-patients");
  for (const year of [2022, 2023, 2024]) {
    const file = JSON.parse(readFileSync(`scripts/regional-data/commons/cms-hospital-cost-report-${year}.json`, "utf8"));
    assert.match(file.notice, /some reports show a loss equal to operating expense and others leave patient-care income blank/);
    assert.ok(!file.notice.includes(old));
  }
  update.run("CMS credit. " + old + " Keep this citation.", source);
  for (const page of [await (await get("&cms_rows=all")).text(),
    await (await serveCommonsPage(request, { VALLEY_DATA_DB: db }, origin)).text()]) {
    assert.match(page, /CMS credit\. When net patient revenue is missing, some reports show a loss.*others leave patient-care income blank.*Keep this citation\./);
    assert.doesNotMatch(page, /file still prints/);
  }
  assert.equal(sql.prepare("SELECT notice FROM datasets WHERE id=?").get(source)?.notice, "CMS credit. " + old + " Keep this citation.");
});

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
  assert.match(row("5"), />Unavailable in this review<\/a>[\s\S]*Net patient revenue missing from this report/);
  assert.doesNotMatch(row("5"), /-\$5/);
  assert.match(row("4"), /Short period \(273 days\)/);
  // Hospital 1 has the only full-year amount with nothing to check, so it leads.
  assert.equal(matrix.match(/<th scope="row">Hospital (\d)/)![1], "1");
});

test("a negative revenue flag never claims a state report disagrees", async () => {
  const rows = (marks: string) => async () => [{ geo_id: "facility:390258", period: "2019-07-01/2020-06-30", other: "report 814836", marks }];
  const read = async (marks: string) => (await costReportReviews({}, rows(marks) as never, "net-patient-revenue"))(
    { geo_id: "facility:390258", period: "2019-07-01/2020-06-30", other: "814836" } as never);
  const flagged = await read('review: negative net patient revenue as filed');
  assert.deepEqual(flagged, { notes: ["Check: net patient revenue is negative as filed"], check: true, withheld: false });
  // A county spelling is a location note. It must not take a report out of rankings.
  assert.equal(await read('county filed as "DELAWARE COUNTY"'), undefined);
});
