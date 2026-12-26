import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { drawingData } from "../src/data/commons-drawings";
import scans from "../scripts/regional-data/irs-990/scan-expenses.json" with { type: "json" };
import words from "../drawings/finances/filed-words.json" with { type: "json" };
// @ts-expect-error The drawing is plain JavaScript.
import { filingSources, flags, full, gather } from "../drawings/finances/returns.js";

type Status = {
  return_id: string; ein: string; period_start: string; period_end: string;
  replaced_by: string | null; current_return: boolean; amended_return_marked: boolean;
};
const status: Status[] = JSON.parse(readFileSync("scripts/regional-data/irs-990/return-status.json", "utf8"));
const amounts = new Map<string, Record<string, number>>(JSON.parse(readFileSync("scripts/regional-data/irs-990/amounts.json", "utf8")));
function filing(x: Status) {
  const id = x.return_id, labels = words[id as keyof typeof words];
  const v = amounts.get(id)!;
  return {
    id, s: x.period_start, e: x.period_end, url: "https://example.org/" + id,
    marked: labels ? ("amended" in labels ? labels.amended : 0) : null, replaced: Number(!!x.replaced_by),
    words: labels, more: {}, lines: {},
    v: { revenue: v["total-revenue"], expenses: v["total-expenses"], assets: v["total-assets"], debts: v["total-liabilities"], net: v["total-assets"] - v["total-liabilities"] },
  };
}
const chart = (returns: ReturnType<typeof filing>[]) => gather({ ein: "123456789", who: { name: "Test", filer: "Test" }, sites: [], returns });

test("same-period returns retain both sources and never infer filing order from the IRS number", () => {
  const groups = new Map<string, Status[]>();
  for (const x of status) {
    const key = [x.ein, x.period_start, x.period_end].join("/");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(x);
  }
  const pairs = [...groups.values()].filter((v) => v.length > 1);
  let unknown = 0;
  for (const pair of pairs) {
    const current = pair.filter((x) => x.current_return);
    const shown = current[0] ?? pair.find((x) => x.amended_return_marked)!;
    if (!current.length) unknown++;
    for (const rows of [pair, [...pair].reverse()]) {
      const files = rows.map(filing);
      const { list } = chart(files);
      assert.equal(list.length, 1);
      const [r] = list;
      assert.equal(r.id, shown.return_id);
      assert.equal(r.unordered, !current.length);
      assert.deepEqual(r.v, filing(shown).v);
      const labels = flags(r).join(", "), sources = filingSources(r);
      assert.deepEqual(sources.map((s: {url: string}) => s.url).sort(), files.map((f) => f.url).sort());
      assert.equal(labels.includes("filing order unknown"), !current.length);
      if (!current.length) {
        assert.match(labels, /marked amendment shown/);
        assert.doesNotMatch(JSON.stringify([labels, sources]), /first filed|filed again|replaced|later return|latest/i);
      }
      if (r.id === "201222849349300022") {
        assert.match(sources[0].totals, /net assets \$16,636,028/);
        assert.match(sources[1].totals, /net assets \$41,396,196/);
      }
    }
  }
  assert.equal(unknown, 6);
});

test("documented replacement wins over a marked amendment and an ambiguous tie is disclosed", () => {
  const a = filing(status[0]!), b = { ...a, id: "999999999999999999" };
  assert.equal(chart([{ ...a, marked: 1, replaced: 1 }, b]).list[0].id, b.id);
  const [tie] = chart([b, a]).list;
  assert.match(flags(tie).join(", "), /filing order unknown, lowest file number shown/);
});

