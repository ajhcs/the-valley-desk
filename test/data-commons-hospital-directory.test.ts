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
    identifiers: { ein: ["231352162"] }, beds: 464,
    price_files: [{ id: "e353d0e7dff8b48c", name: "Jefferson Torresdale Hospital", updated: "2026-09-15" }],
    drug_prices: { files: 1, drugs: 95, negotiated_median: "1.0500" },
    filed_as: [{ name: "JEFFERSON HEALTH NORTHEAST", sources: ["Medicare cost report"] }, { name: "Aria Health", sources: ["CMS enrollment", "Medicare cost report"] }],
    covers: { count: 3, campuses: [{ site_id: "pa:061801", name: "Jefferson Health – Northeast", kind: "campus" },
      { site_id: "pa:campus-jefferson-bucks", name: "Jefferson Bucks Hospital", kind: "campus" },
      { site_id: "pa:campus-jefferson-frankford", name: "Jefferson Frankford Hospital", kind: "campus" }] },
    bed_counts: { certified: { count: 464, source: "CMS Provider of Services", as_of: "2026 Q3", meaning: "Beds Medicare has certified." },
      licensed: { count: 464, staffed: 459, source: "Pennsylvania hospital questionnaire 2025", sites: 1, meaning: "Beds the state licenses, and beds staffed." },
      cost_report: { period_end: "2025-06-30", hospital: 390, with_units: 457, adults_peds: 390, filed_as: "JEFFERSON HEALTH NORTHEAST" },
      gap: { beds: 74, explained: true, kind: "units", reason: "The cost report counts 74 fewer beds than Medicare certified. It counts 67 more beds in separately numbered units (457 with units), within 7 of the certified count." } },
    quality: { stars: 2, hospital_type: "Acute Care Hospitals", release: "2026-11-12", groups: { mortality: { measures: 7, better: 0, no_different: 7, worse: 0 } },
      emergency_services: true,
      periods: [{ label: "Deaths and complications", start: "2022-07-01", end: "2025-06-30", measures: 19 }, { label: "Patient experience survey", start: "2025-01-01", end: "2025-12-31", measures: 107 }],
      ownership_checked: { value: "Nonprofit", class: "nonprofit", status: "agrees", basis: "The owners file flags it nonprofit and a Form 990 return is loaded.", medicare: "Voluntary non-profit - Private", evidence: ["IRS Form 990: return loaded"] } },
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
  return { page, alias, search, insert, card, row, sql, statements };
}

