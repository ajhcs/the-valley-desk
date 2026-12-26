// Hospitals, starting places and distances. Miles are straight lines on a sphere.
import { q, loadGeo } from "../shared/page.js";
import { find, show, short } from "../shared/names.js";
import { miles, inside, center } from "./geo.js";
const R = Math.PI / 180;
export const FAR = 30;                       // the drawing ends here
export const hm = (v) => v < 60 ? `${Math.round(v)}\u00a0min` : `${Math.floor(v / 60)}\u00a0h\u00a0${String(Math.round(v % 60)).padStart(2, "0")}\u00a0min`;
const one = (x) => (Math.round(x * 10) / 10).toFixed(1), pts = (d, k = 0) => `${d.toFixed(k)}\u00a0${+d.toFixed(k) === 1 ? "point" : "points"}`;
/** on: the line under the title, after the name. of: the full definition, for Source. way: which figure is ahead. word: the comparison, always about the figure and never about the care. */
export const M = {
  OP_18b: { name: "Median emergency visit", on: "discharged patients, 2025", of: "Medicare, 2025: arrival to leaving for patients of any insurer sent home, psychiatric patients left out", dates: "January to December 2025", way: -1, best: "Shortest", more: "shorter", less: "longer", say: hm, gap: hm, tick: (v) => `${v / 60} h`, step: 60, unit: "minutes", n: "visits sampled", file: "Timely and effective care", set: "yv7e-xc69" },
  OP_22: { name: "Left before being seen", on: "share of emergency patients, 2024", of: "Medicare, 2024: share of all emergency patients", dates: "January to December 2024", way: -1, best: "Lowest", more: "lower", less: "higher", say: (v) => `${v}%`, gap: (d) => pts(d), tick: (v) => `${v}%`, step: 5, unit: "%", n: "emergency visits", file: "Timely and effective care", set: "yv7e-xc69" },
  SEP_1: { name: "Sepsis care given in full", on: "share of sepsis patients, 2025", of: "Medicare, 2025: share of sepsis patients given every recommended step", dates: "January to December 2025", way: 1, best: "Highest", more: "higher", less: "lower", say: (v) => `${v}%`, gap: (d) => pts(d), tick: (v) => `${v}%`, step: 25, top: 100, unit: "%", n: "patients sampled", file: "Timely and effective care", set: "yv7e-xc69" },
  H_RECMND_LINEAR_SCORE: { name: "Patients would recommend", on: "average inpatient survey score, 2025", of: "Medicare, 2025: average survey score from inpatients, 0 to 100", dates: "January to December 2025", way: 1, best: "Highest", more: "higher", less: "lower", say: (v) => `${v} of 100`, gap: (d) => pts(d), tick: (v) => `${v}`, step: 25, top: 100, unit: "of 100", n: "surveys", file: "Patient survey (HCAHPS)", set: "dgck-syfz" },
  H_CLEAN_LINEAR_SCORE: { name: "Clean rooms", on: "average inpatient survey score, 2025", of: "Medicare, 2025: average survey score from inpatients, 0 to 100", dates: "January to December 2025", way: 1, best: "Highest", more: "higher", less: "lower", say: (v) => `${v} of 100`, gap: (d) => pts(d), tick: (v) => `${v}`, step: 25, top: 100, unit: "of 100", n: "surveys", file: "Patient survey (HCAHPS)", set: "dgck-syfz" },
  "hospital-overall-rating": { name: "Medicare star rating", on: "1 to 5 stars, November 2026", of: "Medicare, November 2026 release: overall rating, 1 to 5 stars", dates: "November 2026 release", way: 1, best: "Highest", more: "more", less: "fewer", say: (v) => `${v} ${v === 1 ? "star" : "stars"}`, gap: (d) => `${d} ${d === 1 ? "star" : "stars"}`, tick: (v) => `${v}`, step: 1, top: 5, unit: "stars", n: "", file: "Hospital general information", set: "xubh-q36u" },
  Hybrid_HWM: { name: "Deaths within 30 days", on: "risk-standardized rate, hospital stays, July 2024 to June 2025", of: "Medicare, July 2024 to June 2025: risk-standardized rate for its own patients’ hospital stays, all conditions", dates: "July 2024 to June 2025", way: -1, best: "Lowest", more: "lower", less: "higher", say: (v) => `${one(v)}%`, gap: (d) => pts(d, 1), tick: (v) => `${v}%`, step: 1, unit: "%", n: "hospital stays", file: "Complications and deaths", set: "ynj2-r877" },
};
export const NOTE = { 2: "Based on a sample of patients", 3: "Based on a shorter period than Medicare asks for", 5: "No results for this period" };
export let hospitals, places, value, geo;
const mid = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];
const town = (c) => (c ?? "").replace(/,?\s*(PA|NJ)\.?$/i, "").replace(/^FT\.? /i, "Fort ").replace(/^MT\.? /i, "Mount ").trim().toLowerCase().replace(/(^|[\s-])\w/g, (x) => x.toUpperCase()).replace(/ Of /g, " of ");
const street = (a, city) => { a = (a ?? "").replace(/,?\s+(NJ|PA)\s+\d{5}.*$/i, ""); if (city && a.toLowerCase().endsWith(` ${city.toLowerCase()}`)) a = a.slice(0, -city.length); a = a.replace(/^p\.? ?o\.? box \d+,\s*/i, "").replace(/,.*$|\s-(\s.*)?$/, "").replace(/,?\s*\b(suite|ste|unit|bldg|building|floor|fl|rm|room|po box)\b.*$/i, "").replace(/[,\s]+$/, "").trim(); return a === a.toUpperCase() ? town(a) : a; };
export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const countyAt = (p) => geo.features.find((f) => inside(p, f.geometry))?.properties.county ?? null;

