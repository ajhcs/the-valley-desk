import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsPage, type CommonsDb } from "../src/data/commons";
import { history } from "../src/data/coverage-history";
import { reviewedRecords } from "../src/data/commons-records";
import filings from "../scripts/regional-data/irs-990/filings.json";

/** Counts how many times a page has to wait for the database: reads that overlap are one round. */
function fixture(t: test.TestContext) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  const count = { rounds: 0, running: 0 };
  const read = async <T>(text: string, args: unknown[]) => {
    if (!count.running++) count.rounds++;
    await new Promise(resolve => setTimeout(resolve, 5));
    const results = sql.prepare(text).all(...args as never[]) as T[];
    count.running--;
    return { results };
  };
  const db: CommonsDb = { prepare: text => ({ all: <T>() => read<T>(text, []), bind: (...args) => ({ all: <T>() => read<T>(text, args) }) }) };
  const page = async (query: string) => {
    count.rounds = 0;
    const response = await serveCommonsPage(new Request("https://example.org/discover/data?" + query), { VALLEY_DATA_DB: db }, "https://example.org");
    return { status: response.status, html: await response.text(), rounds: count.rounds };
  };
  const dataset = (id: string) => sql.prepare("INSERT INTO datasets VALUES(?,?,'Publisher','https://example.org',NULL,'Citation','Notice for '||?,'observations','2026-12-01',NULL,1,'r')").run(id, "Title of " + id, id);
  const measure = (id: string, of: string, types: string[]) => sql.prepare("INSERT INTO measures VALUES(?,?,'Asthma','percent','Health','field',?,'2022','2023',9)").run(id, of, JSON.stringify(types));
  const place = sql.prepare("INSERT OR IGNORE INTO geographies VALUES(?,?,?,?,?)");
  const point = (id: string, geo: string, period: string, value: number, other = "", county = "42101") => {
    place.run(geo, geo.split(":")[0]!, geo.split(":")[1]!, geo, county);
    sql.prepare("INSERT INTO observations(measure_id,geo_id,period,value,other,county_fips) VALUES(?,?,?,?,?,?)").run(id, geo, period, value, other, county);
  };
  return { sql, db, page, dataset, measure, point };
}

test("a measure page reads its data in two rounds, and its charts in a third", async t => {
  const { page, dataset, measure, point } = fixture(t);
  dataset("regional:set"); dataset("regional:other");
  measure("set/county", "regional:set", ["county"]);
  measure("set/tract", "regional:set", ["tract"]);
  // Not the loader's naming: the page still describes the dataset the measure belongs to.
  measure("set/moved", "regional:other", ["county"]);
  for (const id of ["set/county", "set/moved"]) for (const county of ["42101", "34007", "42017"]) for (const year of ["2022", "2023"]) point(id, "county:" + county, year, Number(county) / 1000, "", county);
  for (let i = 0; i < 70; i++) for (const year of ["2022", "2023"]) point("set/tract", "tract:42101" + String(i).padStart(6, "0"), year, i);

  const compared = await page("measure=set/county&comparison=counties");
  assert.equal(compared.status, 200);
  assert.equal(compared.rounds, 2);
  assert.match(compared.html, /Notice for regional:set/);
  const charted = await page("measure=set/tract");
  assert.equal(charted.rounds, 3);
  assert.match(charted.html, /spread across census tracts by county/);

  const moved = await page("measure=set/moved&comparison=counties");
  assert.equal(moved.status, 200);
  assert.match(moved.html, /Notice for regional:other/);
  assert.doesNotMatch(moved.html, /Notice for regional:set/);
  assert.equal((await page("measure=set/none&county=Nowhere")).status, 404);
  assert.equal((await page("measure=set/county&county=Nowhere")).status, 400);
});

