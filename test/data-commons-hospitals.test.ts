import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { hospitalReportingView } from "../src/data/commons-hospitals";
import { recordsDoor } from "../src/data/commons-overview";
import { reviewedRecords, reviewSources } from "../src/data/commons-records";
import type { CommonsDb } from "../src/data/commons";

const quality = "hospital-quality";
const stars = "cms-hospital-overall-stars-2026-11";
const experiences = "cms-hospital-patient-experience-2026-11";
const lookup = "leapfrog-hospital-safety-grade-lookup";
const remedy = "cms-340b-opps-remedy-2018-2022";
const disclosures = "drug-pricing-340b-disclosures";
const issuer = "hospital-publisher-340b-disclosures";
const irs = "irs-340b-hospital-disclosures";
const dsh = "cms-hcris-hospital-dsh";
function fixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations-data/0003_reviewed_records.sql", "utf8"));
  const sourceInsert = db.prepare("INSERT INTO commons_sources VALUES(?,?,?,?,?,?,?,'2026-12-02','review',?,1)");
  const rowInsert = db.prepare("INSERT INTO commons_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const [track, ids] of [
    [quality, [stars, experiences]],
    ["hospital-quality-linked", [stars + "-linked"]],
    ["hospital-safety-grades", [lookup]],
    ["drug-pricing-340b-remedy", [remedy]],
    [disclosures, [issuer, irs]],
    ["drug-pricing-340b-dsh", [dsh]],
  ] as const) {
    const folder = "scripts/regional-data/waves/" + track;
    const records = readFileSync(folder + "/records.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line));
    for (const s of JSON.parse(readFileSync(folder + "/sources.json", "utf8"))) {
      if (!(ids as readonly string[]).includes(s.source_id)) continue;
      const selected = records.filter((row) => row.source_id === s.source_id);
      sourceInsert.run(track, s.source_id, s.publisher, s.title, s.url, s.reuse_evidence_url, s.attribution, selected.length);
      for (const r of selected) rowInsert.run(r.id, track, r.source_id, r.subject_id, r.subject_type, r.record_type, r.period_start, r.period_end,
        r.county_fips, r.status, r.source_record_id, r.source_url, r.source_locator, JSON.stringify(r.fields));
    }
  }
  const d1 = { prepare(sql: string) {
    const all = (...args: unknown[]) => ({ results: db.prepare(sql).all(...args as never[]) });
    return { all: async () => all(), bind: (...args: unknown[]) => ({ all: async () => all(...args) }) };
  } } as CommonsDb;
  const read = (selection: Record<string, string> = {}) => hospitalReportingView(d1, new URLSearchParams(selection), []);
  return { db, d1, read };
}

