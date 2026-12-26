import { resourceBase } from "../shared/edition.js";
// Tracts, their shares with the published range of each, and which limits each one meets.
import { q, loadGeo, COUNTIES } from "../shared/page.js";
import { round } from "../shared/evidence.js";

const D = (list) => list.split(" ").map((n) => `disability/b18101-0${n}`), H = (list) => list.split(" ").map((n) => `health-insurance/b27010-0${n}`);
/** short: in the line under the title. of: who the share is of. cells and all: census cells. cdc: the CDC's estimate, which has its own range. way: the end a search for need starts from. */
export const MEASURES = {
  pov: { short: "poverty", name: "In poverty", in: "poverty", of: "of people", cells: ["poverty/b17001-002"], all: "poverty/b17001-001" },
  nocar: { short: "no car", name: "Households without a car", head: "No car", in: "cars", of: "of households", cells: ["vehicle-access/b08201-002"], all: "vehicle-access/b08201-001" },
  unins: { short: "uninsured", name: "Uninsured", in: "insurance", of: "of people", cells: H("17 33 50 66"), all: H("01")[0] },
  disab: { short: "disability", name: "With a disability", head: "Disability", in: "disability", of: "of people", cells: D("04 07 10 13 16 19 23 26 29 32 35 38"), all: D("01")[0] },
  young: { short: "ages 18 to 34", name: "Aged 18 to 34", in: "ages 18 to 34", of: "of people", cells: D("09 28"), all: D("01")[0], way: "max" },
  old: { short: "ages 65 and over", name: "Aged 65 and over", head: "Aged 65+", in: "ages 65 and over", of: "of people", cells: D("15 18 34 37"), all: D("01")[0] },
  diab: { short: "diabetes", name: "Diabetes", in: "diabetes", cdc: "diabetes" },
  bp: { short: "high blood pressure", name: "High blood pressure", in: "blood pressure", cdc: "bphigh" },
  obese: { short: "obesity", name: "Obesity", in: "obesity", cdc: "obesity" },
  smoke: { short: "smoking", name: "Smoking", in: "smoking", cdc: "csmoking" },
  asthma: { short: "asthma", name: "Asthma", in: "asthma", cdc: "casthma" },
  copd: { short: "COPD", name: "COPD", in: "COPD", cdc: "copd" },
  mh: { short: "mental distress", name: "Frequent mental distress", head: "Mental distress", in: "mental distress", cdc: "mhlth" },
  sleep: { short: "short sleep", name: "Short sleep", in: "short sleep", cdc: "sleep" },
  health: { short: "fair or poor health", name: "Fair or poor health", head: "Fair or poor", in: "fair or poor health", cdc: "ghlth" },
  dental: { short: "dentist visits", name: "Saw a dentist in a year", head: "Saw a dentist", in: "dentist visits", cdc: "dental", way: "max" },
};
export const KEYS = Object.keys(MEASURES), MOST = 5;
export const placeName = (c) => (c === "all" ? "the nine counties" : c === "42101" ? "Philadelphia" : `${COUNTIES[c]} County`);
export const whose = (c) => (c === "all" ? "the nine counties’" : `${placeName(c)}’s`);
const C40 = Math.cos((40 * Math.PI) / 180), flat = ([lon, lat]) => [(lon + 75) * C40 * 1000, (40 - lat) * 1000];
const ringsOf = (g) => (g.type === "Polygon" ? g.coordinates : g.coordinates.flat()).map((r) => r.map(flat));
const areaOf = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
const boxOf = (rings) => { let b = [1e9, 1e9, -1e9, -1e9]; for (const r of rings) for (const [x, y] of r) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; return b; };
export const inside = (rings, x, y) => { let hit = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit; return hit; };