test("line 24 keeps the XML zero, scan entries and absent values distinct", async () => {
  const row = filing(status.find((x) => x.return_id === "201341339349301914")!);
  const measures = JSON.parse(readFileSync("scripts/regional-data/irs-990/measures.json", "utf8"));
  const detail: Record<string, number> = Object.fromEntries(Object.entries(amounts.get(row.id)!).flatMap(([k, v]) => {
    const field = measures[k].paths[0].slice(7);
    return /^(OtherExpenses\[\d\]|AllOtherExpenses)\/Total$/.test(field) ? [[field, v]] : [];
  }));
  assert.equal(detail["OtherExpenses[1]/Total"], 0);
  const total = Object.values(detail).reduce((a, b) => a + b, 0);
  const zero = { ...row, more: detail, lines: detail, v: { ...row.v, othexp: total, expenses: total } };
  const absent = { ...zero, id: "999999999999999999", s: "2012-07-01", e: "2013-06-30", more: { ...detail, "OtherExpenses[1]/Total": null } };
  const hosp = chart([zero, absent]), [r, next] = hosp.list;
  const subs = r.money.B.find((p: {id:string}) => p.id === "other-expenses").lines[0].subs;
  const named = subs.find((x: {n:string}) => x.n === "24a");
  assert.equal(named.name, "Early extinguishment of debt");
  assert.equal(full(named.v), "$0");
  assert.equal(next.rest.some((x: {n:string}) => x.n === "24a"), false);

  // Browser modules install event listeners at import. No DOM or download is needed to serialize the file.
  const browser = { addEventListener() {}, matchMedia: () => ({ matches: false }), innerWidth: 900, document: { createElement: () => ({ getContext: () => null }) } };
  const installed = Object.keys(browser).filter((k) => !(k in globalThis));
  for (const k of installed) Reflect.set(globalThis, k, Reflect.get(browser, k));
  try {
    const { returnFile } = await import("../drawings/finances/list.js");
    const { csv } = await import("../drawings/shared/evidence.js");
    const exportOf = (h: typeof hosp) => returnFile({ hosp: h, r: h.list[0], view: "money" }, { isOpen: true, rows: h.list.map((r: object) => ({ r })) });
    const file = (h: typeof hosp) => csv(exportOf(h));
    const text = file(hosp);
    assert.match(text, /,0,Early extinguishment of debt,/);
    assert.match(text, /,no amount reported,no amount reported,/);
    const reviews = JSON.parse(readFileSync("scripts/regional-data/irs-990/reviewed-scans.json", "utf8"));
    assert.equal(Object.keys(scans).length, 3);
    const payroll: Record<string, number> = { "210635001": 65900894, "221773439": 145446398, "223612265": 26789025 };
    const sums: Record<string, number> = { "210635001": 64857940, "221773439": 71640075, "223612265": 20474582 };
    for (const [id, scan] of Object.entries(scans)) {
      assert.equal(scan.lines.reduce((sum, l) => sum + l.v, 0), sums[scan.ein]);
      assert.ok(scan.lines.every((l) => l.name.length > 0));
      const review = reviews.find((s: {file: string}) => scan.url.endsWith("/" + s.file));
      assert.equal(scan.sha256, review.sha256);
      assert.equal(review.amended_return_marked, null);
      assert.deepEqual(scan.lines.map((x) => x.n), ["24a", "24b", "24c", "24d", "24e"]);
      const report = { id, s: review.period_start, e: review.period_end, url: scan.url };
      const expenses = amounts.get(id)!["total-expenses"];
      const observed = review.cells.map(([, , key, v]: [number, string, string, number]) => ({ id, f: key.slice(7), v, replaced: 0 }));
      const db = { prepare(sql: string) {
        const results = sql.includes("institution_reports") ? [report] : sql.includes("observations") ? observed : [];
        return { bind: () => ({ all: async () => ({ results }) }) };
      } };
      const fromScan = async () => gather(await drawingData(db as unknown as Parameters<typeof drawingData>[0], "finances/" + scan.ein));
      const h = await fromScan(), [r] = h.list;
      assert.equal(r.marked, null);
      assert.equal(r.money.b, expenses);
      assert.deepEqual(r.lines, {});
      assert.deepEqual(r.rest, []);
      const text = file(h);
      for (const { name, v } of scan.lines.slice(0, 4)) assert.ok(text.includes(`,${v},${name},`));
      assert.equal(scan.lines[4]!.name, "All other expenses");
      assert.ok(text.includes(`,${scan.lines[4]!.v},`));
      // A sibling XML form creates detail columns even when the scan only has the Part I subtotal.
      const sibling = { ...row, s: "2010-01-01", e: "2010-12-31", words: { e: "Fifth cost" },
        v: { ...row.v, invest: 110, revenue: 110, pay: 200, othexp: 23, expenses: 223 },
        lines: { "InvestmentIncome/TotalRevenueColumn": 110, "CompCurrentOfficersDirectors/Total": 16, "OtherSalariesAndWages/Total": 184, "OtherExpenses[5]/Total": 23 }, more: { "OtherExpenses[5]/Total": 23 } };
      const mixed = chart([sibling, r]), [xml, scanRow] = mixed.list;
      const columns = exportOf(mixed).columns;
      const field = (key: string, form: object) => columns.find((c: {id: string}) => c.id === key).value({ r: form });
      assert.equal(field("pay", scanRow), payroll[scan.ein]);
      assert.equal(field("grants", scanRow), scan.ein === "221773439" ? 637000 : 0);
      assert.equal(field("other-including-services", scanRow), expenses - r.v.pay - r.v.grants - r.v.members);
      assert.equal(field("services", scanRow).gap, "unreported");
      assert.equal(field("other-expenses", scanRow).gap, "unreported");
      assert.equal(field("24e", scanRow), scan.lines[4]!.v);
      assert.equal(field("24ew", scanRow), "All other expenses");
      assert.equal(field("24ew", xml), "Fifth cost");
      for (const [key, xmlValue] of Object.entries({ moneyA3: 110, moneyB5: 16, moneyB7: 184, moneyB24: 23 })) {
        assert.equal(field(key, scanRow).word, "not in our collection");
        assert.equal(field(key, xml), xmlValue);
      }
      assert.ok(scanRow.money.B[0].noDetail);
      assert.equal(xml.money.B[0].noDetail, false);
      report.url += "-other";
      assert.equal((await fromScan()).list[0].scan24, undefined);
    }
    const pair = file(chart(status.filter((x) => x.ein === "231352156" && x.period_end === "2010-06-30").map(filing)));
    assert.match(pair, /filing order unknown, marked amendment shown/);
    assert.match(pair, /201111369349304901/);
    assert.match(pair, /201222849349300022/);
    assert.doesNotMatch(pair, /first filed|filed again|later return/i);
  } finally {
    for (const key of installed) Reflect.deleteProperty(globalThis, key);
  }
});
