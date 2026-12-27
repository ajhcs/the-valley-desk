import test from "node:test";
import assert from "node:assert/strict";
import { serveCommonsApi, serveCommonsPage } from "../src/data/commons";
import { answerApi } from "../src/data/commons-answers";
import { graphicApi } from "../src/data/commons-editions";
import graphics from "../graphics/edition.json" with { type: "json" };

const origin = "https://example.org";
const stmt = { async all(): Promise<never> { throw Error("D1 DB is overloaded. Private text"); }, bind() { return this; } };
const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: { prepare() { return stmt; } } };
const paused = { ...env, COMMONS_GRAPHICS_PAUSED: "true" };
const page = (query: string, e = env) => serveCommonsPage(new Request(origin + "/discover/data" + query), e, origin);
const api = (path: string, e = env, method = "GET") => serveCommonsApi(new Request(origin + "/api/data/v1/" + path, { method }), e, origin);

test("unavailable pages keep 503 and link to separate dated studies without copying the query", async () => {
  for (const [query, link] of [["?view=coverage&unit=county", "poverty-insurance/2020-2024"],
    ["?view=coverage&unit=tract", "tract-filters/" + graphics.edition],
    ["?view=coverage&unit=hospital", "hospital-numbers/" + graphics.edition],
    ["?view=prices&q=private123", "billing-codes/" + graphics.edition]]) {
    const response = await page(query);
    assert.equal(response.status, 503, query);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.has("x-data-freshness"), false);
    const text = await response.text();
    assert.match(text, /Your live filters do not carry over/);
    const related = text.split("<h2>Published editions</h2>")[1]!.split("</section>")[0]!;
    assert.ok(related.includes(link), link);
    assert.doesNotMatch(related, /private123|\?|Private text/);
  }
});

test("API failure headers point to public JSON editions without altering the live error body", async () => {
  const targets = new Set<string>();
  for (const path of ["coverage", "coverage?unit=county", "coverage?unit=tract", "hospital-prices",
    "hospital-coverage", "provenance?measure_id=cdc-swc5-untb/sleep-ageadjprv&geo_id=county:42017&period=2022"]) {
    const response = await api(path);
    assert.equal(response.status, 503, path);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.has("x-data-freshness"), false);
    assert.match(response.headers.get("access-control-expose-headers")!, /link/);
    assert.match(response.headers.get("access-control-expose-headers")!, /retry-after/i, path);
    assert.match(response.headers.get("retry-after")!, /^(?:[345]\d|60)$/, path);
    const link = response.headers.get("link")!;
    assert.match(link, /rel="related"; type="application\/json"; title="Separate edition/);
    assert.doesNotMatch(link, /\?|Private text/);
    assert.deepEqual(Object.keys(await response.json()).sort(), ["error", "message"]);
    for (const [, address] of link.matchAll(/<([^>]+)>/g)) targets.add(address);
  }
  assert.equal(targets.size, 7);
  for (const path of targets) {
    const request = new Request(origin + path);
    const result = path.includes("/answers/") ? answerApi(request, origin) : graphicApi(request, origin);
    assert.equal(result.status, 200, path);
    const data = await result.json();
    assert.equal(data.url, origin + path.replace("/api/data/v1/", "/discover/data/"));
    assert.match(data.source.url, /^https:\/\//);
  }
});

test("pause, public gates, rate limits, exports, removed records and historical releases stay closed", async () => {
  for (const e of [paused, { ...env, DIRECTORY_PUBLIC_ENABLED: "false" }]) {
    assert.equal((await api("hospital-prices", e)).headers.has("link"), false);
    assert.doesNotMatch(await (await page("?view=coverage", e)).text(), /<h2>Published editions/);
  }
  assert.equal((await api("coverage?unit=county", { ...env, DIRECTORY_PUBLIC_ENABLED: "false" })).headers.has("link"), false);
  assert.match((await api("coverage?unit=county", paused)).headers.get("link")!, /answers/);
  for (const path of ["coverage?unit=organization", "coverage?unit=county&format=csv", "coverage?unit=county&id=42017",
    "records", "hospital-prices?file=example", "provenance?dataset_id=regional:cdc-swc5-untb&as_of=2025-01-01",
    "provenance?dataset_id=regional:cdc-swc5-untb&release=regional:cdc-swc5-untb@older",
    "provenance?measure_id=cdc-swc5-untb/sleep-ageadjprv&geo_id=county:42017&period=2023",
    "provenance?measure_id=cdc-cwsq-ngmh/sleep-ageadjprv"]) {
    assert.equal((await api(path)).headers.has("link"), false, path);
  }
  const limited = await serveCommonsApi(new Request(origin + "/api/data/v1/coverage"),
    { ...env, DATA_RATE_LIMITER: { async limit() { return { success: false }; } } }, origin);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.has("link"), false);
  const head = await api("hospital-prices", env, "HEAD");
  assert.equal(head.status, 503);
  assert.match(head.headers.get("retry-after")!, /^(?:[345]\d|60)$/);
  assert.equal(await head.text(), "");
  const other = { ...stmt, async all(): Promise<never> { throw Error("no such column: private"); } };
  const broken = await api("hospital-prices", { ...env, VALLEY_DATA_DB: { prepare: () => other } });
  assert.equal(broken.status, 503);
  assert.equal(broken.headers.has("retry-after"), false);
});

test("the explorer shell stays a 200 with dated downloads available when the client fetch fails", async () => {
  const response = await page("");
  assert.equal(response.status, 200);
  const text = await response.text();
  const fallback = text.split('<div class="cx-fallback">')[1]!.split('<div class="cx-maps">')[0]!;
  assert.match(fallback, /Separate downloads with their own selections/);
  assert.match(fallback, /county-coverage\/2025#downloads/);
  assert.match(fallback, /poverty-insurance\/2020-2024#downloads/);
  const data = await api("explorer");
  assert.equal(data.status, 503);
  assert.match(data.headers.get("link")!, /county-coverage/);
  assert.match(data.headers.get("link")!, /poverty-insurance/);
});
