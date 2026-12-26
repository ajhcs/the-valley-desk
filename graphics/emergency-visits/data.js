import { q } from "../shared/page.js";
import { show, short } from "../shared/names.js";

/* What is timed. Minutes are medians Medicare publishes; the last one is a share. The year and the dates of each are read from its records. */
export const VISITS = {
  b: { id: "OP_18b", name: "Patients sent home, not psychiatric", rest: "", title: "Emergency visit times", mins: true },
  a: { id: "OP_18a", name: "All patients who left", rest: "psychiatric visits and transfers included", title: "Emergency visit times", mins: true },
  c: { id: "OP_18c", name: "Psychiatric patients", rest: "", title: "Emergency visit times", mins: true },
  d: { id: "OP_18d", name: "Patients moved to another hospital", rest: "", title: "Emergency visit times", mins: true },
  l: { id: "OP_22", name: "Left before being seen", rest: "", title: "Emergency patients who left unseen", mins: false },
};
/* One Medicare number, several places that treat patients. Names as in /docs/names; rehabilitation and psychiatric sites are not counted. */
export const CAMPUSES = {
  390111: ["HUP main campus", "HUP Cedar"], 390027: ["Temple main campus", "Episcopal Campus", "Jeanes Campus", "Women & Families"], 390174: ["Center City", "Jefferson Methodist"],
  390115: ["Torresdale", "Frankford", "Bucks"], 310086: ["Stratford", "Cherry Hill", "Washington Township"], 310022: ["Voorhees", "Marlton"], 390035: ["Upper Bucks", "Quakertown"],
};
const WHY = { 1: "too few cases", 5: "no result this period", 19: "not in Medicare’s quality reporting" };
export const day = (d) => new Date(`${d}T12:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }), span = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? `${day(a).replace(/, \d+$/, "")} to ${day(b)}` : `${day(a)} to ${day(b)}`);
/** One measure has one period in the release. Two would mean two releases in one drawing. */
function period(all, id) { const [p, ...more] = [...new Set(all.map((m) => m[id]).filter(Boolean).map((x) => `${x.from}|${x.to}`))]; if (!p || more.length) throw new Error(`${id}: ${more.length + 1} periods`); const [a, b] = p.split("|"); return { year: +b.slice(0, 4), dates: span(a, b) }; }
const AREA = (c) => (c === "42101" ? "phl" : c.startsWith("34") ? "nj" : "pa");

export async function load() {
  const got = await q("hospitals"), all = got.map((r) => (typeof r.m === "string" ? JSON.parse(r.m) : r.m)); for (const d of Object.values(VISITS)) Object.assign(d, period(all, d.id)); COMPANY.busy.sub = `in ${period(all, "EDV").year}`;
  const rows = got.map((r, i) => {
    const m = all[i], ccn = r.id.slice(9), num = (x) => (x === null || x === undefined || x === "" || !Number.isFinite(+x) ? null : +x);
    const o = { id: r.id, ccn, name: show(r.id), short: short(r.id), open: r.status === "open", beds: num(r.beds), bedsOn: r.beds === null ? null : day(r.beds_on), area: AREA(r.county), url: r.url, busy: m.EDV?.v ?? null, visits: num(m.OP_22?.n), sites: CAMPUSES[ccn] ?? null, m: {} };
    for (const [k, d] of Object.entries(VISITS)) { const x = m[d.id] ?? {}; o.m[k] = { v: num(x.v), n: num(x.n), rec: x.rec, why: WHY[x.f] ?? "not reported" }; }
    return o;
  });
  return { rows, sources: await q("sources"), release: day(got[0].release).replace(/ \d+,/, "") };
}

/* Four kinds of company. key: the group a hospital is in. head: what stands over the group. of: how a sentence names it. */
/* Medicare sorts emergency departments into four groups by visits in a year; these are its limits. */
const BUSY = { "very high": "60,000 visits or more", high: "40,000 to 59,999 visits", medium: "20,000 to 39,999 visits", low: "Under 20,000 visits" };
export const COMPANY = {
  busy: { name: "As busy", keys: ["very high", "high", "medium", "low"], key: (h) => h.busy, head: (k) => BUSY[k], sub: "", of: (n) => `the median of the ${n}\u00a0as\u00a0busy` },
  area: { name: "Same area", keys: ["phl", "pa", "nj"], key: (h) => h.area, head: (k) => ({ phl: "Philadelphia", pa: "Pennsylvania suburbs", nj: "New Jersey" })[k], sub: "", of: (n, k) => `the ${{ phl: "Philadelphia", pa: "suburban Pennsylvania", nj: "New Jersey" }[k]} median` },
  beds: { name: "As large", keys: ["l", "m", "s"], key: (h) => (h.beds === null ? null : h.beds >= 400 ? "l" : h.beds >= 200 ? "m" : "s"), head: (k) => ({ l: "400 beds or more", m: "200 to 399 beds", s: "Under 200 beds" })[k], sub: "2024 cost report", of: (n) => `the median of the ${n}\u00a0as\u00a0large` },
  all: { name: "All hospitals", keys: ["all"], key: () => "all", head: (k, n) => `All ${n} hospitals`, sub: "", of: (n) => `the median of all ${n}` },
};
export const FEW = 5;   // fewer than this has no middle

export function groups(rows, company, visit) {
  const c = COMPANY[company], out = new Map(), mins = VISITS[visit].mins;
  for (const k of c.keys) {
    const has = rows.filter((h) => h.open && h.m[visit].v !== null && c.key(h) === k).sort((a, b) => a.m[visit].v - b.m[visit].v || a.short.localeCompare(b.short)); if (!has.length) continue;
    const v = has.map((h) => h.m[visit].v), n = v.length, raw = (v[(n - 1) >> 1] + v[n >> 1]) / 2;
    out.set(k, { k, has, mid: n < FEW ? null : mins ? Math.round(raw) : raw, head: c.head(k, n), sub: c.sub, of: c.of(n, k) });
  }
  return out;
}
const NB = "\u00a0";   // a time never breaks across lines
export const time = (v) => (v < 60 ? `${v}${NB}min` : `${Math.floor(v / 60)}h${NB}${String(v % 60).padStart(2, "0")}m`);
export const say1 = (v, visit) => (VISITS[visit].mins ? time(v) : `${v}%`);
export const gapOf = (d, visit) => { const a = Math.abs(d); return VISITS[visit].mins ? time(a) : `${a}${NB}${a === 1 ? "point" : "points"}`; };
export const signed = (d, visit) => (d === 0 ? "same" : `${d > 0 ? "+" : "−"}${gapOf(d, visit)}`);
