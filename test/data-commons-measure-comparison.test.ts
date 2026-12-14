import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { sparkline } from "../src/data/commons-charts";
import { serveCommonsPage } from "../src/data/commons";

test("a county benchmark shares its period, geography, and publisher groups with the table and export", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  db.exec(`
    INSERT INTO datasets VALUES('regional:rates','County and tract rates','Public agency','https://example.org/',NULL,'Cite data','Publisher credit','observations','2026-12-01',NULL,9,'v');
    INSERT INTO measures VALUES('rates/example','regional:rates','Example rate','%','Access','rate','["county","tract"]','2023','2025',9);
    INSERT INTO geographies VALUES ('county:42101','county','42101','Philadelphia','42101'),('county:42017','county','42017','Bucks','42017'),('county:34007','county','34007','Camden','34007'),('tract:42101000100','tract','42101000100','Tract example','42101');
    INSERT INTO observations VALUES
      ('rates/example','county:42101','2024','','','','',14.3,11.3,15.8,0,'42101'),
      ('rates/example','county:42017','2024','','','','',12.1,9,14.3,0,'42017'),
      ('rates/example','county:34007','2024','','','','',98.2,95.2,100,1,'34007'),
      ('rates/example','tract:42101000100','2024','','','','',30,NULL,NULL,0,'42101'),
      ('rates/example','county:42101','2025','','','','',11.7,NULL,NULL,0,'42101'),
      ('rates/example','county:42101','2023','','','','',1,NULL,NULL,0,'42101'),
      ('rates/example','county:42017','2023','','','','',1,NULL,NULL,0,'42017'),
      ('rates/example','county:42101','2024','Female','','','',18.5,NULL,NULL,0,'42101'),
      ('rates/example','county:42017','2024','Female','','','',17.8,NULL,NULL,0,'42017');
  `);
  const binding = { prepare(sql: string) {
    function read<T>(args: unknown[]) { return Promise.resolve({ results: db.prepare(sql).all(...(args as never[])) as T[] }); }
    return { all: <T>() => read<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => read<T>(args) }) };
  } };
  const origin = "https://example.org";
  const get = async (params: string) => {
    const res = await serveCommonsPage(new Request(origin + "/discover/data?measure=rates%2Fexample" + params), { VALLEY_DATA_DB: binding }, origin);
    assert.equal(res.status, 200);
    return res.text();
  };

  // Equal coverage in 2023 and 2024, with one value in 2025. 2024 is the
  // most recent of the comparable years. A stored but suppressed number never appears.
  const first = await get("");
  assert.match(first, /2024 · 2 of 9 counties reporting/);
  assert.match(first, /Difference from Philadelphia \(percentage points\)/);
  assert.match(first, /<span>-2\.2<\/span>/);
  assert.match(first, /Suppressed/);
  assert.match(first, /No value/);
  assert.match(first, /Publisher credit/);
  assert.doesNotMatch(first, /98\.2|95\.2|Tract example<\/th>|18\.5|17\.8/);
  const exportLink = first.match(/href="([^"]+)">Download CSV<\/a>/)![1]!.replaceAll("&amp;", "&");
  const request = new URL(exportLink);
  const filters = JSON.parse(request.searchParams.get("filters")!).content.map((c: { content: { field: string; value: string } }) => [c.content.field, c.content.value]);
  assert.deepEqual(Object.fromEntries(filters), { measure_id: "rates/example", geo_type: "county", period: "2024", sex: "", race: "", age: "", other: "" });

  const rebased = await get("&comparison=counties&reference=42017&county=Bucks&county=Philadelphia&sex=Female");
  assert.match(rebased, /2024 · Female · 2 of 2 counties reporting/);
  assert.match(rebased, /Difference from Bucks \(percentage points\)/);
  assert.match(rebased, /<span>\+0\.7<\/span>/);
  assert.doesNotMatch(rebased, /98\.2|14\.3|12\.1|>No value</);

  const absent = await get("&comparison=counties&period=2025");
  assert.match(absent, /A county comparison needs two reported values/);
  assert.doesNotMatch(absent, /Difference from/);
  const rows = await get("&comparison=observations");
  assert.match(rows, /Tract example<\/th>/);
  assert.doesNotMatch(rows, /class="measure-benchmark"/);
});

test("a missing period breaks a county sparkline", () => {
  const shape = sparkline([1, 2, null, 3, 4], "Example county");
  const path = shape.match(/<path class="viz-line" d="([^"]+)"/)![1]!;
  assert.equal(path.match(/M/g)?.length, 2);
  assert.equal(path.match(/L/g)?.length, 2);
});

test("county differences are withheld with the registry's reason when they have no meaning", async () => {
  const { countyComparison } = await import("../src/data/commons-measure-comparison");
  const rows = [{ county_fips: "42101", value: 3 }, { county_fips: "42017", value: 5 }];
  const html = countyComparison("/discover/data", new URLSearchParams(), rows, "stars", "2025", "Ranks and ratings are positions, not amounts.");
  assert.equal(html, '<p class="measure-empty" role="status">County differences are not shown. Ranks and ratings are positions, not amounts.</p>');
  assert.match(countyComparison("/discover/data", new URLSearchParams(), rows, "%", "2025"), /Difference from Philadelphia \(percentage points\)/);
});
