import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import test from "node:test";
import type { CommonsTrace } from "../src/data/commons-telemetry";
import { createHospitalPriceReader } from "../src/data/hospital-price-store";

const hash = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
test("price release objects require the pinned index, exact range and content digest", async () => {
  const key = "hospital-prices/v1/files/example/rows/0.json.gz";
  const object = gzipSync('{"amount":"97.9104"}');
  const index = gzipSync(JSON.stringify({ [key]: [0, 7, object.length, hash(object)] }));
  const release = { version: 1, tag: "hospital-prices-" + "a".repeat(24), bucketHashes: Array(32).fill(hash(index)) };
  let indexRequests = 0;
  let status = 206;
  let data: Uint8Array = object;
  const read = createHospitalPriceReader(release, async (url, init) => {
    if (String(url).endsWith(".bin")) {
      indexRequests++;
      return new Response(index);
    }
    assert.equal(new Headers(init?.headers).get("Range"), `bytes=7-${object.length + 6}`);
    return new Response(Uint8Array.from(data), { status, headers: { "content-range": `bytes 7-${object.length + 6}/999` } });
  });
  assert.deepEqual(Buffer.from((await read(key))!), object);
  assert.deepEqual(Buffer.from((await read(key))!), object);
  assert.equal(indexRequests, 1);
  assert.equal(await read("hospital-prices/v1/unknown"), null);
  status = 200;
  await assert.rejects(read(key), /range unavailable/);
  status = 206;
  data = new Uint8Array(object.length);
  await assert.rejects(read(key), /verification failed/);
  const alteredIndex = createHospitalPriceReader({ ...release, bucketHashes: Array(32).fill("0".repeat(64)) }, async () => new Response(index));
  await assert.rejects(alteredIndex(key), /index verification failed/);
});

test("verified price locations survive index eviction and each object read verifies its bytes", async () => {
  const bytes = gzipSync('{"rows":[{"n":4}]}');
  const entry = [0, 7, bytes.length, hash(bytes)];
  const keys = Array.from({ length: 32 }, (_, bucket) => {
    for (let i = 0; ; i++) {
      const key = "hospital-prices/v1/files/example/rows/" + bucket + "-" + i + ".json.gz";
      if (parseInt(hash(key).slice(0, 2), 16) % 32 === bucket) return key;
    }
  });
  const indexes = keys.map(key => gzipSync(JSON.stringify({ [key]: entry })));
  const release = { version: 1, tag: "hospital-prices-" + "a".repeat(24), bucketHashes: indexes.map(hash) };
  let indexRequests = 0;
  let objectBytes = bytes;
  const read = createHospitalPriceReader(release, async (url, init) => {
    const index = /index-(\d\d)\.bin$/.exec(String(url));
    if (index) {
      indexRequests++;
      return new Response(indexes[Number(index[1])]);
    }
    assert.match(String(url), /\/hospital-prices-a{24}\/data-\d\d-000\.pack$/);
    assert.equal(new Headers(init?.headers).get("Range"), `bytes=7-${bytes.length + 6}`);
    return new Response(objectBytes, { status: 206, headers: { "content-range": `bytes 7-${bytes.length + 6}/999` } });
  });
  // The reader owns a snapshot of its release pins.
  release.tag = "hospital-prices-" + "c".repeat(24);
  release.bucketHashes[0] = "0".repeat(64);
  for (const key of keys) assert.deepEqual(Buffer.from((await read(key))!), bytes);
  assert.equal(indexRequests, 32);
  assert.deepEqual(Buffer.from((await read(keys[0]))!), bytes);
  objectBytes = bytes.subarray(0, bytes.length - 1);
  await assert.rejects(read(keys[0]), /object verification failed/);
  objectBytes = Buffer.alloc(bytes.length);
  await assert.rejects(read(keys[0]), /object verification failed/);
  assert.equal(indexRequests, 32);

  const differentRelease = createHospitalPriceReader(release, async () => new Response(indexes[0]));
  await assert.rejects(differentRelease(keys[0]), /index verification failed/);
});

