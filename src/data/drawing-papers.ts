import { ASK, ASKS, tag } from "../../drawings/papers/ask.js";
import places from "../../drawings/papers/sites.json" with { type: "json" };
import { batchRows, facetSlug, publicSiteSql, rows, type ResearchDb } from "../ingest/public-directory-research";
import { cachedProjection } from "../ingest/public-projection-cache";

/**
 * What the drawing "Shared papers" on /discover/connections is made from. Everything but the opened papers comes from the
 * id lists the nightly refresh writes (research_pair_pages, research_list_pages), so the picture reads no paper's record.
 *
 *   papers                          the picture: papers, shared papers and pairs by institution, subject and year
 *   papers/pair/A~B/PART            the papers that name both, newest first: what a row of the list shows
 *   papers/words/A~B/PART           the rest of the same papers: authors, journal, index terms, numbers and places
 *   papers/paper/ID                 one paper with everything
 *   papers/example/WHO/FROM-TO      the newest paper that names three institutions (WHO: all, A or A~B)
 *   papers/trials, papers/trials/A~B  the same picture for clinical studies, and the studies of one pair
 */
export const papersRoute = "/api/directory/drawings/papers";
/** The id lists are being rewritten, or this database has none. The page keeps what the server put there. */
export class ListsPending extends Error {}

const FIRST = 2023; // the first year the publications are held in full
const PART = 2000, keptSeconds = 86_400;
const SUBJECTS = ["Biomedical and life sciences", "Neuroscience", "Public health", "Clinical care", "Disease research", "Medical imaging", "Research data", "Other science", "Rehabilitation and accessibility"];
const TYPES = ["article", "review", "clinical-trial-report", "editorial", "case-report", "letter", "preprint", "conference-abstract", "other", "dataset-paper"];
/** Two institutions the directory keeps apart that are one here. Every other school or hospital counts with its parent. */
const JOINED: Record<string, string> = { "saint-mary-langhorne": "trinity-health-mid-atlantic", "university-of-the-sciences": "saint-josephs-university" };
/** A university and its own health system are never a pair. */
const OWN = new Set(["penn-medicine~upenn", "jefferson-health~thomas-jefferson-university", "temple-health~temple-university"]);
/** Schools that carry a health system's name: a paper from one names both by itself. */
const JOINT: [pair: string, partner: string, units: string[]][] = [["cooper-health~rowan-university", "cooper-health", ["cooper-medical-school"]], ["rowan-university~virtua-health", "virtua-health", ["rowan-virtua-som", "rowan-virtua-college"]]];
const TRIO = ["drexel", "temple-university", "thomas-jefferson-university"];

const snapshot = "(SELECT generation FROM research_current_snapshot)";
const generation = async (db: ResearchDb) => (await rows<{ generation: string }>(db, "SELECT generation FROM research_current_snapshot"))[0]?.generation;
/** One copy a day in each place, until the data or the Worker changes. */
const kept = <T>(db: ResearchDb, name: string, inputs: unknown, read: () => Promise<T>) =>
  cachedProjection(db.projections, "drawing-papers-" + name, inputs, () => generation(db), read, keptSeconds);

type Unit = { id: string; name: string; f: string };
async function unitsOf(db: ResearchDb): Promise<Unit[]> {
  const found = await rows<{ id: string; name: string; parent: string | null }>(db, "SELECT id,json_extract(record,'$.name') name,json_extract(record,'$.parent') parent FROM research_institutions ORDER BY id");
  return found.map(({ id, name, parent }) => ({ id, name, f: JOINED[id] ?? parent ?? id }));
}
export const pairOf = (a: string, b: string) => (a < b ? `${a}~${b}` : `${b}~${a}`);
export const affiliatedPair = (a: string, b: string) => OWN.has(pairOf(a, b));
const parse = (json: string | null) => (json ? JSON.parse(json) as string[] : []);

/**
 * The papers from FIRST on that name any of these institutions, by position in the directory's own order, newest first.
 * work is the position of the version that stands for all: a preprint counts as its journal article.
 */
