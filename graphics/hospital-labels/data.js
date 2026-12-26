// Medicare's figures for the open hospitals that have a star rating, and what two hospitals under different labels say when they are held side by side.
import { q } from "../shared/page.js";
import { gap, round } from "../shared/evidence.js";
import { show, short, former, find, rollup, entity } from "../shared/names.js";

/* id | title and row name | which end wins, as a word | what the figure is | unit on a tag | decimals | what the count behind it counts | file. low: the smaller figure wins. */
const T = `
OP_18b|Shorter emergency visits|shorter|low|Median minutes in the emergency department before leaving from the visit, without transfers or mental health patients|min|0|visits sampled|timely
OP_18c|Shorter mental health visits|shorter|low|Median minutes in the emergency department before leaving from the visit, mental health patients only|min|0|visits sampled|timely
OP_22|Fewer leaving unseen|lower|low|Share of emergency patients who left before being seen|%|0|visits|timely
OP_23|More brain scans read in time|higher|high|Share of stroke patients whose brain scan was read within 45 minutes|%|0|patients|timely
OP_40|Fuller heart attack care|higher|high|Share of major heart attack (STEMI) patients given the recommended treatment|%|0|patients|timely
SEP_1|Fuller sepsis care|higher|high|Share of severe sepsis patients given all recommended care|%|0|patients|timely
HAI_1|Fewer bloodstream infections|lower|low|Central line infections for each one predicted|ratio|2|infections predicted|infections
HAI_2|Fewer catheter infections|lower|low|Urinary catheter infections for each one predicted|ratio|2|infections predicted|infections
HAI_5|Fewer MRSA infections|lower|low|MRSA bloodstream infections for each one predicted|ratio|2|infections predicted|infections
HAI_6|Fewer C. difficile infections|lower|low|C. difficile infections for each one predicted|ratio|2|infections predicted|infections
PSI_90|Lower safety events index|lower|low|Medicare’s index of ten patient safety events|index|2|discharges|deaths
COMP_HIP_KNEE|Fewer joint surgery complications|lower|low|Share of Medicare patients with a serious complication after a new hip or knee, adjusted|%|1|Medicare stays|deaths
Hybrid_HWM|Fewer deaths, any condition|lower|low|Share of Medicare patients who died within 30 days of admission, adjusted|%|1|Medicare stays|deaths
MORT_30_AMI|Fewer deaths, heart attack|lower|low|Share of Medicare patients who died within 30 days of admission, adjusted|%|1|Medicare stays|deaths
MORT_30_HF|Fewer deaths, heart failure|lower|low|Share of Medicare patients who died within 30 days of admission, adjusted|%|1|Medicare stays|deaths
MORT_30_PN|Fewer deaths, pneumonia|lower|low|Share of Medicare patients who died within 30 days of admission, adjusted|%|1|Medicare stays|deaths
MORT_30_STK|Fewer deaths, stroke|lower|low|Share of Medicare patients who died within 30 days of admission, adjusted|%|1|Medicare stays|deaths
READM_30_AMI|Fewer returns, heart attack|lower|low|Share of Medicare patients back in a hospital within 30 days, adjusted|%|1|Medicare stays|returns
READM_30_HF|Fewer returns, heart failure|lower|low|Share of Medicare patients back in a hospital within 30 days, adjusted|%|1|Medicare stays|returns
READM_30_PN|Fewer returns, pneumonia|lower|low|Share of Medicare patients back in a hospital within 30 days, adjusted|%|1|Medicare stays|returns
READM_30_COPD|Fewer returns, lung disease|lower|low|Share of Medicare patients with COPD back in a hospital within 30 days, adjusted|%|1|Medicare stays|returns
READM_30_HIP_KNEE|Fewer returns, new hip or knee|lower|low|Share of Medicare patients back in a hospital within 30 days, adjusted|%|1|Medicare stays|returns
PC_02|Fewer first cesareans|lower|low|Cesareans as a share of first births at lower risk|%|0|births|births
PC_07b|Fewer severe birth complications|lower|low|Severe complications for each 10,000 deliveries, adjusted, without transfusion-only cases|per 10,000|0|deliveries|births
H_HSP_RATING_9_10|More patients rating it 9 or 10|higher|high|Share of surveyed patients who rated the hospital 9 or 10 out of 10|%|0|surveys|survey
H_RECMND_DY|More patients recommending it|higher|high|Share of surveyed patients who would definitely recommend the hospital|%|0|surveys|survey
H_COMP_1_A_P|Nurses clear more often|higher|high|Share of surveyed patients whose nurses always communicated well|%|0|surveys|survey
H_COMP_2_A_P|Doctors clear more often|higher|high|Share of surveyed patients whose doctors always communicated well|%|0|surveys|survey
H_COMP_3_A_P|Quick help more often|higher|high|Share of surveyed patients who always got help as soon as they needed it|%|0|surveys|survey
H_CLEAN_HSP_A_P|Clean rooms more often|higher|high|Share of surveyed patients whose room was always clean|%|0|surveys|survey
H_REST_QUIET_HSP_A_P|Quiet nights more often|higher|high|Share of surveyed patients whose room was always quiet at night|%|0|surveys|survey
H_COMP_6_Y_P|More told how to recover|higher|high|Share of surveyed patients told how to recover at home|%|0|surveys|survey`;
const UNIT = { min: " min", "%": "%", ratio: "", index: "", "per 1,000": "", "per 10,000": "" }, LONG = { min: "minutes", "%": "%", ratio: "for each one predicted", index: "index", "per 1,000": "per 1,000 discharges", "per 10,000": "per 10,000 deliveries" }, APART = { min: "minutes", "%": "points" };
export const MEASURES = T.trim().split("\n").map((l, i) => { const [id, name, wins, way, what, unit, d, n, file] = l.split("|"); return { id, name, wins, low: way === "low", what, unit, d: Number(d), n, file, i, long: LONG[unit], apart: APART[unit] ?? "", prize: `the ${wins} ${{ min: "visit", "%": "share", ratio: "ratio", index: "index" }[unit] ?? "rate"}` }; });
export const measure = (id) => MEASURES.find((m) => m.id === id);
/** a figure as it stands on a tag, and in a sentence */
export const fig = (m, v) => round(v, m.d).toFixed(m.d) + UNIT[m.unit];
export const said = (m, v) => { const n = round(v, m.d).toFixed(m.d); return m.unit === "min" ? `${n} minutes` : m.unit === "%" ? `${n}%` : m.unit === "index" ? n : `${n} ${m.long}`; };
export const diff = (m, a, b) => { const n = round(Math.abs(round(a, m.d) - round(b, m.d)), m.d).toFixed(m.d); return `${n}${m.apart ? ` ${n === "1" ? m.apart.replace(/s$/, "") : m.apart}` : ""}`; };

