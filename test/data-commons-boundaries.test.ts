import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import home from "../drawings/boundaries/home.json" with { type: "json" };
import replicate from "../drawings/boundaries/replicates.json" with { type: "json" };
import { MEASURES, ratesOf, eligible, reason, status, read, gapText } from "../drawings/boundaries/people.js";
// @ts-expect-error The build helper is plain JavaScript.
import { buildDrawings } from "../scripts/drawings/build.mjs";
import { serveCommonsApi } from "../src/data/commons";
import { neighborhoodsView } from "../src/data/drawing-boundaries";
import { directoryAssetPath, serveDirectoryAsset } from "../src/ingest/public-directory-assets";

const origin = "https://example.org", [first, second] = home.pairs[0]!, [a, b] = [home.tracts[first as number]!, home.tracts[second as number]!];
function fixture() {
  const sql = new DatabaseSync(":memory:"), put = (id: string, tract: string, value: number, margin: number, period = "2020-2024") => sql.prepare("INSERT INTO observations VALUES(?,?,?,?,?,?)").run(id, "tract:" + tract, period, value, value - margin, value + margin);
  sql.exec(`CREATE TABLE datasets(id TEXT PRIMARY KEY,revision TEXT,loaded TEXT,row_count INTEGER);
    CREATE TABLE observations(measure_id TEXT,geo_id TEXT,period TEXT,value REAL,low REAL,high REAL,PRIMARY KEY(measure_id,geo_id,period)) WITHOUT ROWID;`);
  const { num: [poor], den: [all] } = MEASURES.poverty!.cells("all");
  put(all!, a[0]!, 1000, 50); put(poor!, a[0]!, 500, 40); put(all!, b[0]!, 1000, 50); put(poor!, b[0]!, 0, 12); put(poor!, a[0]!, 900, 1, "2015-2019");
  return { sql, put, prepare(query: string) {
    const select = <T>(args: unknown[]) => Promise.resolve({ results: sql.prepare(query).all(...args as never[]) as T[] });
    return { all: <T>() => select<T>([]), bind: (...args: unknown[]) => ({ all: <T>() => select<T>(args) }) };
  } };
}

test("one answer holds every age, with squared margins, from the latest period only", async () => {
  const ask = (path: string) => serveCommonsApi(new Request(`${origin}/api/data/v1/drawings/boundaries/${path}`), { VALLEY_DATA_DB: fixture() }, origin), response = await ask("poverty");
  assert.equal(response.status, 200);
  const { ids, ages } = await response.json() as { ids: string[]; ages: Record<string, Parameters<typeof ratesOf>[0]> }, i = ids.indexOf(a[0]!), j = ids.indexOf(b[0]!), x = ages.all!;
  assert.deepEqual([x.n[i], x.nv[i], x.d[i], x.dv[i]], [500, 1600, 1000, 2500]);
  assert.deepEqual([x.n[j], x.nv[j]], [0, 144], "an estimate of nobody keeps its margin");
  assert.equal(ratesOf(x)[i]!.p, 50);
  for (const path of ["constructor", "poverty/all", "nothing"]) assert.equal((await ask(path)).status, 404, path);
});

test("the page has one title and a table without the drawing", async () => {
  const { content, title } = await neighborhoodsView(fixture() as never, `"><b>`);
  assert.equal(content.match(/<h1>/g)!.length, 1); assert.ok(content.includes(`<h1>${title}</h1>`)); assert.ok(!content.includes('"><b>'));
  assert.equal(content.match(/<tr><td>/g)!.length, 1); assert.match(content, /50\.0%/); assert.match(content, /0\.0%/);
});

test("the map files are served for good, under names that hold a mark of their contents", async () => {
  const version = "11111111-2222-3333-4444-555555555555", files = (await buildDrawings(["boundaries"]) as { name: string }[]).filter((f) => f.name.endsWith(".json"));
  assert.equal(files.length, 11);
  const serve = (path: string) => { const url = new URL(origin + path); return serveDirectoryAsset(new Request(url), url, { fetch: async (r) => new Response(new URL(r.url).pathname) }, version); };
  for (const { name } of files) {
    const response = await serve(directoryAssetPath(name, version));
    assert.equal(await response!.text(), "/" + name); assert.match(response!.headers.get("cache-control")!, /immutable/);
  }
  for (const path of ["boundaries-near.json", "boundaries-near.0123456g.json", "other-near.01234567.json", "x/boundaries-near.01234567.json"]) assert.equal(await serve("/_directory-assets/" + path), undefined, path);
});