test("hospital source and facility views preserve missing ratings, publication scope and active-source holds", async (t) => {
  const { read, db, d1 } = fixture();
  t.after(() => db.close());
  assert.match(recordsDoor((await reviewSources(d1)).sources), /view=hospitals/);
  const overview = await read();
  assert.match(overview.content, /Look up a grade at Leapfrog/);
  const source = quality + ":" + stars;
  const full = await read({ source });
  assert.equal((full.content.match(/class="rr-title"/g) ?? []).length, 67);
  assert.match(full.content, /Unavailable<\/b>/);
  assert.match(full.content, /[1-5] stars<\/b>/);

  const row = db.prepare("SELECT * FROM commons_records WHERE source_id=? AND status='reported' LIMIT 1").get(stars)!;
  const selected = { source, county: String(row.county_fips), facility: String(row.subject_id) };
  const list = await read(selected);
  assert.equal((list.content.match(/class="rr-title"/g) ?? []).length, 1);
  assert.match(list.content, /Page JSON/);
  assert.match((await read({ ...selected, id: String(row.id) })).content, /Hospital reporting results/);
  assert.equal((await read({ ...selected, county: "42101" === selected.county ? "34007" : "42101", id: String(row.id) })).status, 404);

  const survey = db.prepare("SELECT subject_id, json_extract(fields,'$.measure_id') AS mid FROM commons_records WHERE source_id=? LIMIT 1").get(experiences)!;
  const measured = await read({ source: quality + ":" + experiences, facility: String(survey.subject_id), measure_id: String(survey.mid) });
  assert.match(measured.content, /Quality measure/);
  assert.equal((measured.content.match(/class="rr-title"/g) ?? []).length, 1);
  assert.match(measured.content, /measure_id=/);
  assert.equal((await read({ source, measure_id: String(survey.mid) })).status, 404);
  assert.match(overview.content, /source=hospital-quality%3Acms-hospital-overall-stars-2026-11">Overall hospital stars/);
  const linked = await read({source:"hospital-quality-linked:"+stars+"-linked",facility:"facility:310069"});
  assert.equal(linked.status,200);
  assert.match((await read({ county: "42101" })).content, /<li><a[^>]+>Leapfrog Hospital Safety Grade lookup/);
  const local = await read({county:"42101",source:"hospital-safety-grades:"+lookup});
  assert.match(local.content,/Leapfrog/);
  assert.doesNotMatch(local.content,/publisher:the-leapfrog-group/);


  db.prepare("UPDATE commons_sources SET active=0 WHERE source_id IN (?,?,?)").run(stars, stars + "-linked", lookup);
  assert.equal((await read(selected)).status, 404);
  assert.doesNotMatch((await read()).content, /CMS overall hospital star ratings|Look up a grade at Leapfrog/);
});

test("the 340B remedy browse uses CMS remedy providers and retains published zeros", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  const source = "drug-pricing-340b-remedy:" + remedy;
  assert.match((await read()).content, /optgroup label="340B drug pricing program"/);
  const result = await read({ source, county: "34007", facility: "facility:310086" });
  assert.equal(result.status, 200);
  assert.match(result.content, /One-time Medicare remedy/);
  assert.match(result.content, /\$1,334,721\.65/);
  const zero = db.prepare("SELECT subject_id FROM commons_records WHERE source_id=? AND json_extract(fields,'$.lump_sum_remedy_usd')=0 LIMIT 1").get(remedy);
  assert.ok(zero);
  const zeroResult = await read({ source, facility: String(zero.subject_id) });
  assert.match(zeroResult.content, /<b>\$0<\/b><span>CMS published zero remedy/);
});

test("disclosures match the linked hospital and county without changing the reporting subject", async (t) => {
  const { read, db, d1 } = fixture();
  t.after(() => db.close());
  const source = disclosures + ":" + issuer;
  const temple = await read({ source, county: "42101", facility: "facility:390027" });
  assert.match(temple.content, /\$130,000,000/);
  assert.match(temple.content, /hospital_links=1/);
  const cooper = await read({ source, county: "34007", facility: "facility:310014" });
  assert.match(cooper.content, /\$28,249,000/);
  assert.doesNotMatch(cooper.content, /\$130,000,000/);
  assert.match((await read({ county: "34007", facility: "facility:310014" })).content, /hospital-publisher-340b-disclosures/);

  const groupId = disclosures + ":irs:202521349349309452";
  const request = new URLSearchParams({ id: groupId, subject_id: "facility:390329", county_fips: "42091", hospital_links: "1" });
  const found = await reviewedRecords(d1, request);
  assert.equal(found.records.length, 1);
  assert.equal(found.records[0]!.subject_id, "irs-return:202521349349309452");
  assert.equal(found.records[0]!.county_fips, null);
  request.set("county_fips", "42101");
  assert.equal((await reviewedRecords(d1, request)).records.length, 0);
  request.set("county_fips", "42091");
  request.delete("hospital_links");
  assert.equal((await reviewedRecords(d1, request)).records.length, 0);
  db.prepare("UPDATE commons_sources SET active=0 WHERE source_id=?").run(issuer);
  assert.equal((await read({ source, county: "34007", facility: "facility:310014" })).status, 404);
});

test("cost-report browsing shows the reported DSH adjustment and its components", async (t) => {
  const { read, db } = fixture();
  t.after(() => db.close());
  const source = "drug-pricing-340b-dsh:" + dsh;
  const selection = { source, county: "34007", facility: "facility:310086" };
  assert.match((await read(selection)).content, /10\.76%/);
  const report = db.prepare("SELECT id FROM commons_records WHERE source_id=? AND subject_id=? AND period_end='2024-06-30'")
    .get(dsh, selection.facility);
  assert.ok(report);
  const detail = await read({ ...selection, id: String(report.id) });
  assert.match(detail.content, /Medicare SSI day share/);
  assert.match(detail.content, /20\.58/);
});
