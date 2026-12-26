// The 29 measures, the nine counties' values, and each county's place on every measure that can be ranked.
import { q, COUNTIES } from "../shared/page.js";
import { apart, round, gap, WITHHELD, UNREPORTED } from "../shared/evidence.js";
import { GROUPS as RAW } from "./measures.js";

export const FIPS = Object.keys(COUNTIES), YESNO = "v124";
/** The publisher prints these the other way up as well: people for each one. */
export const PER = { v004: "people per physician", v062: "people per provider", v088: "people per dentist" };
export const NOT_RANKED = gap("na", "not ranked"), NO_RANGE = gap("unreported", "not published");
/** What a percentage or rate is counted in, in full, and a shorter name for a phone. */
const OF = {
  v001: ["years per 100,000 residents", "Years of life lost"], v036: ["days a month", "Poor physical days"], v037: ["% of births"], v042: ["days a month", "Poor mental days"], v002: ["% of adults"],
  v155: ["% of traditional Medicare enrollees"], v132: ["% of residents"], v133: ["out of 10", "Food environment"], v004: ["per 100,000 residents", "Primary care doctors"], v062: ["per 100,000 residents", "Mental health care"], v088: ["per 100,000 residents"],
  v005: ["per 100,000 Medicare enrollees", "Preventable stays"], v050: ["% of women 65 to 74 on Medicare", "Mammograms"], v085: ["% of residents under 65"],
  v136: ["% of households", "Housing problems"], v067: ["% of workers", "Driving alone"], v137: ["% of those driving alone", "Long drives to work"], v125: ["µg per cubic meter", "Fine particles in air"], v124: ["", "Water violation"], v166: ["% of households"], v181: ["visits per resident"],
  v069: ["% of adults 25 to 44"], v168: ["% of adults 25 and over", "Finished high school"], v023: ["% unemployed"], v044: ["to 1"], v024: ["% of children"], v135: ["per 100,000 residents"], v140: ["per 10,000 residents", "Clubs, associations"], v171: ["% of median household income", "Child care cost"],
};
export const GROUPS = RAW.map((g) => ({ id: g.id, name: g.name }));
export const M = RAW.flatMap((g) => g.m.map(([code, name, good, , d, years, source, def, varies]) => ({
  id: code, code, name: code === "v005" ? "Preventable hospital stays" : name, short: OF[code][1] ?? name, group: g.id, groupName: g.name, result: g.id === "health", high: good === "high", d, years, source, def, varies: !!varies, ranked: code !== YESNO,
  pct: OF[code][0].startsWith("%"), unit: OF[code][0].replace(/^% ?/, ""),
})));
export const byCode = new Map(M.map((m) => [m.code, m])), RANKED = M.filter((m) => m.ranked);
export const nth = (n) => n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th");

