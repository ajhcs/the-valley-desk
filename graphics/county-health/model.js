// The measures by the names people use, and what counts as a clear difference.
import { COUNTIES } from "../shared/page.js";

export const PA = (c) => String(c).startsWith("42"), stateOf = (c) => (PA(c) ? "Pennsylvania" : "New Jersey"), countyName = (c) => `${COUNTIES[c]} County`;
/** id: [name, of whom when it is not all adults]. */
const NAMES = {
  access2: ["No health insurance, 18–64", "adults 18 to 64"], arthritis: ["Arthritis"], binge: ["Binge drinking"], bphigh: ["High blood pressure"], bpmed: ["Blood pressure medicine", "adults with high blood pressure"],
  cancer: ["Cancer or melanoma"], casthma: ["Asthma"], chd: ["Coronary heart disease"], checkup: ["Checkup in the past year"], cholscreen: ["Cholesterol screening"], cognition: ["Cognitive disability"],
  "colon-screen": ["Colorectal screening, 45–75", "adults 45 to 75"], copd: ["Chronic lung disease (COPD)"], csmoking: ["Cigarette smoking"], dental: ["Dental visit in the past year"], depression: ["Depression"], diabetes: ["Diabetes"], disability: ["Any disability"],
  ghlth: ["Fair or poor health"], hearing: ["Hearing disability"], highchol: ["High cholesterol", "adults ever screened"], indeplive: ["Trouble living independently"], lpa: ["No leisure-time exercise"], mammouse: ["Mammogram, women 50–74", "women 50 to 74"],
  mhlth: ["Frequent mental distress"], mobility: ["Mobility disability"], obesity: ["Obesity"], phlth: ["Frequent physical distress"], selfcare: ["Self-care disability"], sleep: ["Short sleep"], stroke: ["Stroke"], teethlost: ["All teeth lost, 65 and over", "adults 65 and over"], vision: ["Vision disability"],
  emotionspt: ["Too little social support"], foodinsecu: ["Food insecurity"], foodstamp: ["Received food stamps"], housinsecu: ["Housing insecurity"], isolation: ["Social isolation"], lacktrpt: ["No reliable transportation"], shututility: ["Utility shut-off threat"],
};
const TOPICS = { Prevention: "Care and coverage", "Health Outcomes": "Conditions", "Health Risk Behaviors": "Habits", "Health Status": "General health", "Health-Related Social Needs": "Social needs" };
export const r1 = (v) => Math.round(v * 10 + 1e-7 * Math.sign(v)) / 10;

export function build(list) {
  const measures = new Map();
  for (const o of list) {
    let m = measures.get(o.id); const full = o.label.replace(/ \(Age-adjusted prevalence\)/i, "");
    if (!m) measures.set(o.id, (m = { id: o.id, name: NAMES[o.id]?.[0] ?? full.replace(/ among adults/, ""), who: NAMES[o.id]?.[1] ?? "adults", full, topic: TOPICS[o.topic] ?? o.topic, year: String(o.year), field: o.field, by: {} }));
    if (!Object.hasOwn(COUNTIES, o.county) || m.year !== String(o.year) || m.by[o.county])
      throw new Error("The county estimates do not cover one common period.");
    if (![o.low, o.value, o.high].every(Number.isFinite) || o.low < 0 || o.low > o.value || o.value > o.high || o.high > 100)
      throw new Error("The county percentage or interval is invalid.");
    m.by[o.county] = { v: o.value, lo: o.low, hi: o.high };
  }
  return measures;
}
/** Two counties on one measure. gap: points between the nearer ends of the two ranges; zero or less when they meet. */
export function pair(m, a, b) {
  const p = m.by[a], q = m.by[b], row = { m, a: p, b: q, ca: a, cb: b }; if (!p || !q) return { ...row, missing: true };
  const up = p.v > q.v || (p.v === q.v && a < b), [lo, hi] = up ? [q, p] : [p, q], gap = r1(hi.lo - lo.hi), clear = gap > 0;
  return { ...row, up, gap, clear, apart: r1(p.v - q.v), group: clear ? (up ? 0 : 2) : 1, meet: clear ? 0 : r1(Math.min(p.hi, q.hi) - Math.max(p.lo, q.lo)) };
}
/** From the widest gap one way, through the ranges that meet, to the widest gap the other way. The county that is clearly higher more often comes first, so the same two counties always give the same order. */
const byGap = (flip) => (x, y) => { const f = (r) => r.up !== flip, w = (r) => (r.clear ? r.gap : -r.meet); return (f(x) === f(y) ? (f(x) ? -1 : 1) * (w(x) - w(y)) : f(x) ? -1 : 1) || x.id.localeCompare(y.id); };
const split = (all, flip = false) => ({ rows: all.filter((r) => !r.missing).sort(byGap(flip)), missing: all.filter((r) => r.missing), order: flip ? [2, 1, 0] : [0, 1, 2] });
export const byMeasure = (measures, a, b) => { const all = [...measures.values()].filter((m) => m.by[a] || m.by[b]).map((m) => ({ ...pair(m, a, b), id: m.id, name: m.name })), n = (g) => all.filter((r) => r.group === g).length, more = n(0) - n(2); return split(all, more < 0 || (more === 0 && a > b)); };
export const byCounty = (m, a) => split(Object.keys(COUNTIES).filter((c) => c !== a).map((c) => ({ ...pair(m, a, c), id: c, name: COUNTIES[c] })));
export const groups = (rows) => [0, 1, 2].map((g) => rows.filter((r) => r.group === g));
