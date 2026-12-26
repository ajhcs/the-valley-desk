import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { serveDataAnswer } from "../src/data/commons-answers";

const current = "/discover/data/answers/poverty-insurance";
const edition = current + "/2020-2024";
const folder = "public/data-answers/poverty-insurance/2020-2024/";
const get = (path: string) => serveDataAnswer(new Request("https://example.org" + path), "https://example.org", undefined, {});
const format = (n: number) => n.toLocaleString("en-US");

test("each income group displays both counts, 90% margins, share and estimated share margin", async t => {
  const db = new DatabaseSync(folder + "census.sqlite", { readOnly: true });
  t.after(() => db.close());
  const groups = db.prepare("SELECT * FROM county_groups ORDER BY county_fips,age,income_line").all();
  assert.equal(groups.length, 135);
  const pages = new Map<string, string>();
  for (const group of groups) {
    const url = edition + "?county=" + group.county_fips + "&age=" + group.age;
    if (!pages.has(url)) pages.set(url, await get(url).text());
    const text = pages.get(url)!;
    const tr = text.split("<tbody>")[1]!.split("</tr>")[(Number(group.income_line)-2)/10]!;
    assert.ok(tr.includes(format(Number(group.uninsured)) + "<small>± " + format(Number(group.uninsured_moe90))), url);
    assert.ok(tr.includes(format(Number(group.population)) + "<small>± " + format(Number(group.population_moe90))), url);
    assert.ok(tr.includes(Number(group.share_pct).toFixed(1)+"%<small>± "+Number(group.share_moe90_pp).toFixed(1)+" pp"), url);
  }
  assert.equal(pages.size, 27);
  const page = await get(current).text();
  assert.match(page, /23,551<\/strong> of 180,993/);
  assert.match(page, /2020–2024 five-year estimate/);
  assert.match(page, /371 of 1,449 tracts/);
  assert.match(page, /not endorsed or certified/);
  for (const filters of ["county=42017000000", "tract=42101029200", "age=under18", "county=34005&county=42017"]) {
    assert.equal(get(edition + "?" + filters).status, 400);
  }
  assert.equal(get(current + "/2024").status, 404);
});

test("all native Census fields are queryable with geographic keys and published zeros intact", t => {
  const db = new DatabaseSync(folder+"census.sqlite", { readOnly: true });
  t.after(() => db.close());
  const rows = db.prepare("SELECT * FROM census ORDER BY rowid").all();
  const [header, ...csv] = readFileSync(folder+"census.csv","utf8").trim().split("\n");
  assert.equal(rows.length,1458);
  assert.equal(rows.filter(r => r.geo_type === "county").length,9);
  assert.equal(rows.filter(r => r.geo_type === "tract" && r.C27016_E006 === 0).length,36);
  assert.equal(rows.filter(r => r.geo_type === "tract" && r.C27016_E008 === 0).length,578);
  assert.equal(Object.keys(rows[0]!).join(","),header);
  assert.deepEqual(rows.map(r => Object.values(r).join(",")), csv);
  for (const line of readFileSync(folder+"SHA256SUMS.txt","utf8").trim().split("\n")) {
    const [hash,name] = line.split("  ");
    assert.equal(createHash("sha256").update(readFileSync(folder+name)).digest("hex"),hash);
  }
});
