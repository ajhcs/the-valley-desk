import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program340bView } from "../src/data/commons-340b-view";

// The 340B page as it renders from the real committed records: ops/commons_unified_d1.py stages the unified
// tables from scripts/regional-data/waves/drug-pricing-340b* and the page reads them. Each test below checks one
// `done_when` condition of the data problems D063, D055, D219, D192, D268, D274, D220, D076, D216, D051 and D218.

const origin = "https://thevalleydesk.org";
const waves = "scripts/regional-data/waves/";
const jsonl = (path: string) => readFileSync(waves + path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, any>);
const notice = "A contract does not show how many prescriptions or dollars pass through it.";

let dir = "";
let sql: DatabaseSync;
let reads: { text: string; args: unknown[] }[] = [];
const db = {
  prepare(text: string) {
    const all = async <T>(...args: unknown[]) => {
      reads.push({ text, args });
      return { results: sql.prepare(text).all(...args as never[]) as T[] };
    };
    return { all, bind: (...args: unknown[]) => ({ all: <T>() => all<T>(...args) }) };
  },
};
const page = async (query = "") => {
  const result = await program340bView(db as never, new URLSearchParams(query), origin);
  assert.equal(result.status, 200, query);
  return result.content;
};
const sectionOf = (content: string, id: string) => {
  const start = content.indexOf(`id="${id}"`);
  if (start < 0) return "";
  return content.slice(start, content.indexOf("</section>", start));
};
const text = (fragment: string) => fragment.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const occurrences = (haystack: string, part: string) => haystack.split(part).length - 1;
const rowsOf = (fragment: string) => [...fragment.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => text(m[1]!).trim());

