import { round } from "../shared/evidence.js";
/* West, middle and east of the city, each from north to south: near enough to the map to find a district by where it is. */
export const PLACE = ["upper-northwest", "central-northeast", "upper-far-northeast", "lower-northwest", "upper-north", "lower-far-northeast", "west-park", "north", "north-delaware", "west", "lower-north", "lower-northeast", "university-southwest", "central", "river-wards", "lower-southwest", "south", "lower-south"];
export const SEX = ["women", "men"];
export const MINUS = "\u2212";
/** Every figure is used as it is shown, to one decimal, so a change always follows from the two figures beside it. */
export function build(rows, names, whole) {
  const years = [...new Set(rows.map((r) => r.year))].sort((a, b) => a - b), early = new Set(rows.filter((r) => r.early).map((r) => r.year)), D = new Map(names.map((n) => [n.id, { id: n.id, name: n.name, y: {} }]));
  for (const r of rows) { const d = D.get(r.id); if (d) d.y[r.year] = r; }
  for (const d of D.values()) d.has = years.some((y) => d.y[y] && SEX.some((s) => typeof d.y[y][s] === "number"));
  /* the whole city by the City's own figures: a reference beside the districts, never one of them and never made from them */
  const city = { id: "city", name: "Philadelphia", has: true, y: Object.fromEntries(whole.map((r) => [r.year, r])) };
  const raw = (d, s, y) => { const v = d?.y[y]?.[s]; return typeof v === "number" ? v : null; };
  const at = (d, s, y) => { const v = raw(d, s, y); return v === null ? null : round(v, 1); };
  const change = (d, s, a, b) => { const p = at(d, s, a), q = at(d, s, b); return p === null || q === null ? null : round(q - p, 1); };
  /** 1 longer, -1 shorter, 0 too small to count, null not published */
  const way = (c, least) => (c === null ? null : c === 0 || Math.abs(c) < least ? 0 : Math.sign(c));
  /** Changes sorted three ways, in the order of the key: longer, too small to count, shorter; then how many there are. */
  const three = (list, least) => { const k = list.map((c) => way(c, least)).filter((x) => x !== null); return [1, 0, -1].map((w) => k.filter((x) => x === w).length).concat(k.length); };
  const against = (d, s, b, least) => three(years.filter((y) => y < b).map((y) => change(d, s, y, b)), least);
  return { years, early, D, city, all: [...D.values()].filter((d) => d.has), raw, at, change, way, three, against };
}
export const signed = (c) => (c === null ? "not published" : `${c > 0 ? "+" : c < 0 ? MINUS : ""}${Math.abs(c).toFixed(1)}`);
export const age = (v) => (v === null ? "not published" : v.toFixed(1));
export const near = (name, tight) => (tight ? name.replace("Northeast", "NE").replace("Northwest", "NW").replace("Southwest", "SW") : name);
export const least = (n) => `${n} ${n === 1 ? "year" : "years"}`;
