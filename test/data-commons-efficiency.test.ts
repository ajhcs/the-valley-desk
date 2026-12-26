import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { plan } from "../src/data/commons-query";
import { nameFiler, observeCommons, serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { institutionFrame } from "../src/data/coverage-institutions";
import { selection } from "../src/data/coverage-model";
import { researchQuery } from "../src/ingest/public-directory-research";

const source = (path: string) => readFileSync(path, "utf8");
function fixture(t: test.TestContext, directory = false) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const folder = directory ? "migrations" : "migrations-data";
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith(".sql") || directory && file < "0046") continue;
    sql.exec(source(folder + "/" + file));
  }
  const statements: string[] = [];
  const kept = new Map<string, string>();
  const store = {
    async match(key: Request) {
      const body = kept.get(key.url);
      return body ? new Response(body) : undefined;
    },
    async put(key: Request, value: Response) { kept.set(key.url, await value.text()); },
  };
  const db = {
    projections: { build: "build", store },
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => {
        statements.push(text);
        assert.ok(args.length <= 100);
        return { results: sql.prepare(text).all(...args as never[]) as T[] };
      };
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const api = async (path: string) => {
    const origin = "https://thevalleydesk.org";
    const response = await serveCommonsApi(new Request(origin + "/api/data/v1/" + path),
      { VALLEY_DATA_DB: db, CF_VERSION_METADATA: { id: "build" } }, origin, { store });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { sql, db, api, statements, kept };
}

test("the snapshot is usable only after refresh and goes away on the first membership change", async t => {
  const { sql, db, statements } = fixture(t, true);
  sql.exec(`INSERT INTO research_institutions VALUES('uni','{"id":"uni","name":"Uni","aliases":[],"sites":[{"county":"Camden","name":"A","place":"Camden"}]}');
    INSERT INTO research_listings VALUES
      ('a','publication','Paper','2024','2023','topic','work','test','{"id":"a"}','{"county":["camden"],"institution":["uni"]}'),
      ('b','publication','Version','2025','2024','topic','work','test','{"id":"b"}','{"county":["camden"],"institution":["uni"]}'),
      ('1','project','Code','2026','2025','topic','1','test','{"id":"1"}','{"county":["camden"],"institution":["uni"]}')`);
  const refresh = source("ops/research-summary.sql");
  const frame = (enabled = true) => institutionFrame({ VALLEY_DESK_DB: db, PUBLICATIONS_PUBLIC_ENABLED: String(enabled) },
    selection(new URLSearchParams("unit=institution")));
  const current = () => sql.prepare("SELECT generation FROM research_current_snapshot").get()?.generation;
  const search = () => researchQuery(db, new URLSearchParams("county=camden&institution=uni&kind=publication"), []);
  const before = await frame(), off = await frame(false);
  assert.equal(before.rows[0].evidence[1].result, "1 work");
  assert.equal(before.rows[0].evidence[1].period, "2023 – 2024");
  sql.exec(refresh);
  assert.ok(current());
  statements.length = 0;
  assert.deepEqual(await frame(), before);
  assert.deepEqual(await frame(false), off);
  assert.ok(!statements.some(s => s.includes("JOIN research_visible")));
  const first = await search();
  assert.equal(first.total, 2);
  statements.length = 0;
  assert.deepEqual(await search(), first);
  assert.equal(statements.length, 1);
  sql.exec("INSERT INTO publication_removals(id) VALUES('a')");
  assert.equal(current(), undefined);
  assert.equal((await search()).total, 1);
  assert.equal((await frame()).rows[0].evidence[1].period, "2024");
  for (const change of [
    "DELETE FROM publication_removals", "UPDATE study_visibility SET enabled=1", "UPDATE dataset_visibility SET enabled=1",
    "INSERT INTO public_directory_removals(github_id) VALUES('1')", "UPDATE research_listings SET activity='2022' WHERE id='b'",
    "DELETE FROM research_facets WHERE id='a'", "DELETE FROM research_listings WHERE id='b'",
  ]) {
    sql.exec(refresh);
    assert.ok(current());
    sql.exec(change);
    assert.equal(current(), undefined, change);
    const direct = await frame();
    sql.exec(refresh);
    assert.deepEqual(await frame(), direct);
  }
  const at = refresh.lastIndexOf("INSERT INTO research_summary_kinds");
  sql.exec(refresh.slice(0, at));
  assert.equal(current(), undefined);
  sql.exec("DELETE FROM public_directory_removals");
  sql.exec(refresh.slice(at));
  assert.equal(current(), undefined, "a change during a refresh must not resurrect stale counts");
  sql.exec("DROP TABLE public_directory_removals");
  await assert.rejects(frame());
});

test("organization, service and hospital file caches honor live revisions and source withdrawals", async t => {
  const { sql, api, statements, kept } = fixture(t);
  sql.exec(`INSERT INTO commons_sources VALUES
    ('institutions','schools','A','Title','https://example.org','https://example.org',NULL,'2026','r1',1,1),
    ('hospital-prices','price','A','Title','https://example.org','https://example.org',NULL,'2026','r2',1,1);
    INSERT INTO commons_records VALUES
    ('1','institutions','schools','school','institution','entry','2020','2021','34007','reported','a','url','a','{"name":"University"}'),
    ('2','hospital-prices','price','price-file','hospital_price_file','hospital-price-file',NULL,NULL,NULL,'reported','file','url','file','{"locations":[],"mrf_url":"https://example.org/x"}');
    INSERT INTO datasets VALUES('regional:x','Sites','A','url',NULL,'citation','','places','2025',NULL,1,'v1');
    INSERT INTO places(dataset_id,id,name,county_fips,attributes) VALUES('regional:x','1','Site','34007','{}');`);
  // Finish the same per-source summaries as the production writer before
  // checking warm reads. During an import these records must be read live.
  for (const [track, id] of [["institutions", "schools"], ["hospital-prices", "price"]]) {
    sql.exec(source("ops/stored/organization-source.sql")
      .replaceAll("{track}", `'${track}'`).replaceAll("{source}", `'${id}'`));
  }
  const org = "coverage?unit=organization", sites = "coverage?unit=service";
  assert.equal((await api(org)).total, 1);
  assert.equal((await api("hospital-prices")).files.length, 1);
  assert.equal((await api(sites)).summary.found, 0);
  statements.length = 0;
  assert.equal((await api(org + "&q=university&county=Camden")).total, 1);
  assert.equal((await api(org + "&show=gaps")).total, 0);
  assert.equal((await api(sites + "&county=Camden")).total, 1);
  assert.equal((await api("hospital-prices")).files.length, 1);
  assert.ok(!statements.some(s => /commons_records|GROUP BY (p\.dataset_id,)?p\.county_fips/.test(s)));
  assert.equal(kept.size, 3);
  assert.equal(statements.filter(s => s.includes("FROM price_directory_revision WHERE id=1")).length, 1);
  sql.exec("UPDATE commons_sources SET active=0; UPDATE places SET lat=1,lon=2; UPDATE datasets SET revision='v2'");
  assert.equal((await api(org)).total, 0);
  assert.equal((await api("hospital-prices")).files.length, 0);
  assert.equal((await api(sites)).summary.found, 1);
  sql.exec("UPDATE commons_sources SET active=1, revision='new'; UPDATE commons_records SET status='suppressed' WHERE id='1'");
  assert.equal((await api(org)).summary.found, 0);
  assert.equal((await api("hospital-prices")).files.length, 1);
  sql.exec("UPDATE commons_sources SET active=0; ALTER TABLE datasets DROP COLUMN revision");
  assert.equal((await api(org)).total, 0);
});

test("a brief import interruption rechecks live price visibility and never opens a withdrawn file", async t => {
  const { db, sql, api } = fixture(t);
  sql.exec(`INSERT INTO commons_sources VALUES
    ('hospital-prices','price','A','Title','https://example.org','https://example.org',NULL,'2026','r2',1,1);
    INSERT INTO commons_records VALUES
    ('2','hospital-prices','price','price-file','hospital_price_file','hospital-price-file',NULL,NULL,NULL,'reported','file','url','file','{"locations":[],"mrf_url":"https://example.org/x"}')`);
  assert.equal((await api("hospital-prices")).files.length, 1);
  const messages: unknown[] = [];
  t.mock.method(console, "log", (value: unknown) => messages.push(value));
  const prepare = db.prepare.bind(db);
  let attempts = 0;
  const env = { VALLEY_DATA_DB: { ...db, prepare(text: string) {
    const stmt = prepare(text);
    if (!text.includes("FROM price_directory_revision WHERE id=1")) return stmt;
    return { ...stmt, async all<T>() {
      if (++attempts === 1) {
        sql.exec("UPDATE commons_sources SET active=0");
        throw Error("D1_ERROR: Currently processing a long-running import. private details");
      }
      return stmt.all<T>();
    } };
  } } };
  const origin = "https://thevalleydesk.org";
  const req = new Request(origin + "/api/data/v1/hospital-prices");
  const response = await observeCommons(req, trace => serveCommonsApi(req, env, origin, { trace }));
  assert.equal(response.status, 200);
  assert.equal((await response.json() as { files: unknown[] }).files.length, 0);
  assert.equal(attempts, 2);
  assert.equal(messages.length, 1);
  assert.match(JSON.stringify(messages), /"dataImportRetries":1/);
  assert.doesNotMatch(JSON.stringify(messages), /private details/);
});

test("a persistent import, overload and schema errors cannot trigger repeated price reads", async t => {
  const origin = "https://thevalleydesk.org";
  const store = { async match() { throw Error("never serve unverified cache"); }, async put() {} };
  const messages: unknown[] = [];
  t.mock.method(console, "log", (value: unknown) => messages.push(value));
  for (const page of [false, true]) {
    let attempts = 0;
    const fail = async () => { attempts++; throw Error("D1_ERROR: Currently processing a long-running import."); };
    const env = { VALLEY_DATA_DB: { prepare: () => ({ all: fail, bind: () => ({ all: fail }) }) }, CF_VERSION_METADATA: { id: "build" } };
    const req = new Request(origin + (page ? "/discover/data?view=prices" : "/api/data/v1/hospital-prices"));
    const response = await observeCommons(req, trace => page
      ? serveCommonsPage(req, env, origin, "nonce", {}, { trace, store })
      : serveCommonsApi(req, env, origin, { trace, store }));
    assert.equal(response.status, 503);
    assert.equal(attempts, 2);
    assert.match(JSON.stringify(messages.pop()), /"import_running":2/);
  }
  for (const message of ["D1 DB is overloaded", "no such column: secret", "Network connection lost", "SQLITE_ERROR"]) {
    let attempts = 0;
    const fail = async () => { attempts++; throw Error(message); };
    const env = { VALLEY_DATA_DB: { prepare: () => ({ all: fail, bind: () => ({ all: fail }) }) } };
    const req = new Request(origin + "/api/data/v1/hospital-prices");
    const response = await observeCommons(req, trace => serveCommonsApi(req, env, origin, { trace }));
    assert.equal(response.status, 503);
    assert.equal(attempts, 1);
  }
});

test("long and combined lists preserve types, exclusions and nulls within the D1 parameter budget", t => {
  const { sql } = fixture(t);
  sql.exec(`INSERT INTO measures VALUES('m','regional:x','A','n','t','a','[]',NULL,NULL,1);
    INSERT INTO geographies VALUES('g','county','34007','Camden','34007');
    INSERT INTO observations(measure_id,geo_id,period,value,county_fips) VALUES
      ('m','g','a',1,'34007'),('m','g','b',NULL,'34007'),('m','g','c',3,'34007'),('m','missing','d',9,'34007')`);
  const dataset = { op:"in", content:{ field:"dataset_id", value:["regional:x", ...Array(299).fill("x")] } };
  const numeric = { op:"exclude", content:{ field:"value", value:Array(300).fill("1") } };
  const filters = { op:"and", content:[dataset, ...Array(23).fill(numeric)] };
  const q = plan("observations", { filters, sort:["value:desc"], facets:["county"], size:1 });
  for (const stmt of [q.page,q.count,...q.facets]) {
    assert.ok(stmt.args.length <= 100);
    assert.ok(sql.prepare(stmt.sql).all(...stmt.args as never[]).length);
  }
  assert.equal(sql.prepare(q.page.sql).get(...q.page.args as never[])?.value, 3, "orphan is removed before LIMIT");
  const simple = { op:"=", content:{ field:"dataset_id", value:"regional:x" } };
  for (const sort of [["value:desc"],["value"],["value","geo_name"]]) {
    const { page } = plan("observations", { filters:simple, sort });
    const rows = sql.prepare(page.sql).all(...page.args as never[]);
    assert.deepEqual(rows.map(r => r.value), sort[0] === "value" ? [null,1,3] : [3,1,null]);
  }
});

test("geographies can continue beyond 5000 without skipping ties", async t => {
  const { sql, api } = fixture(t);
  sql.exec(`WITH RECURSIVE numbers(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM numbers WHERE n<5002)
    INSERT INTO geographies SELECT 'g'||n,'tract','same','Area','34007' FROM numbers`);
  const first = await api("geographies?county=Camden");
  assert.equal(first.next_from, 5000);
  const last = await api("geographies?county=Camden&from=" + first.next_from);
  assert.equal(last.next_from, undefined);
  assert.equal(new Set([...first.geographies,...last.geographies].map(g => g.id)).size, 5002);
});

test("a tax return's values are found through its filer, and nothing else is narrowed", () => {
  const dataset = { op: "=", content: { field: "dataset_id", value: "regional:irs-990-hospital-filings" } };
  const other = (value: unknown, op = "=") => ({ op, content: { field: "other", value } });
  const ask = (...content: unknown[]) => ({ filters: { op: "and", content } });
  const known = nameFiler("observations", ask(dataset, other("201121379349300522")));
  assert.deepEqual((known.filters as { content: unknown[] }).content.at(-1), { op: "in", content: { field: "geo_id", value: ["filing-organization:231352203"] } });
  const db = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) db.exec(source("migrations-data/" + file));
  const { count } = plan("observations", known);
  const steps = db.prepare("EXPLAIN QUERY PLAN " + count.sql).all(...count.args as string[]).map((r) => String(r.detail)).join("\n");
  db.close();
  assert.match(steps, /PRIMARY KEY \(measure_id=\? AND geo_id=\?\)/);
  for (const request of [ask(dataset, other("1")), ask(dataset, other(["201121379349300522", "1"], "in")), ask(dataset), ask(other("201121379349300522")),
    ask({ op: "=", content: { field: "dataset_id", value: "regional:acs-income" } }, other("201121379349300522")), ask(dataset, other("201121379349300522", "!="))])
    assert.equal(nameFiler("observations", request), request);
  const places = ask(dataset, other("201121379349300522"));
  assert.equal(nameFiler("places", places), places);
});
