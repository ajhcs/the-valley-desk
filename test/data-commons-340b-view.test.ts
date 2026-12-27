import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { recordsView } from "../src/data/commons-records-view";
import { program340bView } from "../src/data/commons-340b-view";

const origin = "https://thevalleydesk.org";
const body = (value: unknown) => JSON.stringify(value);

// Fixture rows in the shapes ops/unified_340b.py writes (commons_entities kind '340b', ids '' and 'dsh';
// events in commons_entity_items; one covered-entity card). Each body also carries contact fields that
// the page must never show.
const years = Array.from({ length: 15 }, (_, i) => 2012 + i);
const byYear = (values: number[]) => Object.fromEntries(years.map((y, i) => [String(y), values[i]]));
const county = (fips: string, name: string, n: Record<string, number>) => ({
  county_fips: fips, county: name, population: 500000, registrations: n.registrations, participating: n.participating,
  participating_hospital_sites: n.hospital, participating_other: n.other, per_100k: n.per100k, contracts_active: n.active,
  contracts_ended: n.ended, contracts_future: 0, outside_contracts_active_here: n.outside, remedy_usd: n.remedy, audits: n.audits,
  medicaid_carve_in_latest: { quarter: "2026-Q4", registrations: n.carve },
  participating_by_year: byYear(years.map((_, i) => Math.round(n.participating * (0.5 + i / 28)))),
});
const months: [string, number][] = [];
for (let y = 2014; y <= 2026; y++) for (let m = 1; m <= 12; m++) months.push([`${y}-${String(m).padStart(2, "0")}`, Math.min(2494, (y - 2014) * 190 + m * 4)]);
months.push(["2026-12", 2494]);
const overview = {
  as_of: "2026-12-10",
  region: { registrations: 1274, participating: 948, contracts_active: 2494, contracts_ended: 2032, contracts_future: 55, outside_active: 2062 },
  band: {
    participating: 948, registrations: 1274, participating_by_year: byYear([184, 262, 351, 381, 508, 555, 621, 643, 664, 686, 701, 732, 764, 797, 948]),
    contracts_active: 2494, contracts_ended: 2032, contracts_future: 55, contracts_jan2025: 2183,
    contracts_active_each_january: { 2023: 1786, 2024: 2003, 2025: 2183, 2026: 2349 },
    medicaid_carve_in_by_quarter: { "2025-07": 632, "2025-10": 642, "2026-01": 689, "2026-04": 780, "2026-07": 777, "2026-10": 779 },
    medicaid_carve_in_latest: 779, audits: 32, audit_by_fy: { 2023: 1, 2024: 2, 2025: 2 }, audits_no_adverse_finding: 7,
  },
  counties: [
    county("42101", "Philadelphia", { registrations: 724, participating: 571, hospital: 404, other: 167, per100k: 36.1, active: 1708, ended: 1328, outside: 261, remedy: 178892593.12, audits: 17, carve: 498 }),
    county("34007", "Camden", { registrations: 87, participating: 42, hospital: 22, other: 20, per100k: 8, active: 148, ended: 196, outside: 19, remedy: 30200000, audits: 4, carve: 26 }),
    county("34005", "Burlington", { registrations: 22, participating: 18, hospital: 11, other: 7, per100k: 3.8, active: 4, ended: 2, outside: 1349, remedy: 571776.65, audits: 0, carve: 12 }),
  ],
  by_year: { years: [2023, 2024, 2025, 2026], contracts_begun: [444, 497, 597, 380], contracts_ended: [271, 172, 524, 198],
    registrations_started: [64, 49, 140, 166], registrations_ended: [33, 17, 107, 15], future_contracts: 55, partial_year: 2026 },
  termination_reasons: [["Site closure", 81], ["DSH percentage below statutory minimum", 66]],
  audits: { count: 32, by_fy: { 2023: 1, 2024: 2, 2025: 2 }, no_adverse_finding: 7, findings: [["Diversion", 12], ["No adverse findings", 7]] },
  remedy: { providers: 70, positive: 30, total_usd: 227238403.97 },
  monthly_active_contracts: { basis: "Active contracts on the first of each month", all: months, hospitals: months.map(([k, v]) => [k, Math.round(v * 0.4)]) },
  policy_milestones: [{ date: "2020-09-01", title: "Eli Lilly limits contract-pharmacy distribution", jurisdiction: "US", record_id: "drug-pricing-340b-policy:lilly-2020-contract-pharmacies" }],
  hospitals: [
    { id: "facility:390174", ccn: "390174", name: "THOMAS JEFFERSON UNIVERSITY HOSPITAL", county_fips: "42101", status: "participating" },
    { id: "facility:310086", ccn: "310086", name: "JEFFERSON STRATFORD HOSPITAL", county_fips: "34007", status: "ended" },
  ],
  sources: [{ source_id: "hrsa-340b-hospitals", title: "340B OPAIS daily export", publisher: "Health Resources and Services Administration", url: "https://340bopais.hrsa.gov/Reports", records: 2586, contact_name: "Pat Contact", phone: "215-555-0100" }],
  caution: [
    "340B ceiling prices are confidential by statute. Nothing here shows what a covered entity paid for a drug.",
    "By-year and monthly series are rebuilt from the current OPAIS registry. A registration shows only its latest start, so a re-registered site counts once.",
    "A DSH percentage is one eligibility test; ownership and classification also count.",
    "A missing audit carries no compliance inference.",
    "The registry alone cannot tie a contract change to a policy.",
    "A caution the page has no place for still shows.",
  ],
};
const dshRow = (ccn: string, name: string, fips: string, pct: number, status: string, extra: object = {}) => ({
  ccn, id: "facility:" + ccn, name, county_fips: fips, dsh_pct: pct, period_end: "2025-06-30", status, rrc_or_sch: false, at_cap: false, ...extra,
});
const dsh = {
  as_of: "2026-12-10", cap_pct: 12, at_cap: 1,
  rules: [{ test: "DSH", threshold_pct: 11.75 }, { test: "RRC or SCH", threshold_pct: 8 }],
  lanes: {
    participating: [dshRow("390174", "THOMAS JEFFERSON UNIVERSITY HOSPITALS, INC.", "42101", 22.73, "participating"), dshRow("390231", "JEFFERSON ABINGTON HOSPITAL", "42091", 8.78, "participating", { rrc_or_sch: true })],
    future: [dshRow("390026", "TEMPLE HEALTH - CHESTNUT HILL HOSPITAL", "42101", 8.98, "future", { rrc_or_sch: true, start: "2027-01-01" })],
    ended: [dshRow("310086", "JEFFERSON STRATFORD HOSPITAL", "34007", 9.93, "ended", { termination_reason: "DSH percentage below statutory minimum" })],
    none: [dshRow("390204", "LOWER BUCKS HOSPITAL", "42017", 17.53, "none"), dshRow("390290", "ROXBOROUGH MEMORIAL HOSPITAL", "42101", 12, "none", { at_cap: true })],
  },
  near_threshold: [{ ccn: "390231", name: "JEFFERSON ABINGTON HOSPITAL", dsh_pct: 8.78, status: "participating", rrc_or_sch: true }],
  near_range_pct: [7.5, 12.5],
  counts: { reports: 274, ccns: 83, ccns_with_line33: 39 },
  caution: ["A DSH percentage is one eligibility test; ownership and classification also count.", "A line 33 value of exactly 12.00% is Medicare's cap, not a rounding artifact; it still exceeds 11.75%."],
};
const events: [string, object][] = [
  ["audit:2025:a1", { kind: "audit", fiscal_year: 2025, entity: "Jefferson Health Northeast", county_fips: "42101", subject_id: "facility:390115", findings: ["Diversion", "Medicaid Exclusion File discrepancy"], sanctions: ["Manufacturer repayment"], corrective_action_status: "Pending", audited_340b_ids: ["DSH390115"], source_url: "https://www.hrsa.gov/opa/program-integrity/fy-25-audit-results", record_id: "drug-pricing-340b-integrity:audit:2025:a1", contact_phone: "215-555-0100" }],
  ["audit:2024:a2", { kind: "audit", fiscal_year: 2024, entity: "Mazzoni Center", county_fips: "42101", subject_id: "hrsa-340b:RW0001", findings: ["No adverse findings"], sanctions: [], corrective_action_status: "Not applicable", record_id: "drug-pricing-340b-integrity:audit:2024:a2", contact_name: "Pat Contact" }],
  ["audit:2022:a3", { kind: "audit", fiscal_year: 2022, entity: "Kennedy Memorial Hospital-UMC", county_fips: "34007", subject_id: "facility:310086", findings: ["Medicaid Exclusion File discrepancy"], sanctions: [], corrective_action_status: "Implemented", closed_on: "2023-06-09", record_id: "drug-pricing-340b-integrity:audit:2022:a3" }],
  ["disclosure:2025-06-30:d1", { kind: "disclosure", date: "2025-06-30", period_end: "2025-06-30", entity: "KENSINGTON HOSPITAL", county_fips: "42101", entity_ids: ["facility:390025"], amount_usd: 3725, disclosure_kind: "reported_340b_program_service_revenue", scope: "filing_organization", record_id: "drug-pricing-340b-disclosures:d1" }],
  ["disclosure:2024-06-30:d2", { kind: "disclosure", date: "2024-06-30", entity: "University of Pennsylvania Health System", county_fips: "42101", entity_ids: [], disclosure_kind: "reported_program_use", scope: "consolidated_health_system", record_id: "drug-pricing-340b-disclosures:d2" }],
];
const entity = {
  id: "facility:390174", kind: "hospital", ccn: "390174", name: "THOMAS JEFFERSON UNIVERSITY HOSPITAL", entity_type: "DSH", entity_type_label: "Disproportionate Share Hospital",
  county_fips: "42101", county: "Philadelphia", status: "participating", sites: { participating: 150, ended: 11, future: 0, total: 161 }, dsh_pct: 22.73,
  authorizing_official: "Pat Contact", primary_contact_phone: "215-555-0100",
  contract_pharmacies: {
    active: 218, ended: 123, future: 1, total: 342,
    by_county: [{ county_fips: null, county: "Outside region", active: 75 }, { county_fips: "42101", county: "Philadelphia", active: 58 }],
    top_chains: [["PENNSYLVANIA CVS PHARMACY", 62], ["WALGREEN EASTERN CO.", 49]],
    series_monthly: [["2014-04", 1], ["2020-04", 145], ["2021-01", 208], ["2026-09", 218]],
    ends_by_month: { "2025-01": 12, "2026-08": 30 },
  },
};

