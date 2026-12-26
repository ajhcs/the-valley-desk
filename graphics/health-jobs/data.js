// Nine counties, their economies and their private health and social care jobs. Nothing here draws.
import { q } from "../shared/page.js";
/** Pennsylvania west of the river, New Jersey east of it. */
export const BANKS = { pa: ["42029", "42045", "42091", "42017", "42101"], nj: ["34015", "34007", "34005", "34021"] }, ORDER = [...BANKS.pa, ...BANKS.nj];
export const PARTS = ["622", "623", "621", "624"];
/** name: in the title. of: inside "share of". head: over a column. short: on a block. */
export const KINDS = {
  all: { parts: PARTS, name: "Health and social care jobs", of: "health and social care jobs", means: "Hospitals, nursing and residential care, offices and clinics, and social assistance with child day care" },
  care: { parts: ["622", "623", "621"], name: "Health care jobs", of: "health care jobs", means: "Without social assistance and child care" },
  622: { parts: ["622"], name: "Hospital jobs", of: "hospital jobs", head: "Hospitals", short: "Hospitals" },
  623: { parts: ["623"], name: "Nursing and residential jobs", of: "nursing and residential jobs", head: "Nursing and residential", stack: "Nursing and\nresidential", short: "Nursing" },
  621: { parts: ["621"], name: "Office and clinic jobs", of: "office and clinic jobs", head: "Offices and clinics", stack: "Offices and\nclinics", short: "Offices and clinics" },
  624: { parts: ["624"], name: "Social and child care jobs", of: "social and child care jobs", head: "Social and child care", stack: "Social and\nchild care", short: "Social and child care" },
};
/** per: what one unit of height stands on. */
export const BASES = {
  output: { name: "GDP", of: "GDP", short: "GDP", head: "GDP", per: 1e6, unit: "per $1 million of GDP", rate: "per $1 million", money: true, means: "Economic output, all industries, by workplace" },
  residents: { name: "residents", of: "residents", short: "population", head: "Residents", per: 100, unit: "per 100 residents", rate: "per 100 residents", means: "People who live there" },
  income: { name: "residents’ income", of: "residents’ income", short: "income", head: "Residents’ income", per: 1e6, unit: "per $1 million of income", rate: "per $1 million", money: true, means: "Personal income, by residence" },
  jobs: { name: "all private jobs", of: "all private jobs", short: "private jobs", head: "All private jobs", per: 100, unit: "per 100 private jobs", rate: "per 100", means: "Every industry, health care among them" },
};
/** The withheld parts, in words: "hospitals, nursing and social care". */
const WORDS = { 622: "hospitals", 623: "nursing", 621: "offices", 624: "social care" };
export const together = (g) => { const w = g.map((p) => WORDS[p]); return w.length > 1 ? `${w.slice(0, -1).join(", ")} and ${w.at(-1)}` : w[0] ?? ""; };
export const upper = (t) => t.slice(0, 1).toUpperCase() + t.slice(1);
const sum = (a) => a.reduce((t, x) => t + x, 0);

export async function load() {
  const [economy, jobs] = await Promise.all([q("economy"), q("jobs")]), E = new Map(), J = new Map();
  for (const r of economy) E.set(`${r.t === "county_gdp" ? "output" : "income"}|${r.c}|${r.y}`, r);
  for (const r of jobs) J.set(`${r.c}|${r.k}|${r.y}`, r);
  const job = (c, k, y) => J.get(`${c}|${k}|${y}`)?.v ?? null;
  const base = (b, c, y) => (b === "jobs" ? job(c, "10", y) : b === "residents" ? E.get(`income|${c}|${y}`)?.pop : E.get(`${b}|${c}|${y}`)?.v) ?? null;
  const years = [...new Set(jobs.map((r) => r.y))].filter((y) => ORDER.every((c) => ["output", "income", "residents", "jobs"].every((b) => base(b, c, y) != null) && job(c, "62", y) != null)).sort();
  /** The parts a county withholds in any of these years. Which ones they are differs from year to year, so two years are compared only on the parts published in both. */
  const held = (c, ys) => PARTS.filter((p) => ys.some((y) => job(c, p, y) == null));
  // A residual must combine multiple industries. A single missing
  // industry could otherwise be recovered from the published total.
  if (years.some(y => ORDER.some(c => held(c, [y]).length === 1)))
    throw new Error("A single withheld industry cannot be shown as a group.");
  /** What the withheld parts come to together: the whole less the parts published in all of those years. */
  const rest = (c, y, ys = [y]) => { const g = held(c, ys); return g.length ? job(c, "62", y) - sum(PARTS.filter((p) => !g.includes(p)).map((p) => job(c, p, y))) : null; };
  /** The most a withheld count can be: its published parts and all that is withheld. */
  const most = (kind, c, y) => sum(KINDS[kind].parts.map((p) => job(c, p, y) ?? 0)) + (rest(c, y) ?? 0);
  /** Jobs of one kind, or null when withheld. */
  const count = (kind, c, y) => { if (kind === "all") return job(c, "62", y); if (kind === "care") { const s = job(c, "624", y); return s == null ? null : job(c, "62", y) - s; } return job(c, kind, y); };
  /** A kind against a base in one year: each county's shares, and the level all of them would stand at if the jobs were spread as the base is. Counties with a withheld count are in neither total. */
  const against = (kind, b, y) => {
    const has = ORDER.filter((c) => count(kind, c, y) != null), H = sum(has.map((c) => count(kind, c, y))), B = sum(has.map((c) => base(b, c, y))), per = BASES[b].per;
    const at = Object.fromEntries(ORDER.map((c) => { const n = count(kind, c, y), m = base(b, c, y), known = n != null; return [c, { c, n, m, rate: known ? (n / m) * per : null, share: known ? (100 * n) / H : null, of: known ? (100 * m) / B : null, over: known ? Math.round(n - (H * m) / B) : null }]; }));
    return { at, has, H, B, level: (H / B) * per };
  };
  const change = (kind, c, y, was) => { const a = count(kind, c, was), b = count(kind, c, y); return a == null || b == null ? null : { a, b, d: b - a, p: 100 * (b / a - 1) }; };
  return { E, J, job, base, years, held, rest, most, count, against, change, jobs };
}
export { sum };
