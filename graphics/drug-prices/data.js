import { plansOf as planRates, insurerRates } from "../pricing/lookup.js";
import { q, fmt } from "../shared/page.js";
import { show, short, rollup, find } from "../shared/names.js";
import { drugName, amount, spell } from "./drugs.js";

/* The prices, and what one hospital is against another. A price is the ratio in the data times the Medicare limit it was made
   with, that of the quarter the hospital's file is dated in, so it is dollars for one billing unit again. */

export const HUP = "facility:390111", GROUPS = ["negotiated_other", "negotiated_medicare", "negotiated_medicaid"];
export const KINDS = {
  negotiated_other: { word: "commercial and other rates", sub: "posted, median across commercial and other plans", one: "commercial or other plan rate", lane: "Commercial +" },
  negotiated_medicare: { word: "Medicare plan rates", sub: "posted, median across Medicare plans", one: "Medicare plan rate", lane: "Medicare" },
  negotiated_medicaid: { word: "Medicaid plan rates", sub: "posted, median across Medicaid plans", one: "Medicaid plan rate", lane: "Medicaid" },
  negotiated: { word: "negotiated rates", sub: "posted, middle of commercial and other, Medicare and Medicaid medians", one: "negotiated rate" },
  gross: { word: "list charges", sub: "posted, not an insurer’s rate", one: "list charge" },
  cash: { word: "cash prices", sub: "posted, discounted for cash", one: "cash price" },
};
const LINE = { commercial: "commercial", medicare_advantage: "Medicare Advantage", medicaid: "Medicaid" };
export const FEW = 20, SAME = Math.log2(1.005);   // the least drugs a median is given for; half a percent, in doublings
const curl = (t) => t.replaceAll("'", "’");
/** The decimals one drug's prices are told in, the same at every hospital: to the cent, or to a tenth of a cent where any price is under a dollar. */
const fine = new Map();
export function cents(d, kind) { const k = `${d}|${kind}`; if (!fine.has(k)) fine.set(k, H.some((o) => o.p[kind]?.[d] < .9995) ? 3 : 2); return fine.get(k); }
export const usd = (v, d, kind) => fmt.usd(+v.toFixed(cents(d, kind)), cents(d, kind));
/** What lies between two prices as they are shown. */
export const gapOf = (x, y, d, kind) => { const n = cents(d, kind); return +(x.toFixed(n) - y.toFixed(n)).toFixed(n); };

/** One drug's ratio, from the two prices as they are shown. */
export const told = (l, x, y, d, kind) => { const n = cents(d, kind), a = +x.toFixed(n), b = +y.toFixed(n); return l === 0 || !(a > 0 && b > 0) || a === b ? l : Math.log2(a / b); };

export let H = [], D = [], N = 0, OUT = [], INS = [];
const files = new Map();
export const at = new Map(), ix = new Map();
export async function load() {
  const [hs, ps, ds, gs, ins, out] = await Promise.all(["hospitals", "prices", "drugs", "grouped", "insurers", "left_out"].map((n) => q(n)));
  const priced = ps.map((r) => ({ ...r, list: r.d.split("|").map((x) => x.split(":")) })), any = new Set(priced.flatMap((r) => r.list.map((x) => x[0])));
  D = ds.filter((d) => any.has(d.drug)).map((d) => ({ id: d.drug, ...drugName({ ...d, brand: d.name }), a: amount(d.dose, d.drug) }));
  // A price of a few cents is told for ten, a hundred or a thousand times the amount, the same for every hospital.
  const all = new Map(D.map((d) => [d.id, []])); for (const r of priced) if (!GROUPS.includes(r.kind)) for (const x of r.list) all.get(x[0])?.push(+x[1]);
  for (const d of D) { const v = all.get(d.id).filter((x) => x > 0).sort((a, b) => a - b); d.k = 1; if (d.a.n) while (d.k < 1000 && v[Math.floor(v.length * .1)] * d.k < .1) d.k *= 10; d.unit = spell(d.a.n ? { n: d.a.n * d.k, u: d.a.u } : d.a); }
  const seen = new Map(); for (const d of D) seen.set(d.name, (seen.get(d.name) ?? 0) + 1); for (const d of D) d.twin = seen.get(d.name) > 1;
  N = D.length; D.forEach((d, i) => ix.set(d.id, i));
  for (const h of hs) files.set(h.file, h.ccn);
  H = hs.map((f) => { const id = `facility:${f.ccn}`; return { id, ccn: f.ccn, name: curl(id === "facility:390179" ? show(id) : short(id)), full: curl(show(id)), date: f.updated, system: curl(f.publisher ?? ""), type: f.type, special: f.type === "childrens" || f.type === "cancer", hand: f.unit === "hand", unit: f.unit, filed: curl(f.filed), url: f.url, page: f.page, p: {}, n: {}, g: new Set() }; });
  H.forEach((o, i) => { o.i = i; at.set(o.id, o); });
  for (const r of priced) { const o = at.get(`facility:${r.ccn}`), a = NONE(), n = new Uint16Array(N); for (const [d, v, l] of r.list) if (+v > 0) { a[ix.get(d)] = +v * D[ix.get(d)].k; n[ix.get(d)] = +l; } o.p[r.kind] = a; o.n[r.kind] = n; }
  for (const r of gs) for (const d of r.d.split(",")) if (ix.has(d)) at.get(`facility:${r.ccn}`).g.add(ix.get(d));
  const by = new Map(); for (const r of ins) { if (!by.has(r.id)) by.set(r.id, new Map()); by.get(r.id).set(`facility:${r.ccn}`, r.n); }
  for (const [id, m] of by) { const [who, line] = id.split(" "), wide = [...m.values()].filter((n) => n >= FEW).length; if (wide < 3) continue; const e = find(who), name = curl(e ? show(e) : who), key = `plan-${who}-${line}`; INS.push({ key, id, name, line: LINE[line], wide, has: m }); KINDS[key] = { word: `${curl(e ? short(e) : who)} ${LINE[line]}`, sub: "posted, median across its plans", one: `${name} ${LINE[line]} rate`, insurer: id }; }
  INS.sort((a, b) => a.name.localeCompare(b.name) || a.line.localeCompare(b.line));
  const safe = (f, d) => { try { return curl(f()); } catch { return d; } };
  OUT = out.map((r) => { const id = `facility:${r.ccn}`, file = !r.id.startsWith("facility:"), main = safe(() => show(id), ""), site = file ? safe(() => show(find(`price-file:${r.id}`)), "") : main, name = site && !(r.why === "same" && site === main) ? site : curl(r.name); return { id: r.id, ccn: r.ccn, name, system: r.publisher ? curl(r.publisher) : safe(() => show(rollup(id, "ownership")), ""), why: r.why, date: r.updated, drugs: r.drugs, file }; });
}
/** The rates of one insurer, fetched when first asked for. */
export async function need(kind) {
  const k = KINDS[kind]; if (!k?.insurer || k.ready) return; const rows = await insurerRates(k.insurer, files);
  for (const r of rows) { const o = at.get(`facility:${r.ccn}`), i = ix.get(r.drug); if (i === undefined) continue; const v = r.d.split(",").map(Number).filter((x) => x > 0); if (!v.length) continue; o.p[kind] ??= NONE(); o.n[kind] ??= new Uint16Array(N); o.p[kind][i] = median(v) * D[i].k; o.n[kind][i] = v.length; } k.ready = true;
}
const plans = new Map();
/** Every plan's rate for one drug, by hospital. */
export const plansOf = (id) => { if (!plans.has(id)) plans.set(id, planRates(id, files).catch(error => { plans.delete(id); throw error; })); return plans.get(id); };

