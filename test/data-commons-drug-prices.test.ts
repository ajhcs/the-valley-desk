import filingIndex from "../scripts/filing-index/release.json";
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { codePanelPage, drugPricesPage, insurerOf, payerLabel } from "../src/data/commons-drug-prices";
import { hospitalNavigation } from "../src/data/commons-hospital-nav";
import worker from "../worker.js";

// Page rows in the shapes ops/code_meanings_d1.py stages them (release about.page_rows = 1), read
// through the real /drug-prices and /codes routes from an in-memory copy of the data migrations.

const body = (value: unknown) => JSON.stringify(value);
const origin = "https://thevalleydesk.org";
const kindColumns = ["lines", "amounts", "min_ratio", "median_of_line_medians", "max_ratio"];
const fileA = "326315ccc4170fef", fileB = "bbbbbbbbbbbbbbbb", fileC = "cccccccccccccccc", fileD = "dddddddddddddddd";
const quarters = ["2025-01", "2025-04", "2025-07", "2025-10", "2026-01", "2026-04", "2026-07", "2026-10", "2027-01"];
const rollup = (lines: number, min: string, median: string, max: string) => [lines, lines * 2, min, median, max];

test("preserve the VA payer ID and keep embassy patients separate from UnitedHealthcare", () => {
  const va = insurerOf("UnitedHealthcare", "VACCN");
  assert.match(payerLabel("UnitedHealthcare", "VACCN", va), /\bVACCN\b/);
  const name = "PGM - Embassy of the United Emirates/IPC";
  const embassy = insurerOf(name, name);
  assert.notEqual(embassy?.name, "UnitedHealthcare");
  assert.match(payerLabel(name, name, embassy), /Embassy of the United Emirates/);
});

function rows() {
  const head = (file: string, name: string, extra: Record<string, unknown> = {}) => ({ file, name, display_name: name, publisher: "Health", updated: "2026-11-25",
    ccn: "390203", county_fips: file === fileA ? "42017" : "42101", in_region: true, convention: "stated", program_340b: "none", ...extra });
  const shared = { negotiated: rollup(4, "0.9000", "1.1000", "1.4000"), negotiated_other: rollup(2, "1.0000", "1.2000", "1.4000"), negotiated_medicare: rollup(2, "0.9000", "1.0000", "1.1000") };
  const j9271 = { code: "J9271", rank: 1, brand: "Keytruda", generic: "Pembrolizumab", awp: false, system: "HCPCS", descriptor: "Injection, pembrolizumab, 1 mg",
    rbcs: { id: "RH002N", category: "Treatment" }, in_price_files: { files: 53, rows: 2454 }, in_effect_quarters: quarters.slice(1),
    latest_limit: { quarter: "2027-01", payment_limit: "61.536", dosage: "1 MG", limit_basis: "asp" },
    limits_by_quarter: quarters.map((quarter, i) => ({ quarter, payment_limit: i === 0 ? null : (57.6 + i * 0.5).toFixed(3), dosage: "1 MG", limit_basis: "asp" })),
    coinsurance: { quarter: "2027-01", per_unit: "12.307", pct: "20.000", deductible: "292", deductible_applies: true, dosage: "1 MG" },
    coinsurance_by_quarter: [{ quarter: "2026-10", per_unit: "12.220", pct: "20.000", deductible: "283", deductible_applies: true, dosage: "1 MG" },
      { quarter: "2027-01", per_unit: "12.307", pct: "20.000", deductible: "292", deductible_applies: true, dosage: "1 MG" }],
    ndcs: [{ ndc: "00006302602", files: 30, pkg_qty: "1", pkg_size: "4", bill_units_pkg: "100" }],
    regional: { negotiated: { median_ratio: "1.0456", publishers: 14 } }, kind_columns: kindColumns,
    files: [
      { ...head(fileA, "Doylestown Hospital"), estimated_cost_ratio: "0.6521", kinds: { negotiated: rollup(23, "0.9581", "1.0399", "2.6116"),
        negotiated_other: rollup(13, "0.9581", "1.0501", "2.6116"), negotiated_medicare: rollup(10, "1.0000", "1.0200", "1.0799"),
        cash: rollup(1, "3.5484", "3.5484", "3.5484"), gross: rollup(1, "3.5484", "3.5484", "3.5484"), negotiated_self_pay: rollup(1, "3.5484", "3.5484", "3.5484") } },
      { ...head(fileB, "Capital Health"), ccn: "310044", estimated_cost_ratio: null, kinds: shared },
      { ...head(fileC, "Capital Health"), ccn: "310092", estimated_cost_ratio: null, kinds: shared },
      { ...head(fileD, "Kindred Hospital"), estimated_cost_ratio: null, kinds: { negotiated: rollup(1, "0.9000", "0.9000", "0.9000"), negotiated_medicaid: rollup(1, "0.9000", "0.9000", "0.9000") } },
    ] };
  // A CPT vaccine: the row carries a descriptor field here only to prove the page never prints one.
  const v90662 = { code: "90662", rank: 25, brand: "Fluzone High-Dose", awp: true, system: "CPT", descriptor: "LICENSED CPT TEXT", kind_columns: kindColumns,
    latest_limit: { quarter: "2027-01", payment_limit: "80.123", dosage: "0.5 ML", limit_basis: "awp" }, limits_by_quarter: [], in_effect_quarters: [],
    files: [{ ...head(fileA, "Doylestown Hospital"), estimated_cost_ratio: null, kinds: { negotiated: rollup(2, "0.9000", "0.9500", "1.0000"), negotiated_other: rollup(2, "0.9000", "0.9500", "1.0000") } }] };
  const overview = { about: "Overview", quarters,
    figures: { drugs: 113, spending_share: "0.8683", drugs_with_negotiated: 95, drugs_with_ratio: 95, negotiated_median_drug: "1.0408", negotiated_below_1: ["91320", "90662", "90653"],
      files: 75, files_with_ratios: 58, payer_lines: 146750, limit_index: { quarters, index: ["1.0000", "1.0000", "1.0158", "1.0154", "1.0289", "1.0305", "1.0469", "1.0464", "1.0638"], drugs: 94, change: "0.0638" } },
    estimated_cost: { label: "ESTIMATE. Not an acquisition cost.", hospitals: 43, drug_ccr_median: "0.207608", drug_ccr_min: "0.063469", drug_ccr_max: "0.514121", drugs: 95, drugs_below_1: 50, median: "0.9654" },
    drugs: { columns: ["rank", "code", "brand", "awp", "neg_min", "neg_median", "neg_max", "neg_publishers", "commercial_median", "medicare_median", "cash_median", "gross_median", "cost_min", "cost_median", "cost_max", "cost_hospitals"],
      rows: [[1, "J9271", "Keytruda", false, "0.8660", "1.0456", "2.4160", 14, "1.1970", "1.0240", "3.9695", "4.3494", "0.4031", "0.9561", "3.0910", 27],
        [7, "Q4205", "Membrane graft", false, null, null, null, null, null, null, null, null, null, null, null, null],
        [25, "90662", "Fluzone High-Dose", true, "0.8000", "0.9500", "1.2000", 9, "0.9600", null, "1.5000", "2.0000", null, null, null, null]] },
    county_columns: ["median", "publishers"], by_county: { "42017": { name: "Bucks", state: "PA", files: 2, negotiated: { J9271: ["1.0399", 1] } } },
    files: [{ file: fileA, display_name: "Doylestown Hospital", ccn: "390203", county_fips: "42017", program_340b: "none" }] };
  const filePage = { ...head(fileA, "Doylestown Hospital"), ccn_basis: "name_address", convention: { decision: "stated", drugs_tested: 42 },
    drug_ccr: { value: "0.183780", fiscal_year_end: "2025-06-30" }, quality: { stars: 4, op_35_adm: { rate_per_100: 9.5, compared_to_national: "no_different", national_rate_per_100: 10.7 } },
    estimated_cost: { label: "ESTIMATE. Not an acquisition cost.", drugs: 84, drugs_below_1: 63, median: "0.6895" }, estimated_cost_reason: null,
    program_340b: { status: "unmapped", entity_id: null, sites: { participating: 0, ended: 0, future: 0, total: 0 }, dsh_pct: null },
    kind_columns: kindColumns, drugs: [
      { drug: "J9271", rank: 1, brand: "Keytruda", awp: false, estimated_cost_ratio: "0.6521", kinds: j9271.files[0]!.kinds },
      { drug: "90662", rank: 25, brand: "Fluzone High-Dose", awp: true, estimated_cost_ratio: null, kinds: v90662.files[0]!.kinds }] };
  return { j9271, v90662, overview, filePage };
}

