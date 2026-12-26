import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { comparisonView, countySeries, loadCountyComparisons } from "../src/data/commons-comparisons";
import { recordsView } from "../src/data/commons-records-view";
import type { CommonsDb } from "../src/data/commons";

function fixture() {
  const db = new DatabaseSync(":memory:");
  const catalog = "scripts/regional-data/waves/business-economy";
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  const source = db.prepare("INSERT INTO commons_sources VALUES('business-economy',?,?,?,?,?,NULL,'test','test',1,1)");
  for (const row of JSON.parse(readFileSync(catalog + "/sources.json", "utf8"))) {
    source.run(row.source_id, row.publisher, row.title, row.url, row.reuse_evidence_url);
  }
  const record = db.prepare("INSERT INTO commons_records VALUES(?, 'business-economy', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const line of readFileSync(catalog + "/records.jsonl", "utf8").trim().split("\n")) {
    const row = JSON.parse(line);
    record.run(row.id, row.source_id, row.subject_id, row.subject_type, row.record_type, row.period_start, row.period_end,
      row.county_fips, row.status, row.source_record_id, row.source_url, row.source_locator, JSON.stringify(row.fields));
  }
  const d1: CommonsDb = { prepare(sql) {
    const all = async <T>(...args: unknown[]) => ({ results: db.prepare(sql).all(...args as never[]) as T[] });
    return { all, bind: (...args) => ({ all: <T>() => all<T>(...args) }) };
  } };
  return { db, d1 };
}

test("the reviewed source projection yields four distinct nine-county comparisons in every publisher year", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const initial = await loadCountyComparisons(d1);
  assert.ok(initial);
  assert.equal(initial.selected.slug, "health-care-jobs");
  assert.equal(initial.year, "2025");
  assert.deepEqual(initial.years, Array.from({ length: 11 }, (_, i) => String(2025 - i)));
  assert.deepEqual(initial.presets.map((p) => p.slug), ["health-care-jobs", "income-per-person", "business-applications", "health-care-pay"]);
  for (const { slug } of initial.presets) {
    for (const year of initial.years) {
      const result = await loadCountyComparisons(d1, slug, year);
      assert.ok(result);
      assert.equal(result.counties.length, 9);
      assert.equal(new Set(result.counties.map((c) => c.fips)).size, 9);
      assert.ok(result.counties.every((c) => c.status === "reported" && c.value !== null && c.sourceUrl?.startsWith("https:")));
      assert.ok(result.counties.every((c, i, all) => i === 0 || c.value! <= all[i - 1]!.value!));
    }
  }
  assert.equal(initial.counties.find((c) => c.name === "Bucks")?.value, 60831);
  assert.equal(initial.otherCounties.find((c) => c.name === "Bucks")?.value, 58880);
  const income = await loadCountyComparisons(d1, "income-per-person", "2024");
  assert.ok(income);
  assert.equal(income.formatValue(income.counties.find((c) => c.name === "Bucks")!.value!), "$96,162");
  const applications = await loadCountyComparisons(d1, "business-applications", "2025");
  assert.equal(applications?.periodLabel, "Dec 29, 2024 – Jan 3, 2026 · 53 weeks");
  assert.equal(applications?.otherPeriodLabel, "Dec 31, 2023 – Dec 28, 2024 · 52 weeks");
});

