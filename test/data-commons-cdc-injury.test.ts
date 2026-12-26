import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { serveCommonsPage, type CommonsDb } from "../src/data/commons";
import { coverageApi, coverageView, researchCoverage } from "../src/data/commons-coverage";
import { explorerCatalog } from "../src/data/commons-explorer";

const deaths = "cdc-psx4-wq38/drug-overdose-deaths", rate = "cdc-psx4-wq38/drug-overdose-rate";
const period = "2025-06-01/2026-05-31", analysis = "CDC analysis 2026-12-07";
const params = (id = deaths, county = "42101") =>
  new URLSearchParams({ unit: "county", id: "county:" + county, question: "measure:" + id });

function fixture(t: test.TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations-data").filter(f => f.endsWith(".sql")).sort()) {
    db.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  const d1 = { prepare(sql: string) {
    const all = async (...values: string[]) => ({ results: db.prepare(sql).all(...values) });
    return { all, bind: (...values: string[]) => ({ all: () => all(...values) }) };
  } } as CommonsDb;
  const add = (id: string, fips: string, when: string, other: string, value: number | null, low: number | null = null, high: number | null = null) => {
    const source = "regional:" + id.split("/")[0];
    db.prepare("INSERT OR IGNORE INTO datasets VALUES(?,?,'CDC','https://data.cdc.gov',NULL,'Citation','Notice','observations','2026-12-24',NULL,1,'revision')").run(source, source);
    db.prepare(`INSERT OR IGNORE INTO measures VALUES(?,?,?,?, 'Health','value','["county"]',NULL,NULL,1)`)
      .run(id, source, id === rate ? "Drug overdose death rate" : id, id.endsWith("-rate") ? "deaths per 100,000 people" : "deaths");
    db.prepare("INSERT OR IGNORE INTO geographies VALUES(?,'county',?,?,?)").run("county:" + fips, fips, fips, fips);
    db.prepare("INSERT INTO observations(measure_id,geo_id,period,other,value,low,high,suppressed,county_fips) VALUES(?,?,?,?,?,?,?,?,?)")
      .run(id,"county:" + fips,when,other,value,low,high,Number(value === null),fips);
  };
  return { db, d1, add };
}

test("CDC county counts retain the exact period, analysis date and matching history in HTML, JSON and CSV", async t => {
  const { db, d1, add } = fixture(t);
  add(deaths, "42101", period, analysis, 684);
  add(rate, "42101", period, analysis + " · Reported rate", 44.1);
  for (const stored of [false, true]) {
    if (stored) db.exec(readFileSync("ops/refresh-geo-history.sql", "utf8"));
    const data = await (await coverageApi(d1, params())).json();
    const point = data.rows[0].evidence[0];
    assert.equal(point.value, 684);
    assert.equal(point.period, period);
    assert.equal(point.scope, analysis + " · Preliminary");
    assert.equal(new URL(point.href, "https://example.org").searchParams.get("other"), analysis);
    assert.equal(data.history[0].reported, 2);
    assert.equal(data.history[0].suppressed, 0);
    const page = await coverageView(d1, params());
    assert.match(page.content, /684 deaths/);
    assert.match(page.content, /CDC analysis 2026-12-07 · Preliminary/);
    assert.match(page.content, /2 of 2 rows reported/);
    const csv = params(); csv.set("format", "csv");
    assert.match(await (await coverageApi(d1, csv)).text(), /CDC analysis 2026-12-07/);
  }
});

test("a saved coverage link keeps the analysis date when a subgroup is added", async t => {
  const { d1, add } = fixture(t);
  add(deaths, "42101", period, analysis, 684);
  const href = (await researchCoverage(d1, params())).rows[0].evidence[0].href!;
  add(deaths, "42101", period, analysis + " · Adults", 583);
  const origin = "https://thevalleydesk.org";
  const response = await serveCommonsPage(new Request(origin + href), { VALLEY_DATA_DB: d1 }, origin);
  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /684 deaths/);
  assert.doesNotMatch(body, />583(?: deaths)?</);
  const all = await researchCoverage(d1, params());
  assert.equal(all.rows[0].found, false);
  assert.match(all.rows[0].evidence[0].result, /Multiple rows/);
});

