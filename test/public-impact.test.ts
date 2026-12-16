import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker.js";
import impact from "../src/content/impact.json";
import { handleImpact, impactContent } from "../src/ingest/public-impact";
import { completedDays, readCoverage, type ImpactEnv } from "../src/ingest/public-impact-data";
import { fundingDisplay, fundingSummary, homeImpact } from "../src/ingest/public-impact-funding";
import { fetchTraffic, measure, measurementAttributes, readTraffic } from "../src/ingest/public-impact-traffic";

const origin = "https://thevalleydesk.org";
const now = new Date("2026-12-15T22:00:00Z");
const timestamp = (day: string) => new Date(day + "T00:00:00Z");
const request = (path: string, method = "GET") => new Request(origin + path, { method });

function directory() {
  const db = new DatabaseSync(":memory:");
  const load = (path: string) => db.exec(readFileSync(path + ".sql", "utf8"));
  load("ops/directory-removals");
  for (const name of ["0046_research_directory", "0047_clinical_studies", "0048_paper_repository_links", "0050_datasets", "0052_regional_data"])
    load("migrations/" + name);
  load("ops/research-summary");
  load("migrations/0059_research_snapshot");
  db.exec(`UPDATE study_visibility SET enabled=1; UPDATE dataset_visibility SET enabled=1;
    UPDATE regional_data_visibility SET enabled=1;
    CREATE TABLE hospital_coverage_sites(in_hospital_denominator INTEGER);
    INSERT INTO hospital_coverage_sites VALUES (1),(1),(0);`);
  const add = db.prepare("INSERT INTO research_listings VALUES(?,?,'Private fixture text',?,?,'',?,'','{}',?)");
  const facets = (id: string) => JSON.stringify({ institution: [id] });
  add.run("paper", "publication", "2026-12-08", "2026-12-14", "work", facets("a"));
  add.run("preprint", "publication", "2026-12-08", "2026-12-07", "work", facets("a"));
  add.run("study", "study", "2026-01-01", "2026-12-08", "study", facets("b"));
  add.run("data", "dataset", "2026-12-14", "2026-12", "data", facets("c"));
  add.run("code", "project", "2026-12-15", "2026-12", "code", facets("a"));
  add.run("region", "regional-data", "2026-12-07", "2026-12-15", "region", "{}");
  load("ops/research-summary");
  const queries: string[] = [];
  const bind = (sql: string, args: (string | number)[] = []) => ({
    bind: (...values: (string | number)[]) => bind(sql, values),
    all: async () => {
      queries.push(sql);
      return { results: db.prepare(sql).all(...args) };
    },
  });
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true",
    VALLEY_DESK_DB: { prepare: bind }, VALLEY_DATA_DB: { prepare: bind } } as unknown as ImpactEnv;
  return { db, queries, env };
}

test("coverage uses guarded public works, inpatient sites and distinct listing activity across seven completed UTC days", async t => {
  const { db, env, queries } = directory();
  t.after(() => db.close());
  const { coverage, nav } = await readCoverage(env, true, now);
  assert.equal(nav.commons, true);
  assert.deepEqual(coverage.totals, { publication: 1, project: 1, dataset: 1, study: 1, "regional-data": 1 });
  assert.equal(coverage.hospitals, 2);
  assert.equal(coverage.institutions, 3);
  assert.deepEqual(coverage.week, { listings: 3, additions: 2, from: "2026-12-08", through: "2026-12-14" });
  assert.ok(queries.some(sql => sql.includes("EXISTS (SELECT 1 FROM research_current_snapshot)")));
  assert.ok(!queries.some(sql => sql.includes("count(DISTINCT group_id) AS works")));
  queries.length = 0;
  const brief = await readCoverage(env, false, now);
  assert.deepEqual(brief.coverage.totals, coverage.totals);
  assert.equal(brief.coverage.week, undefined);
  assert.ok(!queries.some(sql => /hospital_coverage_sites|research_summary_facets|UNION ALL/.test(sql)));
  db.exec("INSERT INTO publication_removals(id) VALUES('paper'), ('preprint'); UPDATE dataset_visibility SET enabled=0");
  const changed = await readCoverage(env, true, now);
  assert.deepEqual(changed.coverage.totals, { project: 1, study: 1, "regional-data": 1 });
  assert.equal(changed.coverage.institutions, 2);
  assert.equal(changed.coverage.week?.listings, 1);
  assert.equal(changed.coverage.week?.additions, 0);
  assert.ok(queries.some(sql => sql.includes("count(DISTINCT group_id) AS works")));
});