export async function load() {
  const [sites, points, others, results, g, pd] = await Promise.all([q("sites"), q("points"), q("others"), q("results"), loadGeo("counties"), loadGeo("planning-districts")]);
  geo = g; value = new Map(results.map((r) => [`${r.h}|${r.m}`, r]));
  // Hospitals: one for each Medicare number, with every address that has an emergency department.
  const all = new Map(), skip = /behavioral|rehabilitation|women-families|rittenhouse/i;
  for (const p of sites) {
    if (!p.h || skip.test(`${p.id} ${p.ft}`)) continue;
    const o = all.get(p.h) ?? { id: p.h.slice(9), h: p.h, name: show(p.h), short: short(p.h), at: [], lost: [] }, nid = find(`site:${p.id}`), a = { id: p.id, name: nid ? show(nid) : show(p.h), short: nid ? short(nid) : short(p.h), street: p.a && p.a === p.a.toUpperCase() ? town(p.a) : p.a, city: town(p.city), zip: String(p.zip).slice(0, 5), lat: p.lat, lon: p.lon };
    if (p.lat != null) o.at.push(a); else {
      let near = points.filter((x) => x.zip === a.zip); const m = near.length ? { lat: mid(near.map((x) => x.lat)), lon: mid(near.map((x) => x.lon)) } : null; near = m ? near.filter((x) => miles(x, m) < 5) : [];
      if (m) o.lost.push({ ...a, ...m, near });
    }
    all.set(p.h, o);
  }
  hospitals = [...all.values()];
  // Starting places: a town is the listed address nearest the middle of all its listed addresses, not a hospital's own where there is another; in Philadelphia, the middle of a planning district.
  // The county is the one the point lies in: the address files put Exton in Bucks.
  const doors = hospitals.flatMap((o) => o.at), by = new Map(), keyOf = (p) => { const c = countyAt(p); return !c || c === "42101" || !p.city ? null : `${c}|${town(p.city)}`; }, add = (k, p) => by.set(k, [...(by.get(k) ?? []), { ...p, door: doors.find((a) => miles(a, p) < .25) }]);
  for (const p of points) { const k = keyOf(p); if (k) add(k, p); }
  // Where a town's only listed addresses are at a hospital's door, the food sites in it are looked at too. The town is the one in the address, since the county line runs through Phoenixville. They serve for nothing else: no distance to a hospital rests on them.
  const shut = new Set([...by].filter(([, l]) => l.every((p) => p.door)).map(([k]) => k)); const same = (a, b) => miles(a, b) < .01; for (const p of others) { const k = [...shut].find((x) => x.split("|")[1] === town(p.city)); if (k && !by.get(k).some((x) => same(x, p))) add(k, { ...p, food: true }); }
  places = [...by].map(([k, l]) => { const [c, name] = k.split("|"), far = (a) => l.reduce((n, b) => n + miles(a, b), 0), free = l.filter((p) => !p.door), p = (free.length ? free : l).reduce((a, b) => (far(b) < far(a) - 1e-9 ? b : a)); return { c, name, n: l.length, food: l.some((x) => x.food), site: street(p.a, p.city) + (p.door ? `, at ${p.door.name}` : ""), lat: p.lat, lon: p.lon }; });
  for (const f of pd.features) places.push({ c: "42101", name: /(central|north|south|west|east)$/i.test(f.properties.name) ? `${f.properties.name} Philadelphia` : `${f.properties.name}, Philadelphia`, n: 99, ...center(f.geometry) });
  const seen = {}; for (const p of places) seen[slug(p.name)] = (seen[slug(p.name)] ?? 0) + 1;
  for (const p of places) p.id = seen[slug(p.name)] > 1 ? `${slug(p.name)}-${p.c}` : slug(p.name);
  places = places.filter((p) => countyAt(p)).sort((a, b) => a.name.localeCompare(b.name));
}
export const placeOf = (id) => { const p = places.find((x) => x.id === id); if (p) return p; const [lat, lon] = String(id).split(",").map(Number); if (!Number.isFinite(lat) || !Number.isFinite(lon) || !countyAt({ lat, lon })) return null; return pinned({ lat, lon }); };
const WAY = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const angle = (a, b) => Math.atan2(-(b.lat - a.lat), (b.lon - a.lon) * Math.cos(a.lat * R));   // on the page, y down
function pinned(p) { const t = places.reduce((a, b) => (miles(b, p) < miles(a, p) ? b : a)), d = miles(t, p), k = Math.round((((angle(t, p) / R + 90) + 360) % 360) / 45) % 8; return { ...p, id: `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`, name: `${one(d)} mi ${WAY[k]} of ${t.name}`, c: countyAt(p), pin: true }; }

