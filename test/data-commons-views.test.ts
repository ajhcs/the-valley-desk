import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "../worker.js";
import { compact, mapPoint, rankedBars, ticks, trendChart } from "../src/data/commons-charts";
import { countyGeometry } from "../src/ingest/public-directory-counties";

function commons() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0001_valley_data_commons.sql", "utf8"));
  db.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''"); // 0019
  const irs = "irs-990-hospital-filings";
  db.exec(`
    INSERT INTO datasets VALUES('regional:cdc-swc5-untb','PLACES county','CDC','https://data.cdc.gov/d/swc5-untb','Public Domain','Cite PLACES','Source: CDC.','observations','2026-12-01','2025-12-04',6,'r1');
    INSERT INTO datasets VALUES('regional:pa-hospitals-2025','Hospitals','PA DOH','https://example.org/h',NULL,'Cite DOH','Provided by PA DOH.','places','2026-12-01',NULL,2,'r1');
    INSERT INTO datasets VALUES('regional:${irs}','IRS Form 990 and Schedule H','IRS','https://www.irs.gov/',NULL,'Cite IRS','Filing-organization amounts.','observations','2026-12-01',NULL,4,'r1');
    INSERT INTO measures VALUES('cdc-swc5-untb/sleep','regional:cdc-swc5-untb','Short sleep among adults','%','Health Risk Behaviors','SLEEP','["county"]','2021','2022',6);
    INSERT INTO measures VALUES('${irs}/total-revenue','regional:${irs}','Form 990 total revenue','USD','Nonprofit finances','IRS990/CYTotalRevenueAmt','["filing-organization"]','2023-07-01','2025-06-30',2);
    INSERT INTO measures VALUES('${irs}/total-expenses','regional:${irs}','Form 990 total expenses','USD','Nonprofit finances','IRS990/CYTotalExpensesAmt','["filing-organization"]','2023-07-01','2025-06-30',2);
    INSERT INTO geographies VALUES('county:42101','county','42101','Philadelphia','42101'),('county:34007','county','34007','Camden','34007'),('county:42017','county','42017','Bucks','42017'),
      ('filing-organization:231352166','filing-organization','231352166','The Children''s Hospital of Philadelphia','42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES
      ('cdc-swc5-untb/sleep','county:42101','2021','','','','',41.1,38,44,0,'42101'),('cdc-swc5-untb/sleep','county:42101','2022','','','','',42.7,38.6,46.6,0,'42101'),
      ('cdc-swc5-untb/sleep','county:34007','2021','','','','',39.9,36,44,0,'34007'),('cdc-swc5-untb/sleep','county:34007','2022','','','','',40.8,36.1,45.5,0,'34007'),
      ('cdc-swc5-untb/sleep','county:42017','2021','','','','',37.5,32,43,0,'42017'),('cdc-swc5-untb/sleep','county:42017','2022','','','','',38.6,32.5,44.3,0,'42017'),
      ('${irs}/total-revenue','filing-organization:231352166','2024-07-01/2025-06-30','','','','202631279349303503',4165576231,NULL,NULL,0,'42101'),
      ('${irs}/total-expenses','filing-organization:231352166','2024-07-01/2025-06-30','','','','202631279349303503',3837536215,NULL,NULL,0,'42101'),
      ('${irs}/total-revenue','filing-organization:231352166','2023-07-01/2024-06-30','','','','202511269349301781',3858554683,NULL,NULL,0,'42101'),
      ('${irs}/total-expenses','filing-organization:231352166','2023-07-01/2024-06-30','','','','202511269349301781',3633669226,NULL,NULL,0,'42101');
    INSERT INTO places VALUES('regional:pa-hospitals-2025','1','Abington Hospital','Hospital','1200 Old York Road','Abington','19001','42091',40.119,-75.120,'','{}');
    INSERT INTO places VALUES('regional:pa-hospitals-2025','2','Penn Presbyterian','Hospital','51 N 39th St','Philadelphia','19104','42101',39.958,-75.199,'','{}');
  `);
  const d1 = { prepare(sql: string) { const all = (...a: unknown[]) => ({ results: db.prepare(sql).all(...(a as never[])) }); return { all: async () => all(), bind: (...a: unknown[]) => ({ all: async () => all(...a) }) }; } };
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: d1 } as Record<string, unknown>;
  return { db, d1, get: (path: string) => worker.fetch(new Request("https://thevalleydesk.org" + path), env, {}) };
}

