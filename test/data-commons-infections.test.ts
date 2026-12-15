import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { infectionView } from "../src/data/commons-infections";
import type { CommonsDb } from "../src/data/commons";

function adapter(db: DatabaseSync): CommonsDb {
  return {
    prepare(sql: string) {
      const all = async <T>(...args: unknown[]) => ({ results: db.prepare(sql).all(...args as string[]) as T[] });
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
}
function reviewedDatabase() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql","utf8"));
  db.exec(`INSERT INTO commons_sources VALUES ('health-measures','cms-hospital-hai-2026-11','CMS','Healthcare Associated Infections - Hospital',
    'https://data.cms.gov/provider-data/dataset/77hc-ibv8','https://data.cms.gov',NULL,'2026-12-01','r1',312,1)`);
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const line of readFileSync("scripts/regional-data/waves/health-measures/records.jsonl","utf8").trim().split("\n")) {
    const r = JSON.parse(line);
    insert.run(r.id,"health-measures",r.source_id,r.subject_id,r.subject_type,r.record_type,r.period_start,r.period_end,r.county_fips,r.status,r.source_record_id,r.source_url,r.source_locator,JSON.stringify(r.fields));
  }
  return { db, get: (qs: string) => infectionView(adapter(db),new URLSearchParams(qs)) };
}
test("CMS compares only the selected infection and period, counts each hospital once and retains the source precision and classification", async (t) => {
  const { db,get } = reviewedDatabase();
  t.after(() => db.close());
  const overview = await get("");
  assert.equal(overview.status,200);
  assert.match(overview.content,/52 hospitals/);
  assert.match(overview.content,/1–12 of 52/);
  assert.equal((overview.content.match(/class="hai-row"/g) || []).length,12);
  assert.match(overview.content,/Unavailable means CMS did not report/);
  assert.match(overview.content,/Pin for comparison/);
  const pinned = await get("family=HAI_1&pin=310014");
  assert.match(pinned.content,/52 hospitals/);
  assert.match(pinned.content,/pin=310014&amp;page=2/);
  assert.match((await get("family=HAI_1&county=34007&pin=310014")).content,/facility=310014&amp;peer=310029#infection-results/);
  assert.doesNotMatch((await get("family=HAI_1&county=42101&pin=310014")).content,/Pinned ·|pin=310014/);
  const pair = await get("family=HAI_1&facility=310014&peer=310029&county=34007");
  assert.equal((pair.content.match(/Dashed reference at 1/g) || []).length, 1);
  assert.equal((pair.content.match(/class="hai-reference"/g) || []).length, 2);
  assert.match(pair.content, /<summary>Source and chart key<\/summary>/);
  assert.match(pair.content,/Unpin/);
  assert.match(pair.content,/2 hospitals/);
  assert.equal((pair.content.match(/class="hai-row"/g) || []).length,2);
  assert.match(pair.content,/0\.450<\/strong>/);
  assert.match(pair.content,/Lower 0\.219 · Upper 0\.825/);
  assert.match(pair.content,/Better than the National Benchmark<\/span>/);
  assert.match(pair.content,/view=records&amp;id=health-measures%3A310014%3Ahai_1/);
  assert.equal((await get("family=HAI_1&period=2024")).status,404);
  assert.match((await get("county=34015")).content,/No hospital records match/);
  assert.equal((await get("family=HAI_8")).status,404);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await get("")).status,404);
});

test("CMS distinguishes a reported zero with only an upper bound from an unreported ratio", async (t) => {
  const { db,get } = reviewedDatabase();
  t.after(() => db.close());
  const zero = await get("family=HAI_2&facility=310031");
  assert.match(zero.content,/0\.000<\/strong>/);
  assert.match(zero.content,/Lower Unavailable(?: <span[^<]*<\/span>)? · Upper 1\.418/);
  assert.equal((zero.content.match(/class="hai-limit"/g) || []).length,1);
  assert.doesNotMatch(zero.content,/class="hai-span"/);
  const absent = await get("family=HAI_4&facility=310029");
  assert.match(absent.content,/No reported ratio/);
  assert.match(absent.content,/CMS note 13/);
  assert.match(absent.content,/CMS footnote crosswalk/);
  assert.doesNotMatch(absent.content,/class="hai-estimate"/);
  const legacy = new DatabaseSync(":memory:");
  t.after(() => legacy.close());
  assert.equal((await infectionView(adapter(legacy),new URLSearchParams())).status,404);
});