test("the location cache evicts its least recently used entry at its limit", async () => {
  const payload = Uint8Array.of(1);
  const entry = [0, 0, payload.length, hash(payload)];
  const keysByBucket: string[][] = Array.from({ length: 32 }, () => []);
  for (let i = 0; i < 1400; i++) {
    const key = "hospital-prices/v1/files/example/rows/" + i + ".json.gz";
    keysByBucket[parseInt(hash(key).slice(0, 2), 16) % 32].push(key);
  }
  const [oldest, refreshed] = keysByBucket[0];
  const evictIndexes = keysByBucket.slice(1, 9).map(keys => keys[0]);
  const fillers = keysByBucket.slice(1).flatMap(keys => keys.slice(1)).slice(0, 1015);
  assert.equal(fillers.length, 1015);
  const index = gzipSync(JSON.stringify(Object.fromEntries(
    [oldest, refreshed, ...fillers, ...evictIndexes].map(key => [key, entry]),
  )));
  const release = { version: 1, tag: "hospital-prices-" + "a".repeat(24), bucketHashes: Array(32).fill(hash(index)) };
  let indexReads = 0;
  const ctx = { bucket: { async get(_key: string, options?: { range: { offset: number; length: number } }) {
    if (options) return { body: new Response(payload).body! };
    indexReads++;
    return { body: new Response(index).body! };
  } } };
  const read = createHospitalPriceReader(release, async () => { throw Error("unexpected network"); });
  for (const key of [oldest, refreshed, ...fillers, refreshed, ...evictIndexes]) {
    assert.deepEqual(await read(key, ctx), payload);
  }
  const afterFill = indexReads;
  assert.deepEqual(await read(refreshed, ctx), payload);
  assert.equal(indexReads, afterFill);
  assert.deepEqual(await read(oldest, ctx), payload);
  assert.equal(indexReads, afterFill + 1);
});

test("overlapping reads share a cold index only within their request and retry after failure", { timeout: 5000 }, async () => {
  const meta = "hospital-prices/v1/files/example/meta.json.gz";
  const codes = "hospital-prices/v1/files/example/codes/16.json.gz";
  const payload = Uint8Array.of(1);
  const entry = [0, 0, payload.length, hash(payload)];
  const index = gzipSync(JSON.stringify({ [meta]: entry, [codes]: entry }));
  const release = { version: 1, tag: "hospital-prices-" + "a".repeat(24), bucketHashes: Array(32).fill(hash(index)), r2Only: true };
  const read = createHospitalPriceReader(release, async () => { throw Error("unexpected network"); });
  const bothCold = Promise.withResolvers<void>();
  const corrupt = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  const retryStarted = Promise.withResolvers<void>();
  const retried = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
  let cold = 0;
  let stage = "";
  let indexReads = 0;
  let retrying = false;
  const trace: CommonsTrace = {
    get stage() { return stage; },
    set stage(value) {
      stage = value;
      if (value === "release_index" && ++cold === 2) bothCold.resolve();
    },
    dataRowsRead: 0, dataQueries: 0, dataFailures: 0, dataWaiting: 0,
    dataSlowestMs: 0, dataSlowestRunMs: 0, dataFaults: {}, retries: 0, attempts: [],
  };
  const first = { trace, bucket: { async get(key: string, options?: { range: { offset: number; length: number } }) {
    if (options) return { body: new Response(payload).body! };
    assert.ok(key.endsWith("/index-14.bin"));
    indexReads++;
    if (!retrying) return { body: new Response(await corrupt.promise).body! };
    retryStarted.resolve();
    return { body: new Response(await retried.promise).body! };
  } } };
  const initial = Promise.allSettled([read(meta, first), read(codes, first)]);
  await bothCold.promise;
  corrupt.resolve(Uint8Array.of(0));
  assert.deepEqual((await initial).map(result => result.status), ["rejected", "rejected"]);
  assert.equal(indexReads, 1);
  assert.equal(trace.attempts.filter(attempt => attempt.result === "digest").length, 1);

  retrying = true;
  const retry = read(meta, first);
  await retryStarted.promise;
  let secondIndexReads = 0;
  const second = { bucket: { async get(key: string, options?: { range: { offset: number; length: number } }) {
    if (options) return { body: new Response(payload).body! };
    assert.ok(key.endsWith("/index-14.bin"));
    secondIndexReads++;
    return { body: new Response(index).body! };
  } } };
  try {
    assert.deepEqual(await read(codes, second), payload);
    assert.equal(secondIndexReads, 1);
  } finally {
    retried.resolve(Uint8Array.from(index));
  }
  assert.deepEqual(await retry, payload);
  assert.equal(indexReads, 2);
});