test("the hospital list shows open hospitals and campuses with every filter in one row", async (t) => {
  const { page } = fixture(t);
  const { status, html, reads } = await page("view=hospital-index");
  assert.equal(status, 200);
  assert.equal(reads, 2);
  assert.match(html, /<strong>2<\/strong> open hospitals by Medicare number and <strong>1<\/strong> campus by address/);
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
  assert.match(found, /<strong>1<\/strong> open hospital by Medicare number</);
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
  assert.match(main.html, /CMS stars · November 2026<\/span><span class="hp-tile-value">2 of 5/);
  assert.doesNotMatch(main.html, /1\.05×/);
  assert.match(main.html, /Part B drugs<\/span><span class="hp-tile-value">95/);
  assert.match(main.html, /<caption>Measures compared with the national average · Whole Medicare number, 3 campuses: Jefferson Health – Northeast; Jefferson Bucks Hospital; Jefferson Frankford Hospital<\/caption>/);
  const text = main.html.replace(/<[^>]*>/g, " ");
  assert.match(text, /464 certified beds/);
  assert.doesNotMatch(text, /Filed as/);  // no loose line under the title
  assert.match(text, /Filed names \(1\)\s+Name\s+Source\s+Aria Health\s+CMS enrollment, Medicare cost report/);  // "Jefferson Health Northeast" differs only in case and punctuation
  assert.doesNotMatch(text, /Other names/);
  assert.match(text, /Reported for all 3 campuses\./);
  assert.equal((text.match(/Jefferson Frankford Hospital/g) ?? []).length, 2);  // quality caption and campus list only
  assert.match(main.html, /<caption>Months covered by each figure<\/caption>/);
  assert.match(text, /Overall star rating\s+2 of 5\s+Released Nov 2026, several periods/);
  assert.match(text, /Deaths and complications\s+19 measures\s+Jul 2022 – Jun 2025/);
  assert.match(text, /Bed counts: 464 certified/);
  assert.match(text, /Licensed\s+464 licensed, 459 staffed\s+Pennsylvania hospital questionnaire 2025/);
  assert.match(text, /Ownership: Nonprofit/);
  assert.match(text, /The cost report counts 74 fewer beds than Medicare certified\./);
  assert.match(main.html.replace(/<[^>]*>/g, ""), /Mortality070/);
  assert.match(main.html, /id="program-340b"/);
  assert.match(main.html, /data-drawing="finances"[^>]*>\s*<p>Form 990 filed by <a href="[^"]*filer=230596940">Jefferson Health[^<]*Northeast<\/a>, 2010–2025/);
  assert.match(main.html, /EIN 23-1352162/);
  const campus = await page("view=hospital&id=390115A");
  assert.match(campus.html, /Campus of <a href="\/discover\/data\?view=hospital&amp;id=facility%3A390115">Jefferson Health – Northeast<\/a>, which reports its prices, finances and quality/);
  assert.match(campus.html, /Jefferson Torresdale Hospital<\/a><small>2026-09-15/);
  assert.match(campus.html, /See <a href="[^"]*id=facility%3A390115#quality">its ratings and measures<\/a>/);
  assert.doesNotMatch(campus.html, /CMS stars/);
  const closed = await page("view=hospital&id=390290");
  assert.match(closed.html, /Closed 2019</);  // the reviewed closing year, not the Medicare end date 2019-09-06
  assert.match(closed.html, /CMS lists <a href="\/discover\/data\?view=hospital&amp;id=facility%3A390111">CCN 390111<\/a> as its successor/);
  assert.equal((await page("view=hospital&id=999999")).status, 404);
});

test("an open hospital with no Medicare number has a page and a list row; a closed hospital links its last results", async (t) => {
  const { page, insert } = fixture(t);
  const add = (kind: string, id: string, b: object) => insert("commons_entities", "generation,kind,id,body", 1, kind, id, json({ id, ...b }));
  add("hospital", "site:pa:24500101", { ccn: null, name: "Behavioral Wellness Center at Girard", type: "other", type_label: "Hospital", status: "open",
    county_fips: "42101", county: "Philadelphia", city: "Philadelphia", sites: [{ site_id: "pa:24500101", name: "Behavioral Wellness Center at Girard" }],
    no_medicare_number: "No Medicare number. The state licence lists it as an open hospital; no CMS hospital enrollment is on record for it.",
    identifiers: { ein: [], state_facility_id: "24500101" }, bed_counts: { certified: null, licensed: { count: 85, staffed: 71, source: "Pennsylvania hospital questionnaire 2025", sites: 1, meaning: "Beds the state licenses, and beds staffed." }, cost_report: null, gap: null },
    price_files: [], quality: null, records: { by_track: {} }, links: {} });
  insert("commons_entity_items", "generation,kind,id,collection,key,body", 1, "list", "hospitals", "rows", "42101:behavioral wellness center at girard:pa-24500101", json({ id: "site:pa:24500101", ccn: null, name: "Behavioral Wellness Center at Girard", county_fips: "42101",
    county: "Philadelphia", counties: ["42101"], city: "Philadelphia", type: "other", status: "open", sites: 1, data: data(false, false) }));
  insert("commons_aliases", "generation,alias,kind,id", 1, "pa:24500101", "hospital", "site:pa:24500101");
  insert("commons_search", "name,terms,generation,kind,id,county_fips,weight", "Behavioral Wellness Center at Girard", "", 1, "hospital", "site:pa:24500101", "42101", 1);
  add("hospital", "facility:390180", { ccn: "390180", name: "Crozer-Chester Medical Center", type: "acute", status: "closed", county_fips: "42045", county: "Delaware",
    sites: [], price_files: [], quality: null, records: { by_track: { "hospital-quality": 192 } }, links: {} });
  insert("commons_aliases", "generation,alias,kind,id", 1, "390180", "hospital", "facility:390180");
  const girard = await page("view=hospital&id=pa:24500101");
  assert.equal(girard.status, 200);
  const text = girard.html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.match(girard.html, /<h1>Behavioral Wellness Center at Girard<\/h1>/);
  assert.match(text, /Hospital · No Medicare number · 85 licensed beds/);
  assert.match(text, /State facility number 24500101/);
  assert.match(text, /Licensed 85 licensed, 71 staffed Pennsylvania hospital questionnaire 2025/);
  assert.doesNotMatch(text, /CCN null/);
  const list = (await page("view=hospital-index&q=girard")).html;
  assert.match(list, /No Medicare number/);
  assert.match(list.replace(/<[^>]*>/g, ""), /1 hospital with no Medicare number/);
  const crozer = (await page("view=hospital&id=390180")).html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.match(crozer, /Last results before closing/);
  assert.match(crozer, /Hospital quality and patient surveys \(192\)|Hospital quality \(192\)|\(192\)/);
  assert.doesNotMatch(crozer, /No CMS Care Compare data here/);
});

