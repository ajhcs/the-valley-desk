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
    INSERT INTO observations VALUES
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
  return { db, get: (path: string) => worker.fetch(new Request("https://thevalleydesk.org" + path), env, {}) };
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

test("the commons opens with entry points and each dataset's coverage", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const landing = await (await get("/discover/data")).text();
  for (const door of [/href="\/discover\/data\?view=measures">Explore measures<\/a>/, /href="\/discover\/data\?view=sites">Find service sites<\/a>/, /href="\/discover\/data\?view=finances">Hospital finances<\/a>/]) assert.match(landing, door);
  assert.match(landing, /href="\/discover\/works\?kind=project">software<\/a>/);
  assert.match(landing, /PLACES county<\/a>[\s\S]*?<td>CDC<\/td><td>2021 to 2022<\/td><td class="num">6 values<\/td><td class="nowrap">2025-12-04<\/td>/);
  assert.match(landing, /<script src="[^"]*directory-charts\.js" defer><\/script>/);
  assert.doesNotMatch(landing, /data-measures/, "the measure list waits for a search");
  // Each entry point previews its own data: topics by measure count, sites on the map, returns by year.
  assert.match(landing, /<ul class="viz-meters"[^>]*><li><a href="\/discover\/data\?view=measures&amp;topic=Health%20Risk%20Behaviors">Health Risk Behaviors<\/a><svg[\s\S]*?<b>1<\/b><\/li><\/ul>/);
  assert.equal((landing.match(/<svg class="viz-mini viz-mini-map"[\s\S]*?<\/svg>/)![0].match(/class="viz-dot"/g) ?? []).length, 2);
  assert.match(landing, /data-tip="2025: 1[0-9] returns"/);
  assert.match(landing, /<b>3<\/b> datasets from <b>3<\/b> publishers · <b>10<\/b> values in <b>3<\/b> measures · <b>2<\/b> sites in <b>1<\/b> lists/);
  const measures = await (await get("/discover/data?view=measures")).text();
  assert.match(measures, /<h1>Explore measures<\/h1>/);
  assert.match(measures, /measure=cdc-swc5-untb%2Fsleep">Short sleep among adults<\/a>/);
  const sites = await (await get("/discover/data?view=sites")).text();
  assert.match(sites, /places=regional%3Apa-hospitals-2025">Hospitals<\/a>/);
  assert.doesNotMatch(sites, /PLACES county/);
});

test("a measure states its coverage before its results and draws the chart its shape calls for", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const page = await (await get("/discover/data?measure=cdc-swc5-untb%2Fsleep")).text();
  assert.ok(page.indexOf('<dl class="data-coverage">') < page.indexOf('<form class="data-filters"'));
  assert.match(page, /<dt>Source<\/dt><dd>CDC · CDC release 2025<\/dd>/);
  assert.match(page, /<dt>BRFSS survey years<\/dt><dd>2021 to 2022<\/dd>/);
  assert.match(page, /<dt>Publisher&#39;s update<\/dt><dd>2025-12-04<\/dd>|<dt>Publisher's update<\/dt><dd>2025-12-04<\/dd>/);
  // Two survey years for three counties: a trend on one axis, in place of bars that would mix the years.
  assert.match(page, /<figure class="viz viz-trend">/);
  assert.match(page, /data-tip="2022\nPhiladelphia: 42\.7\nCamden: 40\.8\nBucks: 38\.6"|data-tip="2022\n(?:[A-Z][a-z]+: [\d.]+\n?){3}"/);
  assert.doesNotMatch(page, /class="data-chart"/);
  // One survey year: one value per county, so the map sits beside the ranked bars.
  const year = await (await get("/discover/data?measure=cdc-swc5-untb%2Fsleep&period=2022&sort=value")).text();
  assert.match(year, /<div class="viz-pair"><figure class="viz viz-map">[\s\S]*?<figure class="data-chart">/);
  assert.match(year, /<g data-tone="4" data-tip="Philadelphia County: 42\.7">/);
  assert.match(year, /<g data-tone="0"><path/, "a county without a value is unshaded");
});

test("a site list shows where its sites are", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  const page = await (await get("/discover/data?places=regional%3Apa-hospitals-2025")).text();
  assert.equal((page.match(/class="viz-dot"/g) ?? []).length, 2);
  assert.match(page, /data-tip="Abington Hospital\n1200 Old York Road, Abington"/);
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
  assert.match(hub, /<strong>The hospital facility\.<\/strong>/);
  assert.match(hub, /never added together/);
  assert.equal((hub.match(/view=finances&filer=\d{9}">[^<]+<\/a><span class="muted"> EIN/g) ?? []).length, 23);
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

test("Commons pages serve existing route styles and withdraw reviewed source shortcuts immediately", async (t) => {
  const { db, get } = commons();
  t.after(() => db.close());
  // Observation-only databases can still serve lists while reviewed records await their migration.
  assert.equal((await get("/discover/data?view=records")).status, 200);
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  db.exec(`INSERT INTO commons_sources VALUES('health-measures','cms-hospital-hai-2026-11','CMS','CMS source','https://example.org','https://example.org',NULL,'2026-12-02','r1',1,1)`);
  const overview = await get("/discover/data");
  assert.equal(overview.headers.get("cache-control"), "no-store");
  assert.match(await overview.text(), /href="\/discover\/data\?view=infections">Hospital infections<\/a>/);
  db.exec("UPDATE commons_sources SET active=0");
  assert.doesNotMatch(await (await get("/discover/data")).text(), /id="source-record-title"|href="\/discover\/data\?view=infections"/);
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
