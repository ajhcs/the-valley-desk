import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { researchActivityView } from "../src/data/commons-research";
import { kindBreakdown, summarize } from "../src/ingest/public-directory-entity";
import { figureFields, publicationFigures } from "../src/ingest/public-directory-publications";
import { researchQuery } from "../src/ingest/public-directory-research";

function directory(t: test.TestContext, legacy = false) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations").sort()) {
    if (file >= "0046" && (!legacy || file < "0059") && file.endsWith(".sql")) sql.exec(readFileSync("migrations/" + file, "utf8"));
  }
  const statements: string[] = [];
  const db = {
    prepare(query: string) {
      const all = async <T>(...params: unknown[]) => {
        statements.push(query);
        return { results: sql.prepare(query).all(...params as never[]) as T[] };
      };
      return { all, bind: (...params: unknown[]) => ({ all: <T>() => all<T>(...params) }) };
    },
  };
  const activity = async () => (await researchActivityView({ VALLEY_DESK_DB: db, PUBLICATIONS_PUBLIC_ENABLED: "true" })).content;
  const search = (kind: string) => researchQuery(db, new URLSearchParams({ kind }), []);
  const refresh = readFileSync("ops/research-summary.sql", "utf8");
  sql.exec(`
    UPDATE study_visibility SET enabled=1;
    INSERT INTO research_listings VALUES
      ('a','publication','First paper','2026','2025-01','topic','a','test','{"id":"a","venue":"First journal"}','{"county":["camden"],"institution":["uni"]}'),
      ('b','publication','Other paper','2026','2025-02','topic','b','test','{"id":"b","venue":"Other journal"}','{"county":["bucks"],"institution":["uni"]}'),
      ('c','study','Study','2026','2025-03','topic','c','test','{"id":"c"}','{"county":["camden"]}');
  `);
  sql.exec(refresh);
  return { sql, db, activity, search, refresh, statements };
}

test("the directory, search and Research activity stop using withdrawn figures until a refresh", async (t) => {
  const { sql, db, activity, search, refresh, statements } = directory(t);
  const summary = await summarize(db);
  assert.equal(summary.kinds.study?.works, 1);
  assert.equal((await kindBreakdown(db, summary)).institution.get("uni")?.get("publication"), 2);
  assert.match(await activity(), /First journal/);
  assert.ok(statements.every((query) => !query.includes("research_visible")), "current summaries need no live scans");

  sql.exec("INSERT INTO publication_removals(id) VALUES('a')");
  const removed = await summarize(db);
  assert.equal(removed.kinds.publication?.works, 1);
  assert.equal(removed.facets.county.find((row) => row.value === "camden")?.n, 1);
  const breakdown = await kindBreakdown(db, removed);
  assert.equal(breakdown.institution.get("uni")?.get("publication"), 1);
  assert.equal(breakdown.county.get("camden")?.get("publication"), undefined);
  assert.equal((await search("publication")).total, 1);
  assert.equal(await publicationFigures(db, figureFields.filters), undefined);
  assert.doesNotMatch(await activity(), /First journal/);

  sql.exec(refresh);
  assert.match(await activity(), /Other journal/);
  assert.doesNotMatch(await activity(), /First journal/);
  sql.exec("UPDATE study_visibility SET enabled=0");
  const hidden = await summarize(db);
  assert.equal(hidden.kinds.study, undefined);
  assert.equal((await kindBreakdown(db, hidden)).county.has("camden"), false);
  assert.equal((await search("study")).total, 0);
  assert.doesNotMatch(await activity(), /kind=study/);
});

test("older schemas recount partial withdrawals even if the collection stays visible", async (t) => {
  const { sql, db, activity, search, refresh } = directory(t, true);
  assert.match(await activity(), /First journal/);
  sql.exec("UPDATE study_visibility SET enabled=0");
  assert.equal((await summarize(db)).kinds.study, undefined);
  assert.equal((await search("study")).total, 0);
  sql.exec("UPDATE study_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1; UPDATE regional_data_visibility SET enabled=1");
  const insert = sql.prepare("INSERT INTO research_listings VALUES(?,?,'Listing','2026','2025-01','topic',?,'test',?,?)");
  for (const [kind, table, column] of [
    ["publication", "publication_removals", "id"],
    ["project", "public_directory_removals", "github_id"],
    ["study", "study_removals", "id"],
    ["dataset", "dataset_removals", "id"],
    ["regional-data", "regional_data_removals", "id"],
  ] as const) {
    const ids = kind === "project" ? ["11", "12"] : [kind + "-1", kind + "-2"];
    for (const id of ids) insert.run(id, kind, id, JSON.stringify({ id }), '{"county":["mercer"]}');
    sql.exec(refresh);
    sql.prepare(`INSERT INTO ${table}(${column}) VALUES(?)`).run(ids[0]);
    const visible = await summarize(db);
    assert.equal((await kindBreakdown(db, visible)).county.get("mercer")?.get(kind), 1);
    assert.equal((await search(kind)).total, sql.prepare("SELECT count(*) n FROM research_visible WHERE kind=?").get(kind)!.n);
    assert.equal(await publicationFigures(db, figureFields.activity), undefined, table);
    sql.exec(`DELETE FROM ${table}`);
  }
});
