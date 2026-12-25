import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import home from "../drawings/boundaries/home.json" with { type: "json" };
import { MEASURES, ratesOf } from "../drawings/boundaries/people.js";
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
  return { prepare(query: string) {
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
