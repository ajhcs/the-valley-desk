// The one source for organisation and place names. See kinds.md.
// The build gives each drawing only the entries its names.mjs picks from drawings/names/names.json. find() never guesses.
import data from "names:data";

export const kinds = data.kinds, sources = data.sources, choices = data.choices, insurers = data.insurers;
const byId = new Map(data.entities.map((e) => [e.id, e])), byKey = new Map(), byText = new Map();

export const normal = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/['’‘`´]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const add = (text, id, source, rows) => { const k = normal(text); if (!k) return; if (!byText.has(k)) byText.set(k, []); byText.get(k).push({ id, source, rows, text }); };
for (const e of data.entities) {
  for (const i of e.ids) byKey.set(i, e.id);
  for (const s of e.spellings) add(s.text, e.id, s.in, s.rows);
  add(e.name, e.id, "", 0); add(e.short, e.id, "", 0);
}
// A former name leads to today's entity, but never outranks a spelling some entity already owns.
for (const e of data.entities) for (const x of [...(e.former || []), ...(e.official ? [e.official] : [])]) if (!byText.has(normal(x.name))) add(x.name, e.id, "", 0);
const prefix = { "facility:": "ccn:", "institution:": "inst:", "filing-organization:": "ein:", "reporter:irs-990:": "ein:", "site:": "site:", "va-station:": "va:" };

/** Entity id for a name, a snapshot id ("facility:390111") or a bare Medicare number; null when it is not in the system. */
export function find(spelling, { source = "", id } = {}) {
  if (id) { const hit = find(id); if (hit) return hit; }
  if (spelling == null) return null;
  const raw = String(spelling);
  if (byKey.has(raw)) return byKey.get(raw);
  for (const [p, q] of Object.entries(prefix)) if (raw.startsWith(p) && byKey.has(q + raw.slice(p.length))) return byKey.get(q + raw.slice(p.length));
  if (byKey.has("ccn:" + raw)) return byKey.get("ccn:" + raw);
  let hits = byText.get(normal(raw)) || (byId.has(raw) ? [{ id: raw, rows: 0, source: "" }] : []);
  if (!hits.length) return null;
  const here = source ? hits.filter((h) => h.source.includes(source)) : [];
  if (here.length) hits = here;
  else if (hits.some((h) => byId.get(h.id).kind !== "filer")) hits = hits.filter((h) => byId.get(h.id).kind !== "filer");
  const exact = hits.filter((h) => h.text === raw); if (exact.length) hits = exact;
  const n = {}; for (const h of hits) n[h.id] = (n[h.id] || 0) + h.rows + 1;
  return Object.keys(n).sort((a, b) => n[b] - n[a] || a.localeCompare(b))[0];
}
const need = (id) => { const e = byId.get(id) || byId.get(find(id)); if (!e) throw new Error(`Unknown name: ${id}`); return e; };
export const entity = (id) => byId.get(id) || null;
export const show = (id) => need(id).name;
export const short = (id) => need(id).short;
/** Beside a count of papers. Eight bodies are mostly elsewhere and the papers data holds only their sites here, so their names say so: "Merck, local sites". Any other body has its usual name. */
export const localShort = (id) => (need(id).local ?? need(id)).short;
export const localName = (id) => (need(id).local ?? need(id)).name;
/** The sites those papers come from, or "" for a body counted whole. */
export const localSites = (id) => need(id).local?.sites ?? "";
/** The insurer behind a parent organization in Medicare's enrolment file: { short, name, id }, id only where the names system holds it. null when it has no agreed name here: print the file's own. */
export const insurer = (parent) => insurers[parent] ?? null;
/** Other entries a source prints under this one's name. sharing("filer-231534300") is Holy Redeemer Hospital and Redeemer Health: say which is meant. */
export const sharing = (id) => { const e = need(id); return [...new Set((byText.get(normal(e.name)) ?? []).map((x) => x.id))].filter((x) => x !== e.id); };
/** The name with "(closed)" and "(former)" left off: for a sentence about a time when the place was open, and for a page that draws the state. */
export const plain = (id) => need(id).plain || need(id).name;
/** Names the same place went by, latest first: [{name, until, source}]. until is a date, a "from/to" range, or absent. */
export const former = (id) => need(id).former || [];
/** The hospital, system or university behind a legal filing name; anything else is itself. */
export const known = (id) => need(id).stands_for || need(id).id;
/** Everything that names this one as its parent, by any link that is not a mere likeness. */
export const inside = (id) => { const k = need(id).id; return data.entities.filter((e) => e.kind !== "filer" && e.relations.some((r) => r.to === k && UP.includes(r.relation))); };
export const above = (id) => need(id).relations.filter((r) => UP.includes(r.relation));
const UP = ["campus of", "unit of", "school of", "part of", "owned by", "majority owned by", "shared by", "joined"];
export const all = data.entities;
export const sortKey = (id) => need(id).sort;
export const related = (id, relation) => need(id).relations.filter((r) => !relation || r.relation === relation);

const within = ["campus of", "unit of", "school of", "files for"];
const climbs = {
  publishing: [...within, "part of", "joined"], trials: [...within, "part of", "joined"], ownership: [...within, "part of", "joined", "owned by", "majority owned by"],
  prices: within, finances: within, quality: within, payers: ["part of"], filings: [],
};
// These are the end of the line for the purpose, although something stands above them.
const stops = {
  publishing: new Set(["philadelphia-va-medical-center", "coatesville-va", "shriners-childrens-philadelphia"]),
  trials: new Set(["philadelphia-va-medical-center", "coatesville-va", "shriners-childrens-philadelphia"]),
  ownership: new Set(["jefferson-health", "temple-health", "penn-medicine"]), payers: new Set(["jefferson-health-plans"]),
};
const hasPrices = (e) => e.ids.some((i) => i.startsWith("price-file:"));

/** Whether the older work of a merged place shows under the owner of its own date. choices.json, "mergers". */
const byDate = (choose) => !!choices.mergers.options[choose.mergers || choices.mergers.now].dated;
/** The entity to count under. Pass date, the day of the paper or figure, so the "mergers" choice can use it. purpose: publishing, trials, prices, finances, filings, quality, ownership, payers.
 *  on: "2024-06-30" follows only links that existed that day. choose: {jefferson: "two"} tries another answer. */
export function rollup(id, purpose, { on, date, choose = {} } = {}) {
  if (!on && date && byDate(choose)) on = date;
  const climb = climbs[purpose]; if (!climb) throw new Error(`Unknown purpose: ${purpose}`);
  let e = need(id);
  if (purpose === "filings") { const f = e.kind === "filer" ? e : data.entities.find((x) => x.relations.some((r) => r.relation === "files for" && r.to === e.id)); return f ? f.id : null; }
  const over = {};
  for (const [k, c] of Object.entries(choices)) Object.assign(over, c.options[choose[k] || c.now].rollup?.[purpose]);
  const seen = new Set(); let moved = false;
  while (!seen.has(e.id)) {
    seen.add(e.id);
    if (stops[purpose]?.has(e.id) && !over[e.id]) break;
    if (purpose === "prices" && hasPrices(e)) break;
    let to = over[e.id];
    if (to === e.id) break;
    if (!to) to = e.relations.find((r) => climb.includes(r.relation) && !(on && r.from && r.from > on.slice(0, r.from.length)))?.to;
    if (!to) break;
    const up = byId.get(to);
    if (["finances", "quality", "prices"].includes(purpose) && !["hospital", "campus"].includes(up.kind)) break;
    e = up; moved = true;
  }
  return e.id;
}
/** Institutions to credit for one paper, from its institution ids. The source tags a school's papers with the
 *  university as well, so a parent tag is dropped when one of its own schools or units is also tagged. */
export function credit(ids, purpose = "publishing", options) {
  const e = [...new Set(ids.map((i) => find(i.includes(":") ? i : "institution:" + i) || i))];
  const above = (id) => { const out = new Set(); let list = [id]; while (list.length) { const n = byId.get(list.pop()); for (const r of n?.relations || []) if (["school of", "unit of", "campus of", "part of"].includes(r.relation) && !out.has(r.to)) { out.add(r.to); list.push(r.to); } } return out; };
  const covered = new Set(e.flatMap((i) => [...above(i)]));
  return [...new Set(e.filter((i) => !covered.has(i)).map((i) => rollup(i, purpose, options)))];
}
/* ---------- finding a name in a page's own list ---------- */
const bare = (t) => ` ${normal(t).replace(/\bsaint\b/g, "st").replace(/\bmount\b/g, "mt").replace(/\bthe\b ?/g, "").trim()} `, cards = new Map();
const cardOf = (e) => {
  if (!cards.has(e)) cards.set(e, { shown: [e.short, e.name, ...(e.plain ? [e.plain] : [])], said: e.said || [], was: [...(e.former || []), ...(e.official ? [e.official] : [])].map((x) => x.name), numbers: e.ids.map((i) => i.split(":").pop()).filter((i) => /^\w*\d{4,}$/.test(i)), spelled: null, e });
  return cards.get(e);
};
const begins = (all, words, one) => words.every((w) => all.some((t) => { for (let i = t.indexOf(` ${w}`); i >= 0; i = t.indexOf(` ${w}`, i + 1)) if (!(one && "penn".startsWith(w) && t.startsWith("pennsylvania ", i + 1))) return true; return false; })); // "penn" is not a search for the state
/** How well one entry answers: [rank, the name that did, how], or null. more: words of the page's own. */
function answers(c, ask, more = []) {
  const { t, words, number } = ask, same = (x) => bare(x) === t, at = (list, test) => list.find(test);
  let m = at(c.shown, same); if (m) return [0, m, "name"]; const i = c.said.findIndex(same); if (i >= 0) return [1 + i / 100, c.said[i], "name"];
  if ((m = at(c.was, same))) return [2, m, "former"]; if ((m = at(more, same))) return [2, m, "word"]; if ((m = at(c.e?.spellings || [], (s) => same(s.text)))) return [3, m.text, "spelling"];
  const first = [...c.shown, ...c.said]; if ((m = at(first, (x) => bare(x).startsWith(t)))) return [4, m, "name"]; if ((m = at(first, (x) => bare(x).startsWith(t.slice(0, -1))))) return [5, m, "name"];
  const one = words.length === 1; if ((m = at(first, (x) => begins([bare(x)], words, one)))) return [6, m, "name"]; if (begins(first.map(bare), words, one)) return [6, c.shown[0], "name"];
  if (number && (m = at(c.numbers, (n) => n.toLowerCase().startsWith(number)))) return [7, m, "number"];
  if ((m = at(c.was, (x) => begins([bare(x)], words, one)))) return [7, m, "former"]; if ((m = at(more, (x) => begins([bare(x)], words, one)))) return [7, m, "word"];
  return begins([...first, ...c.was, ...more].map(bare), words, one) ? (more.length ? [7, more[0], "word"] : [7, c.was[0], "former"]) : null;
}
const parents = (e) => e.relations.filter((r) => UP.includes(r.relation) || r.relation === "files for").map((r) => byId.get(r.to));
/**
 * Which of the page's own ids a typed name means, the likeliest first: [{ id, by, how }]. by is the name that matched when it is not in the name shown, for a second line in the row; otherwise "".
 * how says what by is: "former", "word" (the page's own), "number", "spelling", "holds" (the row holds it), "part of" (the row belongs to it), or "name".
 * ids: names ids, snapshot ids ("facility:390111"), Medicare numbers or EINs. words(id): the page's own words for a row, such as its county. Nothing typed gives every id in the page's order.
 * Order: the exact name or short name, what people call it, a former name, a source's spelling; the start of the name; the start of any word; the page's words, former names and numbers; the parent's name. A part of a source's spelling only when nothing else is found.
 * A place that is not in the list leads to the one in the list that holds it or files for it: "HUP" to the University of Pennsylvania's return.
 */
export function matches(text, ids, { words = () => [] } = {}) {
  const t = bare(text), typed = t.trim().split(" ").filter(Boolean), digits = String(text).trim().replace(/^(\d\d)-(?=\d{7}$)/, "$1").toLowerCase();
  if (!typed.length) return ids.map((id) => ({ id, by: "", how: "name" }));
  const ask = { t, words: typed, number: /^\w*\d{4,}$/.test(digits) ? digits : "" }, best = new Map(), holds = new Map();
  const better = (row, hit) => { if (hit && (!best.has(row) || hit[0] < best.get(row)[0])) best.set(row, hit); };
  const rows = ids.map((id, at) => {
    const e = byId.get(id) || byId.get(find(id)) || byId.get(byKey.get(`ein:${id}`)), own = !e ? [] : e.kind === "filer" ? [...e.relations.filter((r) => r.relation === "files for").map((r) => byId.get(r.to)), e] : [e]; // the filer last: what it files for says more than its legal name
    const lead = e?.stands_for ? byId.get(e.stands_for) : e, more = [words(id) ?? []].flat().filter(Boolean).map(String), row = { id, at, e: lead, own, more }; for (const x of own) { if (!holds.has(x)) holds.set(x, []); holds.get(x).push(row); } return row;
  });
  for (const row of rows) { if (!row.own.length) better(row, answers({ shown: [], said: [], was: [], numbers: [] }, ask, row.more)); for (const x of row.own) { const hit = answers(cardOf(x), ask, row.more); better(row, hit && x !== row.e && x.kind !== "filer" && ["name", "former", "spelling"].includes(hit[2]) ? [hit[0], plain(x.id), "holds"] : hit); } }
  // what is typed names something else: the row that holds it, and after all others the rows that belong to it
  const strong = new Map(); for (const e of data.entities) if (e.kind !== "filer") { const hit = answers(cardOf(e), ask); if (hit && hit[0] < 6 && !(hit[0] === 5 && "penn".startsWith(t.trim()) && bare(hit[1]).startsWith(" pennsylvania "))) strong.set(e, hit); }
  const climb = (from, stop) => { const seen = new Set(from); for (let level = from; level.length;) { level = level.flatMap(parents).filter((x) => x && !seen.has(x) && seen.add(x)); if (stop(level)) return; } };
  for (const [e, hit] of strong) if (!holds.has(e)) climb([e], (level) => { const here = level.filter((x) => holds.has(x)); for (const x of here) for (const row of holds.get(x)) better(row, [hit[0] + .5, plain(e.id), "holds"]); return here.length > 0; });
  for (const row of rows) if (!best.has(row) && row.own.length) climb(row.own, (level) => { const up = level.find((x) => strong.has(x) && strong.get(x)[0] !== 3); if (up) better(row, [8, plain(up.id), "part of"]); return !!up; });
  // a part of a source's spelling, but not when what is typed is the name of a place that is not here: CHOP is not "CHOP Grand View Hospital"
  const elsewhere = [...strong].some(([e, hit]) => hit[0] < 4 && !holds.has(e));
  if (!best.size && !elsewhere) for (const row of rows) for (const x of row.own) { const c = cardOf(x), s = (c.spelled ??= [...new Set(x.spellings.map((y) => y.text))].map((y) => [y, bare(y)])).find(([, y]) => begins([y], typed, typed.length === 1)); if (s) better(row, [9, s[0], "spelling"]); }
  const shown = (row) => (row.e ? cardOf(row.e).shown : row.more.slice(0, 1)).map(bare);
  return [...best].sort(([a, x], [b, y]) => x[0] - y[0] || (a.e?.state?.is === "closed") - (b.e?.state?.is === "closed") || a.at - b.at).map(([row, [, by, how]]) => (begins(shown(row), typed) ? { id: row.id, by: "", how: "name" } : { id: row.id, by, how }));
}
/** matches, ids only. search("HUP", hospitals)[0] is the Hospital of the University of Pennsylvania. */
export const search = (text, ids, options) => matches(text, ids, options).map((x) => x.id);
export default { credit, find, search, matches, show, short, localShort, localName, localSites, insurer, sharing, plain, former, known, inside, above, rollup, sortKey, entity, related, kinds, sources, choices };

/** What a tax return covers: "hospital", "hospitals", "university with its hospital", "parent", "outside" (a national or Delaware organization) or "university". Takes an EIN or a filer id. */
export const filerRole = (id) => byId.get(String(id).startsWith("filer-") ? id : `filer-${id}`)?.role ?? null;
/** Give the year end ("2017-06-30") as well when you have it: some filers had no hospital here in their early years. True for a return that belongs in a regional comparison, ranking or total of hospitals. Parents repeat money their hospitals also file; outside organizations report hospitals elsewhere. */
const HERE_FROM = { "883155785": "9999", "204193243": "9999", "232201344": "2018-06" }; // no local hospital on the return before this year end: West Grove and Einstein Montgomery filed before they opened, Tower before it bought its hospitals
export const comparableFiler = (id, yearEnd) => ["hospital", "hospitals", "university with its hospital"].includes(filerRole(id)) && (yearEnd === undefined || String(yearEnd) >= (HERE_FROM[String(id).replace("filer-", "")] ?? ""));