/** A share with its 90% margin, by the Census Bureau's own rule for a sum over a total; of several cells with nobody counted only the widest margin is used. */
function share(cell, parts, whole) {
  const d = cell.get(whole), n = parts.map((p) => cell.get(p)); if (!d || !d[0] || n.some((x) => !x)) return null;
  const sum = n.reduce((a, x) => a + x[0], 0), v = n.reduce((a, x) => a + (x[0] > 0 ? x[1] ** 2 : 0), 0) + Math.max(0, ...n.filter((x) => !x[0]).map((x) => x[1])) ** 2, p = sum / d[0], under = v - p * p * d[1] ** 2, m = Math.sqrt(under < 0 ? v + p * p * d[1] ** 2 : under) / d[0];
  return { v: 100 * p, lo: Math.max(0, 100 * (p - m)), hi: Math.min(100, 100 * (p + m)), n: sum, d: d[0] };
}
/** The Census files now hold several periods and years; this page reads the tracts of 2020–2024 alone, so its source is named and linked for that table. */
const survey = (s) => { const table = /\((B\d{5})\)/.exec(s.title)?.[1]; return s.id.includes("acs-") && table ? { ...s, title: s.title.replace(/^ACS[^:]*:/, "ACS 2020–2024:").replace(/(\(B\d{5}\)).*$/, "$1"), url: `https://data.census.gov/table/ACSDT5Y2024.${table}` } : s; };
export async function load() {
  const at = (f) => fetch(resourceBase + "tract-filters/" + f).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
  const [census, cdc, years, sources, names, water, geo, counties] = await Promise.all([q("census"), q("places"), q("years"), q("sources"), at("names.json"), at("water.json"), loadGeo("tracts-2020"), loadGeo("counties")]);
  const cells = new Map(census.map((r) => [r.id, new Map(r.v.split("|").map((x) => { const [k, v, m] = x.split(":"); return [k, [+v, +m]]; }))]));
  const health = new Map(cdc.map((r) => [r.id, Object.fromEntries(r.v.split("|").map((x) => { const [k, v, lo, hi] = x.split(":"); return [k, { v: +v, lo: +lo, hi: +hi }]; }))]));
  const tracts = geo.features.map((f) => {
    const id = f.properties.id.slice(6), rings = ringsOf(f.geometry), c = cells.get(f.properties.id) ?? new Map(), z = health.get(f.properties.id) ?? {}, live = c.get(H("01")[0]) ?? [0, 0], box = boxOf(rings), big = rings.reduce((a, b) => (Math.abs(areaOf(b)) > Math.abs(areaOf(a)) ? b : a));
    let x = 0, y = 0, a = 0; for (let i = 0, j = big.length - 1; i < big.length; j = i++) { const k = big[j][0] * big[i][1] - big[i][0] * big[j][1]; a += k; x += (big[j][0] + big[i][0]) * k; y += (big[j][1] + big[i][1]) * k; }
    const f2 = {}; for (const [k, m] of Object.entries(MEASURES)) f2[k] = m.cdc ? z[m.cdc] ?? null : share(c, m.cells, m.all);
    return { id, county: id.slice(0, 5), rings, box, area: Math.abs(areaOf(big)), mid: [x / (3 * a), y / (3 * a)], town: names[id] || "", num: String(+(+id.slice(5) / 100).toFixed(2)), people: live[0], peopleM: live[1], f: f2 };
  });
  const same = new Map(); for (const t of tracts) same.set(t.county + t.town, (same.get(t.county + t.town) ?? 0) + 1);
  for (const t of tracts) t.name = !t.town ? `Tract ${t.num}` : same.get(t.county + t.town) > 1 ? `${t.town}, tract ${t.num}` : t.town;
  const year = Object.fromEntries(years.map((r) => [r.id, r.a === r.b ? r.a : `${r.a}–${r.b}`]));
  for (const [k, m] of Object.entries(MEASURES)) {
    m.key = k; m.when = m.cdc ? year[m.cdc] : "2020–24"; m.sure = m.cdc ? 95 : 90; m.unit = m.cdc ? `% of adults, CDC model that uses poverty, ${m.when}` : `% ${m.of}, Census survey, ${m.when}`;
    const v = tracts.map((t) => t.f[k]?.v).filter((x) => x !== undefined), lo = Math.min(...v), hi = Math.max(...v); m.min = lo > 10 ? Math.floor(lo / 5) * 5 : 0; m.max = Math.min(100, Math.ceil(hi / 5) * 5);
  }
  return { tracts, byId: new Map(tracts.map((t) => [t.id, t])), water: water.map((p) => { const r = p.map((x) => x.map(flat)); return { rings: r, box: boxOf(r) }; }), counties: counties.features.map((f) => { const rings = ringsOf(f.geometry); return { id: f.properties.id.slice(-5), rings, box: boxOf(rings) }; }), sources: Object.fromEntries(sources.map((s) => [s.id.replace("regional:", ""), survey(s)])) };
}
export const one = (v) => round(v, 1);
export const middle = (ts, k) => { const v = ts.map((t) => t.f[k]?.v).filter((x) => x !== undefined).sort((a, b) => a - b); return v.length ? (v[(v.length - 1) >> 1] + v[v.length >> 1]) / 2 : null; };

