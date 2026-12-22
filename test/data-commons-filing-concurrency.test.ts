import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import type { CommonsDb } from "../src/data/commons";
import { checkFiling } from "../src/data/filing-checks";
import worker, { FilingChecks } from "../src/data/filing-coordinator";
import { hospitalPricesApi } from "../src/data/commons-hospital-prices";

const one = "a".repeat(16), two = "c".repeat(16);
const url = "https://filing.invalid/check";
const query = (id: string, html = false) => new Request(url, { method: "POST", body: JSON.stringify({ id, html }) });
const wait = () => {
  let done!: () => void;
  const ready = new Promise<void>(resolve => { done = resolve; });
  return { done, ready };
};

function setup(read: (ids: string[], sql: string) => Promise<unknown[]>) {
  const calls: string[][] = [];
  const jobs: Promise<unknown>[] = [];
  const db = {
    prepare(sql: string) {
      return { bind(key: string) {
        return { async all() {
          const ids: string[] = key.startsWith("[") ? JSON.parse(key) : [key];
          calls.push(ids);
          return { results: await read(ids, sql) };
        } };
      } };
    },
  } as unknown as CommonsDb;
  const actor = new FilingChecks({ waitUntil(p) { jobs.push(p); } }, { VALLEY_DATA_DB: db });
  const client: CommonsDb = {
    prepare: () => { throw new Error("unexpected direct read"); },
    prices: { filingChecks: { idFromName: name => name, get: () => ({ fetch: (address, init) => actor.fetch(new Request(address, init)) }) } },
  };
  return { actor, client, calls, jobs, db };
}

test("only waiting requests share the publication read, including mixed HTML and API checks", async () => {
  let active = true;
  const started = wait(), release = wait();
  const { client, calls, jobs } = setup(async (ids, sql) => {
    const snapshot = active;
    if (snapshot) {
      assert.match(sql, /drug_price_files/);
      started.done();
      await release.ready;
    }
    return snapshot ? ids.map(id => ({ file_id: id, id, status: "reported", has_drugs: 1 })) : [];
  });
  const first = Promise.all([checkFiling(client, one, false), checkFiling(client, two, true), checkFiling(client, one, true)]);
  await started.ready;
  active = false;
  // A fresh read after withdrawal completes while the older SQL is in flight.
  assert.equal(await checkFiling(client, one, false), undefined);
  release.done();
  assert.deepEqual((await first).map(row => row?.id), [one, two, one]);
  assert.deepEqual(calls, [[one, two], [one]]);
  assert.equal(await checkFiling(client, two, true), undefined);
  assert.equal(calls.length, 3);
  await Promise.all(jobs);
});

test("the next batch observes a withdrawal during collection and a restoration", async () => {
  let active = true;
  const { client, calls } = setup(async ids => active ? ids.map(id => ({ id, status: "reported" })) : []);
  const pending = checkFiling(client, one, false);
  active = false;
  assert.equal(await pending, undefined);
  active = true;
  assert.equal((await checkFiling(client, one, false))?.id, one);
  assert.deepEqual(calls, [[one], [one]]);
});

test("queued requests fill larger groups under backpressure, with two active reads per shard", async () => {
  const both = wait(), release = wait();
  let active = 0, highest = 0;
  const { actor, calls } = setup(async () => {
    highest = Math.max(highest, ++active);
    if (active === 2) both.done();
    await release.ready;
    active--;
    return [];
  });
  const pending = Array.from({ length: 320 }, () => actor.fetch(query(one)));
  await both.ready;
  const refused = await actor.fetch(query(two));
  assert.equal(refused.status, 503);
  assert.equal((await refused.json()).queued, true);
  release.done();
  assert.ok((await Promise.all(pending)).every(r => r.status === 200));
  assert.equal(highest, 2);
  assert.equal(calls.length, 10);
});

test("a D1 overload fails the group closed, without retries, catalog lookup or price reads", async () => {
  const { client, calls } = setup(async () => { throw new Error("D1 overloaded too many requests"); });
  let direct = 0, storage = 0;
  client.prepare = () => { direct++; throw new Error("unexpected direct query"); };
  const responses = await Promise.all([one, two, one].map(file =>
    hospitalPricesApi(client, new URLSearchParams({ file }), async () => { storage++; throw new Error("unexpected storage"); })));
  assert.deepEqual(responses.map(r => r.status), [503, 503, 503]);
  assert.equal(direct + storage, 0);
  assert.deepEqual(calls, [[one, two]]);
});

test("transport failure uses fresh authoritative reads, overload and timeout never retry", async t => {
  const { client, db, calls } = setup(async () => []);
  client.prepare = db.prepare;
  const binding = client.prices!.filingChecks!;
  binding.get = () => ({ fetch: async () => { throw new Error("lost connection"); } });
  assert.equal(await checkFiling(client, one, false), undefined);
  assert.equal(calls.length, 1);
  binding.get = () => ({ fetch: async () => { throw Object.assign(new Error("busy"), { overloaded: true }); } });
  await assert.rejects(checkFiling(client, two, false), /busy/);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  binding.get = () => ({ fetch: () => new Promise<Response>(() => {}) });
  const slow = checkFiling(client, one, true);
  t.mock.timers.tick(8001);
  await assert.rejects(slow, /timed out/);
  assert.equal(calls.length, 1);
});

test("coordinator has no public endpoint, ignores malformed inputs and binds the same Commons database", async () => {
  const { actor, calls } = setup(async () => []);
  assert.equal(worker.fetch().status, 404);
  assert.equal((await actor.fetch(new Request(url))).status, 404);
  assert.equal((await actor.fetch(query("unsafe"))).status, 400);
  assert.equal(calls.length, 0);
  const site = JSON.parse(readFileSync("wrangler.jsonc", "utf8"));
  const service = JSON.parse(readFileSync("wrangler.filing-checks.jsonc", "utf8"));
  assert.equal(service.workers_dev, false);
  assert.equal(service.preview_urls, false);
  assert.equal(service.routes, undefined);
  assert.equal(service.account_id, site.account_id);
  assert.equal(service.name, site.durable_objects.bindings[0].script_name);
  assert.equal(service.d1_databases.length, 1);
  assert.equal(service.d1_databases[0].database_id, site.d1_databases.find((b: { binding: string }) => b.binding === "VALLEY_DATA_DB").database_id);
});
