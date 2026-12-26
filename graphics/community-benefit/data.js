import { filingOrder } from "../shared/filing-order.js";
// The returns: one per filer and fiscal year, with eight kinds of community benefit, what each cost, and what others paid towards it.
import { q } from "../shared/page.js";
import * as names from "../shared/names.js";
import { gap } from "../shared/evidence.js";

export const KINDS = [
  { id: "care", name: "Charity care", means: "Free or discounted care, less payments", form: "Financial assistance at cost, line 7a" },
  { id: "medicaid", name: "Medicaid shortfall", means: "Cost of Medicaid patients, less what was paid", form: "Medicaid, line 7b" },
  { id: "other", name: "Other low-income programs", means: "Cost of other public programs, less what was paid", form: "Costs of other means-tested government programs, line 7c" },
  { id: "training", name: "Training health workers", means: "Cost of teaching, less what was paid", form: "Health professions education, line 7f" },
  { id: "services", name: "Services run at a loss", means: "Cost of services kept open, less what was paid", form: "Subsidized health services, line 7g" },
  { id: "research", name: "Research", means: "Cost of research, less what was paid", form: "Research, line 7h" },
  { id: "health", name: "Community health programs", means: "Cost of health programs, less what was paid", form: "Community health improvement services and community benefit operations, line 7e" },
  { id: "gifts", name: "Cash and donated goods", means: "Gifts to community groups, less what was paid", form: "Cash and in-kind contributions for community benefit, line 7i" },
];
export const ALL = { id: "total", name: "All community benefit", means: "Eight kinds of benefit, less what others paid", form: "Total, line 7k" };
const curly = (t) => String(t).replaceAll("'", "’");
export const kindOf = (id) => [...KINDS, ALL].find((k) => k.id === id);
export const PENN = "231352685", BLANK = gap("unreported", "left blank");

/** Every name a reader may type for a return, each with what it says about the return. */
function tags(e, known, filed) {
  if (!known) return [{ text: filed }];
  const out = [{ text: names.plain(known) }, { text: names.short(known) }, ...names.former(known).map((f) => ({ text: f.name, says: `Formerly ${f.name}` })), { text: filed, says: `Filed as ${filed}` }], seen = new Set([known]);
  const add = (id, says) => { if (seen.has(id)) return; seen.add(id); const x = names.entity(id); for (const text of [x.name, x.short, ...(x.said ?? []), ...(x.former ?? []).map((f) => f.name)]) out.push({ text, says }); };
  const whole = "The whole university’s return, which covers the Hospital of the University of Pennsylvania"; if (known === "upenn") for (const id of ["hospital-of-the-university-of-pennsylvania", "penn-medicine"]) add(id, whole);
  for (const x of names.inside(known)) add(x.id, `Covers ${x.name}`);
  if (known === "einstein-network") for (const x of names.all) if (/einstein/i.test([x.name, ...(x.former ?? []).map((f) => f.name)].join(" ")) && x.kind !== "filer") add(x.id, "The Einstein hospitals file one return as a group");
  for (const r of [...names.above(known), ...names.related(known, "joined")]) add(r.to, `Part of ${names.show(r.to)}`);
  return out;
}
/** Returns that answer to what was typed, the closest first, each with why it is there when its own name does not say so. */
export function look(rows, typed) {
  const at = new Map(rows.map((r) => [r.id, r])), whole = "The whole university’s return, which covers the Hospital of the University of Pennsylvania";
  const says = { former: (t) => `Formerly ${t}`, holds: (t, r) => (r.id === PENN ? whole : `${t} is part of ${r.name}`), "part of": (t) => `Part of ${t}`, number: () => `EIN ${typed.trim()}`, word: (t) => `Filed as ${t}`, spelling: (t) => `Filed as ${t}`, name: (t) => `Also called ${t}` };
  const hits = names.matches(typed, [...at.keys()], { words: (id) => at.get(id).filed }), id = names.find(typed);
  // A whole name typed out leads to its own return and to no other, unless it is a system's.
  const exact = id && names.normal(names.show(id)) === names.normal(typed) && hits.length && hits[0].how !== "part of";
  return (exact ? hits.slice(0, 1) : hits).map(({ id, by, how }) => { const r = at.get(id); return { r, says: how === "number" ? `EIN ${id}` : by ? says[how](by, r) : undefined }; });
}
/** A hospital the names system knows and that has no return here. */
export const elsewhere = (typed) => { const id = names.find(typed); return id ? names.show(id) : null; };

