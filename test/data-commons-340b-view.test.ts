import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  ["audit:2025:a1", { kind: "audit", fiscal_year: 2025, entity: "Jefferson Health Northeast", county_fips: "42101", subject_id: "facility:390115", findings: ["Diversion"], sanctions: ["Manufacturer repayment"], corrective_action_status: "Pending", record_id: "drug-pricing-340b-integrity:audit:2025:a1", contact_phone: "215-555-0100" }],
  ["audit:2024:a2", { kind: "audit", fiscal_year: 2024, entity: "Mazzoni Center", county_fips: "42101", subject_id: "hrsa-340b:RW0001", findings: ["No adverse findings"], sanctions: [], corrective_action_status: "Not applicable", record_id: "drug-pricing-340b-integrity:audit:2024:a2", contact_name: "Pat Contact" }],
  ["audit:2022:a3", { kind: "audit", fiscal_year: 2022, entity: "Kennedy Memorial Hospital-UMC", county_fips: "34007", subject_id: "facility:310086", findings: ["Medicaid Exclusion File discrepancy"], sanctions: [], corrective_action_status: "Implemented", record_id: "drug-pricing-340b-integrity:audit:2022:a3" }],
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

type Fixture = { overview?: boolean; loaded?: boolean };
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
  if (options.loaded !== false) insert("commons_unified_release", "id,generation,revision,loaded,about", 1, g, "f".repeat(64), "2026-12-16", body({ counts: {} }));
  return database(sql);
}

function database(sql: DatabaseSync) {
  const statements: string[] = [];
  const db = {
    prepare(text: string) {
      const all = async <T>(...args: unknown[]) => { statements.push(text); return { results: sql.prepare(text).all(...args as never[]) as T[] }; };
      return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
    },
  };
  const view = (query = "") => program340bView(db as never, new URLSearchParams(query), origin);
  return { view, statements };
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
  // The band: 948 participating, 2,494 active contracts, 779 listings, 32 audits, with their changes.
  const bandHtml = c.slice(c.indexOf('<dl class="figure-band is-traced">'), c.indexOf("</dl>", c.indexOf("figure-band")));
  for (const figure of ["<strong>948</strong>", "<strong>2,494</strong>", "<strong>779</strong>", "<strong>32</strong>"]) assert.ok(bandHtml.includes(figure), figure);
  assert.match(bandHtml, /▲ Up 18\.9% from end of 2025/);
  assert.match(bandHtml, /▲ Up 14\.2% from Jan 2025/);
  assert.match(bandHtml, /▲ Up 21\.3% from Q4 2025/);
  assert.match(bandHtml, /2 in FY2025/);
  assert.match(bandHtml, /7 with no adverse finding/);
  assert.match(bandHtml, /2,032 ended · 55 not yet started/);
  // Every filter in one GET form, with one Apply button.
  const form = c.slice(c.indexOf("<form"), c.indexOf("</form>"));
  assert.match(form, /class="rr-form is-row"/);
  assert.deepEqual([...form.matchAll(/<select name="(\w+)"/g)].map((m) => m[1]), ["county", "entity", "registration", "subject"]);
  assert.equal(occurrences(form, "<button"), 1);
  // County ledger: rows by participating sites, the nine-county total and the remedy.
  const counties = sectionOf(c, "counties");
  const rows = counties.slice(counties.indexOf("<tbody>"));
  assert.ok(rows.indexOf("Philadelphia") < rows.indexOf("Camden") && rows.indexOf("Camden") < rows.indexOf("Burlington"));
  assert.match(counties, /Nine counties<\/th><td class="num">948<\/td>/);
  assert.match(counties, /\$227M/);
  assert.match(counties, /Burlington entities hold <strong>4<\/strong> active contracts; <strong>1,349<\/strong>/);
  assert.match(counties, /role="group" aria-label="Participating 340B sites per 100K residents by county"/);
  // Charts are labelled SVGs with a table or readouts.
  const byYear = sectionOf(c, "by-year");
  assert.match(byYear, /aria-label="Contract pharmacies begun and ended by year"/);
  assert.match(byYear, /fill="url\(#hatch-up-contracts\)"/);
  assert.match(byYear, /Same data as a table/);
  assert.match(sectionOf(c, "network"), /aria-label="Active contract pharmacies by month, nine-county all covered entities"/);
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
  assert.match(audits, /All 32 audits<\/a> · 29 more/);
  const disclosed = sectionOf(c, "disclosures");
  assert.match(disclosed, /Kensington Hospital/); // publisher capitals are title-cased
  assert.match(disclosed, /Reported 340B program service revenue/);
  assert.match(disclosed, /\$3,725/);
  assert.doesNotMatch(disclosed, /University of Pennsylvania Health System/); // no amount: counted, not listed
  // Every caution in the data shows exactly once, including one with no section of its own.
  for (const caution of [...overview.caution, ...dsh.caution]) assert.equal(occurrences(c, caution.replaceAll("'", "&#39;")), 1, caution);
  // No contact names or phone numbers from any body.
  assert.doesNotMatch(c, /Pat Contact|555-0100|phone|authorizing/i);
  // No script is needed: no inline scripts or event handlers.
  assert.doesNotMatch(c, /<script|\son\w+=/i);
  // One release read per unified call, then overview, DSH, audits and disclosures.
  assert.equal(statements.length, 8);
});