// Code-meanings page rows (generation with about.page_rows = 1) as ops/code_meanings_d1.py stages them: the
// drug-overview row (drug list as columns and rows, the file index with program_340b) and drug rows that carry
// every file with its rollups packed as arrays. Q4205 and Q4271 have no negotiated rates, so the top 8 drugs
// with rates are ranks 1–6, 9 and 10; J3380 is not drawn by default but is a Drug choice.
const drugList: [number, string, string, string | null][] = [
  [1, "J9271", "Keytruda", "1.0456"], [2, "J9144", "Darzalex Faspro", "1.0377"], [3, "J0897", "Prolia", "1.0323"], [4, "J0178", "Eylea", "1.1707"],
  [5, "J9299", "Opdivo", "1.0532"], [6, "J2777", "Vabysmo", "1.1153"], [7, "Q4205", "Membrane graft or membrane wrap, per square centimeter", null],
  [8, "Q4271", "Complete ft, per square centimeter", null], [9, "J0129", "Orencia", "1.0513"], [10, "J9173", "Imfinzi", "1.0407"], [11, "J3380", "Entyvio", "1.0655"],
];
// Six price files: two of participating hospitals (Philadelphia), then ended, not yet started, none and outside the region.
const priceFiles: [string, string, string | null, string][] = [
  ["a".repeat(16), "Temple University Hospital", "42101", "participating"], ["b".repeat(16), "Thomas Jefferson University Hospital", "42101", "participating"],
  ["c".repeat(16), "Doylestown Hospital", "42017", "none"], ["d".repeat(16), "Jefferson Stratford Hospital", "34007", "ended"],
  ["e".repeat(16), "Chestnut Hill Hospital", "42101", "future"], ["f".repeat(16), "Princeton Medical Center", null, "outside_region"],
];
const kindColumns = ["lines", "amounts", "min_ratio", "median_of_line_medians", "max_ratio"];
// Negotiated medians per file, in priceFiles order. Keytruda: 340B 1.05, 1.07 → 1.06×; other 1.03, 1.01, 1.10, 1.00 → 1.02×.
const medians: Record<string, number[]> = { J0178: [2.6, 1.3, 1.1, 1.2, 1.2, 1.1], J0129: [1.05, 1.03, 0.7, 1.06, 1.02, 1.08] };
const drugRow = (code: string, rank: number, brand: string) => ({
  rank, code, brand, generic: brand, system: "HCPCS", kind_columns: kindColumns,
  limits_by_quarter: [{ quarter: "2026-01", payment_limit: "10", limit_basis: "asp" }],
  files: priceFiles.map(([file, name, fips, status], i) => {
    const v = (medians[code] ?? [1.05, 1.07, 1.03, 1.01, 1.10, 1.00])[i]!.toFixed(4);
    return { file, name, display_name: name, publisher: "Publisher", limit_quarter: "2026-01", ccn: "390000", county_fips: fips, in_region: fips !== null, program_340b: status,
      contact_phone: "215-555-0100", kinds: { negotiated: [3, 4, v, v, v], negotiated_self_pay: [1, 1, "3.5000", "3.5000", "3.5000"], gross: [1, 1, "4.1000", "4.1000", "4.1000"] } };
  }),
});
const drugOverview = {
  about: "The drug-price overview page", collections: {}, figures: { drugs: drugList.length, files: 75, files_with_ratios: priceFiles.length },
  drugs: { columns: ["rank", "code", "brand", "generic", "neg_median", "neg_publishers"], rows: drugList.map(([rank, code, brand, neg]) => [rank, code, brand, brand, neg, neg ? 12 : null]) },
  files: priceFiles.map(([file, name, fips, status]) => ({ file, display_name: name, ccn: "390000", county_fips: fips, program_340b: status })),
};

