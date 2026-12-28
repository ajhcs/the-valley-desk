import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { observeCommons, serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { timeCall, timeDirectory, timeShared, type CommonsTrace } from "../src/data/commons-telemetry";

// Every wait here is synthetic. The clock moves only when a test ticks it.
const origin = "https://example.org";
const coverage = origin + "/api/data/v1/coverage?unit=organization";
const fields = ["dataWaitMs", "dataCallMs", "dataRunMs", "dataUntimedMs", "dataFailedMs", "sharedWaits", "sharedWaitMs", "directoryWaitMs", "otherMs"] as const;
const totals = (log: any) => Object.fromEntries(fields.map(name => [name, log[name]]));
const none = { dataWaitMs: 0, dataCallMs: 0, dataRunMs: 0, dataUntimedMs: 0, dataFailedMs: 0, sharedWaits: 0, sharedWaitMs: 0, directoryWaitMs: 0, otherMs: 0 };
const turn = () => new Promise(resolve => setImmediate(resolve));

function watch(t: test.TestContext, draw = 0.001) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  t.mock.method(Math, "random", () => draw);
  t.mock.method(console, "error", () => {});
  const logs: any[] = [];
  t.mock.method(console, "log", (entry: any) => { if (/^commons_/.test(entry?.event)) logs.push(entry); });
  return { logs, tick: (ms: number) => t.mock.timers.tick(ms) };
}

type Result = { results: any[]; success?: boolean; error?: string; meta?: { rows_read?: number; duration?: number } };
function d1(answer: (sql: string, args: unknown[]) => Promise<Result>) {
  const statements: string[] = [];
  const run = (sql: string, args: unknown[]) => { statements.push(sql); return answer(sql, args); };
  return { statements, prepare: (sql: string) => ({
    all: <T>() => run(sql, []) as Promise<Result & { results: T[] }>,
    bind: (...args: unknown[]) => ({ all: <T>() => run(sql, args) as Promise<Result & { results: T[] }> }),
  }) };
}

function fixture(t: test.TestContext) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of readdirSync("migrations-data").filter(f => f.endsWith(".sql")).sort())
    db.exec(readFileSync("migrations-data/" + file, "utf8"));
  db.exec(`INSERT INTO commons_sources VALUES('interest','first','P','Title','u','u',NULL,'2026','r1',1,1);
    INSERT INTO commons_records VALUES('1','interest','first','facility:1','facility','registration','2020',NULL,
      '34007','reported','ref','url','page','{"name":"Before"}')`);
  db.exec(readFileSync("ops/stored/organization-source.sql", "utf8").replaceAll("{track}", "'interest'").replaceAll("{source}", "'first'"));
  return (sql: string, args: unknown[]) => db.prepare(sql).all(...args as never[]);
}

const ask = (db: ReturnType<typeof d1>, url = coverage, extra: { store?: any; signal?: AbortSignal } = {}) => {
  const request = new Request(url, { signal: extra.signal });
  return observeCommons(request, trace => serveCommonsApi(request, { VALLEY_DATA_DB: db, CF_VERSION_METADATA: { id: "build" } },
    origin, { store: extra.store, trace }));
};

test("overlapping calls count once as waiting and once each as calls", async t => {
  const { logs, tick } = watch(t);
  await observeCommons(new Request(coverage), async trace => {
    const first = timeCall(trace);
    tick(30);
    const second = timeCall(trace);
    tick(20);
    const shared = timeShared(trace);
    first(10.4, false);
    tick(40);
    second(5.4, false);
    tick(5);
    shared();
    tick(7);
    return new Response("ok");
  });
  assert.equal(logs[0].elapsedMs, 102);
  assert.deepEqual(totals(logs[0]), { ...none, dataWaitMs: 90, dataCallMs: 110, dataRunMs: 16,
    sharedWaits: 1, sharedWaitMs: 45, otherMs: 7 });
});

