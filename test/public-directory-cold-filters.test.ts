import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { matchInsight, researchQuery, type ResearchDb } from "../src/ingest/public-directory-research";

const refs = [{ id: "uni", name: "Example University", aliases: ["Example U"], sites: [] }];
const pair = "county=philadelphia&institution=uni";

function directory(t: test.TestContext, papers: number) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync("ops/directory-removals.sql", "utf8"));
  for (const file of readdirSync("migrations").sort())
    if (file >= "0046" && file.endsWith(".sql")) sqlite.exec(readFileSync("migrations/" + file, "utf8"));
  const insert = sqlite.prepare("INSERT INTO research_listings VALUES(?,?,?,?,?,?,?,?,?,?)");
  sqlite.exec("BEGIN");
  const add = (kind: string, i: number) => {
    const id = kind + ":" + String(i).padStart(4, "0");
    const county = i % 11 ? "philadelphia" : "camden", institution = i % 13 ? "uni" : "other";
    const topic = i % 2 ? "clinical-care" : "public-health";
    const title = ["Beta", "alpha", "ALPHA", "delta"][i % 4]!;
    const added = "2026-01-0" + (1 + i % 6), activity = kind !== "regional-data" && i % 7 ? "202" + (i % 5) + "-03-01" : "";
    const original = i % 8 ? "201" + (i % 9) + "-06-01" : "";
    const status = i % 3 ? "COMPLETED" : "RECRUITING";
    const open = kind === "publication" && i % 3 !== 0;
    const record = { id, title, status, open_access: { url: open ? "https://example.org/" + id : null }, published: original, first_posted: original, released: original, publisher_created: original,
      ...(kind === "regional-data" ? { publisher_updated: null } : {}) };
    // The preprint points at its paper through a version facet. Two listings can be one work.
    const work = kind === "publication" && i === 2 ? "publication:0001" : id;
    const version = kind === "publication" && i === 1 ? ["publication:0002"] : [];
    insert.run(id, kind, title, added, activity, topic, work === id ? id : "?", title, JSON.stringify(record),
      JSON.stringify({ county: [county], institution: [institution], topic: [topic], version }));
    return { kind, id, county, institution, topic, title, added, activity, original, status, open, work, record };
  };
  const rows = [
    ...Array.from({ length: papers }, (_, i) => add("publication", i + 1)),
    ...Array.from({ length: 41 }, (_, i) => add("study", i + 1)),
    // Tied kind totals must keep the same order in the API.
    add("dataset", 1), add("dataset", 2), add("regional-data", 1), add("regional-data", 2),
  ];
  sqlite.exec("COMMIT; UPDATE study_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1; UPDATE regional_data_visibility SET enabled=1");
  const refresh = () => sqlite.exec(readFileSync("ops/research-summary.sql", "utf8"));
  refresh();
  const cache = new Map<string, Response>();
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
    projections: { build: "unchanged", store: {
      match: async key => cache.get(key.url)?.clone(),
      put: async (key, value) => { cache.set(key.url, value.clone()); },
    } },
  };

  // Compute the answer directly from the input rows, independently of SQLite, directory views and summaries.
  const compare = async (query: string, expected: typeof rows, requested = 1, sort = "activity") => {
    const params = new URLSearchParams(query);
    params.set("page", String(requested));
    if (sort !== "activity") params.set("sort", sort);
    const actual = await researchQuery(db, params, refs);
    const counts = [...new Set(expected.map(row => row.kind))].map(kind => {
      const members = expected.filter(row => row.kind === kind);
      return { kind, n: members.length, works: new Set(members.map(row => row.work)).size };
    });
    const key = (row: typeof rows[number]) => sort === "name" ? row.title.toLowerCase()
      : sort === "added" ? row.added : sort === "original" ? row.original : row.activity;
    const sorted = [...expected].sort((a, b) => {
      if (key(a) === key(b)) return a.id < b.id ? -1 : a.id === b.id ? 0 : 1;
      return (key(a) < key(b) ? -1 : 1) * (sort === "name" ? 1 : -1);
    });
    const page = Math.min(requested, Math.max(1, Math.ceil(sorted.length / 24)));
    const items = sorted.slice(24 * (page - 1), 24 * page).map(({ kind, record }) => ({ kind, record }));
    const result = { counts: counts.sort((a, b) => b.n - a.n), total: expected.length, page, items };
    assert.deepEqual({ ...actual, counts: actual.counts.map(row => ({ ...row })) }, result, params.toString());
    assert.equal(JSON.stringify(actual), JSON.stringify(result), params.toString());
  };
  const matched = rows.filter(row => row.county === "philadelphia" && row.institution === "uni");
  return { sqlite, rows, matched, compare, refresh, cache, db, queries };
}

