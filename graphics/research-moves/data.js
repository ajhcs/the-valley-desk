import { resourceBase } from "../shared/edition.js";
// The moves, read once: researchers from NIH RePORTER (moves.json).
import { q } from "../shared/page.js";
import { show, short } from "../shared/names.js";

const EXTRA = { widener: ["Widener University", "Widener"] };
export const here = (id) => !id.startsWith("far:");
export const full = (id) => (here(id) ? EXTRA[id]?.[0] ?? show(id) : id.slice(4)).replaceAll("'", "’");
export const brief = (id) => (here(id) ? EXTRA[id]?.[1] ?? short(id) : id.slice(4)).replaceAll("'", "’");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthOf = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`, mon = (iso) => MONTHS[+iso.slice(5, 7) - 1].slice(0, 3);

const read = async (f) => { const r = await fetch(f); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); };
export async function load() {
  const [m, paid] = await Promise.all([read(resourceBase + "research-moves/moves.json"), q("transferred")]);
  const usd = new Map(paid.map((r) => [r.appl, r]));
  const moves = m.moves.map((x) => ({ ...x, name: x.name.replace(/ ([A-Z])(?= )/g, " $1."), lab: x.grants.every((g) => g.core.startsWith("R00") && g.pcore.startsWith("K99")), grants: x.grants.map((g) => ({ ...g, paid: usd.get(g.appl) })) }));
  for (const x of moves) x.kind = here(x.from) && here(x.to) ? "within" : here(x.to) ? "in" : "out";
  return { moves, latest: m.latest, read: m.read };
}
/** Institutions here with their arrivals and departures, the most moves first. */
export function byPlace(moves) {
  const P = new Map(), of = (id) => P.get(id) ?? P.set(id, { id, in: [], out: [] }).get(id);
  for (const m of moves) { if (here(m.to)) of(m.to).in.push(m); if (here(m.from)) of(m.from).out.push(m); }
  return [...P.values()].sort((a, b) => b.in.length + b.out.length - a.in.length - a.out.length || full(a.id).localeCompare(full(b.id)));
}
