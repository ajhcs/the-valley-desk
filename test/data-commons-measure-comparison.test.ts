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
  db.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  db.exec(`
    INSERT INTO datasets VALUES('regional:rates','County and tract rates','Public agency','https://example.org/',NULL,'Cite data','Publisher credit','observations','2026-12-01',NULL,9,'v');
    INSERT INTO measures VALUES('rates/example','regional:rates','Example rate','%','Access','rate','["county","tract"]','2023','2025',9);
    INSERT INTO geographies VALUES ('county:42101','county','42101','Philadelphia','42101'),('county:42017','county','42017','Bucks','42017'),('county:34007','county','34007','Camden','34007'),('tract:42101000100','tract','42101000100','Tract example','42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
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
  assert.match(first, /Difference from Philadelphia County, PA \(percentage points\)/);
  assert.match(first, /<span>-2\.2<\/span>/);
  assert.match(first, /Suppressed/);
  assert.match(first, /No value/);
  assert.match(first, /Publisher credit/);
  assert.doesNotMatch(first, /98\.2|95\.2|Tract example<\/th>|18\.5|17\.8/);
  const exportLink = first.match(/href="([^"]+)">Download CSV<\/a>/)![1]!.replaceAll("&amp;", "&");
  const tagged = await get("&utm_source=reader&utm_medium=email&utm_campaign=health&utm_content=button&utm_term=rate&gclid=sample&fbclid=a&msclkid=b&utm_id=c&UTM_SOURCE=d");
  assert.match(tagged, /2024 · 2 of 9 counties reporting/);
  assert.equal(tagged.match(/href="([^"]+)">Download CSV<\/a>/)![1]!.replaceAll("&amp;", "&"), exportLink);
  assert.match(await get("&utm_source=reader&comparison=observations"), /Tract example<\/th>/);
  const request = new URL(exportLink);
  const filters = JSON.parse(request.searchParams.get("filters")!).content.map((c: { content: { field: string; value: string } }) => [c.content.field, c.content.value]);
  assert.deepEqual(Object.fromEntries(filters), { measure_id: "rates/example", geo_type: "county", period: "2024", sex: "", race: "", age: "", other: "" });

  const rebased = await get("&comparison=counties&reference=42017&county=Bucks&county=Philadelphia&sex=Female");
  assert.match(rebased, /2024 · Female · 2 of 2 counties reporting/);
  assert.match(rebased, /Difference from Bucks County, PA \(percentage points\)/);
  assert.match(rebased, /<span>\+0\.7<\/span>/);
  assert.doesNotMatch(rebased, /98\.2|14\.3|12\.1|>No value</);

  const absent = await get("&comparison=counties&period=2025");
  assert.match(absent, /A county comparison needs two reported values/);
  assert.doesNotMatch(absent, /Difference from/);
  const out = await get("&page=19&unused=extra");
  assert.match(out, /href="\?measure=rates%2Fexample&amp;comparison=observations">Return to first page/);
  const firstLink = (content: string) => content.match(/href="\?([^"]+)">Return to first page/)![1]!.replaceAll("&amp;", "&");
  const a = await get("&page=9&county=42017&period=2024&sort=value&sort=ignored&county=42101&from_explorer=&utm_source=one");
  const b = await get("&period=2024&county=Bucks&county=Philadelphia&sort=value&page=9&from_explorer=&unused=two");
  assert.equal(firstLink(a), firstLink(b));
  assert.equal(firstLink(a), "measure=rates%2Fexample&period=2024&sort=value&from_explorer=&county=Bucks&county=Philadelphia");
  const views = a.match(/<nav class="measure-views"[^>]*>(.*?)<\/nav>/)![1]!;
  assert.doesNotMatch(views, /utm_source|page=|ignored/);
  assert.match(views, /county=Bucks&amp;county=Philadelphia/);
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
  assert.match(countyComparison("/discover/data", new URLSearchParams(), rows, "%", "2025"), /Difference from Philadelphia County, PA \(percentage points\)/);
});

test("notes stay beside their values, and a measure with wider geographies opens on counties", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  db.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  db.exec(`
    INSERT INTO datasets VALUES('regional:notes','Deaths','Public agency','https://example.org/',NULL,'Cite data','Publisher credit','observations','2026-12-01',NULL,5,'v');
    INSERT INTO measures VALUES('notes/both','regional:notes','Deaths','deaths','Mortality','n','["county","state"]','2024','2025',3),
      ('notes/one','regional:notes','Drug deaths','deaths','Mortality','n','["county","state"]','2024','2024',3);
    INSERT INTO geographies VALUES ('county:42101','county','42101','Philadelphia','42101'),('county:42017','county','42017','Bucks','42017'),('state:42','state','42','Pennsylvania','');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips,marks) VALUES
      ('notes/both','county:42101','2024','','','','',14,NULL,NULL,0,'42101','preliminary'),
      ('notes/both','county:42017','2024','','','','',12,NULL,NULL,0,'42017',''),
      ('notes/both','state:42','2024','','','','',98765,NULL,NULL,0,'',''),
      ('notes/one','county:42101','2024','Female','','','',5,NULL,NULL,0,'42101','calculated <b>'),
      ('notes/one','county:42101','2024','Male','','','',6,NULL,NULL,0,'42101',''),
      ('notes/one','state:42','2024','Male','','','',98765,NULL,NULL,0,'','');
  `);
  const binding = { prepare(sql: string) {
    const read = <T>(args: unknown[]) => Promise.resolve({ results: db.prepare(sql).all(...(args as never[])) as T[] });
    return { all: <T>() => read<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => read<T>(args) }) };
  } };
  const origin = "https://example.org";
  const get = async (params: string) => (await serveCommonsPage(new Request(origin + "/discover/data?measure=" + params), { VALLEY_DATA_DB: binding }, origin)).text();

  const compared = await get("notes%2Fboth");
  assert.match(compared, /14<br><small>preliminary<\/small>/);
  assert.doesNotMatch(compared, /98,765/);
  // No unstratified values to compare: the page still opens on counties, with the note in its own column.
  const opened = await get("notes%2Fone");
  assert.doesNotMatch(await get("notes%2Fone&utm_source=reader"), /98,765/);
  assert.match(opened, /<th scope="col">Note<\/th>/);
  assert.match(opened, /<td>calculated &lt;b&gt;<\/td>/);
  assert.doesNotMatch(opened, /98,765/);
  // Asking for every geography lists the state in the table and leaves it out of the bars.
  const every = await get("notes%2Fboth&comparison=observations");
  assert.match(every, /<td class="num">98,765<\/td>/);
  assert.doesNotMatch(every.match(/<svg viewBox="0 0 640[\s\S]*?<\/svg>/)![0], /98,765/);
  assert.match(every, /Philadelphia[^<]*: 14 deaths · preliminary<\/title>/);
});

test("large observation exports cover the sorted selection in exact windows and say when the total is a lower bound", async () => {
  const { measureDownloads } = await import("../src/data/commons-measure-comparison");
  const base = "https://example.org/api/data/v1/observations?filters=selected&sort=value%3Adesc";
  const result = { total: 2043, from: 2000, size: 100 };
  const { downloads } = measureDownloads(base, result, 43, 1000);
  assert.match(downloads, /Download this page as CSV.*Full selection in 3 CSV parts/s);
  const parts = [...downloads.matchAll(/href="([^"]+format=csv)"/g)].map(m => new URL(m[1]!.replaceAll("&amp;", "&")).searchParams);
  assert.deepEqual(parts.map(p => [p.get("from"), p.get("size")]), [["2000", "100"], ["0", "1000"], ["1000", "1000"], ["2000", "43"]]);
  assert.ok(parts.every(p => p.get("filters") === "selected" && p.get("sort") === "value:desc"));
  const large = measureDownloads(base, { ...result, total: 10000, total_is_lower_bound: true, from: 10100 }, 100, 1000);
  assert.match(large.downloads, /Rows 10,001–10,200.*lower bound/s);
  assert.doesNotMatch(large.downloads, /Full selection/);
});
