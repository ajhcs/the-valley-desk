import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { recordsView } from "../src/data/commons-records-view";
import { recordDistribution } from "../src/data/commons-records";
import type { CommonsDb } from "../src/data/commons";
import { footnoteText, patientGroup, withFootnoteWords } from "../src/data/hospital-quality-words";

function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  const d1 = {
    prepare(sql: string) {
      const all = (...args: unknown[]) => ({ results: db.prepare(sql).all(...args as never[]) });
      return { all: async () => all(), bind: (...args: unknown[]) => ({ all: async () => all(...args) }) };
    },
  } as CommonsDb;
  const read = (q = "") => recordsView(d1, new URLSearchParams(q));
  const sourceInsert = db.prepare("INSERT INTO commons_sources VALUES(?,?,?,?,?,?,NULL,'2026-12-02','r',?,1)");
  sourceInsert.run("research-funding", "nsf-ncses-herd", "NSF", "R&D survey", "https://example.org/survey", "https://example.org/reuse", 3);
  sourceInsert.run("institutions", "registry", "Registry", "Institution registry", "https://example.org/registry", "https://example.org/rights", 26);
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const rows = readFileSync("scripts/regional-data/waves/research-funding/records.jsonl", "utf8").trim().split("\n").map((row) => JSON.parse(row)).filter((r) => r.source_id === "nsf-ncses-herd");
  for (const row of rows) {
    insert.run(row.id, "research-funding", row.source_id, row.subject_id, row.subject_type, row.record_type, row.period_start, row.period_end,
      row.county_fips, row.status, row.source_record_id, row.source_url, row.source_locator, JSON.stringify(row.fields));
  }
  for (let i = 0; i < 26; i++) insert.run("registry:" + i.toString().padStart(2, "0"), "institutions", "registry", "subject:" + i, "institution", "organization_profile",
    null, null, i < 25 ? "42101" : null, i < 25 ? "reported" : "unavailable", "reg-" + i, "https://example.org/row", "row " + i, JSON.stringify({ name: "Clinic <" + i + ">", total: null, zero: 0, components: { first: { unit: "people" }, withheld: { value: null, unit: "cases", status: "<bad>" } } }));
  return { read, db, d1 };
}