type Fixture = { overview?: boolean; loaded?: boolean; drugs?: boolean; pageRows?: boolean; multiAudit?: boolean; auditSupplementUnavailable?: boolean };
function fixture(t: test.TestContext, options: Fixture = {}) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  const insert = (table: string, columns: string, ...values: unknown[]) =>
    sql.prepare(`INSERT INTO ${table}(${columns}) VALUES(${values.map(() => "?").join(",")})`).run(...values as never[]);
  const g = 2;
  if (options.overview !== false) insert("commons_entities", "generation,kind,id,body", g, "340b", "", body(overview));
  insert("commons_entities", "generation,kind,id,body", g, "340b", "dsh", body(dsh));
  insert("commons_entities", "generation,kind,id,body", g, "340b-entity", "facility:390174", body(entity));
  insert("commons_aliases", "generation,alias,kind,id", g, "390174", "340b-entity", "facility:390174");
  for (const [key, b] of events) insert("commons_entity_items", "generation,kind,id,collection,key,body", g, "340b", "", "events", key, body(b));
  if (options.multiAudit) insert("commons_entity_items", "generation,kind,id,collection,key,body", g, "340b", "", "events", "audit:2024:multi", body({
    kind: "audit", fiscal_year: 2024, entity: "Multi-entity Audit", counties: ["34007", "42101"], subject_id: "hrsa-340b-audit:multi",
    entity_ids: ["hrsa-340b:RW0001", "hrsa-340b:RW0002"], audited_340b_ids: ["RW0001", "RW0002"], findings: ["No adverse findings"],
  }));
  insert("commons_sources", "track,source_id,publisher,title,url,reuse_evidence_url,loaded,revision,row_count", "drug-pricing-340b-integrity", "hrsa-test", "HRSA", "Audit results", "https://www.hrsa.gov/", "https://www.hrsa.gov/", "2026-12-16", "revision", 1);
  insert("commons_records", "id,track,source_id,subject_id,subject_type,record_type,status,source_record_id,source_url,source_locator,fields",
    "drug-pricing-340b-integrity:audit:2025:a1", "drug-pricing-340b-integrity", "hrsa-test", "facility:390115", "facility", "340b-covered-entity-audit", "reported", "a1",
    "https://www.hrsa.gov/opa/program-integrity/fy-25-audit-results", "FY2025 audit row 12", body({ duplicate_discount_determination: "HRSA reports that duplicate discounts did not occur" }));
  if (options.loaded !== false) insert("commons_unified_release", "id,generation,revision,loaded,about", 1, g, "f".repeat(64), "2026-12-16", body({ counts: {} }));
  if (options.drugs !== false) {
    const cg = 3;
    if (options.pageRows !== false) insert("code_meaning_context", "generation,section,collection,key,body", cg, "drug-overview", "", "", body(drugOverview));
    for (const [rank, code, brand, neg] of drugList) insert("drug_price_drugs", "generation,drug,rank,body", cg, code, rank, body(neg ? drugRow(code, rank, brand) : { rank, code, brand, kind_columns: kindColumns, files: [] }));
    insert("code_meaning_release", "id,generation,revision,loaded,about", 1, cg, "e".repeat(64), "2026-12-16", body(options.pageRows === false
      ? { context_sections: {}, references: [], band: ["0.25", "40"] }
      : { page_rows: 1, context_sections: { "drug-overview": { collections: {} } }, references: [], band: ["0.25", "40"], bands: { default: ["0.25", "40"], gross: ["0.8", "40"] } }));
  }
  return database(sql, options.auditSupplementUnavailable);
}

