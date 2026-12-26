import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { hasPublishedRateSchedules, rateSchedulesPath, renderRateSchedule } from "../src/data/commons-rate-schedules";
import type { CommonsDb } from "../src/data/commons";
import release from "../scripts/regional-data/hospital-payers/published-schedules.json" with { type: "json" };
import worker from "../worker.js";

const url = "https://thevalleydesk.org";
const api = "/api/data/v1/hospital-rate-schedules";
const schedule = release.schedules[0]!;
const source = schedule.hospital_source;

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  const db = { prepare(query: string) {
    const run = (...args: unknown[]) => ({ results: sql.prepare(query).all(...args as never[]) });
    return { all: async () => run(), bind: (...args: unknown[]) => ({ all: async () => run(...args) }) };
  } } as CommonsDb;
  sql.prepare("INSERT INTO commons_sources VALUES('hospital-prices',?,'Jefferson Health','Prices',?,?,NULL,'2026-12-09','test',1,1)")
    .run(source.source_id, source.publisher_page, source.publisher_page);
  sql.prepare(`INSERT INTO commons_records VALUES(?,'hospital-prices',?,'price-file:thomas-jefferson-university-hospital',
    'hospital_price_file','hospital-price-file',NULL,NULL,'42101','reported','file',?,'Published file',?)`)
    .run(source.record_id, source.source_id, source.url, JSON.stringify({ sha256: source.sha256, full_price_status: "indexed" }));
  const read = (path: string, method = "GET") =>
    worker.fetch(new Request(url + path, { method }), { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: db }, {});
  return { read, sql };
}

