import { plansOf as planRates } from "../pricing/lookup.js";
import { q, fmt } from "../shared/page.js";
import { show, short, rollup, find } from "../shared/names.js";
import { drugName, amount, spell } from "./drugs.js";

/* Every posted price, by price list, and what one health system is against another.
   A price is the ratio in the data times Medicare's limit in the quarter the list is dated in, which is how the ratios were made: dollars again. */

export const KINDS = {
  commercial: { from: "negotiated_other", word: "commercial and other rates", one: "commercial or other plan rate", mid: true, group: "commercial_other", says: "the median across commercial and other rates. This includes network and embassy arrangements. Grouped files may include plans of unclear type" },
  pooled: { from: "negotiated", word: "pooled negotiated rates", one: "pooled negotiated rate", mid: true,
    groups: ["commercial_other", "medicare", "medicaid", "unknown"],
    says: "the median across eligible commercial, other, Medicare and Medicaid rate rows, including rows with no confirmed plan type" },
  medicare: { from: "negotiated_medicare", word: "Medicare plan rates", one: "Medicare plan rate", mid: true, group: "medicare", says: "the median across its Medicare plans" },
  medicaid: { from: "negotiated_medicaid", word: "Medicaid plan rates", one: "Medicaid plan rate", mid: true, group: "medicaid", says: "the median across its Medicaid plans" },
  cash: { from: "cash", word: "cash prices", one: "cash price", says: "its discounted cash price" },
  list: { from: "gross", word: "list charges", one: "list charge", says: "its full charge before any discount" },
};
export const FEW = 20, CUTS = [1, 1.1, 1.25, 1.5, 2, 3, 5, 10];
/** Lists that do not state their unit of sale count as confirmed where the Commons' check by hand read them per billing unit. */
const SURE = ["stated", "per_unit"], curl = (t) => String(t).replaceAll("'", "’");
export const median = (a) => { const b = [...a].sort((x, y) => x - y), n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };

export const lists = new Map(), systems = new Map(), drugs = new Map();
export async function load() {
  const [fs, ps, ds] = await Promise.all([q("files"), q("prices"), q("drugs")]);
  for (const f of fs) {
    if (f.drugs < FEW) continue; const id = `facility:${f.ccn}`, same = fs.filter((x) => x.ccn === f.ccn).length > 1, at = (same && find(f.hospital)) || find(id);
    let sys = rollup(id, "ownership") ?? find(id);
    lists.set(f.file, { file: f.file, ccn: f.ccn, name: curl(at ? short(at) : f.hospital), full: curl(at ? show(at) : f.hospital), sys, sure: SURE.includes(f.convention) || !!f.hand, hand: !!f.hand && !SURE.includes(f.convention), date: f.updated, url: f.url, page: f.page, p: {} });
  }
  for (const r of ps) { const l = lists.get(r.file), k = Object.keys(KINDS).find((x) => KINDS[x].from === r.kind); if (!l) continue; const m = (l.p[k] = new Map()); for (const x of r.d.split("|")) { const [d, v, n] = x.split(":"); if (+v > 0) m.set(d, { v: +v, n: +n }); } }
  // A price of a few cents is told for ten, a hundred or a thousand times the amount, the same at every hospital.
  // A pooled price uses the same underlying rows. Do not count it again when choosing display units.
  const seen = new Map();
  for (const l of lists.values()) for (const [kind, m] of Object.entries(l.p)) {
    if (kind === "pooled") continue;
    for (const [d, x] of m) { if (!seen.has(d)) seen.set(d, []); seen.get(d).push(x.v); }
  }
  for (const d of ds) {
    const v = seen.get(d.drug); if (!v) continue; v.sort((a, b) => a - b); const a = amount(d.dose, d.drug), n = drugName({ ...d, brand: d.name }); let k = 1; if (a.n) while (k < 1000 && v[Math.floor(v.length * 0.1)] * k < 0.1) k *= 10;
    drugs.set(d.drug, { id: d.drug, ...n, rank: d.rank, k, unit: spell(a.n ? { n: a.n * k, u: a.u } : a), cents: v[0] * k < 0.9995 ? 3 : 2, medicare: d.medicare ? d.medicare * k : null });
  }
  const names = new Map(); for (const d of drugs.values()) names.set(d.name, (names.get(d.name) ?? 0) + 1); for (const d of drugs.values()) d.label = names.get(d.name) > 1 ? `${d.name}, ${d.id}` : d.name;
  for (const l of lists.values()) for (const m of Object.values(l.p)) for (const [d, x] of m) { const g = drugs.get(d); if (!g) { m.delete(d); continue; } x.v = +(x.v * g.k).toFixed(g.cents); }
  const by = new Map(); for (const l of lists.values()) { if (!by.has(l.sys)) by.set(l.sys, []); by.get(l.sys).push(l); }
  const make = (id, key, all, sure) => { const mine = sure === null ? all : all.filter((l) => l.sure === sure), n = (a) => new Set(a.map((l) => l.ccn)).size; systems.set(key, { key, id, name: curl(short(id)), full: curl(show(id)), lists: mine, sure: mine.every((l) => l.sure), hand: mine.every((l) => l.sure) && mine.some((l) => l.hand), byHand: n(mine.filter((l) => l.hand)), hospitals: n(mine), of: n(all), whole: null, memo: {} }); };
  for (const [id, all] of by) {
    const some = all.filter((l) => l.sure).length;
    if (!some || some === all.length) make(id, id, all, null);
    else { make(id, id, all, true); make(id, `${id}-all`, all, null); systems.get(id).whole = `${id}-all`; systems.get(`${id}-all`).part = id; }
  }
  for (const s of systems.values()) s.lists.sort((a, b) => a.name.localeCompare(b.name));
}
export const usd = (v, d) => fmt.usd(v, drugs.get(d).cents);