const months = (p) => { const [a, b] = p.split("/").map((d) => new Date(`${d}T00:00Z`)); return Math.round((b - a) / 2629800000); };
/** The year a fiscal year belongs with: ended from July of the year before to June. */
const yearOf = (p) => { const [y, m] = p.split("/")[1].split("-").map(Number); return m > 6 ? y + 1 : y; };
export const day = (iso, style = { month: "short", day: "numeric", year: "numeric" }) => new Date(`${iso}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...style });

/** Whether another filer in the names system files for a hospital: then it is not on this return. */
const files = (id, filer) => names.all.some((x) => x.kind === "filer" && !x.ids.includes(`ein:${filer}`) && names.related(x.id, "files for").some((r) => r.to === id));

export async function load() {
  const [rows, links, hup, listed, [source]] = await Promise.all([q("returns"), q("links"), q("hup"), q("listed"), q("source")]);
  const url = new Map(links.map((l) => [l.object, l.url])), all = new Map(), left = new Set();
  for (const r of rows) {
    // Parents repeat their hospitals' money, and five organizations report hospitals mostly elsewhere: they are counted as left out, never drawn or added.
    if (!names.comparableFiler(r.filer)) { left.add(r.filer); continue; }
    const k = `${r.filer}|${r.period}|${r.object}`;
    if (!all.has(k)) { const e = names.find(`filing-organization:${r.filer}`), known = e && names.known(e); all.set(k, { id: r.filer, filed: curly(r.name), name: curly(known ? names.plain(known) : r.name), short: curly(known ? names.short(known) : r.name), tags: tags(e, known, r.name), covers: known ? [names.entity(known), ...names.inside(known)].filter((x) => ["hospital", "campus"].includes(x.kind) && x.state?.is !== "closed" && !files(x.id, r.filer)).map((x) => curly(x.name)) : [], listed: listed.filter((l) => l.filer === r.filer && l.valid_from <= r.period.split("/")[0] && l.valid_to >= r.period.split("/")[1]).map((l) => curly(names.plain(names.find(l.site)))), period: r.period, end: r.period.split("/")[1], months: months(r.period), object: r.object, url: url.get(r.object), v: {} }); }
    (all.get(k).v[r.line] ??= {})[r.part] = r.value;
  }
  const years = new Map();
  for (const r of all.values()) {
    if (r.v.total?.net === undefined || !r.v.spent?.net) continue;
    r.year = yearOf(r.period); r.spent = r.v.spent.net;
    if (!years.has(r.year)) years.set(r.year, new Map());
    const at = years.get(r.year), was = at.get(r.id);
    // One return a year for each filer: a full year before a part of one, then the marked amendment.
    if (!was || r.months > was.months || (r.months === was.months && filingOrder(r.object, was.object) > 0)) { r.others = (was?.others ?? 0) + (was && was.period === r.period ? 1 : 0); at.set(r.id, r); } else if (was.period === r.period) was.others = (was.others ?? 0) + 1;
  }
  return { years, list: [...years.keys()].sort((a, b) => b - a), hup, source, left: left.size };
}
export const net = (r, kind) => r.v[kind]?.net;
export const share = (r, kind) => { const v = net(r, kind); return v === undefined ? undefined : (100 * v) / r.spent; };
/** What a kind of benefit cost, what others paid towards it as filed, and what was left. Payments above the cost are filed as $0 left. */
export const bill = (r, kind) => { const v = r.v[kind] ?? {}, cost = v.cost, paid = v.paid; return { net: v.net, cost, paid, over: v.net !== undefined && paid > cost + 1 && v.net >= 0 }; };
/** A return that files Medicaid in another way, which changes how its charity care reads. */
export const odd = (r) => { const v = net(r, "medicaid"); return v === undefined ? "Medicaid shortfall left blank" : v === 0 ? "$0 Medicaid shortfall filed" : null; };
/** A filed zero belongs in both the denominator and the reporting count. */
export function reported(rows, kind) {
  const matched = rows.filter(r => Number.isFinite(net(r, kind)));
  const spent = matched.reduce((sum, r) => sum + r.spent, 0);
  const dollars = matched.reduce((sum, r) => sum + net(r, kind), 0);
  return { count: matched.length, spent, dollars: matched.length ? dollars : BLANK,
    percent: spent > 0 ? 100 * dollars / spent : BLANK };
}
export const span = (rows) => { const ends = [...new Set(rows.filter((r) => r.months > 6).map((r) => r.end.slice(0, 7)))].sort(); return ends.map((e) => day(`${e}-28`, { month: "long", year: "numeric" })).join(" or "); };
