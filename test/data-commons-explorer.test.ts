import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { commonsVersion, serveCommonsApi, type CommonsDb } from "../src/data/commons";
import { explorerCatalog, explorerData, explorerSubject, explorerView } from "../src/data/commons-explorer";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  db.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  const measure = db.prepare("INSERT INTO measures VALUES(?,?,?,?,?,?,?,NULL,NULL,9)");
  measure.run("county-health-rankings-2025/v060", "regional:county-health-rankings-2025", "Diabetes Prevalence", "", "County health", "v060", '["county"]');
  measure.run("county-health-rankings-2025/v063", "regional:county-health-rankings-2025", "Median Household Income", "", "County health", "v063", '["county"]');
  measure.run("cdc-fu4u-a9bh/sleep-ageadjprv", "regional:cdc-fu4u-a9bh", "Short sleep duration among adults (Age-adjusted prevalence)", "%", "Health Risk Behaviors", "sleep", '["county"]');
  measure.run("cdc-fu4u-a9bh/sleep-crdprv", "regional:cdc-fu4u-a9bh", "Short sleep duration among adults (Crude prevalence)", "%", "Health Risk Behaviors", "sleep", '["county"]');
  measure.run("cdc-fu4u-a9bh/isolation-ageadjprv", "regional:cdc-fu4u-a9bh", "Feeling socially isolated among adults (Age-adjusted prevalence)", "%", "Health-Related Social Needs", "isolation", '["county"]');
  measure.run("acs-2024-poverty/total", "regional:acs-2024-poverty", "Total <script>", "estimate", "American Community Survey", "B17001_001E", '["county","tract"]');
  measure.run("county-health-rankings-2025/tract-only", "regional:county-health-rankings-2025", "Tract only", "", "County health", "x", '["tract"]');
  const value = db.prepare("INSERT INTO observations(measure_id,geo_id,period,sex,value,suppressed,county_fips) VALUES(?,?,?,?,?,?,?)");
  const counties = ["42017", "42029", "42045", "42091", "42101"];
  counties.forEach((fips, i) => {
    value.run("county-health-rankings-2025/v060", "county:" + fips, "", "", 0.08 + i / 100, 0, fips);
    value.run("cdc-fu4u-a9bh/sleep-ageadjprv", "county:" + fips, "2022", "", 30 + i, 0, fips);
    value.run("cdc-fu4u-a9bh/sleep-ageadjprv", "county:" + fips, "2022", "Female", 99, 0, fips);
    value.run("cdc-fu4u-a9bh/sleep-crdprv", "county:" + fips, "2022", "", 31 + i, 0, fips);
    value.run("cdc-fu4u-a9bh/isolation-ageadjprv", "county:" + fips, "2022", "", i < 2 ? 12 + i : null, i < 2 ? 0 : 1, fips);
  });
  // A tract value, and a county with too few neighbours to compare, stay out.
  value.run("county-health-rankings-2025/v060", "tract:42101000100", "", "", 0.5, 0, "42101");
  value.run("county-health-rankings-2025/v063", "county:42101", "", "", 60196, 0, "42101");
  db.exec("INSERT INTO datasets VALUES('regional:county-health-rankings-2025','CHR','UW','https://example.org',NULL,'c','', 'observations','2026-12-01',NULL,9,'r1')");
  const d1: CommonsDb = { prepare(sql) {
    const all = async <T>(...args: unknown[]) => ({ results: db.prepare(sql).all(...args as never[]) as T[] });
    return { all, bind: (...args) => ({ all: <T>() => all<T>(...args) }) };
  } };
  return { d1, db };
}

