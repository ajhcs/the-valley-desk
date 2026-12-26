import { q, COUNTIES } from "../shared/page.js";
import { entity, find, show, short, former } from "../shared/names.js";

export const KINDS = { restraint: { word: "Restraint", held: "in restraints", noun: "restraint" }, seclusion: { word: "Seclusion", held: "in seclusion", noun: "seclusion" } };
/** Medicare gives psychiatric hospitals numbers whose last four digits run from 4000 to 4499. */
const own = (id) => { const n = Number(id.slice(-4)); return n >= 4000 && n < 4500; };
export const KIND = { own: "Psychiatric hospital", unit: "Unit in a general hospital" };
/** The parts of the 32 that can be highlighted, and added up. */
export const GROUPS = {
  own: { says: "psychiatric hospitals", has: (r) => r.group === "own" }, unit: { says: "units in general hospitals", has: (r) => r.group === "unit" },
  large: { says: "hospitals with 10,000 patient days or more", has: (r) => (r.restraint.days ?? 0) >= 10000 },
};
/** The usual short name is a set of initials that only its own staff know. */
const PLAIN = { "facility:394033": "Montgomery Emergency" };
export const day = (d) => new Date(`${d}T12:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
export const minutes = (hours, days) => (days ? (hours * 60) / days : null);

export async function load() {
  const [rows, [source]] = await Promise.all([q("time"), q("source")]), by = new Map();
  for (const r of rows) {
    const o = by.get(r.id) ?? { id: r.id, name: show(r.id), short: PLAIN[r.id] ?? short(r.id), former: former(r.id).map((f) => f.name), reported: r.reported, county: COUNTIES[r.county], group: own(r.id) ? "own" : "unit", ccn: r.id.slice(9), url: r.url, release: r.release };
    o[r.kind] = { hours: r.hours, days: r.days, minutes: r.hours === null ? null : minutes(r.hours, r.days), rate: r.rate, start: r.start, finish: r.finish }; by.set(r.id, o);
  }
  // one release and one period: two of either would add two years together
  const [span, ...more] = [...new Set(rows.map((r) => `${r.start}|${r.finish}|${r.release}`))]; if (!span || more.length) throw new Error(`${more.length + 1} periods or releases where one is needed`);
  const [start, finish, release] = span.split("|"), year = finish.slice(0, 4);
  return { hospitals: [...by.values()], source, year, release: day(release), dates: `${start.slice(0, 4) === year ? day(start).replace(/, \d+$/, "") : day(start)} to ${day(finish)}` };
}
/** A hospital that the address names and this file does not hold keeps its place, with nothing against it. */
export function stranger(id) { const hit = find(id); return hit && entity(hit) ? { id, name: show(hit), short: short(hit), absent: true } : null; }
export function together(rows, kind) {
  const has = rows.filter((r) => r[kind]?.hours !== null), hours = has.reduce((s, r) => s + r[kind].hours, 0), days = has.reduce((s, r) => s + r[kind].days, 0);
  return { count: has.length, hours, days, minutes: minutes(hours, days) };
}