test("chart figures are short, axes are round, and no bar label leaves the drawing", () => {
  assert.deepEqual([3858554683, 176111982, 12900, 1284, 38.6, -204547337].map((v) => compact(v, "USD")), ["$3.86B", "$176M", "$12.9K", "$1,284", "$38.6", "-$205M"]);
  assert.equal(compact(42.7), "42.7");
  assert.deepEqual(ticks(0, 4.17e9, 5), [0, 1e9, 2e9, 3e9, 4e9]);
  assert.deepEqual(ticks(-90, 80, 4), [-50, 0, 50]);
  const long = "Pennsylvania Hospital of the University of Pennsylvania Health System, Philadelphia";
  const svg = rankedBars([{ label: long, value: 8131937980 }, { label: "Negative net assets", value: -1234567890 }, { label: "Small", value: 12 }], { unit: "USD", name: "Edge cases" });
  const [, width] = svg.match(/viewBox="0 0 (\d+) /)!;
  for (const [, x, anchor, text] of svg.matchAll(/<text class="viz-value" x="([^"]+)"[^>]*text-anchor="(end|start)">([^<]*)</g)) {
    const from = anchor === "end" ? Number(x) - text!.length * 6.6 : Number(x), to = anchor === "end" ? Number(x) : Number(x) + text!.length * 6.6;
    assert.ok(from >= 0 && to <= Number(width), `${text} spans ${from}–${to} of ${width}`);
  }
  // A value label never starts inside the row labels, and a clipped row label keeps its full text for hover and assistive technology.
  const labelEdge = Number(svg.match(/<text class="viz-label" x="([^"]+)"/)![1]);
  const negative = svg.match(/<text class="viz-value" x="([^"]+)"[^>]*text-anchor="end">-\$1\.23B/)!;
  assert.ok(Number(negative[1]) - "-$1.23B".length * 6.6 >= labelEdge);
  assert.match(svg, /…<\/text>/);
  assert.ok(svg.includes(`<title>${long}: $8.13B</title>`));
  assert.equal(rankedBars([{ label: "Only", value: 1 }], { name: "One bar is not a chart" }), "");
});

test("a trend breaks where a period is missing, labels each series once and reads out every series per period", () => {
  const point = (key: string, value: number | null) => ({ key, label: key, value });
  const two = trendChart([{ name: "Revenue", points: [point("2019", 5), point("2020", null), point("2021", 7), point("2022", 9)] }, { name: "Expenses", points: [point("2019", 4), point("2020", 5), point("2021", 6), point("2022", 8)] }], { unit: "USD", name: "Two series" });
  const [revenue, expenses] = [...two.matchAll(/<path class="viz-line" d="([^"]*)"/g)].map((m) => m[1]!);
  assert.equal(revenue!.split("M").length - 1, 2, "the gap at 2020 splits the line");
  assert.equal(expenses!.split("M").length - 1, 1);
  assert.match(two, /<ul class="viz-legend"><li><span class="viz-key viz-s1"><\/span>Revenue<\/li><li><span class="viz-key viz-s2"><\/span>Expenses<\/li><\/ul>/);
  assert.match(two, /data-tip="2020\nRevenue: not reported\nExpenses: \$5"/);
  assert.equal((two.match(/class="viz-hit" tabindex="0"/g) ?? []).length, 4);
  const one = trendChart([{ name: "Total", points: [point("2019", 5), point("2020", 6)] }], { name: "One series" });
  assert.doesNotMatch(one, /viz-legend/);
  assert.match(one, /class="viz-area"/);
});

