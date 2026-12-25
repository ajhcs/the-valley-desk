// Clinical studies, the second thing this page can count between institutions. The registry lists the sites of a study by name and nothing about who
// sponsors it, so two institutions have a study in common when each is named as a site of it. That is all it says: they may never have worked together.
import { get, h, fmt } from "../shared/page.js";
import { list, download } from "../shared/evidence.js";
import { short, full } from "./publishers.js";

/** A study site named only for a university is counted with its health system, as in names/names.json. */
export const HOME = { upenn: "penn-medicine", "thomas-jefferson-university": "jefferson-health", "temple-university": "temple-health" };
export const PHASES = ["Phase 1", "Phase 1 and 2", "Phase 2", "Phase 2 and 3", "Phase 3", "Phase 4", "Trial without a phase", "Observational", "Expanded access"];
const STATUS = { RECRUITING: "Listed as recruiting", ACTIVE_NOT_RECRUITING: "Active, not recruiting", COMPLETED: "Completed", NOT_YET_RECRUITING: "Not yet recruiting", ENROLLING_BY_INVITATION: "Enrolling by invitation", TERMINATED: "Terminated", UNKNOWN: "Unknown", SUSPENDED: "Suspended", AVAILABLE: "Available", NO_LONGER_AVAILABLE: "No longer available", APPROVED_FOR_MARKETING: "Approved for marketing" };
export const studies = (n, more = "") => (n ? `${fmt.n(n)} ${more}${n === 1 ? "study" : "studies"}` : `no ${more}studies`);

/** The counts of the server in rows: { chop: [12, 15] } with the years 2023 and 2024 becomes [{ f: "chop", y: 2023, n: 12 }, …]. */
export const flat = (counts, years, as) => Object.entries(counts).flatMap(([k, n]) => n.flatMap((v, i) => (v ? [{ [as]: k, y: years[i], n: v }] : [])));
export const flatPairs = (pairs, ids, kinds, years) => pairs.flatMap(([a, b, t, ...n]) => n.flatMap((v, i) => (v ? [{ a: ids[a], b: ids[b], topic: kinds[t] ?? "", y: years[i], n: v }] : [])));
/** The same counts the papers have. The server has matched the sites by name; the studies of a pair come when its list is opened. */
export async function gather(from, held) {
  const { years, last, asked, named, phases, institutions, sizes, wholes, pairs } = await get(from), here = (r) => r.f === "*" || held(r.f), lists = new Map();
  const list = (k) => { if (!lists.has(k)) { const job = get(`${from}/${k}`).then(({ studies }) => studies.map(([id, title, published, topic, status, url, sites]) => ({ id, title, published, topic, url, says: STATUS[status] ?? status, sites: sites.map(([name, f]) => ({ name, f })), f: [...new Set(sites.map(([, f]) => f).filter(Boolean))].sort() }))); lists.set(k, job); job.catch(() => lists.delete(k)); } return lists.get(k); };
  return { years, last, asked, named, list, sizes: flat(sizes, years, "f").filter(here), wholes: flat(wholes, years, "f").filter(here), rows: flatPairs(pairs, institutions, phases, years).filter((r) => held(r.a) && held(r.b)), kin: [], joint: [] };
}