test("cold two-facet queries preserve each listing, distinct works and page boundaries in every order", async t => {
  const { rows, matched, compare, cache, db, sqlite, queries } = directory(t, 3000);
  const publications = matched.filter(row => row.kind === "publication");
  assert.ok(publications.length > 2400);
  assert.equal(await matchInsight(db, new URLSearchParams(pair), refs), undefined);
  for (const sort of ["activity", "original", "name", "added"])
    for (const page of [1, 2, 100, 101, 5000]) {
      cache.clear();
      queries.length = 0;
      await compare(pair + "&kind=publication", publications, page, sort);
      const stored = sort === "activity" || sort === "added";
      assert.equal(queries.some(sql => sql.includes("research_pair_pages")), stored);
      assert.equal(queries.some(sql => sql.includes("WITH matches AS")), !stored);
    }
  await compare(pair, matched);
  await compare("institution=uni&topic=clinical-care", rows.filter(row => row.institution === "uni" && row.topic === "clinical-care"));
  await compare("topic=clinical-care&county=philadelphia", rows.filter(row => row.county === "philadelphia" && row.topic === "clinical-care"), 2);
  await compare("institution=Example+U&county=philadelphia", matched, 2);
  await compare(pair + "&kind=__datasets", matched.filter(row => ["dataset", "regional-data"].includes(row.kind)));
  await compare(pair + "&kind=study", matched.filter(row => row.kind === "study"));
  await compare(pair + "&kind=study&status=recruiting", matched.filter(row => row.kind === "study" && row.status === "RECRUITING"));
  await compare(pair + "&topic=clinical-care", matched.filter(row => row.topic === "clinical-care"), 2);
  queries.length = 0;
  await compare("county=camden&institution=uni&topic=clinical-care",
    rows.filter(row => row.county === "camden" && row.institution === "uni" && row.topic === "clinical-care"), 2);
  const selective = queries.find(sql => sql.includes("WITH matches AS"));
  assert.equal(selective?.match(/other.id=f.id/g)?.length, 2);
  await compare(pair + "&q=alpha", matched.filter(row => row.title.toLowerCase() === "alpha"), 1, "name");
  await compare(pair + "&date_from=2023", matched.filter(row => row.activity >= "2023"));
  await compare(pair + "&county=camden", rows.filter(row => row.institution === "uni"));
  await compare("county=camden&institution=missing", [], 2);

  // Direct callers can page without an edge cache. Compare serialized output with the live SQL branch.
  const direct = { prepare: db.prepare };
  const read = (page: number) => researchQuery(direct, new URLSearchParams(pair + "&page=" + page), refs).then(result => JSON.stringify(result));
  const pages = [1, 2, 100, 101, 5000];
  const indexed = await Promise.all(pages.map(read));
  sqlite.exec("DROP TABLE research_pair_pages");
  assert.deepEqual(await Promise.all(pages.map(read)), indexed);
});

test("first-page counts and paged IDs follow withdrawal, visibility and facet changes across refreshes", async t => {
  const { sqlite, matched, compare, refresh } = directory(t, 1500);
  const check = async (visible: typeof matched) => {
    await compare(pair, visible);
    await compare(pair, visible, 2);
  };
  assert.ok(matched.length > 1000);
  await check(matched);
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('publication:0001'); UPDATE study_visibility SET enabled=0");
  const reduced = matched.filter(row => row.id !== "publication:0001" && row.kind !== "study");
  await check(reduced);
  refresh();
  await check(reduced);
  sqlite.exec("DELETE FROM publication_removals; UPDATE study_visibility SET enabled=1");
  sqlite.exec("UPDATE research_listings SET facets=json_set(facets,'$.county[0]','camden') WHERE id='publication:0002'");
  const edited = matched.filter(row => row.id !== "publication:0002");
  await check(edited);
  refresh();
  await check(edited);
});