test("county ranks exclude suppressed, wrong-unit, missing, and duplicated records and retain publisher zeros", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  db.exec(`
    UPDATE commons_records SET fields=json_set(fields,'$.employment_annual_average.status','suppressed')
      WHERE id='business-economy:qcew:42017:2025:5:62';
    UPDATE commons_records SET fields=json_set(fields,'$.employment_annual_average.unit','persons')
      WHERE id='business-economy:qcew:42029:2025:5:62';
    DELETE FROM commons_records WHERE id='business-economy:qcew:42045:2025:5:62';
    UPDATE commons_records SET fields=json_set(fields,'$.employment_annual_average.value',0)
      WHERE id='business-economy:qcew:42091:2025:5:62';
    INSERT INTO commons_records SELECT id||'-duplicate',track,source_id,subject_id,subject_type,record_type,
      period_start,period_end,county_fips,status,source_record_id,source_url,source_locator,fields
      FROM commons_records WHERE id='business-economy:qcew:34015:2025:5:62';`);
  const result = await loadCountyComparisons(d1);
  assert.ok(result);
  const byName = Object.fromEntries(result.counties.map((c) => [c.name, c]));
  assert.equal(byName.Bucks.status, "suppressed");
  assert.equal(byName.Chester.status, "unavailable");
  assert.equal(byName.Gloucester.status, "unavailable");
  assert.equal(byName.Delaware.status, "missing");
  assert.equal(byName.Montgomery.value, 0);
  assert.equal(result.counties.filter((c) => c.value !== null).length, 5);
  db.exec("UPDATE commons_sources SET active=0 WHERE source_id='bls-qcew-annual'");
  assert.equal(await loadCountyComparisons(d1, "health-care-jobs"), null);
  const limited = await loadCountyComparisons(d1);
  assert.deepEqual(limited?.presets.map((p) => p.slug), ["income-per-person", "business-applications"]);
});

test("a shared county pair reproduces the signed difference and links both years to exact source records", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const request = new URL("https://example.org/discover/data?view=comparisons&compare=health-care-jobs&year=2025&left=42017&right=42029");
  const view = await comparisonView(d1, request);
  assert.equal(view.status, 200);
  assert.equal(view.title, "Compare two counties");
  assert.match(view.content, /view=explore&amp;county=42017&amp;right=42029&amp;chart=rank&amp;subject=money&amp;a=series%3Ahealth-care-jobs&amp;period=2025">Explore all nine counties/);
  assert.match(view.content, /Bucks County, PA minus Chester County, PA<\/span><\/dt><dd>\+24,636/);
  assert.match(view.content, /view=records&amp;id=business-economy%3Aqcew%3A42017%3A2025%3A5%3A62/);
  assert.match(view.content, /view=records&amp;id=business-economy%3Aqcew%3A42017%3A2024%3A5%3A62/);
  assert.match(view.content, /9 of 9 counties reporting/);
  const original = new URL(request);
  original.searchParams.set("from_explorer", "view=explore&a=life&b=series%3Ahealth-care-jobs&county=42017&right=42029&chart=relate&period=2025");
  const returned = await comparisonView(d1, original);
  assert.match(returned.content, /view=explore&amp;a=life&amp;b=series%3Ahealth-care-jobs&amp;county=42017&amp;right=42029&amp;chart=relate&amp;period=2025">Back to the county explorer/);
  request.searchParams.set("right", "42017");
  assert.match((await comparisonView(d1, request)).content, /Choose a different second county/);
  request.searchParams.set("right", "invalid");
  assert.equal((await comparisonView(d1, request)).status, 400);
  request.searchParams.delete("right");
  request.searchParams.set("year", "2010");
  assert.equal((await comparisonView(d1, request)).status, 404);
  db.exec("DROP TABLE commons_records");
  assert.match((await comparisonView(d1, new URL("https://example.org/discover/data?view=comparisons"))).content, /Explore regional measures/);
});

test("Census year labels never combine different week windows into one county ranking", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  db.exec(`UPDATE commons_records SET period_start='2025-01-05',period_end='2026-01-10'
    WHERE id='business-economy:bfs:42017:2025'`);
  assert.equal(await loadCountyComparisons(d1, "business-applications", "2025"), null);
  assert.equal((await loadCountyComparisons(d1, "business-applications"))?.year, "2024");
  const series = (await countySeries(d1)).find((s) => s.slug === "business-applications")!;
  assert.deepEqual(Object.keys(series.periods), ["2015", "2016", "2017", "2018", "2019", "2020", "2021", "2022", "2023", "2024"]);
  assert.equal(series.periods["2020"]?.["42101"], 34830); // The explorer keeps the annual total.
});