function fixture(t: test.TestContext, pages = true) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  const insert = (table: string, columns: string, ...values: unknown[]) =>
    sql.prepare(`INSERT INTO ${table}(${columns}) VALUES(${values.map(() => "?").join(",")})`).run(...values as never[]);
  const page = rows();
  insert("drug_price_drugs", "generation,drug,rank,body", 1, "J9271", 1, body(pages ? page.j9271 : { code: "J9271", rank: 1 }));
  insert("drug_price_drugs", "generation,drug,rank,body", 1, "90662", 25, body(pages ? page.v90662 : { code: "90662", rank: 25 }));
  if (pages) {
    insert("code_meaning_context", "generation,section,collection,key,body", 1, "drug-overview", "", "", body(page.overview));
    insert("code_meaning_context", "generation,section,collection,key,body", 1, "price-file", "files", fileA, body(page.filePage));
  }
  insert("drug_price_files", "generation,drug,file,body", 1, "J9271", fileA, body({ drug: "J9271", file: fileA, brand: "Keytruda", display_name: "Doylestown Hospital",
    estimated_cost_ratio: "0.6521", latest_limit: { quarter: "2027-01", payment_limit: "61.536", dosage: "1 MG", limit_basis: "asp" },
    kinds: { cash: { lines: 1 }, gross: { lines: 1 }, negotiated: { lines: 3 }, negotiated_other: { lines: 1 }, negotiated_medicare: { lines: 1 }, negotiated_self_pay: { lines: 1 } } }));
  const lines = [
    { kind: "cash", payer: null, plan: null, plan_group: null, amounts: 6, median_ratio: "3.5484", min_ratio: "3.5484", max_ratio: "3.5484" },
    { kind: "gross", payer: null, plan: null, plan_group: null, amounts: 6, median_ratio: "3.5484", min_ratio: "3.5484", max_ratio: "3.5484" },
    { kind: "negotiated", payer: "AETNA", plan: "AETNA", plan_group: "commercial_other", plan_type: "other", amounts: 2, median_ratio: "2.6116", min_ratio: "2.0000", max_ratio: "2.9000" },
    { kind: "negotiated", payer: "Humana", plan: "Humana Medicare", plan_group: "medicare", plan_type: "medicare", amounts: 4, median_ratio: "1.0000", min_ratio: "1.0000", max_ratio: "1.0000" },
    { kind: "negotiated", payer: "SELF-PAY", plan: "SELF-PAY", plan_group: "self_pay_supplemental", plan_type: "self_pay", amounts: 4, median_ratio: "3.5484", min_ratio: "3.5484", max_ratio: "3.5484" },
  ];
  lines.forEach((line, seq) => insert("drug_price_lines", "generation,drug,file,seq,body", 1, "J9271", fileA, seq, body({ seq, ...line })));
  insert("code_meanings", "generation,system,code,body", 1, "CPT", "96413", body({ added: "2006-01-01", ended: null, files: 55, occurrence_rows: 2445,
    reported_as: { CPT: 50, HCPCS: 5 }, rbcs: { id: "RH012N", category: "Treatment", subcategory: "Chemotherapy" }, descriptor: "LICENSED CPT TEXT", description: "LICENSED CPT TEXT" }));
  insert("code_meanings", "generation,system,code,body", 1, "HCPCS", "J9271", body({ descriptor: "Injection, pembrolizumab, 1 mg", files: 53, occurrence_rows: 2454,
    reported_as: { HCPCS: 51, CPT: 3 }, in_effect_quarters: quarters, asp_payment_limits: Object.fromEntries(quarters.map((q, i) => [q, { dosage: "1 MG", limit: (57.603 + i * 0.5).toFixed(3) }])) }));
  insert("code_meanings", "generation,system,code,body", 1, "RC", "0250", body({ files: 70, label: "Pharmacy", label_source: "The Valley Desk", description: "LICENSED NUBC TEXT" }));
  insert("code_meaning_release", "id,generation,revision,loaded,about", 1, 1, "f".repeat(64), "2026-12-16", body({ references: {}, rule: {}, band: ["0.25", "40"],
    systems: ["CPT", "HCPCS", "RC", "NDC"], ...(pages ? { page_rows: 1, bands: { default: ["0.25", "40"], gross: ["0.8", "40"] } } : {}) }));
  let read = 0, statements = 0;
  const db = { prepare(text: string) {
    const all = async <T>(...args: unknown[]) => {
      statements++;
      const results = sql.prepare(text).all(...args as never[]) as T[];
      read += results.length;
      return { results };
    };
    return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
  } };
  const view = async (query: string, now = new Date("2026-12-23T12:00:00Z")) => {
    read = 0;
    statements = 0;
    const result = await drugPricesPage(db as never, new URLSearchParams(query), origin, now);
    return { ...result, rows: read, statements };
  };
  const codes = async (query: string) => {
    read = 0;
    statements = 0;
    const result = await codePanelPage(db as never, new URLSearchParams(query), origin);
    return { ...result, rows: read, statements };
  };
  return { db, view, codes, sql };
}

