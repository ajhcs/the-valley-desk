import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { serveCommonsPage } from "../src/data/commons";
import { displayName } from "../src/data/commons-hospital-directory";

const origin = "https://thevalleydesk.org";
const json = (value: unknown) => JSON.stringify(value);
const data = (prices: boolean, quality: boolean) => ({ prices, drug_prices: prices, finances: true, quality, program_340b: false });

function fixture(t: test.TestContext, loaded = true) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) {
    if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  }
  const insert = (table: string, columns: string, ...values: unknown[]) =>
    sql.prepare(`INSERT INTO ${table}(${columns}) VALUES(${values.map(() => "?").join(",")})`).run(...values as never[]);
  const card = (id: string, b: object) => insert("commons_entities", "generation,kind,id,body", 1, "hospital", id, json({ id, ...b }));
  const row = (key: string, b: object) => insert("commons_entity_items", "generation,kind,id,collection,key,body", 1, "list", "hospitals", "rows", key, json(b));
  const alias = (a: string, id: string) => insert("commons_aliases", "generation,alias,kind,id", 1, a, "hospital", id);
  const search = (name: string, id: string, county: string) =>
    insert("commons_search", "name,terms,generation,kind,id,county_fips,weight", name, "", 1, "hospital", id, county, 1);

  const northeast = {
    ccn: "390115", name: "Jefferson Health – Northeast", type: "acute", status: "open", county_fips: "42101", county: "Philadelphia",
    names: ["Jefferson Health – Northeast", "ARIA HEALTH"], sites: [{ site_id: "pa:061801", name: "Jefferson Torresdale Hospital" }],
    identifiers: { ein: ["231352162"] }, beds: 450,
    price_files: [{ id: "e353d0e7dff8b48c", name: "Jefferson Torresdale Hospital", updated: "2026-09-15" }],
    drug_prices: { files: 1, drugs: 95, negotiated_median: "1.0500" },
    quality: { stars: 2, hospital_type: "Acute Care Hospitals", release: "2026-11-12", groups: { mortality: { measures: 7, better: 0, no_different: 7, worse: 0 } } },
    program_340b: null, records: { by_track: { "hospital-quality": 40 } },
    links: { finances: "/api/data/v1/hospital-finances?ccn=390115", hospital_prices: ["/api/data/v1/hospital-prices?file=e353d0e7dff8b48c"] },
  };
  card("facility:390115", northeast);
  card("facility:390115A", { ccn: "390115A", name: "Jefferson Bucks Hospital", type: "acute", status: "unit", parent: "facility:390115",
    parent_name: "Jefferson Health – Northeast", county_fips: "42017", county: "Bucks", sites: [{ site_id: "pa:campus-jefferson-bucks", name: "Jefferson Bucks Hospital" }],
    price_files: [], quality: null, records: { by_track: {} }, links: {} });
  card("facility:390290", { ccn: "390290", name: "HAHNEMANN UNIVERSITY HOSPITAL", type: "acute", status: "closed", terminated_on: "2019-09-06",
    successor: "facility:390111", county_fips: "42101", county: "Philadelphia", sites: [], price_files: [], quality: null, records: { by_track: {} }, links: {} });
  card("facility:310086", { ccn: "310086", name: "JEFFERSON STRATFORD HOSPITAL", type: "acute", status: "open",
    county_fips: "34007", county: "Camden", price_files: [{ id: "7f5377ae1d354995", name: "Jefferson Stratford Hospital",
      updated: "2026-09-15", drug_prices_href: "/api/data/v1/drug-prices?file=7f5377ae1d354995" }],
    quality: { stars: 4, hospital_type: "Acute Care Hospitals", release: "2026-11-12" }, links: {} });
  row("34007:jefferson stratford hospital:310086", { id: "facility:310086", ccn: "310086", name: "JEFFERSON STRATFORD HOSPITAL", county_fips: "34007",
    county: "Camden", counties: ["34007", "34015"], elsewhere: [{ county_fips: "34015", name: "Jefferson Washington Township Hospital", city: "Turnersville" }],
    city: "Stratford", type: "acute", status: "open", sites: 3, stars: 2, data: data(true, true) });
  row("42017:jefferson bucks hospital:390115A", { id: "facility:390115A", ccn: "390115A", name: "Jefferson Bucks Hospital", county_fips: "42017", county: "Bucks",
    city: "Langhorne", type: "acute", status: "unit", parent: "facility:390115", parent_name: "Jefferson Health – Northeast", sites: 1, data: data(true, true) });
  row("42101:hahnemann university hospital:390290", { id: "facility:390290", ccn: "390290", name: "HAHNEMANN UNIVERSITY HOSPITAL", county_fips: "42101",
    county: "Philadelphia", type: "acute", status: "closed", sites: 1, data: data(false, false) });
  row("42101:jefferson health northeast:390115", { id: "facility:390115", ccn: "390115", name: "Jefferson Health – Northeast", county_fips: "42101",
    county: "Philadelphia", city: "Philadelphia", type: "acute", status: "open", sites: 3, stars: 2, has_340b: "participating", data: data(true, true) });
  for (const [a, id] of [["390115", "facility:390115"], ["facility:390115", "facility:390115"], ["390115a", "facility:390115A"],
    ["facility:390115a", "facility:390115A"], ["390290", "facility:390290"], ["facility:390290", "facility:390290"]]) alias(a, id);
  search("Jefferson Torresdale Hospital", "facility:390115", "42101");
  search("Jefferson Health – Northeast", "facility:390115", "42101");
  if (loaded) insert("commons_unified_release", "id,generation,revision,loaded,about", 1, 1, "f".repeat(64), "2026-12-16", json({ counts: {} }));

  const statements: string[] = [];
  const stmt = (text: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(text, a),
    all: async () => { statements.push(text); return { results: sql.prepare(text).all(...args as never[]) }; },
    first: async () => { statements.push(text); return sql.prepare(text).get(...args as never[]) ?? null; },
    raw: async () => { statements.push(text); return sql.prepare(text).all(...args as never[]).map((r) => Object.values(r as object)); },
  });
  const db = { prepare: (text: string) => stmt(text), batch: async (s: { all: () => Promise<unknown> }[]) => Promise.all(s.map((x) => x.all())) };
  const page = async (query: string) => {
    statements.length = 0;
    const response = await serveCommonsPage(new Request(origin + "/discover/data?" + query), { VALLEY_DATA_DB: db as never }, origin);
    return { status: response.status, html: await response.text(), reads: statements.length };
  };
  return { page, alias, search, insert, sql, statements };
}