export async function load() {
  const [rows, [src], labels] = await Promise.all([q("values", { codes: M.map((m) => m.code) }), q("source"), q("labels")]);
  for (const m of M) {
    m.label = labels.find((r) => r.m === m.code)?.label ?? m.name;
    const at = new Map(rows.filter((r) => r.m === m.code).map((r) => [r.g, r])), num = (x) => (x ?? null);
    if (at.size !== rows.filter(r => r.m === m.code).length)
      throw new Error("A county measure has more than one observation for the same place.");
    m.at = Object.fromEntries(FIPS.map((c) => { const r = at.get(`county:${c}`); return [c, { c, v: num(r?.v), lo: num(r?.lo), hi: num(r?.hi), gone: r?.v === null || !r ? (r?.s ? WITHHELD : UNREPORTED) : null }]; }));
    m.modeled = [...at.values()].some((r) => r.k); m.us = num(at.get("nation:US")?.v); m.states = { 34: num(at.get("state:34")?.v), 42: num(at.get("state:42")?.v) };
    const all = FIPS.map((c) => m.at[c]).filter((r) => r.v !== null), better = (a, b) => (m.high ? a.v > b.v + 1e-12 : a.v < b.v - 1e-12);
    m.n = all.length; m.dec = m.ranked ? Math.max(m.d, apart(all.map((r) => r.v), { least: m.d, most: 2 })) : 0; m.ranges = all.filter((r) => r.lo !== null && r.hi !== null).length;
    /* a range that stops at its own figure cannot be tested against another: the publisher's library ranges do so in three counties */
    m.stuck = all.filter((r) => r.lo !== null && r.hi !== null && (r.v <= r.lo || r.v >= r.hi)).length; m.usable = m.ranges > 0 && !m.stuck;
    for (const r of all) {
      r.has = r.lo !== null && r.hi !== null;
      if (m.ranked) { r.place = 1 + all.filter((x) => better(x, r)).length; r.tied = all.filter((x) => Math.abs(x.v - r.v) < 1e-12).length > 1; r.last = !all.some((x) => better(r, x)); }
      r.meets = r.has && m.usable ? all.filter((x) => x !== r && x.lo !== null && x.hi !== null && x.lo <= r.hi && r.lo <= x.hi).map((x) => x.c) : [];
    }
    m.order = [...FIPS].sort((a, b) => (m.at[a].v === null) - (m.at[b].v === null) || (m.high ? -1 : 1) * (m.at[a].v - m.at[b].v) || COUNTIES[a].localeCompare(COUNTIES[b]));
  }
  return src;
}
const past = new Map();
/** The same measure in the publisher's earlier years: its own consistent series where it keeps one, else each release's figure, the later release where two carry the same years. The figures of the 2025 release are not earlier years. Places are counted within one year, and only where all nine have a figure. */
export const earlier = (m) => past.get(m.code) ?? past.set(m.code, q("earlier", { code: m.code }).then((all) => {
  const series = all.some((r) => r.t), by = Map.groupBy(all.filter((r) => !!r.t === series), (r) => r.p), rows = [...by].filter(([p, l]) => l.length === 9 && p.replace("-", " to ") !== m.years).map(([p, l]) => ({ period: l[0].i ? l[0].i.replace(/ & /, " and ") : p.replace("-", " to "), starts: !!l[0].s, note: l[0].n ? "publisher notes a change" : l[0].d ? "differs from its release" : "", at: Object.fromEntries(l.map((r) => [r.c, { v: r.v, rough: !!r.r, place: 1 + l.filter((x) => (m.high ? x.v > r.v + 1e-9 : x.v < r.v - 1e-9)).length, tied: l.filter((x) => Math.abs(x.v - r.v) < 1e-9).length > 1 }])) }));
  return { series, rows: rows.slice(-10).reverse() };
})).get(m.code);
const nf = (d) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** The bare figure, with % where it is a share. */
export const digits = (m, v, d = m.dec) => (m.code === YESNO ? (v ? "Violation" : "No violation") : `${nf(d).format(round(v, d))}${m.pct ? "%" : ""}`);
/** The figure with what it is counted in. */
export const full = (m, v) => (m.code === YESNO ? digits(m, v) : m.pct ? `${digits(m, v)} ${m.unit}` : `${digits(m, v)} ${m.unit}`);
/** The difference between the two figures as shown. */
export function between(m, a, b) {
  const x = Math.abs(round(a, m.dec) - round(b, m.dec)); if (Math.abs(a - b) < 1e-12) return "Exactly the same"; if (x < 10 ** -m.dec / 2) return `Less than ${nf(m.dec).format(10 ** -m.dec)} apart`;
  return `${nf(m.dec).format(x)} ${m.pct ? (x === 1 ? "point" : "points") : m.unit.split(" ")[0].match(/^(days|years|visits|µg)$/)?.[0] ?? ""}`.trim() + " apart";
}
export const placeWord = (r) => (r.place ? `${r.tied ? "tied " : ""}${nth(r.place)}` : "not ranked");
/** How far one figure can be told from the others: its 95% range meets another county's, meets none, or there is none to compare. */
export const doubt = (m, r) => (!m.usable || !r.has ? "open" : r.meets.length ? "meets" : "clear");
/** One county over a set of measures: how often first and last, and which measures stand on each step. */
export function sum(c, set = RANKED) {
  const at = set.map((m) => m.at[c]).filter((r) => r.place), k = at.length;
  return { n: k, first: at.filter((r) => r.place === 1).length, last: at.filter((r) => r.last).length, tiedFirst: at.some((r) => r.place === 1 && r.tied), tiedLast: at.some((r) => r.last && r.tied), steps: Array.from({ length: 9 }, (_, i) => set.filter((m) => m.at[c].place === i + 1)) };
}
