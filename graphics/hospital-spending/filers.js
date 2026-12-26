import { filingOrder } from "../shared/filing-order.js";
// The filers and their returns: who filed, what each full fiscal year cost, and where one year does not follow from the last.
import { find, entity, former, matches, comparableFiler, filerRole } from "../shared/names.js";

export const curly = (t) => String(t).replaceAll("'", "’");
const day = (t, month) => new Date(`${t}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month, ...(month === "long" && { day: "numeric" }) });
export const onDay = (t) => day(t, "long"), inMonth = (t) => new Date(`${t}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long" }), brief = (t) => day(t, "short");
export const JUMP = .2; // a change this large from one full year to the next is marked

/** A filer made to take over a hospital: its first return is a full year, its hospital joined part of the way through. The day is in names.json. */
const TOOK = new Set(["883577015"]);
function identify(ein) {
  const f = entity(find(`filing-organization:${ein}`)), owners = f.relations.filter((r) => r.relation === "files for").map((r) => entity(r.to)), lead = owners.find((e) => e.kind === "university") ?? owners[0] ?? f;
  const wide = lead.kind === "university", took = TOOK.has(ein) ? lead.relations.find((r) => r.relation === "part of")?.from : "", up = lead.relations.find((r) => r.relation === "part of" || r.relation === "joined"), parent = up && entity(up.to);
  return { ein, took: took ?? "", number: `${ein.slice(0, 2)}-${ein.slice(2)}`, name: curly(lead.name.replace(" (former)", "")), short: curly(lead.short), filer: curly(f.name), wide,
    covers: wide ? "The whole university, with the Hospital of the University of Pennsylvania" : /\bGroup\b/.test(f.name) ? "A group of organizations on one return" : filerRole(ein) === "hospitals" ? "Several hospitals on one return" : "This filer alone, not its parent or sister hospitals",
    parent: parent ? curly(parent.name) : "", old: former(lead.id).map((n) => curly(n.name)) };
}

/** Every filer that may stand in one comparison: { ein, name, …, by: Map(year begun → return), brief: [returns that hold less than a full year of the hospital], jumps }.
 *  Left out, and counted in `out`: parents, universities and organizations whose hospitals are mostly elsewhere, and returns without Schedule H, the form every operator of a hospital attaches.
 *  A filer whose returns stop before `end` has no growth to show and is left out too.
 *  The query drops a return that a later one replaced; of two for one year without that mark the marked amendment stands. A year counts up to `end`, the last that more than half the filers have. */
export function gather(returns, joined) {
  const all = new Map(), bare = new Map(), out = { filers: new Set(), noHospital: new Set(), ended: [] };
  for (const r of [...returns].sort((a, b) => a.s.localeCompare(b.s) || filingOrder(a.id, b.id))) {
    if (!comparableFiler(r.ein)) { out.filers.add(r.ein); continue; }
    if (!r.hospital) { out.noHospital.add(r.ein); bare.set(`${r.ein} ${r.s.slice(0, 4)}`, r); continue; }
    if (!all.has(r.ein)) all.set(r.ein, { ...identify(r.ein), by: new Map(), brief: [], newer: [], jumps: [] });
    const f = all.get(r.ein), days = (Date.parse(r.e) - Date.parse(r.s)) / 864e5 + 1, x = { ...r, year: +r.s.slice(0, 4) };
    if (!(r.v > 0)) continue; if (days < 350 || days > 380 || (f.took > r.s && f.took <= r.e)) { f.brief.push(x); continue; }
    f.by.set(x.year, x);
  }
  const count = new Map(); for (const f of all.values()) for (const y of f.by.keys()) count.set(y, (count.get(y) ?? 0) + 1);
  const end = Math.max(...[...count].filter(([, n]) => n > all.size / 2).map(([y]) => y)), from = Math.min(...count.keys());
  for (const f of [...all.values()]) if (!f.by.has(end)) { out.ended.push(f); all.delete(f.ein); }
  for (const f of all.values()) {
    for (const [y, r] of f.by) if (y > end) { f.newer.push(r); f.by.delete(y); }
    f.years = [...f.by.keys()].sort(); f.bare = (y) => bare.has(`${f.ein} ${y}`); f.has = joined.filter((j) => j.ein === f.ein);
    f.years.forEach((y, i) => {
      const last = f.years[i - 1]; if (last === undefined) return; const change = f.by.get(y).v / f.by.get(last).v - 1; if (Math.abs(change) < JUMP) return;
      const why = f.has.find((j) => j.joined >= f.by.get(last).s && j.joined <= f.by.get(y).e); f.jumps.push({ from: last, year: y, change, why });
    });
  }
  out.noHospital = [...out.noHospital].filter((e) => !all.has(e)).length; out.filers = out.filers.size;
  return { all, end, from, out };
}
/** What $100 of spending in the year begun in `start` had become in `year`, or null. */
export const became = (f, start, year) => { const a = f.by.get(start), b = f.by.get(year); return a && b ? b.v / a.v * 100 : null; };
/** Why there is no full year: in words short enough for a cell. */
export const without = (f, year) => { if (f.took && year < f.brief[0].year) return `first return begins ${inMonth(f.brief[0].s)}`; const r = f.brief.find((x) => x.year === year); return !r ? f.bare(year) ? "no hospital on its return" : "not in our collection" : f.took ? "six months of the hospital only" : "six-month return only"; };
const SAYS = { former: "Formerly ", holds: "Runs ", "part of": "Part of ", word: "Filed by ", spelling: "Filed by ", name: "Also called " };
export const seek = (filers, typed) => { const by = new Map(filers.map((f) => [f.ein, f])); return matches(typed, [...by.keys()], { words: (e) => by.get(e).filer }).map((m) => ({ f: by.get(m.id), why: m.how === "number" ? `EIN ${by.get(m.id).number}` : m.by ? SAYS[m.how] + curly(m.by) : "" })); };