async function papersNaming(db: ResearchDb, units: Unit[]) {
  const pairs = units.flatMap((u) => SUBJECTS.map((s) => JSON.stringify(["institution", u.id, "topic", facetSlug(s)])));
  const until = new Date().getUTCFullYear() + 1, starts = Array.from({ length: until - FIRST + 1 }, (_, i) => FIRST + i);
  // The plus keeps SQLite on the date index, where the first paper before a date is a few rows away.
  const before = (test: string, y = FIRST) => `SELECT * FROM (SELECT ${y} y,id,activity FROM research_visible WHERE +kind='publication' AND ${test} ORDER BY activity DESC,id LIMIT 1)`;
  const [members, order, versions, edges, last, more] = await batchRows<[
    { pair: string; ids: string }, { ids: string }, { id: string; work: string }, { y: number; id: string }, { id: string; activity: string }, { field: string; id: string; work: string },
  ]>(db, [
    [`SELECT p.pair,p.ids FROM json_each(?) j CROSS JOIN research_pair_pages p ON p.pair=j.value WHERE p.kind='publication' AND p.generation=${snapshot}`, JSON.stringify(pairs)],
    [`SELECT ids FROM research_list_pages WHERE field='' AND value='' AND kind='publication' AND generation=${snapshot} ORDER BY block`],
    // A preprint and its article are linked both ways; the directory's own grouping says which of the two stands for both.
    ["SELECT id,group_id work FROM research_visible WHERE id IN (SELECT id FROM research_facets WHERE field='version') AND group_id<>id"],
    [starts.map((y) => before(`activity<'${y}'`, y)).join(" UNION ALL ")],
    [before("activity<=date('now') AND length(activity)=10")],
    ["SELECT field,value id,other work FROM research_summary_publications WHERE field IN ('version','retracted','versions-kept')"],
  ]);
  const ids = order.flatMap((r) => parse(r.ids)), at = new Map(ids.map((id, i) => [id, i]));
  if (!ids.length || !members.length || !last[0]) throw new ListsPending();
  // From each year's first day back, in the newest-first order: where the papers of the years before it begin.
  const newest = Number(last[0].activity.slice(0, 4)), first = new Map(edges.map((e) => [e.y, at.get(e.id)])), edge = starts.map((y) => (first.has(y) ? first.get(y) : ids.length));
  if (edge.some((e) => e === undefined)) throw new ListsPending();
  const yearOf = (i: number) => { let y = 0; while (y < edge.length && i < edge[y]!) y++; return FIRST + y - 1; };
  const from = at.get(last[0].id), to = edge[0]!;
  if (from === undefined || newest < FIRST) throw new ListsPending();
  // Written by the nightly refresh: every version that is counted as another paper, and the retracted papers. Before it has run once, only preprints are known.
  const exact = more.some((r) => r.field === "versions-kept"), retracted = new Set(more.filter((r) => r.field === "retracted").map((r) => at.get(r.id)));
  const works = new Map<number, number>();
  for (const r of exact ? more.filter((r) => r.field === "version") : versions) { const i = at.get(r.id), w = at.get(r.work); if (i !== undefined && w !== undefined && i !== w) works.set(i, w); }
  // A preprint goes with its article, so it is left out too when only the article is marked retracted.
  for (const [i, w] of works) if (retracted.has(w)) retracted.add(i);
  return { ids, at, yearOf, last: last[0].activity, exact, works, newest, in: (i: number) => i >= from && i < to && !retracted.has(i)
      && (works.get(i) ?? i) >= from && (works.get(i) ?? i) < to,
    lists: members.map((r) => { const [, unit, , topic] = JSON.parse(r.pair) as string[]; return { unit: unit!, topic: SUBJECTS.findIndex((s) => facetSlug(s) === topic), ids: parse(r.ids) }; }) };
}

