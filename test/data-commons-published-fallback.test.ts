import test from "node:test";
import assert from "node:assert/strict";
import { observeCommons, serveCommonsApi, serveCommonsPage, type CommonsDb } from "../src/data/commons";
import { publishedCounty } from "../src/data/commons-published-fallback";
import edition from "../scripts/regional-data/answers/county-coverage/2025/edition.json" with { type: "json" };

const origin = "https://example.org";
const measure = "cdc-swc5-untb/sleep-ageadjprv";
const page = origin + "/discover/data?measure=" + measure;
const observations = origin + "/api/data/v1/observations";
const eq = (field: string, value: unknown) => ({ op: "=", content: { field, value } });
const sleep = eq("measure_id", measure);
const url = (...content: unknown[]) => observations + "?filters=" +
  encodeURIComponent(JSON.stringify(content.length === 1 ? content[0] : { op: "and", content }));
const overloaded = "D1 DB is overloaded. Too many requests are queued. secret";
function binding(message = overloaded): CommonsDb {
  const stmt = { async all(): Promise<never> { throw Error(message); }, bind() { return this; } };
  return { prepare() { return stmt; } };
}
const env = { VALLEY_DATA_DB: binding() };

test("a failed read can show a saved, uncached county with its actual check time and survey year", async () => {
  const address = page + "&county=Bucks&period=2022&geo_type=county";
  for (const method of ["GET", "HEAD"]) {
    const response = await serveCommonsPage(new Request(address, { method }), env, origin);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-data-freshness"), "snapshot");
    assert.equal(response.headers.get("x-data-release"), edition.release);
    assert.equal(response.headers.get("x-data-checked-at"), "2026-12-25T20:23:21.953Z");
    const text = await response.text();
    if (method === "HEAD") { assert.equal(text, ""); continue; }
    assert.match(text, /Live data unavailable/);
    assert.match(text, /<time datetime="2026-12-25T20:23:21.953Z">2026-12-25 20:23:21 UTC/);
    assert.match(text, /Age-adjusted modeled prevalence · 2022 survey/);
    assert.match(text, /38.6%<\/td><td>32.5%–44.3%/);
    assert.match(text, /county-coverage\/2025\?indicator=SLEEP&amp;form=AgeAdjPrv&amp;county=42017#estimate/);
    assert.doesNotMatch(text, /Camden, NJ|secret/);
  }
});

test("the full grid download stays separate from the selection and missing estimates are explained", async () => {
  const present = await (await serveCommonsPage(new Request(page + "&county=42101"), env, origin)).text();
  const absent = await (await serveCommonsPage(new Request(origin +
    "/discover/data?measure=cdc-swc5-untb/access2-crdprv&period=2023&county=42101"), env, origin)).text();
  for (const text of [present, absent]) {
    assert.ok(text.includes('download href="/data-answers/county-coverage/2025/grid.csv"'));
    assert.match(text, /all 40 indicators for all nine counties/);
    assert.doesNotMatch(text, /Camden, NJ/);
  }
  assert.doesNotMatch(present, /CDC published no estimate/);
  assert.match(absent, /CDC published no estimate/);
  assert.match(absent, /Leave the cell blank/);
});

test("GET observations keeps the live 503 and separates the exact dated result, including blanks", async () => {
  const address = url(eq("measure_id", "cdc-swc5-untb/access2-crdprv"),
    { op: "in", content: { field: "county", value: ["42101", "Camden"] } }, eq("period", "2023"));
  const response = await serveCommonsApi(new Request(address), { VALLEY_DATA_DB: binding("D1_ERROR: query timed out") }, origin);
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("access-control-expose-headers")!, /x-data-checked-at/);
  assert.match(response.headers.get("access-control-expose-headers")!, /retry-after/i);
  assert.match(response.headers.get("retry-after")!, /^(?:[345]\d|60)$/);
  const data = await response.json();
  assert.equal(data.error, "commons_unavailable");
  assert.equal(data.observations, undefined);
  const s = data.snapshot;
  assert.equal(s.release, edition.release);
  assert.equal(s.freshness, "snapshot");
  assert.equal(s.checked_at, response.headers.get("x-data-checked-at"));
  assert.equal(s.form, "CrdPrv");
  assert.equal(s.survey_year, 2023);
  assert.equal(s.rows.length, 2);
  assert.deepEqual(s.rows.map(({ county_fips, value, low, high }: Record<string, unknown>) =>
    [county_fips, value, low, high]), [["42101", null, null, null], ["34007", 11.6, 9.4, 14.0]]);
  assert.match(s.rows[0].url, /indicator=ACCESS2&form=CrdPrv&county=42101#estimate$/);
  assert.equal(s.notice, edition.notice);
});

test("all 80 published forms retain every interval and 350 absent cells", () => {
  let present = 0, absent = 0;
  for (const item of edition.indicators) for (const form of ["AgeAdjPrv", "CrdPrv"] as const) {
    const s = publishedCounty(origin, new URLSearchParams({ measure: item[form].id }))!;
    assert.equal(s.form, form);
    assert.equal(s.rows.length, 9);
    for (const [index, row] of s.rows.entries()) {
      assert.equal(row.county_fips, edition.counties[index]!.fips);
      const values = item[form].values[index];
      if (values) present++; else absent++;
      assert.deepEqual([row.value, row.low, row.high], values ?? [null, null, null]);
    }
  }
  assert.deepEqual([present, absent], [370, 350]);
});

test("do not widen a query or replay reviewed records, hidden values or unrelated errors", async () => {
  for (const address of [page + "&period=2023", page + "&county=Bucks&county=unknown", page + "&geo_type=tract",
    page + "&measure=" + measure, page + "&view=records", page + "&format=csv", page + "&page=2",
    page.replace("swc5-untb", "cwsq-ngmh"), origin + "/discover/data?view=coverage"]) {
    const response = await serveCommonsPage(new Request(address), env, origin);
    assert.equal(response.headers.has("x-data-freshness"), false, address);
    assert.doesNotMatch(await response.text(), /saved CDC PLACES|secret/);
  }
  for (const address of [url(sleep) + "&fields=value", url(sleep) + "&format=csv", url(sleep) + "&size=1",
    url({ op: "or", content: [sleep, eq("county", "Camden")] }), url(sleep, eq("sex", "female")),
    url(sleep, eq("county", "Bucks"), { op: "in", content: { field: "county", value: ["Bucks", "Camden"] } }),
    url(sleep) + "&" + url(sleep).split("?")[1]]) {
    const response = await serveCommonsApi(new Request(address), env, origin);
    assert.equal(response.headers.has("x-data-freshness"), false, address);
    assert.equal((await response.json()).snapshot, undefined);
  }
  for (const message of ["no such table: measures", "D1_ERROR: exceeded its memory limit", "unavailable"]) {
    const r = await serveCommonsPage(new Request(page), { VALLEY_DATA_DB: binding(message) }, origin);
    assert.equal(r.status, 503);
    assert.equal(r.headers.has("x-data-freshness"), false);
  }
});

test("rate limits, invalid requests, POST, missing measures and recovery keep their live semantics", async () => {
  const limited = await serveCommonsApi(new Request(url(sleep)), {
    ...env, DATA_RATE_LIMITER: { async limit() { return { success: false }; } },
  }, origin);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).snapshot, undefined);
  const invalid = await serveCommonsApi(new Request(url(sleep, eq("county", "overloaded"))), env, origin);
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).snapshot, undefined);
  const post = new Request(observations, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ filters: sleep }) });
  assert.equal((await (await serveCommonsApi(post, env, origin)).json()).snapshot, undefined);
  const none = { async all() { return { results: [] }; }, bind() { return this; } };
  const empty = { VALLEY_DATA_DB: { prepare: () => none } };
  const response = await serveCommonsPage(new Request(page), empty, origin);
  assert.equal(response.status, 404);
  assert.equal(response.headers.has("x-data-freshness"), false);
  const live = await serveCommonsApi(new Request(url(sleep)), empty, origin);
  assert.equal(live.status, 200);
  assert.equal(live.headers.has("x-data-freshness"), false);
  assert.deepEqual((await live.json()).observations, []);
});

test("recovery remains visible to operators without logging the selection or raw error", async t => {
  const logs: Record<string, unknown>[] = [];
  t.mock.method(console, "log", event => logs.push(event));
  const req = new Request(page);
  const response = await observeCommons(req, trace => serveCommonsPage(req, env, origin, undefined, {}, { trace }));
  assert.equal(response.status, 200);
  const log = logs.at(-1)!;
  assert.equal(log.overloaded, true);
  assert.equal(log.snapshot, true);
  assert.equal(log.sampleRate, 1);
  assert.ok(Number(log.dataFailures) > 0);
  assert.doesNotMatch(JSON.stringify(log), /secret|sleep-ageadjprv/);
});