test("records use active source counts, filterable distribution and cursor-based list", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  assert.match((await read()).content, /29<\/strong> reviewed records/);
  const list = (await read("source_id=registry&county_fips=42101&status=reported")).content;
  assert.match(list, /25<\/strong> reviewed records/);
  assert.match(list, /<span id="rr-county_fips-label">County<\/span><select name="county_fips" aria-labelledby="rr-county_fips-label">/);
  assert.match(list, /status=reported&amp;after=registry%3A19/);
  const next = (await read("source_id=registry&county_fips=42101&status=reported&after=registry%3A19")).content;
  assert.match(next, /Clinic &lt;20&gt;/);
  assert.match(next, /id="record-registry:20"/);
  assert.match(next, /after=registry%3A19&amp;size=20&amp;format=csv">Download this page as CSV/);
  const back = await read("source_id=registry&county_fips=42101&status=reported&after=registry%3A19&id=registry%3A20");
  assert.match(back.content, /data-results-back href="[^"]*source_id=registry&amp;county_fips=42101&amp;status=reported&amp;after=registry%3A19#record-registry%3A20"/);
  assert.doesNotMatch(next, /Clinic &lt;19&gt;|Next records/);
  const past = (await read("source_id=registry&county_fips=42101&after=registry%3A24")).content;
  assert.match(past, /No records follow this position/);
  assert.match(past, /source_id=registry&amp;county_fips=42101">First page/);
  assert.doesNotMatch(past, /No records match these filters|Next records/);
  assert.doesNotMatch((await read("source_id=registry&county_fips=34007")).content, /Clinic &lt;/);
  assert.match((await read("source_id=&county_fips=&status=")).content, /29<\/strong> reviewed records/);
  const detail = (await read("id=registry%3A01&after=registry%3A19")).content;
  assert.match(detail, /<dt>Zero<\/dt><dd>0<\/dd>/);
  assert.match(detail, /<dt>Total<\/dt><dd><span class="muted">Not stated/);
  assert.match(detail, /<dt>Unit<\/dt><dd>people<\/dd>/);
  assert.doesNotMatch(detail, /<bad>/);
  assert.match(detail, /&lt;bad&gt;/);
  db.exec("UPDATE commons_sources SET active=0 WHERE source_id='registry'");
  assert.equal((await read("id=registry%3A01")).status, 404);
  const held = (await read()).content;
  assert.doesNotMatch(held, /Institution registry|Clinic &lt;/);
  assert.match(held, /3<\/strong> reviewed records/);
});

test("R&D comparison uses each institution fiscal year and publisher values with the federal portion labeled", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  const q = "track=research-funding&source_id=nsf-ncses-herd";
  const list = (await read(q)).content;
  assert.match(list, /From the records/);
  assert.match(list, /track=research-funding&amp;source_id=nsf-ncses-herd&amp;record_type=research-expenditures">View university R&amp;D records/);
  assert.match(list, /Institution fiscal year 2025 · 16 reviewed institutions/);
  assert.match(list, /\$2.21B total/);
  assert.match(list, /\$1.05B federal/);
  const detail = (await read("id=research-funding%3Aherd%3A2025-upenn")).content;
  assert.match(detail, /Table 6 cells A10, I10, Q10, FY2025/);
  assert.match(detail, /2,207,239,000/);
  assert.doesNotMatch((await read(q + "&county_fips=34007")).content, /University R&amp;D spending/);
  db.exec("UPDATE commons_sources SET active=0 WHERE source_id='nsf-ncses-herd'");
  assert.doesNotMatch((await read(q)).content, /University R&amp;D spending|U\. Pennsylvania|R&amp;D survey/);
});

test("facet budget withholds incomplete distributions", async (t) => {
  const { db, d1 } = fixture();
  t.after(() => db.close());
  db.exec(`WITH RECURSIVE generated(i) AS (VALUES (1) UNION ALL SELECT i+1 FROM generated WHERE i<5001)
    INSERT INTO commons_records SELECT 'extra:'||i, 'institutions','registry','s','institution','organization_profile',NULL,NULL,NULL,'reported','s','https://example.org/row','row','{}' FROM generated`);
  const result = await recordDistribution(d1, new URLSearchParams({ source_id: "registry" }), "county_fips");
  assert.deepEqual(result, { count: 5000, limited: true, buckets: [] });
});

test("340B registrations and contract pharmacies show status, pharmacy names and no contact details", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  db.prepare("INSERT INTO commons_sources VALUES(?,?,?,?,?,?,NULL,'2026-12-11','r',?,1)").run("drug-pricing-340b", "hrsa-340b-hospitals",
    "Health Resources and Services Administration, Office of Pharmacy Affairs", "340B hospitals", "https://340bopais.hrsa.gov/Reports",
    "https://340bopais.hrsa.gov/help/Reports/DailyReports.htm", 2);
  db.prepare("INSERT INTO commons_sources VALUES(?,?,?,?,?,?,NULL,'2026-12-11','r',?,1)").run("drug-pricing-340b", "hrsa-340b-outside-entities",
    "Health Resources and Services Administration, Office of Pharmacy Affairs", "340B outside entities", "https://340bopais.hrsa.gov/Reports",
    "https://340bopais.hrsa.gov/help/Reports/DailyReports.htm", 1);
  const recordFiles = ["records.jsonl", "records-hrsa-340b-hospitals.jsonl", "records-hrsa-340b-outside-entities.jsonl"];
  const all = recordFiles.flatMap((file) =>
    readFileSync(`scripts/regional-data/waves/drug-pricing-340b/${file}`, "utf8").trim().split("\n").map((row) => JSON.parse(row)));
  const registration = all.find((r) => r.source_id === "hrsa-340b-hospitals" && r.record_type === "340b-registration" && r.fields.participating && r.fields.subdivision_as_reported);
  const contract = all.find((r) => r.source_id === "hrsa-340b-hospitals" && r.record_type === "340b-contract-pharmacy" && r.fields.contract_status === "active");
  const outside = all.find((r) => r.source_id === "hrsa-340b-outside-entities" && r.fields.entity_city_as_reported);
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const dropped = { ...registration, id: registration.id + "-dropped", source_record_id: registration.source_record_id + "-dropped",
    fields: { ...registration.fields, opais_last_seen_export: "2026-12-10", opais_absent_since_export: "2026-12-11" } };
  for (const row of [registration, contract, outside, dropped]) {
    insert.run(row.id, "drug-pricing-340b", row.source_id, row.subject_id, row.subject_type, row.record_type, row.period_start, row.period_end,
      row.county_fips, row.status, row.source_record_id, row.source_url, row.source_locator, JSON.stringify(row.fields));
  }
  const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("'", "&#39;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const list = (await read("track=drug-pricing-340b")).content;
  assert.match(list, /340B drug pricing program/);
  assert.match(list, /<summary>Change topic<\/summary><nav aria-label="Record topics"/);
  assert.ok(list.includes("Contract ID " + contract.fields.contract_id + "</strong>" + contract.period_start));
  assert.ok(list.includes(esc(contract.fields.pharmacy_name_as_reported)), "contract rows are titled by pharmacy");
  assert.ok(list.includes(esc(registration.fields.facility_name_as_reported + " · " + registration.fields.subdivision_as_reported)));
  assert.match(list, /<b>Participating<\/b>/);
  assert.match(list, /<b>Active<\/b><span>Contract pharmacy<\/span>/);
  assert.match(list, /<b>No longer in OPAIS<\/b><span>Last listed in OPAIS 2026-12-10<\/span>/);
  const outsideList = (await read("track=drug-pricing-340b&source_id=hrsa-340b-outside-entities")).content;
  assert.ok(outsideList.includes(esc(`${outside.fields.facility_name_as_reported} (${outside.fields.entity_city_as_reported}, ${outside.fields.entity_state})`)),
    "outside contracts name where the entity is registered");
  const detail = (await read("id=" + encodeURIComponent(registration.id))).content;
  assert.match(detail, /ID 340B/);
  assert.match(detail, /NPI numbers/);
  assert.match(detail, /Medicaid numbers/);
  assert.doesNotMatch(detail, /Authorizing|Primary contact|Phone/i);
});

test("a cost report whose amounts are all blank stays listed as a filing with nothing reported", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  db.prepare("INSERT INTO commons_sources VALUES(?,?,?,?,?,?,NULL,'2026-12-13','r',?,1)").run("healthcare-finance", "cms-hospital-cost-report-2022", "CMS", "Cost report", "https://example.org/cms", "https://example.org/about", 2);
  const amounts = (values: (number | null)[]) => Object.fromEntries(["net_patient_revenue", "total_assets"].map((k, i) => [k, { value: values[i], unit: "USD", source_label: k }]));
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  insert.run("healthcare-finance:cms-2022:747816", "healthcare-finance", "cms-hospital-cost-report-2022", "facility:393309", "facility", "hospital-provider-cost-report",
    "2022-01-01", "2022-12-31", "42101", "unavailable", "747816", "https://example.org/cms", "rpt_rec_num 747816", JSON.stringify({ hospital_name_as_reported: "SHRINERS", ...amounts([null, null]) }));
  insert.run("healthcare-finance:cms-2022:1", "healthcare-finance", "cms-hospital-cost-report-2022", "facility:390000", "facility", "hospital-provider-cost-report",
    "2022-01-01", "2022-12-31", "42017", "reported", "1", "https://example.org/cms", "rpt_rec_num 1", JSON.stringify({ hospital_name_as_reported: "ZERO", ...amounts([0, -5]) }));
  const blank = (await read("id=" + encodeURIComponent("healthcare-finance:cms-2022:747816"))).content;
  assert.match(blank, /<span>Net patient revenue<\/span><strong>Not reported<\/strong>/);
  assert.doesNotMatch(blank, /\$0/);
  const zero = (await read("id=" + encodeURIComponent("healthcare-finance:cms-2022:1"))).content;
  assert.match(zero, /<span>Net patient revenue<\/span><strong>\$0<\/strong>/);
  const listed = (await read("source_id=cms-hospital-cost-report-2022&status=unavailable")).content;
  assert.match(listed, /1<\/strong> reviewed record/);
});