test("a county narrows the band, the ledger, the hospitals and the audits", async t => {
  const { view, statements } = fixture(t);
  for (const county of ["Camden", "34007", "camden county"]) {
    statements.length = 0;
    const page = await view("county=" + encodeURIComponent(county));
    assert.equal(page.status, 200, county);
    assert.equal(page.title, "340B drug pricing program · Camden County");
    const c = page.content;
    assert.match(c, /in Camden County<\/h1>/);
    assert.match(c, /<option value="34007" selected>Camden<\/option>/);
    const bandHtml = c.slice(c.indexOf("figure-band"), c.indexOf("</dl>"));
    assert.ok(bandHtml.includes("<strong>42</strong>") && bandHtml.includes("<strong>148</strong>") && bandHtml.includes("<strong>26</strong>") && bandHtml.includes("<strong>4</strong>"));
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
  assert.match(other, /Participating health centers and grantees<\/dt><dd><span class="band-figure"><strong>194<\/strong>/);
  assert.equal(sectionOf(other, "dsh"), "", "the DSH test applies to hospitals");
  assert.match(other, /A DSH percentage is one eligibility test/, "its caution still shows");
  assert.match(sectionOf(other, "audits"), /Mazzoni Center/);
  assert.doesNotMatch(sectionOf(other, "audits"), /Jefferson Health Northeast/);
  const hospitals = (await view("entity=hospital")).content;
  assert.match(hospitals, /Participating hospital sites<\/dt><dd><span class="band-figure"><strong>437<\/strong>/);
  assert.match(sectionOf(hospitals, "network"), /nine-county hospitals/);
  const ended = (await view("registration=ended")).content;
  const strip = sectionOf(ended, "dsh");
  assert.match(strip, /Stratford 9\.93/);
  assert.doesNotMatch(strip, /viz-dot-a|viz-dot-c/);
  const subject = ended.slice(ended.indexOf('name="subject"'), ended.indexOf("</select>", ended.indexOf('name="subject"')));
  assert.doesNotMatch(subject, /Thomas Jefferson/);
  assert.equal((await view("registration=maybe")).status, 400);
  assert.equal((await view("entity=pharmacy")).status, 400);
});

test("a chosen hospital draws its own contract-pharmacy network", async t => {
  const { view } = fixture(t);
  for (const subject of ["facility:390174", "390174"]) {
    const c = (await view("subject=" + encodeURIComponent(subject))).content;
    const network = sectionOf(c, "network");
    assert.match(network, /Contract pharmacies · Thomas Jefferson University Hospital/);
    assert.match(network, /aria-label="Active contract pharmacies by month, Thomas Jefferson University Hospital"/);
    assert.match(network, /<strong>218<\/strong> active · <strong>123<\/strong> ended · <strong>1<\/strong> not yet started · 58 in Philadelphia, 75 outside the nine counties/);
    assert.match(network, /most in one month: <strong>30<\/strong> of 123 ended in Aug 2026/);
    assert.match(network, /class="viz-drop"/);
    assert.match(network, /Pennsylvania CVS Pharmacy/);
    assert.match(network, /href="\/discover\/data\?view=hospital&amp;id=facility:390174">Hospital profile/);
    assert.match(network, /contract-pharmacies\?format=csv/);
    assert.doesNotMatch(c, /Pat Contact|555-0100/);
  }
  const unknown = await view("subject=facility:999999");
  assert.equal(unknown.status, 200);
  assert.match(sectionOf(unknown.content, "network"), /No 340B covered entity has this identifier/);
  assert.equal((await view("subject=" + encodeURIComponent("<script>"))).status, 400);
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
  assert.match(sectionOf(one.content, "network"), /Contract pharmacies · /);
});