test("the 52 Census observations in 2020 cover 53 weeks and the comparison shows both units", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const comparison = await loadCountyComparisons(d1, "business-applications", "2020");
  assert.equal(comparison?.periodLabel, "Dec 29, 2019 – Jan 2, 2021 · 53 weeks");
  assert.equal(comparison.otherPeriodLabel, "Dec 30, 2018 – Dec 28, 2019 · 52 weeks");
  assert.equal(comparison.counties.find(c => c.fips === "42101")?.weeklyAverage, 34830 / 53);
  const at = (year: number) => comparisonView(d1, new URL("https://example.org/discover/data?view=comparisons&compare=business-applications&left=42101&right=42017&year=" + year));
  const { content } = await at(2020);
  assert.match(content, /9 of 9 counties reporting/);
  assert.match(content, /\+28,537/);
  assert.match(content, /34,830<\/a><br><small class="muted">657\.17/);
  assert.match(content, /21,560<\/a><br><small class="muted">414\.62/);
  assert.match(content, /average applications per week/);
  assert.match((await at(2021)).content, /combined the last two weeks of 2020/);
  assert.doesNotMatch((await at(2025)).content, /combined the last two weeks of 2020/);
  assert.doesNotMatch((await comparisonView(d1, new URL("https://example.org/discover/data?view=comparisons"))).content, /per week/);
  db.exec(`UPDATE commons_records SET fields=json_set(fields,'$.business_applications.status','suppressed')
    WHERE id='business-economy:bfs:42101:2020'`);
  assert.doesNotMatch((await at(2020)).content, /657\.17|34,830/);
  db.exec(`UPDATE commons_records SET fields=json_set(fields,'$.weeks_in_period',52)
    WHERE source_id='census-bfs-county-applications' AND period_end='2021-01-02'`);
  assert.equal((await at(2020)).status, 404);
  // A consistent 52-week span across all counties still fails the publisher calendar.
  db.exec(`UPDATE commons_records SET period_end='2020-12-26'
    WHERE source_id='census-bfs-county-applications' AND period_end='2021-01-02'`);
  assert.equal((await at(2020)).status, 404);
  assert.doesNotMatch((await at(2021)).content, /combined the last two weeks of 2020/);
});

test("the reviewed business index and record link to the named two-county comparison", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  for (const query of ["track=business-economy", "id=business-economy:qcew:42017:2025:5:62"]) {
    const { content } = await recordsView(d1, new URLSearchParams(query));
    assert.match(content, /href="\/discover\/data\?view=comparisons">Compare two counties<\/a>/);
  }
});

test("a pair with a suppressed or missing county says why there is no difference and discloses the calculation", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  db.exec(`UPDATE commons_records SET fields=json_set(fields,'$.employment_annual_average.status','suppressed') WHERE id='business-economy:qcew:42017:2025:5:62';
    DELETE FROM commons_records WHERE id='business-economy:qcew:42045:2025:5:62';`);
  const at = (left: string, right: string, compare = "health-care-jobs") =>
    comparisonView(d1, new URL(`https://example.org/discover/data?view=comparisons&compare=${compare}&year=2025&left=${left}&right=${right}`));
  const suppressed = (await at("42017", "42029")).content;
  assert.match(suppressed, /Bucks County, PA minus Chester County, PA<\/span><\/dt><dd>—<\/dd>/);
  assert.match(suppressed, /<p class="comparison-meta" role="note">Difference not shown\. Bucks County, PA: the publisher suppressed this value\.<\/p>/);
  assert.match((await at("42029", "42045")).content, /Difference not shown\. Delaware County, PA: no record for this period\./);
  const shown = (await at("42029", "42091")).content;
  assert.doesNotMatch(shown, /Difference not shown/);
  assert.match(shown, /<details class="figure-source"><summary>Source and calculation<\/summary>[\s\S]*?Chester County, PA minus Montgomery County, PA for the same year\.[\s\S]*?Jobs and pay counted where the work is/);
  assert.match((await at("42029", "42091", "income-per-person")).content, /Current dollars, not adjusted for inflation\./);
});