test("the hospital list shows open hospitals and campuses with every filter in one row", async (t) => {
  const { page } = fixture(t);
  const { status, html, reads } = await page("view=hospital-index");
  assert.equal(status, 200);
  assert.equal(reads, 2);
  assert.match(html, /<strong>2<\/strong> open hospitals and <strong>1<\/strong> campus/);
  assert.doesNotMatch(html, /Hahnemann/);
  assert.match(html, /<form id="research-form"[^>]*role="search"/);
  for (const name of ["type", "county", "has", "show", "sort"]) assert.match(html, new RegExp(`<select form="research-form" name="${name}"`));
  assert.doesNotMatch(html, /name="status"/); // directory-search.js drops a status field outside studies
  assert.match(html, /Campus of Jefferson Health – Northeast/);
  assert.match(html, /class="hd-missing" title="340B unavailable"/);
  assert.match(html, /<symbol id="hd-hospital-prices"/);
  assert.match(html, /href="\/discover\/data\?view=hospital&amp;id=facility%3A390115A"/);
  assert.match(html.replace(/<svg\b[\s\S]*?<\/svg>/g, ""), /aria-current="page">Hospitals<\/a>.*>Drug prices<.*>Price files<.*>340B<.*>Compare</s);
});

test("filters: a county lists campuses filed elsewhere, former hospitals on request, and a name search", async (t) => {
  const { page } = fixture(t);
  const gloucester = (await page("view=hospital-index&county=Gloucester")).html;
  assert.match(gloucester, /Jefferson Washington Township Hospital<\/a><p class="hd-meta">Campus of Jefferson Stratford Hospital · Turnersville, Gloucester County/);
  assert.doesNotMatch(gloucester, /3 campuses/);
  const former = (await page("view=hospital-index&show=former")).html;
  assert.match(former, /Hahnemann University Hospital/);
  assert.match(former, /Closed/);
  const found = (await page("view=hospital-index&q=torresdale")).html;
  assert.match(found, /<strong>1<\/strong> open hospital</);
  assert.match(found, /Matched “Jefferson Torresdale Hospital”/);
  const noPrograms = await page("view=hospital-index&has=program_340b");
  assert.match(noPrograms.html, /Availability across all 3 entries/);
  assert.match(noPrograms.html, /No hospital matches/);
  assert.match(noPrograms.html, /has=prices/);
  assert.equal((await page("view=hospital-index&type=spa")).status, 400);
  assert.equal((await page("view=hospital-index&show=everything")).status, 400);
  assert.doesNotMatch((await page("view=hospital-index&q=%3Cimg%20src%3Dx%3E")).html, /<img src=x>/);
});