const REGISTRY = ["ClinicalTrials.gov, sites in the nine-county Delaware Valley", "https://clinicaltrials.gov/"], COMMON = "studies that list a site at both institutions";
/** The three lists of the studies, in step with the drawing, and what they download. */
export function studyLists({ rope, where, onpair, onpartner, onpoint, onunit, onpaper, onback, onfilter, snapshot }) {
  const act = (text, run) => h("button", { type: "button", class: "ev-act", onclick: run }, text);
  const two = (name, things, head, onchoose, more) => list({ name, things, sort: ["n", "down"], mark: rope, where, onchoose, onpoint, search: (r) => r.words,
    columns: [{ id: "name", head, value: (r) => r.name }, { id: "n", head: "In common", unit: ["study", "studies"], value: (r) => r.n, means: COMMON }, ...more],
    record: (r) => ({ facts: [[`Studies at ${short(r.a)}`, r.na, ["study", "studies"]], [`Studies at ${short(r.b)}`, r.nb, ["study", "studies"]]], more: r.n ? h("p", {}, act(`Open ${studies(r.n)}`, () => onunit(r))) : null }) });
  const pairs = two("Pairs of institutions", ["pair", "pairs"], "Institutions", onpair, []), partners = two("Partners", ["institution", "institutions"], "Partner", onpartner, [{ id: "nb", head: "In all", unit: ["study", "studies"], value: (r) => r.nb, means: "studies that list a site at the partner" }]);
  const COLS = [{ id: "title", head: "Study", value: (r) => r.title }, { id: "date", head: "First posted", unit: "date", value: (r) => r.published }, { id: "topic", head: "Phase", record: true, value: (r) => r.topic }, { id: "says", head: "Registry status", record: true, value: (r) => r.says }];
  const works = list({ name: "Clinical studies", things: ["study", "studies"], sort: ["date", "down"], onchoose: onpaper, columns: COLS, search: (r) => [r.id, ...r.sites.map((s) => s.name)],
    record: (r) => ({ ids: [["NCT", r.id]], links: [["ClinicalTrials.gov", r.url]], more: h("dl", { class: "paper" }, h("div", {}, h("dt", {}, "Sites here"), h("dd", {}, h("ul", { class: "why" }, r.sites.map((s) => h("li", {}, s.name, s.f && s.name !== full(s.f) ? `, counts with ${full(s.f)}` : "")))))) }) });
  const back = h("button", { type: "button", class: "ev-act back", onclick: onback }), every = h("button", { type: "button", class: "ev-act every", onclick: () => onfilter({ topic: "" }) }, "Show all phases"), only = h("b", {});
  works.el.querySelector(".ev-says").after(h("div", { class: "asks" }, only, every)); works.el.querySelector(".ev-find").after(h("div", { class: "backs" }, back));
  for (const [kind, l] of [["pairs", pairs], ["partners", partners], ["papers", works]]) { l.kind = kind; l.unit = "studies"; }
  return { pairs, partners, works, load: (rows, topic, word) => { back.textContent = word; only.textContent = topic; every.parentElement.hidden = !topic; works.set({ rows: topic ? rows.filter((r) => r.topic === topic) : rows, total: rows.length }); },
    save(kind, { file, what, choices, dates }) {
      const base = { snapshot: snapshot(), dates, source: REGISTRY, what, choices, file: file.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), definitions: ["A study is in common when the registry names a site of it at each institution. That does not show that the two worked together", "The registry record held here names sites, not sponsors", "A site named only for a university counts with its health system", "Sites the registry does not name, such as “Research Site”, count for no institution", "Withdrawn studies are left out"] };
      if (kind === "papers") return download({ ...base, shown: works.says, rows: works.rows, columns: [...COLS, { id: "id", head: "NCT number", value: (r) => r.id }, { id: "sites", head: "Sites here", value: (r) => r.sites.map((s) => s.name).join("; ") }, { id: "f", head: "Institutions counted", value: (r) => r.f.map(full).join("; ") }, { id: "url", head: "Link", value: (r) => r.url }] });
      const l = kind === "pairs" ? pairs : partners; return download({ ...base, shown: l.says, rows: l.rows, columns: [{ id: "a", head: "Institution", value: (r) => full(r.a) }, { id: "b", head: "Partner", value: (r) => full(r.b) }, { id: "n", head: "Studies in common", value: (r) => r.n, means: COMMON }, { id: "na", head: "Studies of the institution", value: (r) => r.na }, { id: "nb", head: "Studies of the partner", value: (r) => r.nb }, ...PHASES.map((x) => ({ id: x, head: x, unit: "studies", value: (r) => r.by[x] ?? 0 }))] });
    } };
}
