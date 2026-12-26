import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { observeCommons, serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { cachedProjection } from "../src/ingest/public-projection-cache";

const origin = "https://example.org";
const api = origin + "/api/data/v1/coverage?unit=organization";

function setup(t: test.TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations-data").filter(f => f.endsWith(".sql")).sort())
    db.exec(readFileSync("migrations-data/" + file, "utf8"));
  db.exec(`INSERT INTO commons_sources VALUES('interest','first','P','Title','u','u',NULL,'2026','r1',1,1);
    INSERT INTO commons_records VALUES('1','interest','first','facility:1','facility','registration','2020',NULL,
      '34007','reported','ref','url','page','{"name":"Before"}')`);
  const rebuild = () => db.exec(readFileSync("ops/stored/organization-source.sql", "utf8")
    .replaceAll("{track}", "'interest'").replaceAll("{source}", "'first'"));
  rebuild();
  const statements: string[] = [];
  const fault = { match: /^$/ };
  const binding = { prepare(sql: string) {
    const all = async <T>(...args: unknown[]) => {
      statements.push(sql);
      if (fault.match.test(sql)) throw Error("D1 DB is overloaded. Too many resources consumed. confidential");
      return { results: db.prepare(sql).all(...args as never[]) as T[] };
    };
    return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
  } };
  const entries = new Map<string, Response>();
  const store = {
    async match(request: Request) { return entries.get(request.url)?.clone(); },
    async put(request: Request, response: Response) { entries.set(request.url, response.clone()); },
  };
  const env = { VALLEY_DATA_DB: binding, CF_VERSION_METADATA: { id: "build" } };
  const request = (url = api) => {
    const req = new Request(url);
    return observeCommons(req, trace => url.startsWith(api)
      ? serveCommonsApi(req, env, origin, { store, trace })
      : serveCommonsPage(req, env, origin, "nonce", {}, { store, trace }));
  };
  return { db, rebuild, statements, fault, request, store };
}

test("an overloaded revision check cannot fan out into the live organization scan", async t => {
  const { fault, request, statements } = setup(t);
  const logs: any[] = [];
  t.mock.method(console, "log", entry => logs.push(entry));
  assert.equal((await request()).status, 200);
  statements.length = 0;
  fault.match = /FROM datasets ORDER BY id/;
  const response = await request(api + "&q=confidential");
  assert.equal(response.status, 503);
  const log = logs.at(-1);
  assert.equal(log.status, 503);
  assert.equal(log.httpFailure, true);
  assert.equal(log.overloaded, true);
  assert.equal(log.dataFaults.overloaded_resources, 1);
  assert.equal(log.dataQueries, statements.length);
  assert.equal(log.dataMeasured, 0, "SQLite responses here have no D1 read metadata");
  assert.equal(log.dataResults + 1, log.dataQueries);
  assert.ok(log.dataSkipped > 0);
  assert.ok(!statements.some(sql => /commons_records/.test(sql)));
  assert.doesNotMatch(JSON.stringify(log), /confidential|SELECT |\/api\//);
  fault.match = /^$/;
  assert.equal((await request()).status, 200);
});

test("record corrections reach warm HTML, CSV and API before and after rebuild", async t => {
  const { request, db, rebuild, statements } = setup(t);
  const read = async (name: string) => {
    for (const url of [api, api + "&format=csv&scope=all", origin + "/discover/data?view=coverage&unit=organization"]) {
      const response = await request(url);
      assert.equal(response.status, 200);
      assert.match(await response.text(), new RegExp(name));
    }
  };
  await read("Before");
  statements.length = 0;
  await read("Before");
  assert.ok(!statements.some(sql => sql.includes("commons_records")));
  db.exec(`UPDATE commons_records SET fields='{"name":"Corrected"}'`);
  await read("Corrected");
  rebuild();
  await read("Corrected");
  db.exec("UPDATE commons_sources SET active=0");
  assert.doesNotMatch(await (await request()).text(), /Corrected/);
  db.exec("UPDATE commons_sources SET active=1,loaded='2026-12-25'");
  await read("Corrected");
  db.exec("DROP TABLE organization_lines");
  db.exec("UPDATE commons_sources SET revision='r2'");
  await read("Corrected");
});

test("shared cold projections release rejected work and isolate distinct database bindings", async t => {
  const { store } = setup(t);
  for (const name of ["organization", "directory-search"]) {
    const cache = { build: "v1", store, directoryDb: {} };
    const pending = Promise.withResolvers<string>();
    const shared = Promise.withResolvers<void>();
    let calls = 0;
    const read = (binding = cache.directoryDb) => cachedProjection({
      ...cache, directoryDb: binding, observe(state) { if (state === "shared") shared.resolve(); },
    }, name, "same", async () => "r1", () => { calls++; return pending.promise; });
    const group = Promise.allSettled([read(), read()]);
    await shared.promise;
    assert.equal(calls, 1);
    const other = await cachedProjection({ ...cache, directoryDb: {} }, name, "same", async () => "r1", async () => "other");
    assert.equal(other, "other");
    pending.reject(Error("overloaded"));
    assert.deepEqual((await group).map(x => x.status), ["rejected", "rejected"]);
    const retry = await cachedProjection({ ...cache, store: { ...store, match: async () => undefined } },
      name, "same", async () => "r1", async () => "recovered");
    assert.equal(retry, "recovered");
  }
});

test("an unsuccessful read has a physical result but no inferred row count", async t => {
  const logs: any[] = [];
  t.mock.method(console, "log", entry => logs.push(entry));
  const fail = async () => ({ success: false, error: "D1 DB is overloaded. Requests queued for too long. private-note", results: [] });
  const db = { prepare: () => ({ all: fail, bind: () => ({ all: fail }) }) };
  const req = new Request(api);
  const res = await observeCommons(req, trace => serveCommonsApi(req, { VALLEY_DATA_DB: db }, origin, { trace }));
  assert.equal(res.status, 503);
  const log = logs.at(-1);
  assert.equal(log.dataQueries, 1);
  assert.equal(log.dataResults, 1);
  assert.equal(log.dataMeasured, 0);
  assert.equal(log.dataFaults.overloaded_queue, 1);
  assert.doesNotMatch(JSON.stringify(log), /private-note/);
});