test("cold pages check live visibility even with a stale marker and fall back without the pair table", async t => {
  const { sqlite, matched, compare, cache, db } = directory(t, 1500);
  const marker = sqlite.prepare("SELECT * FROM research_summary_kinds WHERE scope_field='snapshot'").get()!;
  const query = pair + "&kind=publication";
  const first = (await researchQuery(db, new URLSearchParams(query), refs)).items[0]!;
  sqlite.prepare("INSERT INTO publication_removals(id) VALUES(?)").run(String(first.record.id));
  // Simulate an outdated marker surviving a withdrawal. No listing from an ID block bypasses research_visible.
  sqlite.prepare(`INSERT INTO research_summary_kinds(${Object.keys(marker).join()}) VALUES(${Object.keys(marker).map(() => "?").join()})`)
    .run(...Object.values(marker));
  cache.clear();
  const cold = await researchQuery(db, new URLSearchParams(query), refs);
  assert.ok(cold.items.length > 0);
  assert.ok(!cold.items.some(item => item.record.id === first.record.id));
  // Older summary refreshes have a valid marker but no index of paired facets.
  sqlite.exec("DROP TABLE IF EXISTS research_pair_pages");
  cache.clear();
  const visible = matched.filter(row => row.id !== first.record.id);
  await compare(pair, visible);
  await compare(pair, visible, 2);
});

test("only complete paired ID blocks from the current generation bypass the live intersection", async t => {
  const { sqlite, matched, compare, queries, cache, refresh } = directory(t, 1500);
  const check = async (expectLive: boolean) => {
    for (const page of [1, 2]) {
      cache.clear();
      queries.length = 0;
      await compare(pair, matched, page);
      assert.ok(queries.some(sql => sql.includes("research_pair_pages")));
      assert.equal(queries.some(sql => sql.includes("WITH matches AS")), expectLive);
    }
  };
  await check(false);
  sqlite.exec("UPDATE research_pair_pages SET generation='older', ids=json_set(ids,'$[0]','absent')");
  await check(true);
  refresh();
  sqlite.exec("UPDATE research_pair_pages SET ids=json_remove(ids,'$[0]')");
  await check(true);
  refresh();
  await check(false);
});

test("a paired sidebar counts distinct works by facet and publication year across refreshes", async t => {
  const { sqlite, matched, db, refresh, queries } = directory(t, 60);
  const check = async (visible: typeof matched, extra = "") => {
    const publications = visible.filter(row => row.kind === "publication");
    const count = (rows: typeof matched) => new Set(rows.map(row => row.work)).size;
    const grouped = (rows: typeof matched, key: (row: typeof matched[number]) => string) => {
      const values = [...new Set(rows.map(key))].filter(Boolean).sort();
      return new Map(values.map(value => [value, count(rows.filter(row => key(row) === value))]));
    };
    queries.length = 0;
    const actual = await matchInsight(db, new URLSearchParams(pair + extra), refs);
    assert.deepEqual(actual, {
      counts: {
        institution: grouped(visible, row => row.institution),
        county: grouped(visible, row => row.county),
        topic: grouped(visible, row => row.topic),
      },
      years: grouped(publications, row => row.activity.slice(0, 4)),
      open: count(publications.filter(row => row.open)),
      publications: count(publications),
    });
    return actual;
  };
  const fresh = await check(matched);
  assert.equal(queries.length, 1);
  assert.match(queries[0]!, /research_pair_insights/);
  await check(matched.filter(row => row.kind === "study"), "&kind=study");
  await check(matched.filter(row => row.kind === "dataset"), "&kind=dataset");
  await check(matched.filter(row => row.kind === "publication"), "&kind=publication");
  await check(matched.filter(row => row.activity >= "2023"), "&date_from=2023");
  await check(matched.filter(row => row.kind === "study" && row.status === "RECRUITING"), "&kind=study&status=recruiting");
  assert.equal(await matchInsight(db, new URLSearchParams(pair), refs, matched.length - 1), undefined);

  sqlite.exec("UPDATE research_pair_insights SET generation='older', insights='[]'");
  assert.deepEqual(await check(matched), fresh);
  assert.ok(queries.some(sql => sql.includes("WITH m AS MATERIALIZED")));
  refresh();
  sqlite.exec("DELETE FROM research_summary_kinds WHERE scope_field='snapshot'");
  assert.deepEqual(await check(matched), fresh);
  refresh();
  sqlite.exec("INSERT INTO publication_removals(id) VALUES('publication:0004'); UPDATE study_visibility SET enabled=0");
  const reduced = matched.filter(row => row.id !== "publication:0004" && row.kind !== "study");
  const live = await check(reduced);
  assert.notDeepEqual(live, fresh);
  refresh();
  assert.deepEqual(await check(reduced), live);
  assert.equal(queries.length, 1);
  sqlite.exec("DROP TABLE research_pair_insights");
  assert.deepEqual(await check(reduced), live);
});