test("names print the natural way", () => {
  assert.equal(displayName("HOSPITAL OF THE UNIVERSITY OF PENNSYLVANIA, THE"), "The Hospital of the University of Pennsylvania");
  assert.equal(displayName("Behavioral Wellness Center at Girard, The"), "The Behavioral Wellness Center at Girard");
});

test("a hospital that left 340B shows what proves it took part, and others name the register's date", async (t) => {
  const { page, sql } = fixture(t);
  const program = (value: object) => sql.prepare("UPDATE commons_entities SET body=json_set(body,'$.program_340b',json(?)) WHERE id='facility:390290'").run(JSON.stringify(value));
  const label = "Took part earlier; registration not in the current export";
  program({ status: "none", status_label: label, prior_participation: { status_label: label,
    evidence: [{ kind: "Medicare 340B remedy payment", source_url: "https://www.cms.gov/remedy", amount_usd: 2476.5, years: "2018-2022" }] } });
  const earlier = (await page("view=hospital&id=390290")).html;
  assert.match(earlier, /Took part earlier; registration not in the current export/);
  assert.match(earlier, /href="https:\/\/www\.cms\.gov\/remedy"[^>]*>Medicare 340B remedy payment, \$2,476\.50, 2018-2022/);
  assert.doesNotMatch(earlier, /No 340B registration/);
  assert.doesNotMatch(earlier, /Reported under this Medicare number/);
  // A Medicare number that moved between campuses: the source's own hospital name is shown.
  program({ status: "none", status_label: label, prior_participation: { status_label: label, name: "INSPIRA MEDICAL CENTER ELMER", evidence: [] } });
  assert.match((await page("view=hospital&id=390290")).html, /Reported under this Medicare number as Inspira Medical Center Elmer/);
  program({ status: "none", status_label: "Not in the export of Dec 23, 2026" });
  assert.match((await page("view=hospital&id=390290")).html, /No 340B registration\. Not in the export of Dec 23, 2026\./);
});