test("a sibling finishing during the sampling check cannot revise a failed response's counters", async t => {
  const { logs, tick } = watch(t, 0.75);
  let finished = false;
  await observeCommons(new Request(coverage), async trace => {
    trace.dataWaiting = trace.dataQueries = 1;
    const done = timeCall(trace);
    tick(12);
    // Schedule a completion between returning the response and finishing its asynchronous logging check.
    queueMicrotask(() => queueMicrotask(() => {
      done(8, false);
      trace.dataWaiting--;
      trace.dataResults = 1;
      trace.dataFaults.overloaded_queue = 1;
      trace.attempts.push({ source: "edge", kind: "other", digest: "test", result: "ok", ms: 2 });
      finished = true;
    }));
    return new Response(null, { status: 503 });
  });
  assert.ok(finished);
  const [event] = logs;
  assert.equal(event.dataWaiting, 1);
  assert.equal(event.dataResults, 0);
  assert.deepEqual(event.dataFaults, {});
  assert.deepEqual(event.attempts, []);
  assert.equal(event.overloaded, false);
  assert.deepEqual(totals(event), { ...none, dataCallMs: 12, dataWaitMs: 12, dataUntimedMs: 12 });
});

test("the same slow answer separates time inside SQL from time outside it", async t => {
  const { logs, tick } = watch(t);
  const rows = fixture(t);
  for (const duration of [2, 40]) {
    const db = d1(async (sql, args) => {
      const results = rows(sql, args);
      tick(40);
      return { results, meta: { duration, rows_read: 1 } };
    });
    assert.equal((await ask(db)).status, 200);
    const log = logs.at(-1), n = db.statements.length;
    assert.equal(log.dataQueries, n);
    assert.equal(log.dataWaitMs, 40 * n);
    assert.equal(log.dataRunMs, duration * n);
    assert.equal(log.dataUntimedMs, 0);
    assert.equal(log.otherMs, 0);
    assert.equal(log.elapsedMs, 40 * n);
  }
  assert.equal(logs[0].dataCallMs - logs[0].dataRunMs - (logs[1].dataCallMs - logs[1].dataRunMs), 38 * logs[0].dataQueries);
});

test("timeouts and failures are untimed unless D1 reported a duration", async t => {
  const { logs, tick } = watch(t, 0.75);
  for (const [answer, expected] of [
    [async () => { tick(50); throw Error("D1 timed out. private-detail"); }, { dataUntimedMs: 50 }],
    [async () => { tick(50); throw Object.create(null); }, { dataUntimedMs: 50 }],
    [async () => { tick(50); return { success: false, error: "D1 DB is overloaded. private-detail", results: [], meta: { duration: 3 } }; }, { dataRunMs: 3 }],
  ] as const) {
    const db = d1(answer);
    assert.equal((await ask(db)).status, 503);
    assert.equal(db.statements.length, 1);
    assert.equal(logs.at(-1).dataFailures, 1);
    assert.deepEqual(totals(logs.at(-1)), { ...none, dataWaitMs: 50, dataCallMs: 50, dataFailedMs: 50, ...expected });
  }
  assert.deepEqual(logs[1].dataFaults, { other: 1 });
  assert.doesNotMatch(JSON.stringify(logs), /private-detail|SELECT/);
});

test("a call still open at five seconds is reported then, and counted once when it ends", async t => {
  const { logs, tick } = watch(t, 0.75);
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const pending = ask(d1(async () => { started.resolve(); await release.promise; throw Error("D1 timed out"); }));
  await started.promise;
  tick(5000);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "commons_waiting");
  assert.equal(logs[0].dataWaiting, 1);
  // Its duration is not known yet, so it must not read as time outside SQL.
  assert.deepEqual(totals(logs[0]), { ...none, dataWaitMs: 5000, dataCallMs: 5000, dataUntimedMs: 5000 });
  tick(1000);
  release.resolve();
  await pending;
  assert.deepEqual(logs.map(log => log.event), ["commons_waiting", "commons_response"]);
  assert.deepEqual(totals(logs[1]), { ...none, dataWaitMs: 6000, dataCallMs: 6000, dataUntimedMs: 6000, dataFailedMs: 6000 });
  assert.deepEqual(logs[0].dataFaults, {});
  assert.deepEqual(logs[1].dataFaults, { timeout: 1 });
});