test("directory queries keep campuses, aliases and matches beyond the suggestion limit in the export", async t => {
  const { page, alias, search } = fixture(t);
  const query = "view=hospital-index&format=csv";
  const all = await page(query + "&type=&county=&has=&show=open&sort=name");
  assert.equal(all.status, 200);
  assert.equal(all.reads, 2);
  assert.equal(all.html.trim().split(/\r?\n/).length, 4);
  assert.doesNotMatch(all.html, /HAHNEMANN/);
  const campus = await page(query + "&county=34015");
  assert.match(campus.html, /Jefferson Washington Township Hospital/);
  assert.match(campus.html, /facility%3A310086/);
  assert.doesNotMatch(campus.html, /Jefferson Bucks/);
  alias("dsh390115", "facility:390115");
  const id = await page(query + "&q=DSH390115");
  assert.match(id.html, /Jefferson Health – Northeast/);
  assert.equal(id.html.trim().split(/\r?\n/).length, 2);
  for (let i = 0; i < 55; ++i) search("Regional", "facility:390115", "42101");
  search("Regional Medical Center of South Jersey", "facility:310086", "34007");
  const found = await page("view=hospital-index&q=Regional");
  assert.equal(found.reads, 3);
  assert.match(found.html, /2<\/strong> open hospitals/);
  assert.match(found.html, /Jefferson Stratford Hospital/);
  assert.equal((await page(query + "&county=constructor")).status, 400);
  assert.equal((await fixture(t, false).page(query)).status, 503);
  assert.equal((await fixture(t, false).page("view=hospital&id=390115")).status, 503);
});

test("one page per hospital, with a campus showing its parent's prices and quality", async (t) => {
  const { page } = fixture(t);
  const main = await page("view=hospital&id=390115");
  assert.equal(main.status, 200);
  assert.match(main.html, /<h1>Jefferson Health – Northeast<\/h1>/);
  assert.match(main.html, /CMS stars<\/span><span class="hp-tile-value">2 of 5/);
  assert.doesNotMatch(main.html, /1\.05×/);
  assert.match(main.html, /Part B drugs<\/span><span class="hp-tile-value">95/);
  assert.match(main.html, /<caption>Measures compared with the national average<\/caption>/);
  assert.match(main.html.replace(/<[^>]*>/g, ""), /Mortality070/);
  assert.match(main.html, /id="program-340b"/);
  assert.match(main.html, /EIN 23-1352162/);
  const campus = await page("view=hospital&id=390115A");
  assert.match(campus.html, /Campus of <a href="\/discover\/data\?view=hospital&amp;id=facility%3A390115">Jefferson Health – Northeast<\/a>, which reports its prices, finances and quality/);
  assert.match(campus.html, /Jefferson Torresdale Hospital<\/a><small>2026-09-15/);
  const closed = await page("view=hospital&id=390290");
  assert.match(closed.html, /Closed 2019-09-06/);
  assert.match(closed.html, /CMS lists <a href="\/discover\/data\?view=hospital&amp;id=facility%3A390111">CCN 390111<\/a> as its successor/);
  assert.equal((await page("view=hospital&id=999999")).status, 404);
});

test("compare links every cross-hospital view, and the list degrades before the data is loaded", async (t) => {
  const compare = (await fixture(t).page("view=compare&county=Bucks")).html;
  for (const view of ["finances&amp;cms_county=42017", "infections&amp;county=42017", "history&amp;county=42017", "hospital-coverage&amp;county=42017", "hospital-sites&amp;county=42017"]) {
    assert.match(compare, new RegExp(`view=${view}"`));
  }
  assert.match(compare, /aria-current="page"><svg.*?<\/svg>Compare/);
  const empty = await fixture(t, false).page("view=hospital-index");
  assert.equal(empty.status, 200);
  assert.match(empty.html, /being loaded/);
});

