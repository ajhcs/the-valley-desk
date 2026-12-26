import assert from "node:assert/strict";
import test from "node:test";
import { serveCommonsApi } from "../src/data/commons";
import { provenanceCommons } from "./data-commons-fixture-provenance";

const origin = "https://example.org";
function fixture(t: test.TestContext) {
  const { db, env } = provenanceCommons();
  t.after(() => db.close());
  const get = (query: string) => serveCommonsApi(new Request(origin + "/api/data/v1/measures?" + query), env, origin);
  return { db, env, get };
}

test("malformed measure pagination returns a client error before reading the catalog", async t => {
  const { env, get } = fixture(t);
  const prepare = t.mock.method(env.VALLEY_DATA_DB, "prepare");
  for (const query of [
    "size=1.5", "from=0.5", "size=word", "from=word", "size=0", "from=-1", "size=-1",
    "from=1e2", "size=0x10", "from=+1", "size=NaN", "from=Infinity", "size=9007199254740992",
    "from=9007199254740992", "size=2&size=3", "from=1&from=2",
  ]) {
    const response = await get(query);
    assert.equal(response.status, 400, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.error, "invalid_query");
    assert.ok(body.message.includes(query.split("=")[0]), query);
  }
  assert.equal(prepare.mock.callCount(), 0);
});

test("measure pages preserve defaults, bound page size and return an empty page past the last row", async t => {
  const { get } = fixture(t);
  for (const [query, size, from] of [
    ["", 50, 0], ["size=&from=", 50, 0], ["size=001&from=000", 1, 0],
    ["size=201", 200, 0], ["from=9007199254740991", 50, Number.MAX_SAFE_INTEGER],
  ] as const) {
    const response = await get(query);
    assert.equal(response.status, 200, query);
    const page = await response.json();
    assert.deepEqual([page.total, page.size, page.from, page.measures.length], [1, size, from, from ? 0 : 1]);
  }
});

test("measure pages reach every ID exactly once, including tied labels beyond offset 5000", async t => {
  const { db, get } = fixture(t);
  // Insert in reverse ID order. A different measure in the fixture must stay outside the selection.
  db.exec(`
    WITH RECURSIVE ids(n) AS (SELECT 5214 UNION ALL SELECT n-1 FROM ids WHERE n>1)
    INSERT INTO measures SELECT printf('annual-%04d',n),'regional:cdc-swc5-untb','Annual count','people',
      'Economy','source','["county"]','2025','2025',1 FROM ids;
  `);
  const seen: string[] = [];
  for (let from = 0; from < 5214; from += 200) {
    const response = await get("q=annual&size=200&from=" + from);
    assert.equal(response.status, 200);
    const page = await response.json();
    assert.deepEqual([page.total, page.size, page.from], [5214, 200, from]);
    seen.push(...page.measures.map((m: { id: string }) => m.id));
  }
  assert.deepEqual(seen, Array.from({ length: 5214 }, (_, i) => "annual-" + String(i + 1).padStart(4, "0")));
  const end = await (await get("q=annual&size=200&from=5214")).json();
  assert.deepEqual([end.from, end.total, end.measures], [5214, 5214, []]);
});
