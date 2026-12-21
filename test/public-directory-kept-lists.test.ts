import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { researchQuery, sitemapPart } from "../src/ingest/public-directory-research";

/** 2,600 papers and 1,200 studies in one county: lists longer than one kept run of ids, and a kind small enough to be collected and sorted. */
function directory(t: test.TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file >= "0046" && file.endsWith(".sql")) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  sqlite.exec("BEGIN");
  for (let i = 0; i < 3800; i++) {
    const kind = i < 2600 ? "publication" : "study", id = `${kind}:${String(i).padStart(4, "0")}`;
    // Dates and titles repeat, so every order also depends on the id.
    const day = `20${10 + (i % 13)}-0${1 + (i % 9)}-1${i % 7}`, title = `${["Heart", "lung", "Brain"][i % 3]} cardiac report ${i % 40}`;
    insert.run(id, kind, title, `2026-0${1 + (i % 9)}-01`, day, "clinical-care", id, title,
      JSON.stringify({ id, title, published: day, first_posted: day }),
      JSON.stringify({ county: ["camden"], topic: [i % 2 ? "clinical-care" : "public-health"], institution: i % 5 ? ["uni"] : [] }));
  }
  sqlite.exec("COMMIT; UPDATE study_visibility SET enabled=1");
  const refresh = () => sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  refresh();
  const queries: string[] = [], entries = new Map<string, Response>();
  const statement = (sql: string, args: (string | number)[] = []): any => ({
    read: () => { queries.push(sql); return { results: sqlite.prepare(sql).all(...args) }; },
    all: async () => statement(sql, args).read(),
    bind: (...next: (string | number)[]) => statement(sql, next),
  });
  const db = { prepare: (sql: string) => statement(sql), batch: async (list: any[]) => list.map((item) => item.read()) };
  // One data version throughout: the kept ids must notice every change themselves.
  const kept = { ...db, projections: { build: "same", store: {
    match: async (request: Request) => entries.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => { entries.set(request.url, response.clone()); },
  } } };
  const get = (query: string, from: object = kept) => researchQuery(from as never, new URLSearchParams(query), []);
  const same = async (query: string) => {
    const plain = (result: object) => JSON.parse(JSON.stringify(result)), found = await get(query);
    assert.deepEqual(plain(found), plain(await get(query, db)), query);
    return found;
  };
  return { sqlite, refresh, queries, entries, kept, db, get, same };
}
const lists = ["county=camden", "county=camden&kind=publication", "county=camden&sort=name", "county=camden&sort=added", "kind=publication", "", "sort=name",
  "kind=study", "kind=study&sort=original", "kind=publication&sort=added", "county=camden&kind=publication&sort=name", "county=camden&topic=clinical-care", "county=camden&institution=uni&kind=publication&sort=original", "q=cardiac", "q=cardiac&kind=study"];

test("a page from kept ids is the page the database would have listed", async (t) => {
  const { same } = directory(t);
  for (const list of lists)
    for (const page of [2, 3, 21, 22, 49, 50, 51, 84, 85, 100, 101, 108, 109, 110, 120, 158, 159, 5000]) await same(`${list}&page=${page}`);
});

test("a nearby page of a long list neither sorts nor searches again", async (t) => {
  const { queries, get } = directory(t);
  for (const list of ["county=camden", "county=camden&kind=publication", "county=camden&topic=clinical-care", "q=cardiac"]) {
    await get(list + "&page=22");
    queries.length = 0;
    assert.equal((await get(list + "&page=23")).items.length, 24);
    if (list.includes("&topic=")) {
      assert.equal(queries.length, 1, list);
      assert.match(queries[0]!, /research_pair_pages/);
    } else {
      assert.ok(!queries.some((sql) => /MATCH|OFFSET|MATERIALIZED/.test(sql)), list + ": " + queries.join("\n"));
    }
  }
  // A sort outside the activity summary still reads the first page directly.
  queries.length = 0;
  await get("county=camden&topic=clinical-care&sort=name");
  assert.ok(!queries.some((sql) => sql.includes("json_each")));
});

test("the last pages of a long list read indexes alone, and only their own end", async (t) => {
  const { sqlite, queries, get } = directory(t);
  sqlite.exec(readFileSync("ops/research-filter-index.sql", "utf8"));
  for (const [list, index] of [["county=camden&kind=publication", "research_activity"], ["kind=publication&sort=added", "research_added"], ["", "research_activity"]]) {
    queries.length = 0;
    await get(list + "&page=5000");
    const sql = queries.find((query) => query.startsWith("SELECT o.id"))!;
    assert.match(sql, /ASC,o\.id DESC LIMIT/, list);
    const steps = sqlite.prepare("EXPLAIN QUERY PLAN " + sql).all(...Array(sql.split("?").length - 1).fill(0)).map((row) => String(row.detail));
    const listings = steps.filter((step) => /^(SCAN|SEARCH) (research_listings|l) /.test(step));
    assert.equal(listings.length, 2, steps.join("\n"));
    assert.match(listings[0]!, new RegExp("COVERING INDEX " + index));
    assert.match(listings[1]!, /COVERING INDEX research_filter_order/);
    assert.ok(!steps.some((step) => step.includes("TEMP B-TREE")), steps.join("\n"));
  }
});

