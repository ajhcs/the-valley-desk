import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { comparisonView, countySeries, loadCountyComparisons } from "../src/data/commons-comparisons";
import { recordsView } from "../src/data/commons-records-view";
import { countyFeature, overviewSources } from "../src/data/commons-overview";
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

test("the reviewed source projection yields four distinct nine-county comparisons in both publisher years", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const initial = await loadCountyComparisons(d1);
  assert.ok(initial);
  assert.equal(initial.selected.slug, "health-care-jobs");
  assert.equal(initial.year, "2025");
  assert.deepEqual(initial.years, ["2025", "2024"]);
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
  assert.match(view.content, /Bucks minus Chester<\/dt><dd>\+24,636/);
  assert.match(view.content, /view=records&amp;id=business-economy%3Aqcew%3A42017%3A2025%3A5%3A62/);
  assert.match(view.content, /view=records&amp;id=business-economy%3Aqcew%3A42017%3A2024%3A5%3A62/);
  assert.match(view.content, /9 of 9 counties reporting/);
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
  assert.deepEqual(Object.keys(series.periods), ["2024"]);
});

test("the Commons figure exposes the reference before opening a pair and keeps a chosen reference and year", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const sources = await overviewSources(d1);
  const initial = await countyFeature(d1, new URLSearchParams(), sources, "<nav>Subjects</nav>");
  assert.match(initial, /Choose a county to compare with <strong>Philadelphia/);
  assert.match(initial, /left=34007&amp;right=42101/);
  assert.equal(initial.match(/data-county="34007"/g)?.length, 2);
  assert.match(initial, /<summary>Change measure<\/summary>[\s\S]*?Subjects<\/nav>\s*<\/details>/);
  const changed = await countyFeature(d1, new URLSearchParams("reference=34007&year=2024"), sources);
  assert.match(changed, /Choose a county to compare with <strong>Camden/);
  assert.match(changed, /year=2024&amp;left=42101&amp;right=34007/);
  assert.doesNotMatch(changed, /left=34007&amp;right=34007/);
  assert.match(changed, /period=2024">Explore all nine counties/);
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
  assert.match(suppressed, /Bucks minus Chester<\/dt><dd>—<\/dd>/);
  assert.match(suppressed, /<p class="comparison-meta" role="note">Difference not shown\. Bucks: the publisher suppressed this value\.<\/p>/);
  assert.match((await at("42029", "42045")).content, /Difference not shown\. Delaware: no record for this period\./);
  const shown = (await at("42029", "42091")).content;
  assert.doesNotMatch(shown, /Difference not shown/);
  assert.match(shown, /<details class="figure-source"><summary>Source and calculation<\/summary>[\s\S]*?Chester minus Montgomery for the same year\.[\s\S]*?Jobs and pay counted where the work is/);
  assert.match((await at("42029", "42091", "income-per-person")).content, /Current dollars, not adjusted for inflation\./);
});