/** Everything the picture counts, held by paper: its institutions, subject and year. */
async function counted(db: ResearchDb, units: Unit[]) {
  const p = await papersNaming(db, units), families = [...new Set(units.map((u) => u.f))].sort(), of = new Map(units.map((u) => [u.id, families.indexOf(u.f)]));
  const named = new Map<number, number[]>(), topic = new Map<number, number>(), byUnit = new Map(units.map((u) => [u.id, new Set<number>()]));
  for (const list of p.lists) {
    const f = of.get(list.unit), all = byUnit.get(list.unit); if (f === undefined || !all) continue;
    for (const id of list.ids) {
      const i = p.at.get(id); if (i === undefined) throw new ListsPending();
      if (p.in(i)) { const w = p.works.get(i) ?? i, has = named.get(w); all.add(w); if (!has) named.set(w, [f]); else if (!has.includes(f)) has.push(f); }
      topic.set(i, list.topic);
    }
  }
  for (const has of named.values()) has.sort((a, b) => a - b);
  return { ...p, units, families, named, topic, byUnit };
}

/** Counts by year under one key: { key: [2023, 2024, …] }. */
function tally(years: number[]) {
  const all: Record<string, number[]> = {};
  return { all, add(key: string, year: number) { const n = year - years[0]!; if (n >= 0 && n < years.length) (all[key] ??= years.map(() => 0))[n]!++; } };
}

async function picture(db: ResearchDb) {
  const c = await counted(db, await unitsOf(db)), years = Array.from({ length: c.newest - FIRST + 1 }, (_, i) => FIRST + i), names = c.families;
  const sizes = tally(years), pairs = tally(years), wholes = tally(years), kin = tally(years), units = tally(years), joint = tally(years);
  for (const [w, has] of c.named) {
    const y = c.yearOf(w), t = c.topic.get(w) ?? -1, shared = new Set<number>(); let own = false;
    sizes.add("*", y); for (const f of has) sizes.add(names[f]!, y);
    has.forEach((a, i) => has.slice(i + 1).forEach((b) => { const k = `${names[a]}~${names[b]}`; if (OWN.has(k)) { own = true; kin.add(k, y); } else { shared.add(a).add(b); pairs.add(`${k}~${t}`, y); } }));
    if (own) kin.add("*", y); if (shared.size) wholes.add("*", y); for (const f of shared) wholes.add(names[f]!, y);
  }
  const several = new Set(names.filter((f) => c.units.filter((u) => u.f === f).length > 1));
  for (const u of c.units) if (several.has(u.f)) for (const w of c.byUnit.get(u.id)!) units.add(u.id, c.yearOf(w));
  for (const [k, partner, schools] of JOINT) for (const w of new Set(schools.flatMap((u) => [...(c.byUnit.get(u) ?? [])]))) if (c.named.get(w)!.includes(names.indexOf(partner))) joint.add(k, c.yearOf(w));
  const place = new Map(names.map((f, i) => [f, i])), [day] = await rows<{ last: string }>(db, "SELECT last FROM research_summary_kinds WHERE scope_field='week' AND scope_value='' AND kind='publication'");
  return {
    years, last: c.last, copied: day?.last ?? null, exact: c.exact, subjects: SUBJECTS,
    institutions: names.map((f) => [f, c.units.find((u) => u.id === f)?.name ?? f]),
    sizes: sizes.all, wholes: wholes.all, kin: kin.all, joint: joint.all,
    /** first, second and subject by their place in the lists above, then the papers of each year */
    pairs: Object.entries(pairs.all).map(([k, n]) => { const [a, b, t] = k.split("~"); return [place.get(a!)!, place.get(b!)!, Number(t), ...n]; }),
    units: c.units.filter((u) => several.has(u.f)).map((u) => [u.id, u.name, place.get(u.f), ...(units.all[u.id] ?? years.map(() => 0))]),
  };
}

