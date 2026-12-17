import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { similarCandidates, similarKey, similarMatch, similarText } from "../src/ingest/public-directory-discover";
import type { Listing } from "../src/ingest/public-directory-research";

const words = ["glioma", "perfusion", "mapping", "kidney", "transplant", "vessels", "asthma", "inhaler", "nursing", "workforce", "sepsis", "lactate"];

/** Records of every kind that share words, with stored lists as ops/similar_lists.py writes them. */
function directory(t: test.TestContext, migrate = true) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file >= "0046" && file.endsWith(".sql") && (migrate || file < "0061")) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  sqlite.exec("UPDATE study_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1");
  const insert = sqlite.prepare("INSERT INTO research_listings(id,kind,title,keywords,added,activity,topic,work_id,record,facets) VALUES(?,?,?,?,'','','',?,?,'{}')");
  const kinds = ["publication", "study", "dataset", "project"] as const;
  const items = new Map<string, Listing>();
  for (let i = 0; i < 120; i++) {
    const kind = kinds[i % 4]!, id = kind === "project" ? String(1000 + i) : `${kind}:${i}`;
    const title = [0, 1, 2].map((n) => words[(i * (n + 3) + n) % words.length]).join(" ") + " study " + (i % 7);
    const terms = [words[i % words.length]!, "Humans"];
    const record = kind === "project" ? { id, name: title, purpose: "Software for " + words[(i + 5) % words.length], topics: terms }
      : kind === "study" ? { id, title, conditions: terms } : kind === "dataset" ? { id, title, summary: "Data on " + words[(i + 2) % words.length] }
      : { id, title, terms };
    insert.run(id, kind, kind === "project" ? record.name! : title, terms.join(" "), id, JSON.stringify(record));
    items.set(id, { kind, record } as unknown as Listing);
  }
  const live = sqlite.prepare("SELECT rowid AS listing,rank AS score FROM research_search WHERE research_search MATCH ? ORDER BY rank LIMIT 24");
  const store = async () => {
    sqlite.exec("DELETE FROM research_similar; INSERT OR REPLACE INTO research_similar_state VALUES(1,'load',0)");
    const put = sqlite.prepare("INSERT INTO research_similar VALUES((SELECT rowid FROM research_listings WHERE id=?),?,?)");
    for (const [id, item] of items) {
      const { title, terms } = similarText(item), match = similarMatch(title, terms);
      if (!match) continue;
      const best = (live.all(match) as { listing: number; score: number }[]).sort((a, b) => a.score - b.score || a.listing - b.listing);
      put.run(id, await similarKey(match), JSON.stringify(best.map((row) => row.listing)));
    }
    sqlite.exec("UPDATE research_similar_state SET ready=1");
  };
  const queries: string[] = [];
  const statement = (sql: string, args: (string | number)[] = []): any => ({
    all: async () => { queries.push(sql); return { results: sqlite.prepare(sql).all(...args) }; },
    bind: (...next: (string | number)[]) => statement(sql, next),
  });
  const db = { prepare: (sql: string) => statement(sql) } as never;
  const plain = (rows: { id: string; record: string }[]) => rows.map((row) => row.id);
  /** The candidates the page shows, and the ones a live search finds now. */
  const both = async (id: string) => {
    const item = items.get(id)!;
    const { title, terms } = similarText(item), match = similarMatch(title, terms)!;
    const found = plain(await similarCandidates(db, item));
    const expected = sqlite.prepare(`SELECT v.id FROM (SELECT rowid AS listing,rank AS score FROM research_search WHERE research_search MATCH ? ORDER BY rank LIMIT 24) b
      JOIN research_listings l ON l.rowid=b.listing JOIN research_visible v ON v.id=l.id ORDER BY b.score,b.listing`).all(match).map((row) => row.id as string);
    return { found, expected };
  };
  /** Whether the page read the stored list: an emptied list shows nothing if it is used. */
  const usesStored = async (id: string) => {
    const listing = sqlite.prepare("SELECT rowid AS r FROM research_listings WHERE id=?").get(id)!.r;
    const kept = sqlite.prepare("SELECT best FROM research_similar WHERE listing=?").get(listing);
    sqlite.prepare("UPDATE research_similar SET best='[]' WHERE listing=?").run(listing);
    const { found, expected } = await both(id);
    if (kept) sqlite.prepare("UPDATE research_similar SET best=? WHERE listing=?").run(kept.best, listing);
    if (found.length) assert.deepEqual(found, expected, id);
    return !found.length;
  };
  return { sqlite, items, store, both, queries, usesStored };
}

test("stored lists give every record the candidates a live search gives, in one query", async (t) => {
  const { items, store, both, queries, sqlite } = directory(t);
  await store();
  let checked = 0;
  for (const id of items.keys()) {
    const { found, expected } = await both(id);
    assert.deepEqual(found, expected, id);
    checked += found.length > 1 ? 1 : 0;
  }
  assert.ok(checked > 100);
  assert.equal(queries.length, items.size);
  // The stored list is what the page reads: a planted list is served as stored.
  const [first] = [...items.keys()];
  sqlite.exec(`UPDATE research_similar SET best='[3,2,1]' WHERE listing=(SELECT rowid FROM research_listings WHERE id='${first}')`);
  assert.deepEqual((await both(first!)).found, sqlite.prepare("SELECT id FROM research_listings WHERE rowid IN (3,2,1) ORDER BY rowid DESC").all().map((r) => r.id));
});