test("public gates restrict every count, even when the original summary is still present", async t => {
  const { db, env } = directory();
  t.after(() => db.close());
  const regionalOnly = await readCoverage({ ...env, PUBLICATIONS_PUBLIC_ENABLED: "false" }, true, now);
  assert.deepEqual(regionalOnly.coverage.totals, { project: 1, "regional-data": 1 });
  assert.equal(regionalOnly.coverage.institutions, 1);
  assert.equal(regionalOnly.coverage.week?.listings, 0);
  db.exec("UPDATE regional_data_visibility SET enabled=0; UPDATE study_visibility SET enabled=0");
  const { coverage, nav } = await readCoverage(env, true, now);
  assert.deepEqual(coverage.totals, { publication: 1, project: 1, dataset: 1 });
  assert.equal(coverage.hospitals, undefined);
  assert.equal(nav.commons, false);
  const page = impactContent(coverage, undefined, nav, now);
  assert.doesNotMatch(page, /Regional datasets|Inpatient hospital sites|Clinical studies|view=hospital-coverage/);
  db.exec("DROP TABLE hospital_coverage_sites; UPDATE regional_data_visibility SET enabled=1");
  const failed = await readCoverage(env, true, now);
  assert.equal(failed.coverage.hospitals, undefined);
  assert.equal(failed.coverage.totals.publication, 1);
  assert.deepEqual((await readCoverage({}, true)).coverage.totals, {});
  assert.deepEqual(completedDays(timestamp("2024-03-01"), 7), { from: "2024-02-23", through: "2024-02-29" });
});