/** The HTML matrix and the drawing share one cached answer, including own-system pairs. */
const paperPicture = (db: ResearchDb) => kept(db, "picture", null, () => picture(db));
export async function paperMatrix(db: ResearchDb) {
  const data = await paperPicture(db);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const roots = data.institutions.map(([value]) => ({ value: value!, n: sum(data.sizes[value!] ?? []) }))
    .filter(({ n }) => n).sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
  const rootPairs = new Map<string, number>();
  for (const [a, b, , ...counts] of data.pairs) {
    const key = data.institutions[a!]![0] + "|" + data.institutions[b!]![0];
    rootPairs.set(key, (rootPairs.get(key) ?? 0) + sum(counts));
  }
  for (const [pair, counts] of Object.entries(data.kin)) if (pair !== "*") rootPairs.set(pair.replace("~", "|"), sum(counts));
  const method = data.exact ? "Linked preprints and grouped printings count once. Retracted records are excluded."
    : "Provisional counts group linked preprints only and may include retractions and duplicate printings.";
  return { roots, rootPairs, paperScope: `January ${FIRST} through ${data.last}.${data.copied ? " Directory snapshot " + data.copied + "." : ""} ${method}` };
}

/** The papers that name both, newest first. Each stands with its other versions, which may name institutions it does not. */
export const pairPapers = (db: ResearchDb, a: string, b: string) => kept(db, "pair-ids", [a, b], async () => {
  const units = (await unitsOf(db)).filter((u) => u.f === a || u.f === b); if (new Set(units.map((u) => u.f)).size < 2) return null;
  const p = await counted(db, units);
  const both = [...p.named].filter(([, families]) => families.length === 2).map(([w]) => w).sort((x, y) => x - y);
  const has = new Set(both), versions: Record<string, string[]> = {};
  for (const [i, w] of p.works) if (has.has(w) && p.in(i)) (versions[p.ids[w]!] ??= []).push(p.ids[i]!);
  return { ids: both.map((w) => p.ids[w]!), versions };
});

type Held = { id: string; title: string; published: string; type: string; topic: string | null; terms: string | null };
type Full = Held & { venue: string | null; pmid: string | null; doi: string | null; url: string; source: string; n: number; authors: string | null; institutions: string; retracted: number };
const fields = (names: string[]) => names.map((n) => `json_extract(l.record,'$.${n}') ${n}`).join(",");
const SHORT = `l.id,l.title,l.activity published,${fields(["type", "topic", "terms"])}`;
const LONG = `${SHORT},${fields(["venue", "pmid", "doi", "url", "source", "authors", "institutions"])},json_extract(l.record,'$.author_count') n,coalesce(json_extract(l.record,'$.retracted'),0) retracted`;
/** Named one by one, so SQLite looks each up by its id and never walks the directory. */
const byIds = <T extends { id: string }>(db: ResearchDb, columns: string, ids: string[]) =>
  rows<T>(db, `SELECT ${columns} FROM json_each(?) j CROSS JOIN research_visible l ON l.id=j.value WHERE l.kind='publication' AND EXISTS(SELECT 1 FROM research_current_snapshot)`, JSON.stringify(ids)).then((found) => new Map(found.map((r) => [r.id, r])));
const terms = (r: Held) => [...new Set(parse(r.terms))].sort().join("; ") || null, words = (r: Held) => ({ ...r, terms: terms(r) });

const bits = ASKS.flatMap((ask) => Object.keys(ASK[ask]!.all).map((id) => [ask, id] as const));
/** What the paper's title and index terms match, as one number: a bit for each choice of ask.js in its order. */
const matched = (r: Held) => { const { tags } = tag(words(r)); return bits.reduce((sum, [ask, id], i) => (id in tags[ask]! ? sum + 2 ** i : sum), 0); };
const named = (r: Full, versions: Full[]) => [...new Set([r, ...versions].flatMap((v) => parse(v.institutions)))];
/** Everything of one paper but what the short row has. Authors keep the institutions their affiliations name, by place in the list. */
function rest(r: Full, versions: Full[]) {
  const places = named(r, versions), authors = (r.authors ? JSON.parse(r.authors) : []) as { name: string; institutions?: string[] }[];
  return [r.venue, terms(r), r.pmid, r.doi, r.url, r.source, r.n, places.join(","), authors.map((a) => a.name).join("; ") || null, authors.flatMap((a, i) => (a.institutions?.length ? [[i, ...a.institutions.map((x) => places.indexOf(x))]] : []))];
}
const row = (r: Held) => [r.id, r.title, r.published, SUBJECTS.indexOf(r.topic ?? ""), TYPES.includes(r.type) ? TYPES.indexOf(r.type) : r.type, matched(r)];