test("explorer subjects group measures by what they describe, not by publisher", () => {
  assert.equal(explorerSubject("Drug Overdose Deaths"), "injury");
  assert.equal(explorerSubject("Mental Health Providers"), "mental");
  assert.equal(explorerSubject("Primary Care Physicians"), "care");
  assert.equal(explorerSubject("Median Household Income"), "money");
  assert.equal(explorerSubject("% Rural"), "people");
  assert.equal(explorerSubject("Life Expectancy"), "outcomes");
  assert.equal(explorerSubject("Binge drinking among adults", "Health Risk Behaviors"), "behaviors");
  assert.equal(explorerSubject("Feeling socially isolated among adults", "Health-Related Social Needs"), "money");
  assert.equal(explorerSubject("Lack of social and emotional support among adults", "Health-Related Social Needs"), "mental");
});

test("the explorer catalog carries unstratified county values for measures at least three counties report", async () => {
  const measures = await explorerCatalog(fixture().d1);
  assert.deepEqual(measures.map((m) => m.id).sort(), ["cdc-fu4u-a9bh/sleep-ageadjprv", "county-health-rankings-2025/v060"]);
  const sleep = measures.find((m) => m.id === "cdc-fu4u-a9bh/sleep-ageadjprv")!;
  assert.equal(sleep.label, "Short sleep duration among adults (age-adjusted)");
  assert.equal(sleep.subject, "behaviors");
  assert.equal(sleep.href, "/discover/data?measure=cdc-fu4u-a9bh%2Fsleep-ageadjprv");
  assert.deepEqual(sleep.periods, { "2022": { "42017": 30, "42029": 31, "42045": 32, "42091": 33, "42101": 34 } });
  const diabetes = measures.find((m) => m.id === "county-health-rankings-2025/v060")!;
  assert.match(diabetes.label, /age-adjusted · adults 18\+/);
  assert.equal(diabetes.factor, 100);
  assert.equal(diabetes.displayUnit, "%");
  assert.equal(diabetes.unit, "");
  assert.equal(diabetes.sourceYears, "2022");
  assert.equal(diabetes.periods[""]!["42017"], .08);
  assert.deepEqual(Object.keys(diabetes.periods[""]!).sort(), ["42017", "42029", "42045", "42091", "42101"]);
  assert.deepEqual((await explorerData(fixture().d1)).subjects.map((s) => s.id), ["outcomes", "behaviors"]);
});

test("the explorer page is a shell that reads no data and names a fallback without scripts", () => {
  const view = explorerView("/api/data/v1", "n0nce");
  assert.equal(view.status, 200);
  const payload = view.content.match(/<script type="application\/json" id="commons-explorer-data" nonce="n0nce">(.*?)<\/script>/s)![1]!;
  assert.doesNotMatch(payload, /</);
  const data = JSON.parse(payload);
  assert.equal(data.api, "/api/data/v1");
  assert.equal(data.counties.length, 9);
  assert.match(view.content, /<link rel="preload" as="fetch" href="\/api\/data\/v1\/explorer" crossorigin="anonymous">/);
  assert.match(view.content, /<noscript>.*view=measures.*view=comparisons/s);
  assert.match(view.content, /Choose a small map to replace the first measure/);
  for (const [chart, label] of Object.entries({ rank: "Rank", relate: "Compare", time: "Trend", profile: "Profile", grid: "All" })) {
    assert.match(view.content, new RegExp(`data-chart="${chart}"[^]*?<span>${label}</span></button>`));
  }
});