test("a missing subgroup cell or margin cannot become a partial rate", async () => {
  const db = fixture(), { den } = MEASURES.poverty!.cells("18-24");
  for (const id of den) db.put(id, a[0]!, 50, 5);
  for (const id of den.slice(1)) db.put(id, b[0]!, 50, 5);
  db.sql.prepare("UPDATE observations SET high=NULL WHERE measure_id=?").run(den[0]!);
  const response = await serveCommonsApi(new Request(`${origin}/api/data/v1/drawings/boundaries/poverty`), { VALLEY_DATA_DB: db }, origin);
  const { ids, ages } = await response.json() as { ids: string[]; ages: Record<string, Parameters<typeof ratesOf>[0]> };
  const x = ratesOf(ages["18-24"]!), one = x[ids.indexOf(a[0]!)]!, two = x[ids.indexOf(b[0]!)]!;
  assert.deepEqual([one.n, one.d, one.moe, reason(one)], [100, 200, null, "Margin unavailable"]);
  assert.deepEqual([two.n, two.d, two.p, reason(two)], [null, null, null, "Estimate unavailable"]);
});

const ids = home.tracts.map(([id]) => id!), roads = home.pairs.map(([i, j, name]) => {
  const a = Number(i), b = Number(j);
  return { a, b, name: String(name), key: [ids[a], ids[b]].sort().join("-"), ca: ids[a]!.slice(0, 5), cb: ids[b]!.slice(0, 5), miles: 1, apart: false, kind: "road" };
});
test("the denominator, margin cap, unavailable inputs, equal estimates and tiny differences stay distinct", () => {
  const pair = (n: number | null, d: number, margin: number) => read(ratesOf({ n: [n, 50], nv: [margin ** 2, 25], d: [d, 100], dv: [0, 0] }), { ...roads[0]!, a: 0, b: 1 });
  assert.equal(status(pair(null, 100, 1)), "Data unavailable");
  assert.equal(reason(pair(90, 99, 1).H), "Estimated population below 100");
  assert.equal(pair(90, 100, 10).test, "99");
  assert.equal(pair(90, 100, 10.0045).d, null);
  assert.equal(status(pair(90, 100, 10.0045)), "Too uncertain to compare");
  assert.equal(status(pair(50, 100, 1)), "Equal estimates");
  assert.equal(gapText(pair(50, 100, 1)), "0.0");
  assert.equal(gapText(pair(5001, 10000, 1)), "<0.1");
  assert.equal(pair(51, 100, 1).test, "within");
  const endpoint = ratesOf({ n: [103], d: [103], nv: [3600], dv: [3600] })[0]!;
  assert.equal(endpoint.moe, 6000 / 103);
});

test("2020–24 B17001 paired replicates reproduce the independent Philadelphia road replay", () => {
  const col = (j: number) => ids.map((id) => (replicate.tracts as Record<string, (number | null)[]>)[id]![j]!);
  const answer = { n: col(0), nv: col(1), d: col(2), dv: col(3) };
  const ranked = (rates: ReturnType<typeof ratesOf>) => eligible(rates, roads, "42101", "road");
  const all = ratesOf(answer, ids), before = ranked(ratesOf(answer)), after = ranked(all);
  assert.deepEqual([ids.length, roads.length, before.length, after.length], [401, 862, 104, 91]);
  assert.equal(after.filter((x) => x.test === "99").length, 25);
  assert.equal(after.slice(0, 24).filter((x) => before.slice(0, 24).some((y) => y.key === x.key)).length, 19);
  assert.deepEqual([after[0]!.b.name, gapText(after[0]!), after[0]!.m!.toFixed(1)], ["43rd Street", "23.4", "9.9"]);
  const castor = read(all, before[0]!.b);
  assert.deepEqual([castor.b.name, castor.H.moe!.toFixed(1), castor.gap], ["Castor Avenue", "15.7", null]);
  answer.dv[0] = 0;
  assert.equal(ranked(ratesOf(answer, ids)).length, 104, "a different release cannot silently inherit replicate margins");
});

test("server opening uses the same matched release, margins and unrounded order as the dial", async () => {
  const db = fixture(), { num, den } = MEASURES.poverty!.cells("all");
  db.sql.exec("DELETE FROM observations");
  for (const [id, cells] of Object.entries(replicate.tracts)) {
    const [n, nv, d, dv] = cells;
    db.put(num[0]!, id, n!, Math.sqrt(nv!));
    db.put(den[0]!, id, d!, Math.sqrt(dv!));
  }
  const { content } = await neighborhoodsView(db as never, "/api");
  assert.match(content, /24 selected examples from 91 qualifying road pairs/);
  assert.match(content, /80 Census replicates/);
  assert.match(content, /43rd Street<\/th><td class="num">23.4 ±9.9/);
  assert.equal(content.match(/<tr><td>/g)!.length, 24);
  assert.doesNotMatch(content, /Castor Avenue/);
});