test("compare uses reporting CCNs, one readmission period and actual source files", async (t) => {
  const { insert, page, sql, statements } = fixture(t);
  const dataset = "regional:cms-hospital-readmissions-2026-11";
  insert("datasets", "id,title,publisher,source_url,citation,kind,loaded,row_count,revision",
    "regional:cms-hospital-readmissions-test-xx","Fixture", "CMS", "https://data.cms.gov", "Fixture",
    "observations", "2026-12-02", 1, "invalid-release");
  insert("datasets", "id,title,publisher,source_url,citation,kind,loaded,row_count,revision", dataset,
    "CMS readmissions", "CMS", "https://data.cms.gov/provider-data/dataset/632h-zaca", "CMS Care Compare",
    "observations", "2026-11-12", 6, "readmissions");
  const period = "2023-07-01/2025-06-30";
  for (const [kind, rows] of [
    ["HF", [[period, 19.7, 0], [period, 23.2, 0]]],
    ["PN", [[period, 15.7, 0], ["2021-07-01/2023-06-30", 21.8, 0]]],
    ["HIP_KNEE", [[period, 5.3, 0], [period, null, 1]]],
  ] as const) {
    insert("measures", "id,dataset_id,label,unit,source_field,geo_types,n", kind, dataset, kind, "%", "READM_30_" + kind, "facility", 2);
    rows.forEach(([range, value, suppressed], i) => insert("observations", "measure_id,geo_id,period,value,suppressed,county_fips", kind,
      i ? "facility:310086" : "facility:390115", range, value, suppressed, i ? "34007" : "42101"));
  }
  const params = "&hospital_a=facility%3A390115&hospital_b=facility%3A310086";
  for (const view of ["compare", "hospital-index"]) {
    const compared = await page("view=" + view + params);
    const query = statements.find(s => s.includes("regional:cms-hospital-readmissions-"));
    assert.ok(query);
    for (const [, pattern] of query.matchAll(/GLOB '([^']+)'/gi)) {
      assert.ok(Buffer.byteLength(pattern!) <= 50, "D1 rejects long GLOB patterns");
    }
    assert.equal(compared.status, 200);
    assert.match(compared.html, /name="hospital_a" required>/);
    assert.match(compared.html, /value="facility:390115" selected/);
    assert.match(compared.html, /CCN 390115/);
    assert.match(compared.html, /CCN 310086/);
    assert.match(compared.html, /CMS Care Compare<\/a> · Released Nov 12, 2026/);
    assert.match(compared.html, /Heart failure<\/th><td><strong class="hc-rate-number">19\.7%<\/strong><span class="hc-bar"/);
    const pneumonia = /<th scope="row">Pneumonia<\/th>(.*?)<\/tr>/s.exec(compared.html)![1]!;
    assert.match(pneumonia, /15\.7%.*21\.8%/s);
    assert.match(pneumonia, /Jun 30, 2023/);
    assert.doesNotMatch(pneumonia, /hc-bar/);
    assert.match(compared.html, /Suppressed by CMS/);
    assert.match(compared.html, /view=prices&amp;file=7f5377ae1d354995/);
    assert.match(compared.html, /view=drug-prices&amp;file=7f5377ae1d354995/);
    const pickers = [...compared.html.matchAll(/<select name="hospital_[ab]" required>(.*?)<\/select>/gs)];
    assert.equal(pickers.length, 2);
    for (const [, options] of pickers) assert.doesNotMatch(options!, /390115A|390290/);
  }
  const filtered = await page("view=hospital-index&q=Torresdale&county=42101&has=prices" + params);
  assert.match(filtered.html, /name="q" value="Torresdale"/);
  assert.match(filtered.html, /name="county" value="42101"/);
  assert.match(filtered.html, /name="has" value="prices"/);
  assert.match(filtered.html, /<strong class="hc-rate-number">23\.2%/);
  sql.prepare("UPDATE commons_entities SET body=json_set(body,'$.quality.release','2026-10-12') WHERE id='facility:310086' AND kind='hospital'").run();
  const differentRelease = await page("view=compare" + params);
  const rating = /<section aria-labelledby="hc-ratings-h">(.*?)<\/section>/s.exec(differentRelease.html)![1]!;
  assert.match(rating, /Released Nov 12, 2026/);
  assert.match(rating, /Released Oct 12, 2026/);
  assert.doesNotMatch(rating, /hc-bar/);
});

test("compare rejects duplicates, closed hospitals and campuses that report elsewhere before reading rates", async (t) => {
  const { page, sql } = fixture(t);
  const picked = "view=compare&hospital_a=facility%3A390115&hospital_b=facility%3A";
  const duplicate = await page(picked + "390115");
  assert.match(duplicate.html, /Choose two different reporting hospitals/);
  assert.doesNotMatch(duplicate.html, /id="hc-rates-h"/);
  for (const id of ["390290", "390115A", "999999"]) {
    const denied = await page(picked + id);
    assert.match(denied.html, /Choose an open reporting hospital/);
    assert.equal(denied.reads, 2);
  }
  sql.prepare(`UPDATE commons_entities SET body=json_set(body,'$.status','closed') WHERE id='facility:310086' AND kind='hospital'`).run();
  const stale = await page(picked + "310086");
  assert.match(stale.html, /These hospital records could not be compared/);
  assert.doesNotMatch(stale.html, /id="hc-rates-h"/);
});

test("CMS capitals become readable names", () => {
  assert.equal(displayName("HOSPITAL OF THE UNIVERSITY OF PENNSYLVANIA"), "Hospital of the University of Pennsylvania");
  assert.equal(displayName("CHILDREN'S HOSPITAL OF PHILADELPHIA"), "Children's Hospital of Philadelphia");
  assert.equal(displayName("COATESVILLE VA MEDICAL CENTER"), "Coatesville VA Medical Center");
  assert.equal(displayName("Jefferson Health – Northeast"), "Jefferson Health – Northeast");
});
