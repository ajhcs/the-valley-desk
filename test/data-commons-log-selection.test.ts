import assert from "node:assert/strict";
import test from "node:test";
import { observeCommons } from "../src/data/commons-telemetry";
import { DirectoryQueryError, DirectoryReads } from "../src/ingest/public-directory-reads";
import { serveCommonsApi } from "../src/data/commons";

const request = new Request("https://example.invalid/api/data/v1/coverage?secret=hidden-detail");

test("a 410 disposition leaves one bounded detail even on a routine sample miss", async t => {
  t.mock.method(Math, "random", () => 0.75);
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", (line: Record<string, unknown>) => logs.push(line));
  const gone = new Response(null, { status: 410 });
  new DirectoryReads().finish("api-regional-data", gone, 2);
  assert.equal(await observeCommons(request, async () => gone), gone);
  assert.deepEqual(logs.map(r => [r.event, r.status, r.sampleRate, r.httpFailure]), [
    ["directory_reads", 410, 1, false], ["commons_response", 410, 1, false],
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /hidden-detail/);
});

test("filing coordinator recoveries survive routine sampling even for a non-owner", async t => {
  t.mock.method(Math, "random", () => 0.75);
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", (line: Record<string, unknown>) => logs.push(line));
  const ok = new Response(null);
  await observeCommons(request, async trace => {
    trace.filingCheck = { requests: 2, ids: 1, owner: false, ms: 8 };
    trace.dataImportRetries = 1;
    return ok;
  });
  for (const reason of ["queue", "overload", "timeout"] as const) {
    await observeCommons(request, async trace => {
      trace.filingUnavailable = reason;
      return ok;
    });
  }
  assert.deepEqual(logs.map(r => [r.sampleRate, r.dataQueries, r.dataImportRetries, r.filingUnavailable]),
    [[1, 0, 1, undefined], [1, 0, undefined, "queue"], [1, 0, undefined, "overload"], [1, 0, undefined, "timeout"]]);
});

test("successful reads still sample once at 1 percent and failures retain their diagnostics", async t => {
  let draw = 0.01;
  t.mock.method(Math, "random", () => draw);
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", (line: Record<string, unknown>) => logs.push(line));
  for (draw of [0.01, 0.009]) {
    new DirectoryReads().finish("api-regional-data", new Response(null), 2);
    await observeCommons(request, async () => new Response(null));
  }
  draw = 0.75;
  new DirectoryReads().finish("api-regional-data", new Response(null, { status: 503 }), 2);
  await observeCommons(request, async () => new Response(null, { status: 503 }));
  await observeCommons(request, async trace => {
    trace.dataFaults.overloaded_queue = 1;
    trace.dataFailures = 1;
    return new Response(null);
  });
  await assert.rejects(observeCommons(request, async () => { throw new Error("hidden-detail"); }), /hidden-detail/);
  assert.deepEqual(logs.map(r => [r.status, r.sampleRate, r.overloaded]), [
    [200, 0.01, false], [200, 0.01, false], [503, 1, false],
    [503, 1, false], [200, 1, true], [500, 1, false],
  ]);
  assert.doesNotMatch(JSON.stringify(logs), /hidden-detail/);
});

test("a failed shared projection records every affected caller and one physical D1 failure", { timeout: 4000 }, async t => {
  const logs: any[] = [];
  t.mock.method(console, "log", message => logs.push(message));
  t.mock.method(console, "error", () => {});
  const joined = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let reads = 0, revisions = 0, matches = 0, writes = 0;
  const binding = { prepare(sql: string) {
    const statement = { bind() { return this; }, async all<T>() {
      if (sql.includes("FROM price_directory_revision")) {
        revisions++;
        return { results: [{ nonce: "r1" }] as T[] };
      }
      reads++;
      await release.promise;
      throw Error("D1 DB is overloaded. Requests queued for too long. private-detail");
    } };
    return statement;
  } };
  const store = {
    async match() { if (++matches === 8) joined.resolve(); return undefined; },
    async put() { writes++; },
  };
  const env = { VALLEY_DATA_DB: binding, CF_VERSION_METADATA: { id: "build" } };
  const burst = Array.from({ length: 8 }, (_, i) => {
    const req = new Request("https://example.org/api/data/v1/hospital-prices?q=private-selection" + i);
    return observeCommons(req, trace => serveCommonsApi(req, env, "https://example.org", { store, trace }));
  });
  await joined.promise;
  await new Promise(resolve => setTimeout(resolve, 0));
  release.resolve();
  for (const response of await Promise.all(burst)) assert.equal(response.status, 503);
  assert.deepEqual([revisions, reads, writes, logs.length], [8, 1, 0, 8]);
  assert.equal(logs.filter(x => x.sharedProjectionFault === "overloaded_queue").length, 7);
  assert.equal(logs.reduce((n, x) => n + x.dataFailures, 0), 1);
  assert.equal(logs.reduce((n, x) => n + x.dataQueries, 0), 9);
  const readsOfDirectory = new DirectoryReads();
  readsOfDirectory.unavailable("studies", new DirectoryQueryError(undefined, "overloaded_queue"));
  readsOfDirectory.finish("studies", new Response(null, { status: 503 }), 1);
  assert.equal(logs.at(-1).failures, 0);
  assert.ok(logs.every(x => x.overloaded && x.sampleRate === 1));
  assert.doesNotMatch(JSON.stringify(logs), /private-detail|private-selection/);
});