before(() => {
  dir = mkdtempSync(join(tmpdir(), "p340b-reviewed-"));
  execFileSync("python3", ["-B", "ops/commons_unified_d1.py", join(dir, "stage"), "--generation", "1", "--loaded", "2026-12-16"], { stdio: "ignore" });
  sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations-data").sort()) if (file.endsWith(".sql")) sql.exec(readFileSync("migrations-data/" + file, "utf8"));
  const receipt = JSON.parse(readFileSync(join(dir, "stage", "receipt.json"), "utf8")) as { order: string[] };
  for (const file of receipt.order) if (file !== "prune.sql") sql.exec(readFileSync(join(dir, "stage", file), "utf8"));
});
after(() => { sql?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

test("D201: regional and county breakdowns separate reversed dates from ended contracts", async () => {
  const content = await page();
  const network = text(sectionOf(content, "network"));
  assert.match(network, /1,953 ended · 55 not yet started · 90 excluded for reversed dates/);
  assert.match(content, /415 records/);
  assert.doesNotMatch(content, /2,043 ended|431 records/);
  const counties = text(sectionOf(content, "counties"));
  assert.match(counties, /Ended contracts Reversed dates/);
  assert.match(counties, /Philadelphia [^]*?1,258 81 /);
  assert.match(counties, /Nine counties [^]*?1,953 90 /);
  assert.match(text(sectionOf(content, "by-year")), /first end date in this export is Oct 11, 2016/);
  assert.match(text(await page("county=42101")), /1,258 ended · 34 not yet started · 81 excluded for reversed dates/);
});

test("D063: a hospital registered outside the nine counties lists its contracts, marked so, with no profile link", async () => {
  const outside = ["083300", "310032", "390044", "080001", "390100", "313300"];
  const records = jsonl("drug-pricing-340b/records-hrsa-340b-outside-hospitals.jsonl").filter((r) => r.record_type === "340b-contract-pharmacy");
  const reading = records.filter((r) => r.subject_id === "facility:390044");
  const active = reading.filter((r) => r.fields.contract_status === "active");
  assert.ok(active.length >= 5, "the committed records hold Reading's active contracts");
  const content = await page("subject=facility:390044");
  const network = sectionOf(content, "network");
  assert.match(network, /Pharmacy contracts · Reading Hospital/);
  assert.match(network, /registered outside the nine counties/);
  const table = network.slice(network.indexOf('aria-label="Contracts of Reading Hospital"'));
  const shown = rowsOf(table).filter((row) => /Active in the register/.test(row));
  assert.equal(shown.length, Math.min(50, active.length));
  assert.ok(shown.every((row) => /registered outside/.test(row)));
  const firstActive = [...active].sort((p, q) => `active:${p.fields.pharmacy_name_as_reported}`.localeCompare(`active:${q.fields.pharmacy_name_as_reported}`))[0]!;
  assert.ok(text(table).toLowerCase().includes(firstActive.fields.pharmacy_name_as_reported.toLowerCase()));
  for (const ccn of outside) assert.doesNotMatch(await page(`subject=facility:${ccn}`), new RegExp(`view=hospital&amp;id=facility:${ccn}`), ccn);
  assert.match(content, /Reading Hospital \(registered outside\)/, "offered in the hospital filter, labelled");
});

test("D055: exactly 12% is called the cap, with the low-income patient percentage and its year end", async () => {
  const content = await page();
  const dsh = sectionOf(content, "dsh");
  const kensington = rowsOf(dsh).find((row) => /Kensington/i.test(row)) ?? "";
  assert.match(kensington, /12\.00 · at the 12% cap/);
  assert.match(kensington, /96\.00 · year ended Jun 30, 2023/);
  const one = sectionOf(await page("subject=facility:390025"), "network");
  assert.match(text(one), /At the 12% cap · low-income patient percentage 96\.00% \(year ended Jun 30, 2023\)/);
  const caps = jsonl("drug-pricing-340b-reviews/records.jsonl").filter((r) => r.record_type === "340b-dsh-at-cap");
  assert.equal(caps.length, 6);
  assert.equal(rowsOf(dsh).filter((row) => /12\.00 · at the 12% cap/.test(row)).length, 6, "one table row per hospital at the cap");
});

test("D219: St. Luke's Upper Bucks says the register and the cost report disagree, with both figures and dates", async () => {
  for (const content of [await page(), await page("subject=facility:390035")]) {
    const said = text(content);
    assert.match(said, /St\. Luke's Hospital - Upper Bucks Campus · The register and the cost report disagree\./i);
    assert.match(said, /registration ends Jan 1, 2027, reason “DSH percentage below statutory minimum”, last edited Dec 2, 2026/);
    assert.match(said, /11\.99% \(year ended Jun 30, 2023\), 13\.42% \(year ended Jun 30, 2024\), 14\.89% \(year ended Jun 30, 2025\)/);
  }
});

test("D192: disclosed amounts sit under their kind, never ranked across kinds; distinguish unread notices from searches without a match", async () => {
  const content = await page();
  const disclosed = sectionOf(content, "disclosures");
  const headings = [...disclosed.matchAll(/<h3 class="p340b-kind">([^<]+)<\/h3>/g)].map((m) => m[1]!);
  assert.deepEqual(headings, [
    "drug savings a hospital claims (its own estimate) · 1", "Medicare remedy payment (one payment for 2018 to 2022) · 2",
    "No amount stated · 10", "program revenue a hospital reported for a year · 6"]);
  const filings = jsonl("drug-pricing-340b-disclosures/records.jsonl");
  assert.equal(filings.length, 19);
  const unpriced = disclosed.split('<h3 class="p340b-kind">No amount stated')[1]!.split("<h3")[0]!;
  for (const filing of filings) {
    const link = "&amp;id=" + encodeURIComponent(filing.id) + '"';
    assert.equal(occurrences(disclosed, link), 1, filing.id);
    assert.equal(unpriced.includes(link), filing.fields.amount_usd === null, filing.id);
  }
  const kinds = disclosed.split('<h3 class="p340b-kind">').slice(1).map((part) => [...part.matchAll(/<b>\$([\d,]+)<\/b>/g)].map((m) => Number(m[1]!.replaceAll(",", ""))));
  for (const amounts of kinds) assert.deepEqual(amounts, [...amounts].sort((p, q) => q - p), "ranked inside a kind only");
  assert.deepEqual(kinds.map((a) => a.length), [1, 2, 0, 6]);
  assert.ok(kinds[0]![0]! > kinds[1]![0]!, "the largest amount overall is not listed first because kinds are not ranked together");
  assert.match(text(disclosed), /Penn|University of Pennsylvania/i);
  const notices = sectionOf(content, "notices");
  const rows = rowsOf(notices.slice(notices.indexOf("<tbody>")));
  assert.equal(rows.length, 36);
  for (const name of ["AbbVie", "Eisai", "Sumitomo"]) assert.match(rows.find((r) => r.startsWith(name)) ?? "", /No effective date found in the text read$/, name);
  assert.match(rows.find((r) => r.startsWith("Amgen")) ?? "", /Jun 1, 2026; Nov 15, 2026$/);
  assert.equal(rows.filter((r) => /No effective date found in the text read$/.test(r)).length, 3);
  assert.match(rows.find(r => r.startsWith("Leo")) ?? "", /Notice text unread$/);
  assert.ok(rows.every((r) => /Notice text unread$|No effective date found in the text read$|\b20\d\d$/.test(r)));
});

test("D268: audits use the one label list and show the published number and the matched registration", async () => {
  const content = await page("audit_rows=all");
  const audits = sectionOf(content, "audits");
  const items = audits.split('<li class="p340b-audit-item">').slice(1);
  assert.equal(items.length, 32);
  const groups = new Set(jsonl("drug-pricing-340b-reviews/records.jsonl").find((r) => r.record_type === "340b-audit-label-map")!.fields.groups as string[]);
  assert.equal(groups.size, 7);
  for (const item of items) {
    const findings = item.slice(item.indexOf("<dt>Published findings</dt>"), item.indexOf("</dd>", item.indexOf("<dt>Published findings</dt>")));
    for (const label of [...findings.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1]!)) assert.ok(groups.has(label), label);
    assert.match(item, /<dt>340B ID as published<\/dt>/);
    assert.match(item, /<dt>Matched registration<\/dt>/);
  }
  const cam = items.find((item) => item.includes("CH0211280"))!;
  assert.match(text(cam), /340B ID as published CH0211280 .*Matched registration CH021280 The publisher prints CH0211280; the registration in the export is CH021280\./);
  const crozer = items.find((item) => /FY 2014/.test(item) && /Crozer/i.test(item))!;
  assert.match(text(crozer), /Matched registration Took part earlier; registration not in the current export/);
  assert.doesNotMatch(content, /Audits by fiscal year/, "no yearly trend is drawn");
  assert.match(text(audits), /no yearly trend is drawn/);
});

test("D274: each remedy comparison shows what it includes; Penn's $129 million is a Medicare remedy payment record", async () => {
  const remedy = sectionOf(await page(), "remedy");
  const said = text(remedy);
  assert.match(said, /University of Pennsylvania Health System \$129,000,000\.00 · Medicare remedy payment record in the hospital’s statement, Jul 1, 2023 to Jun 30, 2024 \$125,412,289\.66 · 4 hospitals/);
  assert.match(said, /Hospital of Univ of Pennsylvania \$85,689,413\.90.*Chester County Hospital \$21,868\.80/);
  assert.match(said, /\$3,587,710\.34/);
  assert.match(said, /which ones was not checked/);
  assert.match(said, /Cooper University Hospital \$28,249,000\.00 .* \$28,249,101\.43 .* \$101\.43/);
  assert.match(said, /Temple University Hospital \$130,000,000\.00 · savings the hospital estimates for one year \$14,521,769\.64 .* Not compared/);
  assert.doesNotMatch(said, /settlement/i);
});

test("D220: the 2018 to 2022 payment has its own table with the number of hospitals paid, apart from the county counts", async () => {
  const content = await page();
  const counties = sectionOf(content, "counties");
  assert.doesNotMatch(text(counties), /remedy|payment/i);
  const remedy = sectionOf(content, "remedy");
  assert.match(remedy, /<h2 class="label-row">One payment for 2018 to 2022/);
  const rows = rowsOf(remedy.slice(remedy.indexOf("<tbody>"), remedy.indexOf("</tbody>")));
  assert.equal(rows.length, 10);
  assert.ok(rows.includes("Philadelphia 12 $178,892,593.12"));
  assert.equal(rows.at(-1), "Nine counties 30 $227,238,403.97");
  assert.match(text(remedy), /30 of 70 listed hospitals were paid more than \$0/);
  const camden = await page("county=34007");
  assert.deepEqual(rowsOf(sectionOf(camden, "remedy").split("<tbody>")[1]!.split("</tbody>")[0]!), ["Camden 3 $30,177,464.79"]);
});

test("D076: the seven earlier participants say so with evidence; the others say which export they are not in", async () => {
  const content = await page();
  const earlier = sectionOf(content, "earlier");
  const rows = rowsOf(earlier.slice(earlier.indexOf("<tbody>")));
  const prior = jsonl("drug-pricing-340b/records-hrsa-340b-prior-participation.jsonl");
  assert.equal(rows.length, 7);
  assert.equal(prior.length, 7);
  for (const row of rows) assert.match(row, /Took part earlier; registration not in the current export/);
  assert.ok(rows.some((r) => /Inspira Medical Center Elmer .*\$2,476\.50, 2018 to 2022/.test(r)));
  assert.ok(rows.some((r) => /Crozer Chester Medical Center .*HRSA covered entity audit, FY 2014, 340B ID DSH390180; dates of participation not read/.test(r)));
  const dsh = rowsOf(sectionOf(content, "dsh"));
  assert.ok(dsh.some((r) => /Lower Bucks Hospital .*not in the export of Dec 23, 2026/.test(r)), "a hospital with no evidence of taking part");
  assert.ok(dsh.some((r) => /Roxborough Memorial Hospital .*took part earlier; registration not in the current export/i.test(r)));
  assert.ok(!dsh.some((r) => /no registration/i.test(r)));
});

test("D216: the 17 active contracts at closed stores say the store is closed while the register lists them", async () => {
  const closed = sectionOf(await page(), "closed-stores");
  const rows = rowsOf(closed.slice(closed.indexOf("<tbody>")));
  assert.equal(rows.length, 17);
  assert.equal(jsonl("drug-pricing-340b/records-hrsa-340b-pharmacy-status.jsonl").length, 17);
  for (const row of rows) assert.match(row, /Active in the register Store closed · Bisnow Oct 6, 2025; Total Retail Oct 7, 2025$/);
  assert.match(text(closed), /active means active in the register/);
});

test("D051: the parent company groups contracts and the filed name stays visible", async () => {
  const content = await page("subject=facility:390174");
  const network = sectionOf(content, "network");
  const companies = rowsOf(network.slice(network.indexOf('aria-label="Largest pharmacy companies by active contracts"')).split("</table>")[0]!);
  assert.ok(companies.some((r) => /^CVS Health Corporation Pennsylvania CVS Pharmacy, .*New Jersey CVS Pharmacy.* 99$/.test(r)));
  assert.equal(companies.filter((r) => /^CVS Health Corporation/.test(r)).length, 1);
  assert.equal(companies.filter((r) => /^Walgreens Boots Alliance/.test(r)).length, 1);
  const contracts = rowsOf(network.slice(network.indexOf('aria-label="Contracts of')));
  assert.ok(contracts.some((r) => /^Accredo Health Group Inc The Cigna Group /.test(r)), "filed name beside the parent");
  const filed = jsonl("drug-pricing-340b/records-hrsa-340b-pharmacy-parents.jsonl").filter((r) => r.fields.parent_company === "CVS Health Corporation");
  assert.ok(filed.length > 5 && filed.every((r) => r.fields.parent_evidence.length), "each parent rests on a published subsidiary list");
});

test("D218: every place that compares contracts says a contract does not show prescriptions or dollars", async () => {
  const overview = await page();
  for (const id of ["counties", "network", "closed-stores"]) assert.ok(sectionOf(overview, id).includes(notice), id);
  const hospital = await page("subject=facility:390174");
  assert.ok(sectionOf(hospital, "network").includes(notice));
  assert.ok(sectionOf(hospital, "counties").includes(notice));
});

test("the page prints no load date, and one chosen hospital adds one indexed read for its contracts", async () => {
  reads = [];
  const overview = await page();
  const base = reads.length;
  assert.doesNotMatch(overview, /date added|added on|loaded/i);
  reads = [];
  await page("subject=facility:390044");
  const added = reads.filter((r) => /commons_entity_items/.test(r.text) && /contract-pharmacies/.test(r.text));
  assert.equal(added.length, 1, "one keyed read of the contract list");
  for (const read of reads.filter((r) => /commons_entit/.test(r.text))) {
    const plan = (sql.prepare("EXPLAIN QUERY PLAN " + read.text).all(...read.args as never[]) as { detail: string }[]).map((r) => r.detail);
    // A hospital can be one of several on a filing. Inspect only the short list
    // inside each keyed disclosure. Persistent tables must still use indexes.
    const scans = plan.filter((line) => /^SCAN /.test(line));
    if (read.text.includes("json_each(i.body,'$.entity_ids')")) {
      assert.ok(plan.some(line => /^SEARCH i USING PRIMARY KEY .*generation=\? AND kind=\? AND id=\? AND collection=\? AND key>\? AND key<\?/.test(line)), plan.join(" | "));
      assert.deepEqual(read.args.slice(1, 3), ["disclosure:", "disclosure;"]);
      assert.equal(scans.length, 1);
      assert.match(scans[0]!, /^SCAN json_each VIRTUAL TABLE INDEX /);
    } else {
      assert.deepEqual(scans, [], `${read.text.slice(0, 60)}: ${plan.join(" | ")}`);
    }
  }
  assert.ok(reads.length <= base + 3, `${reads.length} reads against ${base} for the overview`);
});