test("a screened or repeated injury report and a whole-university return say so beside their amounts", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const add = (id: string, type: string, fields: object) => insert.run(id, "institutions", "registry", "hospital:" + id, "hospital", type,
    "2025-01-01", "2025-12-31", "42101", "reported", id, "https://example.org/row", "row", JSON.stringify(fields));
  add("a:hours", "occupational-injury-summary", { establishment_name: "First Hospital", injuries: 5, usable_for_rates: false, rate_note: "Not usable for rates: 9 hours each" });
  add("a:qualified", "occupational-injury-summary", { establishment_name: "Third Hospital", injuries: 7, usable_for_rates: true,
    passes_hours_screen: false, rate_note: "Use this rate with caution." });
  add("a:repeat", "occupational-injury-summary", { establishment_name: "Second Hospital", injuries: 5, counts_in_totals: false, repeat_note: "Repeat: establishment 1" });
  add("a:bond", "tax-exempt-bond-filing", { name_as_reported: "A University", issue_price_usd: 10, issuer_name: "One Authority", issuer_name_as_filed: "ONE AUTH", filer_scope: "Return of the whole university" });
  const list = (await read("source_id=registry")).content;
  assert.match(list, /First Hospital[\s\S]*?<strong>Rate withheld<\/strong>/);
  assert.match(list, /Third Hospital[\s\S]*?<strong>Use rate with caution<\/strong>/);
  assert.match((await read("id=a:qualified")).content, /<p class="rr-caution">Use this rate with caution.<\/p>/);
  assert.match(list, /Second Hospital[\s\S]*?<strong>Repeats another report<\/strong>/);
  assert.match(list, /One Authority/);
  assert.match((await read("id=a:hours")).content, /<p class="rr-caution">Not usable for rates: 9 hours each<\/p>/);
  assert.match((await read("id=a:bond")).content, /<p class="rr-caution">Return of the whole university<\/p>/);
});

