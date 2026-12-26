// The nine counties, the priorities a reader can put in order, and what an order settles.
import { q, COUNTIES, fmt } from "../shared/page.js";
import { steps, settle } from "./standing.js";
export { COUNTIES };
export const IDS = Object.keys(COUNTIES), name = (c) => COUNTIES[c], MOST = 6;
const pct = (d) => (v) => fmt.pct(v, d), one = (v) => fmt.n(v, 1), per = (v) => fmt.n(v, 0);
/* id: field, which end counts as more of it, name, unit under the name, years, exact unit, how a figure is written, unit for the download.
   The database holds shares as percent and providers per 100,000. Where a figure joins two years, the years are the publisher's own; the database holds only the first and last. */
export const M = {
  life: ["v147", 1, "Long life", "years at birth", "2020–2022", "life expectancy at birth, in years", one, "years"],
  housing: ["v154", -1, "Lighter housing costs", "pay half of income or more", "2019–2023", "households that spend half their income or more on housing", pct(1), "%"],
  commute: ["v137", -1, "Shorter solo drives", "over 30 minutes, lone drivers", "2019–2023", "of workers who drive alone, those who take over 30 minutes", pct(1), "%"],
  doctors: ["v004", 1, "More doctors", "primary care, per 100,000", "2021", "primary care physicians per 100,000 residents", per, "per 100,000"],
  parks: ["v179", 1, "Parks close by", "live within half a mile", "2020 and 2024", "residents who live within half a mile of a park", pct(1), "%"],
  income: ["v063", 1, "Higher income", "median household", "2023 and 2019–2023", "median household income", (v) => fmt.usd(v), "$"],
  uninsured: ["v085", -1, "Fewer uninsured", "of people under 65", "2022", "people under 65 without health insurance", pct(1), "%"],
  stays: ["v005", -1, "Fewer preventable stays", "per 100,000, traditional Medicare", "2022", "preventable hospital stays per 100,000 adults on traditional Medicare, age-adjusted", (v) => fmt.n(v), "per 100,000"],
  mammograms: ["v050", 1, "More mammograms", "women 65–74, traditional Medicare", "2022", "women aged 65 to 74 on traditional Medicare who had a mammogram in the year", pct(0), "%"],
  flu: ["v155", 1, "More flu shots", "of people on traditional Medicare", "2022", "people on traditional Medicare who had a flu shot in the year", pct(0), "%"],
  dentists: ["v088", 1, "More dentists", "per 100,000", "2022", "dentists per 100,000 residents", per, "per 100,000"],
  overdose: ["v138", -1, "Fewer overdose deaths", "per 100,000 a year", "2020–2022", "drug overdose deaths per 100,000 residents a year", one, "per 100,000"],
  homicide: ["v015", -1, "Fewer homicides", "per 100,000 a year", "2016–2022", "homicides per 100,000 residents a year", one, "per 100,000"],
  childpoverty: ["v024", -1, "Less child poverty", "of children", "2023 and 2019–2023", "children in poverty", pct(1), "%"],
  childcare: ["v171", -1, "Cheaper child care", "two children, of income", "2023 and 2024", "cost for two children as a share of the median household income", pct(1), "%"],
  air: ["v125", -1, "Cleaner air", "fine particles, µg/m³", "2020", "fine particles, daily average in micrograms per cubic meter", one, "µg/m³"],
};
export const raw = {}, points = {};
export let source;
export async function load() {
  const [rows, [d]] = await Promise.all([q("values"), q("source")]); source = d;
  for (const [k, [m, way]] of Object.entries(M)) {
    const mine = rows.filter((r) => r.m === m && r.v !== null), at = Object.fromEntries(mine.map((r) => [r.c, r])); if (mine.length !== IDS.length || !IDS.every((c) => at[c])) { delete M[k]; continue; }
    const v = mine.map((r) => r.v), lo = Math.min(...v), hi = Math.max(...v), f = (x) => hi === lo ? 50 : ((way > 0 ? x - lo : hi - x) / (hi - lo)) * 100;
    raw[k] = at; points[k] = Object.fromEntries(IDS.map((c) => { const r = at[c], e = [f(r.low ?? r.v), f(r.high ?? r.v)]; return [c, { v: f(r.v), lo: Math.min(...e), hi: Math.max(...e) }]; }));
  }
}
const kept = new Map();
export function order(keys) {
  const id = keys.join(); if (kept.has(id)) return kept.get(id);
  const of = (w) => Object.fromEntries(IDS.map((c) => [c, steps(keys.map((k) => points[k][c][w]))])), V = of("v"), L = of("lo"), H = of("hi"), S = settle(V, L, H);
  S.keys = keys; for (const id in S.rel) if (S.rel[id] === "firm" && !ranged(keys, ...id.split(">"))) S.rel[id] = "partly"; S.count = (kind) => Object.values(S.rel).filter((x) => x === kind).length;
  S.V = V; S.L = L; S.H = H; S.firsts = IDS.filter((c) => S.places[c][0] === 1); kept.set(id, S); return S;
}
/** Does every one of these priorities have a published 95% range for both? */
export const ranged = (keys, a, b) => keys.every((k) => [a, b].every(c => Number.isFinite(raw[k][c].low) && Number.isFinite(raw[k][c].high)));
/** Points by which a is ahead of b once the first i + 1 priorities count equally, and how far the published ranges bear it out:
    ranges = their far ends put the other ahead; partly = they do not, but a priority counted here has no range; firm = every range holds it. */
export const lead = (S, a, b, i) => { const by = S.V[a][i] - S.V[b][i], holds = by > 0 ? S.L[a][i] >= S.H[b][i] - 1e-9 : S.L[b][i] >= S.H[a][i] - 1e-9; return { by, kind: !holds ? "ranges" : ranged(S.keys.slice(0, i + 1), a, b) ? "firm" : "partly" }; };
export const show = (k, c) => M[k][6](raw[k][c].v);
export const range = (k, c) => { const r = raw[k][c]; return r.low == null || r.high == null ? null : `${M[k][6](r.low)} to ${M[k][6](r.high)}`; };
/** Worked out by the source from a statistical model, by the mark on the figures. */
export const modeled = (k) => IDS.some(c => /modeled/.test(raw[k][c].marks));
/** The publisher's 2025 note advises caution in comparing these across states. */
const CARE = new Set(["income", "uninsured", "childpoverty", "childcare"]); export const careful = (k) => CARE.has(k);
/** The county's own page at the publisher. */
export const page = (c) => `https://www.countyhealthrankings.org/health-data/${c.startsWith("42") ? "pennsylvania" : "new-jersey"}/${name(c).toLowerCase()}?year=2025`;
export const nth = (n) => `${n}${["th", "st", "nd", "rd"][n] ?? "th"}`;
export const span = ([a, b]) => (a === b ? nth(a) : `${nth(a)}–${nth(b)}`);
export const listed = (a, w = "or") => (a.length < 3 ? a.join(` ${w} `) : `${a.slice(0, -1).join(", ")} ${w} ${a.at(-1)}`);
