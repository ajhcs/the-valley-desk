import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { commonsVersion, observeCommons, serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { cachedProjection, cachedStudiesJSON } from "../src/ingest/public-projection-cache";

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
  const fault = { match: /^$/, wait: undefined as Promise<void> | undefined,
    message: "D1 DB is overloaded. Too many resources consumed. confidential" };
  const binding = { prepare(sql: string) {
    const all = async <T>(...args: unknown[]) => {
      statements.push(sql);
      if (fault.match.test(sql)) {
        if (fault.wait) await fault.wait;
        throw Error(fault.message);
      }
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
  return { db, binding, rebuild, statements, fault, request, store };
}

test("measure options follow corrections across filters and never outlive the ready generation", async t => {
  const { request, db, statements, fault } = setup(t);
  db.exec(`INSERT INTO datasets VALUES('regional:survey','County survey','Publisher','https://example.org/p',NULL,'Citation','','observations','2026',NULL,300,'v1');
    INSERT INTO measures VALUES('survey/count','regional:survey','Survey','%','Topic','count','["county"]','2020','2021',300);
    INSERT INTO geographies VALUES('county:34007','county','34007','Camden','34007');
    WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<300)
    INSERT INTO observations(measure_id,geo_id,period,sex,age,value,county_fips)
      SELECT 'survey/count','county:34007',CASE WHEN i<=150 THEN '2020' ELSE '2021' END,'Before',printf('%03d',i),i,'34007' FROM seq;
    INSERT INTO geo_history_ready VALUES(1)`);
  const options = async (period: string, expected: string, scans: number) => {
    statements.length = 0;
    const response = await request(origin + "/discover/data?measure=survey/count&period=" + period);
    assert.equal(response.status, 200);
    assert.match(await response.text(), new RegExp('option value="' + expected + '"'));
    assert.equal(statements.filter(s => s.includes("json_group_array(DISTINCT o.county_fips)")).length, scans);
  };
  await options("2020", "Before", 1);
  await options("2021", "Before", 0);
  db.exec("UPDATE observations SET sex='Changed'");
  await options("2021", "Changed", 1);
  db.exec("UPDATE observations SET sex='Corrected'");
  await options("2020", "Corrected", 1);
  db.exec("INSERT INTO geo_history_ready VALUES(1)");
  await options("2021", "Corrected", 1);
  await options("2020", "Corrected", 0);
  fault.match = /SELECT generation FROM commons_answer_epoch/;
  assert.equal((await request(origin + "/discover/data?measure=survey/count")).status, 503);
  fault.match = /^$/;
  db.exec("DROP TABLE commons_answer_epoch");
  await options("2021", "Corrected", 1);
});

test("organization revisions use one snapshot and reject a damaged correction schema", async t => {
  const { binding, db, statements } = setup(t);
  const read = () => commonsVersion(binding, "build");
  const initial = await read();
  assert.ok(initial);
  assert.equal(statements.length, 1);
  db.exec("UPDATE commons_sources SET active=0");
  const withdrawn = await read();
  assert.ok(withdrawn && withdrawn !== initial);
  db.exec("UPDATE commons_sources SET active=1");
  assert.equal(await read(), undefined, "the active source is awaiting rebuild");
  db.exec("DROP TABLE commons_answer_epoch");
  assert.equal(await read(), undefined, "a missing epoch cannot authorize a legacy cache hit");
  db.exec("DROP TABLE commons_dirty_sources; DROP TABLE commons_retired_mappings; DROP TRIGGER retire_answer_cache");
  assert.equal(await read(), undefined, "surviving invalidation triggers still mark a damaged installation");
});

test("an overloaded revision check cannot fan out into the live organization scan", async t => {
  const { fault, request, statements } = setup(t);
  const logs: any[] = [];
  t.mock.method(console, "log", entry => logs.push(entry));
  assert.equal((await request()).status, 200);
  statements.length = 0;
  fault.match = /FROM datasets ORDER BY id/;
  const response = await request(api + "&q=confidential");
  assert.equal(response.status, 503);
  assert.match(response.headers.get("retry-after")!, /^(?:[345]\d|60)$/);
  assert.match(response.headers.get("access-control-expose-headers")!, /retry-after/i);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const log = logs.at(-1);
  assert.equal(log.coverageUnit, "organization");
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

test("a timed-out cache check never starts a second scan or reuses an unverified answer", async t => {
  const { binding, statements, fault, store } = setup(t);
  const env = { VALLEY_DATA_DB: binding, CF_VERSION_METADATA: { id: "build" } };
  fault.match = /FROM datasets ORDER BY id/;
  fault.message = "D1 timed out. Private text";
  let cacheReads = 0;
  store.match = async () => { cacheReads++; return new Response("withdrawn"); };
  for (const url of [api, origin + "/api/data/v1/explorer"]) {
    statements.length = 0;
    const response = await serveCommonsApi(new Request(url), env, origin, { store });
    assert.equal(response.status, 503);
    assert.match(response.headers.get("retry-after")!, /^(?:[345]\d|60)$/);
    assert.doesNotMatch(await response.text(), /Private text|withdrawn/);
    assert.equal(statements.length, 1);
    assert.equal(cacheReads, 0);
  }
});

test("one interrupted organization read gives every waiting API client the same backoff policy", { timeout: 5000 }, async t => {
  for (const [message, retry] of [
    ["D1 DB is overloaded. Too many requests queued.", true],
    ["D1 DB is overloaded. Too many resources consumed.", true],
    ["D1 timed out", true],
    ["no such column: unavailable", false],
  ] as const) {
    const { binding, statements, fault, store } = setup(t);
    const joined = Promise.withResolvers<void>();
    fault.match = /WITH RECURSIVE kinds/;
    fault.message = message;
    fault.wait = joined.promise;
    let matches = 0;
    store.match = async () => {
      // Release the owner on the next turn, after the last cache miss has joined it.
      if (++matches === 8) setImmediate(joined.resolve);
      return undefined;
    };
    const env = { VALLEY_DATA_DB: binding, CF_VERSION_METADATA: { id: "build" } };
    const responses = await Promise.all(Array.from({ length: 8 }, () => serveCommonsApi(new Request(api), env, origin, { store })));
    assert.equal(statements.filter(sql => fault.match.test(sql)).length, 1);
    for (const response of responses) {
      assert.equal(response.status, 503);
      assert.equal(response.headers.has("retry-after"), retry);
      if (retry) assert.match(response.headers.get("retry-after")!, /^(?:[345]\d|60)$/);
      assert.equal((await response.json()).snapshot, undefined);
    }
  }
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
  assert.equal(statements.length, 3, "one fresh revision each for API, CSV and HTML");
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

test("a cold burst shares one read through the cache write", { timeout: 3000 }, async () => {
  const ready = Promise.withResolvers<void>(), writing = Promise.withResolvers<void>();
  const tasks: Promise<unknown>[] = [];
  let checks = 0, matches = 0, reads = 0, writes = 0, shared = 0;
  const cache = {
    directoryDb: {}, build: "v1", waitUntil(work: Promise<unknown>) { tasks.push(work); },
    store: {
      async match() { if (++matches % 2) throw Error("cache unavailable"); return undefined; },
      async put() { writes++; await writing.promise; },
    },
    observe(state: string) { if (state === "shared" && ++shared === 127) ready.resolve(); },
  };
  const read = (version = "r1") => cachedProjection(cache, "place-list-counties", ["a", "date"],
    async () => { checks++; return version; }, async () => { reads++; await ready.promise; return [{ found: 1 }]; });
  const answers = await Promise.all(Array.from({ length: 128 }, () => read()));
  answers[0]![0]!.found = -1;
  assert.ok(answers.slice(1).every(answer => answer[0]!.found === 1));
  assert.equal((await read())[0]!.found, 1);
  assert.deepEqual({ checks, reads, writes, shared }, { checks: 129, reads: 1, writes: 1, shared: 128 });
  await read("r2");
  assert.equal(reads, 2);
  writing.resolve();
  await Promise.all(tasks);
  await read();
  assert.equal(reads, 3);
});

test("a cancelled reader cannot cancel a public fill", { timeout: 3000 }, async () => {
  const entered = Promise.withResolvers<void>(), joined = Promise.withResolvers<void>(), done = Promise.withResolvers<void>();
  const cache = { directoryDb: {}, build: "v", store: { async match() { return undefined; }, async put() { throw Error("cache failed"); } } };
  const ask = (signal?: AbortSignal) => cachedProjection({ ...cache, signal, observe(state) {
    if (state === "shared") joined.resolve();
  } }, "hospital-prices", null, async () => "r", async () => { entered.resolve(); await done.promise; return "ok"; });
  const controller = new AbortController(), owner = ask();
  await entered.promise;
  const follower = ask(controller.signal);
  await joined.promise;
  controller.abort();
  await assert.rejects(follower, { name: "AbortError" });
  done.resolve();
  assert.equal(await owner, "ok");
  assert.equal(await cachedProjection(cache, "hospital-prices", null, async () => "r", async () => "fresh"), "fresh");
});

test("expired owners cannot replace or release newer work", { timeout: 3000 }, async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  const joined = Promise.withResolvers<void>(), old = Promise.withResolvers<string>(), next = Promise.withResolvers<string>();
  const writes: string[] = [];
  const cache = { directoryDb: {}, build: "v", store: {
    async match() { return undefined; }, async put(_key: Request, body: Response) { writes.push(await body.json() as string); },
  } };
  const ask = (value: () => Promise<string>, notify?: () => void) => cachedProjection({
    ...cache, observe(state) { if (state === "shared") notify?.(); },
  }, "drawing-studies", "cohorts", async () => "r", value);
  const started = Promise.withResolvers<void>(), restarted = Promise.withResolvers<void>();
  const owner = ask(() => { started.resolve(); return old.promise; });
  await started.promise;
  const follower = assert.rejects(ask(async () => "duplicate", joined.resolve), /timed out/);
  await joined.promise;
  t.mock.timers.tick(30_001);
  await follower;
  const replacement = ask(() => { restarted.resolve(); return next.promise; });
  await restarted.promise;
  old.resolve("old");
  assert.equal(await owner, "old");
  const third = Promise.withResolvers<void>();
  const waiting = ask(async () => "duplicate", third.resolve);
  await third.promise;
  next.resolve("new");
  assert.equal(await replacement, "new");
  t.mock.timers.tick(32);
  assert.equal(await waiting, "new");
  assert.deepEqual(writes, ["new"]);
});

test("a slow read still answers every waiting reader and is kept", { timeout: 3000 }, async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  const slow = Promise.withResolvers<string>(), started = Promise.withResolvers<void>(), joined = Promise.withResolvers<void>();
  const saved: string[] = [];
  let reads = 0, shared = 0;
  const cache = { directoryDb: {}, build: "v", store: {
    async match() { return undefined; }, async put(_key: Request, body: Response) { saved.push(await body.json() as string); },
  }, observe(state: string) { if (state === "shared" && ++shared === 19) joined.resolve(); } };
  const ask = () => cachedProjection(cache, "organization", "x", async () => "r",
    () => { reads++; started.resolve(); return slow.promise; });
  const owner = ask();
  await started.promise;
  const followers = Array.from({ length: 19 }, ask);
  await joined.promise;
  t.mock.timers.tick(11_000);
  slow.resolve("late");
  assert.equal(await owner, "late");
  t.mock.timers.tick(32);
  assert.deepEqual(new Set(await Promise.all(followers)), new Set(["late"]));
  assert.deepEqual({ reads, saved }, { reads: 1, saved: ["late"] });
});

test("an answer that outlives the wait is saved when nothing newer started", { timeout: 3000 }, async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  const slow = Promise.withResolvers<string>(), started = Promise.withResolvers<void>();
  const saved: string[] = [];
  const cache = { directoryDb: {}, build: "v", store: {
    async match() { return undefined; }, async put(_key: Request, body: Response) { saved.push(await body.json() as string); },
  } };
  const owner = cachedProjection(cache, "organization", "x", async () => "r", () => { started.resolve(); return slow.promise; });
  await started.promise;
  t.mock.timers.tick(30_001);
  slow.resolve("late");
  assert.equal(await owner, "late");
  assert.deepEqual(saved, ["late"]);
});

test("a late answer never replaces one stored after its wait ended", { timeout: 3000 }, async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  const slow = Promise.withResolvers<string>(), started = Promise.withResolvers<void>();
  const saved = new Map<string, string>();
  const cache = { directoryDb: {}, build: "v", store: {
    async match(key: Request) { return saved.has(key.url) ? new Response(saved.get(key.url)) : undefined; },
    async put(key: Request, body: Response) { saved.set(key.url, await body.text()); },
  } };
  const ask = (read: () => Promise<string>) => cachedProjection(cache, "organization", "x", async () => "r", read);
  const owner = ask(() => { started.resolve(); return slow.promise; });
  await started.promise;
  t.mock.timers.tick(30_001);
  assert.equal(await ask(async () => "new"), "new");
  slow.resolve("old");
  assert.equal(await owner, "old");
  assert.deepEqual([...saved.values()], ['"new"']);
});

test("many slow selections do not stop readers from sharing another", { timeout: 3000 }, async () => {
  const done = Promise.withResolvers<void>();
  let reads = 0, started = 0;
  const cache = { directoryDb: {}, build: "v", store: { async match() { return undefined; }, async put() {} } };
  const ask = (input: string, read: () => Promise<string>) => cachedProjection(cache, "organization", input, async () => "r", read);
  const slow = Array.from({ length: 40 }, (_, i) => ask("slow" + i, async () => { started++; await done.promise; return "slow"; }));
  while (started < 40) await new Promise(resolve => setTimeout(resolve, 1));
  const readers = Array.from({ length: 20 }, () => ask("busy", async () => { reads++; await done.promise; return "one"; }));
  while (!reads) await new Promise(resolve => setTimeout(resolve, 1));
  await new Promise(resolve => setTimeout(resolve, 20));
  done.resolve();
  assert.deepEqual(new Set(await Promise.all(readers)), new Set(["one"]));
  assert.equal(reads, 1);
  await Promise.all(slow);
});

test("only identical, authorized public selections share work", { timeout: 3000 }, async () => {
  const started = Promise.withResolvers<void>(), done = Promise.withResolvers<void>();
  const cache = { directoryDb: {}, build: "v", store: { async match() { return undefined; }, async put() {} } };
  const owner = cachedProjection(cache, "measure-options", "x", async () => "r", async () => {
    started.resolve(); await done.promise; return "before";
  });
  await started.promise;
  const ask = (input: string, revision?: string, build = "v") => cachedProjection(
    { ...cache, build }, "measure-options", input, async () => {
      if (revision === "missing") throw Error("revision unavailable");
      return revision;
    }, async () => "after");
  assert.deepEqual(await Promise.all([ask("x"), ask("x", "missing"), ask("y", "r"), ask("x", "r2"), ask("x", "r", "v2")]),
    ["after", "after", "after", "after", "after"]);
  done.resolve();
  assert.equal(await owner, "before");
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

test("study drawings share JSON through a slow cache write and release it after completion", async () => {
  const work: Promise<unknown>[] = [];
  const writer = Promise.withResolvers<void>();
  const cache = {
    build: "b", directoryDb: {}, waitUntil(p: Promise<unknown>) { work.push(p); },
    store: { async match() { return new Response("bad cache"); }, async put() { await writer.promise; } },
  };
  let loads = 0, revisions = 0;
  const sample = { studies: ["test é".repeat(15_000)] };
  const ask = (key: string) => cachedStudiesJSON(cache, "cohorts",
    async () => { revisions++; return key; }, async () => { loads++; return sample; });
  const text = JSON.stringify(sample);
  assert.equal(await ask("r1"), text);
  assert.equal(await ask("r1"), text);
  assert.equal(loads, 1);
  assert.equal(await ask("r2"), text);
  assert.equal(loads, 2);
  writer.resolve();
  await Promise.all(work);
  assert.equal(await ask("r1"), text);
  assert.equal(loads, 3);
  assert.equal(revisions, 4);
  await Promise.all(work);
});