function storageFixture() {
  const key = "hospital-prices/v1/files/private-locator/rows/000000.json.gz";
  const bytes = gzipSync('{"rows":[{"n":4}]}');
  const index = gzipSync(JSON.stringify({ [key]: [0, 7, bytes.length, hash(bytes)] }));
  const release = { version: 1, tag: "hospital-prices-" + "b".repeat(24), bucketHashes: Array(32).fill(hash(index)) };
  const cached = new Map<string, Uint8Array>();
  const store = {
    async match(k: Request) { const item = cached.get(k.url); return item && new Response(Uint8Array.from(item)); },
    async put(k: Request, r: Response) {
      assert.equal(r.status, 200);
      cached.set(k.url, new Uint8Array(await r.arrayBuffer()));
    },
  };
  const range = () => new Response(Uint8Array.from(bytes), {
    status: 206, headers: { "content-range": `bytes 7-${bytes.length + 6}/999` },
  });
  return { key, bytes, index, release, store, cached, range };
}

test("private R2 ranges, verified edge hits across isolates, corrupt cache eviction and revision isolation", async () => {
  const { key, bytes, index, release, store, cached } = storageFixture();
  let gets = 0;
  const bucket = {
    async get(path: string, options?: { range: { offset: number; length: number } }) {
      gets++;
      assert.ok(path.startsWith(release.tag + "/"));
      assert.deepEqual(options?.range, path.endsWith(".bin") ? undefined : { offset: 7, length: bytes.length });
      return { body: new Response(Uint8Array.from(options ? bytes : index)).body! };
    },
  };
  const read = () => createHospitalPriceReader(release, async () => { throw Error("unexpected network"); })(key, { bucket, store });
  assert.deepEqual(Buffer.from((await read())!), bytes);
  assert.equal(gets, 2);
  assert.equal(cached.size, 2);
  assert.deepEqual(Buffer.from((await read())!), bytes);
  assert.equal(gets, 2);
  for (const k of cached.keys()) cached.set(k, Uint8Array.of(0));
  assert.deepEqual(Buffer.from((await read())!), bytes);
  assert.equal(gets, 4);
  release.tag = "hospital-prices-" + "d".repeat(24);
  assert.deepEqual(Buffer.from((await read())!), bytes);
  assert.equal(gets, 6);
});

test("one transient retry per request, with no retry for bad ranges, holds or corrupt bytes", async () => {
  const { key, bytes, index, release, range, store, cached } = storageFixture();
  let calls = 0;
  const read = createHospitalPriceReader(release, async url => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    return String(url).endsWith(".bin") ? new Response(Uint8Array.from(index)) : new Response(null, { status: 502 });
  });
  await assert.rejects(read(key, { store }), /range unavailable/);
  assert.equal(calls, 3);
  assert.equal(cached.size, 1);
  for (const reply of [
    () => new Response(null, { status: 429 }),
    () => new Response(null, { status: 503, headers: { "retry-after": "45" } }),
    () => new Response(bytes, { status: 206, headers: { "content-range": "bytes 0-1/9" } }),
    () => new Response(bytes),
    () => new Response(new Uint8Array(bytes.length), { status: 206, headers: range().headers }),
  ]) {
    let attempts = 0;
    const reader = createHospitalPriceReader(release, async () => { attempts++; return reply(); });
    await assert.rejects(reader(key, { store }));
    assert.equal(attempts, 1);
    assert.equal(cached.size, 1);
  }
  const successful = createHospitalPriceReader(release, async () => {
    if (++calls === 4) throw Error("disconnected");
    return range();
  });
  assert.deepEqual(Buffer.from((await successful(key, { store }))!), bytes);
  assert.equal(calls, 5);
});

