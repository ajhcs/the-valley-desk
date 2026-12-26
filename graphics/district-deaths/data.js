import { resourceBase } from "../shared/edition.js";
// The city's district deaths, one cause at a time, and the 18 outlines.
import { q, loadGeo } from "../shared/page.js";
import { WITHHELD, gap } from "../shared/evidence.js";

export const YEARS = Array.from({ length: 14 }, (_, i) => 2012 + i), CITY = "city";
/** id: [the City's name for it, the title, the name in the chooser, what it is part of] */
export const CAUSES = {
  all: ["All causes", "Deaths from all causes", "All causes"],
  overdose: ["Drug overdose (unintentional)", "Unintentional overdose deaths", "Unintentional overdose"], homicide: ["Homicide", "Homicides", "Homicide"], suicide: ["Suicide", "Suicides", "Suicide"],
  injury: ["Other unintentional injuries (excluding drug overdose and motor vehicle crashes)", "Other unintentional injury deaths", "Other unintentional injuries, without overdoses and motor vehicle crashes"],
  heart: ["Heart disease", "Heart disease deaths", "Heart disease"], stroke: ["Stroke", "Stroke deaths", "Stroke"], diabetes: ["Diabetes", "Diabetes deaths", "Diabetes"], kidney: ["Kidney disease", "Kidney disease deaths", "Kidney disease"],
  lungs: ["Chronic lower respiratory diseases", "Chronic lung disease deaths", "Chronic lung disease"], covid: ["COVID-19", "COVID-19 deaths", "COVID-19"], flu: ["Influenza and pneumonia", "Flu and pneumonia deaths", "Flu and pneumonia"], sepsis: ["Sepsis", "Sepsis deaths", "Sepsis"], alzheimers: ["Alzheimers disease", "Alzheimer’s disease deaths", "Alzheimer’s disease"],
  cancer: ["Cancer", "Cancer deaths", "Cancer, all kinds"], lung: ["Lung cancer", "Lung cancer deaths", "Lung cancer", "cancer"], breast: ["Breast cancer", "Breast cancer deaths", "Breast cancer", "cancer"], colorectal: ["Colorectal cancer", "Colorectal cancer deaths", "Colorectal cancer", "cancer"], pancreatic: ["Pancreatic cancer", "Pancreatic cancer deaths", "Pancreatic cancer", "cancer"], prostate: ["Prostate cancer", "Prostate cancer deaths", "Prostate cancer", "cancer"],
};
export let districts = [], byId = new Map(), have = new Map(), book = {}, whole = {}, tall = 1;
const facts = new Map();
/** One district, or the city by its own figures, and year: { n, r, few, p } or { why } where there is no figure. */
export const at = (cause, d, y) => facts.get(cause)?.get(`${d}|${y}`) ?? { why: cause === "covid" && y < 2020 ? "before" : "unreported" };
export const value = (cause, m, d, y) => { const x = at(cause, d, y); return x.why ? null : m === "rate" ? x.r : x.n; };
export const missing = (cause, d, y) => ({ withheld: WITHHELD, before: gap("na", "before 2020"), unreported: gap("unreported") })[at(cause, d, y).why];
// Only the yearly total of unreliable district rates is published in the coverage table.
// A district warning is inferred from its count. Never assign flags by sorting districts.
export function coverage(cause, y) {
  const city = at(cause, CITY, y), rows = districts.map(d => at(cause, d.id, y));
  if (city.why || rows.some(r => r.why && r.why !== "withheld")) return null;
  const hidden = rows.filter(r => r.why === "withheld").length;
  const high = city.n - rows.reduce((sum, r) => sum + (r.n ?? 0), 0);
  const low = Math.max(0, high - hidden * 9);
  return { low, high, hidden, unreliable: rows.find(r => r.u != null)?.u };
}
/** The mark is on the rate, never on the count. */
export const weak = (x, m) => !!x.few && m === "rate";
/** The least share of the city's deaths that are in no district: a withheld count is 9 at most. */
export const nowhere = (cause, y) => {
  const bounds = coverage(cause, y), total = at(cause, CITY, y).n;
  return bounds && total > 0 ? bounds.low / total : null;
};
/** The same in words, for the cause in its own plain name: { t, of, low }. "1 in 4" only where every withheld count, from none to 9, gives the same; else the least it can be. */
export function away(cause, y) {
  const low = nowhere(cause, y); if (low === null || low < .1) return null; const all = at(cause, CITY, y).n, high = (all - districts.reduce((t, d) => t + (at(cause, d.id, y).n ?? 0), 0)) / all, a = Math.round(1 / low), b = Math.round(1 / high), what = cause === "overdose" ? "overdose deaths" : cause === "all" ? "deaths" : CAUSES[cause][1].replace(/^[A-Z](?![A-Z])/, (c) => (cause === "alzheimers" ? c : c.toLowerCase()));
  return a === b ? { t: `1 in ${a} ${what} is in no district`, of: a, low } : { t: `At least ${Math.floor(low * 100)}% of ${what} are in no district`, of: 0, low };
}
export async function need(cause) {
  if (facts.has(cause)) return; const about = { cause: CAUSES[cause][0] }, [rows, all] = await Promise.all([q("cause", about), q("whole", about)]);
  facts.set(cause, new Map(rows.map((r) => [`${r.d}|${r.y}`, r.w || r.r === null || r.n === null ? { why: r.w ? "withheld" : "unreported", u: r.u } : { n: r.n, r: r.r, few: r.n <= 20, p: !!r.p, u: r.u }]).concat(all.filter((r) => r.r !== null && r.n !== null).map((r) => [`${CITY}|${r.y}`, { n: r.n, r: r.r, few: !!r.u, p: !!r.p }]))));
}
/** Years with a figure for at least one district, and in how many. */
export const shownIn = (cause, y) => have.get(`${CAUSES[cause][0]}|${y}`) ?? 0;
export const yearsOf = (cause) => YEARS.filter((y) => shownIn(cause, y) > 0);

