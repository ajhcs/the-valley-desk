import { resourceBase } from "../shared/edition.js";
// Women, wards and distances. Straight lines on a sphere, from the middle of each census tract to a ward in the nine counties.
import { q, loadGeo, COUNTIES } from "../shared/page.js";
import { find, show, short } from "../shared/names.js";
const R = Math.PI / 180;
export const miles = (a, b) => 2 * 3958.7613 * Math.asin(Math.sqrt(Math.sin((a.lat - b.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((a.lon - b.lon) * R / 2) ** 2));
const DCMH = "pa:041801", CROZER = "pa:037201", TEMPLE = "pa:200701", TWF = "pa:campus-temple-women-families", GV = "pa:071001";
/** Each stage begins with a recorded change to a ward and lasts until the next. */
export const STAGES = [
  { on: "January 1, 2022", tag: "Jan 1, 2022", open: [DCMH, CROZER, TEMPLE, GV] },
  { on: "February 1, 2022", tag: "Jan 2022", what: "closed", ward: DCMH, open: [CROZER, TEMPLE, GV], event: "maternity:dcmh-2022" },
  { on: "May 1, 2025", tag: "Apr 2025", what: "closed", ward: CROZER, open: [TEMPLE, GV], event: "maternity:crozer-chester-2025" },
  { on: "September 3, 2025", tag: "Sep 3, 2025", what: "moved", ward: TEMPLE, to: TWF, open: [TWF, GV], event: "maternity:temple-main-2025" },
  { on: "December 2026", tag: "Dec 1, 2025", what: "paused", ward: GV, open: [TWF], event: "maternity:grand-view-2025" }];
const CHANGING = new Set([DCMH, CROZER, TEMPLE, TWF, GV]);
// Where a name covers more than one place, the place that has the ward.
const CALL = { "nj:NJ310022": ["Virtua Voorhees", "Virtua Voorhees"], [TEMPLE]: ["Temple University Hospital, North Broad Street", "Temple, N. Broad St."], [TWF]: ["Temple Women & Families Hospital", "Temple Women & Families"], [DCMH]: [null, "Delaware County Memorial"], "pa:290801": [null, "Chester County Hospital"] };
export let tracts, wards, ward, tract, outlines, events, region;
export const full = (c) => (c === "all" ? "Nine counties" : c === "42101" ? "Philadelphia" : `${COUNTIES[c]} County`);
export const within = (c) => (c === "all" ? "the nine counties" : full(c));
const rings = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flat();
export const inside = (p, f) => { let hit = false; for (const r of rings(f.geometry)) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if (yi > p.lat !== yj > p.lat && p.lon < (xj - xi) * (p.lat - yi) / (yj - yi) + xi) hit = !hit; } return hit; };

export async function load() {
  const [people, w, ev, births, care, at, o] = await Promise.all([q("women"), q("wards"), q("events"), q("births"), q("care"), fetch(resourceBase + "maternity-distance/places.json").then((r) => r.json()), loadGeo("counties")]);
  outlines = o.features; events = new Map(ev.map((e) => [e.id, { ...e, src: JSON.parse(e.src) }]));
  const born = new Map(births.map((b) => [find(b.n), b])), sure = new Map(care.map((c) => [find(c.n), c]));
  wards = w.map((x) => { const id = find(x.id) ?? find(x.n), call = CALL[x.id] ?? []; const stage = STAGES.findIndex((s) => s.ward === x.id), b = x.id === TWF ? null : born.get(id); return { id: x.id, lat: x.lat, lon: x.lon, c: x.c, name: (call[0] ?? show(id)).replace(/ \((closed|former)[^)]*\)/i, ""), short: (call[1] ?? short(id)).replace(/ \((closed|former)[^)]*\)/i, ""), address: x.a, city: x.city, births: b ?? null, care: sure.get(id) ?? null, change: stage > 0 ? STAGES[stage] : null, opened: STAGES.find((s) => s.to === x.id) ?? null }; });
  ward = new Map(wards.map((x) => [x.id, x]));
  // The outer edge of the region: the sides of a county outline that no other county shares.
  const sides = new Map(), key = (p) => p.map((n) => n.toFixed(4)).join(); for (const f of outlines) for (const r of rings(f.geometry)) for (let i = 0; i + 1 < r.length; i++) { const k = [key(r[i]), key(r[i + 1])].sort().join("|"); sides.set(k, sides.has(k) ? null : [r[i], r[i + 1]]); }
  const edge = [...sides.values()].filter(Boolean), Y = 69.1, toEdge = (p) => { const X = Y * Math.cos(p.lat * R); let best = 1e9; for (const [a, b] of edge) { const ax = (a[0] - p.lon) * X, ay = (a[1] - p.lat) * Y, dx = (b[0] - a[0]) * X, dy = (b[1] - a[1]) * Y, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy)); } return best; };
  tracts = people.filter((t) => at[t.id.slice(6)]).map((t) => { const [lon, lat, name] = at[t.id.slice(6)], p = { lon, lat }; return { id: t.id.slice(6), c: t.c, w: t.w, ss: t.ss, z: t.z, lon, lat, name: name || `${full(t.c)}, no neighborhood name`, num: String(+(t.id.slice(11) / 100).toFixed(2)), edge: toEdge(p), d: new Map(wards.map((x) => [x.id, miles(p, x)])) }; });
  // Several tracts share a town's name; each of those also carries its number, so that no two read alike.
  const same = new Map(); for (const t of tracts) same.set(t.c + t.name, (same.get(t.c + t.name) ?? 0) + 1); for (const t of tracts) t.label = same.get(t.c + t.name) > 1 ? `${t.name}, tract ${t.num}` : t.name;
  tract = new Map(tracts.map((t) => [t.id, t])); region = { from: tracts.length };
}
export const isOpen = (id, stage, off = []) => (!CHANGING.has(id) || STAGES[stage].open.includes(id)) && !off.includes(id);
export const openAt = (stage, off) => wards.filter((w) => isOpen(w.id, stage, off));
export function reach(t, list) { let id = null, d = Infinity; for (const w of list) { const m = t.d.get(w.id); if (m < d) { d = m; id = w.id; } } return { id, d }; }
export const mine = (c) => (c === "all" ? tracts : tracts.filter((t) => t.c === c));
/** A count of women with its 90% margin of error. Among tracts with nobody counted only the widest margin is used, as the Census Bureau advises. */
export const count = (ts) => ({ n: ts.reduce((a, t) => a + t.w, 0), moe: Math.sqrt(ts.reduce((a, t) => a + t.ss, 0) + Math.max(0, ...ts.map((t) => t.z)) ** 2) });
/** One rounding for every distance shown, and the change is always the difference between the two figures shown. */
export const tenth = (x) => +x.toFixed(1);
/** Every tract of the place with its ward now and on January 1, 2022. */
export function measure(c, stage, off) {
  const now = openAt(stage, off), then = openAt(0);
  return mine(c).map((t) => { const b = reach(t, now), a = reach(t, then); return { id: t.id, t, now: b.d, to: b.id, then: a.d, was: a.id, more: b.d - a.d, diff: tenth(tenth(b.d) - tenth(a.d)), most: t.edge < b.d }; });
}
/** Wards outside the nine counties are not on record. A tract nearer the edge than the limit could be within the limit of one, so whether its women are past it is not known. */
export const inDoubt = (r, m, k = "now") => r[k] > m && r.t.edge < m;
/** Women past the limit: n at most, by the wards on record, with its margin; and least, those who are past it wherever a ward outside stands. */
export const beyond = (rows, m, k = "now") => { const past = rows.filter((r) => r[k] > m); return { ...count(past.map((r) => r.t)), least: past.reduce((a, r) => a + (r.t.edge < m ? 0 : r.t.w), 0) }; };
/** What the recorded changes did to that number, tract by tract: from lo to hi, with the wards outside taken as they are at both dates. */
export const change = (from, to, m, k = "now") => { let lo = 0, hi = 0; from.forEach((a, i) => { const was = a[k] > m, is = to[i].now > m, w = a.t.w, sure = a.t.edge >= m; if (is && !was) { hi += w; if (sure) lo += w; } else if (was && !is) { lo -= w; if (sure) hi -= w; } }); return { lo, hi }; };