test("explorer data is served from the edge cache until a dataset or reviewed source changes", async () => {
  const { d1, db } = fixture();
  const kept = new Map<string, Response>();
  let reads = 0;
  const counting: CommonsDb = { prepare(sql) { if (/FROM measures m JOIN observations/.test(sql)) reads++; return d1.prepare(sql); } };
  const cache = { store: { match: async (key: Request) => kept.get(key.url)?.clone(), put: async (key: Request, response: Response) => { kept.set(key.url, response); } } };
  const get = () => serveCommonsApi(new Request("https://example.org/api/data/v1/explorer"), { VALLEY_DATA_DB: counting, CF_VERSION_METADATA: { id: "build-1" } }, "https://example.org", cache);
  const first = await get();
  assert.equal(first.status, 200);
  assert.equal((await first.json()).measures.length, 2);
  const second = await get();
  assert.equal(second.headers.get("x-directory-cache"), "hit");
  assert.equal(second.headers.get("cache-control"), "no-store", "browsers do not keep reviewed-record values");
  assert.equal((await second.json()).measures.length, 2);
  for (const init of [{ url: "?x=1" }, { url: "?anything=else&more=2" }, { url: "", method: "HEAD" }]) {
    const varied = await serveCommonsApi(new Request("https://example.org/api/data/v1/explorer" + init.url, { method: init.method ?? "GET" }), { VALLEY_DATA_DB: counting, CF_VERSION_METADATA: { id: "build-1" } }, "https://example.org", cache);
    assert.equal(varied.headers.get("x-directory-cache"), "hit");
  }
  assert.equal(kept.size, 1, "a varied address stores no second copy");
  assert.equal(reads, 1, "repeat and varied requests read no observations");
  const before = await commonsVersion(d1, "build-1");
  db.exec("UPDATE datasets SET revision='r2'");
  assert.notEqual(await commonsVersion(d1, "build-1"), before);
  assert.equal((await get()).headers.get("x-directory-cache"), null);
  assert.equal(reads, 2);
  db.exec("INSERT INTO commons_sources VALUES('health-measures','x','CMS','t','https://example.org','https://example.org',NULL,'2026-12-02','r1',1,1)");
  const withSource = await commonsVersion(d1, "build-1");
  db.exec("UPDATE commons_sources SET active=0");
  assert.notEqual(await commonsVersion(d1, "build-1"), withSource, "a withdrawn source changes the version");
});

