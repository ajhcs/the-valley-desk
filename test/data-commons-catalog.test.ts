import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsPage, type CommonsDb } from "../src/data/commons";

function catalog() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  sqlite.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  sqlite.exec(`
    INSERT INTO datasets VALUES ('regional:one','Annual measures','First publisher','https://example.org/1',NULL,'','','observations','2026-12-01',NULL,6000,'r1');
    INSERT INTO datasets VALUES ('regional:two','Monthly series','Second publisher','https://example.org/2',NULL,'','','observations','2026-12-01',NULL,10,'r1');
    WITH RECURSIVE rows(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM rows WHERE i<5211)
      INSERT INTO measures SELECT printf('annual-%04d',i),'regional:one',printf('Measure %04d',i),'%','Major topic','FIELD','["county"]','2024','2025',i FROM rows;
    INSERT INTO measures VALUES('g1','regional:two','Local jobs','jobs','Economy','F','["county"]','2024','2024',4),
      ('g2','regional:two','Local income','USD','Income','F','["county"]','2024','2024',3),
      ('g3','regional:two','Local jobs','jobs','Economy','F','["tract"]','2024','2024',2);
  `);
  const db: CommonsDb = {
    prepare(sql) {
      const read = <T>(...params: unknown[]) => ({ results: sqlite.prepare(sql).all(...params as never[]) as T[] });
      return { async all<T>() { return read<T>(); }, bind(...params) { return { async all<T>() { return read<T>(...params); } }; } };
    },
  };
  const origin = "https://directory.test";
  const get = async (params: string) => {
    const response = await serveCommonsPage(new Request(origin + "/discover/data?" + params), { VALLEY_DATA_DB: db }, origin);
    assert.equal(response.status, 200);
    return response.text();
  };
  return { sqlite, db, get };
}

