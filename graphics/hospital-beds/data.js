/* One count of a hospital's beds: { n, why, rooms, idle, cribs, parts, when, url, rec }. rooms are the beds between one wall and the next. n is null when there is none, and why says which kind of none. */
import { show, short, former } from "../shared/names.js";
/** A campus that changed from one Medicare number to another while both stayed open, so that no number ended. Its date is that of its old name. */
const MOVED = [{ site: "site:pa:campus-hup-cedar", from: "facility:390156", to: "facility:390111" }];
/** The years in which a cost report began, first to last, and the three of them the state and Medicare counts are set beside. */
export let YEARS = [], RECENT = [];
const month = (d, y = true) => new Date(`${d}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", ...(y && { year: "numeric" }) });
export const day = (d) => new Date(`${d}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
const span = (a, b) => `${month(a, a.slice(0, 4) !== b.slice(0, 4))} to ${month(b)}`;
const none = (why, more = {}) => ({ n: null, why, rooms: [], idle: 0, cribs: 0, parts: [], ...more });
export const POS = "https://data.cms.gov/sites/default/files/2026-10/e5a8afbb-a1f4-4d3b-bdb9-3968e194da0e/Hospital_and_other.DATA.Q3_2026.csv";
const KIND = { acute: "General", psychiatric: "Psychiatric", rehabilitation: "Rehabilitation", childrens: "Children’s", long_term: "Long-term", cancer: "Cancer", veterans: "Veterans", state_institution: "Psychiatric, state", other: "Other" };
const SITE = { "nj:NJ10302": "Marlton", "nj:NJ310022": "Voorhees", "nj:NJ10401": "Cherry Hill", "nj:NJ10403": "Stratford", "nj:NJ10802-1": "Washington Township" };

const UNIT = { "COMP MEDICAL REHAB": "rehabilitation", "PSYCHIATRIC >17": "adult psychiatric", "PSYCHIATRIC 0-17": "child psychiatric" };
const MAIN = { "facility:390115": "jefferson-torresdale" };
function cost(r, kinds, listed) {
  if (!r) return none(listed ? "no report held" : "no Medicare number"); const about = { when: span(r.ps, r.pe) + (r.mark ? `, ${r.mark}` : ""), url: r.url, rec: `Report ${r.rec}`, start: r.ps, end: r.pe };
  const n = r.beds ?? r.main; if (!(n > 0)) return none("left blank", about);
  const units = r.main > 0 ? n - r.main : 0, same = kinds.filter((k) => k.beds === units), hint = !units || !RECENT.includes(r.yr) ? "" : same.length === 1 ? ` (its 2025 state license has ${units} ${UNIT[same[0].unit]} beds)` : " that it does not name";
  const doubt = units > r.main && units % r.main === 0; // the main hospital counted again as its own units
  return { n, doubt, rooms: units > 0 ? [r.main, units] : [n], idle: 0, cribs: 0, main: r.main ?? null, hint, alone: "all in the main hospital", row: `Report ${r.rec}`, parts: units > 0 ? [[r.main, "in the main hospital"], [units, "in other units"]] : [], ...about };
}
function license(h, p, nj) {
  if (h.state === "PA") {
    if (!p) return none("no record held"); const at = p.rec.split(", ").slice(0, 2).join(", "), about = { when: "Pennsylvania, 2025", url: p.url, rec: at, row: at };
    if (p.loose) return none("county does not match", about); // the state's row has the hospital's name and another county, and the Commons does not join the two
    if (!(p.beds > 0)) return none("left blank", about);
    const known = p.staffed !== null, idle = known ? Math.max(0, p.beds - p.staffed) : 0;
    return { n: p.beds, rooms: [p.beds - idle], idle, cribs: 0, staffed: p.staffed, alone: "staffed beds left blank", parts: known ? [[p.staffed, "staffed"], ...(idle ? [[idle, "not staffed"]] : [])] : [], ...about };
  }
  if (!nj.length) return none("no record held");
  const n = nj.reduce((s, x) => s + x.beds, 0), cribs = nj.reduce((s, x) => s + (x.cribs ?? 0), 0);
  return { n, rooms: nj.map((x) => x.beds - (x.cribs ?? 0)), idle: 0, cribs, bare: n - cribs, alone: "one site, no bassinets", parts: [...(nj.length > 1 ? nj.map((x) => [x.beds, `at ${SITE[x.site] ?? "another site"}`]) : []), ...(cribs ? [[cribs, "newborn bassinets", "of"]] : [])], when: `New Jersey, ${month(nj[0].seen)}`, url: nj[0].url, rec: `License ${nj.map((x) => x.rec).join(", ")}`, row: `License ${nj.map((x) => x.rec).join(", ")}`, sites: nj };
}
export function read(hospitals, costs, pa, nj, units, campuses, joined) {
  const span = costs.map((c) => c.yr); YEARS = Array.from({ length: Math.max(...span) - Math.min(...span) + 1 }, (_, i) => Math.min(...span) + i); RECENT = YEARS.slice(-3);
  const all = hospitals.map((h) => {
    const mine = costs.filter((c) => c.id === h.id), kinds = units.filter((u) => u.id === h.id), by = Object.fromEntries(YEARS.map((y) => [y, cost(mine.filter((c) => c.yr === y).at(-1), kinds, h.ccn)]));
    const back = [...RECENT].reverse(), latest = back.find((y) => by[y].n !== null) ?? back.find((y) => by[y].when) ?? back[0]; // a count from before these three years is not set beside today’s license
    for (const j of joined) if (j.id === h.id) { const y = YEARS.find((x) => by[x].start <= j.at && j.at <= by[x].end); if (y) (by[y].joined ??= []).push({ name: `with ${short(j.gone)}`, says: `${show(j.gone)}’s Medicare number ended in ${month(j.at)} and its hospital has since counted under ${short(h.id)}’s.` }); }
    for (const m of MOVED) if (h.id === m.from || h.id === m.to) { const old = former(m.site)[0], y = YEARS.find((x) => by[x].start > old.until); if (y) (by[y].joined ??= []).push({ name: `${h.id === m.to ? "with" : "without"} ${short(m.site)}`, says: `${show(m.site)}, ${old.name} until ${month(`${old.until}-01`)}, left ${short(m.from)}’s Medicare number for ${short(m.to)}’s; reports that began in ${y} and later show it.` }); }
    const r = { state: license(h, pa.find((p) => p.id === h.id), nj.filter((x) => x.id === h.id)), cost: by[latest], file: h.beds > 0 ? { ...none(""), n: h.beds, rooms: [h.beds], when: "third quarter 2026 edition", url: POS, rec: h.ccn, row: `Provider ${h.ccn}` } : none(h.ccn ? "left blank" : "no Medicare number"), ...by };
    const v = ["state", "cost", "file"].map((k) => r[k].n).filter((x) => x !== null), ys = YEARS.map((y) => by[y].n);
    const places = campuses.filter((c) => c.id === h.id), only = r.state.sites?.length > 1 && r.state.sites.filter((x) => x.beds === r.file.n); // one campus whose licensed beds are the certification file's whole count
    if (only?.length === 1) r.file.echo = `the same number as the state’s for ${SITE[only[0].site]} alone`;
    return { campuses: places.length > 1 ? places.map((c) => short(c.main ? MAIN[h.id] ?? c.site : c.site)) : [], id: h.id, ccn: h.ccn, name: show(h.id), short: short(h.id), county: h.county, sites: (r.state.sites ?? []).map((x) => SITE[x.site]).filter(Boolean), st: h.state, kind: KIND[h.type] ?? h.type, r, counts: v.length, low: v.length ? Math.min(...v) : null, high: v.length ? Math.max(...v) : null, gap: v.length > 1 ? Math.max(...v) - Math.min(...v) : null, unsure: [YEARS[0], YEARS.at(-1)].find((y) => by[y].doubt) ?? null, change: ys[0] !== null && ys.at(-1) !== null && !by[YEARS[0]].doubt && !by[YEARS.at(-1)].doubt ? ys.at(-1) - ys[0] : null };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const many = all.filter((h) => h.gap !== null); for (const h of many) { h.rank = 1 + many.filter((x) => x.gap > h.gap).length; h.tied = many.filter((x) => x.gap === h.gap).length > 1; }
  return { all, many, by: new Map(all.map((h) => [h.id, h])) };
}
