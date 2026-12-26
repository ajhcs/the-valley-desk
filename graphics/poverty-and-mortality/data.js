// The city's figures by planning district, the averages made from them, and what they say about each other.
import { q } from "../shared/page.js";
import { WITHHELD, UNREPORTED, gap } from "../shared/evidence.js";

export const YEARS = [2014, 2019, 2024], span = (y) => `${y - 2}–${String(y).slice(2)}`, three = (y) => [y - 2, y - 1, y];
/** Causes in the city's words, with the plain names used here. `part` is a cause already counted inside another. */
const PLAIN = {
  "All causes": ["all", "all causes"], "Heart disease": ["heart", "heart disease"], Cancer: ["cancer", "cancer"], Stroke: ["stroke", "stroke"], "Drug overdose (unintentional)": ["overdose", "unintentional overdose"], "Chronic lower respiratory diseases": ["lung-disease", "chronic lung disease"],
  Diabetes: ["diabetes", "diabetes"], Sepsis: ["sepsis", "sepsis"], "Kidney disease": ["kidney", "kidney disease"], Homicide: ["homicide", "homicide"], "Influenza and pneumonia": ["flu", "flu and pneumonia"], "COVID-19": ["covid", "COVID-19"], Suicide: ["suicide", "suicide"], "Alzheimers disease": ["alzheimers", "Alzheimer’s disease"],
  "Other unintentional injuries (excluding drug overdose and motor vehicle crashes)": ["injuries", "other accidental injury"],
  "Lung cancer": ["lung", "lung cancer", "cancer"], "Colorectal cancer": ["colorectal", "colorectal cancer", "cancer"], "Breast cancer": ["breast", "breast cancer", "cancer"], "Pancreatic cancer": ["pancreatic", "pancreatic cancer", "cancer"], "Prostate cancer": ["prostate", "prostate cancer", "cancer"],
};
export const first = (t) => t[0].toUpperCase() + t.slice(1);
export let causes = [], slices = [], districts = [], sources = [];
let rows, poor;
/** The city as a whole, by the City's own citywide figures. It is never one of the districts. */
export const CITY = "city";
export const cause = (id) => causes.find((c) => c.id === id), name = (g) => (g === CITY ? "Philadelphia" : districts.find((d) => d.g === g)?.name ?? g);

export async function load() {
  const [deaths, poverty, places, from, whole, wholePoor] = await Promise.all([q("deaths"), q("poverty"), q("districts"), q("sources"), q("whole"), q("wholepoor")]);
  rows = new Map([...deaths, ...whole].map((r) => [`${r.g}|${r.cause}|${r.y}`, r])); poor = new Map([...poverty, ...wholePoor].map((r) => [`${r.g}|${r.y}`, r])); districts = places; sources = from;
  causes = [...new Set(deaths.map((r) => r.cause))].filter((c) => PLAIN[c]).map((c) => ({ city: c, id: PLAIN[c][0], name: PLAIN[c][1], part: PLAIN[c][2] ?? null }))
    .filter((c) => YEARS.some((y) => districts.some((d) => typeof rate(d.g, c.id, y, c) === "number"))); // a cause with no full three years anywhere is left out
  const size = (c) => { const v = districts.map((d) => rate(d.g, c.id, 2024)).filter((x) => typeof x === "number"); return v.reduce((s, x) => s + x, 0) / Math.max(1, v.length) * (v.length > 9 ? 1 : .01); };
  slices = causes.filter((c) => c.id !== "all" && !c.part).sort((a, b) => size(b) - size(a));
}
/** One year of the city's table: the row as published, or none. */
export const year = (g, id, y) => rows.get(`${g}|${cause(id).city}|${y}`);
/** The average of three yearly rates. Withheld if the city withheld any of the three. */
const kept = new Map();
export function rate(g, id, y, c = cause(id)) {
  const k = `${g}|${id}|${y}`; if (kept.has(k)) return kept.get(k); const r = three(y).map((x) => rows.get(`${g}|${c.city}|${x}`));
  const v = id === "covid" && y < 2022 ? gap("na", "before COVID-19") : r.some((x) => x?.held) ? WITHHELD : r.some((x) => !x || x.rate == null) ? UNREPORTED : r.reduce((s, x) => s + x.rate, 0) / 3; kept.set(k, v); return v;
}
export function count(g, id, y) { const r = three(y).map((x) => year(g, id, x)), v = rate(g, id, y); return typeof v !== "number" ? v : r.some((x) => x.n == null) ? UNREPORTED : r.reduce((s, x) => s + x.n, 0); }
/** The City marks a yearly rate from 20 or fewer deaths as unreliable (1,366 age-adjusted rates in its file, and the same number here). The mark is not on the district rows, so it is made again from the count. */
export const few = (g, id, y) => is(rate(g, id, y)) && three(y).some((x) => { const n = year(g, id, x).n; return n != null && n <= 20; });
export const poverty = (g, y) => { const r = poor.get(`${g}|${y}`); return r?.held ? WITHHELD : r?.v ?? UNREPORTED; };
export const is = (v) => typeof v === "number";
/** Differences are taken between the figures as shown, to one decimal, so that they always follow from them. */
export const shown = (v) => Math.round((v + Number.EPSILON) * 10) / 10, less = (v, w) => shown(shown(v) - shown(w));
/** What is compared across districts: the level, or, with an earlier period, the change since. */
export const deaths = (g, id, y, since) => { const v = rate(g, id, y); if (!since) return v; const w = rate(g, id, since); return is(v) && is(w) ? less(v, w) : is(v) ? w : v; };
export const poorer = (g, y, since) => { const v = poverty(g, y); if (!since) return v; const w = poverty(g, since); return is(v) && is(w) ? less(v, w) : is(v) ? w : v; };
/** Least poverty first; with an earlier period, the largest fall in poverty first. */
export const order = (y, since) => districts.map((d) => d.g).sort((a, b) => { const p = poorer(a, y, since), r = poorer(b, y, since); return (is(p) ? p : 999) - (is(r) ? r : 999) || name(a).localeCompare(name(b)); });

