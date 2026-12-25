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
  assert.match(overview.content,/50 open hospitals · 2 closed/);
  assert.match(overview.content,/1–12 of 52/);
  assert.equal((overview.content.match(/class="hai-row"/g) || []).length,12);
  assert.match(overview.content,/Unavailable means CMS did not report/);
  assert.match(overview.content,/Pin for comparison/);
  const pinned = await get("family=HAI_1&pin=310014");
  assert.match(pinned.content,/50 open hospitals · 2 closed/);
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
  assert.match(absent.content,/Results cannot be calculated for this reporting period\./);
  assert.match(absent.content,/CMS footnote crosswalk/);
  assert.doesNotMatch(absent.content,/class="hai-estimate"/);
  const legacy = new DatabaseSync(":memory:");
  t.after(() => legacy.close());
  assert.equal((await infectionView(adapter(legacy),new URLSearchParams())).status,404);
});

test("one fresh revision check shares all six families and withholds newly suppressed or held records", async (t) => {
  const { db } = reviewedDatabase();
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0018_infection_view_revision.sql","utf8"));
  const calls: string[] = [];
  const get = (qs: string) => infectionView({ prepare(query) {
    calls.push(query);
    return adapter(db).prepare(query);
  } }, new URLSearchParams(qs), db);
  const pair = "family=HAI_1&facility=310014";
  assert.match((await get(pair)).content, /0\.450<\/strong>/);
  assert.equal(calls.length,2);
  for (const family of ["HAI_1","HAI_2","HAI_3","HAI_4","HAI_5","HAI_6"]) {
    calls.length=0;
    assert.equal((await get("family="+family+"&county=42101&page=2")).status,200);
    assert.deepEqual(calls,["SELECT nonce FROM infection_view_revision WHERE id=1"]);
  }
  db.exec("UPDATE commons_records SET fields=json_set(fields,'$.components.sir.status','suppressed') WHERE id='health-measures:310014:hai_1:2025-01-01:2025-12-31'");
  const component = await get(pair);
  assert.match(component.content, /Suppressed<\/strong>/);
  assert.match(component.content, /CMS national benchmark comparison/);
  db.exec("UPDATE commons_records SET status='suppressed' WHERE id='health-measures:310014:hai_1:2025-01-01:2025-12-31'");
  const suppressed = await get(pair);
  assert.doesNotMatch(suppressed.content, /view=records&amp;id=health-measures%3A310014%3Ahai_1/);
  assert.match(suppressed.content, /No hospital records match/);
  db.exec("UPDATE commons_sources SET active=0");
  assert.equal((await get(pair)).status,404);
  db.exec("UPDATE commons_sources SET active=1,title='Updated CMS source'");
  assert.match((await get("family=HAI_2")).content, /Updated CMS source/);
  await assert.rejects(infectionView({ prepare() { throw new Error("overloaded"); } }, new URLSearchParams(pair), db), /overloaded/);
});

test("the guard changes on replacement, deletion and cross-source moves", async (t) => {
  const { db } = reviewedDatabase();
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0018_infection_view_revision.sql","utf8"));
  const nonce = () => db.prepare("SELECT nonce FROM infection_view_revision WHERE id=1").get()?.nonce;
  const changed = (sql: string) => {
    const previous = nonce();
    db.exec(sql);
    assert.notEqual(nonce(),previous);
  };
  const start = nonce();
  db.exec("INSERT INTO commons_sources SELECT 'other',source_id,publisher,title,url,reuse_evidence_url,attribution,loaded,revision,row_count,active FROM commons_sources");
  assert.equal(nonce(),start);
  changed("DELETE FROM commons_records WHERE id='health-measures:310014:hai_1:2025-01-01:2025-12-31'");
  changed("INSERT OR REPLACE INTO commons_records SELECT id,'other',source_id,subject_id,subject_type,record_type,period_start,period_end,county_fips,status,source_record_id,source_url,source_locator,fields FROM commons_records WHERE id='health-measures:310014:hai_2:2025-01-01:2025-12-31'");
  changed("UPDATE OR REPLACE commons_records SET id='health-measures:310014:hai_4:2025-01-01:2025-12-31' WHERE id='health-measures:310014:hai_2:2025-01-01:2025-12-31'");
  changed("UPDATE commons_sources SET active=0 WHERE track='health-measures'");
  changed("UPDATE commons_records SET track='other' WHERE id='health-measures:310014:hai_3:2025-01-01:2025-12-31'");
  const previous = nonce();
  db.exec("BEGIN; DELETE FROM commons_records WHERE track='health-measures'; ROLLBACK;");
  assert.equal(nonce(),previous);
});

test("a source hold between the revision check and fill discards the old revision", async (t) => {
  const { db } = reviewedDatabase();
  t.after(() => db.close());
  db.exec(readFileSync("migrations-data/0018_infection_view_revision.sql","utf8"));
  let heldDuringFill = false;
  const racing: CommonsDb = { prepare(query) {
    if (!heldDuringFill && query.includes("LEFT JOIN commons_records")) {
      heldDuringFill = true;
      db.exec("UPDATE commons_sources SET active=0");
    }
    return adapter(db).prepare(query);
  } };
  const params = new URLSearchParams("family=HAI_1&facility=310014");
  assert.equal((await infectionView(racing,params,db)).status,404);
  assert.equal(heldDuringFill,true);
  assert.equal((await infectionView(racing,params,db)).status,404);
});
