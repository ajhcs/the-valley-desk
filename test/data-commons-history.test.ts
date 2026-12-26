// Institutional history: loader output → D1 schema → API, export, pages, hospital profile and MCP.
// The two published fixture events (Crozer-Chester, Woodbury → Mullica Hill) come from
// test/fixtures/history and are staged with the real loader, so the format is tested end to end.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker.js";
import { serveCommonsApi, serveCommonsPage, type CommonsDb } from "../src/data/commons";
import { historyParameters } from "../src/data/commons-history";
import { historyView, siteHistory } from "../src/data/commons-history-view";
import { hospitalCoverageView } from "../src/data/commons-hospital-coverage";
import { hospitalNavigation } from "../src/data/commons-hospital-nav";

const origin = "https://thevalleydesk.org";
const crozer = "fixture:crozer-chester-closure-2025";
const woodbury = "fixture:inspira-woodbury-to-mullica-hill-2019";

function stagedSql() {
  const dir = mkdtempSync(join(tmpdir(), "history-"));
  try {
    execFileSync("python3", ["-B", "ops/commons_history.py", join(dir, "history.sql"), "--input", "test/fixtures/history/reviewed-events.fixture.jsonl"]);
    return readFileSync(join(dir, "history.sql"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const sql = stagedSql();

function fixture({ history = true, load = true } = {}) {
  const db = new DatabaseSync(":memory:");
  for (const file of ["0001_valley_data_commons", "0003_reviewed_records", "0005_hospital_site_coverage", ...(history ? ["0008_institutional_history"] : [])])
    db.exec(readFileSync("migrations-data/" + file + ".sql", "utf8"));
  db.exec(`INSERT INTO hospital_coverage_domains VALUES ('quality','Hospital quality',0);`);
  const site = db.prepare("INSERT INTO hospital_coverage_sites VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const cell = JSON.stringify({ quality: { status: "no_match", matches: [] } });
  site.run("pa:037201", "Crozer-Chester Medical Center", "PA", "42045", "https://example.org/pa", "1 Medical Center Blvd", "Upland", "General", "19013", "hospital", "closed", 0, "pa:037201", cell);
  site.run("nj:NJ310069", "Inspira Medical Center Mullica Hill", "NJ", "34015", "https://example.org/nj", "700 Mullica Hill Rd", "Mullica Hill", "General", "08062", "hospital", "listed", 1, "nj:NJ310069", cell);
  site.run("pa:999999", "Quiet Hospital", "PA", "42101", "https://example.org/pa", "1 Main", "Philadelphia", "General", "19104", "hospital", "listed", 1, "pa:999999", cell);
  if (history && load) db.exec(sql);
  const d1 = { prepare(statement: string) {
    const all = async (...args: unknown[]) => ({ results: db.prepare(statement).all(...(args as never[])) });
    return { all, bind: (...args: unknown[]) => ({ all: () => all(...args) }) };
  } } as unknown as CommonsDb;
  return { db, d1, env: { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: d1 } as Record<string, unknown> };
}

const api = (d1: CommonsDb, path: string) => serveCommonsApi(new Request(origin + "/api/data/v1" + path), { VALLEY_DATA_DB: d1 }, origin);
const ids = (body: { events: { event_id: string }[] }) => body.events.map((e) => e.event_id);

test("the history API filters by site, county, service, category, stage, research and date", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const all = await (await api(d1, "/history")).json();
  assert.equal(all.total, 2);
  assert.deepEqual(ids(all), [crozer, woodbury], "most recent stage dates first");
  for (const [query, expected] of [
    ["site=pa:037201", [crozer]], ["site=nj:NJ310069", [woodbury]], ["county=Gloucester", [woodbury]], ["county=42045", [crozer]],
    ["service=maternity", [woodbury]], ["service=emergency", [crozer, woodbury]], ["category=closure", [crozer]],
    ["stage=property_sale", [crozer]], ["stage=last_patient&county=34015", []], ["date_from=2026", [crozer]], ["date_to=2019-12", [woodbury]],
    ["date_from=2025-05&date_to=2025-05", [crozer]], ["research=" + encodeURIComponent("https://clinicaltrials.gov/search?locStr=Crozer-Chester%20Medical%20Center"), [crozer]],
    ["as_of=2019-12-01", [woodbury]], ["as_of=2019-01-01", []],
  ] as const) assert.deepEqual(ids(await (await api(d1, "/history?" + query)).json()), expected, query);
  const response = await api(d1, "/history?site=pa:037201");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("cache-control"), "no-store", "a withdrawn event leaves at once");
  const paged = await (await api(d1, "/history?size=1")).json();
  assert.equal(paged.next_page, 2);
  assert.deepEqual(ids(await (await api(d1, "/history?size=1&page=2")).json()), [woodbury]);
  for (const bad of ["county=Allegheny", "service=dental", "category=merger", "as_of=2025-02-30", "as_of=2025", "date_from=2026&date_to=2025", "site=<x>", "size=500", "format=xml"]) {
    const answer = await api(d1, "/history?" + bad);
    assert.equal(answer.status, 400, bad);
    assert.equal((await answer.json()).error, "invalid_query", bad);
  }
});

test("history links preserve the same filtered slice through older, newer, CSV and JSON", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const link = (content: string, label: string) => {
    const href = content.match(new RegExp(`href="([^"]+)">${label}</a>`))?.[1];
    assert.ok(href, label);
    const url = new URL(href.replaceAll("&amp;", "&"), origin);
    assert.equal(url.searchParams.get("size"), "1");
    assert.equal(url.searchParams.get("service"), "emergency");
    return url;
  };
  const view = async (params: URLSearchParams) => (await historyView(d1, params)).content;
  const first = await view(new URLSearchParams("view=history&size=1&service=emergency"));
  assert.match(first, /name="size" value="1"/);
  const second = await view(link(first, "Older →").searchParams);
  assert.equal(await view(link(second, "← Newer").searchParams), first);
  assert.equal(link(second, "← Newer").searchParams.has("page"), false);
  const stale = await view(new URLSearchParams("view=history&size=1&service=emergency&page=1000"));
  assert.match(stale, /No events on this page/);
  assert.doesNotMatch(stale, /No reviewed history events|>CSV<|>JSON</);
  assert.equal(await view(link(stale, "First page").searchParams), first);
  for (const [content, event] of [[first, crozer], [second, woodbury]] as const) {
    const download = (label: string) => serveCommonsApi(new Request(link(content, label)), { VALLEY_DATA_DB: d1 }, origin);
    assert.deepEqual(ids(await (await download("JSON")).json()), [event]);
    const rows = (await (await download("CSV")).text()).trim().split(/\r?\n/).slice(1);
    assert.deepEqual([...new Set(rows.map((row) => row.split(",")[0]))], [event]);
  }
});

test("as_of separates what had happened from what was public on that date", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const { events: [event] } = await (await api(d1, "/history?site=pa:037201&as_of=2025-05-15")).json();
  assert.equal(event.as_of, "2025-05-15");
  assert.deepEqual(event.stages.map((s: { stage: string; as_of_state: string }) => [s.stage, s.as_of_state]), [
    ["announcement", "occurred"], ["service_change", "not_yet_knowable"], ["last_patient", "not_yet_knowable"],
    ["provider_termination", "after"], ["property_sale", "after"],
  ]);
  const later = (await (await api(d1, "/history/" + crozer + "?as_of=2025-08-01")).json()).event;
  assert.deepEqual(later.stages.map((s: { as_of_state: string }) => s.as_of_state), ["occurred", "occurred", "occurred", "public_date_unknown", "after"]);
});

test("as_of never counts a stage without a documented public date as public", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  assert.deepEqual(ids(await (await api(d1, "/history?site=pa:037201&as_of=2025-08-01")).json()), [crozer]);
  db.exec(`UPDATE history_stages SET knowable_from=NULL WHERE event_id='${crozer}'`);
  assert.deepEqual(ids(await (await api(d1, "/history?site=pa:037201&as_of=2025-08-01")).json()), [],
    "an event whose begun stages have no public date is not listed as public on that date");
  assert.deepEqual(ids(await (await api(d1, "/history?site=pa:037201")).json()), [crozer], "without as_of the event is still listed");
  const page = (await historyView(d1, new URLSearchParams({ event: crozer, as_of: "2025-08-01" }))).content;
  // States on August 1: occurred ×3, public_date_unknown, after (asserted above).
  assert.match(page, /<strong>3 of 5<\/strong> stages were public on August 1, 2025\. 1 had happened but has no dated public source\. 1 had not yet happened\.<\/p>/);
  assert.match(page, /<li id="stage-4" data-state="public_date_unknown">/);
});