/** One owner whose read stays open, and callers who join it. */
async function burst(callers: number, signal?: AbortSignal) {
  const joined = Promise.withResolvers<void>(), started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const db = d1(async sql => {
    if (sql.includes("FROM price_directory_revision")) return { results: [{ nonce: "r1" }], meta: { duration: 0 } };
    started.resolve();
    await release.promise;
    throw Error("D1 DB is overloaded. Requests queued for too long. private-detail");
  });
  let matches = 0;
  const store = { async match() { if (++matches === callers + 1) joined.resolve(); return undefined; }, async put() {} };
  const url = origin + "/api/data/v1/hospital-prices";
  const owner = ask(db, url, { store });
  await started.promise;
  const waiting = Promise.allSettled(Array.from({ length: callers }, () => ask(db, url, { store, signal })));
  await joined.promise;
  await turn();
  return { db, owner, waiting, release };
}

test("a shared failure is one owner's database time and each caller's own wait", { timeout: 5000 }, async t => {
  const { logs, tick } = watch(t, 0.75);
  const { db, owner, waiting, release } = await burst(3);
  tick(100);
  release.resolve();
  await owner;
  await turn();
  tick(32);
  await waiting;
  assert.equal(db.statements.length, 5, "four revision checks and one shared read");
  assert.equal(logs.length, 4);
  assert.deepEqual(totals(logs[0]), { ...none, dataWaitMs: 100, dataCallMs: 100, dataUntimedMs: 100, dataFailedMs: 100 });
  for (const log of logs.slice(1)) {
    assert.deepEqual(totals(log), { ...none, sharedWaits: 1, sharedWaitMs: 132 });
    assert.equal(log.sharedProjectionFault, "overloaded_queue");
  }
  assert.deepEqual(logs.map(log => log.dataFailures), [1, 0, 0, 0]);
  assert.doesNotMatch(JSON.stringify(logs), /private-detail/);
});

test("a canceled caller and one that gives up both end their shared wait", { timeout: 5000 }, async t => {
  const { logs, tick } = watch(t, 0.75);
  const controller = new AbortController();
  const canceled = await burst(1, controller.signal);
  tick(20);
  await turn();
  controller.abort();
  tick(32);
  await canceled.waiting;
  assert.equal(logs.length, 1);
  assert.deepEqual(totals(logs[0]), { ...none, sharedWaits: 1, sharedWaitMs: 52 });
  assert.equal(logs[0].sharedProjectionFault, undefined);
  canceled.release.resolve();
  await canceled.owner;
  assert.equal(logs[1].dataWaitMs, 52);

  logs.length = 0;
  const abandoned = await burst(1);
  tick(30_000);
  await abandoned.waiting;
  const log = logs.find(entry => entry.event === "commons_response");
  assert.equal(log.sharedProjectionFault, "timeout");
  assert.deepEqual(totals(log), { ...none, sharedWaits: 1, sharedWaitMs: 30_000 });
  abandoned.release.resolve();
  await abandoned.owner;
});