test("nursing home star ratings show missing and lowered ratings with the CMS reason", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  db.prepare("INSERT INTO commons_sources VALUES(?,?,?,?,?,?,NULL,'2026-12-24','r',?,1)")
    .run("nursing-homes", "cms-nursing-home-staffing-ownership", "CMS", "Medicare nursing homes", "https://example.org/homes", "https://example.org/reuse", 2);
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const rows = readFileSync("scripts/regional-data/waves/nursing-homes/records-cms-nursing-home-staffing-ownership.jsonl", "utf8").trim().split("\n").map((row) => JSON.parse(row));
  for (const row of rows.filter((r) => ["315324", "395753"].includes(r.source_record_id))) {
    insert.run(row.id, "nursing-homes", row.source_id, row.subject_id, row.subject_type, row.record_type, row.period_start, row.period_end,
      row.county_fips, row.status, row.source_record_id, row.source_url, row.source_locator, JSON.stringify(row.fields));
  }
  const unrated = (await read("id=nursing-homes%3A315324")).content;
  assert.match(unrated, /<dt>Overall<\/dt><dd>Not rated\. This facility is not rated due to a history of serious quality issues/);
  const lowered = (await read("id=nursing-homes%3A395753")).content;
  assert.match(lowered, /<dt>Overall<\/dt><dd>4 of 5 stars<\/dd>/);
  assert.match(lowered, /<dt>Staffing<\/dt><dd>1 of 5 stars, lowered by CMS\. The accuracy of the staffing data/);
  assert.match(lowered, /Open CMS dataset/);
});

test("a person paid by a related organization shows that pay, not the filer's zero", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  const insert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const add = (id: string, filer: number, related: number) => insert.run(id, "institutions", "registry", "person:" + id, "person", "form-990-part-vii-compensation",
    "2021-01-01", "2021-12-31", null, "reported", id, "https://example.org/row", "row", JSON.stringify({ person_name_as_filed: id, reportable_filer_usd: filer, reportable_related_organizations_usd: related }));
  add("a:related", 0, 47500);
  add("a:unpaid", 0, 0);
  add("a:both", 100, 200);
  const result = async (id: string) => (await read("id=" + id)).content.match(/<div class="rr-result">(.*?)<\/div>/)![1];
  assert.equal(await result("a:related"), "<span>Reportable from related organizations</span><strong>$47,500</strong>");
  assert.equal(await result("a:unpaid"), "<span>Reportable from filer</span><strong>$0</strong>");
  assert.equal(await result("a:both"), "<span>Reportable from filer</span><strong>$100</strong>");
});

test("CMS footnotes and patient groups read in words, from the list that fits each source", () => {
  assert.equal(footnoteText("cms-hospital-hai-2026-11", "13"), "Results cannot be calculated for this reporting period.");
  assert.notEqual(footnoteText("cms-irf-quality-2026-09", "5"), footnoteText("regional:cms-hospital-readmissions-2026-11", "5"));
  assert.equal(footnoteText("cms-ltch-quality-2026-09", "6"), null);
  assert.equal(footnoteText("phc4-hospital-finance-2025", 5), null);
  assert.equal(patientGroup("regional:cms-hospital-readmissions-2026-11", "READM_30_AMI")?.short, "Medicare patients");
  assert.equal(patientGroup("cms-hospital-complications-deaths-2026-11-linked", "mort_30_ami")?.short, "Medicare patients");
  assert.equal(patientGroup("cms-hospital-overall-stars-2026-11", "OVERALL"), null);
  assert.deepEqual(withFootnoteWords("cms-hospital-hai-2026-11", { footnotes: ["8"], components: { sir: { footnotes: [] } }, footnote_column: "1" }),
    { footnotes: ["The lower limit of the confidence interval cannot be calculated if the number of observed infections equals zero. (CMS footnote 8)"], components: { sir: { footnotes: [] } }, footnote_column: "1" });
});
