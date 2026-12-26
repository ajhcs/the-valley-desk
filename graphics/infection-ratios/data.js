// The measures Medicare publishes with a 95% range, and what follows from the ranges. Nothing here is estimated.
import { show, short } from "../shared/names.js";
const PSI = "per 1,000 Medicare stays, risk-adjusted", HAI = "cases ÷ cases predicted for each hospital, all patients", OP = "per 100 patients given it, within 30 days, risk-adjusted", OP32 = "per 1,000 colonoscopies, within 7 days, Medicare patients 65 and over, risk-adjusted", OP36 = "visits within 7 days ÷ the number expected for each hospital";
// which measures, the kind, what a figure is, its short unit, what was counted, Medicare's file, the name of the line at 1
const FAMILY = [[/^HAI/, "infections", "times its prediction", "", "cases predicted", "77hc-ibv8", "predicted"], [/^OP_35/, "chemotherapy", "per 100 patients", " per 100", "patients", "632h-zaca"], [/^OP_32/, "colonoscopy", "per 1,000 colonoscopies", " per 1,000", "colonoscopies", "632h-zaca"], [/^OP_36/, "outpatient surgery", "times expected", "", "surgeries", "632h-zaca", "expected"],
  [/^ISCMR/, "surgery and safety", "deaths per 1,000", " per 1,000", "patients", "ynj2-r877"], [/^PSI/, "surgery and safety", "per 1,000 stays", " per 1,000", "stays", "ynj2-r877"]];
// id, name in the title, unit on the scale, unit after a figure, decimals as published
export const MEASURES = [
  ["HAI_6", "C. diff infections", HAI, "×", 3], ["PSI_03", "pressure injuries", PSI, "", 2], ["ISCMR", "deaths after surgical complications", "per 1,000 Medicare patients with a complication, risk-adjusted", "", 2],
  ["PSI_15", "accidental cuts in abdominal surgery", PSI, "", 2], ["HAI_1", "central line infections", HAI, "×", 3], ["HAI_2", "urinary catheter infections", HAI, "×", 3], ["PSI_13", "sepsis after surgery", PSI, "", 2],
  ["HAI_5", "MRSA bloodstream infections", HAI, "×", 3], ["PSI_10", "kidney injury after surgery", PSI, "", 2], ["OP_35_ADM", "hospital stays after chemotherapy", OP, "", 1], ["PSI_11", "breathing failure after surgery", PSI, "", 2],
  ["HAI_3", "infections after colon surgery", HAI, "×", 3], ["HAI_4", "infections after hysterectomy", HAI, "×", 3], ["OP_35_ED", "emergency visits after chemotherapy", OP, "", 1], ["PSI_06", "collapsed lungs", PSI, "", 2],
  ["PSI_08", "falls that broke a bone", PSI, "", 2], ["PSI_09", "bleeding after surgery", PSI, "", 2], ["PSI_12", "blood clots around surgery", PSI, "", 2], ["PSI_14", "wounds that reopened", PSI, "", 2],
  ["OP_32", "hospital visits after colonoscopy", OP32, "", 1], ["OP_36", "hospital visits after outpatient surgery", OP36, "×", 1],
].map(([id, name, unit, after, d]) => { const F = FAMILY.find(([re]) => re.test(id)); return { id, name, unit, after, d, family: F[1], per: F[2], each: F[3], base: F[4], set: F[5], line: F[6] ?? "", title: name[0].toUpperCase() + name.slice(1) }; });
/** When each kind of measure was counted, from the records: "infections, 2025; …". */
export const periods = () => { const by = Map.groupBy(MEASURES, (m) => m.when); return [...by].sort((a, b) => b[1][0].to.localeCompare(a[1][0].to) || a[1].length - b[1].length).map(([, l]) => `${[...new Set(l.map((m) => m.family))].join(" and ")}, ${l[0].years}`).join("; "); };
const WHY = { 1: "too few patients", 7: "no such patients", 12: "does not apply", 13: "too few cases predicted" };
const day = (t) => new Date(`${t}T00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export const apart = (x, y) => x.lo > y.hi || y.lo > x.hi;
/** The space between two ranges, or what they share, as published to the last decimal. */
export const between = (m, x, y) => +(Math.max(x.lo, y.lo) - Math.min(x.hi, y.hi)).toFixed(m.d);
export const fig = (m, v) => `${v.toFixed(m.d)}${m.after}`;
export const span = (m, r) => `${r.lo.toFixed(m.d)}–${r.hi.toFixed(m.d)}`;
export const pairOf = (m, a, b) => { const x = m.by.get(a), y = m.by.get(b); return x && y ? { x, y, apart: apart(x, y), by: between(m, x, y) } : null; };

export function read(rows, hospitals) {
  const H = hospitals.map((h) => ({ id: h.id, name: show(h.id), short: short(h.id), county: h.county, ccn: h.id.split(":")[1] })), by = new Map(H.map((h) => [h.id, h]));
  for (const m of MEASURES) {
    const own = rows.filter((r) => r.k === m.id && by.has(r.id)), has = (r) => r.v !== null && r.hi !== null && (r.lo !== null || r.v === 0);
    // no lower limit is published where no case was seen; the range then starts at zero
    m.list = own.filter(has).map((r) => ({ ...r, noLow: r.lo === null, lo: r.lo ?? 0 })).sort((x, y) => x.v - y.v || x.hi - y.hi || x.lo - y.lo || by.get(x.id).short.localeCompare(by.get(y.id).short));
    m.by = new Map(m.list.map((r) => [r.id, r])); m.at = new Map(m.list.map((r, i) => [r.id, i]));
    m.gone = H.filter((h) => !m.by.has(h.id)).map((h) => ({ id: h.id, why: WHY[own.find((r) => r.id === h.id)?.note] ?? "not available" })); m.why = new Map(m.gone.map((g) => [g.id, g.why]));
    m.pairs = []; m.list.forEach((x, i) => m.list.slice(i + 1).forEach((y) => m.pairs.push({ id: `${x.id}+${y.id}`, x, y, apart: apart(x, y), by: between(m, x, y) })));
    m.n = m.pairs.filter((p) => p.apart).length; const ps = own[0]?.ps, pe = own[0]?.pe;
    if (!ps || !pe || own.some(r => r.ps !== ps || r.pe !== pe)) throw Error("Inconsistent reporting period for " + m.id);
    m.when = `${day(ps).replace(ps.slice(0, 4) === pe.slice(0, 4) ? / \d+$/ : /$^/, "")} to ${day(pe)}`; m.from = ps; m.to = pe; const whole = ps.endsWith("-01-01") && pe.endsWith("-12-31"); m.years = !whole ? m.when : ps.slice(0, 4) === pe.slice(0, 4) ? ps.slice(0, 4) : `${ps.slice(0, 4)} to ${pe.slice(0, 4)}`;
  }
  return { H, by };
}