async function pairPart(db: ResearchDb, pair: string, part: string, full: boolean) {
  const [a, b, ...extra] = pair.split("~"), n = Number(part);
  if (!a || !b || a >= b || extra.length || !/^\d{1,3}$/.test(part)) return undefined;
  const all = await pairPapers(db, a, b); if (!all || n * PART >= Math.max(1, all.ids.length)) return undefined;
  return kept(db, full ? "words" : "pair", [a, b, n], async () => {
    const ids = all.ids.slice(n * PART, (n + 1) * PART), others = full ? ids.flatMap((id) => all.versions[id] ?? []) : [];
    const about = { all: all.ids.length, parts: Math.max(1, Math.ceil(all.ids.length / PART)), types: TYPES };
    if (!full) { const found = await byIds<Held>(db, SHORT, ids); if (found.size !== ids.length) throw new ListsPending(); return { ...about, papers: ids.map((id) => row(found.get(id)!)) }; }
    const found = await byIds<Full>(db, LONG, [...ids, ...others]); if (ids.some((id) => !found.has(id))) throw new ListsPending();
    return { ...about, words: ids.map((id) => [id, ...rest(found.get(id)!, (all.versions[id] ?? []).flatMap((x) => found.get(x) ?? []))]) };
  });
}

/** One paper with its versions, wherever it stands. */
async function onePaper(db: ResearchDb, id: string) {
  const others = await batchRows<[{ id: string }, { id: string }]>(db, [["SELECT id FROM research_facets WHERE field='version' AND value=?", id], ["SELECT value id FROM research_summary_publications WHERE field='version' AND other=?", id]]);
  const versions = [...new Set(others.flat().map((r) => r.id))].filter((x) => x !== id), found = await byIds<Full>(db, LONG, [id, ...versions]), r = found.get(id);
  if (!r || r.retracted || r.published < String(FIRST)) return undefined;
  return { types: TYPES, paper: row(r), words: [id, ...rest(r, versions.flatMap((x) => found.get(x) ?? []).filter((v) => !v.retracted && v.published >= String(FIRST)))] };
}

/** The newest article that names exactly three institutions, none of them another's own, from a month that is over. */
async function example(db: ResearchDb, who: string, span: string) {
  const [, from, to] = /^(\d{4})-(\d{4})$/.exec(span) ?? []; if (!from || !to) return undefined;
  const c = await counted(db, await unitsOf(db)), asked = who === "all" ? TRIO : who.split("~"), want = asked.map((f) => c.families.indexOf(f)); if (want.includes(-1) || asked.length > 3) return undefined;
  const fits = [...c.named].filter(([w, has]) => has.length === 3 && want.every((f) => has.includes(f)) && c.yearOf(w) >= Number(from) && c.yearOf(w) <= Number(to) && !has.some((a) => has.some((b) => OWN.has(pairOf(c.families[a]!, c.families[b]!))))).map(([w]) => w).sort((a, b) => a - b);
  for (let i = 0; i < fits.length; i += 40) {
    const ids = fits.slice(i, i + 40).map((w) => c.ids[w]!), found = await byIds<Held>(db, SHORT, ids);
    const id = ids.find((x) => { const r = found.get(x); return r?.type === "article" && r.published.length === 10 && r.published < c.last.slice(0, 7); });
    if (id) return { id };
  }
  return { id: null };
}