test("private price reads recover from a rejected get or interrupted body and log only fixed diagnostics", async t => {
  const { observeCommons } = await import("../src/data/commons-telemetry");
  const logs: unknown[] = [];
  t.mock.method(console, "log", (record: unknown) => logs.push(record));
  for (const fault of ["transport", "body_transport"]) {
    const { key, bytes, index, release, store, cached } = storageFixture();
    const calls: { key: string; range?: { offset: number; length: number } }[] = [];
    const reader = createHospitalPriceReader({ ...release, r2Only: true }, async () => assert.fail("read public fallback"));
    const result = await observeCommons(new Request("https://example.org/api/data/v1/hospital-prices?code=secret-code"), async trace => {
      const result = await reader(key, { store, trace, bucket: { async get(key, options) {
        calls.push({ key, range: options?.range });
        if (!options && calls.length === 1 && fault === "transport") throw Error("secret-provider-message");
        if (options && calls.length === 2 && fault === "body_transport") {
          return { body: new ReadableStream<Uint8Array>({
            start(controller) { controller.enqueue(bytes.subarray(0, 7)); },
            pull() { throw Error("secret-body-message"); },
          }) };
        }
        return { body: new Response(options ? bytes : index).body! };
      } } });
      return new Response(result);
    });
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
    assert.equal(cached.size, 2);
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[fault === "transport" ? 0 : 1], calls[fault === "transport" ? 1 : 2]);
    const output = JSON.stringify(logs.pop());
    assert.match(output, /"retries":1/);
    assert.match(output, new RegExp('"source":"r2"[^}]+"result":"' + fault + '"'));
    if (fault === "body_transport") assert.match(output, /"result":"body_transport"[^}]+"bytes":7/);
    assert.doesNotMatch(output, /secret|private-locator|example\.org/);
  }
});

test("private integrity faults do not retry and a private retry spends the shared backing budget", async () => {
  const { key, bytes, index, release } = storageFixture();
  for (const corrupt of [null, bytes.subarray(0, bytes.length - 1), Buffer.alloc(bytes.length), Buffer.alloc(bytes.length + 1)]) {
    let reads = 0;
    const reader = createHospitalPriceReader({ ...release, r2Only: true }, async () => assert.fail("read public fallback"));
    await assert.rejects(reader(key, { bucket: { async get(_key, options) {
      reads++;
      if (!options) return { body: new Response(index).body! };
      return corrupt && { body: new Response(corrupt).body! };
    } } }), /Private price facts unavailable/);
    assert.equal(reads, 2);
  }

  const calls: string[] = [];
  const reader = createHospitalPriceReader(release, async () => {
    calls.push("public range");
    return new Response(null, { status: 503 });
  });
  await assert.rejects(reader(key, { bucket: { async get(_key, options) {
    calls.push(options ? "private range" : "private index");
    if (calls.length === 1 || options) throw Error("disconnected");
    return { body: new Response(index).body! };
  } } }), /range unavailable/);
  assert.deepEqual(calls, ["private index", "private index", "private range", "public range"]);
});

test("bad storage falls back only to verified bytes and diagnostics exclude sensitive strings", async t => {
  const { observeCommons } = await import("../src/data/commons-telemetry");
  const { key, bytes, index, release, range } = storageFixture();
  const logs: unknown[] = [];
  t.mock.method(console, "log", (event: unknown) => logs.push(event));
  const req = new Request("https://example.org/api/data/v1/hospital-prices?code=secret-code");
  const reader = createHospitalPriceReader(release, async url =>
    String(url).endsWith(".bin") ? new Response(Uint8Array.from(index)) : range());
  const result = await observeCommons(req, async trace => {
    const body = await reader(key, {
      trace, bucket: { async get() { return { body: new Response("bad").body! }; } },
      store: { async match() { throw Error("secret-signed-url"); }, async put() { throw Error("full"); } },
    });
    return new Response(body);
  });
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
  assert.equal(logs.length, 1);
  const output = JSON.stringify(logs);
  assert.match(output, /api\/hospital-prices/);
  assert.match(output, /"source":"github"/);
  assert.match(output, /"result":"digest"/);
  assert.doesNotMatch(output, /secret|private-locator|example\.org/);
});

