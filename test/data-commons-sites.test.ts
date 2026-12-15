import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { serveCommonsPage } from "../src/data/commons";

test("county comparison cells lead to the same filtered categories, rows and exports", async (t) => {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  sql.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  const id = "regional:hrsa-health-center-sites";
  sql.prepare("INSERT INTO datasets VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run(id, "Health centers", "HRSA", "https://example.org/sites", null, "Cite HRSA", "HRSA sites.", "places", "2026-12-01", null, 2200, "revision");
  const insert = sql.prepare("INSERT INTO places VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
  for (let i = 0; i < 2200; i++) {
    const name = "Location " + String(i).padStart(4, "0");
    insert.run(id, String(i), name, i % 2 === 0 ? "Clinic" : "Mobile", "", "", "", i < 1200 ? "42101" : "42017", i < 2100 ? 39.95 : null, i < 2100 ? -75.16 : null, "", "{}");
  }
  const db = {
    prepare(statement: string) {
      const all = async <T>(...args: unknown[]) => ({ results: sql.prepare(statement).all(...args as never[]) as T[] });
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const origin = "https://example.org";
  const read = async (query: string) => (await serveCommonsPage(new Request(origin + "/discover/data?" + query), { VALLEY_DATA_DB: db }, origin)).text();
  const hub = await read("view=sites");
  assert.match(hub, /places=regional%3Ahrsa-health-center-sites&amp;county=Philadelphia"[^>]+aria-label="Health centers, Philadelphia County, 1,200 listed sites"/);
  const focus = await read("view=sites&county=42101");
  assert.match(focus, /Sites listed in Philadelphia County/);
  assert.match(focus, /1,200 entries in Philadelphia County in Health centers/);
  assert.match(focus, />54.5%<\/b>/);
  sql.exec("UPDATE places SET address='1 Main St, PHILADELPHIA, PA 19103', city='Philadelphia', zip='19103' WHERE name='Location 0000'");
  const filtered = await read("places=" + id + "&county=Philadelphia&category=Clinic");
  assert.match(filtered, /<td>1 Main St, PHILADELPHIA, PA 19103<\/td>/);
  assert.match(filtered, /600 sites in Philadelphia County · Clinic<\/strong> · 2,200 in the full list/);
  assert.doesNotMatch(filtered, /County counts|data-tip="Bucks:/);
  assert.ok(filtered.indexOf("Change county") < filtered.indexOf('id="site-map"'));
  assert.ok(filtered.indexOf('href="#site-addresses"') < filtered.indexOf('id="site-map"'));
  assert.ok(filtered.indexOf('id="site-table"') < filtered.indexOf("HRSA sites."));
  assert.match(filtered, /Table view/);
  assert.match(focus, /county=Philadelphia">Health centers/);
  assert.match(filtered, /600 of 600 sites in this selection have coordinates/);
  assert.doesNotMatch(filtered, /Location 0001/);
  const second = await read("places=" + id + "&page=2");
  assert.match(second, /100 of 100 sites on this page have coordinates/);
  assert.match(second, /Location 0100/);
  assert.doesNotMatch(second, /Location 0099/);
  assert.match(second, /size=100&amp;from=100&amp;format=csv">Download this page as CSV/);
  assert.match(second, /page=1">Previous/);
  const last = await read("places=" + id + "&page=22");
  assert.match(last, /0 of 100 sites on this page have coordinates/);
  assert.doesNotMatch(last, /class="viz-dot"/);
  assert.match(last, /Map unavailable/);
  sql.exec("INSERT INTO datasets VALUES('regional:pa-nursing-homes','Nursing homes','PA DOH','https://example.org/pa',NULL,'','','places','2026-12-01',NULL,0,'revision')");
  const camden = await read("view=sites&county=Camden");
  assert.match(camden, /Outside coverage/);
  assert.match(camden, /0 entries in Camden County in Health centers/);
  assert.match(camden, /view=sites">All counties/);
  sql.exec("UPDATE datasets SET row_count=2201 WHERE id='regional:hrsa-health-center-sites'");
  assert.match(await read("view=sites&county=Camden"), /Unknown/);
});