test("a month-only source is certainly public on the real last day of the month", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  for (const [day, expected] of [["2019-11-29", false], ["2019-11-30", true]] as const) {
    const { event } = await (await api(d1, `/history/${encodeURIComponent(woodbury)}?as_of=${day}`)).json();
    const source = event.sources.find((s: { published: string | null }) => s.published === "2019-11");
    assert.equal(source.as_of_public, expected);
  }
});

test("one event carries sites, stages, competing evidence, sources and a citation, and leaves private fields out", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const { event } = await (await api(d1, "/history/" + encodeURIComponent(woodbury))).json();
  assert.deepEqual(event.sites.map((s: { role: string }) => s.role), ["predecessor", "receiving", "context"]);
  assert.equal(event.stages.length, 6);
  assert.equal(event.knowable_from, "2019-11-08");
  assert.equal(event.page, origin + "/discover/data?view=history&event=fixture%3Ainspira-woodbury-to-mullica-hill-2019");
  assert.match(event.citation, /^The Valley Desk\. “Acute inpatient relocation: Inspira Medical Center Woodbury\.” Institutional history, event fixture:inspira-woodbury-to-mullica-hill-2019, reviewed 2026-12-13\. https:/);
  const raw = JSON.stringify(event);
  // Private review fields cannot reach the record: the loader refuses them, and the fixture carries none.
  for (const hidden of ["register_event_id", "decision_reason", '"decision"', '"by"', '"method"']) assert.ok(!raw.includes(hidden), hidden);
  assert.equal((await api(d1, "/history/fixture:missing")).status, 404);
  assert.equal((await api(d1, "/history/%E0%A4%A")).status, 404);
  assert.equal((await api(d1, "/history/" + crozer + "?as_of=bad")).status, 400);
  const head = await serveCommonsApi(new Request(origin + "/api/data/v1/history", { method: "HEAD" }), { VALLEY_DATA_DB: d1 }, origin);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("the CSV export has one row per stage with citations and knowable-from dates", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const response = await api(d1, "/history/" + crozer + "?format=csv&as_of=2025-05-15");
  assert.match(response.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(response.headers.get("content-disposition") ?? "", /valley-history-fixture-crozer-chester-closure-2025\.csv/);
  const lines = (await response.text()).trim().split("\r\n");
  assert.equal(lines.length, 6);
  const header = lines[0]!.split(",");
  for (const column of ["stage", "stage_label", "service", "date_start", "precision", "knowable_from", "status", "as_of_state", "original_sites", "receiving_sites", "citations", "competing_evidence", "citation"])
    assert.ok(header.includes(column), column);
  assert.ok(!header.includes("added") && !header.includes("loaded"), "no date added");
  assert.match(lines[2]!, /service_change,Service change,emergency,pa:037201,Crozer-Chester Medical Center,affected,2025-04-30,,day,2025-04-30,2025-04-30,2025-07-30,confirmed,2025-05-15,not_yet_knowable/);
  assert.match(lines[2]!, /Daily Report, July 30, 2025\. Pennsylvania Emergency Management Agency, 2025-07-30\. https:\/\/www\.pa\.gov/);
  const region = await (await api(d1, "/history?format=csv")).text();
  assert.equal(region.trim().split("\r\n").length, 12);
});

test("an empty or uninstalled history reads as no published events", async (t) => {
  for (const options of [{ history: false }, { history: true, load: false }]) {
    const { db, d1 } = fixture(options);
    t.after(() => db.close());
    const body = await (await api(d1, "/history?county=Delaware")).json();
    assert.deepEqual([body.total, body.events], [0, []]);
    assert.equal((await api(d1, "/history/" + crozer)).status, 404);
    const page = await historyView(d1, new URLSearchParams());
    assert.match(page.content, /No reviewed history events have been published yet\./);
    assert.match((await historyView(d1, new URLSearchParams("county=42045"))).content, /published for this selection\. <a href="\/discover\/data\?view=history">Clear filters/);
    assert.equal(await siteHistory(d1, "pa:037201"), "");
  }
});

test("the event page separates original and receiving sites, stages, evidence, research kinds and sources", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const woodburyPage = (await historyView(d1, new URLSearchParams({ event: woodbury }))).content;
  assert.match(woodburyPage, /<dt>Original site<\/dt><dd><a href="\/discover\/data\?view=hospital-coverage&amp;site=nj%3Ahistorical-inspira-woodbury#site-checklist">Inspira Medical Center Woodbury<\/a>/);
  assert.match(woodburyPage, /<dt>Receiving site<\/dt><dd><a href="[^"]*site=nj%3ANJ310069[^"]*">Inspira Medical Center Mullica Hill<\/a>/);
  assert.match(woodburyPage, /<dt>Related site<\/dt>/);
  assert.match(woodburyPage, /Woodbury emergency care continued as a 24-hour satellite emergency department/);
  const page = await historyView(d1, new URLSearchParams({ event: crozer }));
  assert.equal(page.status, 200);
  const html = page.content;
  assert.match(html, /<dt>Receiving site<\/dt><dd><span class="history-none">None recorded<\/span>/);
  for (const label of ["Announcement", "Service change", "Last patient", "Provider termination", "Property sale"])
    assert.match(html, new RegExp(`<strong>${label}</strong>`), label);
  assert.match(html, /<time datetime="2025-04-30">April 30, 2025<\/time><small>Exact day<\/small>/);
  assert.match(html, /Public from July 30, 2025/);
  assert.match(html, /Public date not established/);
  assert.match(html, /<dt>Earliest public evidence<\/dt><dd>April 21, 2025<\/dd>/);
  assert.match(html, /<h2>Competing evidence<\/h2>[\s\S]*Ambulance diversion began April 23[\s\S]*Unresolved/);
  assert.match(html, /<h3>Site relationships<\/h3><p class="rr-meta">These name the hospital, for example as a study site\. They are not evidence about this change/);
  assert.doesNotMatch(html, /<h3>Findings<\/h3>/, "a site relationship is never shown as a finding");
  assert.match(html, /data-kind="site_relationship"[\s\S]*view=history&amp;research=/);
  assert.match(html, /<li id="source-pema-20250730"><a href="https:\/\/www\.pa\.gov[^"]*" rel="noreferrer">Daily Report, July 30, 2025<\/a>/);
  assert.match(html, /href="#source-cms-pos">6<\/a>/);
  assert.match(html, /Link only/);
  assert.match(html, /name="as_of"/);
  assert.match(html, /<svg viewBox="0 0 720 [0-9]+" role="img" aria-label="5 dated stages from April 21, 2025 to January 21, 2026, by service\./);
  assert.match(html, /view=history&amp;county=42045">Delaware County<\/a>/);
  assert.match(html, /href="\/api\/data\/v1\/history\/fixture%3Acrozer-chester-closure-2025\?format=csv">Timeline CSV/);
  assert.match(html, /class="history-cite">The Valley Desk\./);
  // Editorial rules: no italic display type, no boxed stat tiles and no date added.
  assert.doesNotMatch(html, /<(?:em|i)\b|stat-tile|class="card|[Dd]ate added|[Aa]dded on|Retrieved/);
  const asOf = (await historyView(d1, new URLSearchParams({ event: crozer, as_of: "2025-05-15" }))).content;
  // States on May 15: occurred, not_yet_knowable ×2, after ×2.
  assert.match(asOf, /<strong>1 of 5<\/strong> stages were public on May 15, 2025\. 2 had happened but were not public until later\. 2 had not yet happened\.<\/p>/);
  assert.match(asOf, /<li id="stage-2" data-state="not_yet_knowable">/);
  assert.match(asOf, /class="history-asof-line"/);
  assert.match(asOf, />All stages<\/a>/);
  const missing = await historyView(d1, new URLSearchParams({ event: "fixture:missing" }));
  assert.equal(missing.status, 404);
  await assert.rejects(historyView(d1, new URLSearchParams({ event: crozer, as_of: "2025-13-01" })), /as_of/);
});

test("the list links events to hospitals and counties, and keeps filters in its exports", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const html = (await historyView(d1, new URLSearchParams({ county: "Gloucester", service: "maternity" }))).content;
  assert.match(html, /<strong>1<\/strong> event/);
  assert.match(html, /<a class="history-change" href="\/discover\/data\?view=history&amp;event=fixture%3Ainspira-woodbury-to-mullica-hill-2019">/);
  assert.match(html, /Inspira Medical Center Woodbury<\/a> → <a[^>]*>Inspira Medical Center Mullica Hill<\/a>/);
  assert.match(html, /<details class="history-details"><summary>Sites and 6 stages<\/summary>[\s\S]*?<ul class="history-steps">/);
  const dated = (await historyView(d1, new URLSearchParams({ as_of: "2025-05-15" }))).content;
  assert.match(dated, /<details class="history-details" open>[\s\S]*?Had happened, and evidence of it was public/);
  assert.match(html, /<option value="34015" selected>Gloucester<\/option>/);
  assert.match(html, /href="\/api\/data\/v1\/history\?county=34015&amp;service=maternity&amp;format=csv">CSV/);
  assert.match(html, /Gloucester County · Maternity care/);
  const site = (await historyView(d1, new URLSearchParams({ site: "pa:037201" }))).content;
  assert.match(site, /Crozer-Chester Medical Center · <a href="\/discover\/data\?view=hospital-coverage&amp;site=pa%3A037201#site-checklist">Site profile/);
  assert.match(site, /Original site/);
  const quiet = (await historyView(d1, new URLSearchParams({ site: "pa:999999" }))).content;
  assert.match(quiet, /Quiet Hospital/);
  assert.match(quiet, /published for this selection/);
});

test("the hospital profile shows its history section and the county views link to history", async (t) => {
  const { db, d1, env } = fixture();
  t.after(() => db.close());
  const profile = (await hospitalCoverageView(d1, new URLSearchParams({ site: "nj:NJ310069" }))).content;
  assert.match(profile, /<section id="history" class="history-site"><h3>Institutional history<\/h3>/);
  assert.match(profile, /Receiving site · /);
  assert.match(profile, /view=history&amp;site=nj%3ANJ310069">Timeline for this site/);
  assert.doesNotMatch((await hospitalCoverageView(d1, new URLSearchParams({ site: "pa:999999" }))).content, /id="history"/);
  assert.match(hospitalNavigation("history", "42045"), /view=compare&amp;county=42045" aria-current="page"><svg.*?<\/svg>Compare/);
  const response = await serveCommonsPage(new Request(origin + "/discover/data?view=history&county=42045"), env as never, origin);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const page = await response.text();
  assert.match(page, /commons-history\.css/);
  assert.match(page, /class="hospital-nav"/);
  const compare = await (await serveCommonsPage(new Request(origin + "/discover/data?view=compare&county=42045"), env as never, origin)).text();
  assert.match(compare, /href="\/discover\/data\?view=history&amp;county=42045">/);
  const coverage = await (await serveCommonsPage(new Request(origin + "/discover/data?view=hospital-coverage&site=pa%3A037201"), env as never, origin)).text();
  assert.match(coverage, /commons-history\.css/);
  assert.match(coverage, /Acute care hospital closure: Crozer-Chester Medical Center/);
  assert.ok(readFileSync("public/commons-history.css", "utf8").length > 0);
  assert.doesNotMatch(readFileSync("public/commons-history.css", "utf8"), /font-style:\s*italic/);
});

test("_mapping documents every parameter the history routes read", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const read = new Set<string>();
  for (const file of ["src/data/commons-history.ts", "src/data/commons-history-view.ts"])
    for (const match of readFileSync(file, "utf8").matchAll(/params\.get\("([a-z_]+)"\)/g)) read.add(match[1]!);
  for (const match of readFileSync("src/data/commons-history.ts", "utf8").matchAll(/number\("([a-z_]+)"/g)) read.add(match[1]!);
  for (const match of readFileSync("src/data/commons-history.ts", "utf8").matchAll(/option\(params, "([a-z_]+)"/g)) read.add(match[1]!);
  read.delete("event"); // page-only: the event route is /history/{event_id}
  const mapping = await (await api(d1, "/_mapping")).json();
  assert.deepEqual(Object.keys(mapping.history.parameters).sort(), [...read].sort());
  assert.deepEqual(Object.keys(historyParameters).sort(), [...read].sort());
  for (const description of Object.values(mapping.history.parameters)) assert.ok(String(description).length > 20);
  const index = await (await api(d1, "/")).json();
  assert.equal(index.endpoints.history, origin + "/api/data/v1/history");
  assert.equal(index.endpoints.history_event, origin + "/api/data/v1/history/{event_id}");
});

test("MCP query_history reads events, one event and the as-of view", async (t) => {
  const { db, env } = fixture();
  t.after(() => db.close());
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
  const rpc = async (method: string, params: Record<string, unknown> = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method };
    if (params.name) headers["mcp-name"] = String(params.name);
    const response = await worker.fetch(new Request(origin + "/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }) }), env, {});
    return (await response.json()).result;
  };
  const tools = (await rpc("tools/list")).tools as { name: string }[];
  assert.ok(tools.some((tool) => tool.name === "query_history"));
  const listed = await rpc("tools/call", { name: "query_history", arguments: { county: "34015", service: "maternity" } });
  assert.equal(listed.isError, false);
  assert.deepEqual(ids(listed.structuredContent), [woodbury]);
  const one = await rpc("tools/call", { name: "query_history", arguments: { event_id: crozer, as_of: "2025-05-15" } });
  assert.equal(one.structuredContent.events[0].stages[1].as_of_state, "not_yet_knowable");
  const bad = await rpc("tools/call", { name: "query_history", arguments: { as_of: "2025" } });
  assert.equal(bad.isError, true);
  const missing = await rpc("tools/call", { name: "query_history", arguments: { event_id: "fixture:none" } });
  assert.equal(missing.isError, true);
});

test("the history list shows the date the events were last reviewed", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const page = await historyView(d1, new URLSearchParams());
  assert.match(page.content, /<\/strong> events · reviewed December 13, 2026<\/p>/);
});
