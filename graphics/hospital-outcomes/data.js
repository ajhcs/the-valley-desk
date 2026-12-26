// Medicare's figures for the open hospitals, and the five ratings made from them. The figures are Medicare's; the reasons, the choice of figures and the weights are ours.
import { q } from "../shared/page.js";
import { gap, round } from "../shared/evidence.js";
import { show, short, former, find } from "../shared/names.js";

/* unit(v) says the figure whole. low: fewer or shorter ranks higher. end: what the first-ranked figure is. of: whom it covers. n: what the count behind it counts. brief: its name where weight is passed from one to another. */
const pct = (v, d = 0) => `${v.toFixed(d)}%`;
export const M = {
  OP_18b: { name: "Time in the emergency department", brief: "time in the emergency department", unit: (v) => `${v} minutes`, low: 1, end: "shortest", of: "at the median, for patients sent home", n: "visits sampled", file: "timely" },
  OP_22: { name: "Left before being seen", brief: "patients who left unseen", unit: (v) => pct(v), low: 1, end: "fewest", of: "of emergency visits", n: "visits", file: "timely" },
  SEP_1: { name: "Full sepsis care", brief: "full sepsis care", unit: (v) => pct(v), end: "most", of: "of patients with severe sepsis", n: "patients", file: "timely" },
  COMP_HIP_KNEE: { name: "Complications, new hip or knee", brief: "complications", unit: (v) => pct(v, 1), low: 1, end: "fewest", of: "of Medicare patients, adjusted", n: "Medicare stays", file: "deaths" },
  READM_30_HIP_KNEE: { name: "Back within 30 days, new hip or knee", brief: "returns within 30 days", unit: (v) => pct(v, 1), low: 1, end: "fewest", of: "of Medicare patients, adjusted", n: "Medicare stays", file: "returns" },
  H_COMP_6_Y_P: { name: "Told how to recover at home", brief: "advice on recovery", unit: (v) => pct(v), end: "most", of: "of surveyed patients", n: "surveys", file: "survey" },
  PC_07b: { name: "Severe birth complications", brief: "severe complications", unit: (v) => `${v} per 10,000 deliveries`, low: 1, end: "fewest", of: "adjusted for risk", n: "deliveries", file: "births" },
  PC_02: { name: "Cesareans, first births at lower risk", brief: "cesareans", unit: (v) => pct(v), low: 1, end: "fewest", of: "of those births", n: "births", file: "births" },
  H_COMP_1_A_P: { name: "Nurses always communicated well", brief: "nurses’ communication", unit: (v) => pct(v), end: "most", of: "of surveyed patients", n: "surveys", file: "survey" },
  MORT_30_AMI: { name: "Died within 30 days, heart attack", brief: "heart attack deaths", unit: (v) => pct(v, 1), low: 1, end: "fewest", of: "of Medicare patients, adjusted", n: "Medicare stays", file: "deaths" },
  MORT_30_HF: { name: "Died within 30 days, heart failure", brief: "heart failure deaths", unit: (v) => pct(v, 1), low: 1, end: "fewest", of: "of Medicare patients, adjusted", n: "Medicare stays", file: "deaths" },
  READM_30_AMI: { name: "Back within 30 days, heart attack", brief: "heart attack returns", unit: (v) => pct(v, 1), low: 1, end: "fewest", of: "of Medicare patients, adjusted", n: "Medicare stays", file: "returns" },
  READM_30_HF: { name: "Back within 30 days, heart failure", brief: "heart failure returns", unit: (v) => pct(v, 1), low: 1, end: "fewest", of: "of Medicare patients, adjusted", n: "Medicare stays", file: "returns" },
  H_COMP_3_A_P: { name: "Help always came quickly", brief: "quick help", unit: (v) => pct(v), end: "most", of: "of surveyed patients", n: "surveys", file: "survey" },
  H_CLEAN_HSP_A_P: { name: "Room always clean", brief: "clean rooms", unit: (v) => pct(v), end: "most", of: "of surveyed patients", n: "surveys", file: "survey" },
  H_REST_QUIET_HSP_A_P: { name: "Always quiet at night", brief: "quiet nights", unit: (v) => pct(v), end: "most", of: "of surveyed patients", n: "surveys", file: "survey" },
};
export const USES = [
  { id: "heart", letter: "H", name: "Heart trouble", what: "heart trouble", recipe: [["MORT_30_AMI", 25], ["MORT_30_HF", 25], ["READM_30_AMI", 25], ["READM_30_HF", 25]] },
  { id: "emergency", letter: "E", name: "Emergency visit", what: "an emergency visit", recipe: [["OP_18b", 40], ["OP_22", 30], ["SEP_1", 30]] },
  { id: "joint", letter: "K", name: "New hip or knee", what: "a new hip or knee", recipe: [["COMP_HIP_KNEE", 50], ["READM_30_HIP_KNEE", 30], ["H_COMP_6_Y_P", 20]] },
  { id: "birth", letter: "B", name: "Having a baby", what: "having a baby", recipe: [["PC_07b", 50], ["PC_02", 30], ["H_COMP_1_A_P", 20]] },
  { id: "comfort", letter: "C", name: "Comfortable stay", what: "a comfortable stay", recipe: [["H_COMP_1_A_P", 40], ["H_COMP_3_A_P", 20], ["H_CLEAN_HSP_A_P", 20], ["H_REST_QUIET_HSP_A_P", 20]] },
];
USES.forEach((u, i) => { u.i = i; u.c = `var(--r${i + 1})`; });
export const useOf = (id) => USES.find((u) => u.id === id);