export const drugOf = (id) => ix.get(id) ?? -1, NONE = () => new Float64Array(N).fill(NaN);
export const median = (a) => { const b = [...a].sort((x, y) => x - y), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
const memo = new Map();
/** The same drugs for a whole set of hospitals: those every one of them prices, the reference included. A hospital that shares too few drugs with
    the reference for a median has no part in it, or it would leave the others with almost none. */
export function basket(set, b, kind) {
  const k = `basket|${kind}|${[...new Set([...set, b])].map((o) => o.ccn).sort()}`; if (memo.has(k)) return memo.get(k);
  const all = [...new Set([...set, b])].filter((o) => o === b || against(o, b, kind).n >= FEW), out = new Set(); if (all.length > 1 && b.p[kind]) for (let d = 0; d < N; d++) if (all.every((o) => o.p[kind][d] > 0)) out.add(d);
  out.key = k; memo.set(k, out); return out;
}
/** Hospital o against the reference: every shared drug in doublings, the middle one, and how many are exactly and nearly the same.
    Exactly the same is the same figure as shown; nearly is within half a percent, a little less or a little more. */
export function against(o, b, kind, only = null) {
  const k = `${o.id}|${b.id}|${kind}|${only?.key ?? ""}`; if (memo.has(k)) return memo.get(k);
  const x = o.p[kind], y = b.p[kind], l = NONE(), v = []; let same = 0, less = 0, more = 0;
  if (x && y) for (let d = 0; d < N; d++) { if (only && !only.has(d)) continue; const t = x[d] / y[d]; if (!(t > 0)) continue; let g = Math.log2(t); if (gapOf(x[d], y[d], d, kind) === 0) { g = 0; same++; } else if (Math.abs(g) < SAME) { if (g < 0) less++; else more++; } l[d] = g; v.push(g ? t : 1); }
  const out = { l, n: v.length, listed: !!x, mid: o === b && v.length ? 0 : v.length >= FEW ? Math.log2(median(v)) : null, same, near: less + more, less, more }; memo.set(k, out); return out;
}
export const side = (l) => (l === 0 ? "eq" : l > 0 ? "hi" : "lo");
/** Next to one, as many decimals as it takes to differ from one. */
const beside = (v) => { for (let n = 3; n < 6; n++) if (+v.toFixed(n) !== 1) return fmt.n(v, n); return `just ${v > 1 ? "over" : "under"} 1`; };
/** Two decimals up to about one, one above, none past ten; three below a twentieth. */
export const times = (l) => { const v = 2 ** l; return `${l === 0 ? "1" : Math.abs(l) < SAME ? beside(v) : v >= 9.95 ? fmt.n(v) : v >= 1.095 ? fmt.n(v, 1) : v < .05 ? fmt.n(v, 3) : fmt.n(v, 2)}×`; };
