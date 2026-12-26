/* The two counts, one row of periods for each county. */
import { COUNTIES } from "../shared/page.js";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const month = (d) => `${MONTHS[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`, at = (d) => { const [y, m, day] = d.split("-").map(Number); return y + (m - 1 + (day > 15 ? 1 : 0)) / 12; };

/** A calendar year ("2024") or a run of 12 months ("2025-06-01/2026-05-31"), with its place in time. */
function period(p) {
  if (p.length === 4) return { id: p, raw: p, from: +p, to: +p + 1, name: p, dates: `January to December ${p}`, start: `${p}-01-01`, end: `${p}-12-31`, early: false };
  const [a, b] = p.split("/");
  return { id: "latest", raw: p, from: at(a), to: at(b), name: `${month(a)} to ${month(b)}`, dates: `${month(a)} to ${month(b)}`, start: a, end: b, early: true, months: [month(a), month(b)] };
}
export const round1 = (v) => Math.round(v * 10 + (v < 0 ? -1e-9 : 1e-9)) / 10;

export function build(rows) {
  const M = {};
  for (const src of ["cdc", "pa"]) {
    const mine = rows.filter((r) => r.src === src), raws = [...new Set(mine.map((r) => r.p))].sort();
    const runs = raws.filter((p) => p.length > 4), keep = raws.filter((p) => p.length === 4).concat(runs.slice(-1));
    const periods = keep.map(period), years = periods.filter((p) => !p.early), lastYear = years.at(-1), latest = periods.at(-1), counties = new Map();
    for (const c of Object.keys(COUNTIES)) {
      const deaths = {}, rate = {}, note = {};
      for (const r of mine) if (String(r.c) === c) { const p = periods.find((x) => x.raw === r.p); if (p) { (r.rate ? rate : deaths)[p.id] = r.v; if (!r.rate) note[p.id] = { withheld: !!r.w, analysis: r.o }; } }
      const known = years.filter((y) => Number.isFinite(deaths[y.id])); if (!known.length) continue;
      const highest = (of) => { const all = years.filter((y) => Number.isFinite(of[y.id])), top = Math.max(...all.map((y) => of[y.id])), ids = all.filter((y) => of[y.id] === top).map((y) => y.id); return { top: ids.length ? top : null, years: ids, atStart: ids.length === 1 && ids[0] === years[0].id, name: ids.join(" and "), short: ids.join(", ") }; }; // every tied year is named
      counties.set(c, { id: c, name: COUNTIES[c], state: c.startsWith("42") ? "PA" : "NJ", deaths, rate, note, high: { share: highest(deaths), rate: highest(rate) }, top: highest(deaths).top, topRate: highest(rate).top });
    }
    // furthest below first, in the newest period; the order then stays while the period moves
    const order = [...counties.values()].sort((a, b) => a.deaths[latest.id] / a.top - b.deaths[latest.id] / b.top).map((c) => c.id);
    M[src] = { src, periods, years, lastYear, latest, first: years[0], counties, order, out: Object.keys(COUNTIES).filter((c) => !counties.has(c)), hasRate: [...counties.values()].some((c) => c.topRate !== null) };
  }
  return M;
}
/** One county in one period, by deaths or by rate: the figure, the highest year's, and how far below it, to one decimal. A high in the first year of the count may only be where the count begins. */
export function read(set, c, p, by) {
  const k = set.counties.get(c); if (!k) return null;
  const v = by === "rate" ? k.rate[p] : k.deaths[p], high = by === "rate" ? k.topRate : k.top;
  if (!Number.isFinite(v) || !Number.isFinite(high)) return { k, v: null, high, below: null };
  return { k, v, high, below: round1(100 - (100 * v) / high), isHigh: k.high[by].years.includes(p) };
}