/** "pov:30:,dental::55" is at least 30 in poverty and at most 55 at the dentist. */
export const readLimits = (text) => { const seen = new Set(), out = []; for (const p of String(text).split(",")) { const [k, a, b] = p.split(":"), way = a !== "" && a !== undefined ? "min" : "max", at = Number(way === "min" ? a : b), m = MEASURES[k]; if (!m || seen.has(k) || (way === "max" && !b) || !Number.isFinite(at) || out.length === MOST) continue; seen.add(k); out.push({ k, way, at: Math.min(m.max, Math.max(m.min, one(at))) }); } return out; };
export const writeLimits = (ls) => ls.map((l) => (l.way === "min" ? `${l.k}:${l.at}:` : `${l.k}::${l.at}`)).join(",");
export const meets = (l, v) => (l.way === "min" ? one(v) >= l.at : one(v) <= l.at);
/**
 * Each tract against every limit, on figures rounded as they are printed. kind: "firm" meets all at every point of its ranges, "soft" meets all, "m1" misses one, "more" misses two or more, "none" lacks a figure.
 * misses: the limits it misses.
 */
export function judge(ts, ls) {
  for (const t of ts) {
    const f = ls.map((l) => t.f[l.k]); if (f.some((x) => !x)) { t.kind = "none"; t.misses = null; t.past = null; continue; }
    t.misses = ls.filter((l, i) => !meets(l, f[i].v)).map((l) => l.k); t.past = ls.filter((l, i) => meets(l, f[i].v) && !meets(l, l.way === "min" ? f[i].lo : f[i].hi)).map((l) => l.k);
    t.kind = t.misses.length ? (t.misses.length > 1 ? "more" : "m1") : t.past.length ? "soft" : "firm";
  }
}
export const fits = (t) => t.kind === "firm" || t.kind === "soft";
export const total = (ts) => ({ n: ts.reduce((a, t) => a + t.people, 0), moe: Math.sqrt(ts.reduce((a, t) => a + (t.people ? t.peopleM ** 2 : 0), 0) + Math.max(0, ...ts.filter((t) => !t.people).map((t) => t.peopleM)) ** 2) });

/**
 * Whether what one limit finds goes with the others among equally poor tracts. The tracts with all these figures, in five groups of the same number from least to most poverty;
 * in each, those that meet the other limits and the rest, and how many of either meet this one. The limit on poverty itself is left out, as poverty is held level.
 */
export function levels(ts, ls, k) {
  const own = ls.find((l) => l.k === k), rest = ls.filter((l) => l.k !== k && l.k !== "pov"); if (!own || !rest.length || k === "pov") return null;
  const all = ts.filter((t) => t.f.pov && [own, ...rest].every((l) => t.f[l.k])).sort((a, b) => a.f.pov.v - b.f.pov.v || a.id.localeCompare(b.id)), n = all.length; if (n < 25) return null;
  const count = (g) => { const w = g.filter((t) => rest.every((l) => meets(l, t.f[l.k].v))), o = g.filter((t) => !w.includes(t)), hit = (x) => x.filter((t) => meets(own, t.f[k].v)).length; return { with: { n: w.length, hit: hit(w) }, other: { n: o.length, hit: hit(o) }, from: one(g[0].f.pov.v), to: one(g.at(-1).f.pov.v), n: g.length }; };
  return { own, rest, all: count(all), five: [0, 1, 2, 3, 4].map((i) => count(all.slice(Math.round((i * n) / 5), Math.round(((i + 1) * n) / 5)))) };
}