test("source links follow visible regional listings, with publisher links for the other Commons datasets", async (t) => {
  const { sqlite, db } = catalog();
  t.after(() => sqlite.close());
  const origin = "https://directory.test";
  const request = new Request(origin + "/discover/data?view=measures&q=local&source_q=publisher");
  const open = async () => {
    const response = await serveCommonsPage(request, { VALLEY_DATA_DB: db, VALLEY_DESK_DB: db }, origin);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.text();
  };
  const publisherOnly = async () => {
    const page = await open();
    assert.doesNotMatch(page, /href="\/discover\/regional-data\//);
    assert.equal(page.match(/href="https:\/\/example.org\/2" rel="noreferrer"/g)?.length, 2, "both measure group and source index");
    assert.match(page, /\?dataset=regional%3Atwo">Monthly series/);
  };
  await publisherOnly(); // A directory without the regional schema.
  for (const file of ["ops/directory-removals", "migrations/0046_research_directory", "migrations/0047_clinical_studies", "migrations/0050_datasets", "migrations/0052_regional_data"]) {
    sqlite.exec(readFileSync(file + ".sql", "utf8"));
  }
  sqlite.exec("INSERT INTO research_listings VALUES('regional:two','regional-data','Monthly series','','','','regional:two','','{}','{}')");
  await publisherOnly(); // Listings still disabled.
  sqlite.exec("UPDATE regional_data_visibility SET enabled=1");
  const listed = await open();
  assert.equal(listed.match(/href="\/discover\/regional-data\/regional%3Atwo"/g)?.length, 2);
  assert.doesNotMatch(listed, /regional-data\/regional%3Aone/);
  assert.match(listed, /href="https:\/\/example.org\/1" rel="noreferrer"/);
  sqlite.exec("INSERT INTO regional_data_removals(id) VALUES('regional:two')");
  await publisherOnly();
  sqlite.exec("UPDATE datasets SET source_url='javascript:void(0)' WHERE id='regional:one'");
  assert.doesNotMatch(await open(), /href="javascript:/);
});

test("catalog pagination reaches every measure and preserves old bookmarked offsets", async (t) => {
  const { sqlite, get } = catalog();
  t.after(() => sqlite.close());
  const initial = await get("view=measures");
  assert.match(initial, /Showing 1–40 of 5,214/);
  assert.match(initial, /<table class="catalog-measure-index"/);
  assert.match(initial, /<th scope="col">Period<\/th>/);
  assert.equal(initial.match(/class="catalog-field">Period<\/span>2024 to 2025/g)?.length, 40);
  assert.match(initial, /rel="next" href="[^"]*measures_from=40"/);
  assert.doesNotMatch(initial, /measure=annual-0041"/);
  const legacy = await get("view=measures&measures_page=2");
  assert.match(legacy, /Showing 201–240 of 5,214/);
  const last = await get("view=measures&measures_from=5200");
  assert.match(last, /Showing 5,201–5,214 of 5,214/);
  assert.match(last, /measure=annual-5211"/);
  assert.doesNotMatch(last, /rel="next"/);
  assert.match(await get("view=measures&measures_from=9000"), /measures_from=5200">Open the last page/);
});

test("topic counts and click targets keep query, geography and dataset while switching topic", async (t) => {
  const { sqlite, get } = catalog();
  t.after(() => sqlite.close());
  const page = await get("q=local&geo_type=county&dataset=regional%3Atwo&topic=Economy");
  assert.match(page, /<h2>1 measure<\/h2>/);
  assert.match(page, /<span>Second publisher<\/span>\s+<a/);
  assert.match(page, /measure=g1"/);
  assert.doesNotMatch(page, /measure=g[23]"/);
  assert.match(page, /view=measures&amp;q=local&amp;geo_type=county&amp;dataset=regional%3Atwo&amp;topic=Income">\s*<span>Income<\/span><b>1<\/b>/);
  assert.doesNotMatch(page, /<span>Major topic<\/span>/);
  const empty = await get("q=unfindable");
  assert.match(empty, /No measures match these filters/);
  assert.match(empty, /view=measures">Browse all measures/);
  assert.doesNotMatch(empty, /class="catalog-source"/);
});

test("the catalog combines topic case variants and verifies shared county coverage from actual rows", async (t) => {
  const { sqlite, get } = catalog();
  t.after(() => sqlite.close());
  sqlite.exec(`
    UPDATE measures SET topic=CASE id WHEN 'g1' THEN 'Health Outcomes' ELSE 'Health outcomes' END,
      geo_types='["county"]', n=9, unit='%' WHERE dataset_id='regional:two';
    INSERT INTO observations (measure_id,geo_id,period,county_fips)
      SELECT measures.id,value,'2024',value FROM measures,json_each('["34005","34007","34015","34021","42017","42029","42045","42091","42101"]')
      WHERE dataset_id='regional:two';
    UPDATE observations SET county_fips='34007',period='2023' WHERE measure_id='g3' AND county_fips='34005';
  `);
  const page = await get("view=measures&topic=Health+outcomes&q=local");
  assert.match(page, /<option selected>Health outcomes<\/option>/);
  assert.doesNotMatch(page, />Health Outcomes</);
  assert.match(page, /<summary>All topics \(1\)<\/summary>/);
  assert.match(page, /<h2>3 measures<\/h2>/);
  assert.equal(page.match(/class="catalog-field">Geography<\/span>9 counties/g)?.length, 2);
  assert.match(page, /measure=g3">Local jobs<\/a>.*?class="catalog-field">Period<\/span>2024.*?class="catalog-field">Geography<\/span>8 counties/s);
  assert.equal(page.match(/class="catalog-field">Rows<\/span>9/g)?.length, 3);
  assert.equal(sqlite.prepare("SELECT topic FROM measures WHERE id='g2'").get()?.topic, "Health outcomes");
});

test("topic names from the publishers fall into one short list and keep the publisher's word", async () => {
  const { topicGroup, topicWords, mergeTopics, topicLine } = await import("../src/data/commons-topics");
  assert.equal(topicGroup("Health Outcomes"), "Health outcomes");
  assert.equal(topicGroup("Infectious Health Conditions"), "Infectious disease");
  assert.equal(topicGroup("Social determinants"), topicGroup("Social Determinants of Health"));
  assert.equal(topicGroup("Hospital quality"), "Hospital quality");
  assert.ok(topicWords("Health outcomes").includes("Health Outcomes") && topicWords("Health outcomes").includes("Health Status"));
  assert.deepEqual(mergeTopics([{ topic: "Mortality", n: 13 }, { topic: "Mortality and Life Expectancy", n: 6 }]), [{ topic: "Mortality", n: 19 }]);
  assert.equal(topicLine("Health Status"), "Health outcomes (publisher: Health Status)");
  assert.equal(topicLine("Prevention"), "Prevention");
});