test("the Worker publishes a linked, no-store impact page, a stand-alone report and an RSS feed", async t => {
  const { db, env } = directory();
  t.after(() => db.close());
  const result = await worker.fetch(request("/impact/"), env, {});
  assert.equal(result.status, 200);
  assert.match(result.headers.get("cache-control")!, /no-store/);
  const page = await result.text();
  assert.match(page, /<h1>Impact &amp; Sustainability<\/h1>/);
  assert.ok(page.includes(`rel="canonical" href="${origin}/impact"`));
  assert.match(page, /href="\/impact\/report" download/);
  assert.match(page, /href="\/impact\/updates.xml"/);
  assert.match(page, /desk-impact\.css/);
  assert.doesNotMatch(page, /Private fixture text|data-count-visitors|data-count-searches/);
  const support = await (await worker.fetch(request("/support"), env, {})).text();
  assert.match(support, /<strong>1<\/strong> publication</);
  assert.match(support, /<strong>1<\/strong> clinical study</);
  assert.match(support, /href="\/impact"/);
  for (const [value, expected] of [["dataset", "dataset"], ["unknown", "publication"]]) {
    const form = await (await worker.fetch(request("/discover/suggest?type=" + value), env, {})).text();
    assert.ok(form.includes(`name="item_type" value="${expected}" checked`));
    assert.equal((form.match(/name="item_type" value="\w+" checked/g) ?? []).length, 1);
  }
  for (const path of ["/impact", "/impact/report", "/impact/updates.xml"]) {
    const head = await worker.fetch(request(path, "HEAD"), env, {});
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("cache-control"), path === "/impact/report" ? "no-store, no-transform" : "no-store");
    assert.equal(await head.text(), "");
    assert.equal((await worker.fetch(request(path, "POST"), env, {})).status, 405);
    assert.notEqual((await worker.fetch(request(path), { ...env, DIRECTORY_PUBLIC_ENABLED: "false", ASSETS: { fetch: async () => new Response(null, { status: 404 }) } }, {})).status, 200);
  }
  const report = await handleImpact(request("/impact/report"), env, origin, undefined, now);
  assert.match(report.headers.get("content-disposition")!, /attachment; filename="valley-desk-impact-2026-12-15.html"/);
  assert.equal(report.headers.get("cache-control"), "no-store, no-transform");
  const doc = await report.text();
  assert.match(doc, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">/);
  assert.match(doc, /2026 impact report/);
  assert.match(doc, /<details open/);
  assert.match(doc, /https:\/\/thevalleydesk\.org\/discover/);
  assert.doesNotMatch(doc, /<script|href="\/|Private fixture text|<form|\bsrc=|<link\b|url\(/i);
  const rss = await handleImpact(request("/impact/updates.xml"), env, origin, undefined, now);
  assert.match(rss.headers.get("content-type")!, /^application\/rss\+xml/);
  const feed = await rss.text();
  assert.match(feed, /<rss version="2\.0">/);
  assert.match(feed, /<item>[\s\S]*<pubDate>/);
  const publishedItems = impact.updates.filter(item => item.date <= "2026-12-15");
  assert.equal(new Set(publishedItems.map(item => item.id)).size, publishedItems.length);
  for (const { id } of publishedItems) {
    assert.match(id, /^[a-z0-9-]+$/);
    assert.ok(doc.includes(`id="update-${id}"`));
    assert.ok(feed.includes(`<link>${origin}/impact#update-${id}</link>`));
    assert.ok(feed.includes(`<guid>${origin}/impact#update-${id}</guid>`));
  }
  const earlier = await handleImpact(request("/impact/updates.xml"), env, origin, undefined, timestamp("2026-12-14"));
  assert.doesNotMatch(await earlier.text(), /15 Dec 2026/);
});

test("estimates disclose their basis and never present missing receipts as zero", () => {
  const display = fundingDisplay(true, null, now);
  assert.deepEqual(Object.keys(impact.estimate).sort(), ["asOf", "hostingPerDayCents"]);
  assert.match(display, /Cloudflare hosting averages <strong>\$3\.60 a day/);
  assert.match(display, /about \$108 for 30 days/);
  assert.match(display, /covers hosting alone/);
  assert.doesNotMatch(display, /<progress|% funded|remaining need|\$0\b/i);
  const section = homeImpact({ publication: 1234, study: 1 });
  for (const fragment of ["1,234", "clinical study", "$3.60 a day", "$108 for 30 days", "/support#friend", "/support#once", "/support#institutions", "/impact#costs"])
    assert.ok(section.includes(fragment));
});

test("only a reconciled, closed month enables a meter and separates cash, credits, gap and excess", () => {
  const money = { month: "2026-11", hostingCents: 30000, individualsCents: 8500, institutionsCents: 7500, creditsCents: 2500 };
  const report = fundingDisplay(true, money, now);
  for (const fragment of ["$185", "$300", "November 2026", "61.7%", "$85", "$75", "$25", "$115", "credits applied", "<progress"])
    assert.ok(report.includes(fragment));
  const extra = fundingSummary({ ...money, individualsCents: 30001 }, now)!;
  assert.equal(extra.gap, 0);
  assert.equal(extra.percent, "100.0");
  assert.equal(extra.excess, 10001);
  assert.equal(extra.covered, 30000);
  assert.equal(fundingSummary({ ...money, individualsCents: 19999 }, now)!.percent, "99.9");
  for (const patch of [{ month: "2026-12" }, { month: "2026-13" }, { month: "2027-01" }, { hostingCents: 0 },
    { institutionsCents: NaN }, { institutionsCents: -1 }, { individualsCents: .5 }, { creditsCents: undefined }, { creditsCents: 30001 }]) {
    assert.equal(fundingSummary({ ...money, ...patch } as typeof money, now), undefined);
  }
});

const zone = "b".repeat(32);
const secret = "local-test";
const counts = { api: [{ count: 20 }], crawlers: [{ count: 12 }], overlap: [{ count: 8 }],
  searches: [{ count: 14 }], visitors: [{ count: 9 }] };
const aggregate = (results: object) => Response.json({ data: { viewer: { zones: [results] } } });
const active = { visitorsFrom: "2026-12-01", searchesFrom: "2026-11-15" };

test("API, bot and intersection requests use distinct filters, complete UTC days and one host", async t => {
  const queries: string[] = [];
  const mock = t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(url, "https://api.cloudflare.com/client/v4/graphql");
    assert.equal(opts.redirect, "manual", "Workers support manual redirect handling");
    assert.equal(new Headers(opts.headers).get("authorization"), "Bearer " + secret);
    queries.push(JSON.parse(String(opts.body)).query);
    return aggregate(counts);
  });
  const current = await fetchTraffic(zone, secret, now, { visitorsFrom: null, searchesFrom: null });
  assert.deepEqual(current, { from: "2026-11-15", through: "2026-12-14", api: 20, crawlers: 12, overlap: 8, searches: null });
  const query = queries[0];
  assert.equal(query.match(/clientRequestHTTPHost:"thevalleydesk.org"/g)?.length, 3);
  assert.equal(query.match(/verifiedBotCategory:"AI Crawler"/g)?.length, 2);
  assert.equal(query.match(/clientRequestHTTPMethodName:"GET",edgeResponseStatus_geq:200,edgeResponseStatus_lt:300/g)?.length, 2);
  assert.match(query, /datetime_geq:"2026-11-15T00:00:00Z",datetime_lt:"2026-12-15T00:00:00Z"/);
  assert.match(query, /\/api\/data\/v1\/%/);
  assert.match(query, /\/api\/directory\/%/);
  assert.doesNotMatch(query, /clientIP|clientRequestQuery|userAgent|visitors:|searches:/i);
  assert.ok(!query.includes(secret));
  const partial = await fetchTraffic(zone, secret, now, { searchesFrom: "2026-11-16", visitorsFrom: "2026-12-02" });
  assert.deepEqual(partial, current);
  const measured = await fetchTraffic(zone, secret, now, active);
  assert.deepEqual(measured.visitors, { from: "2026-12-01", n: 9 });
  assert.equal(measured.searches, 14);
  assert.match(queries[2], /visitors:.*datetime_geq:"2026-12-01.*\/impact\/visit".*edgeResponseStatus:204/);
  assert.match(queries[2], /searches:.*\/impact\/search".*edgeResponseStatus:204/);
  assert.equal((await fetchTraffic(zone, secret, timestamp("2027-01-01"), active)).visitors, undefined);
  mock.mock.mockImplementation(async () => aggregate({ ...counts, overlap: [{ count: 30 }] }));
  assert.equal((await fetchTraffic(zone, secret, now)).overlap, null);
  const page = impactContent({ totals: {} }, current, {}, now);
  assert.match(page, /Requests in both groups/);
  assert.match(page, /verified AI crawler requests/i);
  assert.doesNotMatch(page, />\d+ estimated human visitors|Research searches submitted|32 requests/i);
  assert.match(impactContent({ totals: {} }, measured, {}, now), /9 estimated human visitors/);
});