export let H = [], SOURCES = []; export const byId = new Map();
export const AREA = "Delaware Valley";
const COUNTY = { 34005: "Burlington", 34007: "Camden", 34015: "Gloucester", 34021: "Mercer", 42017: "Bucks", 42029: "Chester", 42045: "Delaware", 42091: "Montgomery", 42101: "Philadelphia" };
const num = (x) => (x === null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));
export async function load() {
  const [list, values, sources] = await Promise.all([q("hospitals"), q("values"), q("sources")]); SOURCES = sources;
  H = list.map((r) => { let full = r.id, brief = r.id; try { full = show(r.id); brief = short(r.id); } catch { /* no agreed name: the number stands */ } return { ...r, full, short: brief, county: COUNTY[r.c] ?? "Unknown", ccn: r.ccn ?? "", old: find(r.id) ? former(r.id).map((x) => x.name) : [], cells: new Map() }; });
  for (const x of H) byId.set(x.id, x);
  for (const r of values) byId.get(r.h)?.cells.set(r.m, { v: typeof r.v === "number" ? r.v : null, n: num(r.n), said: r.said, notes: r.f ? String(r.f).match(/\d+/g) ?? [] : [], from: r.ps, to: r.pe, url: r.u });
  for (const x of H) x.stars = x.cells.get("hospital-overall-rating")?.v ?? null;
  for (const m of Object.keys(M)) stand(m);
}

/* Standing on one figure: the share of the other hospitals it is ahead of, ties counting half, 0 to 100. */
const ST = new Map();
function stand(m) {
  const all = H.filter((x) => val(x, m) !== null), sign = M[m].low ? -1 : 1, out = new Map(), vs = all.map((x) => val(x, m));
  for (const a of all) { let s = 0, ahead = 0, same = 0; for (const b of all) if (a !== b) { const d = sign * (val(a, m) - val(b, m)); s += d > 0 ? 1 : d === 0 ? .5 : 0; if (d < 0) ahead++; if (d === 0) same++; } out.set(a.id, { s: all.length > 1 ? 100 * s / (all.length - 1) : 0, place: ahead + 1, tied: same > 0 }); }
  const best = sign > 0 ? Math.max(...vs) : Math.min(...vs); ST.set(m, { rows: out, count: all.length, best });
}
export const val = (x, m) => x.cells.get(m)?.v ?? null;
export const standing = (m) => ST.get(m);

/** rate(use, weights) -> { rows: Map(id -> { score, place, tied }), count }. Only hospitals with every figure that counts. Ratings that agree to one decimal share a place. */
export function rate(u, w) {
  const sum = w.reduce((a, b) => a + b, 0), got = [];
  for (const x of H) { let s = 0, ok = true; u.recipe.forEach(([m], i) => { if (!w[i]) return; const t = ST.get(m).rows.get(x.id); if (!t) ok = false; else s += w[i] * t.s; }); if (ok) got.push({ x, score: s / sum }); }
  got.sort((a, b) => b.score - a.score || a.x.short.localeCompare(b.x.short)); const r = (v) => round(v, 1);
  for (const g of got) { g.place = 1 + got.filter((o) => r(o.score) > r(g.score)).length; g.tied = got.some((o) => o !== g && r(o.score) === r(g.score)); }
  return { rows: new Map(got.map((g) => [g.x.id, g])), list: got, count: got.length };
}

/** Why one figure is not there, in Medicare's terms. */
export function whyCell(x, m) {
  if (["PC_02", "PC_07b"].includes(m) && noBirths(x)) return gap("na", "no births at this hospital");
  const c = x.cells.get(m), has = (n) => c?.notes.includes(String(n)); if (!c) return gap("na", !x.ccn ? "no Medicare number" : x.type === "cancer" ? "cancer hospital, not ranked" : "not in Medicare’s file");
  return has(1) ? gap("withheld", "too few cases") : has(19) ? gap("na", "not in this Medicare program") : has(7) ? gap("na", "no patients qualified") : gap("unreported", "not reported");
}
export const noBirths = (x) => /does not provide inpatient labor/.test(x.cells.get("SM_7")?.said ?? "");
/** Why there is no rating: the first of the reasons that explains most, and the figures it is missing. */
export function whyNot(x, u, w) {
  const lost = u.recipe.filter(([m], i) => w[i] && val(x, m) === null).map(([m]) => ({ m, g: whyCell(x, m) })), pick = ["na", "withheld", "unreported"].flatMap((k) => lost.filter((l) => l.g.gap === k))[0];
  return { ...pick.g, lost, whole: lost.length === w.filter(Boolean).length };
}
/** Medicare prints 98% for Temple, on 80 births, where the next highest is 41%. Shown as published, and marked. */
export const doubted = (x, m) => m === "PC_02" && (val(x, m) ?? 0) > 60;

const mon = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
export const span = (a, b) => (!a ? "" : a.slice(0, 4) === b.slice(0, 4) && a.endsWith("01-01") && b.endsWith("12-31") ? a.slice(0, 4) : `${mon(a)} to ${mon(b)}`);
const cellWith = (m) => H.map((x) => x.cells.get(m)).find((c) => c?.v !== null && c?.from);
export const periodOf = (m) => { const c = cellWith(m); return c ? span(c.from, c.to) : ""; };
export function datesOf(ms) { const c = ms.map(cellWith).filter(Boolean); return span(c.map((x) => x.from).sort()[0], c.map((x) => x.to).sort().at(-1)); }
export const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
export const place = (r, count, words = "") => `${r.tied ? "tied " : ""}${nth(r.place)} of ${count}${words}`;
