// Which hospital is ahead of which. No drawing here.
import { COUNTIES } from "../shared/page.js";
import { gap } from "../shared/evidence.js";
import * as names from "../shared/names.js";
import { MEASURES } from "./measures.js";

const nice = (t) => t.replaceAll("'", "’"), num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(+v) ? null : +v);
/** Medicare's footnote number in words. */
const why = (f) => { const n = String(f ?? "").match(/\d+/g) ?? []; return n.includes("1") ? gap("withheld", "too few cases") : n.includes("7") ? gap("na", "no such patients") : n.includes("19") ? gap("na", "not in this program") : gap("unreported"); };

/** Hospitals a reader may look for that are never compared, with the reason. */
const KIND = { childrens: "children’s hospital", cancer: "cancer hospital", psychiatric: "psychiatric hospital", rehabilitation: "rehabilitation hospital", long_term: "long-term hospital", state_institution: "state psychiatric hospital" };
export function leftOut(rows, held) {
  const out = new Map();
  for (const r of rows) { const id = names.find(r.name, { id: r.id }), e = id && names.entity(id); if (!e || held.has(id)) continue; const shut = e.state?.is === "closed"; if (shut || e.kind === "hospital") out.set(id, { id, full: nice(names.plain(id)), why: shut ? `closed${e.state.on ? ` ${e.state.on.slice(0, 4)}` : ""}` : KIND[r.type] ?? "no Medicare number" }); }
  return out;
}
export function read({ hospitals, figures }) {
  const by = new Map(MEASURES.map((m) => [m.code, m])), dates = {}, all = new Map();
  for (const r of hospitals) {
    const id = names.find(r.name, { id: r.id }), short = nice(r.closed ? names.short(id).replace(/ \(.*\)$/, "") : names.short(id)), full = nice(r.closed ? names.plain(id) : names.show(id)), up = names.above(id).find((u) => names.entity(u.to)?.kind !== "hospital");
    // "Chester County" alone would name the county
    all.set(r.id, { id: r.id, ccn: r.id.slice(9), full, short: Object.values(COUNTIES).includes(short.replace(/ County$/, "")) ? full : short, former: names.former(id).map((x) => nice(x.name)), parent: up ? nice(names.show(up.to)) : null, county: String(r.county), place: COUNTIES[r.county], veterans: r.type === "veterans", closed: r.closed ?? null, f: {} });
  }
  for (const r of figures) {
    const x = all.get(r.id), m = by.get(r.m); if (!x || !m) continue;
    const v = num(r.v); x.f[m.id] = { v, gone: v === null ? why(r.f) : null, n: num(r.n), lo: num(r.lo), hi: num(r.hi) }; if (v !== null) dates[m.id] ??= { a: r.a, b: r.b };
  }
  for (const x of all.values()) for (const m of MEASURES) x.f[m.id] ??= { v: null, gone: gap("unreported"), n: null };
  const list = [...all.values()].sort((a, b) => a.short.localeCompare(b.short));
  return { all: list.filter((x) => !x.closed), closed: list.filter((x) => x.closed), dates };
}

/** a is better than b on both, as published. Level on either measure is not ahead. */
export const leads = (a, b, X, Y) => (X.low ? 1 : -1) * (b.f[X.id].v - a.f[X.id].v) > 0 && (Y.low ? 1 : -1) * (b.f[Y.id].v - a.f[Y.id].v) > 0;
export const both = (x, X, Y) => x.f[X.id].v !== null && x.f[Y.id].v !== null;

/** The contest among some hospitals: for each, who is ahead of it on both and who is behind. front has no hospital ahead, from the best on X to the best on Y. */
export function contest(some, X, Y) {
  const set = some.filter((x) => both(x, X, Y)), over = new Map(set.map((x) => [x.id, []])), under = new Map(set.map((x) => [x.id, []]));
  for (const a of set) for (const b of set) if (a !== b && leads(a, b, X, Y)) { over.get(b.id).push(a); under.get(a.id).push(b); }
  const front = set.filter((x) => !over.get(x.id).length).sort((a, b) => (X.low ? 1 : -1) * (a.f[X.id].v - b.f[X.id].v) || (Y.low ? 1 : -1) * (b.f[Y.id].v - a.f[Y.id].v) || a.short.localeCompare(b.short));
  return { set, over, under, front };
}
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export const period = ({ a, b }) => { const [y, m] = a.split("-"), [z, n] = b.split("-"); return y === z && m === "01" && n === "12" ? y : `${MONTHS[m - 1]} ${y}–${MONTHS[n - 1]} ${z}`; };