test("missing or partial analytics preserve a dated fallback and refresh after midnight UTC", async t => {
  const config = { IMPACT_ZONE_ID: zone, IMPACT_ANALYTICS_TOKEN: secret };
  const cache = new Map<string, Response>();
  const store = {
    match: async (request: Request) => cache.get(request.url)?.clone(),
    put: async (request: Request, response: Response) => { cache.set(request.url, response); },
  };
  const mock = t.mock.method(globalThis, "fetch", async () => aggregate(counts));
  assert.equal(await readTraffic({}, timestamp("2026-01-01"), store), undefined);
  assert.deepEqual(await readTraffic({}, now, store), impact.traffic);
  assert.equal(mock.mock.callCount(), 0);
  assert.equal((await readTraffic(config, now, store))?.api, 20);
  assert.equal((await readTraffic(config, now, store))?.api, 20);
  assert.equal(mock.mock.callCount(), 1);
  await readTraffic(config, timestamp("2026-12-16"), store);
  assert.equal(mock.mock.callCount(), 2);
  assert.ok([...cache.keys()].every(url => !url.includes(secret)));
  let refreshing: Promise<unknown> | undefined;
  const nextDay = timestamp("2026-12-17");
  const previous = await readTraffic(config, nextDay, store, work => { refreshing = work; });
  assert.equal(previous?.through, "2026-12-15");
  assert.ok(refreshing);
  await refreshing;
  assert.equal((await readTraffic(config, nextDay, store))?.through, "2026-12-16");
  assert.equal(mock.mock.callCount(), 3);
  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  const outage = timestamp("2026-12-18");
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.equal((await readTraffic(config, outage, store))?.through, "2026-12-16");
    const retry = [...cache.keys()].find(url => url.endsWith("/retry/2026-12-18"))!;
    assert.equal(cache.get(retry)?.status, 204);
    assert.equal((await readTraffic(config, outage, store))?.api, 20);
    assert.equal(mock.mock.callCount(), 4 + attempt);
    cache.delete(retry); // Model expiry of the short retry delay.
  }
  mock.mock.mockImplementation(async () => aggregate(counts));
  assert.equal((await readTraffic(config, outage, store))?.through, "2026-12-17");
  for (const result of [() => aggregate({}), () => aggregate({ ...counts, api: [{ count: -10 }] }),
    () => Response.json({ errors: [{ message: "zone" }], data: { viewer: { zones: [counts] } } }),
    () => Response.redirect("https://elsewhere.example", 307), () => new Response(null, { status: 429 })]) {
    cache.clear();
    mock.mock.mockImplementation(async () => result());
    assert.deepEqual(await readTraffic(config, now, store), impact.traffic);
    assert.equal([...cache.values()][0].status, 204);
    assert.match([...cache.values()][0].headers.get("cache-control")!, /max-age=600/);
    const attempts = mock.mock.callCount();
    await readTraffic(config, now, store);
    assert.equal(mock.mock.callCount(), attempts);
    cache.clear();
    assert.equal(await readTraffic(config, timestamp("2026-01-01"), store), undefined);
    assert.equal([...cache.values()][0].status, 204);
  }
});