const ranks = (v) => v.map((x) => v.filter((o) => o < x).length + (v.filter((o) => o === x).length + 1) / 2);
/** Spearman's rank correlation, with an approximate 95% range (Bonett and Wright, 2000). Under 8 districts it is not given. */
const tied = new Map();
export function tie(id, y, since) {
  const k = `${id}|${y}|${since}`; if (tied.has(k)) return tied.get(k); const all = districts.map((d) => [poorer(d.g, y, since), deaths(d.g, id, y, since)]).filter(([a, b]) => is(a) && is(b)), n = all.length; let out = { n, r: null };
  if (n >= 8) { const a = ranks(all.map((x) => x[0])), b = ranks(all.map((x) => x[1])), m = (n + 1) / 2, s = (u, v) => u.reduce((t, x, i) => t + (x - m) * (v[i] - m), 0), r = s(a, b) / Math.sqrt(s(a, a) * s(b, b)), z = Math.atanh(Math.min(.9999, Math.max(-.9999, r))), e = 1.96 * Math.sqrt((1 + r * r / 2) / (n - 3)); out = { n, r, low: Math.tanh(z - e), high: Math.tanh(z + e) }; }
  tied.set(k, out); return out;
}
/** From one total to another, cause by cause. Causes without both figures stay together in `rest`, with their names. */
export function steps(a, ya, b, yb) {
  const from = shown(rate(a, "all", ya)), to = shown(rate(b, "all", yb)), has = [], not = []; for (const c of slices) { const u = rate(a, c.id, ya), v = rate(b, c.id, yb); if (is(u) && is(v)) has.push({ id: c.id, d: less(v, u) }); else not.push(c.id); }
  has.sort((x, y) => Math.abs(y.d) - Math.abs(x.d)); let at = from; for (const s of has) { s.at = at; at = shown(at + s.d); } return { from, to, has, rest: { d: shown(to - at), at, not } };
}
/** Overdose deaths in the districts with a figure, and the City's own count for the whole city, over the same three years. held is how many yearly counts are withheld, of 9 deaths at most each. */
export function missed(id, y) { if (id !== "overdose" || !is(count(CITY, id, y))) return null; const all = districts.flatMap((d) => three(y).map((x) => year(d.g, id, x)?.n ?? null)); return { here: all.reduce((t, n) => t + (n ?? 0), 0), held: all.filter((n) => n === null).length, city: count(CITY, id, y) }; }
/** How much of the city's overdose deaths is in no district, in the words the district deaths graphic uses: "1 in 4" only where every withheld count, from none to 9, gives the same. */
export function nowhere(y) { const m = missed("overdose", y); if (!m) return ""; const low = (m.city - m.here - 9 * m.held) / m.city, high = (m.city - m.here) / m.city, a = Math.round(1 / low), b = Math.round(1 / high); /* else the least it can be */ return a === b ? `1 in ${a} overdose deaths is in no district` : `at least ${Math.floor(low * 100)}% of overdose deaths are in no district`; }
export const most = (id) => Math.max(...YEARS.flatMap((y) => [...districts.map((d) => rate(d.g, id, y)), rate(CITY, id, y)].filter(is))), mostPoor = () => Math.max(...YEARS.flatMap((y) => districts.map((d) => poverty(d.g, y)).filter(is)));