test("CDC modeled bounds remain visible while suppressed counts stay withheld", async t => {
  const { d1, add } = fixture(t);
  const id = "cdc-psx4-wq38/firearm-homicide-";
  add(id + "deaths", "34005", "2019", "CDC analysis 2026-05-14 · Suppressed count", null, 1, 9);
  add(id + "rate", "34005", "2019", "CDC analysis 2026-05-14 · Modeled rate", 1.9, 1, 3.4);
  const data = await researchCoverage(d1, params(id + "rate", "34005"));
  const r = data.rows[0].evidence[0];
  assert.deepEqual([r.value, r.low, r.high, r.period], [1.9, 1, 3.4, "2019"]);
  assert.match(r.scope!, /Modeled rate/);
  assert.match(r.interval!, /Source bounds/);
  const count = await researchCoverage(d1, params(id + "deaths", "34005"));
  assert.equal(count.rows[0].evidence[0].result, "Suppressed");
  assert.equal(count.rows[0].evidence[0].value, undefined);
  assert.equal(count.history![0].suppressed, 1);
  assert.equal(count.rows[0].found, false);
  const masked = count.rows[0].evidence[0];
  assert.deepEqual([masked.low, masked.high], [1, 9]);
  assert.match((await coverageView(d1, params(id + "deaths", "34005"))).content, /Published range 1–9 deaths/);
  add(id + "rate", "42017", "2019", "CDC analysis 2026-05-14 · Suppressed rate", null);
  const withheld = (await researchCoverage(d1, params(id + "rate", "42017"))).rows[0];
  assert.equal(withheld.found, false);
  assert.equal(withheld.evidence[0].interval, undefined);
  assert.equal(withheld.evidence[0].value, undefined);
});

test("only singleton CDC metadata qualifies, never a subgroup or two analyses", async t => {
  const { db, d1, add } = fixture(t);
  add(deaths, "42101", period, analysis, 684);
  const point = async (id = deaths) => (await researchCoverage(d1, params(id))).rows[0].evidence[0];
  for (const field of ["age", "sex", "race"]) {
    db.exec(`UPDATE observations SET ${field}='subgroup'`);
    assert.equal((await point()).value, undefined);
    db.exec(`UPDATE observations SET ${field}=''`);
  }
  for (const marker of [analysis + " · Adults", "CDC analysis 2026-02-30", analysis + " · Reported rate"]) {
    db.prepare("UPDATE observations SET other=?").run(marker);
    assert.match((await point()).result, /Subgroup only/);
  }
  add("other/drug-overdose-deaths", "42101", period, analysis, 55);
  assert.equal((await point("other/drug-overdose-deaths")).value, undefined);
  const label = analysis + " · Reported rate";
  for (const fips of ["42017", "42029", "42045", "42101"]) add(rate, fips, period, label, 44.1);
  add(rate, "42101", period, "CDC analysis 2026-12-06 · Reported rate", 45);
  add(rate, "34005", period, "Adults · " + label, 12);
  assert.match((await point(rate)).result, /Multiple rows/);
  const m = (await explorerCatalog(d1)).find(r => r.id === rate)!;
  assert.deepEqual(Object.keys(m.periods[period]!).sort(), ["42017", "42029", "42045"]);
  assert.equal(m.other?.[period]?.["42017"], label);
});

test("county coverage and Explorer reject incomplete CDC labels and competing observations", async t => {
  const { db, d1, add } = fixture(t);
  const label = analysis + " · Reported rate";
  for (const fips of ["42017", "42029", "42045"]) add(rate, fips, period, label, 20);
  add(rate, "42101", period, "", 44.1);
  add(deaths, "42101", period, "", 684);
  add("other/count", "42101", period, "", 25);
  const check = async () => {
    assert.equal((await researchCoverage(d1, params(rate))).rows[0].found, false);
    const drawn = (await explorerCatalog(d1)).find(m => m.id === rate)!;
    assert.deepEqual(Object.keys(drawn.periods[period]!).sort(), ["42017", "42029", "42045"]);
    assert.equal(drawn.other?.[period]?.["42101"], undefined);
  };
  await check();
  assert.equal((await researchCoverage(d1, params())).rows[0].found, false);
  assert.equal((await researchCoverage(d1, params("other/count"))).rows[0].evidence[0].value, 25);
  db.prepare("UPDATE observations SET other=? WHERE measure_id=? AND county_fips='42101'").run(label, rate);
  for (const [status, value] of [["Modeled rate", 10], ["Suppressed rate", null], ["Reported rate", 12]] as const) {
    db.exec("SAVEPOINT competing");
    add(rate, "42101", period, "CDC analysis 2026-12-06 · " + status, value);
    await check();
    db.exec("ROLLBACK TO competing; RELEASE competing");
  }
  db.prepare(`INSERT INTO observations(measure_id,geo_id,county_fips,period,age,other,value)
    VALUES(?,'county:42101','42101',?,'65+',?,12)`).run(rate, period, label);
  await check();
});