test("an import retry is two calls, and the pause between them is not database time", async t => {
  const { logs, tick } = watch(t, 0.75);
  const rows = fixture(t);
  const failed = Promise.withResolvers<void>();
  let calls = 0;
  const db = d1(async (sql, args) => {
    if (++calls === 1) {
      tick(10);
      failed.resolve();
      throw Error("Currently processing a long-running import.");
    }
    tick(20);
    return { results: rows(sql, args), meta: { duration: 1 } };
  });
  // Only a SELECT is retried. With a cache store, the revision check comes first and is one.
  const pending = ask(db, coverage, { store: { async match() { return undefined; }, async put() {} } });
  await failed.promise;
  await turn();
  tick(350);
  assert.equal((await pending).status, 200);
  const log = logs[0], n = db.statements.length;
  assert.equal(log.dataImportRetries, 1);
  assert.equal(log.dataQueries, n);
  assert.equal(db.statements[0], db.statements[1]);
  assert.deepEqual(totals(log), { ...none, dataWaitMs: 10 + 20 * (n - 1), dataCallMs: 10 + 20 * (n - 1), dataRunMs: n - 1,
    dataUntimedMs: 10, dataFailedMs: 10, otherMs: 350 });
});

test("a failed directory step logs only its category and stays separate from Commons queries", async t => {
  const { logs, tick } = watch(t, 0.75);
  const directory = d1(async () => {
    await turn();
    tick(55);
    throw Error("D1 DB is overloaded. Requests queued for too long. private-detail");
  });
  const request = new Request(origin + "/api/data/v1/coverage?unit=institution");
  const env = { VALLEY_DATA_DB: d1(async () => ({ results: [] })), VALLEY_DESK_DB: directory as any };
  assert.equal((await observeCommons(request, trace => serveCommonsApi(request, env, origin, { trace }))).status, 503);
  const [event] = logs;
  assert.equal(event.directoryStepFault, "overloaded_queue");
  assert.equal(event.directoryWaitMs, 55);
  assert.equal(event.dataFailures, 0);
  assert.deepEqual(event.dataFaults, {});
  const failed = d1(async () => ({ results: [], success: false, error: "D1 timed out. private-detail" }));
  const second = { ...env, VALLEY_DESK_DB: failed as any };
  assert.equal((await observeCommons(request, trace => serveCommonsApi(request, second, origin, { trace }))).status, 503);
  assert.equal(logs[1].directoryStepFault, "timeout");
  assert.doesNotMatch(JSON.stringify(logs), /private-detail|SELECT/);
});

test("directory diagnostics never forward an unknown label or change an opaque rejection", async t => {
  const { logs } = watch(t, 0.75);
  for (const error of [Object.assign(Error("private-detail"), { fault: "private-fault" }), Object.create(null)]) {
    const request = new Request(coverage);
    await assert.rejects(observeCommons(request, async trace => timeDirectory(trace, Promise.reject(error))),
      (value: unknown) => value === error);
    assert.equal(logs.at(-1).directoryStepFault, "other");
  }
  assert.doesNotMatch(JSON.stringify(logs), /private-/);
});

test("directory database waits are named instead of passing for application work", async t => {
  const { logs, tick } = watch(t, 0.75);
  const directory = d1(async sql => {
    await turn();
    tick(2500);
    return { results: sql.includes("scope_field='institution'") ? [{ id: "a", kind: "project", works: 1, first: null, last: null }] : [] };
  });
  const request = new Request(origin + "/api/data/v1/coverage?unit=institution");
  const env = { VALLEY_DATA_DB: d1(async () => ({ results: [] })), VALLEY_DESK_DB: directory as any };
  assert.equal((await observeCommons(request, trace => serveCommonsApi(request, env, origin, { trace }))).status, 200);
  assert.equal(directory.statements.length, 3);
  const log = logs.find(entry => entry.event === "commons_response");
  assert.equal(log.coverageUnit, "institution");
  assert.deepEqual(totals(log), { ...none, directoryWaitMs: 7500 });

  // The page waits only for the part of the masthead read that outlasts its own.
  logs.length = 0;
  const page = new Request(origin + "/discover/data?view=coverage&unit=institution");
  const nav = Promise.withResolvers<object>(), body = Promise.withResolvers<void>();
  const slow = d1(async () => { body.resolve(); return { results: [] }; });
  const pending = observeCommons(page, trace => serveCommonsPage(page, { ...env, VALLEY_DESK_DB: slow as any }, origin, "nonce", nav.promise as any, { trace }));
  await body.promise;
  for (let i = 0; i < 5; i++) await turn();
  tick(6000);
  nav.resolve({});
  assert.equal((await pending).status, 200);
  const last = logs.at(-1);
  assert.deepEqual([last.event, last.directoryWaitMs, last.otherMs], ["commons_response", 6000, 0]);
  assert.equal(logs[0].event, "commons_waiting");
  assert.equal(logs[0].directoryWaitMs, 6000, "a wait still open counts up to the event");

  await assert.rejects(observeCommons(page, async trace => timeDirectory(trace, Promise.reject(Error("same error")))), /^Error: same error$/);
});