test("browser signals are optional, empty, same-origin, privacy-aware and separate from verified crawlers", async () => {
  const headers = { origin, "sec-fetch-site": "same-origin" };
  const signal = (path: string, extra: RequestInit = {}) =>
    new Request(origin + "/impact/" + path, { method: "POST", headers, ...extra });
  const off = { searchesFrom: null, visitorsFrom: null };
  assert.equal(measurementAttributes(off, now), "");
  assert.equal(measurementAttributes({ visitorsFrom: "2026-02-30", searchesFrom: "2027-01-01" }, now), "");
  assert.equal(measurementAttributes(active, now), " data-count-searches data-count-visitors");
  assert.equal((await measure(signal("search"), origin, off, now)).status, 404);
  assert.equal((await measure(signal("search"), origin, active, now)).status, 204);
  const empty = signal("search", { body: new Uint8Array(), headers: { ...headers, "content-length": "0" } });
  assert.ok(empty.body);
  assert.equal((await measure(empty, origin, active, now)).status, 204);
  for (const rejected of [signal("search", { body: "words", headers: { ...headers, "content-length": "0" } }), signal("search?q=x"), signal("search", { body: "x" }), signal("search", { method: "GET" }),
    ...[{ "sec-gpc": "1" }, { dnt: "1" }, { origin: "https://other.example" }, { "sec-fetch-site": "cross-site" }]
      .map(h => signal("search", { headers: { ...headers, ...h } }))]) {
    assert.equal((await measure(rejected, origin, active, now)).status, 403);
  }
  const visitor = (score: number, verifiedBot = false, verifiedBotCategory = "") =>
    Object.assign(signal("visit"), { cf: { botManagement: { score, verifiedBot }, verifiedBotCategory } });
  for (const skip of [signal("visit"), visitor(1), visitor(29), visitor(0), visitor(100), visitor(99, true), visitor(99, false, "AI Crawler")])
    assert.equal((await measure(skip, origin, active, now)).status, 202);
  assert.equal((await measure(visitor(99), origin, active, now)).status, 204);
  assert.equal((await measure(visitor(30), origin, active, now)).headers.get("cache-control"), "no-store");
});

test("a cached week rolls over at midnight, follows removals, and recovers from an unavailable activity query", async t => {
  const { db, env, queries } = directory();
  const entries = new Map<string, Response>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", { configurable: true, value: { default: {
    match: async (key: Request) => entries.get(key.url)?.clone(),
    put: async (key: Request, value: Response) => { entries.set(key.url, value); },
  } } });
  t.after(() => {
    db.close();
    if (previous) Object.defineProperty(globalThis, "caches", previous);
    else Reflect.deleteProperty(globalThis, "caches");
  });
  const source = env.VALLEY_DESK_DB!;
  let failed = true;
  const next = { ...env, CF_VERSION_METADATA: { id: "build" }, VALLEY_DESK_DB: {
    prepare: (sql: string) => {
      if (failed && sql.includes("UNION ALL")) throw Error("weekly lookup unavailable");
      return source.prepare(sql);
    },
  } };
  const partial = await readCoverage(next, true, now);
  assert.equal(partial.coverage.totals.publication, 1);
  assert.equal(partial.coverage.week, undefined);
  assert.equal(entries.size, 1, "only successful totals are cached");
  failed = false;
  const report = await readCoverage(next, true, now);
  assert.equal(report.coverage.week?.listings, 3);
  assert.equal(entries.size, 2);
  queries.length = 0;
  assert.deepEqual((await readCoverage(next, true, now)).coverage, report.coverage);
  assert.ok(!queries.some(sql => sql.includes("UNION ALL") || sql.includes("AS institutions")));
  const midnight = timestamp("2026-12-16");
  const tomorrow = await readCoverage(next, true, midnight);
  assert.equal(tomorrow.coverage.week?.through, "2026-12-15");
  assert.equal(tomorrow.coverage.week?.listings, 4);
  db.exec("INSERT INTO publication_removals(id) VALUES('paper'),('preprint')");
  const hidden = await readCoverage(next, true, midnight);
  assert.equal(hidden.coverage.totals.publication, undefined);
  assert.equal(hidden.coverage.week?.listings, 3);
});