const filterNames = (content: string) => [...content.matchAll(/<select name="([a-z]+)"/g)].map((m) => m[1]);
const assertFilterRow = (content: string, names = ["drug", "file", "plan", "amounts", "county", "order"]) => {
  assert.equal((content.match(/<form class="rr-form is-row"/g) ?? []).length, 1);
  assert.deepEqual(filterNames(content), names);
  assert.equal((content.match(/<button/g) ?? []).length, 1);
  assert.match(content, /<button class="button primary" type="submit">(?:Apply|Search)<\/button><\/form>/);
};
const noHex = (content: string) => assert.doesNotMatch(content.replace(/&#x?[0-9a-f]+;/gi, ""), /#[0-9a-f]{3,8}\b/i);

test("D1 draws the figure band and the drug ledger from the overview row", async (t) => {
  const { view } = fixture(t);
  const page = await view("view=drug-prices");
  assert.equal(page.status, 200);
  assert.equal(page.rows, 1);
  assertFilterRow(page.content);
  assert.match(page.content, /<h1 class="drug-title">Hospital drug prices<\/h1>/);
  assert.match(page.content, /<dl class="figure-band is-traced">/);
  assert.match(page.content, /Negotiated median vs\. Medicare<\/dt><dd><span class="band-figure"><strong>1\.04×<\/strong>/);
  assert.match(page.content, /3 of 95 drugs below 1×/);
  assert.match(page.content, /<strong>\+6\.4%<\/strong><svg class="viz-spark"/);
  assert.match(page.content, /Since Jan 2025/);
  assert.match(page.content, /95 of 113<\/strong>.*87% of 2024 Part B drug spending/s);
  assert.match(page.content, /58 of 75<\/strong>.*146,750 price lines including gross charges and cash prices/s);
  // Rows: rank, name linked to D2, code; the range, median dot, cash ring and gross diamond; the value column.
  assert.match(page.content, /<span class="rl-rank">1<\/span><a href="\/discover\/data\?view=drug-prices&amp;drug=J9271">Keytruda<\/a><span class="rl-code">J9271<\/span>/);
  assert.match(page.content, /<i class="rl-range"[^>]*><\/i><b class="rl-m rl-gross"[^>]*><\/b><b class="rl-m rl-cash"[^>]*><\/b><b class="rl-m rl-neg"/);
  assert.match(page.content, /<span class="rl-value">1\.05×<\/span>/);
  // A drug with no amount in band keeps its place, with "—" as the value.
  assert.match(page.content, /Membrane graft or membrane wrap<\/a>.*?<span class="rl-empty">No comparable price<\/span><\/span><span class="rl-value">—<\/span>/s);
  // AWP-based limits: the tag, the class that drops the ASP rules, and the caution.
  assert.match(page.content, /<li class="is-awp"[^>]*><span class="rl-name">.*?<b class="rl-awp">AWP<\/b> 90662/s);
  assert.match(page.content, /<p class="caution-line">AWP means average wholesale price\. The ASP lines do not apply to AWP limits\.<\/p>/);
  assert.match(page.content, /<figcaption><details class="methods"><summary>Methods<\/summary><p>Each amount per HCPCS billing unit ÷ Medicare&#39;s Part B limit for its quarter\. Charges, cash prices and negotiated rates are separate marks, never added together\. To screen for possible unit errors, we include gross charges from 0\.8–40× and other amounts from 0\.25–40×/);
  assert.match(page.content, /<p class="caution-line">A listed rate is what the hospital’s file posts, not what anyone paid or a patient owes, and a ratio is not an acquisition cost\.<\/p>/);
  assert.match(page.content, /<details class="use-snippet"><summary>Same data as a table<\/summary>/);
  assert.match(page.content, /3 drugs<\/strong><span>Ordered by 2024 Medicare Part B spending/);
  assert.match(page.content, /<a href="\/api\/data\/v1\/drug-prices\?format=csv">CSV<\/a>/);
  assert.match(page.content, /How prices are calculated/);
  noHex(page.content);
  // Options come from the overview row: drugs and the file index.
  assert.match(page.content, /<option value="J9271">Keytruda \(J9271\)<\/option>/);
  assert.match(page.content, /<option value="326315ccc4170fef">Doylestown Hospital<\/option>/);
});

test("D1 orders by median with missing values last, filters by plan type and county", async (t) => {
  const { view } = fixture(t);
  const median = (await view("view=drug-prices&order=median")).content;
  // Fewer than 30 drugs: no "All n drugs" footer.
  assert.doesNotMatch(median, /rl-more/);
  const order = [...median.matchAll(/<span class="rl-code">(?:<b class="rl-awp">AWP<\/b> )?([A-Z0-9]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(order, ["90662", "J9271", "Q4205"]);
  const medicare = (await view("view=drug-prices&plan=medicare")).content;
  assert.match(medicare, /Medicare plans median/);
  assert.match(medicare, /<b class="rl-m rl-medicare"/);
  // No Medicare-plan median for the vaccine: "—", never another plan's figure.
  assert.match(medicare, /Fluzone High-Dose<\/a>.*?<span class="rl-value">—<\/span>/s);
  assert.doesNotMatch(medicare, /<i class="rl-range"/);
  const county = await view("view=drug-prices&county=Bucks");
  assert.equal(county.rows, 1);
  assert.match(county.content, /Bucks median/);
  // D135: one publisher in the county: the count stays, the median goes.
  assert.match(county.content, /<span class="rl-value">1 name<\/span>/);
  assert.doesNotMatch(county.content, /1 (?:publisher )?name <small>1<\/small>/);
  assert.match(county.content, /<span class="rl-strip"><span class="rl-empty">Fewer than 3 publisher names/);
  assert.match(county.content, />Withheld<\/td><td[^>]*>1<\/td>/);
  assert.doesNotMatch(county.content, /1\.04× <small>1<\/small>/);
  assert.match(county.content, /No negotiated line in this county/);
});

test("the drug directory searches names and codes in the release and links to all matches", async t => {
  const { view, sql } = fixture(t);
  const search = await view("view=drug-prices&q=keytru+j9271");
  assert.equal(search.status, 200);
  assert.equal(search.rows, 1);
  assert.match(search.content, /1 drug matching “keytru j9271”/);
  const matches = search.content.match(/<ul class="drug-matches"[\s\S]*?<\/ul>/)?.[0];
  assert.match(matches ?? "", /drug=J9271">Keytruda/);
  assert.doesNotMatch(matches ?? "", /Fluzone/);
  assert.match(search.content, /Clear search/);
  const byUse = await view("view=drug-prices&q=melanoma");
  assert.match(byUse.content, /1 drug matching “melanoma”/);
  assert.match(byUse.content, /Treatment of melanoma that cannot be removed surgically or has spread/);
  assert.match(byUse.content, /dailymed\.nlm\.nih\.gov.*?FDA labeling via NLM DailyMed/);
  assert.match((await view(`view=drug-prices&file=${fileA}&q=fluzone`)).content, /1 drug matching “fluzone”/);
  assert.match((await view("view=drug-prices&q=unknown-drug")).content, /0 drugs matching “unknown-drug”/);
  assert.equal((await view("view=drug-prices&q=" + "a".repeat(161))).status, 400);
  assert.doesNotMatch((await view("view=drug-prices&q=%3Cscript%3E")).content, /<script>/);

  const overview = rows().overview;
  for (let i = 1; i <= 645; i++) overview.drugs.rows.push([i + 25, `J${7000 + i}`, `Drug ${i}`]);
  sql.prepare("UPDATE code_meaning_context SET body=? WHERE section='drug-overview'").run(body(overview));
  const partial = await view("view=drug-prices");
  assert.equal((partial.content.match(/<span class="rl-code">/g) ?? []).length, 30);
  assert.match(partial.content, /rows=all#drugs">Show all 648 drugs/);
  const all = await view("view=drug-prices&rows=all");
  assert.equal(all.rows, 1);
  const directory = all.content.match(/<ul class="drug-matches"[\s\S]*?<\/ul>/)?.[0];
  assert.equal((directory?.match(/<li>/g) ?? []).length, 648);
  assert.match(directory ?? "", /drug=J7645">Drug 645/);
  assert.equal((all.content.match(/<span class="rl-code">/g) ?? []).length, 30);
});

test("D5 is the overview with Amounts = Estimated cost: grey marks, the estimate caption, no extra rows", async (t) => {
  const { view } = fixture(t);
  const page = await view("view=drug-prices&amounts=cost");
  assert.equal(page.rows, 1);
  assert.match(page.content, /<span class="rl-axisname">Estimated cost ÷ Medicare limit<\/span>/);
  assert.match(page.content, /<i class="rl-range is-cost"[^>]*><\/i><b class="rl-m rl-cost"/);
  assert.doesNotMatch(page.content, /<b class="rl-m rl-(neg|cash|gross)"/);
  assert.match(page.content, /<figcaption><details class="methods"><summary>Methods<\/summary><p>ESTIMATE\. Not an acquisition cost\./);
  assert.match(page.content, /<span class="rl-value">0\.96× <small>27<\/small><\/span>/);
  assert.match(page.content, /Drug cost-to-charge, <b>43<\/b> hospitals: median <b>0\.208<\/b> \(0\.063–0\.514\)/);
  assert.match(page.content, /1 drug with an estimate/);
});

test("D2 reads one drug row: code panel head, distinct links for identical ratios, commercial median with missing last", async (t) => {
  const { view } = fixture(t);
  const page = await view("view=drug-prices&drug=j9271");
  assert.equal(page.status, 200);
  assert.equal(page.rows, 1);
  assertFilterRow(page.content);
  assert.match(page.content, /<p class="record-kind"><a href="\/discover\/data\?view=drug-prices">All drugs<\/a><\/p>\s*<h1 class="drug-title">Keytruda <span>J9271<\/span><\/h1>/);
  assert.match(page.content, /<dl class="figure-band code-columns">/);
  assert.match(page.content, /<svg class="viz-strip viz-quarters"/);
  assert.match(page.content, /Injection, pembrolizumab, 1 mg<\/span><span>Treatment \(RH002N\)/);
  assert.match(page.content, /Medicare limit per 1 mg<\/dt><dd><span class="band-figure"><strong>\$61\.10<\/strong>/);
  // The limit in force today, with the next published one named beside it, and that same quarter's coinsurance.
  assert.match(page.content, /ASP \+ 6%, in force since Oct 2026<\/span><span>\$61\.60 from Jan 2027/);
  assert.match(page.content, /<strong>\$12\.22<\/strong><\/span><span>per 1 mg, 20% of the limit after the \$283 deductible/);
  const january = (await view("view=drug-prices&drug=J9271", new Date("2027-01-01T00:00:00Z"))).content;
  assert.match(january, /<strong>\$61\.60<\/strong>/);
  assert.match(january, /in force since Jan 2027/);
  assert.match(january, /<strong>\$12\.31<\/strong><\/span><span>per 1 mg, 20% of the limit after the \$292 deductible/);
  assert.doesNotMatch(page.content, /Medicare limit of —/);
  assert.match(page.content, /<b><a href="\/discover\/data\?view=codes&amp;system=NDC&amp;code=00006302602">00006-3026-02<\/a><\/b> 1 × 4, 100 billing units, 30 files/);
  assert.match(page.content, /system=HCPCS&amp;code=J9271">About HCPCS J9271/);
  assert.match(page.content, /Example uses from FDA labeling/);
  assert.match(page.content, /§ 1\.1 Melanoma\. Label dated <time datetime="2026-10-16">/);
  assert.match(page.content, /Negotiated median <b>1\.05×<\/b> across 14 publisher names/);
  // Both price files have identical rollups. Each CCN still opens its own payer lines.
  assert.match(page.content, /file=bbbbbbbbbbbbbbbb">Capital Health · CCN 310044<\/a>/);
  assert.match(page.content, /file=cccccccccccccccc">Capital Health · CCN 310092<\/a>/);
  assert.match(page.content, /4 hospital files/);
  const values = [...page.content.matchAll(/<span class="rl-value">([^<]*)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(values, ["1.05×", "1.20×", "1.20×", "—"]);
  assert.match(page.content, /Outside the pooled median: self-pay 1/);
  assert.match(page.content, /<b class="rl-m rl-cost"/);
  assert.match(page.content, /href="\/discover\/data\?view=drug-prices&amp;drug=J9271&amp;file=326315ccc4170fef"/);
  assert.match(page.content, /Coinsurance applies after the Part B deductible\./);
  noHex(page.content);
  const cost = (await view("view=drug-prices&drug=J9271&amounts=cost")).content;
  assert.match(cost, /No cost report mapped/);
  assert.doesNotMatch(cost, /<b class="rl-m rl-(neg|medicare|medicaid|cash|gross)"/);
  const county = (await view("view=drug-prices&drug=J9271&county=42017")).content;
  assert.match(county, /1 hospital file in Bucks County/);
});

test("one row per price list, with left-out amounts, units and hospitals outside the region stated", async (t) => {
  const { view, sql } = fixture(t);
  const drug = rows().j9271 as Record<string, any>;
  drug.files[1].price_list = drug.files[2].price_list = "samelist0001";
  drug.files[0].limit_quarter = "2026-10";
  drug.files[3].in_region = false;
  drug.files[3].convention = "ambiguous";
  drug.amounts = { compared: 1200, unit_not_independently_supported: 300, none_in_band: 40, no_payment_limit_in_quarter: 5, payment_limit_not_numeric: 5 };
  sql.prepare("UPDATE drug_price_drugs SET body=? WHERE drug='J9271'").run(body(drug));
  const page = (await view("view=drug-prices&drug=J9271")).content;
  assert.match(page, /3 hospital files, 2 different price lists/);
  assert.match(page, /Capital Health · CCN 310044, Capital Health · CCN 310092<\/a>/);
  assert.equal([...page.matchAll(/<span class="rl-value">/g)].length, 2);
  assert.match(page, /1,200 of 1,550 listed amounts compared/);
  assert.match(page, /Unit not confirmed<\/dt><dd>300<\/dd>/);
  assert.match(page, /No Medicare limit that quarter<\/dt><dd>10<\/dd>/);
  assert.match(page, /Medicare limit of Oct 2026/);
  assert.match(page, /Unit confirmed in <b>3<\/b> of 3 files/);
  assert.match(page, /Outside the nine counties, in no figure above: <a [^>]*>Kindred Hospital<\/a>/);
});

test("a drug that lost its Medicare limit shows its last one, dated", async (t) => {
  const { view, sql } = fixture(t);
  const drug = rows().j9271 as Record<string, any>;
  drug.limits_by_quarter = quarters.map((quarter) => ({ quarter, payment_limit: quarter <= "2025-10" ? "127.140" : null, dosage: "1 SQ CM", limit_basis: "asp" }));
  drug.files = [];
  sql.prepare("UPDATE drug_price_drugs SET body=? WHERE drug='J9271'").run(body(drug));
  const page = (await view("view=drug-prices&drug=J9271")).content;
  assert.match(page, /Last Medicare limit per 1 sq cm/);
  assert.match(page, /last limit, Oct 2025\. No limit now/);
  assert.match(page, /listed in 53 price files, but no amount could be compared with a Medicare limit/);
});

test("payer lines with no stated plan type have their own group", async (t) => {
  const { view, sql } = fixture(t);
  sql.prepare("INSERT INTO drug_price_lines(generation,drug,file,seq,body) VALUES(1,'J9271',?,9,?)").run(fileA, body({ seq: 9, kind: "negotiated", payer: "Plan 7",
    plan: "Plan 7", plan_group: "unknown", plan_type: "unknown", amounts: 1, median_ratio: "1.5000", min_ratio: "1.5000", max_ratio: "1.5000" }));
  const page = (await view(`view=drug-prices&drug=J9271&file=${fileA}`)).content;
  assert.match(page, /<p class="rl-group">Plan type not stated \(1\)<\/p>/);
  assert.match(page, /<b class="rl-m rl-unknown"><\/b><\/span>Plan type not stated/);
  assert.match(page, /<b class="rl-m rl-unknown" style="left:/);
});

test("a grouped line is not presented as a single named contract", async (t) => {
  const { view, sql } = fixture(t);
  sql.prepare("INSERT INTO drug_price_lines(generation,drug,file,seq,body) VALUES(1,'J9271',?,9,?)").run(fileA, body({
    seq: 9, kind: "negotiated", payer: "Aggregate of reported contracts", plan: "Commercial and other",
    plan_group: "commercial_other", plan_type: "other", amounts: 77, median_ratio: "1.50", min_ratio: "1.25", max_ratio: "2.20"
  }));
  const page = (await view(`view=drug-prices&drug=J9271&file=${fileA}`)).content;
  assert.match(page, /One negotiated row can combine many contracts/);
  assert.match(page, /Payer and plan or group/);
  assert.match(page, /77 amounts/);
  assert.doesNotMatch(page, /One row per payer and plan/);
});

test("a CPT drug never shows a descriptor", async (t) => {
  const { view } = fixture(t);
  const page = await view("view=drug-prices&drug=90662");
  assert.equal(page.status, 200);
  assert.doesNotMatch(page.content, /LICENSED CPT TEXT/);
  assert.match(page.content, /Not published: AMA licence/);
  assert.match(page.content, /<h1 class="drug-title">Fluzone High-Dose <span>AWP 90662<\/span>/);
  assert.match(page.content, /AWP-based limit, from Jan 2027/);
  // One file: the counts stand alone, with no median claim.
  assert.match(page.content, /Negotiated rate from 1 publisher name: fewer than 3, so no median/);
  assert.doesNotMatch(page.content, /Negotiated median <b>/);
});

test("D3 reads one price-file row: ledger lines, 340B status from the mapping, drugs in rank order", async (t) => {
  const { view } = fixture(t);
  const page = await view(`view=drug-prices&file=${fileA}`);
  assert.equal(page.rows, 1);
  assertFilterRow(page.content, ["drug", "file", "plan", "amounts", "order"]);
  assert.match(page.content, /<h1>Doylestown Hospital<\/h1>/);
  assert.match(page.content, /Unit: <b>Confirmed: the stated quantity<\/b> \(42 drugs tested\)/);
  assert.match(page.content, /Drug cost-to-charge <b>0\.184<\/b> \(FY 2025\)/);
  assert.match(page.content, /<b>4<\/b> of 5 stars/);
  assert.match(page.content, /Chemotherapy admissions <b>9\.5<\/b> per 100 \(no different; national 10\.7\)/);
  assert.match(page.content, /Estimated cost below the limit for <b>63<\/b> of 84 drugs, median <b>0\.69×<\/b>/);
  // Unmapped is "not mapped", never "no registration".
  assert.match(page.content, /340B: <a href="\/discover\/data\?view=340b&amp;county=42017">not mapped<\/a>/);
  assert.doesNotMatch(page.content, /no registration/);
  assert.match(page.content, /<a href="\/discover\/data\?view=prices&amp;file=326315ccc4170fef">Price file<\/a>/);
  const codes = [...page.content.matchAll(/<span class="rl-code">(?:<b class="rl-awp">AWP<\/b> )?([A-Z0-9]+)<\/span>/g)].map((m) => m[1]);
  assert.deepEqual(codes, ["J9271", "90662"]);
  noHex(page.content);
});

test("a price file outside the CCN roster remains available without implying a 340B registration", async t => {
  const { view, sql } = fixture(t);
  sql.exec(`UPDATE code_meaning_context SET body=json_set(body, '$.ccn', '310010', '$.program_340b.status', 'outside_region')
    WHERE section='price-file' AND collection='files'`);
  const page = await view("view=drug-prices&file=" + fileA);
  assert.match(page.content, /CCN outside the nine counties/);
  assert.doesNotMatch(page.content, /Hospital profile|registered outside/);
  assert.match(page.content, /Price file<\/a>/);
});

test("D4 groups payer lines by plan type, keeps self-pay out of every median, and reads head plus lines", async (t) => {
  const { view } = fixture(t);
  const page = await view(`view=drug-prices&drug=J9271&file=${fileA}`);
  assert.equal(page.status, 200);
  assert.equal(page.rows, 1 + 5);
  assertFilterRow(page.content, ["plan", "order"]);
  assert.match(page.content, /name="drug" value="J9271"/);
  assert.match(page.content, /name="file" value="326315ccc4170fef"/);
  assert.match(page.content, /<h1>Keytruda at Doylestown Hospital<\/h1>/);
  assert.match(page.content, /<figure class="viz viz-ratio is-wide-labels"/);
  const groups = [...page.content.matchAll(/<p class="rl-group">([^<]*)<\/p>/g)].map((m) => m[1]);
  assert.deepEqual(groups, ["Charge and cash (2)", "Commercial and other plans (1)", "Medicare plans (1)", "Self-pay, Medigap and military, VA and other federal programs, outside the pooled median (1)"]);
  assert.match(page.content, /Latest Medicare limit<\/dt><dd>\$61\.54 per 1 mg \(Jan 2027\)/);
  assert.match(page.content, /5 lines/);
  assert.match(page.content, /view=prices&amp;file=326315ccc4170fef">Hospital price filing/);
  assert.match(page.content, /<span class="rl-label">Humana<\/span>/);
  assert.match(page.content, /<span class="rl-label">Aetna<\/span><\/span><span class="rl-strip" aria-hidden="true"><i class="rl-range"/);
  assert.match(page.content, /<span class="rl-value">2\.61× <small>2<\/small><\/span>/);
  // Self-pay, Medigap, military and VA lines never take a plan-type shape: their own grey mark, named in the legend.
  const apart = page.content.slice(page.content.indexOf("outside the pooled median (1)"));
  assert.match(apart, /<b class="rl-m rl-apart"/);
  assert.doesNotMatch(apart, /rl-m rl-(neg|medicare|medicaid)/);
  assert.match(page.content, /<b class="rl-m rl-apart"><\/b><\/span>Self-pay, Medigap, military, VA and other federal programs \(outside the pooled median\)/);
  const medicare = (await view(`view=drug-prices&drug=J9271&file=${fileA}&plan=medicare`)).content;
  assert.deepEqual([...medicare.matchAll(/<p class="rl-group">([^<]*)<\/p>/g)].map((m) => m[1]), ["Charge and cash (2)", "Medicare plans (1)"]);
});

test("empty, invalid and unloaded states are one muted line and never a partial page", async (t) => {
  const { view } = fixture(t);
  assert.equal((await view("view=drug-prices&drug=J9999")).status, 404);
  assert.match((await view("view=drug-prices&drug=J9999")).content, /<p class="muted">This code is not in the drug set\./);
  assert.equal((await view("view=drug-prices&file=eeeeeeeeeeeeeeee")).status, 404);
  assert.equal((await view("view=drug-prices&file=nothex")).status, 400);
  assert.equal((await view("view=drug-prices&plan=gold")).status, 400);
  assert.equal((await view("view=drug-prices&county=Lancaster")).status, 400);
  const old = fixture(t, false);
  for (const query of ["view=drug-prices", "view=drug-prices&drug=J9271", `view=drug-prices&file=${fileA}`]) {
    const page = await old.view(query);
    assert.equal(page.status, 503, query);
    assert.doesNotMatch(page.content, /viz-ratio|figure-band/);
  }
});

test("drug price HTML checks the release and reads its selected rows in one statement", async (t) => {
  const { view, sql } = fixture(t);
  const paths = ["", "drug=J9271", `file=${fileA}`, `drug=J9271&file=${fileA}`];
  const contents: string[] = [];
  for (const path of paths) {
    const page = await view(path);
    assert.equal(page.status, 200, path);
    assert.equal(page.statements, 1, path);
    contents.push(page.content);
  }
  assert.equal((await view("file=bad")).statements, 0);
  const encoded = gzipSync(body(rows().overview)).toString("base64");
  const middle = 4 * Math.floor(encoded.length / 8);
  sql.prepare("UPDATE code_meaning_context SET body=? WHERE section='drug-overview' AND collection=''")
    .run(body({ gzip_page: encoded.slice(0, middle), gzip_page_parts: 1 }));
  sql.prepare("INSERT INTO code_meaning_context VALUES(1,'drug-overview','~page::','001',?)")
    .run(body({ gzip_page: encoded.slice(middle) }));
  const split = await view("");
  assert.equal(split.statements, 1);
  assert.equal(split.rows, 2);
  assert.equal(split.content, contents[0]);
  sql.exec("DELETE FROM code_meaning_context WHERE collection='~page::'");
  await assert.rejects(view(""), /Incomplete compressed drug-price page/);

  sql.exec("UPDATE code_meaning_release SET generation=2 WHERE id=1");
  for (const path of paths.slice(1)) assert.equal((await view(path)).status, 404, path);
  sql.exec("DELETE FROM code_meaning_release");
  for (const path of paths) {
    const withdrawn = await view(path);
    assert.equal(withdrawn.status, 503, path);
    assert.equal(withdrawn.statements, 1, path);
    assert.doesNotMatch(withdrawn.content, /Keytruda|Doylestown/);
  }
});

test("Code detail leads with a sourced explanation and leaves licensed descriptions private", async (t) => {
  const { codes } = fixture(t);
  const cpt = await codes("view=codes&system=cpt&code=96413");
  assert.equal(cpt.status, 200);
  assert.equal(cpt.rows, 1);
  assert.equal(cpt.statements, 1);
  assert.match(cpt.content, /CPT 96413<\/p><h1>Starting a chemotherapy infusion into a vein<\/h1>/);
  assert.match(cpt.content, /CMS service category<\/dt><dd><b>Chemotherapy · Treatment<\/b><span>RBCS RH012N<\/span>/);
  assert.match(cpt.content, /Files in the code release<\/dt><dd><strong class="code-word">55<\/strong><span>2,445 reported rows · Reported as CPT in 50, HCPCS in 5<\/span>/);
  assert.match(cpt.content, /American Medical Association/);
  assert.doesNotMatch(cpt.content, /LICENSED/);
  const rc = await codes("view=codes&system=RC&code=0250");
  assert.match(rc.content, /<h1>General hospital pharmacy charges<\/h1>/);
  assert.match(rc.content, /National Uniform Billing Committee/);
  assert.doesNotMatch(rc.content, /LICENSED/);
  const hcpcs = await codes("view=codes&system=HCPCS&code=J9271");
  assert.match(hcpcs.content, /<h1>Injection, pembrolizumab, 1 mg<\/h1>/);
  assert.match(hcpcs.content, /Medicare limit per 1 mg<\/dt><dd><span class="band-figure"><strong>\$61\.60<\/strong>/);
  assert.match(hcpcs.content, /<svg class="viz-strip viz-quarters"/);
  assert.match(hcpcs.content, /view=drug-prices&amp;drug=J9271/);
  assert.equal((await codes("view=codes&system=CPT&code=00000")).status, 404);
  // A CPT code looked up as HCPCS is not found as HCPCS, and the page points to its CPT panel.
  const asHcpcs = await codes("view=codes&system=HCPCS&code=96413");
  assert.equal(asHcpcs.status, 404);
  assert.match(asHcpcs.content, /lists this code as HCPCS\. It has the form of a CPT code: <a href="\/discover\/data\?view=codes&amp;system=CPT&amp;code=96413">CPT 96413<\/a>/);
  assert.equal((await codes("view=codes&system=XYZ&code=1")).status, 400);
  const blank = await codes("view=codes");
  assert.equal(blank.status, 200);
  assert.equal(blank.rows, 1);
  assert.equal(blank.statements, 1);
  assert.match(blank.content, /<select name="system">.*<input type="search" name="code"/s);
  assert.match(blank.content, /Emergency|Rehabilitation|rehabilitation/);
  for (const content of [cpt.content, rc.content, hcpcs.content, blank.content]) {
    assert.equal((content.match(/<button/g) ?? []).length, 1);
    noHex(content);
  }
});

test("prefix and package lookups only link prices or billing codes present in the release", async t => {
  const { codes, sql } = fixture(t);
  const exact = await codes("view=codes&code=96413");
  assert.match(exact.content, /CPT 96413/);
  assert.doesNotMatch(exact.content, /LICENSED/);
  assert.equal(exact.rows, 1);
  assert.equal(exact.statements, 1);
  const qualified = await codes("view=codes&code=CPT+96413");
  assert.match(qualified.content, /<h1>Starting a chemotherapy infusion into a vein<\/h1>/);
  const prefix = await codes("view=codes&system=HCPCS&code=J92");
  assert.equal(prefix.status, 200);
  assert.equal(prefix.rows, 2); // The exact miss includes the release for the prefix lookup.
  assert.equal(prefix.statements, 2);
  assert.match(prefix.content, /system=HCPCS&amp;code=J9271/);
  assert.match(prefix.content, /Injection, pembrolizumab/);
  const licensed = await codes("view=codes&system=CPT&code=96");
  assert.doesNotMatch(licensed.content, /LICENSED/);
  assert.match(licensed.content, /CPT 96413/);
  sql.prepare("INSERT INTO code_meanings(generation,system,code,body) VALUES(1,'NDC','00006302602',?)")
    .run(JSON.stringify({ asp_hcpcs: ["J9271", "J0000"], files: 30, occurrence_rows: 785,
      fda_product: { proprietaryname: "Keytruda", nonproprietaryname: "Pembrolizumab", dosageformname: "INJECTION, SOLUTION" },
      ingredients: [{ name: "pembrolizumab", rxcui: "1547545" }],
      crosswalk_codes: [{ code: "HCPCS:J9271", terms: [{ quarters: ["2025-01"], hcpcs_dosage: "1 MG", bill_units_pkg: "100" }] }],
    }));
  const packagePage = await codes("view=codes&system=NDC&code=00006-3026-02");
  assert.equal(packagePage.status, 200);
  assert.match(packagePage.content, /<h1>Keytruda<\/h1>/);
  assert.match(packagePage.content, /Ingredient<\/dt><dd><b>Pembrolizumab<\/b>/);
  assert.match(packagePage.content, /Bill(?:ing units per package|ing code)/);
  assert.match(packagePage.content, /does not denote FDA approval/);
  assert.match(packagePage.content, /system=HCPCS&amp;code=J9271/);
  assert.match(packagePage.content, /HCPCS J0000/);
  assert.doesNotMatch(packagePage.content, /code=J0000/);
  sql.exec("DELETE FROM drug_price_drugs WHERE drug='J9271'");
  const missing = await codes("view=codes&system=HCPCS&code=J9271");
  assert.equal(missing.status, 200);
  assert.doesNotMatch(missing.content, /view=drug-prices&amp;drug=J9271/);
});

test("Rehabilitation and APR code pages explain distinct code parts and use current names in search", async t => {
  const { codes, sql } = fixture(t);
  sql.exec(`UPDATE code_meaning_release SET about=json_insert(about,'$.systems[#]','HIPPS','$.systems[#]','APR-DRG');
    INSERT INTO commons_unified_release VALUES(1,1,'revision','2026-12-16','{}');
    INSERT INTO commons_code_search VALUES('IRF CMG 0101: Stroke M >=72.50','inpatient rehabilitation',1,'code','HIPPS:A0101',NULL,1);
    INSERT INTO commons_code_search VALUES('Stroke service in a different system','',1,'code','HCPCS:X0101',NULL,1);`);
  const insert = sql.prepare("INSERT INTO code_meanings (generation,system,code,body) VALUES(1,?,?,?)");
  insert.run("HIPPS", "A0101", body({ setting: "IRF", cmg: "0101", comorbidity_tier: "none", irf_fiscal_years: {
    FY2027: { description: "Stroke M >=72.50", relative_weight: "0.7390", average_length_of_stay: 8 },
  } }));
  insert.run("APR-DRG", "139-2", body({ label: "Lungs and breathing", label_source: "The Valley Desk", drg: "139", mdc: "04", severity: 2,
    versions: ["41", "42", "43"], sources: ["pa-apr-drg-v43"], descriptor: "LICENSED GROUPER TITLE" }));
  insert.run("NDC", "00006302602", body({ ingredients: [{ name: "pembrolizumab", rxcui: "1547545" }] }));
  const hipps = await codes("view=codes&system=HIPPS&code=A0101");
  assert.match(hipps.content, /<h1>Stroke with a motor score at least 72\.50<\/h1>/);
  assert.match(hipps.content, /No payment comorbidity tier.*The first character is A/);
  assert.match(hipps.content, /0\.7390.*FY2027/);
  const apr = await codes("view=codes&system=APR-DRG&code=139-2");
  assert.match(apr.content, /Hospital treatment for pneumonia/);
  assert.match(apr.content, /Moderate · level 2 of 4/);
  assert.match(apr.content, /pa-v43-relative-weights-to-pa\.pdf/);
  assert.match(apr.content, /code=139-">See other severity levels/);
  assert.doesNotMatch(apr.content, /LICENSED/);
  const search = await codes("view=codes&system=APR-DRG&code=pneumonia");
  assert.match(search.content, /code=139-2/);
  assert.doesNotMatch(search.content, /code=139-3|code=138-2|LICENSED/);
  const rehabSearch = await codes("view=codes&system=HIPPS&code=stroke");
  assert.match(rehabSearch.content, /code=A0101/);
  assert.doesNotMatch(rehabSearch.content, /code=X0101|Stroke M/);
  const ingredient = await codes("view=codes&system=NDC&code=00006302602");
  assert.match(ingredient.content, /<h1>pembrolizumab<\/h1>/);
  assert.match(ingredient.content, /National Library of Medicine/);
});

test("Code file links use the active filing, exact digest and originally reported code", async t => {
  const { codes, sql } = fixture(t);
  const sha = "a".repeat(64), later = "b".repeat(64);
  const release = sql.prepare("INSERT INTO code_price_link_builds VALUES(?,?,?,2,1,2,0)");
  release.run(1, sha, "2026-12-21");
  release.run(2, later, "2026-12-21");
  sql.prepare("INSERT INTO code_price_postings VALUES(1,'CPT:96413',?)").run(body([[fileA, "96413"], [fileB, "96413-HC"]]));
  sql.prepare("INSERT INTO code_price_postings VALUES(2,'CPT:96413',?)").run(body([[fileB, "96413"]]));
  const addSource = sql.prepare("INSERT INTO commons_sources VALUES('hospital-prices',?,?,'Title','https://example.org','https://example.org',NULL,'2026-12-21','rev',1,1)");
  const addFile = sql.prepare("INSERT INTO code_price_files VALUES(1,?,?,?,?)");
  const addRecord = sql.prepare(`INSERT INTO commons_records (id,track,source_id,subject_id,subject_type,record_type,status,source_record_id,source_url,source_locator,fields)
    VALUES(?,'hospital-prices',?,?,'file','hospital-price-file','reported','record','https://example.org','row',?)`);
  for (const [file, name, digest] of [[fileA, "Active Hospital", sha], [fileB, "Stale Hospital", later]]) {
    addSource.run(file, `${name} publisher`);
    addFile.run(file, sha, file, file);
    addRecord.run(file, file, file, body({ hospital_name_as_reported: name, sha256: digest, full_price_status: "indexed" }));
  }
  sql.exec("UPDATE code_price_link_builds SET sealed=1 WHERE generation=1");
  sql.prepare("INSERT INTO code_price_link_release VALUES(1,1,?,'2026-12-21')").run(sha);
  const route = "view=codes&system=CPT&code=96413";
  const exposed = await codes(route);
  assert.equal(exposed.statements, 1);
  assert.match(exposed.content, /Active Hospital/);
  assert.match(exposed.content, new RegExp(`view=prices&amp;file=${fileA}&amp;sha256=${sha}&amp;code=96413#price-results`));
  assert.doesNotMatch(exposed.content, /Stale Hospital|96413-HC/);
  const change = sql.prepare("UPDATE commons_records SET fields=? WHERE id=?");
  const fields = (sites: string[]) => body({ hospital_name_as_reported: "Shared System", sha256: sha,
    full_price_status: "indexed", locations: sites.map(location => ({ location })) });
  change.run(fields(["River & Main", "South", "South"]), fileA);
  change.run(fields(["West"]), fileB);
  const scoped = await codes(route);
  assert.match(scoped.content, /<b>River &amp; Main \/ South<\/b>/);
  assert.match(scoped.content, /<b>West<\/b>/);
  assert.match(scoped.content, /See prices for 96413-HC in the West file/);
  assert.doesNotMatch(scoped.content, /<b>Shared System<\/b>/);
  change.run(body({ hospital_name_as_reported: "Stale Hospital", sha256: later, full_price_status: "indexed" }), fileB);
  sql.prepare("UPDATE commons_sources SET active=0 WHERE source_id=?").run(fileA);
  const held = await codes(route);
  assert.doesNotMatch(held.content, /Active Hospital|#code-price-files/);
  assert.equal(held.statements, 1);
  assert.match(held.content, /<h1>Starting a chemotherapy infusion into a vein/);
});

test("The Codes page uses the live glossary and fails closed when D1 refuses a read", async t => {
  const { db, codes, sql } = fixture(t);
  const route = "view=codes&system=CPT&code=96413";
  const before = await codes(route);
  assert.equal(before.status, 200);
  assert.match(before.content, /Starting a chemotherapy infusion into a vein/);
  const overload = "D1_ERROR: D1 DB is overloaded. Requests queued for too long.";
  const unavailable = {
    prepare(text: string) {
      const statement = db.prepare(text);
      return /WITH active AS MATERIALIZED/.test(text) ? {
        bind() { return { async all() { throw new Error(overload); } }; },
      } : statement;
    },
  };
  await assert.rejects(codePanelPage(unavailable as never, new URLSearchParams(route), origin), { message: overload });
  // Roll the pointer while the previous generation remains in D1.
  sql.exec("UPDATE code_meaning_release SET generation=2 WHERE id=1");
  assert.equal((await codes(route)).status, 404);
  sql.exec("UPDATE code_meaning_release SET generation=1 WHERE id=1");
  assert.equal((await codes(route)).status, 200);
  sql.exec("DELETE FROM code_meanings WHERE generation=1 AND system='CPT' AND code='96413'");
  assert.equal((await codes(route)).status, 404);
});

test("Recovered NDC names are exact historical evidence and yield to current source names", async t => {
  const { codes, sql } = fixture(t);
  const put = sql.prepare("INSERT INTO code_meanings VALUES(1,'NDC',?,?)");
  put.run("64281010000", body({ files: 24, occurrence_rows: 392, outcomes: { unlisted: 24 } }));
  put.run("64253033335", body({ files: 28 }));
  const exact = await codes("view=codes&system=NDC&code=64281-0100-00");
  assert.match(exact.content, /<h1>Methacholine 16 MG\/ML Inhalant Solution \[Provocholine\]<\/h1>/);
  assert.match(exact.content, /Historical RxNorm match/);
  assert.match(exact.content, /2007-06 to 2012-06/);
  assert.match(exact.content, /ndc=64281010000&amp;history=1&amp;altpkg=0/);
  assert.match(exact.content, /National Library of Medicine/);
  const titled = await codes("view=codes&system=NDC&code=Provocholine");
  assert.match(titled.content, /system=NDC&amp;code=64281010000/);
  assert.match(titled.content, /Historical RxNorm match · 2007-06 to 2012-06/);
  const approximate = await codes("view=codes&system=NDC&code=64281010001");
  assert.equal(approximate.status, 404);
  assert.doesNotMatch(approximate.content, /Methacholine/);
  const device = await codes("view=codes&system=NDC&code=64253-333-35");
  assert.match(device.content, /Medefil heparin IV flush syringe, 100 units\/mL \(5 mL fill\)/);
  assert.match(device.content, /Historical FDA device record/);
  sql.prepare("UPDATE code_meanings SET body=json_set(body,'$.fda_product.proprietaryname','Current FDA name') WHERE system='NDC' AND code=?").run("64281010000");
  const replaced = await codes("view=codes&system=NDC&code=64281010000");
  assert.match(replaced.content, /<h1>Current FDA name<\/h1>/);
  assert.doesNotMatch(replaced.content, /Methacholine|Historical RxNorm match/);
  assert.doesNotMatch((await codes("view=codes&system=NDC&code=Provocholine")).content, /64281010000/);
  sql.prepare("DELETE FROM code_meanings WHERE system='NDC' AND code=?").run("64253033335");
  assert.doesNotMatch((await codes("view=codes&system=NDC&code=Medefil+heparin")).content, /64253033335/);
});

test("The code index counts the active glossary separately from the original price-file audit", async t => {
  const { codes, sql } = fixture(t);
  sql.exec(`UPDATE code_meaning_release SET about=json_set(about,'$.counts.code_meanings',77026,'$.context_sections.code-outcomes',json('{}'));
    INSERT INTO code_meaning_context(generation,section,collection,key,body)
      VALUES(1,'code-outcomes','','','{"totals":{"listed_codes":76570,"occurrences":1788659},"inputs":{"files_read":75},"by_outcome":{"valid":55}}');
    UPDATE code_meanings SET body=json_insert(body,'$.outcomes.valid',55) WHERE system='CPT' AND code='96413';`);
  const index = await codes("view=codes");
  assert.equal(index.rows, 1);
  assert.equal(index.statements, 1);
  assert.match(index.content, /77,026 codes in \d+ systems/);
  assert.doesNotMatch(index.content, /76,570 codes/);
  assert.match(index.content, /original audit checked 1,788,659 reported code occurrences from 75 files captured December 15, 2026/);
  const detail = await codes("view=codes&system=CPT&code=96413");
  assert.match(detail.content, /Code checks in this record/);
  assert.match(detail.content, /original 75-file audit<\/a> for the files captured December 15, 2026/);
});

test("only the enabled Codes directory offers a filing comparison, behind the Commons rate limit", async t => {
  const { db } = fixture(t);
  const env = {
    DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: db,
    VALLEY_FILING_INDEX_RELEASE: filingIndex.version.revision,
    CF_VERSION_METADATA: { id: "11112222-3333-4444-5555-666677778888" },
  };
  const call = (path: string, extra = {}, method = "GET") => worker.fetch(new Request(origin + path, {
    method, headers: { "cf-connecting-ip": "192.0.2.1" },
  }), { ...env, ...extra } as never, { waitUntil() {}, passThroughOnException() {} } as never);
  const disabled = { VALLEY_FILING_INDEX_RELEASE: "" };
  const landing = "/discover/data?view=codes";
  const api = "/api/data/v1";
  const endpoint = api + "/filing-index";
  for (const response of [await call(landing, disabled), await call(landing + "&system=CPT&code=96413")]) {
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /filing-compare|commons-filings/);
  }
  const page = await (await call(landing)).text();
  assert.match(page, /id="filing-compare"[^>]*hidden/);
  for (const ext of ["css", "js"]) assert.ok(page.includes("/_directory-assets/" + env.CF_VERSION_METADATA.id + "/commons-filings." + ext));
  assert.doesNotMatch(page, /filing-(index|names)\.js/);
  assert.equal((await (await call(api)).json()).endpoints.filing_index, origin + endpoint);
  assert.equal((await (await call(api, disabled)).json()).endpoints.filing_index, undefined);
  assert.equal((await call(endpoint, disabled)).status, 404);
  for (const method of ["OPTIONS", "POST", "HEAD"]) {
    const response = await call(endpoint, {}, method);
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  }
  for (const suffix of ["", "?check=1"]) {
    const response = await call(endpoint + suffix, { DATA_RATE_LIMITER: { async limit({ key }: { key: string }) {
      assert.equal(key, "192.0.2.1");
      return { success: false };
    } } });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("each hospital tool has one direct destination in the shared navigation", async (t) => {
  const { db } = fixture(t);
  const menu = hospitalNavigation("codes", "42017").replace(/<svg\b[\s\S]*?<\/svg>/g, "");
  assert.deepEqual([...menu.matchAll(/>([^<]+)<\/a>/g)].map(m => m[1]), ["Hospitals", "Drug prices", "Price files", "Rate schedules", "Codes", "340B", "Compare"]);
  assert.match(menu, /view=codes" aria-current="page">Codes/);
  assert.match(menu, /view=drug-prices&amp;county=42017">Drug prices/);
  assert.match(hospitalNavigation("prices", "Bucks County"), /view=prices&amp;county=42017" aria-current="page"/);
  const env = { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: db };
  for (const path of ["view=drug-prices", "view=codes&system=CPT&code=96413"]) {
    const response = await worker.fetch(new Request(`${origin}/discover/data?${path}`), env as never, { waitUntil() {}, passThroughOnException() {} } as never);
    assert.equal(response.status, 200, path);
    const text = await response.text();
    assert.match(text, /<nav class="hospital-nav"[\s\S]*<div class="rr-view pricing-view">/);
    assert.doesNotMatch(text, /aria-label="Prices"/);
    assert.match(text, /href="\/desk-hospitals\.css">[\s\S]*href="\/commons-pricing\.css">/);
  }
});

test("Philadelphia uses the reviewed series only for the matching release and distinguishes each counting rule", async t => {
  const { sql, view, db } = fixture(t);
  const revision = "61bb3f6d8d25f2a28b192d22694175a1687c0410dab949e35b17039379a4889c";
  const overview = {
    ...rows().overview,
    drugs: { columns: ["code", "brand"], rows: [["J2778", "Lucentis"], ["J7677", "Yupelri"], ["Q5126", "Alymsys"], ["XX", "Missing"]] },
    by_county: { "42101": { negotiated: { J2778: ["3.4958", 5], J7677: ["0.9694", 3], Q5126: ["1.0200", 3] } } },
  };
  sql.prepare("UPDATE code_meaning_context SET body=? WHERE section='drug-overview'").run(body(overview));
  const county = "view=drug-prices&county=42101";
  assert.doesNotMatch((await view(county)).content, /Kindred grouped/);
  sql.prepare("UPDATE code_meaning_release SET revision=?").run(revision);
  const read = async (query: string) => worker.fetch(new Request(origin + "/api/data/v1/drug-prices?" + query),
    { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: db }, {});
  const res = await read("county=42101");
  assert.equal(res.status, 200);
  const page = await res.json() as Record<string, any>;
  assert.deepEqual(page.comparisons.map((r: Record<string, unknown>) =>
    [r.code, r.publisher_names, r.median, r.grouped_publishers, r.grouped_median, r.filing_publishers, r.filing_median]), [
    ["J2778", 5, "3.4958", 4, "2.5754", 4, "2.5754"],
    ["J7677", 3, "0.9694", 2, null, 2, null],
    ["Q5126", 3, "1.0200", 3, "1.0200", 3, "1.0300"],
    ["XX", 0, null, 0, null, 0, null],
  ]);
  const exclusions = "Negotiated medians exclude self-pay lines (including charity and unadjusted charges), Medicare supplements (Medigap) and military, VA and other federal programs (including TRICARE).";
  assert.ok(page.method.includes(exclusions));
  assert.match(page.method, /kind = negotiated and plan_group other than self_pay_supplemental/);
  assert.match(page.method, /December 15, 2026 for undated filings/);
  assert.ok((await view(county)).content.includes(exclusions));
  assert.equal(page.comparisons[1].grouped_reason, "below_minimum");
  assert.equal(page.comparisons[3].reason, "no_eligible_line");
  assert.equal(page.files.find((f: Record<string, unknown>) => f.file === "3aaa06ef3185c188").membership, "provider_home_only");
  assert.equal((await read("county=99999")).status, 400);
  assert.equal((await read("county=42101&file=" + fileA)).status, 400);
  const csv = await (await read("county=42101&format=csv")).text();
  assert.match(csv, /42101,J7677,Yupelri,3,0\.9694,/);
  assert.match(csv, /below_minimum/);
  assert.match((await view(county + "&q=J2778")).content, /Kindred grouped 4 · 2\.58×/);
  assert.match((await view(county + "&q=J7677")).content, /Kindred grouped 2 · median withheld/);
  assert.match((await view(county + "&q=Q5126")).content, /Filing counties only 3 · 1\.03×/);
});