test("hospital graphics use published results for the exact reporting number", async (t) => {
  const { page, card, alias, row, sql } = fixture(t);
  function add(ccn: string, name: string) {
    const id = "facility:" + ccn;
    const item = { ccn, name, type: "acute", status: "open", county_fips: "42101", county: "Philadelphia" };
    card(id, { ...item, sites: [], price_files: [], quality: { release: "2026-11-12" }, records: { by_track: {} }, links: {} });
    row(ccn, { ...item, id, sites: 1, data: data(false, true) });
    alias(ccn, id);
    alias(id, id);
  }
  add("390111", "Hospital of the University of Pennsylvania");
  add("390322", "Survey only");
  add("390025", "Unreported");
  add("390116", "Closed in the edition");
  const hrefs = async (ccn: string) => {
    const res = await page("view=hospital&id=" + ccn);
    assert.equal(res.status, 200);
    return [...res.html.matchAll(/href="\/discover\/data\/graphics\/([^"]+\?hospital=[^"]+)"/g)].map(m => m[1]);
  };
  assert.deepEqual(await hrefs("390111"), ["emergency-visits?hospital=facility%3A390111", "patient-surveys?hospital=facility%3A390111"]);
  assert.deepEqual(await hrefs("390322"), ["patient-surveys?hospital=facility%3A390322"]);
  for (const id of ["390025", "390116", "390115A", "390290"]) assert.deepEqual(await hrefs(id), []);
  const pair = await page("view=compare&hospital_a=facility%3A390111&hospital_b=facility%3A390322");
  assert.match(pair.html, /patient-surveys\?hospital=facility%3A390111&amp;other=facility%3A390322/);
  assert.doesNotMatch(pair.html, /emergency-visits\?hospital=/);
  sql.exec("UPDATE commons_entities SET body=json_set(body, '$.status', 'closed') WHERE id='facility:390111'");
  assert.deepEqual(await hrefs("390111"), []);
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

test("readmission downloads match the CMS denominator and availability conventions", () => {
  const dir = "scripts/regional-data/waves/hospital-quality";
  const files = readdirSync(dir).filter(file => /^records-cms-hospital-readmissions-\d{4}-\d{2}\.jsonl$/.test(file));
  assert.ok(files.length);
  const conditions = ["AMI", "CABG", "COPD", "HF", "HIP_KNEE", "PN"].map(code => "READM_30_" + code);
  for (const file of files) {
    const seen = new Set<string>();
    const subjects = new Set<string>();
    for (const line of readFileSync(dir + "/" + file, "utf8").trim().split("\n")) {
      const row = JSON.parse(line);
      const { measure_id, facility_id, count, source_details, value, unit } = row.fields;
      if (!conditions.includes(measure_id)) continue;
      seen.add(measure_id);
      const key = ["hospital-quality", row.source_id, facility_id, measure_id, row.period_start, row.period_end].join(":");
      assert.equal(row.id, key);
      assert.ok(!subjects.has(key), key);
      subjects.add(key);
      assert.equal(row.subject_id, "facility:" + facility_id);
      assert.equal(unit, "percent", key);
      // A changed publisher format needs review before dropping new limits or
      // treating a published count as the denominator for a withheld rate.
      for (const field of ["Lower Estimate", "Higher Estimate"]) {
        assert.equal(source_details[field], "Not Available", key + " has a new " + field);
      }
      assert.equal(count.source_column, "Denominator", key);
      assert.match(count.meaning, /^eligible Medicare discharges \(CMS:/, key);
      if (row.status === "reported") {
        assert.ok(typeof value === "number" && value >= 0 && value <= 100, key);
        assert.ok(Number.isSafeInteger(count.value) && count.value > 0, key);
        assert.equal(source_details.Denominator, String(count.value), key);
      } else {
        assert.ok(["suppressed", "unavailable"].includes(row.status), key);
        assert.equal(value, null, key);
        assert.equal(count.value, null, key);
        assert.equal(source_details.Denominator, "Not Available", key);
      }
    }
    assert.deepEqual(seen, new Set(conditions), file);
  }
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
    insert("measures", "id,dataset_id,label,unit,source_field,geo_types,n", kind, dataset, kind, kind === "PN" ? "%" : "percent", "READM_30_" + kind, "facility", 2);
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
    assert.match(compared.html, /emergency-visits\?hospital=facility%3A390115&amp;against=facility%3A310086/);
    assert.match(compared.html, /patient-surveys\?hospital=facility%3A390115&amp;other=facility%3A310086/);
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
  sql.exec("UPDATE observations SET marks='1,748 eligible discharges' WHERE measure_id='HF' AND geo_id='facility:390115'");
  const filtered = await page("view=hospital-index&q=Torresdale&county=42101&has=prices&sort=county" + params);
  const follow = (body: string, label: string) => {
    const link = [...body.matchAll(/href="([^"]+)">([^<]+)/g)].find(m => m[2]!.includes(label));
    assert.ok(link, label);
    return new URL(link[1]!.replaceAll("&amp;", "&"), origin).searchParams;
  };
  const source = follow(filtered.html, "Check both heart failure");
  const checked = await page(source.toString());
  assert.equal(checked.status, 200);
  assert.match(checked.html, /Jefferson Health – Northeast · CCN 390115/);
  assert.match(checked.html, /provenance\?measure_id=HF&amp;geo_id=facility%3A390115&amp;period=2023-07-01%2F2025-06-30/);
  assert.match(checked.html, /CCN 390115.*19\.7%.*1,748 eligible discharges.*CCN 310086.*23\.2%/s);
  const back = follow(checked.html, "Back to this comparison");
  for (const key of ["q", "county", "has", "sort", "hospital_a", "hospital_b", "edition"]) {
    assert.ok(source.has(key), key);
    assert.equal(back.get(key), source.get(key));
  }
  assert.equal(back.get("view"), "hospital-index");
  assert.match((await page(back.toString())).html, /Check both heart failure/);
  const download = follow(checked.html, "Download selection CSV");
  const csv = await page(download.toString());
  assert.equal(csv.status, 200);
  assert.equal(csv.html.trim().split("\r\n").length, 3);
  assert.match(csv.html, /readmissions,HF,READM_30_HF,facility:390115,,2023-07-01\/2025-06-30,19\.7,%/);
  assert.match(csv.html, /"1,748 eligible discharges"/);
  assert.match(csv.html, /facility:310086,,2023-07-01\/2025-06-30,23\.2/);
  download.set("revision", "superseded");
  assert.equal((await page(download.toString())).status, 404);
  const unequal = follow(filtered.html, "Check both pneumonia");
  assert.notEqual(unequal.get("period_a"), unequal.get("period_b"));
  assert.match((await page(unequal.toString())).html, /Jun 30, 2025.*Jun 30, 2023/s);
  sql.exec("UPDATE observations SET value=92.8,other='1' WHERE suppressed=1");
  const hip = follow(filtered.html, "Check both hip");
  hip.set("format", "csv");
  const withheld = await page(hip.toString());
  assert.doesNotMatch(withheld.html, /92\.8/);
  assert.match(withheld.html, /facility:310086,,2023-07-01\/2025-06-30,,%,1/);
  // Only the exact same-row Medicare denominator should become a number.
  // A shared facility name may be from another CMS file for this CCN.
  insert("geographies", "id,type,code,name,county_fips", "facility:390115", "facility", "390115", "Prior shared name", "42101");
  sql.exec("UPDATE observations SET marks='1,748 eligible Medicare discharges' WHERE measure_id='HF' AND geo_id='facility:390115'");
  sql.exec("UPDATE observations SET marks='91 eligible Medicare discharges' WHERE measure_id='HF' AND geo_id='facility:310086'");
  const preview = await page("view=compare" + params);
  assert.match(preview.html, /1,748 eligible discharges/);
  assert.match(preview.html, /91 eligible discharges/);
  const pinned = await page(source.toString());
  assert.match(pinned.html, /Data Commons name · Prior shared name/);
  assert.doesNotMatch(pinned.html, /Source name · Prior shared name/);
  assert.equal(follow(pinned.html, "Trace this observation").get("release"), dataset + "@readmissions");
  const exact = follow(pinned.html, "Current CMS record (JSON)");
  assert.equal(exact.get("id"), "hospital-quality:cms-hospital-readmissions-2026-11:390115:READM_30_HF:2023-07-01:2025-06-30");
  const copy = /data-copy-text="([^"]+)">Copy dated comparison link/.exec(pinned.html);
  assert.ok(copy);
  const shared = new URL(copy[1]!.replaceAll("&amp;", "&"));
  assert.equal(shared.origin, origin);
  assert.equal(shared.pathname, "/discover/data");
  for (const key of ["hospital_a", "hospital_b", "period_a", "period_b", "edition", "revision", "measure_id"]) {
    assert.equal(shared.searchParams.get(key), source.get(key));
  }
  assert.equal(shared.searchParams.has("q"), false);
  assert.equal(shared.searchParams.has("county"), false);
  assert.equal((await page(shared.searchParams.toString())).status, 200);
  const extra = follow(pinned.html, "CSV with numeric discharge counts");
  assert.equal(extra.get("include_counts"), "1");
  const expanded = (await page(extra.toString())).html.trimEnd().split("\r\n");
  const original = (await page(follow(pinned.html, "Download selection CSV").toString())).html.trimEnd().split("\r\n");
  assert.deepEqual(expanded, original.map((line, i) => line + "," + ["eligible_medicare_discharges", "1748", "91"][i]));
  for (const marks of ["", "1,748 eligible discharges", "1,74 eligible Medicare discharges", "3 eligible Medicare discharges per 1,000", "99,999,999,999,999,999 eligible Medicare discharges"]) {
    sql.prepare("UPDATE observations SET marks=? WHERE measure_id='HF' AND geo_id='facility:390115'").run(marks);
    assert.ok((await page(extra.toString())).html.split("\r\n")[1]!.endsWith(","), marks);
  }
  sql.exec("UPDATE observations SET marks='30 eligible Medicare discharges',low=20.9,high=47.2 WHERE suppressed=1");
  hip.delete("format");
  const hidden = /30 eligible Medicare discharges|20\.9|47\.2|92\.8/;
  const note = await page(hip.toString());
  assert.match(note.html, /Suppressed by CMS/);
  assert.match(note.html, /CMS footnote 1/);
  assert.doesNotMatch(note.html, hidden);
  hip.set("format", "csv");
  assert.doesNotMatch((await page(hip.toString())).html, hidden);
  hip.set("include_counts", "1");
  const redacted = await page(hip.toString());
  assert.doesNotMatch(redacted.html, hidden);
  assert.ok(redacted.html.split("\r\n")[2]!.endsWith(","));
  // A missing or out-of-range rate cannot support an interval or a discharge
  // count in this comparison, even if an old denominator note survived.
  for (const value of [null, 101]) {
    sql.prepare("UPDATE observations SET suppressed=0,value=?,other='5' WHERE measure_id='HIP_KNEE' AND geo_id='facility:310086'").run(value);
    hip.delete("format");
    hip.delete("include_counts");
    const absent = await page(hip.toString());
    assert.match(absent.html, /No rate reported/);
    assert.match(absent.html, /CMS footnote 5/);
    assert.doesNotMatch(absent.html, hidden);
    hip.set("format", "csv");
    assert.doesNotMatch((await page(hip.toString())).html, hidden);
    hip.set("include_counts", "1");
    const download = await page(hip.toString());
    assert.doesNotMatch(download.html, hidden);
    const second = download.html.split("\r\n")[2]!;
    assert.ok(second.endsWith(","));
    assert.match(second, /facility:310086,,2023-07-01\/2025-06-30,,%,0,,,,5,/);
  }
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

test("the same-generation campus list restores county discovery without treating a shared price file as a Medicare link", async t => {
  const { sql, page, search } = fixture(t);
  const id = "facility:390115";
  search("Aston Campus", id, "42045");
  const campus = { site_id: "pa:campus-christianacare-aston", name: "Aston Campus", county_fips: "42045", city: "Aston", kind: "campus" };
  const sites = [campus, campus, { ...campus, site_id: "pa:outpatient", kind: "outpatient", name: "Other site" }];
  sql.prepare("UPDATE commons_entities SET body=json_set(body,'$.covers.campuses',json(?)) WHERE kind='hospital' AND id=?").run(json(sites), id);
  const query = "view=hospital-index&q=Aston&county=42045";
  const result = await page(query);
  assert.match(result.html, /Aston and West Grove share a price file/);
  assert.match(result.html, /view=hospital-coverage&amp;site=pa%3Acampus-christianacare-aston/);
  assert.doesNotMatch(result.html, /Other site|2 inpatient campuses|Campus of Jefferson/);
  assert.match((await page(query + "&has=quality")).html, /No hospital matches/);
  const csv = (await page(query + "&format=csv")).html.trim().split("\r\n");
  assert.equal(csv.length, 2);
  assert.match(csv[1]!, /^facility:390115,,Aston Campus,acute,unit,Aston,42045,Delaware,1,,/);
  assert.match(csv[1]!, /shared-price-file/);
});
