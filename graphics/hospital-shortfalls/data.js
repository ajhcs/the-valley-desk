import { filingOrder } from "../shared/filing-order.js";
// The returns, who filed them, and what a loss is. A loss is expenses above revenue on one return.
import { find, entity, former, plain, comparableFiler, filerRole } from "../shared/names.js";

export const YEARS = Array.from({ length: 16 }, (_, i) => 2010 + i), UNIVERSITY = "231352685";
/** The fiscal years in which a filer had a hospital here and filed for it, where that is not all sixteen. A return outside them is not a hospital's: Tower Health bought its hospitals here in October 2017, and the first two filed only before their hospitals opened. */
const LIFE = { 883155785: null, 204193243: null, 232201344: [2018, 2025], 231396794: [2010, 2012], 465338502: [2013, 2025], 210634572: [2010, 2018], 883577015: [2023, 2025] };
const lifeOf = (ein) => (ein in LIFE ? LIFE[ein] : [2010, 2025]);
/** Whether, and why, a filer has no hospital return to look for in a year. */
export const outside = (h, y) => (y < h.life[0] ? (h.ein === "232201344" ? `Counted from ${h.life[0]}` : `Files from ${h.life[0]}`) : y > h.life[1] ? `Filed until ${h.life[1]}` : "");
/** Why a tax return is not one of the hospital filers here, in a few words. */
const WHY = { parent: "Parent, its hospitals file their own returns", outside: "Mostly hospitals outside the nine counties", university: "University, files apart from its hospitals" };
const curly = (t) => t.replaceAll("'", "’");
export const dated = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
export const month = (t) => new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long" });

function whoIs(ein) {
  const f = entity(find(`filing-organization:${ein}`)), own = f.relations.filter((r) => r.relation === "files for").map((r) => entity(r.to)), e = own.find((x) => x.kind === "university") ?? own[0], whole = e.kind === "university", group = /\bGroup\b/.test(f.name);
  const name = curly(plain(e.id).replace(" (former)", "")), filed = curly(f.name), number = `${ein.slice(0, 2)}-${ein.slice(2)}`;
  return { ein, name, short: curly(e.short), filed, number, whole, life: lifeOf(ein), scope: whole ? "the whole university, with the Hospital of the University of Pennsylvania" : group ? "the whole network, on one group return" : ein === "232201344" ? "its hospitals in the nine counties, not Reading Hospital" : "", words: [filed, number, ...own.flatMap((x) => former(x.id).map((n) => n.name))] };
}
/** Every hospital filer with its returns, oldest first. Parents, a university apart from its hospitals and national bodies are kept out: their money is their hospitals' again, or is made elsewhere. Of a period filed twice the replacement or marked amendment keeps the other as .first. */
export function gather(filings, amounts) {
  const by = new Map(amounts.map((r) => [r.id, r])), all = new Map(), left = new Map();
  for (const f of [...filings].sort((a, b) => a.e.localeCompare(b.e) || b.replaced - a.replaced || filingOrder(a.id, b.id))) {
    const year = +f.e.slice(0, 4), life = lifeOf(f.ein); if (!comparableFiler(f.ein) || !life) { if (!left.has(f.ein)) left.set(f.ein, { ein: f.ein, filed: curly(entity(find(`filing-organization:${f.ein}`)).name), role: life ? filerRole(f.ein) : "early", why: life ? WHY[filerRole(f.ein)] : "Filed only before its hospital opened" }); continue; }
    const v = by.get(f.id); if (!v || year < life[0] || year > life[1]) continue; if (!all.has(f.ein)) all.set(f.ein, { ...whoIs(f.ein), list: [] });
    const h = all.get(f.ein), last = h.list.at(-1), r = { ...f, v, h, year, months: Math.round((Date.parse(f.e) - Date.parse(f.s)) / 2629.8e6) };
    if (last && last.s === r.s && last.e === r.e) { r.first = last; h.list[h.list.length - 1] = r; } else h.list.push(r);
  }
  const filers = [...all.values()].sort((a, b) => a.name.localeCompare(b.name)), returns = filers.flatMap((h) => h.list);
  for (const h of filers) h.missing = YEARS.filter((y) => y >= h.life[0] && y <= h.life[1] && !h.list.some((r) => r.year === y)).map((y) => ({ id: `none-${h.ein}-${y}`, h, year: y, none: true }));
  return { filers, returns, left: [...left.values()].sort((a, b) => a.filed.localeCompare(b.filed)), active: (y) => filers.filter((h) => y >= h.life[0] && y <= h.life[1]).length, of: (ein) => all.get(ein) ?? null, byId: new Map(returns.map((r) => [r.id, r])) };
}
/** Revenue less expenses; left out, investment income is taken off the revenue. */
export const result = (r, out) => r.v.surplus - (out ? r.v.invest : 0);
export const base = (r, out) => r.v.revenue - (out ? r.v.invest : 0);
export const lost = (r, out) => Math.max(0, -result(r, out));
export const share = (r, out) => (100 * lost(r, out)) / base(r, out);
const follows = (a, b) => Date.parse(b.s) - Date.parse(a.e) <= 864e5 * 1.5;
/** One filer's losses: how many, the longest unbroken run of them, their sum and the deepest. */
export function record(h, out) {
  const bad = h.list.filter((r) => lost(r, out) > 0); let run = [], best = [], last = null;
  for (const r of h.list) { run = lost(r, out) > 0 ? (last && run.length && follows(last, r) ? [...run, r] : [r]) : []; if (run.length > best.length) best = run; last = r; }
  return { h, bad, n: bad.length, of: h.list.length, run: best, sum: bad.reduce((s, r) => s + lost(r, out), 0), deep: bad.reduce((a, r) => (!a || lost(r, out) > lost(a, out) ? r : a), null) };
}
/** One year: filers with a return that ended in it, those with a loss, and what they lost. */
export function yearly(d, y, out) {
  const all = d.returns.filter((r) => r.year === y), bad = all.filter((r) => lost(r, out) > 0), n = (l) => new Set(l.map((r) => r.ein)).size;
  return { y, all, bad, has: n(all), n: n(bad), none: d.active(y) - n(all), sum: bad.reduce((s, r) => s + lost(r, out), 0) };
}
/** What some filers lost in some years, each and together, and their part of what every filer lost. */
export function part(d, eins, years, out) {
  const all = years.reduce((s, y) => s + yearly(d, y, out).sum, 0), each = eins.map((e) => { const h = d.of(e), l = h.list.filter((r) => years.includes(r.year)); return { h, held: l.length, none: h.missing.map((m) => m.year).filter((y) => years.includes(y)), apart: years.filter((y) => y < h.life[0] || y > h.life[1]), sum: l.reduce((s, r) => s + lost(r, out), 0) }; }), sum = each.reduce((s, e) => s + e.sum, 0);
  return { all, each, sum, share: all ? (100 * sum) / all : 0 };
}
const cut = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
/** $249.7M, $1.43B, $358,999. */
export const money = (v) => { const a = Math.abs(v), t = a >= 999.95e6 ? `$${cut(a / 1e9, 2).toFixed(2)}B` : a >= 999.5e3 ? `$${cut(a / 1e6, 1).toFixed(1)}M` : `$${Math.round(a).toLocaleString("en-US")}`; return v < 0 ? `−${t}` : t; };
export const pct = (v) => (v > 0 && v < .05 ? "<0.1%" : `${cut(v, 1).toFixed(1)}%`);