export let H = [], SOURCES = [], OUT = []; export const byId = new Map();
export const COUNTY = { 34005: "Burlington", 34007: "Camden", 34015: "Gloucester", 34021: "Mercer", 42017: "Bucks", 42029: "Chester", 42045: "Delaware", 42091: "Montgomery", 42101: "Philadelphia" };
const num = (x) => (x === null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
export async function load() {
  const [list, values, sources] = await Promise.all([q("hospitals"), q("values"), q("sources")]); SOURCES = sources;
  const all = new Map(list.map((r) => { let full = r.id, brief = r.id, sys = ""; try { full = show(r.id); brief = short(r.id); sys = rollup(r.id, "ownership"); } catch { /* no agreed name: the number stands */ } return [r.id, { ...r, full, short: brief, sys, county: COUNTY[r.c] ?? "Unknown", ccn: r.ccn ?? "", old: find(r.id) ? former(r.id).map((x) => x.name) : [], cells: new Map() }]; }));
  for (const r of values) all.get(r.h)?.cells.set(r.m, { v: typeof r.v === "number" ? r.v : null, n: num(r.n), notes: r.f ? String(r.f).match(/\d+/g) ?? [] : [], from: r.ps, to: r.pe });
  for (const x of all.values()) { x.stars = x.cells.get("hospital-overall-rating")?.v ?? null; const up = entity(find(x.id))?.relations?.find((r) => r.to === x.sys && r.from); x.since = up?.from ?? ""; }
  H = [...all.values()].filter((x) => x.stars !== null); OUT = [...all.values()].filter((x) => x.stars === null); for (const x of H) byId.set(x.id, x);
  const count = new Map(); for (const x of H) count.set(x.sys, (count.get(x.sys) ?? 0) + 1);
  LABELS.stars = [5, 4, 3, 2, 1].filter((n) => H.some((x) => x.stars === n)).map((n) => ({ kind: "stars", id: String(n), full: `${WORD[n]} star${n > 1 ? "s" : ""}`, short: `${WORD[n]} star${n > 1 ? "s" : ""}`, has: (x) => x.stars === n }));
  LABELS.name = [...count].filter(([id]) => id).map(([id]) => ({ kind: "name", id, full: show(id), short: short(id), has: (x) => x.sys === id })).sort((a, b) => a.full.localeCompare(b.full));
  for (const l of [...LABELS.stars, ...LABELS.name]) l.all = H.filter(l.has);
  LONE = H.filter((x) => (count.get(x.sys) ?? 0) < 2);
}
const WORD = ["", "One", "Two", "Three", "Four", "Five"];
export const LABELS = { stars: [], name: [] }; export let LONE = [];
export const label = (kind, id) => LABELS[kind].find((l) => l.id === id);

/** Medicare prints 98% first cesareans for Temple, on 80 births; the next highest is 41%. It is shown and left out of every pair. */
export const doubted = (x, m) => m.id === "PC_02" && (x.cells.get(m.id)?.v ?? 0) > 60;
export const val = (x, m) => (doubted(x, m) ? null : x.cells.get(m.id)?.v ?? null);
export function why(x, m) {
  if (doubted(x, m)) return gap("unreported", `${fig(m, x.cells.get(m.id).v)}, in doubt`);
  const c = x.cells.get(m.id), has = (n) => c?.notes.includes(String(n)); if (!c) return gap("na", "not in Medicare’s file");
  return has(1) ? gap("withheld", "too few cases") : has(19) ? gap("na", "not in this Medicare program") : has(7) ? gap("na", "no patients qualified") : gap("unreported", "not reported");
}

/** true when a hospital came into its system after the measured period began */
export const late = (x, m) => !!x.since && x.since > (x.cells.get(m.id)?.from ?? "9");

/** Every hospital under one label held against every hospital under another. Best first on both sides. win, tie, lose are counts of pairs, seen from the first label. */
export function meet(m, a, b) {
  const by = (l) => l.all.filter((x) => val(x, m) !== null).sort((x, y) => (m.low ? 1 : -1) * (val(x, m) - val(y, m)) || x.short.localeCompare(y.short)), A = by(a), B = by(b), r = { m, a, b, A, B, n: A.length * B.length, win: 0, tie: 0, lose: 0 };
  r.of = (x, y) => { const d = (m.low ? -1 : 1) * (val(x, m) - val(y, m)); return d > 0 ? "win" : d < 0 ? "lose" : "tie"; };
  for (const x of A) for (const y of B) r[r.of(x, y)]++;
  r.p = r.n ? (100 * (r.win + r.tie / 2)) / r.n : null; r.few = Math.min(A.length, B.length) < 3; r.lost = [...a.all, ...b.all].filter((x) => val(x, m) === null); return r;
}
/** Whole percent, but 0%, 50% and 100% only when it is exactly that. Under three hospitals on a side, the pairs are counted and no share is given. */
export const pc = (p) => `${p === 0 || p === 100 ? p : Math.round(p) === 50 && p !== 50 ? p.toFixed(1) : Math.min(99, Math.max(1, Math.round(p)))}%`;
export const share = (r) => (!r.n ? "no pairs" : r.few ? `${r.win} of ${r.n}` : pc(r.p));

/** The middle hospital of a group; with an even number, halfway between the two in the middle. */
export const middle = (vs) => { const s = [...vs].sort((a, b) => a - b), n = s.length; return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : null; };
/** How far apart two hospitals are on average: any two, two with the same stars, two in the same health system. */
export function spread(m) {
  const L = H.filter((x) => val(x, m) !== null), out = { any: [0, 0], stars: [0, 0], name: [0, 0] }, most = new Map(), gone = new Map();
  L.forEach((x, i) => { for (const y of L.slice(i + 1)) { const g = Math.abs(val(x, m) - val(y, m)); const add = (k) => { out[k][0] += g; out[k][1]++; }; add("any"); if (x.stars === y.stars) add("stars"); if (x.sys === y.sys) { add("name"); most.set(x.sys, (most.get(x.sys) ?? 0) + 1); gone.set(x.sys, (gone.get(x.sys) ?? 0) + g); } } });
  const [top, n] = [...most].sort((a, b) => b[1] - a[1])[0] ?? [];
  return { ...Object.fromEntries(Object.entries(out).map(([k, [s, n]]) => [k, { mean: n ? s / n : null, n }])), top: top && { name: show(top), n, less: out.name[1] > n ? (out.name[0] - gone.get(top)) / (out.name[1] - n) : null }, count: L.length };
}

const mon = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
export const span = (a, b) => (!a ? "" : a.slice(0, 4) === b.slice(0, 4) && a.endsWith("01-01") && b.endsWith("12-31") ? a.slice(0, 4) : `${mon(a)} to ${mon(b)}`);
const cellWith = (m) => H.map((x) => x.cells.get(m.id)).find((c) => c?.v !== null && c?.from);
export const periodOf = (m) => { const c = cellWith(m); return c ? span(c.from, c.to) : ""; };
export function datesOf(ms) { const c = ms.map(cellWith).filter(Boolean); return span(c.map((x) => x.from).sort()[0], c.map((x) => x.to).sort().at(-1)); }