test("Commons serves the reviewed Jefferson relationship counts and MS-DRG lookup", async (t) => {
  const { read, sql } = fixture();
  t.after(() => sql.close());
  const response = await read(api);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const evidence = await response.json() as typeof release;
  assert.deepEqual(evidence, release);
  assert.deepEqual(Object.keys(evidence.schedules[0]!).sort(), [
    "exceptions", "hospital", "hospital_codes", "hospital_only_codes", "hospital_plan", "hospital_source",
    "id", "offset_dollars", "offset_within_ten_cents", "payer", "payer_codes", "payer_only_codes", "payer_source",
    "relationships", "shared_codes", "site_id",
  ]);
  assert.equal(await (await read(api, "HEAD")).text(), "");
  const index = await (await read("/api/data/v1")).json() as { endpoints: { hospital_rate_schedules: string } };
  assert.equal(index.endpoints.hospital_rate_schedules, url + api);
  const page = await read(rateSchedulesPath);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  const html = await page.text();
  assert.match(html, /For 202 of those groups, Independence Blue Cross posted a rate about \$1,370 above the hospital’s rate/);
  assert.match(html, /Different payment units/);
  assert.match(html, /2026-09-15 and the insurer on 2026-10-31/);
  assert.match(html, /hospital daily rate with an insurer bundle/);
  assert.match(html, /12 within one cent and none match it exactly/);
  assert.match(html, /relationship=fixed_offset#schedule-results">Recurring dollar gap <strong>202/);
  assert.match(html, /relationship=unexplained#schedule-results">Exceptions <strong>36/);
  assert.match(html, /class="hospital-rate-sources"[\s\S]*?Reported network /);
  assert.match(html, /posted for members of other Blue plans/);
  assert.doesNotMatch(html, /Penn Medicine|\d+(?:\.\d+)?%|<meter\b/);
  assert.deepEqual(html.match(/\$\s*[\d,]+(?:\.\d+)?/g), ["$1,370"]);
  const match = await (await read(rateSchedulesPath + "&code=470")).text();
  assert.ok(match.includes('<th scope="row">470</th>'));
  assert.ok(match.includes("<td>Exact dollar agreement</td>"));
  assert.match(match, /system=MS-DRG&amp;code=470">Major hip and knee/);
  const byName = await (await read(rateSchedulesPath + "&stay=hip+replacement")).text();
  assert.match(byName, /system=MS-DRG&amp;code=470"/);
  assert.doesNotMatch(byName, /system=MS-DRG&amp;code=291"/);
  assert.match(html, /CMS fiscal year 202[0-4] definition/);
  assert.match(await (await read(rateSchedulesPath + "&code=192")).text(), /outside the 239 codes shared/);
  assert.equal((await read(rateSchedulesPath + "&relationship=unknown")).status, 400);
});

test("a scoped comparison displays recurring ratios and gaps as separate code relationships", () => {
  const example = {
    ...schedule,
    id: "example-schedule",
    hospital: "Example Hospital",
    payer: "Example Payer",
    hospital_codes: 2,
    payer_codes: 2,
    shared_codes: 2,
    hospital_only_codes: 0,
    payer_only_codes: 0,
    offset_within_ten_cents: 1,
    payer_source: { ...schedule.payer_source, group_id: 7 },
    relationships: [
      { kind: "fixed_offset", count: 1, codes: [{ code: "MS-DRG:1" }] },
      { kind: "fixed_ratio", count: 1, codes: [{ code: "MS-DRG:2" }], ratio_basis: "exact_source_precision" },
    ],
  };
  const ratio = renderRateSchedule(example, new URLSearchParams({ relationship: "fixed_ratio" }));
  assert.equal(ratio.status, 200);
  assert.match(ratio.content, /1 of 2 shared codes showed a recurring dollar gap/);
  assert.match(ratio.content, /1 of 2 shared codes showed a recurring ratio/);
  assert.match(ratio.content, /relationship=fixed_ratio/);
  assert.match(ratio.content, /<th scope="row">002<\/th>/);
  assert.doesNotMatch(ratio.content, /<th scope="row">001<\/th>/);
  assert.match(ratio.content, /provider group 7/);
  assert.match(ratio.content, /ratio at source precision/);
  assert.doesNotMatch(ratio.content, /QCC in-network file|\$\s*\d/);
  for (const unapproved of [
    { ...schedule, payer_source: { ...schedule.payer_source, group_id: 7 } },
    { ...schedule, payer_source: { ...schedule.payer_source, sha256: "c".repeat(64) } },
    { ...schedule, hospital_source: { ...schedule.hospital_source, sha256: "d".repeat(64) } },
  ]) {
    const other = renderRateSchedule(unapproved, new URLSearchParams());
    assert.doesNotMatch(other.content, /QCC in-network file|\$\s*\d/);
  }
  const gap = renderRateSchedule(example, new URLSearchParams({ relationship: "fixed_offset" }));
  assert.match(gap.content, /<th scope="row">001<\/th>/);
  assert.doesNotMatch(gap.content, /<th scope="row">002<\/th>/);
  const { offset_within_ten_cents: _gapCount, ...ratioScope } = example;
  const ratioOnly = renderRateSchedule({
    ...ratioScope, hospital_codes: 1, payer_codes: 1, shared_codes: 1,
    relationships: [{ ...example.relationships[1]!, ratio_basis: "posted_case_three_decimals" }],
  }, new URLSearchParams());
  assert.equal(ratioOnly.status, 200);
  assert.match(ratioOnly.content, /1 of 1 shared codes showed a recurring ratio/);
  assert.match(ratioOnly.content, /<th scope="row">002<\/th>/);
  assert.match(ratioOnly.content, /rounded to three decimal places/);
  assert.match(ratioOnly.content, /case payment unit remains an assumption/);
  assert.doesNotMatch(ratioOnly.content, /recurring dollar gap/);
});

test("withdrawing or revising the exact indexed source hides both schedule read paths", async (t) => {
  const { read, sql } = fixture();
  t.after(() => sql.close());
  sql.exec("UPDATE commons_sources SET active=0");
  assert.deepEqual((await (await read(api)).json() as { schedules: unknown[] }).schedules, []);
  const held = await read(rateSchedulesPath);
  assert.equal(held.status, 404);
  assert.doesNotMatch(await held.text(), /202 of 239/);
  sql.exec("UPDATE commons_sources SET active=1");
  sql.prepare("UPDATE commons_records SET fields=json_set(fields,'$.sha256',?)").run("b".repeat(64));
  assert.equal((await read(rateSchedulesPath)).status, 404);
  sql.prepare("UPDATE commons_records SET fields=json_set(fields,'$.sha256',?,'$.full_price_status','lookup_only')").run(source.sha256);
  assert.deepEqual((await (await read(api)).json() as { schedules: unknown[] }).schedules, []);
});

test("the Jefferson disclosure distinguishes the QCC corroboration from the chart source", async (t) => {
  const { read, sql } = fixture();
  t.after(() => sql.close());
  const html = await (await read(rateSchedulesPath)).text();
  assert.match(html, /The table uses an Independence in-network file posted for members of other Blue plans/);
  assert.match(html, /QCC in-network file/);
  assert.match(html, /https:\/\/storage\.googleapis\.com\/ihg-dart-edw-mrf-prod-public\/qcc\/2026-10-31_QCCMRF1\.json\.gz/);
  assert.match(html, /Lower Merion Personal Choice index/);
  assert.match(html, /one of four provider groups with Jefferson’s EIN, NPI and the Independence PPO label showed the same recurring gap on 202 of 239 shared codes/);
  assert.match(html, /Which group serves the hospital plan remains unverified/);
  assert.doesNotMatch(html, /files for its own members were not read/);
  assert.deepEqual([...new Set(html.match(/\$\s*[\d,]+(?:\.\d+)?/g))], ["$1,370"]);
});

test("the schedule view is linked only while a schedule is published", async (t) => {
  const { sql } = fixture();
  t.after(() => sql.close());
  const db = { prepare(query: string) {
    return { bind: (...args: unknown[]) => ({ all: async () => ({ results: sql.prepare(query).all(...args as never[]) }) }) };
  } } as unknown as CommonsDb;
  const published = () => hasPublishedRateSchedules(db, [{ source_id: source.source_id }]);
  assert.equal(await hasPublishedRateSchedules(db, []), false);
  assert.equal(await published(), true);
  sql.prepare("UPDATE commons_records SET fields=json_set(fields,'$.sha256',?)").run("b".repeat(64));
  assert.equal(await published(), false);
});
