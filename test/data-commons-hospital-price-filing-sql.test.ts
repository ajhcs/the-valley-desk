import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import type { CommonsDb } from "../src/data/commons";
import { indexedFileRows } from "../src/data/filing-rows";

const revision = "a".repeat(64);
const digest = "b".repeat(64);
const first = "1".repeat(16);
const second = "2".repeat(16);
const withdrawn = "3".repeat(16);
const held = "4".repeat(16);
const wrongSource = "5".repeat(16);
const wrongType = "6".repeat(16);
const staged = "7".repeat(16);
const missing = "8".repeat(16);

function reads(db: DatabaseSync) {
  const calls: { sql: string; args: string[] }[] = [];
  const d1: CommonsDb = { prepare(sql) {
    const statement = (args: unknown[]) => ({ async all<T>() {
      calls.push({ sql, args: args as string[] });
      return { results: db.prepare(sql).all(...args as string[]) as T[] };
    } });
    return { ...statement([]), bind: (...args) => statement(args) };
  } };
  return { d1, calls };
}

function filings(db: DatabaseSync) {
  for (const file of ["0003_reviewed_records", "0009_code_meanings", "0015_code_price_links"]) {
    db.exec(readFileSync(`migrations-data/${file}.sql`, "utf8"));
  }
  db.exec(`INSERT INTO commons_sources VALUES
    ('hospital-prices','current','Current','Files','https://example.com','https://example.com',NULL,'today','r',1,1),
    ('hospital-prices','withdrawn','Withdrawn','Files','https://example.com','https://example.com',NULL,'today','r',1,0);
    INSERT INTO code_meaning_release VALUES(1,1,'revision','today','{}');`);
  db.prepare(`INSERT INTO code_price_link_builds VALUES(1,?,'today',6,1,1,1),(2,?,'today',1,1,1,0)`).run(revision, revision);
  db.prepare(`INSERT INTO code_price_link_release VALUES(1,1,?,'today')`).run(revision);
  const record = db.prepare(`INSERT INTO commons_records VALUES(?,'hospital-prices',?,?,'hospital_price_file',?,NULL,NULL,NULL,?,?,'https://example.com','file','{}')`);
  const file = db.prepare(`INSERT INTO code_price_files VALUES(?,?,?,?,?)`);
  for (const id of [first, second, withdrawn, held, wrongSource, wrongType, staged]) {
    const source = id === withdrawn ? "withdrawn" : "current";
    record.run(id, source, id, id === wrongType ? "other" : "hospital-price-file", id === held ? "unavailable" : "reported", id);
    file.run(id === staged ? 2 : 1, id, digest, id === wrongSource ? "withdrawn" : source, id);
  }
  db.prepare(`INSERT INTO drug_price_files VALUES(1,'J9271',?,'{}'),(1,'J9272',?,'{}'),(2,'J9271',?,'{}')`).run(first, first, second);
}

test("filing lookup walks keyed rows for each unique ID and preserves the singleton path", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  filings(db);
  const { d1, calls } = reads(db);
  assert.equal((await indexedFileRows(d1, ["bad", "A".repeat(16)], true)).size, 0);
  assert.equal(calls.length, 0);
  const singleton = await indexedFileRows(d1, [first, first, "bad"], false);
  assert.deepEqual(calls[0]!.args, [first]);
  assert.doesNotMatch(calls[0]!.sql, /json_each|drug_price_files/);
  assert.equal(singleton.get(first)?.sha256, digest);
  assert.equal(singleton.get(first)?.has_drugs, undefined);

  const ids = [second, first, withdrawn, held, wrongSource, wrongType, staged, missing];
  const batch = await indexedFileRows(d1, [...ids, first, "bad"], true);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]!.args, [JSON.stringify(ids)]);
  assert.deepEqual([...batch.keys()].sort(), [first, second]);
  assert.equal(batch.get(first)?.has_drugs, 1);
  assert.equal(batch.get(second)?.has_drugs, 0);
  assert.equal(batch.get(second)?.id, second);
  for (const { sql, args } of calls) {
    const plan = db.prepare("EXPLAIN QUERY PLAN " + sql).all(...args).map(row => row.detail).join("\n");
    assert.match(plan, /SEARCH f USING PRIMARY KEY \(generation=\? AND id=\?\)/);
    assert.match(plan, /SEARCH r USING INDEX \S+ \((?:[^)]* AND )?id=\?\)/);
    assert.match(plan, /SEARCH s USING PRIMARY KEY \(track=\? AND source_id=\?\)/);
    assert.doesNotMatch(plan, /SCAN [lbfrs]\b/);
    if (sql.includes("drug_price_files")) assert.match(plan, /SEARCH d USING COVERING INDEX drug_price_files_file/);
  }

  db.prepare("UPDATE commons_sources SET active=0 WHERE source_id='current'").run();
  assert.equal((await indexedFileRows(d1, ids, true)).size, 0);
  db.prepare("UPDATE commons_sources SET active=1 WHERE source_id='current'").run();
  db.exec("UPDATE code_meaning_release SET generation=2");
  const switchedDrugs = await indexedFileRows(d1, ids, true);
  assert.equal(switchedDrugs.get(first)?.has_drugs, 0);
  assert.equal(switchedDrugs.get(second)?.has_drugs, 1);

  db.prepare("UPDATE code_price_link_release SET revision=?").run(digest);
  assert.equal((await indexedFileRows(d1, ids, false)).size, 0);
  db.prepare("UPDATE code_price_link_release SET revision=?,generation=2").run(revision);
  assert.equal((await indexedFileRows(d1, ids, false)).size, 0);
  db.exec("UPDATE code_price_link_builds SET sealed=1 WHERE generation=2");
  assert.deepEqual([...await indexedFileRows(d1, ids, false)].map(([id]) => id), [staged]);
});

test("filing index tolerates missing legacy tables and propagates other direct lookup failures", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const { d1 } = reads(db);
  assert.equal((await indexedFileRows(d1, [first, second], true)).size, 0);
  filings(db);
  db.exec("DROP TABLE drug_price_files");
  assert.deepEqual([...(await indexedFileRows(d1, [first, second], false)).keys()], [first, second]);
  await assert.rejects(indexedFileRows(d1, [first, second], true), /no such table: drug_price_files/);
  d1.prepare = () => { throw new Error("D1_ERROR: overloaded"); };
  await assert.rejects(indexedFileRows(d1, [first, second], false), /D1_ERROR: overloaded/);
});
