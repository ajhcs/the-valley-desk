// The figures: two answers for each question and place, with the published range of each.
import { q, COUNTIES } from "../shared/page.js";
import { TOPICS, SOURCES } from "./topics.js";
export const CS = Object.keys(COUNTIES);
export const place = (c) => (c === "42101" ? "Philadelphia" : `${COUNTIES[c]} County`), stateOf = (c) => (c.startsWith("42") ? "Pennsylvania" : "New Jersey");
export const ones = (v) => Math.round(v * 10 + 1e-9) / 10, pct = (v) => `${v.toFixed(1)}%`;
// Approximate ACS proportion margin. Keep both count margins and use
// the ratio fallback if subtracting them gives a negative variance.
const share = (n, d, ss, ds) => {
  if (!(d > 0) || n < 0 || n > d || ![ss, ds].every(Number.isFinite)) return null;
  const v = 100 * n / d, adj = (n / d) ** 2 * ds;
  const moe = Math.sqrt(n === d ? ss : ss > adj ? ss - adj : ss + adj);
  return { v, lo: Math.max(0, v - 100 * moe / d), hi: Math.min(100, v + 100 * moe / d), n, d, moe };
};
export const table = new Map(); // "topic|a or b|county" -> { v, lo, hi, n, d } or null when nothing is published
export async function load() {
  const rows = await q("counties"), at = new Map();
  for (const r of rows) at.set(`${r.m}|${r.c}|${r.p}`, r);
  for (const t of TOPICS) for (const k of ["a", "b"]) for (const c of CS) {
    const x = t[k]; let out = null;
    if (x.id) { const r = at.get(`${x.id}|${c}|${x.period}`); if (r && r.v !== null) out = { v: r.v, lo: r.lo, hi: r.hi }; }
    else { const read = (p) => { const parts = x.x.map((i) => at.get(`${i}|${c}|${p}`)), all = x.n.map((i) => at.get(`${i}|${c}|${p}`)); return [...parts, ...all].every((r) => r && r.v !== null && r.hi !== null) ? share(sum(parts), sum(all), spread(parts), spread(all)) : null; }; out = read("2020-2024"); table.set(`${t.id}|alone|${c}`, read(yearOf(t))); }
    table.set(`${t.id}|${k}|${c}`, out); if (x.aged) { const r = at.get(`${x.aged}|${c}|${x.period}`); table.set(`${t.id}|aged|${c}`, r && r.v !== null ? { v: r.v, lo: r.lo, hi: r.hi } : null); }
  }
}
const sum = (rs) => rs.reduce((a, r) => a + r.v, 0);
// Margins of added counts: the root of the summed squares, with only the widest margin among counts of zero.
const spread = (rs) => rs.filter((r) => r.v > 0).reduce((a, r) => a + (r.hi - r.v) ** 2, 0) + Math.max(0, ...rs.filter((r) => !r.v).map((r) => (r.hi - r.v) ** 2));
/** The one year of the second source, for which the Census survey is also read on its own. */
export const yearOf = (t) => SOURCES[t.b.s].when;
/** The question has a figure adjusted for age beside the plain one. */
export const aged = (t) => !!t.b.aged;
export const get = (t, k, c) => table.get(`${t.id}|${k}|${c}`);
/** One source, two places: the points between the figures as shown, which is higher, and whether the published ranges meet. */
export function lean(t, k, l, r) {
  const L = get(t, k, l), R = get(t, k, r); if (!L || !R) return null;
  const d = ones(ones(R.v) - ones(L.v)), known = [L.lo, L.hi, R.lo, R.hi].every(Number.isFinite), up = d >= 0 ? R : L, down = d >= 0 ? L : R;
  // Where the two lines of the level stand: how far apart the figures would have to be for the ranges to come apart.
  return { L, R, d, high: d > 0 ? r : d < 0 ? l : null, known, meet: known ? up.lo <= down.hi : null, right: known ? (R.v - R.lo) + (L.hi - L.v) : null, left: known ? (L.v - L.lo) + (R.hi - R.v) : null };
}
export function pairs(t) {
  const order = CS.filter((c) => get(t, "a", c)).sort((x, y) => get(t, "a", x).v - get(t, "a", y).v || get(t, "b", x)?.v - get(t, "b", y)?.v), out = [];
  for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) { const a = lean(t, "a", order[i], order[j]), b = lean(t, "b", order[i], order[j]); if (a && b) out.push({ id: `${order[i]}-${order[j]}`, l: order[i], r: order[j], i, j, a, b, how: a.d * b.d < 0 ? "opposite" : a.d * b.d === 0 ? "tie" : "same" }); }
  return { order, all: out, opposite: out.filter((p) => p.how === "opposite"), ties: out.filter((p) => p.how === "tie"), clear: out.filter((p) => p.how === "opposite" && p.a.meet === false && p.b.meet === false) };
}
/** How many pairs would be in opposite order with the CDC figure adjusted for age. */
export const agedOpposite = (t) => pairs(t).all.filter((p) => { const L = get(t, "aged", p.l), R = get(t, "aged", p.r); return L && R && p.a.d * ones(R.v - L.v) < 0; }).length;
/** How many pairs would be in opposite order with the Census survey for the other source's year alone. */
export const aloneOpposite = (t) => pairs(t).all.filter((p) => { const L = get(t, "alone", p.l), R = get(t, "alone", p.r); return L && R && p.b.d * ones(ones(R.v) - ones(L.v)) < 0; }).length;
const kept = new Map();
/** Tract figures for some counties: Map(id -> { id, c, a, b }), with null where nothing is published. */
export async function tracts(t, cs) {
  const key = `${t.id}|${[...cs].sort()}`; if (kept.has(key)) return kept.get(key);
  const one = async (x) => {
    if (x.x) return new Map((await q("tracts", { id: t.id, c: cs })).filter((r) => !r.gone && r.d > 0).map((r) => [r.id, share(r.n, r.d, r.ss, r.ds)]));
    return x.tract ? new Map((await q("modeled", { id: x.tract, c: cs })).filter((r) => r.v !== null).map((r) => [r.id, { v: r.v, lo: r.lo, hi: r.hi }])) : null;
  };
  const [a, b] = await Promise.all([one(t.a), one(t.b)]), out = { a, b }; kept.set(key, out); return out;
}