test("a hospital site page reads its checklist, identity and history side by side", async t => {
  const { sql, page } = fixture(t);
  sql.exec(`INSERT INTO hospital_coverage_sites VALUES('pa:1','General','PA','42101','https://example.org/roster',NULL,'Philadelphia',NULL,NULL,'hospital','open',1,'row 1','{}');
    INSERT INTO institution_entities(id,kind,name,source,source_url,source_locator) VALUES('site:pa:1','site','General','roster','https://example.org/roster','row 1')`);
  const site = await page("view=hospital-coverage&site=pa:1");
  assert.equal(site.status, 200);
  assert.match(site.html, /class="hospital-identity"/);
  assert.ok(site.rounds <= 2, "rounds " + site.rounds);
  assert.equal((await page("view=hospital-coverage&site=pa:2")).status, 404);
});

test("several returns of one organization keep separate histories", async t => {
  const { db, dataset, measure, point } = fixture(t);
  const source = "regional:irs-990-hospital-filings";
  const own = filings.filter(f => f.ein === filings[0]!.ein && f.object_id).slice(0, 2);
  assert.equal(own.length, 2);
  dataset(source);
  for (const name of ["revenue", "expenses"]) {
    measure("irs-990-hospital-filings/" + name, source, ["filing-organization"]);
    own.forEach((f, i) => point("irs-990-hospital-filings/" + name, "filing-organization:" + f.ein, `201${i}-01-01/201${i}-12-31`, i, f.object_id!));
    point("irs-990-hospital-filings/" + name, "filing-organization:" + own[0]!.ein, "2015-01-01/2015-12-31", 9, "unlinked");
  }
  const links = own.flatMap(f => ["organization", "system"].map(scope => ({ subject: "irs-return:" + f.object_id, source, scope })));
  const found = await history(db, [...links, { subject: "filing-organization:" + own[0]!.ein, scope: "direct" }]);
  assert.deepEqual(found.map(h => [h.subject, h.scope, h.total, h.first]).sort(), [
    ["filing-organization:" + own[0]!.ein, "direct", 6, "2010-01-01"],
    ...own.flatMap((f, i) => ["organization", "system"].map(scope => ["irs-return:" + f.object_id, scope, 2, `201${i}-01-01`])),
  ].sort());
  const tracked = await history(db, links.map(link => ({ ...link, track: "hospital" })));
  assert.deepEqual(tracked, []);
});

test("one source's records in a county are found by their own index, in id order", async t => {
  const { sql } = fixture(t);
  const source = sql.prepare("INSERT INTO commons_sources(track,source_id,publisher,title,url,reuse_evidence_url,attribution,loaded,revision,row_count,active) VALUES('quality',?,'P','T','https://example.org','https://example.org','A','2026-12-01','r',9,1)");
  source.run("a"); source.run("b");
  const record = sql.prepare("INSERT INTO commons_records VALUES(?,'quality',?,'facility:1','facility','measure',NULL,NULL,?,'reported','1','https://example.org','row','{}')");
  for (let i = 8; i > 0; i--) record.run("r" + i, i % 2 ? "a" : "b", i > 6 ? "34007" : "42101");
  let text = "", plans: string[] = [];
  const db: CommonsDb = { prepare: query => ({ all: async () => ({ results: [] }), bind: (...args) => ({ all: async <T>() => {
    text = query;
    plans = sql.prepare("EXPLAIN QUERY PLAN " + query).all(...args as never[]).map(r => String(r.detail));
    return { results: sql.prepare(query).all(...args as never[]) as T[] };
  } }) }) };
  const ids = async (query: string) => (await reviewedRecords(db, new URLSearchParams(query))).records.map(r => r.id);
  const own = "track=quality&source_id=a&county_fips=42101";
  assert.deepEqual(await ids(own), ["r1", "r3", "r5"]);
  assert.ok(plans.some(p => p.includes("commons_records_county_source")), plans.join());
  assert.deepEqual(await ids(own + "&after=r1&size=1"), ["r3"]);
  assert.ok(plans.some(p => p.includes("commons_records_county_source")), plans.join());
  assert.deepEqual(await ids(own + "&subject_id=facility:1&after=r1&size=1"), ["r3"]);
  assert.ok(plans.some(p => p.includes("commons_records_direct")), plans.join());
  assert.deepEqual(await ids("track=quality&source_id=b"), ["r2", "r4", "r6", "r8"]);
  assert.match(text, /ORDER BY r\.id/);
});