/** Every hospital from one start, nearest first, with how far its emergency department is: lo to hi.
 *  A campus whose address is not on the map lies somewhere among the other listed addresses of its ZIP code, so it has a range.
 *  When that whole range is nearer than the hospital's mapped campus, it is the hospital's distance (spread). When the two overlap, the mapped one stands and the other is in doubt (maybe). */
export function around(from) {
  const rows = [];
  for (const o of hospitals) {
    let near = null; for (const a of o.at) { const d = miles(from, a); if (!near || d < near.hi) near = { a, d, lo: d, hi: d }; }
    let lost = null; for (const a of o.lost) { let lo = Infinity, hi = 0; for (const x of a.near) { const d = miles(from, x); if (d < lo) lo = d; if (d > hi) hi = d; } if (!lost || hi < lost.hi) lost = { a, d: clip(miles(from, a), lo, hi), lo, hi }; }
    const sure = lost && (!near || lost.hi < near.d), spot = sure ? lost : near; if (!spot) continue;
    const maybe = o.lost.map((a) => { const l = a.near.map((x) => miles(from, x)); return { a, lo: Math.min(...l), hi: Math.max(...l) }; }).filter((x) => x.a !== spot.a && x.lo < spot.lo).sort((x, y) => x.lo - y.lo)[0] ?? null;
    rows.push({ id: o.id, o, name: o.name, short: o.short, at: spot.a, d: spot.d, lo: spot.lo, hi: spot.hi, spread: sure, ang: angle(from, spot.a), maybe });
  }
  return rows.sort((a, b) => a.hi - b.hi);
}
const clip = (x, a, b) => Math.max(a, Math.min(b, x));

/** Everything the page says, for one start, one measure and one reach. */
export function model(from, m, reach, to) {
  const u = M[m], rows = around(from).map((r) => { const rec = value.get(`${r.o.h}|${m}`); return { ...r, rec, v: rec?.v ?? null }; });
  const has = rows.filter((r) => r.v !== null), steps = []; for (const r of has) if (!steps.length || (r.v - steps.at(-1).v) * u.way > 0) steps.push(r);
  for (const r of rows) r.step = steps.includes(r);
  const first = has[0], inReach = has.filter((r) => r.hi <= reach), best = steps.filter((r) => r.hi <= reach).at(-1) ?? null;
  const picked = rows.find((r) => r.id === to) ?? null, other = picked ?? (best && best !== first ? best : null);
  const ties = best ? inReach.filter((r) => r !== best && r.v === best.v) : [];
  // What could still change the answer: a hospital whose range crosses the nearest one's, or the reach; or a nearer one without a figure.
  const unsure = []; for (const r of rows) {
    const q = r.maybe ?? (r.spread ? { a: r.at, lo: r.lo, hi: r.hi } : null), name = (q?.a ?? r.at).name;
    if (r.v === null) { if (first && r.hi < first.lo) unsure.push({ row: r, how: "Nearer", text: `${r.at.name} is nearer, with no figure.` }); else if (first && q && q.lo < first.hi) unsure.push({ row: r, q, how: "May be nearer", text: `${name} may be nearer, with no figure.` }); continue; }
    if (!q || r === first) continue;
    if (first && q.lo < first.hi) unsure.push({ row: r, q, how: "May be nearer", text: `${name}, ${u.say(r.v)}, may be nearer; its address is not mapped.` });
    else if (q.lo <= reach && r.hi > reach && (!best || (r.v - best.v) * u.way > 0)) unsure.push({ row: r, q, how: `May be within ${reach} miles`, text: `${name}, ${u.say(r.v)}, may be within ${reach} miles; its address is not mapped.` });
  }
  return { from, u, m, reach, rows, has, steps, first, inReach, best, picked, other, ties, unsure, edge: edgeOf(from), top: u.top ?? Math.ceil(Math.max(...[...value.values()].filter((r) => r.m === m && r.v !== null && hospitals.some((o) => o.h === r.h)).map((r) => r.v)) / u.step * 2) * u.step / 2 };
}
const edges = new Map();
/** How far a circle can grow before it leaves the nine counties. Rivers between them are not outside. */
function edgeOf(p) {
  if (!edges.has(p.id)) { let e = FAR; const at = (d, a) => ({ lat: p.lat + d * Math.sin(a) / 69.09, lon: p.lon + d * Math.cos(a) / 69.09 / Math.cos(p.lat * R) });
    for (let i = 0; i < 72; i++) for (let d = .25; d < e; d += .25) { const a = i * 5 * R; if (!countyAt(at(d, a)) && !countyAt(at(d + .8, a)) && !countyAt(at(d + 1.6, a))) { e = d; break; } } edges.set(p.id, e); }
  return edges.get(p.id);
}
export { miles };