function database(sql: DatabaseSync, auditSupplementUnavailable = false) {
  const statements: string[] = [];
  const reads: { text: string; rows: number }[] = [];
  const db = {
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => {
        statements.push(text);
        if (auditSupplementUnavailable && text.includes("duplicate_discount_determination")) throw Error("Source notes unavailable");
        const results = sql.prepare(text).all(...args as never[]) as T[];
        reads.push({ text, rows: results.length });
        return { results };
      };
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const view = (query = "") => program340bView(db as never, new URLSearchParams(query), origin);
  /** Statements and rows returned on the code-meanings tables (each keyed read returns the rows it reads). */
  const drugReads = () => {
    const mine = reads.filter((r) => /code_meaning|drug_price/.test(r.text));
    return { statements: mine.length, rows: mine.reduce((s, r) => s + r.rows, 0) };
  };
  const records = (params: URLSearchParams) => recordsView(db as never, params);
  return { view, statements, reads, drugReads, sql, records };
}

const sectionOf = (content: string, id: string) => {
  const start = content.indexOf(`id="${id}"`);
  if (start < 0) return "";
  const end = content.indexOf("</section>", start);
  return content.slice(start, end);
};
const occurrences = (text: string, part: string) => text.split(part).length - 1;

test("the overview renders the band, county ledger, charts and ledgers from the unified rows", async t => {
  const { view, statements } = fixture(t);
  const page = await view();
  assert.equal(page.status, 200);
  assert.equal(page.title, "340B drug pricing program");
  const c = page.content;
  assert.match(c, /<h1 class="sr-only">340B drug pricing program in the nine counties<\/h1>/);
  const jump = c.match(/<nav aria-label="340B sections">([\s\S]+?)<\/nav>/)?.[1] ?? "";
  for (const id of ["counties", "by-year", "network", "dsh", "drug-prices", "audits", "disclosures"]) {
    assert.ok(jump.includes(`href="#${id}"`), id);
    assert.ok(c.includes(`id="${id}"`), id);
  }
  // The band: 948 participating, 2,483 active contracts, 779 of 948 listed for Medicaid billing, 32 audits, with their changes.
  const bandHtml = c.slice(c.indexOf('<dl class="figure-band is-traced">'), c.indexOf("</dl>", c.indexOf("figure-band")));
  for (const figure of ["<strong>948</strong>", "<strong>2,494</strong>", "<strong>779 of 948</strong>", "<strong>32</strong>"]) assert.ok(bandHtml.includes(figure), figure);
  assert.match(bandHtml, /▲ Up 18\.9% from end of 2025/);
  assert.match(bandHtml, /▲ Up 14\.2% from Jan 2025/);
  // D221: the share of participating sites on the list, with its date and the caution; no change between two quarterly lists.
  assert.match(bandHtml, /Listed for Medicaid billing<\/dt>.*779 of 948<\/strong>/s);
  assert.match(bandHtml, /participating sites, Oct 2026 list/);
  assert.match(c, /being absent proves nothing/);
  assert.doesNotMatch(bandHtml, /from Q4 2025/);
  // D041 and D062: contracts are named as contracts; the county table names registered sites, parent hospitals and ended contracts.
  assert.match(bandHtml, /Active pharmacy contracts/);
  // Cards from before the parent-hospital fields print a dash, never a false 0.
  assert.match(c, /<td class="num">— · —<\/td>/);
  assert.doesNotMatch(c, /<td class="num">0 · 0<\/td>/);
  assert.match(c, /<th class="num" scope="col">Participating sites<\/th>.*Hospital parents · other registration IDs.*Ended contracts<\/th>/s);
  assert.match(bandHtml, /2 in FY2025/);
  assert.doesNotMatch(bandHtml, /7 with no adverse finding/);
  assert.match(c, /<details class="methods"><summary>Methods<\/summary><dl>.*?7 with no adverse finding.*?<\/dl>/s);
  assert.match(c, /<summary>Methods<\/summary><dl>.*?2,032 ended · 55 not yet started/s);
  // Match the native research disclosure. On a phone the row starts folded,
  // so loading directory-search.js never moves the first chart.
  assert.match(c, /<details class="filter-row pricing-filters" id="research-filters"><summary>Filters/);
  // Every filter in one GET form, with one Apply button.
  const form = c.slice(c.indexOf("<form"), c.indexOf("</form>"));
  assert.match(form, /class="rr-form is-row"/);
  assert.deepEqual([...form.matchAll(/<select name="(\w+)"/g)].map((m) => m[1]), ["county", "entity", "registration", "subject", "drug"]);
  assert.equal(occurrences(form, "<button"), 1);
  // County ledger: rows by participating sites, the nine-county total and the remedy.
  const counties = sectionOf(c, "counties");
  const rows = counties.slice(counties.indexOf("<tbody>"));
  assert.ok(rows.indexOf("Philadelphia") < rows.indexOf("Camden") && rows.indexOf("Camden") < rows.indexOf("Burlington"));
  assert.match(counties, /Nine counties<\/th><td class="num">948<\/td>/);
  assert.doesNotMatch(counties, /remedy|\$227/i, "the 2018 to 2022 payment has its own table");
  assert.match(counties, /A contract does not show how many prescriptions or dollars pass through it\./);
  assert.match(counties, /Burlington entities hold <strong>4<\/strong> active contracts; <strong>1,349<\/strong>/);
  assert.match(counties, /role="group" aria-label="Participating 340B sites per 100K residents by county"/);
  // Charts are labelled SVGs with a table or readouts.
  const byYear = sectionOf(c, "by-year");
  assert.match(byYear, /aria-label="Pharmacy contracts begun and ended by year"/);
  assert.match(byYear, /fill="url\(#hatch-up-contracts\)"/);
  assert.match(byYear, /Same data as a table/);
  assert.match(sectionOf(c, "network"), /aria-label="Active pharmacy contracts by month, nine-county all covered entities"/);
  assert.match(sectionOf(c, "network"), />Lilly</);
  // DSH strip: three lanes, RRC diamonds, the future registration open, hospital links to the profile.
  const strip = sectionOf(c, "dsh");
  assert.match(strip, /Participating<\/text><text class="viz-tick"[^>]*>3 hospitals/);
  assert.match(strip, /Registration ended<\/text><text class="viz-tick"[^>]*>1 hospital</);
  assert.match(strip, /class="viz-sdot viz-dot-a is-open"/);
  assert.match(strip, /Abington 8\.78 · Chestnut Hill 8\.98/);
  assert.match(strip, /Lower Bucks 17\.53/);
  assert.doesNotMatch(strip, /Roxborough Memorial 12\.00/); // at the cap: counted in the caption, not noted
  assert.match(strip, /href="\/discover\/data\?view=hospital&amp;id=facility:390231"/);
  assert.match(strip, /39 of 83 roster CCNs report a percentage; 1 report exactly 12\.00%, Medicare(?:&#39;|')s cap/);
  // Audits and disclosures: latest first, links to records and hospital profiles, the remaining count.
  const audits = sectionOf(c, "audits");
  assert.ok(audits.indexOf("Jefferson Health Northeast") < audits.indexOf("Mazzoni Center"));
  assert.match(audits, /href="\/discover\/data\?view=hospital&amp;id=facility:390115"/);
  assert.match(audits, /href="\/discover\/data\?view=records&amp;id=drug-pricing-340b-integrity%3Aaudit%3A2024%3Aa2"/);
  assert.match(audits, /Show all 32 audits<\/a>/);
  assert.match(audits, /Showing 3 of 32 audits/);
  assert.match(audits, /View findings and corrective action/);
  assert.match(audits, /HRSA reports that duplicate discounts did not occur/);
  assert.match(audits, /FY2025 audit row 12/);
  const disclosed = sectionOf(c, "disclosures");
  assert.match(disclosed, /Kensington Hospital/); // publisher capitals are title-cased
  assert.match(disclosed, /Reported 340B program service revenue/);
  assert.match(disclosed, /\$3,725/);
  assert.match(disclosed, /University of Pennsylvania Health System/);
  assert.match(disclosed, /No amount stated · 1/);
  assert.equal(occurrences(disclosed, "period end"), 1);
  // Every caution in the data shows exactly once, including one with no section of its own. The data's
  // ceiling-price line is restated by B4's own caution, so it gives way there.
  for (const caution of [...overview.caution, ...dsh.caution]) {
    assert.equal(occurrences(c, caution.replaceAll("'", "&#39;")), /ceiling prices/.test(caution) ? 0 : 1, caution);
  }
  assert.equal(occurrences(c, "Hospital files show posted negotiated rates. They cannot tell us what anyone paid or reveal 340B ceiling prices."), 1);
  // No contact names or phone numbers from any body.
  assert.doesNotMatch(c, /Pat Contact|555-0100|phone|authorizing/i);
  // No script is needed: no inline scripts or event handlers.
  assert.doesNotMatch(c, /<script|\son\w+=/i);
  // Read each release once across all panels, including the drug comparison.
  assert.equal(statements.filter((s) => !/code_meaning|drug_price/.test(s)).length, 6);
  assert.equal(statements.length, 9);
  for (const table of ["commons_unified_release", "code_meaning_release"]) {
    assert.equal(statements.filter(s => s.includes(table)).length, 1, table);
  }
});

test("linked disclosures retain scope, date precision and matching county and hospital through the records view", async t => {
  const { sql, view, records } = fixture(t);
  const track = "drug-pricing-340b-disclosures";
  sql.prepare("INSERT INTO commons_sources(track,source_id,publisher,title,url,reuse_evidence_url,loaded,revision,row_count) VALUES(?,?,?,?,?,?,?,?,?)")
    .run(track, "issuer", "Issuer", "Statements", "https://example.org/", "https://example.org/", "2026-12-16", "a", 3);
  const links = [{ county_fips: "42091", facility_id: "facility:390329" }, { county_fips: "42101", facility_id: entity.id }];
  for (const [label, date, amount] of [["Shared", "2022", null], ["Project", "2026-06-12", null], ["System", null, 125000]] as const) {
    const id = track + ":issuer:" + label;
    const fields = { name_as_reported: label, hospital_links: links, document_date: date, amount_usd: amount,
      reporting_scope: "consolidated_health_system", disclosure_kind: "reported_program_use" };
    sql.prepare(`INSERT INTO commons_records(id,track,source_id,subject_id,subject_type,record_type,status,source_record_id,source_url,source_locator,fields)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, track, "issuer", "organization:test", "organization", "340b-hospital-disclosure", "reported", label, "https://example.org/", "p. 1", body(fields));
    const event = { kind: "disclosure", date, period_end: null, period_start: null, record_id: id, subject_id: "organization:test", entity: label,
      counties: ["42091", "42101"], entity_ids: links.map(l => l.facility_id), scope: fields.reporting_scope, amount_usd: amount,
      disclosure_kind: fields.disclosure_kind, title: "Narrative <statement>" };
    sql.prepare("INSERT INTO commons_entity_items(generation,kind,id,collection,key,body) VALUES(2,'340b','','events',?,?)")
      .run("disclosure:" + (date ?? "") + ":" + id, body(event));
  }
  const panel = async (query: string) => sectionOf((await view(query)).content, "disclosures");
  const county = await panel("county=42091");
  assert.match(county, /Linked counties · Montgomery, Philadelphia/);
  assert.equal(occurrences(county, "$125,000"), 1);
  assert.match(county, /consolidated health system/);
  assert.match(county, /No amount stated · 2/);
  assert.match(county, /Narrative &lt;statement&gt;/);
  assert.match(county, /2022<\/a><\/strong><span>document year/);
  assert.match(county, /Jun 12, 2026<\/a><\/strong><span>document date/);
  assert.match(county, /Undated<\/a><\/strong><\/p>/);
  assert.doesNotMatch(county, /period end|\$0\b|Kensington/);
  const href = (text: string, label: string) => {
    const link = [...text.matchAll(/href="([^"]+)">([^<]+)<\/a>/g)].find(m => m[2]!.startsWith(label));
    assert.ok(link, label);
    return new URL(link[1]!.replaceAll("&amp;", "&"), origin).searchParams;
  };
  const query = href(county, "All disclosures for Montgomery");
  assert.equal(query.get("hospital_links"), "1");
  const list = (await records(query)).content;
  assert.match(list, /<strong>3<\/strong> reviewed records/);
  assert.match(list, /name="hospital_links" value="1"/);
  assert.match(list, /hospital_links=1&amp;size=20&amp;format=csv/);
  assert.match(list, /Document year 2022/);
  assert.match(list, /Document date 2026-06-12/);
  const detail = (await records(href(county, "Undated"))).content;
  assert.match(detail, /Undated/);
  assert.equal(href(detail, "Back to records").get("hospital_links"), "1");
  assert.match(await panel("county=42091&subject=390174"), /No hospital disclosures/);
  const match = await panel("county=42101&subject=390174");
  assert.equal(occurrences(match, "$125,000"), 1);
  assert.equal(href(match, "CSV").get("subject_id"), entity.id);
  assert.equal(href(match, "All disclosures").has("subject_id"), false);
  assert.match((await records(href(match, "Selected records"))).content, /<strong>3<\/strong> reviewed records/);
});

test("audit drill-down keeps fiscal year, closure, findings and source scope separate", async t => {
  const { view } = fixture(t, { multiAudit: true });
  const year = sectionOf((await view("audit_year=2025&audit_outcome=findings")).content, "audits");
  assert.match(year, /1 audit/);
  assert.match(year, /Jefferson Health Northeast/);
  assert.match(year, /<li>Diversion<\/li><li>Medicaid Exclusion File discrepancy<\/li>/);
  assert.match(year, /Manufacturer repayment/);
  assert.match(year, /<dt>Corrective action in the source<\/dt><dd>Pending/);
  assert.match(year, /<dt>Audit closure date<\/dt><dd>Not stated/);
  assert.match(year, /https:\/\/www\.hrsa\.gov\/opa\/program-integrity\/fy-25-audit-results/);
  assert.doesNotMatch(year, /Kennedy Memorial Hospital-UMC|Mazzoni Center|555-0100/);
  const scopes = sectionOf((await view("subject=hrsa-340b:RW0001&audit_outcome=no-findings")).content, "audits");
  assert.match(scopes, /Mazzoni Center/);
  assert.match(scopes, /Multi-entity Audit/);
  assert.match(scopes, /RW0001, RW0002/);
  assert.doesNotMatch(scopes, /Jefferson Health Northeast/);
  const county = sectionOf((await view("county=34007&audit_rows=all")).content, "audits");
  assert.match(county, /Multi-entity Audit/);
  assert.match(county, /<span>FY 2022<\/span>.*?<time datetime="2023-06-09">/s);
  assert.equal((await view("audit_outcome=unknown")).status, 400);
  const noNotes = await fixture(t, { auditSupplementUnavailable: true }).view();
  assert.equal(noNotes.status, 200);
  assert.match(sectionOf(noNotes.content, "audits"), /Jefferson Health Northeast/);
  assert.doesNotMatch(sectionOf(noNotes.content, "audits"), /HRSA reports that duplicate discounts did not occur/);
});

test("a county narrows the band, the ledger, the hospitals and the audits", async t => {
  const { view, statements } = fixture(t);
  for (const county of ["Camden", "34007", "camden county"]) {
    statements.length = 0;
    const page = await view("county=" + encodeURIComponent(county));
    assert.equal(page.status, 200, county);
    assert.equal(page.title, "340B drug pricing program · Camden County, NJ");
    const c = page.content;
    assert.match(c, /in Camden County, NJ<\/h1>/);
    assert.match(c, /<option value="34007" selected>Camden<\/option>/);
    const bandHtml = c.slice(c.indexOf("figure-band"), c.indexOf("</dl>"));
    assert.ok(bandHtml.includes("<strong>42</strong>") && bandHtml.includes("<strong>148</strong>") && bandHtml.includes("<strong>26 of 42</strong>") && bandHtml.includes("<strong>4</strong>"));
    assert.match(bandHtml, /of 32 in the nine counties/);
    const ledger = sectionOf(c, "counties");
    assert.doesNotMatch(ledger, /<th scope="row"><a[^>]*>Philadelphia/);
    assert.match(ledger, /Camden entities hold <strong>148<\/strong>/);
    assert.match(ledger, /Nine counties<\/a><\/th><td class="num">948/);
    const audits = sectionOf(c, "audits");
    assert.match(audits, /Kennedy Memorial Hospital-UMC/);
    assert.doesNotMatch(audits, /Mazzoni Center/);
    assert.match(sectionOf(c, "dsh"), /Stratford 9\.93/);
    assert.doesNotMatch(sectionOf(c, "dsh"), /Abington/);
    // The Hospital choices are the county's hospitals.
    const subject = c.slice(c.indexOf('name="subject"'), c.indexOf("</select>", c.indexOf('name="subject"')));
    assert.match(subject, /Jefferson Stratford Hospital/);
    assert.doesNotMatch(subject, /Thomas Jefferson/);
    assert.ok(statements.some((s) => s.includes("collection='events'")));
  }
  const bad = await view("county=Kent");
  assert.equal(bad.status, 400);
  assert.match(bad.content, /nine counties/);
});

test("entity and registration filters narrow the parts they apply to", async t => {
  const { view } = fixture(t);
  const other = (await view("entity=other")).content;
  assert.match(other, /Other participating registrations<\/dt><dd><span class="band-figure"><strong>194<\/strong>/);
  assert.equal(sectionOf(other, "dsh"), "", "the DSH test applies to hospitals");
  assert.match(other, /A DSH percentage is one eligibility test/, "its caution still shows");
  assert.match(sectionOf(other, "audits"), /Mazzoni Center/);
  assert.doesNotMatch(sectionOf(other, "audits"), /Jefferson Health Northeast/);
  const hospitals = (await view("entity=hospital")).content;
  assert.match(hospitals, /Participating hospital sites<\/dt><dd><span class="band-figure"><strong>437<\/strong>/);
  assert.match(hospitals, /of 2,494 active contracts on Dec 1, 2026/);
  assert.match(sectionOf(hospitals, "network"), /nine-county hospitals/);
  assert.match(sectionOf(hospitals, "network"), /Active contracts by county, all entity types/);
  assert.match(sectionOf(hospitals, "network"), /Across all entity types, <strong>2,494/);
  const ended = (await view("registration=ended")).content;
  const strip = sectionOf(ended, "dsh");
  assert.match(strip, /Stratford 9\.93/);
  assert.doesNotMatch(strip, /viz-dot-a|viz-dot-c/);
  const subject = ended.slice(ended.indexOf('name="subject"'), ended.indexOf("</select>", ended.indexOf('name="subject"')));
  assert.doesNotMatch(subject, /Thomas Jefferson/);
  assert.equal((await view("registration=maybe")).status, 400);
  assert.equal((await view("entity=pharmacy")).status, 400);
});

test("340B separates contracts, addresses and registrations and leaves incomplete parent totals blank", async t => {
  const { view, sql } = fixture(t);
  const counties = overview.counties.map((row, i) => ({
    ...row, parent_hospitals: i + 1, parent_other_entities: i === 2 ? undefined : 17, pharmacies_active: 11,
  }));
  sql.prepare("UPDATE commons_entities SET body=? WHERE kind='340b' AND id=''").run(body({ ...overview, counties }));
  const c = (await view("county=34007")).content;
  const ledger = sectionOf(c, "counties");
  assert.match(c, /at 11 pharmacy addresses · All records by date status, including any reversed dates · 196 ended/);
  assert.match(ledger, /148<\/strong> active contracts at 11 pharmacy addresses/);
  assert.match(ledger, /2 · 17<\/td>/);
  assert.match(ledger, /6 · —<\/td>/);
  assert.match(ledger, /One organization can hold several IDs/);
  assert.doesNotMatch(ledger, /other organizations/i);
});

test("legacy overview labels date status totals and leaves notice extraction unknown", async t => {
  const { view, sql } = fixture(t);
  sql.prepare("UPDATE commons_entities SET body=? WHERE kind='340b' AND id=''")
    .run(body({ ...overview,
      sources: [{ source_id: "hrsa-340b-outside-hospitals", title: "Outside hospitals", records: 431 }],
      manufacturer_notices: [{ manufacturer: "Example", directory_date: "2026-05-27", dates_stated: [] }] }));
  const content = (await view()).content;
  assert.match(sectionOf(content, "notices"), /Date unknown/);
  assert.match(sectionOf(content, "network"), /All records by date status, including any reversed dates/);
  assert.match(sectionOf(content, "counties"), /Ended counts include any reversed dates/);
  assert.match(content, /Outside hospitals/);
  assert.doesNotMatch(content, /0 excluded for reversed dates|No date given|431 records/);
});

test("a 340B contract with no active month is still a recorded contract", async t => {
  const { view, sql } = fixture(t);
  const cp = { active: 0, ended: 0, future: 1, total: 1, series_monthly: [] };
  sql.prepare("UPDATE commons_entities SET body=? WHERE kind='340b-entity' AND id='facility:390174'")
    .run(body({ ...entity, contract_pharmacies: cp }));
  const network = sectionOf((await view("subject=390174")).content, "network");
  assert.match(network, /No monthly activity to plot for the recorded contracts/);
  assert.doesNotMatch(network, /No pharmacy contracts on record/);

  const excluded = { ...cp, future: 0, total: 0, dates_out_of_order: 1 };
  sql.prepare("UPDATE commons_entities SET body=? WHERE kind='340b-entity' AND id='facility:390174'")
    .run(body({ ...entity, contract_pharmacies: excluded }));
  sql.prepare("INSERT INTO commons_entity_items (generation,kind,id,collection,key,body) VALUES (2,'340b-entity','facility:390174','contract-pharmacies',?,?)")
    .run("ended:x:rx", body({ pharmacy: "Example", status: "ended", dates_out_of_order: true }));
  const history = sectionOf((await view("subject=390174")).content, "network");
  assert.match(history, /dates out of order and are excluded/);
  assert.match(history, /Contracts, active first · 1 of 1/);
  assert.doesNotMatch(history, /No pharmacy contracts on record/);
});

test("a chosen hospital draws its own contract-pharmacy network", async t => {
  const { view } = fixture(t);
  for (const subject of ["facility:390174", "390174"]) {
    const c = (await view("subject=" + encodeURIComponent(subject))).content;
    const network = sectionOf(c, "network");
    assert.match(network, /Pharmacy contracts · Thomas Jefferson University Hospital/);
    assert.match(network, /aria-label="Active pharmacy contracts by month, Thomas Jefferson University Hospital"/);
    assert.match(network, /<strong>218<\/strong> active · <strong>123<\/strong> ended · <strong>1<\/strong> not yet started · 58 in Philadelphia, 75 outside the nine counties/);
    assert.match(network, /most in one month: <strong>30<\/strong> of 123 ended in Aug 2026/);
    assert.match(network, /class="viz-drop"/);
    assert.match(network, /Pennsylvania CVS Pharmacy/);
    assert.match(network, /Active contracts by pharmacy county/);
    assert.match(network, /CSV · first 50/);
    assert.match(network, /first 50 of 342 records/);
    assert.match(network, /Browse the paged JSON/);
    assert.match(network, /href="\/discover\/data\?view=hospital&amp;id=facility:390174">Hospital profile/);
    assert.match(network, /contract-pharmacies\?format=csv/);
    assert.doesNotMatch(c, /Pat Contact|555-0100/);
  }
  const unknown = await view("subject=facility:999999");
  assert.equal(unknown.status, 200);
  assert.match(sectionOf(unknown.content, "network"), /No 340B covered entity has this identifier/);
  assert.equal((await view("subject=" + encodeURIComponent("<script>"))).status, 400);
});

const ceilingLine = "Hospital files show posted negotiated rates. They cannot tell us what anyone paid or reveal 340B ceiling prices.";
const rowsOf = (part: string) => [...part.matchAll(/<g class="viz-row"[^>]*data-tip="([^"]*)"/g)].map((m) => m[1]!);

test("B4 draws 340B and other price files for the top 8 drugs with negotiated rates", async t => {
  const { view, drugReads } = fixture(t);
  const c = (await view()).content;
  const b4 = sectionOf(c, "drug-prices");
  assert.match(b4, /Drug prices and the 340B line<span class="section-scope">Negotiated ÷ Part B limit · median per file/);
  // It sits after the DSH strip and before the audits.
  assert.ok(c.indexOf('id="dsh"') < c.indexOf('id="drug-prices"') && c.indexOf('id="drug-prices"') < c.indexOf('id="audits"'));
  // Rug strips on 0.5–2×: one labelled SVG, one focusable row per drug in Part B rank order, a legend above.
  assert.match(b4, /<figure class="viz viz-rugs"><ul class="viz-legend rl-legend">.*340B files.*Other files.*Median<\/li><\/ul>/s);
  assert.match(b4, /<svg viewBox="0 0 680 \d+" role="group" aria-label="Median negotiated rate per hospital price file ÷ Medicare limit: files of participating 340B hospitals against other files">/);
  const rows = rowsOf(b4);
  assert.deepEqual(rows.map((r) => r.split("\n")[0]), ["Keytruda J9271", "Darzalex Faspro J9144", "Prolia J0897", "Eylea J0178", "Opdivo J9299", "Vabysmo J2777", "Orencia J0129", "Imfinzi J9173"]);
  assert.doesNotMatch(b4, /Membrane graft|Entyvio/);
  for (const tick of ["0.5×", "1×", "2×"]) assert.ok(b4.includes(`>${tick}</text>`), tick);
  assert.match(b4, />ASP −22\.5%<\/text>/);
  // Each rug holds its files; both medians are printed at the right (the 340B one first, the other muted).
  const keytruda = b4.slice(b4.indexOf("Keytruda J9271"), b4.indexOf("</g>", b4.indexOf('class="viz-value is-muted"', b4.indexOf("Keytruda J9271"))));
  assert.match(keytruda, /340B: 2 files, median 1\.06×, 0 below ASP −22\.5%, 0 above 2×/);
  assert.match(keytruda, /Other: 4 files, median 1\.02×/);
  assert.match(keytruda, /<text class="viz-value"[^>]*>1\.06×<\/text><text class="viz-value is-muted"[^>]*>1\.02×<\/text>/);
  assert.equal((keytruda.match(/<g class="viz-rug viz-rug-a"[^>]*>(.*?)<\/g>/)![1]!.match(/<line/g) ?? []).length, 2);
  assert.equal((keytruda.match(/<g class="viz-rug viz-rug-c"[^>]*>(.*?)<\/g>/)![1]!.match(/<line/g) ?? []).length, 4);
  assert.match(b4, /href="\/discover\/data\?view=drug-prices&amp;drug=J9271"/);
  // Self-pay, Medigap and TRICARE lines and gross charges never enter the drawn medians.
  assert.doesNotMatch(b4, /3\.50×|4\.10×/);
  // Caption: files below ASP −22.5% across the drugs drawn, naming the drug; files beyond 2× pinned at the edge.
  assert.match(b4, /<figcaption>Each tick shows one file’s median negotiated rate for one drug divided by its Part B limit\. Ticks below ASP −22\.5%: 1 of 48 \(Orencia\)\. Files beyond 0\.5–2× sit at the edge\.<\/figcaption>/);
  // The same figures as a table.
  assert.match(b4, /<details class="use-snippet p340b-table"><summary>Same data as a table<\/summary>/);
  assert.match(b4, /<th scope="row"><a href="[^"]*drug=J0129">Orencia<\/a><\/th><td>J0129<\/td><td class="num">2<\/td><td class="num">1\.04×<\/td><td class="num">4<\/td><td class="num">1\.04×<\/td><td class="num">1<\/td><td class="num">0<\/td>/);
  assert.match(b4, /Eylea<\/a><\/th><td>J0178<\/td><td class="num">2<\/td><td class="num">1\.95×<\/td><td class="num">4<\/td><td class="num">1\.15×<\/td><td class="num">0<\/td><td class="num">1<\/td>/);
  // The ledger line comes from the program_340b of each file; unmapped files would never read "no registration".
  assert.match(b4, /<p class="p340b-line"><strong>2<\/strong> of 6 price files with drug ratios map to participating 340B hospitals · 1 to ended registrations · 1 to registrations not yet started · 1 to none · 1 to hospitals outside the region<\/p>/);
  assert.equal(occurrences(b4, `<p class="caution-line">${ceilingLine}</p>`), 1);
  assert.match(b4, /drug-prices\?drugs=J9271,J9144,J0897,J0178,J9299,J2777,J0129,J9173&amp;format=csv">CSV/);
  // The Drug choices are the drugs with negotiated rates, from the overview row already read.
  const select = c.slice(c.indexOf('name="drug"'), c.indexOf("</select>", c.indexOf('name="drug"')));
  assert.match(select, /<option value="" selected>Top 8 drugs<\/option><option value="J9271">Keytruda · J9271<\/option>/);
  assert.match(select, /Entyvio · J3380/);
  assert.doesNotMatch(select, /Q4205/);
  assert.doesNotMatch(c, /555-0100|contact/i);
  // Row budget: release + overview row, then release + one keyed read of the 8 drug rows = 11 rows.
  assert.deepEqual(drugReads(), { statements: 3, rows: 10 });
});

test("B4 keeps posted rates while withholding an inapplicable or unverified ASP benchmark", async t => {
  const { view, sql } = fixture(t);
  const base = drugRow("J0129", 9, "Orencia");
  const awp = { quarter: "2026-01", payment_limit: "70", limit_basis: "awp" };
  const next = { quarter: "2026-04", payment_limit: "80", limit_basis: "asp" };
  const set = (limits: object[], files = base.files) => {
    sql.prepare("UPDATE drug_price_drugs SET body=? WHERE drug='J0129'").run(body({
      ...base, latest_limit: next, limits_by_quarter: limits, files,
    }));
  };
  const check = async (basis: string) => {
    const part = sectionOf((await view("drug=J0129")).content, "drug-prices");
    assert.ok(part.includes("J0129 (" + basis + " basis)"));
    assert.match(part, />Medicare limit<\/text>/);
    assert.match(part, /Other: 4 files, median 1\.04×, 0 above 2×/);
    assert.doesNotMatch(part, /ASP|Below 0\.7311×|viz-ref is-alt|what payers pay/);
  };
  set([awp, next]);
  await check("AWP");
  const together = sectionOf((await view()).content, "drug-prices");
  assert.match(together, /Ticks below ASP −22\.5%: 0 of 42\./);
  assert.doesNotMatch(rowsOf(together).find(s => s.startsWith("Orencia "))!, /below ASP/);
  assert.match(together, /J0129 \(AWP basis\).*?<td class="num">—<\/td>/s);
  // Neither a different quarter nor ambiguous, missing or unusable observations prove a basis.
  for (const limits of [[next], [awp, awp], [{ ...awp, limit_basis: "other" }], [{ ...awp, payment_limit: null }]]) {
    set(limits);
    await check("Unknown");
  }
  set([awp, next], base.files.map((f, i) => i ? f : { ...f, limit_quarter: next.quarter }));
  await check("Mixed");
  // Filter the files before deciding whether the resulting comparison has just one basis.
  const selected = sectionOf((await view("drug=J0129&county=42017")).content, "drug-prices");
  assert.match(selected, /J0129 \(AWP basis\)/);
});

test("the Drug filter narrows B4 to one drug and reads one drug row", async t => {
  const { view, drugReads } = fixture(t);
  for (const drug of ["J0129", "j0129"]) {
    const before = drugReads();
    const page = await view("drug=" + drug);
    assert.equal(page.status, 200);
    const b4 = sectionOf(page.content, "drug-prices");
    assert.equal(rowsOf(b4).length, 1);
    assert.match(b4, /Ticks below ASP −22\.5%: 1 of 6 \(Orencia\)/);
    assert.match(page.content, /<option value="J0129" selected>Orencia · J0129<\/option>/);
    const after = drugReads();
    assert.deepEqual({ statements: after.statements - before.statements, rows: after.rows - before.rows }, { statements: 3, rows: 3 });
  }
  // A drug in the list that is not in the top 8 is drawn when chosen.
  assert.deepEqual(rowsOf(sectionOf((await view("drug=J3380")).content, "drug-prices")).map((r) => r.split("\n")[0]), ["Entyvio J3380"]);
  // A drug with no negotiated rates: one line, no drug rows read.
  const before = drugReads();
  const none = sectionOf((await view("drug=Q4205")).content, "drug-prices");
  assert.match(none, /No price file reports negotiated rates for this drug\. <a href="\/discover\/data\?view=340b">Show the top drugs<\/a>/);
  assert.equal(occurrences(none, ceilingLine), 1);
  assert.equal(drugReads().rows - before.rows, 2);
  // The drug carries into the other links; a malformed code is refused.
  assert.match((await view("drug=J9271&county=42101")).content, /href="\/discover\/data\?view=340b&amp;county=34007&amp;drug=J9271"/);
  assert.equal((await view("drug=" + encodeURIComponent("J92<71"))).status, 400);
});

test("the County filter narrows B4's files and ledger line; health centers and grantees leave it out", async t => {
  const { view, drugReads } = fixture(t);
  const b4 = sectionOf((await view("county=42101")).content, "drug-prices");
  assert.match(b4, /median per file · Philadelphia County/);
  assert.match(b4, /340B: 2 files, median 1\.06×.*\nOther: 1 file, median 1\.10×/);
  assert.match(b4, /<strong>2<\/strong> of 3 price files with drug ratios in Philadelphia County, PA map to participating 340B hospitals · 1 to registrations not yet started<\/p>/);
  assert.match(b4, /Ticks below ASP −22\.5%: 0 of 24\./);
  const nj = sectionOf((await view("county=34005")).content, "drug-prices");
  assert.match(nj, /No price file in Burlington County, NJ reports negotiated rates for these drugs\./);
  // Covered entity = health centers and grantees: hospital price files do not apply, and nothing is read.
  const before = drugReads();
  const other = (await view("entity=other")).content;
  assert.equal(sectionOf(other, "drug-prices"), "");
  assert.doesNotMatch(other, /name="drug"/);
  assert.equal(occurrences(other, overview.caution[0]!), 1, "the data's ceiling-price caution returns to the top");
  assert.deepEqual(drugReads(), before);
});

test("without code-meanings page rows the page draws no B4 and reads only the release row", async t => {
  const { view, drugReads } = fixture(t, { drugs: false });
  const page = await view();
  assert.equal(page.status, 200);
  assert.equal(sectionOf(page.content, "drug-prices"), "");
  assert.doesNotMatch(page.content, /name="drug"/);
  assert.equal(occurrences(page.content, overview.caution[0]!), 1);
  assert.ok(!page.content.includes(ceilingLine));
  assert.deepEqual(drugReads(), { statements: 1, rows: 0 });
  // A generation staged before page rows (production's generation 2) has no drug-overview section: the release
  // row answers, and the 113 drug rows the old /drug-prices overview would read are never touched.
  const old = fixture(t, { pageRows: false });
  const before = await old.view();
  assert.equal(sectionOf(before.content, "drug-prices"), "");
  assert.deepEqual(old.drugReads(), { statements: 1, rows: 1 });
});

test("before the unified layer or its 340B row is loaded, the page is one short line", async t => {
  for (const options of [{ loaded: false }, { overview: false }]) {
    const { view } = fixture(t, options);
    const page = await view();
    assert.equal(page.status, 503);
    assert.match(page.content, /340B data is not loaded right now/);
    assert.doesNotMatch(page.content, /figure-band|<svg class="viz|<form/);
  }
});

test("the real staged unified tables render, and the page shows what the loader computed", { timeout: 120_000 }, async t => {
  let python = true;
  try { execFileSync("python3", ["--version"], { stdio: "ignore" }); } catch { python = false; }
  if (!python) return t.skip("python3 is not available");
  const dir = mkdtempSync(join(tmpdir(), "p340b-view-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync("python3", ["-B", "ops/commons_unified_d1.py", join(dir, "stage"), "--generation", "1", "--loaded", "2026-12-16"], { stdio: "ignore" });
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  const receipt = JSON.parse(readFileSync(join(dir, "stage", "receipt.json"), "utf8")) as { order: string[] };
  for (const file of receipt.order) if (file !== "prune.sql") sql.exec(readFileSync(join(dir, "stage", file), "utf8"));
  const stored = JSON.parse((sql.prepare("SELECT body FROM commons_entities WHERE generation=1 AND kind='340b' AND id=''").get() as { body: string }).body);
  const { view } = database(sql);
  const page = await view();
  assert.equal(page.status, 200);
  const c = page.content;
  const fmt = (v: number) => v.toLocaleString("en-US");
  const bandHtml = c.slice(c.indexOf("figure-band"), c.indexOf("</dl>"));
  assert.ok(bandHtml.includes(`<strong>${fmt(stored.band.participating)}</strong>`), "participating");
  assert.ok(bandHtml.includes(`<strong>${fmt(stored.band.contracts_active)}</strong>`), "active contracts");
  assert.ok(bandHtml.includes(`<strong>${fmt(stored.audits.count)}</strong>`), "audits");
  for (const section of ["counties", "by-year", "network", "dsh", "audits", "disclosures"]) assert.notEqual(sectionOf(c, section), "", section);
  for (const caution of stored.caution as string[]) assert.equal(occurrences(c, caution.replaceAll("'", "&#39;")), 1, caution);
  assert.doesNotMatch(c, /phone|authorizing official|contact name/i);
  const first = (stored.hospitals as { id: string; county_fips: string }[])[0]!;
  const one = await view(`subject=${encodeURIComponent(first.id)}&county=${first.county_fips}`);
  assert.equal(one.status, 200);
  assert.match(sectionOf(one.content, "network"), /Pharmacy contracts · /);
  assert.equal(sectionOf(c, "drug-prices"), "", "no B4 before code meanings are loaded");

  // B4 from the real staged code-meanings generation (page rows): the top 8 drugs with negotiated rates, with
  // the 340B split and ledger line re-derived here from the stored rows.
  execFileSync("python3", ["-B", "ops/code_meanings_d1.py", join(dir, "cm"), "--generation", "3", "--loaded", "2026-12-16"], { stdio: "ignore" });
  const cm = JSON.parse(readFileSync(join(dir, "cm", "receipt.json"), "utf8")) as { order: string[] };
  for (const file of cm.order) if (file !== "prune.sql") sql.exec(readFileSync(join(dir, "cm", file), "utf8"));
  // The 647-drug overview is a compressed page: the head row plus its ~page part rows, joined and unzipped here.
  const head = JSON.parse((sql.prepare("SELECT body FROM code_meaning_context WHERE generation=3 AND section='drug-overview' AND collection='' AND key=''").get() as { body: string }).body) as { gzip_page: string };
  const parts = (sql.prepare("SELECT body FROM code_meaning_context WHERE generation=3 AND section='drug-overview' AND collection='~page::' ORDER BY key").all() as { body: string }[]).map((r) => (JSON.parse(r.body) as { gzip_page: string }).gzip_page);
  const ov = JSON.parse(gunzipSync(Buffer.from([head.gzip_page, ...parts].join(""), "base64")).toString("utf8"));
  const col = (name: string) => (ov.drugs.columns as string[]).indexOf(name);
  const withRates = (ov.drugs.rows as unknown[][]).filter((r) => r[col("neg_median")] !== null).sort((p, q) => (p[col("rank")] as number) - (q[col("rank")] as number));
  const top = withRates.slice(0, 8).map((r) => r[col("code")] as string);
  const { view: view2, drugReads } = database(sql);
  const drawn = (await view2()).content;
  const b4 = sectionOf(drawn, "drug-prices");
  assert.deepEqual(rowsOf(b4).map((r) => r.split("\n")[0]!.split(" ").at(-1)), top);
  let below = 0, files = 0;
  for (const code of top) {
    const d = JSON.parse((sql.prepare("SELECT body FROM drug_price_drugs WHERE generation=3 AND drug=?").get(code) as { body: string }).body);
    const at = (d.kind_columns as string[]).indexOf("median_of_line_medians");
    const values = (d.files as { kinds: Record<string, unknown[]> }[]).map((f) => Number(f.kinds.negotiated?.[at])).filter((v) => v > 0);
    files += values.length;
    below += values.filter((v) => v < 0.7311).length;
  }
  assert.match(b4, new RegExp(`Ticks below ASP −22\\.5%: ${below} of ${files.toLocaleString("en-US")}[ .]`));
  const statuses = (ov.files as { program_340b: string }[]).map((f) => f.program_340b);
  assert.match(b4, new RegExp(`<strong>${statuses.filter((s) => s === "participating").length}</strong> of ${statuses.length} price files with drug ratios map to participating 340B hospitals`));
  assert.equal(occurrences(drawn, ceilingLine), 1);
  for (const caution of stored.caution as string[]) assert.equal(occurrences(drawn, caution.replaceAll("'", "&#39;")), /ceiling prices/.test(caution) ? 0 : 1, caution);
  assert.equal((drawn.match(/<select name="drug">[\s\S]*?<\/select>/)![0].match(/<option/g) ?? []).length, withRates.length + 1);
  assert.doesNotMatch(b4, /phone|street|contact/i);
  // The 647-drug overview is one compressed page row (medians below three publishers are stored as nulls, which keeps it
  // within one row): the overview row, the release row, and the 8 drug rows.
  assert.deepEqual(drugReads(), { statements: 4, rows: 11 });
  // The flag covers both vaccine and blood-product limits. Neither gets an ASP threshold.
  for (const code of ["90662", "P9047"]) {
    const actual = sectionOf((await view2("drug=" + code)).content, "drug-prices");
    assert.match(actual, /AWP means average wholesale price/);
    assert.ok(actual.includes(code + " (AWP basis)"));
    assert.match(actual, /class="viz-rug viz-rug-a"/);
    assert.doesNotMatch(actual, /ASP|Below 0\.7311×|viz-ref is-alt/);
  }
});