test("timing adds no statements and leaves one draw in a hundred", async t => {
  const rows = fixture(t);
  const { logs } = watch(t);
  let draw = 0;
  const random = t.mock.method(Math, "random", () => draw);
  const answer = async (sql: string, args: unknown[]) => ({ results: rows(sql, args) });
  const plain = d1(answer);
  const request = new Request(coverage);
  const untraced = await serveCommonsApi(request, { VALLEY_DATA_DB: plain }, origin, {});
  const body = await untraced.text();
  for (draw of [0.01, 0.009]) {
    const db = d1(answer), before = random.mock.callCount();
    const response = await ask(db);
    assert.equal(await response.text(), body);
    assert.deepEqual([...response.headers], [...untraced.headers]);
    assert.deepEqual(db.statements, plain.statements);
    assert.equal(random.mock.callCount() - before, 1);
  }
  assert.equal(logs.length, 1);
  assert.equal(logs[0].sampleRate, 0.01);
  for (const name of fields) assert.ok(Number.isInteger(logs[0][name]) && logs[0][name] >= 0, name);
  assert.doesNotMatch(JSON.stringify(logs), /SELECT|"open"|"wall"|"at"/);
});

test("overlapping calls do not count the same interval twice when the clock steps back", async t => {
  const { logs } = watch(t);
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  await observeCommons(new Request(coverage), async trace => {
    const first = timeCall(trace);
    now += 60;
    const second = timeCall(trace);
    now -= 50;
    first(1, false);
    now += 100;
    second(2, false);
    return new Response("ok");
  });
  assert.equal(logs[0].elapsedMs, 110);
  assert.deepEqual(totals(logs[0]), { ...none, dataWaitMs: 110, dataCallMs: 110, dataRunMs: 3 });
});

test("bad clocks, bad durations and traces built elsewhere cannot break a request", async t => {
  const logs: any[] = [];
  t.mock.method(console, "log", (entry: any) => logs.push(entry));
  t.mock.method(Math, "random", () => 0);
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  await observeCommons(new Request(coverage), async trace => {
    for (const duration of [NaN, Infinity, -5, "7", null, undefined]) {
      const done = timeCall(trace);
      now += 10;
      done(duration, false);
    }
    const done = timeCall(trace), shared = timeShared(trace);
    now -= 500;
    done(3, true);
    shared();
    return new Response("ok");
  });
  assert.deepEqual(totals(logs[0]), { ...none, dataWaitMs: 60, dataCallMs: 60, dataRunMs: 3, dataUntimedMs: 60, sharedWaits: 1 });

  const built: CommonsTrace = { stage: "test", dataRowsRead: 0, dataQueries: 0, dataFailures: 0, dataWaiting: 0,
    dataSlowestMs: 0, dataSlowestRunMs: 0, dataFaults: {}, retries: 0, attempts: [] };
  const before = structuredClone(built);
  for (const trace of [built, undefined]) {
    timeCall(trace)(1, true);
    timeShared(trace)();
  }
  assert.deepEqual(built, before);
});