const centre = (r) => { let A = 0, x = 0, y = 0; r.forEach(([a, b], i) => { const [c, d] = r[(i + 1) % r.length], z = a * d - c * b; A += z; x += (a + c) * z; y += (b + d) * z; }); return { A: Math.abs(A / 2), x: x / 3 / A, y: y / 3 / A }; };
export async function open() {
  const [geo, held, [src, cityBook], places] = await Promise.all([loadGeo("planning-districts"), q("held"), q("source"), fetch(resourceBase + "district-deaths/places.json").then((r) => r.json())]);
  book = src; whole = cityBook; have = new Map(held.map((r) => [`${r.c}|${r.y}`, r.n]));
  const K = Math.cos(40 * Math.PI / 180), outer = geo.features.map((f) => (f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates.flat())[0].slice(0, -1).map(([a, b]) => [a * K, b])), all = outer.flat(), x0 = Math.min(...all.map((p) => p[0])), W = Math.max(...all.map((p) => p[0])) - x0, y1 = Math.max(...all.map((p) => p[1]));
  tall = (y1 - Math.min(...all.map((p) => p[1]))) / W;
  districts = geo.features.map((f, i) => { const ring = outer[i].map(([a, b]) => [(a - x0) / W, (y1 - b) / W]), c = centre(ring), id = f.properties.id.slice(24), near = places[id] ?? []; return { id, name: f.properties.name, ring, x: c.x, y: c.y, A: c.A, places: near.map((p) => p[0]), known: near.filter((p) => p[1] > 1).slice(0, 5).map((p) => p[0]),
    // the outline at area 1 round its own centre, so that a scale is the root of an area
    unit: `M${ring.map(([a, b]) => `${((a - c.x) / Math.sqrt(c.A)).toFixed(4)} ${((b - c.y) / Math.sqrt(c.A)).toFixed(4)}`).join("L")}Z`, half: (Math.max(...ring.map((p) => p[0])) - Math.min(...ring.map((p) => p[0]))) / 2 / Math.sqrt(c.A), up: (Math.max(...ring.map((p) => p[1])) - Math.min(...ring.map((p) => p[1]))) / 2 / Math.sqrt(c.A) }; }).sort((a, b) => a.name.localeCompare(b.name));
  byId = new Map(districts.map((d) => [d.id, d]));
}
/** The share of the map's width squared that one death, or one per 100,000, takes: the most at which no shape is ever larger than its own district. */
export const perUnit = (cause, m) => { let k = Infinity; for (const d of districts) for (const y of YEARS) { const v = value(cause, m, d.id, y); if (v) k = Math.min(k, d.A / v); } return Number.isFinite(k) ? k * .97 : 0; };
export const reach = (cause, m, years = YEARS) => { const all = districts.flatMap((d) => years.map((y) => value(cause, m, d.id, y))).filter((v) => v !== null); return all.length ? [Math.min(...all), Math.max(...all)] : [0, 1]; };
export const steps = (lo, hi, n) => { const step = [.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((t) => (hi - lo) / t <= n) ?? 2000, a = lo > hi * .4 ? Math.floor(lo / step) * step : 0, out = []; for (let t = a; t < hi + step * .999; t += step) out.push(t); return out; };