test("a D1 listing failure is distinguished from a failed file read in both request surfaces", async t => {
  const { observeCommons, serveCommonsApi, serveCommonsPage } = await import("../src/data/commons");
  const logs: unknown[] = [];
  t.mock.method(console, "log", (record: unknown) => logs.push(record));
  const fail = async () => { throw Error("private database detail"); };
  const db = { prepare: () => ({ all: fail, bind: () => ({ all: fail }) }) };
  const env = { VALLEY_DATA_DB: db };
  const origin = "https://thevalleydesk.org";
  for (const page of [true, false]) {
    const req = new Request(origin + (page ? "/discover/data?view=prices" : "/api/data/v1/hospital-prices"));
    const res = await observeCommons(req, trace => page
      ? serveCommonsPage(req, env, origin, "nonce", {}, { trace })
      : serveCommonsApi(req, env, origin, { trace }));
    assert.equal(res.status, 503);
    assert.doesNotMatch(await res.text(), /private database detail/);
  }
  assert.equal(logs.length, 2);
  for (const record of logs) {
    assert.match(JSON.stringify(record), /"dataFailures":1/);
    assert.match(JSON.stringify(record), /"stage":"price_directory"/);
    assert.doesNotMatch(JSON.stringify(record), /private database detail/);
  }
});

test("a D1 failure is logged as a fixed category without its message", async t => {
  const { observeCommons, serveCommonsPage } = await import("../src/data/commons");
  const { dataFault } = await import("../src/data/commons-telemetry");
  const messages = {
    import_running: "D1_ERROR: Currently processing a long-running import.",
    overloaded_queue: "D1_ERROR: D1 DB is overloaded. Requests queued for too long.",
    overloaded_resources: "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window",
    cpu_limit: "D1_ERROR: D1 DB exceeded its CPU time limit and was reset.",
    memory_limit: "D1_ERROR: D1 DB's isolate exceeded its memory limit and was reset.",
    timeout: "D1_ERROR: D1 DB storage operation exceeded timeout which caused object to be reset.",
    reset: "D1_ERROR: D1 DB reset because its code was updated.",
    connection: "D1_ERROR: Network connection lost.",
    missing_table: "D1_ERROR: no such table: code_meaning_release: SQLITE_ERROR",
    missing_column: "D1_ERROR: no such column: secret_column: SQLITE_ERROR",
    sql: "D1_ERROR: near \"secret\": syntax error: SQLITE_ERROR",
    other: "private database detail",
  };
  for (const [category, message] of Object.entries(messages)) assert.equal(dataFault(Error(message)), category);
  assert.equal(dataFault(Error("D1_ERROR: D1 DB is overloaded. Too many requests queued.")), "overloaded_queue");

  const logs: unknown[] = [];
  t.mock.method(console, "log", (record: unknown) => logs.push(record));
  for (const view of ["drug-prices", "codes", "340b"]) {
    const fail = async () => { throw Error(messages.overloaded_queue + " secret-detail"); };
    const db = { prepare: () => ({ all: fail, bind: () => ({ all: fail }) }) };
    const req = new Request("https://thevalleydesk.org/discover/data?view=" + view);
    const res = await observeCommons(req, trace => serveCommonsPage(req, { VALLEY_DATA_DB: db }, "https://thevalleydesk.org", "nonce", {}, { trace }));
    assert.equal(res.status, 503, view);
    assert.doesNotMatch(await res.text(), /secret-detail/);
    const record = JSON.stringify(logs.pop());
    assert.match(record, new RegExp(`"endpoint":"page/${view}"`));
    assert.match(record, /"dataFaults":\{"overloaded_queue":[1-9]/);
    assert.doesNotMatch(record, /secret-detail|D1_ERROR/);
  }
});

test("every slow request is logged with its slowest query split into waiting and running", async t => {
  const { observeCommons, serveCommonsApi } = await import("../src/data/commons");
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", (event: Record<string, unknown>) => logs.push(event));
  t.mock.method(Math, "random", () => 0.5);
  let now = 1_000_000, wait = 0;
  t.mock.method(Date, "now", () => now);
  const all = async () => { now += wait; return { results: [], meta: { rows_read: 3, duration: 1.6 } }; };
  const db = { prepare: () => ({ all, bind: () => ({ all }) }) };
  const req = new Request("https://example.org/api/data/v1/records?q=secret-search");
  const run = () => observeCommons(req, trace => serveCommonsApi(req, { VALLEY_DATA_DB: db }, "https://example.org", { trace }));
  assert.equal((await run()).status, 200);
  assert.equal(logs.length, 0, "an ordinary request is only sampled");
  wait = 6000;
  assert.equal((await run()).status, 200);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].endpoint, "api/records");
  assert.equal(logs[0].dataSlowestMs, 6000);
  assert.equal(logs[0].dataSlowestRunMs, 2);
  assert.equal(logs[0].sampleRate, 1);
  assert.doesNotMatch(JSON.stringify(logs), /secret-search|example\.org/);
});

