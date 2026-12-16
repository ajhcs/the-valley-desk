import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsPage, type CommonsDb } from "../src/data/commons";
import { hospitalNavigation } from "../src/data/commons-hospital-nav";
import { hospitalIndexView } from "../src/data/commons-hospitals";
import { recordsView } from "../src/data/commons-records-view";

function fixture() {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001_valley_data_commons", "0003_reviewed_records", "0005_hospital_site_coverage"])
    db.exec(readFileSync("migrations-data/" + file + ".sql", "utf8"));
  const d1: CommonsDb = { prepare(sql: string) {
    const all = async <T>(...args: string[]) => ({ results: db.prepare(sql).all(...args) as T[] });
    return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args as string[]) }) };
  } };
  return { db, d1 };
}

test("hospital tab opens an addressable facility search with roster and inpatient scope intact", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const insert = db.prepare("INSERT INTO hospital_coverage_sites VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  insert.run("pa:1","Regional A","PA","42101","https://example.org/pa","101 Main","Philadelphia","General","19104","inpatient","active",1,"pa:1","{}");
  insert.run("nj:2","B & C","NJ","34007","https://example.org/nj","202 Main","Camden","General","08103","outpatient","active",0,"nj:2","{}");
  const response = await serveCommonsPage(new Request("https://example.org/discover/data?view=hospital-sites&q=camden"), { VALLEY_DATA_DB: d1 }, "https://example.org");
  assert.equal(response.status, 200);
  const index = await response.text();
  assert.match(index, /<h1>Licensed hospital sites<\/h1>/);
  assert.match(index, /1 inpatient hospital site<\/strong> among 2 roster entries/);
  assert.match(index, /view=hospital-coverage&amp;county=34007&amp;site=nj%3A2#site-checklist">B &amp; C/);
  assert.doesNotMatch(index, /site=pa%3A1/);
  assert.match(index, /Outside the inpatient hospital count/);
  assert.match(index, /desk-hospitals\.css/);
  const search = (query: string) => hospitalIndexView(d1, new URLSearchParams(query), []);
  assert.match((await search("q=phila+regional")).content, /site=pa%3A1/);
  assert.match((await search("q=regional&county=34007")).content, /0 matching sites/);
  assert.doesNotMatch((await search("q=<img>")).content, /<img>/);
  await assert.rejects(search("county=constructor"), /regional counties/);
  assert.match(index, /view=rate-schedules/);
  db.exec(`INSERT INTO datasets VALUES
    ('regional:pa-hospitals-2025','PA sites','PA','https://example.org/pa',NULL,'PA','','places','2026-12-01',NULL,1,'r1'),
    ('regional:nj-acute-care-facilities','NJ sites','NJ','https://example.org/nj',NULL,'NJ','','places','2026-12-01',NULL,1,'r1')`);
  const scoped = async (county: string) => (await serveCommonsPage(
    new Request("https://example.org/discover/data?view=hospital-sites&county=" + county), { VALLEY_DATA_DB: d1 }, "https://example.org")).text();
  const camden = await scoped("34007");
  assert.match(camden, /1 matching site[\s\S]*site=nj%3A2/);
  assert.match(camden, /county=Camden">NJ licensed facilities/);
  assert.doesNotMatch(camden, /PA hospital sites/);
  const philadelphia = await scoped("42101");
  assert.match(philadelphia, /county=Philadelphia">PA hospital sites/);
  assert.doesNotMatch(philadelphia, /NJ licensed facilities/);
  assert.match(await scoped(""), /PA hospital sites.*NJ licensed facilities/);
});

test("only facility views inherit the county and never a source or filer identity", () => {
  // Finances, quality, reporting, history and coverage are comparisons under Compare.
  const nav = hospitalNavigation("finances", "34007").replace(/<svg\b[\s\S]*?<\/svg>/g, "");
  assert.match(nav, /view=rate-schedules">Rate schedules/);
  assert.match(nav, /view=codes">Codes/);
  assert.match(nav, /view=compare&amp;county=34007" aria-current="page">Compare/);
  assert.match(nav, /view=hospital-index&amp;county=34007">Hospitals/);
  assert.match(nav, /view=drug-prices&amp;county=34007">Drug prices/);
  assert.match(nav, /view=340b&amp;county=34007">340B/);
  assert.match(hospitalNavigation("hospital", "34007"), /aria-current="page"><svg.*?<\/svg>Hospitals/);
  assert.doesNotMatch(hospitalNavigation("hospital-index", "bad"), /county=/);
});

test("inventory actions are HTTPS and appear next to the count before technical fields", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  db.exec(`INSERT INTO commons_sources VALUES ('hospital-price-extracts','prices','Ledger','Prices','https://example.org','https://example.org',NULL,'2026-12-02','r',1,1)`);
  db.prepare(`INSERT INTO commons_records VALUES ('inv','hospital-price-extracts','prices','facility:123','hospital','hospital-price-extract-inventory',NULL,NULL,'34007','reported','123','https://example.org/inv','123',?)`)
    .run(JSON.stringify({ file_scope_name:"B & C", standardized_item_count:6734, full_extract_url:"https://example.org/extract", hospital_source_url:"https://example.org/source" }));
  const read = async () => (await recordsView(d1, new URLSearchParams("id=inv"))).content;
  const direct = await read();
  assert.match(direct, /6,734[\s\S]*?Download full extract[\s\S]*?aria-label="Hospital data"[\s\S]*?>Hospitals<.*>Drug prices<.*>340B<.*>Compare</);
  assert.equal((direct.match(/class="hospital-nav"/g) ?? []).length, 1);
  const tracked = (await recordsView(d1, new URLSearchParams("id=inv&track=hospital-price-extracts&county_fips=34007"))).content;
  assert.match(tracked, /view=compare&amp;county=34007/);
  assert.match(await read(), /6,734[\s\S]*?Download full extract[\s\S]*?View hospital source[\s\S]*?covers B &amp; C[\s\S]*?<summary>Technical fields/);
  db.exec(`UPDATE commons_records SET fields=json_set(fields,'$.full_extract_url','javascript:alert(1)','$.hospital_source_url',NULL)`);
  assert.doesNotMatch(await read(), /Download full extract|View hospital source|href="javascript:/);
  db.exec(`INSERT INTO commons_sources VALUES ('institutions','directory','Registry','Directory','https://example.org','https://example.org',NULL,'2026-12-02','r',1,1);
    INSERT INTO commons_records VALUES ('org','institutions','directory','org:456','institution','organization_profile',NULL,NULL,'34007','reported','456','https://example.org/org','456','{}')`);
  assert.doesNotMatch((await recordsView(d1, new URLSearchParams("id=org&track=hospital-price-extracts"))).content, /aria-label="Hospital data"/);
});
