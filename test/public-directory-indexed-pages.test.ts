import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { researchFeed, researchQuery, type ResearchDb } from "../src/ingest/public-directory-research";

function directory(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file >= "0046" && file.endsWith(".sql")) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  sqlite.exec("BEGIN");
  for (let i = 0; i < 7297; i++) {
    const kind = i % 101 ? "publication" : "study";
    const id = `${kind}:${String(i).padStart(4, "0")}`;
    const activity = i % 50 ? `2026-11-${String(1 + i % 20).padStart(2, "0")}` : "";
    const added = `2026-12-${String(1 + i % 17).padStart(2, "0")}`;
    const county = i % 77 === 0 ? ["bucks"] : i % 15 === 0 ? ["philadelphia", "camden"] : i % 7 ? ["philadelphia"] : ["camden"];
    insert.run(id, kind, id, added, activity, "clinical-care", id, id, JSON.stringify({ id }), JSON.stringify({ county, topic: ["clinical-care"] }));
  }
  sqlite.exec("COMMIT; UPDATE study_visibility SET enabled=1");
  const refresh = () => sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  refresh();
  const queries: string[] = [];
  const db: ResearchDb = {
    prepare(sql) {
      queries.push(sql);
      const statement = sqlite.prepare(sql);
      return {
        all: async () => ({ results: statement.all() }),
        bind: (...args) => ({ all: async () => ({ results: statement.all(...args) }) }),
      };
    },
  };
  return { sqlite, db, refresh, queries };
}

test("a broad multi-value facet follows both ends of its date order", async (t) => {
  const { sqlite, db, queries } = directory(t);
  const read = (sort: string, page: number) => researchQuery(db,
    new URLSearchParams(`county=philadelphia&county=camden&kind=publication&sort=${sort}&page=${page}`), []);
  for (const column of ["activity", "added"]) {
    const source = () => sqlite.prepare(`SELECT v.id FROM research_visible v WHERE kind='publication'
      AND id IN (SELECT id FROM research_facets WHERE field='county' AND value IN ('philadelphia','camden'))
      ORDER BY v.${column} DESC,v.id`).all().map(({ id }) => id);
    const all = source();
    for (const requested of [1, 21, 150, 300, 10000]) {
      queries.length = 0;
      const result = await read(column, requested);
      const page = Math.min(requested, Math.ceil(all.length / 24));
      assert.equal(result.page, page);
      assert.equal(result.total, all.length);
      assert.deepEqual(result.items.map(({ record }) => record.id), all.slice((page - 1) * 24, page * 24));
      if (requested >= 300) assert.ok(queries.some(sql => sql.includes(`ORDER BY o.${column} ASC,o.id DESC`)));
      else assert.equal(queries.some(sql => sql.includes(`ORDER BY o.${column} DESC,o.id`)), requested !== 150);
    }
    sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(String(all[0]));
    assert.deepEqual((await read(column, 1)).items.map(({ record }) => record.id), source().slice(0, 24));
  }
  queries.length = 0;
  const sparse = await researchQuery(db, new URLSearchParams("county=philadelphia&county=camden&kind=study&page=999"), []);
  assert.equal(sparse.total, sqlite.prepare(`SELECT count(*) n FROM research_visible WHERE kind='study' AND id IN (
    SELECT id FROM research_facets WHERE field='county' AND value IN ('philadelphia','camden'))`).get()!.n);
  assert.ok(!queries.some(sql => sql.includes("ORDER BY o.activity")));
  sqlite.exec("UPDATE study_visibility SET enabled=0");
  const hidden = await researchQuery(db, new URLSearchParams("county=philadelphia&county=camden&kind=study"), []);
  assert.deepEqual(hidden, { items: [], counts: [], page: 1, total: 0 });
});

test("union counts follow resolved filters and the current visibility snapshot across pages", async (t) => {
  const { sqlite, db, refresh, queries } = directory(t);
  const kept = new Map<string, Response>();
  db.projections = { build: "same-build", store: {
    async match(key) { return kept.get(key.url)?.clone(); },
    async put(key, value) { kept.set(key.url, value); },
  } };
  const read = async (query: string, count: boolean) => {
    queries.length = 0;
    const result = await researchQuery(db, new URLSearchParams(query), []);
    assert.equal(queries.some(sql => sql.includes("count(DISTINCT group_id)")), count, query);
    return result;
  };
  const scope = "county=philadelphia&county=camden";
  const papers = scope + "&kind=publication";
  const first = await read(papers, true);
  const next = await read(papers + "&sort=added&page=2", false);
  assert.equal(next.total, first.total);
  assert.deepEqual(JSON.parse(JSON.stringify(first.counts)), next.counts);
  const all = await read(scope, true);
  assert.ok(all.total > first.total);
  await read(scope + "&page=3", false);
  await read("county=philadelphia&county=bucks&kind=publication", true);
  const id = first.items[0].record.id;
  sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(id);
  const removed = await read(papers, true);
  assert.equal(removed.total, first.total - 1);
  assert.ok(removed.items.every(item => item.record.id !== id));
  refresh();
  assert.equal((await read(papers, true)).total, removed.total);
  await read(papers + "&sort=name", false);
  sqlite.exec("UPDATE study_visibility SET enabled=0");
  assert.equal((await read(scope, true)).total, removed.total);
});

