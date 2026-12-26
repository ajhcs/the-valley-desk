/* Which locations a system has, and which published number covers each of them. No drawing here. */
import { find, rollup, show, short, entity } from "../shared/names.js";

export const KINDS = {
  place: { one: "hospital location", many: "hospital locations", head: "Hospital locations" },
  medicare: { one: "Medicare number", many: "Medicare numbers", head: "Medicare numbers" },
  tax: { one: "tax number", many: "tax numbers", head: "Tax numbers" },
  state: { one: "state number", many: "state numbers", head: "State numbers" },
};
export const COUNTED = ["medicare", "tax", "state"];
export const write = (kind, n) => (kind === "tax" ? `${n.slice(0, 2)}-${n.slice(2)}` : n);

/* Owners as Medicare's ownership file writes them: the system the share belongs to, and the name to show where that is another body. */
const OWNER = { "TEMPLE UNIVERSITY HEALTH SYSTEMS INC": ["temple-health"], "PHILA COLLEGE OF OSTEO MEDICINE": ["pcom"], "MAIN LINE REALTY CORPORATION": ["main-line-health"], "JEFFERSON HEALTH CORPORATION": ["jefferson-health"], "THOMAS JEFFERSON UNIVERSITY HOSPITALS, INC.": ["jefferson-health"], "HOLY REDEEMER HEALTH SYSTEM": ["redeemer-health"], "TRUSTEES OF THE UNIVERSITY OF PENNSYLVANIA": ["penn-medicine", "upenn"], "GOOD SHEPHERD REHABILITATION NETWORK": ["good-shepherd"], "ST MARY MEDICAL CENTER": ["trinity-health-mid-atlantic"], "CHRISTIANA CARE HEALTH SYSTEM, INC.": ["christianacare"], "READING HOSPITAL": ["tower-health"], "DREXEL UNIVERSITY": ["drexel"] };
/** How many numbers of a kind a set of places has. */
export const tally = (places, k) => (k === "place" ? places.length : new Set(places.map((p) => p[k]).filter(Boolean)).size);
export function build({ sites, links, ids, cards, filers, owners }) {
  const held = new Map(); for (const o of owners) { const to = OWNER[o.org]; if (!to) continue; const l = held.get(o.ccn) ?? held.set(o.ccn, []).get(o.ccn), had = l.find((x) => x.id === to[0]); if (had) had.pct = Math.max(had.pct, o.pct); else l.push({ id: to[0], name: show(to[1] ?? to[0]), pct: o.pct, url: o.url }); }
  const card = new Map(cards.map((c) => [c.ccn, c])), filer = new Map(filers.map((f) => [f.num, f])), lost = [];
  const at = new Map(sites.map((s) => [s.id, { site: s, all: { medicare: [], tax: [], state: [], npi: [] } }]));
  const add = (r, kind, num, more = {}) => { const list = at.get(r.site).all[kind]; if (!list.some((x) => x.num === num)) list.push({ num, url: r.url, loc: r.loc, ...more }); };
  for (const r of [...links, ...ids]) if (at.has(r.site)) add(r, r.kind, r.num);
  // An address in Medicare's enrollment file stands under the number of that enrollment, also where the reviewed link is absent.
  for (const r of ids) { const p = at.get(r.site); if (!p || r.kind !== "npi" || p.all.medicare.length) continue; const m = /CMS enrollment \w+, CCN (\w{6,7})\b/.exec(r.loc); if (m) add(r, "medicare", m[1], { read: true }); }
  const places = [];
  for (const [id, p] of at) {
    const name = find(`site:${id}`) || find(id) || find(p.site.name); if (!name) { lost.push(id); continue; }
    const one = { id, name, show: show(name), short: short(name), site: p.site, all: p.all, clinic: !p.site.inpatient, system: rollup(name, "ownership"), of: entity(name).relations.find((r) => r.relation === "campus of")?.to ?? null };
    // One number of each kind: a unit's number counts under its hospital's, and a building of a state facility under the facility.
    const m = p.all.medicare.map((x) => ({ ...x, up: card.get(x.num)?.parent || x.num })), main = m.find((x) => /^\d{6}$/.test(x.num)) ?? m[0];
    one.medicare = main?.up ?? null; one.tax = p.all.tax[0]?.num ?? null; one.state = p.all.state.length ? p.all.state.map((x) => x.num.replace(/^(\w{6,8})-\d\d$/, (t, a) => (id.startsWith("pa:") ? a : t)))[0] : null;
    one.owners = (held.get(one.medicare) ?? []).sort((x, y) => y.pct - x.pct); places.push(one);
  }
  const systems = new Map(); for (const p of places) { if (p.clinic) continue; if (!systems.has(p.system)) systems.set(p.system, { id: p.system, name: show(p.system), places: [] }); systems.get(p.system).places.push(p); }
  for (const s of systems.values()) { s.places = inOrder(s.places); s.part = s.places.filter((p) => p.owners.some((o) => o.id === s.id)); s.extra = places.filter((p) => !p.clinic && p.system !== s.id && p.owners.some((o) => o.id === s.id)); // more than half owned is counted, less is drawn and not counted
    s.count = Object.fromEntries(["place", ...COUNTED].map((k) => [k, tally(s.places, k)])); s.none = Object.fromEntries(COUNTED.map((k) => [k, s.places.filter((p) => !p[k]).length])); }
  return { systems, places, card, filer, lost };
}
/** One order that keeps the places of every number side by side, so nothing has to change places when the count changes. */
function inOrder(list) {
  const size = (k, p) => (p[k] ? list.filter((q) => q[k] === p[k]).length : 0), rank = (p) => (p.site.site_kind === "hospital" ? 0 : 1);
  const heads = new Map(), up = new Map(list.map((p) => [p, p])), root = (p) => { while (up.get(p) !== p) p = up.get(p); return p; };
  for (const p of list) for (const k of COUNTED) if (p[k]) { const key = `${k}:${p[k]}`; if (heads.has(key)) up.set(root(p), root(heads.get(key))); else heads.set(key, p); }
  const sets = [...Map.groupBy(list, root).values()];
  const inner = (set) => { const kinds = ["tax", "medicare", "state"], key = (p) => kinds.map((k) => p[k] ?? "~"); return set.sort((a, b) => {
    for (const k of kinds) if (a[k] !== b[k]) { if (!a[k] || !b[k]) return a[k] ? -1 : 1; return size(k, b) - size(k, a) || a[k].localeCompare(b[k]); }
    return rank(a) - rank(b) || a.short.localeCompare(b.short) || key(a).join().localeCompare(key(b).join()); }); };
  return sets.map(inner).sort((a, b) => b.length - a.length || a[0].short.localeCompare(b[0].short)).flat();
}
/** Runs of neighbors under one number: [{ num, places }]. num is null where none was found. */
export function runs(places, kind) {
  const out = []; for (const p of places) { const num = kind === "place" ? p.id : p[kind], last = out.at(-1); if (last && num && last.num === num) last.places.push(p); else out.push({ num, places: [p] }); } return out;
}