test("a latitude and longitude lands inside its own county on the map", () => {
  const box = (fips: string) => {
    const pairs = [...countyGeometry[fips]!.path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    return { x0: Math.min(...pairs.map((p) => p[0])), x1: Math.max(...pairs.map((p) => p[0])), y0: Math.min(...pairs.map((p) => p[1])), y1: Math.max(...pairs.map((p) => p[1])) };
  };
  for (const [name, fips, lat, lon] of [["Philadelphia City Hall", "42101", 39.9526, -75.1652], ["Trenton", "34021", 40.2206, -74.7597], ["West Chester", "42029", 39.9607, -75.6055], ["Woodbury", "34015", 39.8382, -75.1527], ["Doylestown", "42017", 40.3101, -75.1299]] as const) {
    const p = mapPoint(lat, lon), b = box(fips);
    assert.ok(p.x > b.x0 && p.x < b.x1 && p.y > b.y0 && p.y < b.y1, `${name} at ${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  // Philadelphia City Hall is south-west of Trenton.
  assert.ok(mapPoint(39.9526, -75.1652).x < mapPoint(40.2206, -74.7597).x && mapPoint(39.9526, -75.1652).y > mapPoint(40.2206, -74.7597).y);
});

test("the Commons API example opens the same short sleep query as JSON and CSV", async t => {
  const { db, get } = commons();
  t.after(() => db.close());
  db.exec(`BEGIN;
    INSERT INTO measures SELECT 'cdc-swc5-untb/sleep-ageadjprv', dataset_id, label, unit, topic, source_field,
      geo_types, period_start, period_end, n FROM measures WHERE id='cdc-swc5-untb/sleep';
    UPDATE observations SET measure_id='cdc-swc5-untb/sleep-ageadjprv' WHERE measure_id='cdc-swc5-untb/sleep';
    COMMIT;`);
  const landing = await (await get("/discover/data")).text();
  const snippet = landing.match(/<details class="commons-disclosure" id="api">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(snippet);
  assert.match(snippet, /href="\/api\/openapi\.json"/);
  assert.match(snippet, /<pre tabindex="0" role="region" aria-label="Short sleep query with curl">/);
  const examples = Array.from(snippet.matchAll(/href="(\/api\/data\/v1\/observations\?[^"]+)"/g),
    m => new URL(m[1].replaceAll("&amp;", "&"), "https://example.org"));
  assert.equal(examples.length, 2);
  assert.equal(examples[1].searchParams.get("format"), "csv");
  const csv = await get(examples[1].pathname + examples[1].search);
  const json = await get(examples[0].pathname + examples[0].search);
  assert.equal(csv.status, 200);
  assert.equal(json.status, 200);
  examples[1].searchParams.delete("format");
  assert.equal(examples[0].href, examples[1].href);
  const params = examples[0].searchParams;
  assert.deepEqual(JSON.parse(params.get("filters")!).content.map((f: { content: { value: unknown } }) => f.content.value),
    ["cdc-swc5-untb/sleep-ageadjprv", ["42017", "34007"]]);
  assert.equal(params.get("fields"), "geo_name,period,value,low,high,unit,value_status,dataset_id");
  const lines = (await csv.text()).trim().split("\r\n");
  assert.equal(lines[0], params.get("fields"));
  const rows = (await json.json()).observations;
  assert.deepEqual(rows.map((r: { value: number }) => r.value), [40.8, 39.9, 38.6, 37.5]);
  assert.deepEqual(lines.slice(1).map(line => Number(line.split(",")[2])), rows.map((r: { value: number }) => r.value));
  assert.ok(lines.slice(1).every(line => line.endsWith(",%,reported,regional:cdc-swc5-untb")));
  assert.match(snippet, /age-adjusted percentages.*95% confidence interval.*value_status/);

  // The same blank cells can describe two different reporting decisions.
  db.exec(`UPDATE observations SET value=NULL, low=NULL, high=NULL, suppressed=(period='2022')
    WHERE measure_id='cdc-swc5-untb/sleep-ageadjprv' AND geo_id='county:34007'`);
  const missing = await (await get(examples[0].pathname + examples[0].search + "&format=csv")).text();
  assert.match(missing, /Camden,2021,,,,%,not_reported,regional:cdc-swc5-untb/);
  assert.match(missing, /Camden,2022,,,,%,suppressed,regional:cdc-swc5-untb/);
});

test("the commons opens on the explorer with its tools, and reads no data to do it", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const response = await get("/discover/data");
  assert.equal(response.headers.get("cache-control"), "public, max-age=300");
  const landing = await response.text();
  assert.match(landing, /<h1>Where is life expectancy highest\?<\/h1>/);
  assert.match(landing, /class="cx-picked" aria-live="polite">2020–2022/);
  assert.match(landing, /Open the county table/);
  assert.match(landing, /id="commons-explorer"/);
  assert.match(landing, /<a href="\/discover\/data" aria-current="page"><svg.*?<\/svg>County explorer<\/a>/);
  for (const view of ["comparisons", "measures", "sites"]) assert.match(landing, new RegExp(`<nav class="commons-tabs"[\\s\\S]*?href="/discover/data\\?view=${view}"`));
  for (const view of ["hospital-index", "coverage"]) assert.match(landing, new RegExp(`<nav class="commons-sections"[\\s\\S]*?href="/discover/data\\?view=${view}"`));
  assert.doesNotMatch(landing, /view=research/, "research figures need the directory's publications");
  assert.match(landing, /<nav class="cx-starts"[\s\S]*?a=county-health-rankings-2025%2Fv147&amp;b=cdc-fu4u-a9bh%2Fdisability-ageadjprv&amp;chart=relate">/);
  // Datasets are described on their own page; the workspace links there once and keeps no catalog.
  assert.match(landing, /href="\/discover\/datasets\?kind=regional-data">Datasets<\/a>/);
  assert.doesNotMatch(landing, /data-catalog|Source directory|data-doors/);
  assert.match(landing, /<details class="commons-disclosure" id="api">/);
  const measures = await (await get("/discover/data?view=measures")).text();
  assert.match(measures, /<h1>Explore measures<\/h1>/);
  assert.match(measures, /href="\/discover\/data\?view=measures" aria-current="page"><svg.*?<\/svg>Measures/);
  assert.match(measures, /measure=cdc-swc5-untb%2Fsleep">Short sleep among adults<\/a>/);
  const sites = await (await get("/discover/data?view=sites")).text();
  assert.match(sites, /places=regional%3Apa-hospitals-2025">Hospitals<\/a>/);
  assert.doesNotMatch(sites, /PLACES county/);
});

test("addresses of the earlier commons front page lead to what replaced them", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  for (const [from, to] of [
    ["compare=health-care-jobs&year=2024&reference=34007", "/discover/data?view=explore&a=series%3Ahealth-care-jobs&period=2024&county=34007"],
    ["source_q=diabetes", "/discover/data?view=measures&source_q=diabetes#sources"],
  ]) {
    const response = await get("/discover/data?" + from);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), to);
  }
  const source = await (await get("/discover/data?view=measures&source_q=cdc-swc5-untb")).text();
  assert.match(source, /id="sources" open>[\s\S]*1 of 3 datasets match[\s\S]*PLACES county/);
  assert.match(await (await get("/discover/data?view=explore&a=life")).text(), /id="api"><summary>API and downloads/);
  assert.equal((await get("/discover/data?view=comparisons&compare=health-care-jobs")).headers.get("location"), null, "a named view keeps its own address");
});

test("a measure groups coverage with its source and draws the chart its shape calls for", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const page = await (await get("/discover/data?measure=cdc-swc5-untb%2Fsleep")).text();
  assert.match(page, /<details class="figure-source"><summary>Source and calculation<\/summary>(?:(?!<\/details>)[\s\S])*<dl class="data-coverage">/);
  assert.match(page, /<dt>Source<\/dt><dd>CDC · CDC release 2025<\/dd>/);
  assert.match(page, /<dt>BRFSS survey years<\/dt><dd>2021 to 2022<\/dd>/);
  assert.match(page, /<dt>Publisher&#39;s update<\/dt><dd>2025-12-04<\/dd>|<dt>Publisher's update<\/dt><dd>2025-12-04<\/dd>/);
  // Two survey years for three counties. CDC says PLACES estimates do not track change over time, so
  // no trend is drawn, and no bars mix the years: the page says why and asks for one period.
  assert.doesNotMatch(page, /<figure class="viz viz-trend">/);
  assert.match(page, /<p class="measure-withheld" role="note">Change over time is not shown\. CDC says the PLACES model does not support tracking change over time, within or across releases\. Choose one period to compare places\.<\/p>/);
  assert.doesNotMatch(page, /class="data-chart"/);
  // One survey year: one value per county, so the map sits beside the ranked bars.
  const year = await (await get("/discover/data?measure=cdc-swc5-untb%2Fsleep&period=2022&sort=value")).text();
  assert.match(year, /<div class="viz-pair"><figure class="viz viz-map">[\s\S]*?<figure class="data-chart">/);
  assert.match(year, /class="county-plot"[\s\S]*<span>Philadelphia County, PA<\/span>[\s\S]*<strong>42\.7<\/strong>/);
  assert.match(year, /class="county-axis"><span>32\.5<\/span><span>46\.6<\/span>/);
  assert.match(year, /data-tip="Philadelphia County, PA · 42\.7 · 38\.6–46\.6"/);
  assert.match(year, /Show values and intervals/);
  db.exec("UPDATE observations SET value=0.0000314,low=NULL,high=NULL WHERE period='2022'");
  const flat = await (await get("/discover/data?measure=cdc-swc5-untb%2Fsleep&period=2022")).text();
  assert.match(flat, /<b style="left:50%"><\/b><\/span><strong>0\.0000314<\/strong>/);
  assert.doesNotMatch(flat, /county-axis|NaN%|Infinity%/);
  assert.match(year, /<g data-tone="4" data-tip="Philadelphia County, PA: 42\.7">/);
  assert.match(year, /<g data-tone="0"><path/, "a county without a value is unshaded");
});

test("a site list shows where its sites are", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const page = await (await get("/discover/data?places=regional%3Apa-hospitals-2025")).text();
  assert.equal((page.match(/class="viz-dot"/g) ?? []).length, 2);
  assert.match(page, /data-tip="Abington Hospital\n1200 Old York Road, Abington, 19001"/);
  assert.match(page, /2 of 2 sites in this selection have coordinates/);
  assert.match(page, /data-tip="Montgomery: 1"/);
  assert.match(page, /data-tip="Bucks: 0"/);
  assert.match(page, /<dt>Sites<\/dt><dd>2<\/dd>/);
});

test("hospital finances start from the reporting entity and never merge the two sources", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const hub = await (await get("/discover/data?view=finances")).text();
  assert.match(hub, /<strong>The filing organization\.<\/strong>/);
  assert.match(hub, /<strong>The reporting provider\.<\/strong>/);
  assert.match(hub, /never added together/);
  assert.equal((hub.match(/view=finances&filer=\d{9}">[^<]+<\/a><span class="muted"> EIN/g) ?? []).length, 58);
  assert.match(hub, /view=finances&filer=231352166">The Children&#39;s Hospital of Philadelphia<\/a>[\s\S]*?<td class="nowrap">Jun 2025<\/td><td class="num">\$4,165,576,231<\/td>|view=finances&filer=231352166">The Children's Hospital of Philadelphia<\/a>[\s\S]*?<td class="nowrap">Jun 2025<\/td><td class="num">\$4,165,576,231<\/td>/);
  assert.match(hub, /<figure class="viz viz-grid">/);
  assert.match(hub, /a paper return is indexed but its values are not verified/);
  assert.match(hub, /facility_county=34015">Gloucester<\/a>/);
  const filer = await get("/discover/data?view=finances&filer=231352166");
  assert.equal(filer.status, 200);
  const page = await filer.text();
  assert.match(page, /Every amount here covers the whole organization, not one hospital or county\./);
  assert.match(page, /<h2 class="viz-tiles-title">Fiscal year ended Jun 2025<\/h2>/);
  // Each headline figure carries its path and how it moved from the fiscal year before.
  assert.match(page, /<dt>Total revenue<\/dt><dd class="viz-tile-figure"><span>\$4\.17B<\/span><svg class="viz-spark"[^>]*aria-label="Total revenue, 2010 to 2025">[\s\S]*?<\/svg><\/dd><dd class="viz-tile-change">▲ Up 8\.0% from Jun 2024<\/dd>/);
  assert.match(page, /<dt>Margin<\/dt><dd class="viz-tile-figure"><span>7\.9%<\/span>[\s\S]*?<dd class="viz-tile-change">▲ Up 2\.0 points from Jun 2024<\/dd>/);
  assert.match(page, /<dt>Net assets<\/dt><dd class="viz-tile-figure"><span>Not reported<\/span><\/dd>/, "a figure with no amounts has no path and no change");
  assert.match(page, /<dt>Fiscal years with a return<\/dt><dd>16, ended Jun 2010 to Jun 2025<svg class="viz-strip"/);
  assert.match(page, /data-tip="2025\nRevenue: \$4\.17B\nExpenses: \$3\.84B"/);
  assert.match(page, /<th scope="row">2024-07-01 to 2025-06-30<\/th><td>Electronic return<\/td>/);
  assert.match(page, /irs-990\/filings\?object_id=202631279349303503/);
  // A year with no loaded amount is left blank, never drawn or printed as zero.
  assert.match(page, /data-tip="2015\nRevenue: not reported\nExpenses: not reported"/);
  assert.equal((await get("/discover/data?view=finances&filer=000000000")).status, 404);
});

test("plain-language homepage search returns matching public charts and maps and preserves a literal research search", async () => {
  const { db, d1 } = commons();
  // Two labels in a dataset whose title matches both. Label relevance must precede alphabetical order.
  db.exec(`UPDATE datasets SET title='Population forecasts' WHERE id='regional:cdc-swc5-untb';
    UPDATE measures SET label='Population forecasts',id='places/population' WHERE id='cdc-swc5-untb/sleep';
    UPDATE observations SET measure_id='places/population' WHERE measure_id='cdc-swc5-untb/sleep';
    INSERT INTO measures SELECT 'places/households',dataset_id,'Households',unit,topic,source_field,geo_types,period_start,period_end,n FROM measures WHERE id='places/population';
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) SELECT 'places/households',geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips FROM observations WHERE measure_id='places/population';`);
  const directory = { prepare: () => ({ all: () => ({ results: [{ publications: 1, studies: 1, datasets: 1, regionalData: 1, regionalEnabled: 1 }] }) }) };
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", PUBLICATIONS_PUBLIC_ENABLED: "true", VALLEY_DESK_DB: directory, VALLEY_DATA_DB: d1 };
  const ask = (q: string, options?: RequestInit) => worker.fetch(new Request("https://thevalleydesk.org/discover/search?" + new URLSearchParams({ q }), options), env, {});
  const result = await ask("How many people live in Camden County in 2022?");
  const body = await result.text();
  assert.equal(result.status, 200);
  assert.match(body, /measure=places%2Fpopulation&amp;period=2022&amp;county=Camden/);
  assert.ok(body.indexOf("measure=places%2Fpopulation") < body.indexOf("measure=places%2Fhouseholds"));
  assert.match(body, /Search the original wording/);
  assert.match(body, /Showing data for Camden County · 2022/);
  assert.match(await (await ask("Compare populations in Camden and Bucks counties")).text(), /measure=places%2Fpopulation&amp;county=Bucks&amp;county=Camden/);
  assert.doesNotMatch(await (await ask("Population in Montgomery County")).text(), /measure=places%2Fpopulation/);
  assert.match(await (await ask("Where are hospitals in Philly?")).text(), /places=regional%3Apa-hospitals-2025&amp;county=Philadelphia/);
  assert.doesNotMatch(await (await ask("Hospitals in Bucks County")).text(), /places=regional%3Apa-hospitals-2025/);
  const studies = await ask("Find studies on asthma");
  assert.equal(studies.status, 302);
  assert.equal(studies.headers.get("location"), "/discover/works?kind=study&q=asthma");
  assert.equal((await ask("Research software from CHOP")).headers.get("location"), "/discover/works?kind=project&institution=chop");
  const both = await (await ask("Papers and trials about asthma")).text();
  assert.match(both, /q=asthma&amp;kind=publication/);
  assert.match(both, /q=asthma&amp;kind=study/);
  assert.equal((await ask("x".repeat(201))).status, 400);
  assert.equal((await ask("diabetes", { method: "POST" })).status, 405);
  const head = await ask("Population in Camden", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const fallback = await worker.fetch(new Request("https://thevalleydesk.org/discover/search?q=Asthma+in+Camden"), { DIRECTORY_PUBLIC_ENABLED: "true" }, {});
  assert.equal(fallback.headers.get("location"), "/discover/works?county=camden&q=asthma");
  const noStudies = await worker.fetch(new Request("https://thevalleydesk.org/discover/search?q=clinical+trials+about+asthma"), { DIRECTORY_PUBLIC_ENABLED: "true" }, {});
  const notice = await noStudies.text();
  assert.match(notice, /Unavailable in this directory: Clinical studies/);
  assert.match(notice, /href="\/discover\/works\?q=asthma"/);
  assert.doesNotMatch(notice, /href="[^"]*kind=study/);
  for (let id = 0; id < 7; id++) db.prepare(`INSERT INTO measures SELECT ?,dataset_id,?,unit,topic,source_field,geo_types,period_start,period_end,n FROM measures WHERE id='places/population'`).run("places/p" + id, "Population measure " + id);
  const firstPage = await (await ask("population")).text();
  assert.match(firstPage, /q=population&amp;page=2#measure-results/);
  const secondPage = await (await worker.fetch(new Request("https://thevalleydesk.org/discover/search?q=population&page=2"), env, {})).text();
  assert.match(secondPage, /Previous measures/);
  const resultLinks = (markup: string) => [...markup.matchAll(/href="(\/discover\/data\?measure=[^"]+)"/g)].map((link) => link[1]);
  assert.equal(resultLinks(firstPage).length, 6);
  assert.equal(resultLinks(secondPage).length, 3);
  assert.equal(resultLinks(secondPage).some((link) => resultLinks(firstPage).includes(link)), false);
  const future = await (await ask("Hospital finances in Camden in 2099")).text();
  assert.match(future, /Browse hospital finances for all counties and fiscal years/);
  assert.doesNotMatch(future, /Showing data for/);
  db.close();
});

test("Commons pages serve existing route styles", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  // Observation-only databases can still serve lists while reviewed records await their migration.
  assert.equal((await get("/discover/data?view=records")).status, 200);
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  for (const [query, file] of [
    ["view=finances", "commons-finance.css"], ["view=sites", "commons-sites.css"],
    ["view=measures", "commons-catalog.css"], ["view=records", "commons-reviewed-records.css"],
    ["view=infections", "commons-infections.css"], ["measure=cdc-swc5-untb%2Fsleep", "commons-measure.css"],
  ]) {
    const page = await (await get("/discover/data?" + query)).text();
    assert.ok(page.includes(`href="/${file}"`), query);
    assert.ok(readFileSync("public/" + file).length > 0, file);
  }
});