test("a slow directory page logs its steps but never its address", async t => {
  const { DirectoryTimings } = await import("../src/ingest/public-directory-timings");
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", (event: Record<string, unknown>) => logs.push(event));
  let now = 0;
  t.mock.method(performance, "now", () => now);
  for (const [ms, exposed] of [[10, true], [7000, false]] as const) {
    const timings = new DirectoryTimings(exposed, "/discover/publication/doi%3A10.1%2Fsecret");
    await timings.measure("removals", async () => { now += ms; });
    const response = timings.finish(new Response("same"));
    assert.equal(await response.text(), "same");
    assert.equal(response.headers.has("server-timing"), exposed);
  }
  assert.deepEqual(logs, [{ event: "directory_slow", page: "publication", status: 200, elapsedMs: 7000, spans: "removals;dur=7000.0, directory;dur=7000.0" }]);
});

test("a request that is still stuck after five seconds names the step it is waiting for", async t => {
  const { observeCommons, serveCommonsApi } = await import("../src/data/commons");
  const { servePublicDirectory } = await import("../src/ingest/public-directory");
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", (event: Record<string, unknown>) => logs.push(event));
  t.mock.method(Math, "random", () => 0.5);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  let answer = () => {};
  const all = () => new Promise<{ results: never[] }>(resolve => { answer = () => resolve({ results: [] }); });
  const db = { prepare: () => ({ all, bind: () => ({ all }) }) };

  const data = new Request("https://example.org/api/data/v1/record-sources?q=secret-search");
  const commons = observeCommons(data, trace => serveCommonsApi(data, { VALLEY_DATA_DB: db }, "https://example.org", { trace }));
  await settle();
  t.mock.timers.tick(5000);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].event, "commons_waiting");
  assert.equal(logs[0].dataWaiting, 1);
  answer();
  assert.equal((await commons).status, 200);

  logs.length = 0;
  const store = { async match() { return undefined; }, async put() {} };
  const page = servePublicDirectory(new Request("https://example.org/discover/publication/doi%3A10.1%2Fsecret"), db as never,
    "https://example.org", "nonce", undefined, true, { store, build: "b" });
  await settle();
  t.mock.timers.tick(5000);
  assert.deepEqual(logs.map(({ event, page, waitingFor }) => ({ event, page, waitingFor })),
    [{ event: "directory_waiting", page: "publication", waitingFor: "version" }]);
  assert.doesNotMatch(JSON.stringify(logs), /secret|example\.org/);
  void page.catch(() => undefined);

  // A finished request leaves no timer behind.
  logs.length = 0;
  await observeCommons(data, async () => new Response("same"));
  await servePublicDirectory(new Request("https://example.org/robots-none", { method: "POST" }), undefined, "https://example.org");
  t.mock.timers.tick(60_000);
  assert.deepEqual(logs, []);
});

test("only the configured release check gets deterministic sampling and the same public response", async t => {
  const { observeCommons } = await import("../src/data/commons-telemetry");
  const logs: unknown[] = [];
  t.mock.method(console, "log", (event: unknown) => logs.push(event));
  t.mock.method(Math, "random", () => 0.5);
  const value = "e".repeat(64);
  const req = new Request("https://example.org/api/data/v1/coverage", { headers: { "X-TVD-Release-Check": value } });
  for (const digest of [undefined, hash("other"), hash(value)]) {
    const result = await observeCommons(req, async () => new Response("same"), digest);
    assert.equal(await result.text(), "same");
  }
  assert.equal(logs.length, 1);
  assert.match(JSON.stringify(logs), /"probe":true/);
  assert.ok(!JSON.stringify(logs).includes(value));
});

test("R2-only facts cannot fall back to a public download even after a digest failure", async () => {
  const { key, release } = storageFixture();
  let requests = 0;
  const read = createHospitalPriceReader({ ...release, r2Only: true }, async () => {
    requests++;
    return new Response("unexpected");
  });
  await assert.rejects(read(key), /Private price facts unavailable/);
  await assert.rejects(read(key, { bucket: { async get() { return { body: new Response("corrupt").body! }; } } }),
    /Private price facts unavailable/);
  assert.equal(requests, 0);
});