test("a sitemap file is read once and follows every change", async (t) => {
  const { sqlite, refresh, queries, kept, db } = directory(t);
  const same = async (size = 1000, part = 2) => {
    const found = await sitemapPart(kept as never, "publication", size, part);
    assert.deepEqual(found.map((row) => ({ ...row })), (await sitemapPart(db as never, "publication", size, part)).map((row) => ({ ...row })));
    return found;
  };
  const [first] = await same();
  queries.length = 0;
  await sitemapPart(kept as never, "publication", 1000, 2);
  assert.ok(!queries.some((sql) => sql.includes("json_extract")), queries.join("\n"));
  for (const part of [1, 3, 4]) await same(1000, part);
  sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(first!.id);
  assert.ok(!(await same()).some((row) => row.id === first!.id));
  refresh();
  assert.ok(!(await same()).some((row) => row.id === first!.id));
  sqlite.exec("UPDATE research_listings SET record=json_set(record,'$.checked','2026-12-17') WHERE kind='publication'");
  assert.equal((await same())[0]!.checked, "2026-12-17");
  refresh();
  assert.equal((await same())[0]!.checked, "2026-12-17");
});

test("kept ids never outlive a removal, a visibility switch or a changed record", async (t) => {
  const { sqlite, refresh, same } = directory(t);
  const all = async () => { for (const list of lists) await same(list + "&page=22"); };
  const ids = async (query: string) => (await same(query)).items.map(({ record }) => record.id);
  for (const list of ["county=camden", "county=camden&kind=publication", "county=camden&topic=clinical-care", "q=cardiac"]) {
    const [gone] = await ids(list + "&page=22");
    sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(String(gone));
    assert.ok(!(await ids(list + "&page=22")).includes(gone!), list + " drops the withdrawn record at once");
    refresh();
    assert.ok(!(await ids(list + "&page=22")).includes(gone!), list + " after the next refresh");
    sqlite.exec("DELETE FROM publication_removals");
    await all();
    refresh();
    assert.ok((await ids(list + "&page=22")).includes(gone!), list + " restored");
  }
  await all();
  sqlite.exec("UPDATE study_visibility SET enabled=0");
  await all();
  assert.equal((await same("q=cardiac&kind=study&page=2")).total, 0);
  sqlite.exec("UPDATE study_visibility SET enabled=1");
  refresh();
  await all();
  // An import that has not refreshed the counts yet is read directly.
  sqlite.exec("UPDATE research_listings SET activity='2029-01-01' WHERE rowid%50=0");
  await all();
  refresh();
  await all();
});

test("a withdrawn record is not shown from kept ids even under a current generation", async (t) => {
  const { sqlite, get } = directory(t);
  const [first] = (await get("county=camden&page=22")).items;
  // Put the generation back as it was, as if the withdrawal had not been noticed.
  const marker = sqlite.prepare("SELECT * FROM research_summary_kinds WHERE scope_field='snapshot'").get()!;
  sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(String(first!.record.id));
  sqlite.prepare(`INSERT OR REPLACE INTO research_summary_kinds(${Object.keys(marker).join()}) VALUES(${Object.keys(marker).map(() => "?").join()})`).run(...Object.values(marker) as string[]);
  const { items } = await get("county=camden&page=22");
  assert.equal(items.length, 23);
  assert.ok(!items.some(({ record }) => record.id === first!.record.id));
});

test("nearby cold pages share sorted ids and still load their own visible records", { timeout: 5000 }, async t => {
  const { queries, kept, get, db } = directory(t);
  const paths = [2, 3, 4, 5].map(page => "county=camden&topic=clinical-care&sort=name&page=" + page);
  const gate = Promise.withResolvers<void>();
  let misses = 0;
  const store = {
    ...kept.projections.store,
    async match() {
      if (++misses === paths.length) gate.resolve();
      await gate.promise;
      return undefined;
    },
  };
  const shared = { ...db, projections: { ...kept.projections, directoryDb: db, store } };
  const results = await Promise.all(paths.map(path => get(path, shared)));
  assert.equal(queries.filter(sql => sql.includes("WITH matches AS")).length, 1);
  assert.equal(queries.filter(sql => sql.includes("id IN (SELECT value FROM json_each")).length, paths.length);
  for (const [i, path] of paths.entries())
    assert.deepEqual(JSON.parse(JSON.stringify(results[i])), JSON.parse(JSON.stringify(await get(path, db))));
});