test("removals, restored records and visibility switches apply on the next request", async (t) => {
  const { store, both, sqlite, items, usesStored } = directory(t);
  await store();
  let page = "", before: string[] = [];
  for (const id of items.keys()) {
    before = (await both(id)).found;
    page = id;
    if (["study:", "publication:", "dataset:"].every((kind) => before.some((other) => other !== id && other.startsWith(kind))) && before.some((other) => /^\d+$/.test(other))) break;
  }
  const study = before.find((id) => id.startsWith("study:"))!, paper = before.find((id) => id !== page && id.startsWith("publication:"))!;
  const dataset = before.find((id) => id.startsWith("dataset:"))!, project = before.find((id) => /^\d+$/.test(id))!;
  assert.ok(study && paper && dataset && project, before.join(" "));
  const check = async (gone: string[]) => {
    const { found, expected } = await both(page);
    assert.deepEqual(found, expected);
    for (const id of gone) assert.ok(!found.includes(id), id);
    assert.ok(await usesStored(page), "lists stay in use");
  };
  for (const [table, id] of [["publication_removals", paper], ["study_removals", study], ["dataset_removals", dataset]] as const) {
    sqlite.prepare(`INSERT INTO ${table}(id) VALUES(?)`).run(id);
    await check([id]);
    sqlite.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
    await check([]);
    assert.ok((await both(page)).found.includes(id), id + " restored");
  }
  sqlite.prepare("INSERT INTO public_directory_removals(github_id) VALUES(?)").run(project);
  await check([project]);
  sqlite.exec("DELETE FROM public_directory_removals");
  for (const [table, kind] of [["study_visibility", "study:"], ["dataset_visibility", "dataset:"], ["regional_data_visibility", "regional:"]] as const) {
    sqlite.exec(`UPDATE ${table} SET enabled=0`);
    await check(before.filter((id) => id.startsWith(kind)));
    sqlite.exec(`UPDATE ${table} SET enabled=1`);
    await check([]);
  }
  assert.deepEqual((await both(page)).found, before);
});

test("changed, new and deleted text switches stored lists off until the next load", async (t) => {
  const { store, sqlite, usesStored, items } = directory(t);
  const ids = [...items.keys()];
  const changes: [string, () => void][] = [
    ["changed title", () => sqlite.exec("UPDATE research_listings SET title=title||' sepsis' WHERE id='study:1'")],
    ["changed keywords", () => sqlite.exec("UPDATE research_listings SET keywords='asthma' WHERE id='dataset:2'")],
    ["new record", () => sqlite.exec("INSERT INTO research_listings(id,kind,title,keywords,added,activity,topic,work_id,record,facets) VALUES('publication:new','publication','glioma perfusion asthma','','','','','publication:new','{\"id\":\"publication:new\",\"title\":\"glioma perfusion asthma\",\"terms\":[]}','{}')")],
    ["deleted record", () => sqlite.exec("DELETE FROM research_listings WHERE id='publication:4'")],
  ];
  for (const [name, change] of changes) {
    await store();
    assert.ok(await usesStored(ids[0]!), name + ": stored before");
    change();
    assert.equal(sqlite.prepare("SELECT count(*) n FROM research_similar_state").get()!.n, 0, name);
    for (const id of ids.filter((id) => id !== "publication:4").slice(0, 30)) assert.ok(!(await usesStored(id)), name + " " + id);
  }
  assert.equal(sqlite.prepare("SELECT count(*) n FROM research_similar WHERE listing NOT IN (SELECT rowid FROM research_listings)").get()!.n, 0);
  // Dates and other record fields leave the lists in use, but a record whose words changed ranks live.
  await store();
  sqlite.exec("UPDATE research_listings SET activity='2030-01-01',record=json_set(record,'$.published','2030') WHERE kind='publication'");
  assert.ok(await usesStored("publication:0"));
  sqlite.exec("UPDATE research_listings SET record=json_set(record,'$.terms',json('[\"lactate\"]')) WHERE id='publication:0'");
  items.set("publication:0", { kind: "publication", record: { id: "publication:0", title: (items.get("publication:0")!.record as { title: string }).title, terms: ["lactate"] } } as unknown as Listing);
  assert.ok(!(await usesStored("publication:0")));
  assert.ok(await usesStored("publication:8"));
  // A load in progress is not used.
  sqlite.exec("UPDATE research_similar_state SET ready=0");
  assert.ok(!(await usesStored("publication:8")));
});

test("pages rank live while the table is missing, empty or partly loaded", async (t) => {
  const missing = directory(t, false);
  for (const id of [...missing.items.keys()].slice(0, 20)) {
    const { found, expected } = await missing.both(id);
    assert.deepEqual(found, expected);
  }
  const { store, both, sqlite, items } = directory(t);
  for (const id of [...items.keys()].slice(0, 20)) { const r = await both(id); assert.deepEqual(r.found, r.expected); }
  await store();
  sqlite.exec("DELETE FROM research_similar WHERE listing%2=0");
  for (const id of items.keys()) { const r = await both(id); assert.deepEqual(r.found, r.expected, id); }
});