// Exercise the shipped script with a real server shell and deterministic catalog.
// Keep browser layout and visual interaction checks separate.
async function openExplorer(query: string, extra: Record<string, unknown>[] = []) {
  const shell = explorerView("/api/data/v1").content;
  const payload = shell.match(/id="commons-explorer-data">(.*?)<\/script>/s)![1]!;
  const areas = new Map<string, { innerHTML: string; querySelector(): null }>();
  const handlers = new Map<string, (event: { target: object }) => void>();
  let address = "";
  const root = {
    querySelector(selector: string) {
      if (!areas.has(selector)) areas.set(selector, { innerHTML: "", querySelector: () => null });
      return areas.get(selector)!;
    },
    querySelectorAll: () => [], contains: () => true,
    classList: { add() {}, remove() {}, contains: () => true },
    addEventListener(type: string, handler: (event: { target: object }) => void) { handlers.set(type, handler); },
  };
  const catalog = await explorerData(fixture().d1);
  const left = { "42101": 100, "42091": 0, "42029": 90 };
  const right = { "42101": 112, "42091": 6, "42029": 2 };
  catalog.measures.push(
    { id: "life", label: "Life Expectancy", subject: "outcomes", source: "Rankings 2025", href: "/life",
      unit: "", factor: 1, displayUnit: "years", periods: { "": { "42101": 76.2, "42091": 79.7, "42029": 82.2 } } },
    { id: "series:health-care-jobs", label: "Health care jobs", subject: "money", source: "BLS", href: "/jobs",
      unit: "jobs", factor: 1, displayUnit: "jobs", periods: { "2024": left, "2025": right } },
    ...(extra as never[]),
  );
  runInNewContext(readFileSync("public/commons-explorer.js", "utf8"), {
    document: { getElementById: (id: string) => id === "commons-explorer" ? root : { textContent: payload } },
    URL, URLSearchParams, location: { search: query, pathname: "/discover/data", origin: "https://example.org" },
    history: { replaceState(_state: unknown, _title: string, url: string) { address = url; } },
    fetch: async () => ({ ok: true, json: async () => catalog }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  return {
    html: (area = "chart") => root.querySelector(".cx-" + area).innerHTML,
    click: (dataset: Record<string, string>) => handlers.get("click")!({ target: { closest: (selector: string) => selector.startsWith(".cx-questions") || selector === ".cx-tile" ? null : ({ dataset }) } }),
    start: (href: string) => handlers.get("click")!({ target: { closest: () => ({ href }) }, preventDefault() {} } as never),
    address: () => address,
    search: (value: string) => handlers.get("input")!({ target: { matches: (s: string) => s === ".cx-picker input", value } }),
    slide: (index: number) => handlers.get("input")!({ target: { matches: (s: string) => s === ".cx-period input", value: String(index) } }),
    params: () => new URL(address, "https://example.org").searchParams,
  };
}

test("the commons keeps its plain address until a reader changes something, and a starting question answers in place", async () => {
  const page = await openExplorer("");
  assert.equal(page.address(), "");
  assert.match(page.html("picked"), /Life Expectancy/);
  page.start("https://example.org/discover/data?view=explore&a=life&b=cdc-fu4u-a9bh%2Fsleep-ageadjprv&chart=relate");
  assert.match(page.html(), /3 counties/);
  assert.match(page.html("maps"), /Life Expectancy <small>Period not stated<\/small>/);
  assert.match(page.html("pairs"), /Short sleep duration among adults \(age-adjusted\)/);
  assert.match(page.html("figure"), /least-squares fit/);
  assert.equal(page.params().get("b"), "cdc-fu4u-a9bh/sleep-ageadjprv");
  page.start("https://example.org/discover/data?view=explore&a=life&chart=profile&county=42091");
  assert.equal(page.params().get("b"), null, "a question replaces the whole selection");
  assert.equal(page.params().get("county"), "42091");
});

test("a new question resets the county and unavailable links never substitute another chart", async () => {
  const page = await openExplorer("?a=life&chart=profile&county=34007");
  page.start("https://example.org/discover/data?view=explore&a=series%3Ahealth-care-jobs&chart=time");
  assert.equal(page.params().get("county"), "42101");
  for (const request of ["?a=unknown", "?a=life&b=unknown", "?a=life&period=1970", "?a=life&county=unknown"]) {
    const bad = await openExplorer(request);
    assert.equal(bad.address(), "");
    assert.match(bad.html(), /requested (measure|reporting period|county) is unavailable/);
    assert.doesNotMatch(bad.html("picked"), /Life Expectancy/);
    bad.start("https://example.org/discover/data?view=explore&a=life&chart=rank");
    assert.match(bad.html(), /cx-rank/);
  }
});

test("Compare suggests compatible measures and shows county values, dates and plotted population", async () => {
  const page = await openExplorer("?chart=relate&county=42091");
  assert.match(page.html(), /Add another measure/);
  assert.match(page.html("maps"), /79.7 years/);
  assert.equal(page.html("links"), "", "a health measure should not advertise unrelated comparisons");
  page.search("sleep");
  assert.match(page.html("choices"), /Short sleep duration/);
  assert.doesNotMatch(page.html("choices"), /Health care jobs/);
  page.click({ b: "cdc-fu4u-a9bh/sleep-ageadjprv" });
  assert.match(page.html(), /Short sleep duration… →/);
  assert.doesNotMatch(page.html(), /\(ag…/);
  assert.match(page.html("pairs"), /Montgomery<\/button><\/th>\s*<td>79.7 years<\/td><td>33%<\/td>/);
  assert.match(page.html(), /Montgomery County.*79.7 years.*33%/s);
  assert.doesNotMatch(page.html(), /Rankings 2025|Periods differ/);
  assert.match(page.html("figure"), /Rankings 2025 · Period not stated.*CDC PLACES 2024 · 2022/s);
  assert.match(page.html(), /3 counties/);
  assert.match(page.html("maps"), /Life Expectancy <small>Period not stated<\/small>/);
  assert.match(page.html("pairs"), /Short sleep duration among adults \(age-adjusted\)/);
  assert.match(page.html("figure"), /least-squares fit/);
  assert.equal(page.params().get("b"), "cdc-fu4u-a9bh/sleep-ageadjprv");
});

test("swapping axes and reopening a link preserve the selected year on the second measure", async () => {
  const page = await openExplorer("?a=series%3Ahealth-care-jobs&b=life&chart=relate&period=2024");
  page.click({ swap: "" });
  assert.equal(page.params().get("b"), "series:health-care-jobs");
  assert.equal(page.params().get("period"), "2024");
  assert.match(page.html(), /Philadelphia County.*100 jobs/s);
  const reopened = await openExplorer("?" + page.params());
  assert.match(reopened.html(), /Philadelphia County.*100 jobs/s);
  reopened.slide(1);
  assert.equal(reopened.params().get("period"), "2025");
  assert.match(reopened.html(), /Philadelphia County.*112 jobs/s);
  reopened.click({ swap: "" });
  assert.equal(reopened.params().get("period"), "2025");
});

test("Compare distinguishes fractional values above 100 and flags unknown units at the measure", async () => {
  const page = await openExplorer("?a=rate&b=life&chart=relate&county=42029", [{
    id: "rate", label: "Example rate", subject: "outcomes", source: "Rankings", href: "/rate",
    unit: "", displayUnit: "", periods: { "": { "42101": 120.35, "42091": 120.1, "42029": 119.8 } },
  }]);
  assert.match(page.html("maps"), /Example rate <small>Period not stated · Unit not stated/);
  assert.match(page.html("pairs"), /<td>119\.8<\/td>/);
  assert.match(page.html("pairs"), /<td>120\.1<\/td>/);
  assert.match(page.html("pairs"), /<td>120\.35<\/td>/);
  assert.match(page.html(), /Chester County.*<dd>119\.8<\/dd>/s);
});

test("Trend keeps the paired year and counties and omits relative change with a zero baseline", async () => {
  const page = await openExplorer("?a=series%3Ahealth-care-jobs&county=42101&right=42091&period=2024&chart=time");
  assert.match(page.html(), /2024.*100 jobs.*2025.*112 jobs.*\+12 jobs \(\+12%\)/s);
  assert.match(page.html("links"), /view=comparisons&amp;left=42101&amp;right=42091&amp;compare=health-care-jobs&amp;year=2024/);
  page.click({ county: "42091" });
  assert.match(page.html(), /Change<\/dt><dd>\+6 jobs<\/dd>/);
  assert.equal(page.params().get("right"), "42101");
  assert.equal(page.params().get("period"), "2024");
  page.click({ county: "34007" });
  assert.match(page.html(), /Change<\/dt><dd>Unavailable<\/dd>/);
});

test("All and the miniature maps follow the paired year and slider, and label other reporting periods", async () => {
  const page = await openExplorer("?a=series%3Ahealth-care-jobs&county=42029&period=2024&chart=grid");
  assert.match(page.html(), /Health care jobs, 2024, Chester County, PA, 90 jobs/);
  assert.match(page.html("grid"), /href="#cx-shape-42029" data-tone="4"/);
  assert.match(page.html("grid"), /<small>2024<\/small>/);
  page.slide(1);
  assert.match(page.html(), /Health care jobs, 2025, Chester County, PA, 2 jobs/);
  assert.match(page.html("grid"), /href="#cx-shape-42029" data-tone="1"/);
  assert.match(page.html("grid"), /<small>2025<\/small>/);
  page.click({ subject: "behaviors" });
  assert.match(page.html(), /Short sleep duration among adults \(age-adjusted\), 2022, Chester County, PA, 31%/);
  assert.match(page.html("grid"), /<small>2022<\/small>/);
});

test("Profile links to local records and keeps a shareable full list when selected measures have no value", async () => {
  const page = await openExplorer("?chart=profile&county=34007");
  assert.match(page.html(), /How Camden County, NJ compares.*data-copy-url.*Other counties.*All 4 measures/s);
  assert.match(page.html(), /href="\/discover\/county\/camden"/);
  page.click({ profileAll: "" });
  assert.match(page.html(), /Diabetes Prevalence/);
  assert.equal(page.params().get("full"), "1");
  assert.equal(page.params().get("county"), "34007");
});

test("the explorer payload carries each measure's trend rule from the validity registry", async () => {
  const catalog = await explorerData(fixture().d1);
  const places = catalog.measures.find((m) => m.id.startsWith("cdc-fu4u-a9bh/"))!;
  assert.match(places.rules.trend!, /PLACES model does not support tracking change over time/);
  assert.equal(places.rules.areal, true);
  assert.equal(places.provenance, "/api/data/v1/provenance?measure_id=" + encodeURIComponent(places.id));
  const rankings = catalog.measures.find((m) => m.id.startsWith("county-health-rankings-2025/"))!;
  assert.match(rankings.rules.trend!, /one snapshot/);
});

test("Trend withholds change the publisher does not support, says why, and offers a valid trend", async () => {
  const reason = "CDC says the PLACES model does not support tracking change over time, within or across releases.";
  const page = await openExplorer("?a=places-two&chart=time", [
    { id: "places-two", label: "Model estimate", subject: "outcomes", source: "CDC PLACES 2024", href: "/p", unit: "%", factor: 1, displayUnit: "%",
      periods: { "2021": { "42101": 10, "42091": 9, "42029": 8 }, "2022": { "42101": 12, "42091": 9, "42029": 7 } },
      rules: { trend: reason, trendNote: null, areal: true, counts: false, scope: "population" }, provenance: "/api/data/v1/provenance?measure_id=places-two" },
  ]);
  assert.match(page.html(), /Change over time is not shown\. CDC says the PLACES model/);
  assert.doesNotMatch(page.html(), /<dt>Change<\/dt>/);
  assert.match(page.html(), /Explore a trend.*data-a="series:health-care-jobs"/s);
  assert.match(page.html("figure"), /<details class="figure-source"><summary>Source and calculation<\/summary>/);
  assert.match(page.html("figure"), /No trend<\/dt><dd>Model estimate: CDC says/);
  assert.match(page.html("figure"), /href="\/api\/data\/v1\/provenance\?measure_id=places-two"/);
});

test("Compare withholds an association for figures that are not values for the counties", async () => {
  const page = await openExplorer("?a=provider&b=series%3Ahealth-care-jobs&chart=relate", [
    { id: "provider", label: "Provider revenue", subject: "money", source: "CMS", href: "/c", unit: "USD", factor: 1, displayUnit: "USD",
      periods: { "2024": { "42101": 1, "42091": 2, "42029": 3 } }, rules: { trend: "x", trendNote: null, areal: false, counts: false, scope: "medicare-provider" }, provenance: "/c" },
  ]);
  assert.match(page.html(), /These measures are not compared\. Facility and organization figures are not values for the counties they sit in\./);
  assert.doesNotMatch(page.html(), /cx-scatter/);
});

test("county comparisons keep each source year and display scale independent of the blank snapshot key", async () => {
  const page = await openExplorer("a=county-health-rankings-2025%2Fv060&b=physicians&chart=relate", [
    { id:"physicians", label:"Primary care physicians", subject:"care", source:"Rankings 2025", href:"/physicians",
      unit:"", displayUnit:"per 100,000 residents", sourceYears:"2021", factor:100_000,
      periods:{ "": { "42101":0.000719, "42091":0.000801, "42029":0.00099 } } },
  ]);
  assert.match(page.html("maps"), /2021 · per 100,000 residents/);
  assert.match(page.html("pairs"), /2022.*2021 · per 100,000 residents.*71\.9<\/td>/s);
  assert.match(page.html("chart"), /Different reporting periods/);
  assert.doesNotMatch(page.html("figure"), /Period not stated/);
});

test("profiles keep rate denominators and water indicators have a single readable label", async () => {
  const water = "county-health-rankings-2025/v124";
  const measures = [
    { id:water, label:"Water quality", subject:"care", source:"Rankings 2025", href:"/water",
      unit:"", displayUnit:"0 = no violation, 1 = violation", sourceYears:"2023", factor:1,
      periods:{ "": { "42101":0, "42091":1, "42029":0 } } },
    { id:"deaths", label:"Overdose deaths", subject:"outcomes", source:"Rankings 2025", href:"/deaths",
      unit:"", displayUnit:"per 100,000 residents", sourceYears:"2020–2022", factor:1,
      periods:{ "": { "42101":75.4, "42091":21, "42029":15 } } },
  ];
  const profile = await openExplorer("a=deaths&chart=profile&full=1", measures);
  assert.match(profile.html(), /Overdose deaths<small>2020–2022 · per 100,000 residents/);
  const compare = await openExplorer("a=" + water + "&b=deaths&chart=relate", measures);
  assert.match(compare.html("pairs"), /<td>No violation<\/td>/);
  assert.match(compare.html("pairs"), /<td>Violation<\/td>/);
  assert.doesNotMatch(compare.html("maps"), /0 0 = no violation/);
});

test("the rank view draws published ranges, marks overlaps, shares ties and says when no range is published", async () => {
  const { d1, db } = fixture();
  db.exec("UPDATE observations SET low=0.05+0.0, high=0.09 WHERE measure_id='county-health-rankings-2025/v060' AND geo_id IN ('county:42017','county:42029')");
  db.exec("UPDATE observations SET value=0.1 WHERE measure_id='county-health-rankings-2025/v060' AND geo_id IN ('county:42091','county:42101')");
  const measures = await explorerCatalog(d1);
  const diabetes = measures.find((m) => m.id === "county-health-rankings-2025/v060")!;
  assert.equal(diabetes.rangeKind, "published");
  assert.deepEqual(diabetes.ranges?.[""]?.["42017"], [0.05, 0.09]);
  assert.equal(diabetes.ranges?.[""]?.["42045"], undefined);
  const sleep = measures.find((m) => m.id === "cdc-fu4u-a9bh/sleep-ageadjprv")!;
  assert.equal(sleep.rangeKind, "none");
  assert.equal(sleep.modelEstimate, true);
  const script = readFileSync("public/commons-explorer.js", "utf8");
  assert.match(script, /no range published/);
  assert.match(script, /No range published/);
});

test("the explorer offers calculated resident shares with ranges and the CDC overdose rate with its preliminary period", async () => {
  const { d1, db } = fixture();
  db.exec("INSERT INTO measures VALUES('cdc-psx4-wq38/drug-overdose-rate','regional:cdc-psx4-wq38','Drug overdose death rate','deaths per 100,000 people','Injury and violence mortality','x','[\"county\"]',NULL,NULL,9)");
  const add = db.prepare("INSERT INTO observations(measure_id,geo_id,period,other,value,suppressed,county_fips) VALUES(?,?,?,?,?,?,?)");
  for (const [i, fips] of ["42017", "42029", "42045"].entries()) {
    add.run("cdc-psx4-wq38/drug-overdose-rate", "county:" + fips, "2024", "CDC analysis 2026-05-14 · Reported rate", 20 + i, 0, fips);
    add.run("cdc-psx4-wq38/drug-overdose-rate", "county:" + fips, "2025-06-01/2026-05-31", "CDC analysis 2026-12-07 · Reported rate", 10 + i, 0, fips);
  }
  const measures = await explorerCatalog(d1);
  const rate = measures.find((m) => m.id === "cdc-psx4-wq38/drug-overdose-rate")!;
  assert.equal(rate.other?.["2024"]?.["42017"], "CDC analysis 2026-05-14 · Reported rate");
  assert.deepEqual(rate.preliminary, ["2025-06-01/2026-05-31"]);
  assert.deepEqual(Object.keys(rate.periods), ["2024", "2025-06-01/2026-05-31"]);
});

test("Trend follows the eligible measure in either order, including its slider and restored address", async () => {
  const page = await openExplorer("?a=life&b=series%3Ahealth-care-jobs&chart=time&period=2024");
  assert.match(page.html(), /Health care jobs over time/);
  assert.doesNotMatch(page.html(), /Only one period/);
  assert.match(page.html("foot"), /aria-label="Period for Health care jobs"/);
  page.slide(1);
  page.click({ swap: "" });
  assert.equal(page.params().get("period"), "2025");
  assert.equal(page.params().get("trend"), "series:health-care-jobs");
  const restored = await openExplorer("?" + page.params());
  assert.match(restored.html(), /Health care jobs over time/);
  assert.match(restored.html("foot"), /aria-valuetext="2025"/);
});

test("Two eligible trends can be switched without losing their source years or county", async () => {
  const second = { id: "another", label: "Another series", href: "/discover/data?measure=another", unit: "jobs",
    subject: "money", source: "Test", periods: { "2017": { "42091": 2 }, "2018": { "42091": 5 } } };
  const page = await openExplorer("?a=series%3Ahealth-care-jobs&b=another&county=42091&chart=time", [second]);
  assert.match(page.html(), /data-trend="another"/);
  page.click({ trend: "another" });
  assert.match(page.html(), /Another series over time/);
  page.slide(0);
  assert.equal(page.params().get("period"), "2017");
  const source = new URL(page.html("figure").match(/href="([^"]+measure=another[^"]+)"/)![1]!.replaceAll("&amp;", "&"), "https://example.org");
  assert.equal(source.searchParams.get("geo_id"), "county:42091");
  assert.equal(source.searchParams.get("period"), "2017");
  const restored = await openExplorer("?" + source.searchParams.get("from_explorer"), [second]);
  assert.match(restored.html("foot"), /Period for Another series.*2017/);
});

test("the explorer keeps place-of-death trends but withholds a resident count pairing in either order", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  const pa = "pa-estimated-drug-overdose-deaths/any-drug-overdose-deaths";
  const people = "county-health-rankings-2025/v051";
  const measure = db.prepare("INSERT INTO measures VALUES(?,?,?,?,?,?,?,NULL,NULL,3)");
  measure.run(pa, "regional:pa-estimated-drug-overdose-deaths", "Any Drug Overdose Deaths", "deaths", "Overdose", "count", '["county"]');
  measure.run(people, "regional:county-health-rankings-2025", "Population", "", "County health", "v051", '["county"]');
  const put = db.prepare("INSERT INTO observations(measure_id,geo_id,period,value,county_fips) VALUES(?,?,?,?,?)");
  ["42101", "42091", "42029"].forEach((fips, i) => {
    put.run(pa, "county:" + fips, "2023", 30 + i, fips);
    put.run(pa, "county:" + fips, "2024", 22 + i, fips);
    put.run(people, "county:" + fips, "", 1000 + i, fips);
  });
  const rows = (await explorerData(d1)).measures.filter((m) => m.id === pa || m.id === people);
  const page = await openExplorer(`?a=${pa}&b=${people}&chart=relate`, rows);
  for (const order of ["original", "swapped"]) {
    if (order === "swapped") page.click({ swap: "" });
    assert.equal(page.params().get("a"), order === "original" ? pa : people);
    assert.match(page.html("maps"), /by county of death/);
    assert.match(page.html(), /place of death and counts by residence/);
    assert.doesNotMatch(page.html(), /cx-scatter|cx-fit/);
    assert.doesNotMatch(page.html("figure"), /least-squares/);
    assert.equal(page.html("pairs"), "");
  }
  const city = await openExplorer(`?a=${pa}&b=philadelphia-health-of-the-city/count-drug-overdose-deaths-by-drugs-involved&chart=relate`, rows);
  assert.match(city.html(), /requested measure is unavailable/);
  assert.doesNotMatch(city.html(), /cx-scatter/);
  const rank = await openExplorer(`?a=${pa}&b=${people}&chart=rank`, rows);
  assert.match(rank.html(), /Ranking shows Any Drug Overdose Deaths only/);
  assert.doesNotMatch(rank.html(), /cx-dot-b/);
  const trend = await openExplorer(`?a=${pa}&chart=time`, rows);
  assert.match(trend.html(), /cx-time/);
  const context = await openExplorer(`?a=${pa}&b=cdc-fu4u-a9bh/sleep-ageadjprv&chart=relate`, rows);
  assert.match(context.html(), /cx-scatter/);
  assert.match(context.html(), /cannot show residents’ risk/);
});