/** What a system posts for each drug: the median of its hospitals, its lowest and its highest. Lists under one Medicare number count as one hospital in the median. */
export function posts(key, kind) {
  const s = systems.get(key); if (s.memo[kind]) return s.memo[kind]; const out = new Map(), at = new Map();
  for (const l of s.lists) for (const [d, x] of l.p[kind] ?? []) { if (!at.has(d)) at.set(d, []); at.get(d).push({ l, v: x.v, n: x.n }); }
  for (const [d, a] of at) { const h = new Map(); for (const x of a) { if (!h.has(x.l.ccn)) h.set(x.l.ccn, []); h.get(x.l.ccn).push(x.v); } a.sort((x, y) => x.v - y.v); out.set(d, { mid: +median([...h.values()].map(median)).toFixed(drugs.get(d).cents), low: a[0].v, high: a.at(-1).v, at: a, h: h.size }); }
  return (s.memo[kind] = out);
}
const memo = new Map();
/** Every drug both systems price. side: "a" where a's median hospital is lower, "b", or "same". every: each hospital of that side is below each of the other. */
export function pair(a, b, kind) {
  const k = `${a}|${b}|${kind}`; if (memo.has(k)) return memo.get(k); const A = posts(a, kind), B = posts(b, kind), rows = [];
  for (const [d, x] of A) { const y = B.get(d); if (!y) continue; const side = x.mid === y.mid ? "same" : x.mid < y.mid ? "a" : "b", every = side === "a" ? x.high < y.low : side === "b" ? y.high < x.low : false; rows.push({ id: d, drug: drugs.get(d), a: x, b: y, side, every, times: Math.max(x.mid, y.mid) / Math.min(x.mid, y.mid), ratio: x.mid / y.mid }); }
  const out = { rows, a: A.size, b: B.size, ...tally(rows) }; memo.set(k, out); return out;
}
export function tally(rows) { const n = (f) => rows.filter(f).length; return { n: rows.length, lowA: n((r) => r.side === "a"), lowB: n((r) => r.side === "b"), same: n((r) => r.side === "same"), A: n((r) => r.side === "a" && r.every), B: n((r) => r.side === "b" && r.every), dep: n((r) => !r.every && r.side !== "same") }; }
/** A drug counts at a cutoff when one price is that many times the other, as the two are shown. */
export const past = (r, cut) => cut <= 1 || r.times >= cut - 1e-9;
export const IN = { A: (r) => r.side === "a" && r.every, B: (r) => r.side === "b" && r.every, dep: (r) => !r.every && r.side !== "same", lowA: (r) => r.side === "a", lowB: (r) => r.side === "b", same: (r) => r.side === "same" };
const plans = new Map();
export function plansOf(drug, kind, files) { const k = `${drug}|${kind}|${files}`; if (!plans.has(k)) plans.set(k, planRates(drug, new Map(files.map(id => [id, lists.get(id)?.ccn])), KINDS[kind].groups ?? [KINDS[kind].group]).catch(error => { plans.delete(k); throw error; })); return plans.get(k); }