test("a large but sparse facet avoids walking past unrelated dates", async (t) => {
  const { sqlite, db, refresh, queries } = directory(t);
  const params = new URLSearchParams("county=philadelphia&county=camden&kind=publication&page=21");
  const expected = await researchQuery(db, params, []);
  sqlite.exec(`
    WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<52000)
    INSERT INTO research_listings
    SELECT 'other:'||n,'publication','Other','2099-01-01','2099-01-01','','other:'||n,'',
      json_object('id','other:'||n),'{}' FROM seq`);
  refresh();
  queries.length = 0;
  assert.deepEqual(await researchQuery(db, params, []), expected);
  assert.ok(!queries.some(sql => sql.includes("ORDER BY o.activity")));
});

test("the paired feed uses current added IDs across page boundaries and after withdrawal", async (t) => {
  const { sqlite, db, refresh, queries } = directory(t);
  const read = async (page: number, stored: boolean) => {
    queries.length = 0;
    const result = await researchFeed(db, new URLSearchParams(`county=philadelphia&topic=clinical-care&page=${page}`), []);
    const all = sqlite.prepare(`SELECT v.id FROM research_visible v WHERE EXISTS (
      SELECT 1 FROM research_facets WHERE id=v.id AND field='county' AND value='philadelphia'
    ) AND EXISTS (
      SELECT 1 FROM research_facets WHERE id=v.id AND field='topic' AND value='clinical-care'
    ) ORDER BY added DESC,id`).all().map(({ id }) => id);
    assert.equal(result.page, page);
    assert.equal(result.hasMore, all.length > page * 24);
    assert.deepEqual(result.items.map(({ record }) => record.id), all.slice((page - 1) * 24, page * 24));
    assert.equal(!queries.some(sql => sql.includes("OFFSET ?") && !sql.includes("research_pair_pages")), stored);
    return result;
  };
  const first = await read(1, true);
  await read(99, true);
  await read(100, true);
  sqlite.exec("UPDATE research_pair_pages SET generation='older' WHERE block=1");
  await read(100, false);
  refresh();
  await read(101, true);
  await read(10001, true);
  sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(first.items[0]!.record.id);
  sqlite.exec("UPDATE study_visibility SET enabled=0");
  await read(1, false);
  refresh();
  await read(1, true);
});

test("dense scoped dates read the last page directly and respect withdrawals", async (t) => {
  const { sqlite, db, refresh, queries } = directory(t);
  const kept = new Map<string, Response>();
  db.projections = { build: "dense-tail", store: {
    async match(key) { return kept.get(key.url)?.clone(); },
    async put(key, value) { kept.set(key.url, value); },
  } };
  for (const column of ["activity", "added"]) {
    const scope = `county=philadelphia&kind=publication&sort=${column}`;
    const source = () => sqlite.prepare(`SELECT v.id FROM research_visible v WHERE kind='publication'
      AND id IN (SELECT id FROM research_facets WHERE field='county' AND value='philadelphia')
      ORDER BY v.${column} DESC,v.id`).all().map(({ id }) => id);
    const read = async (requested: number, expected: unknown[]) => {
      queries.length = 0;
      const found = await researchQuery(db, new URLSearchParams(`${scope}&page=${requested}`), []);
      const page = Math.min(requested, Math.ceil(expected.length / 24));
      assert.equal(found.total, expected.length);
      assert.equal(found.page, page);
      assert.deepEqual(found.items.map(item => item.record.id), expected.slice((page - 1) * 24, page * 24));
      return found;
    };
    const expected = source();
    assert.ok(expected.length >= 6000);
    const last = await read(10000, expected);
    assert.equal(queries.length, 2);
    assert.match(queries[1]!, new RegExp(`ORDER BY o\\.${column} ASC,o.id DESC`));
    const removed = last.items.at(-1)!.record.id;
    const prepare = db.prepare;
    db.prepare = sql => {
      if (sql.includes(`ORDER BY o.${column} ASC,o.id DESC`)) {
        db.prepare = prepare;
        sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(String(removed));
      }
      return prepare(sql);
    };
    await read(10000, expected.filter(id => id !== removed));
    assert.ok(queries.length > 2, "the withdrawal invalidates the reverse read before it loads records");
    refresh();
    await read(10000, source());
    assert.equal(queries.length, 2);
  }
});

test("the first date-sorted text page batches its live counts and records", async (t) => {
  const { db, queries } = directory(t);
  const params = new URLSearchParams("q=publication&county=philadelphia&kind=publication&sort=added");
  const expected = await researchQuery(db, params, []);
  assert.ok(expected.total > 24);
  queries.length = 0;
  let batches = 0;
  db.batch = async statements => {
    batches++;
    assert.equal(statements.length, 2);
    return Promise.all(statements.map(statement => statement.all()));
  };
  assert.deepEqual(await researchQuery(db, params, []), expected);
  assert.equal(batches, 1);
  assert.equal(queries.length, 2);
});