/* ---------- clinical studies ---------- */
/** A site named only for a university counts with its health system: sites.json holds that already. */
const siteOf = new Map(Object.entries(places as Record<string, string[]>).flatMap(([f, names]) => names.map((name) => [name, f] as const)));
/** As normal() in drawings/shared/names.js, which wrote the names in sites.json. */
const normal = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’‘`´]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const PHASES = ["Phase 1", "Phase 1 and 2", "Phase 2", "Phase 2 and 3", "Phase 3", "Phase 4", "Trial without a phase", "Observational", "Expanded access"];
function phase(type: string, phases: string[]) {
  const p = [...new Set(phases.map((x) => x.replace("EARLY_", "").replace("PHASE", "")).filter((x) => x !== "NA"))];
  return type === "OBSERVATIONAL" ? "Observational" : type === "EXPANDED_ACCESS" ? "Expanded access" : p.length ? `Phase ${p.join(" and ")}` : "Trial without a phase";
}
type Study = [id: string, title: string, posted: string, phase: string, status: string, url: string, sites: [name: string, f: string][]];

/** Studies first posted from FIRST on. NCT numbers rise with the day of registration, so the search can start at one from 2021. */
const studies = (db: ResearchDb) => kept(db, "studies", null, async () => {
  if (!(await generation(db))) throw new ListsPending();
  const found = await rows<{ id: string; title: string; status: string; type: string; phases: string | null; posted: string; url: string; sites: string | null }>(db, `
    SELECT l.id,l.title,${fields(["status", "type", "phases", "url"])},json_extract(l.record,'$.first_posted') posted,
      (SELECT json_group_array(DISTINCT ${publicSiteSql("l.record")}) FROM json_each(l.record,'$.sites') s) sites
    FROM research_visible l WHERE l.kind='study' AND l.id>='NCT05000000' AND json_extract(l.record,'$.first_posted')>='${FIRST}' AND json_extract(l.record,'$.status')<>'WITHDRAWN'
    ORDER BY posted DESC,l.id`);
  // Match and export only public site labels. A placeholder cannot establish a partnership.
  const all = found.map((r): Study => [r.id, r.title, r.posted, phase(r.type, parse(r.phases)), r.status, r.url, (parse(r.sites) as (string | null)[]).flatMap((s) => (s ? [[s, siteOf.get(normal(s)) ?? ""]] : []))]);
  return { asked: all.length, last: all[0]?.[2] ?? null, all: all.filter((r) => r[6].some(([, f]) => f)) };
});
const institutionsOf = (r: Study) => [...new Set(r[6].map(([, f]) => f).filter(Boolean))].sort();

const trials = (db: ResearchDb) => kept(db, "trials", null, async () => {
  const { all, asked, last } = await studies(db); if (!last) throw new ListsPending();
  const years = Array.from({ length: Number(last.slice(0, 4)) - FIRST + 1 }, (_, i) => FIRST + i), sizes = tally(years), wholes = tally(years), pairs = tally(years);
  for (const r of all) {
    const f = institutionsOf(r), y = Number(r[2].slice(0, 4)), t = PHASES.indexOf(r[3]);
    for (const x of ["*", ...f]) { sizes.add(x, y); if (f.length > 1) wholes.add(x, y); }
    f.forEach((a, i) => f.slice(i + 1).forEach((b) => pairs.add(`${a}~${b}~${t}`, y)));
  }
  const names = Object.keys(sizes.all).filter((f) => f !== "*").sort(), place = new Map(names.map((f, i) => [f, i]));
  return { years, last, asked, named: all.length, phases: PHASES, institutions: names, sizes: sizes.all, wholes: wholes.all, pairs: Object.entries(pairs.all).map(([k, n]) => { const [a, b, t] = k.split("~"); return [place.get(a!), place.get(b!), Number(t), ...n]; }) };
});

/** The answer for the path after papersRoute, already decoded. Nothing when there is no such answer. */
export async function papersDrawing(db: ResearchDb, path: string[]): Promise<unknown> {
  const [what, one, two, ...extra] = path;
  if (extra.length) return undefined;
  if (what === undefined) return paperPicture(db);
  if ((what === "pair" || what === "words") && one && two) return pairPart(db, one, two, what === "words");
  if (what === "paper" && one && !two) return onePaper(db, one);
  if (what === "example" && one && two) return kept(db, "example", [one, two], async () => (await example(db, one, two)) ?? null);
  if (what !== "trials" || two) return undefined;
  if (!one) return trials(db);
  const [a, b, ...others] = one.split("~"); if (!a || !b || a >= b || others.length) return undefined;
  return { studies: (await studies(db)).all.filter((r) => { const f = institutionsOf(r); return f.includes(a) && f.includes(b); }) };
}
