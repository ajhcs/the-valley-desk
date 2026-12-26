// The lists: partners or pairs, what counts with whom, and the papers of a pair with their filters. And what each of them downloads.
import { h, fmt } from "../shared/page.js";
import { openSheet, closeSheet } from "../shared/corner.js";
import { list, download, gap } from "../shared/evidence.js";
import { short, full } from "./publishers.js";
import { SUBJECTS } from "./rope.js";
import { ASK, ASKS, NONE, TYPES, nameOf, tag, has, said } from "./ask.js";
import { papers as count } from "./title.js";

export const KIN = gap("na", "not counted"), FEW = gap("na", "too few papers");
export const PUBLICATIONS = "/discover/works?kind=publication";
const SOURCE = ["The Valley Desk publications, from Europe PMC and Crossref records", new URL(PUBLICATIONS, location.href).href];
/** The choices of ask.js in the order in which the server sets their bits. */
const BITS = ASKS.flatMap((a) => Object.keys(ASK[a].all).map((id) => [a, id])), LATE = "Loading";

/** The two lists take turns. rows(kind) gives the page's own rows; the page is told what was chosen and opens nothing by itself. */
export function lists({ studies, unit, rope, where, onpair, onpartner, onpoint, onunit, onpaper, onfilter, onclose, onback, onshow, onsearch, howPaper, names, dates, detail, snapshot }) {
  const pairList = (name, things, head, onchoose) => list({ name, things, sort: ["n", "down"], mark: (r) => rope(r),
    columns: [{ id: "name", head, value: (r) => r.name },
      { id: "n", head: "Shared", unit: ["paper", "papers"], value: (r) => (r.kin ? KIN : r.n), means: "papers whose authors’ affiliations name both institutions" },
      { id: "times", head: "Ratio", of: "to expected", unit: "×", decimals: 2, value: (r) => (r.kin ? KIN : r.n < 10 ? FEW : r.times), means: "shared papers divided by expected papers; not worked out under 10 shared papers, unstable under 30" },
      { id: "expected", head: "Expected", unit: "papers", decimals: 2, value: (r) => (r.kin ? KIN : r.expected), means: "papers of the one × papers of the other ÷ all eligible papers: what size alone would give" }],
    search: (r) => r.words, where, onchoose, onpoint,
    record: (r) => ({ facts: [...(r.kin ? [["Name both", r.both, ["paper", "papers"]], ["Why", h("span", {}, r.why)]] : [[`Papers of ${short(r.a)}`, r.na, ["paper", "papers"]], [`Papers of ${short(r.b)}`, r.nb, ["paper", "papers"]]]), ...(!r.kin && r.n >= 10 && r.n < 30 ? [["Unstable", h("span", {}, `one paper more or less moves the ratio by ${Math.round(100 / r.n)}%`)]] : []), ...(r.note ? [["Note", h("span", {}, r.note)]] : [])],
      more: r.kin || r.n ? h("p", {}, h("button", { type: "button", class: "ev-act", onclick: () => onunit(r) }, `Open ${count(r.kin ? r.both : r.n)}`)) : null }) });
  const pairs = pairList("Pairs of institutions", ["pair", "pairs"], "Institutions", onpair), partners = pairList("Partners", ["institution", "institutions"], "Partner", onpartner);
  /* Shared, none shared and not counted are three things: how many of each there are, and each can stand alone. */
  const KINDS = { shared: [(r) => !r.kin && r.n > 0, (n) => `${fmt.n(n)} ${n === 1 ? "shares" : "share"} papers`], none: [(r) => !r.kin && !r.n, (n) => `${fmt.n(n)} ${n === 1 ? "shares" : "share"} none`], apart: [(r) => r.kin, (n) => `${fmt.n(n)} not counted`] };
  for (const l of [pairs, partners]) {
    const bs = Object.keys(KINDS).map((id) => h("button", { type: "button", class: "ev-act", "data-show": id, "aria-pressed": "false", onclick: () => onshow(id) })), had = l.set; l.el.querySelector(".ev-says").after(h("div", { class: "splits", role: "group", "aria-label": "Show only" }, bs));
    l.split = (rows, show, more) => { bs.forEach((b) => { const id = b.dataset.show, n = rows.filter(KINDS[id][0]).length; b.textContent = KINDS[id][1](n); b.hidden = !n; b.setAttribute("aria-pressed", String(show === id)); }); had({ rows: show ? rows.filter(KINDS[show][0]) : rows, total: rows.length, ...more }); };
  }
  const units = list({ name: "Internal affiliations", things: ["hospital, school or pair", "hospitals, schools and pairs"], sort: ["with", "up"], onpoint: (id) => onpoint(id, true), where,
    columns: [{ id: "name", head: "Name on the paper", value: (r) => r.name }, { id: "with", head: "Counts with", value: (r) => r.with, means: "the institution it is counted under on this page" }, { id: "n", head: "Papers", unit: ["paper", "papers"], value: (r) => r.n, means: "papers that name it; a paper can name several" }],
    record: (r) => ({ facts: r.why ? [["Why", h("span", {}, r.why)]] : [], more: r.kin ? h("p", {}, h("button", { type: "button", class: "ev-act", onclick: () => onunit(r) }, `Open ${count(r.n)}`)) : null }) });
  /** What the short row does not hold comes when a paper is opened. */
  const waiting = (r) => {
    if (!r.lost) detail(r).then(() => works.redo(r.id), () => { r.lost = true; works.redo(r.id); });
    const x = () => h("span", {}, r.lost ? "Could not be loaded" : LATE); return { facts: [["Authors", x()], ["Journal", x()]], more: r.lost ? h("p", {}, h("button", { type: "button", class: "ev-act", onclick: () => { r.lost = false; works.redo(r.id); } }, "Try again")) : null };
  }, some = (names) => (names.length > 12 ? `${names.slice(0, 10).join("; ")} and ${names.length - 10} more` : names.join("; "));
  /* The subject is in the record and in the filter: as a column it would take the room of the titles. */
  const topicCol = { id: "topic", head: "Subject", value: (r) => r.topic || null, width: 120, record: true, means: "one subject to a paper, given by The Valley Desk from its title, journal and index terms" };
  const works = list({ name: "Papers", things: ["paper", "papers"], sort: ["date", "down"], onchoose: onpaper, onsearch,
    columns: [{ id: "title", head: "Paper", value: (r) => r.title }, { id: "date", head: "Published", unit: "date", value: (r) => r.published, means: "as the index gives it; some give only a month or a year" }, topicCol,
      { id: "authors", head: "Authors", record: true, value: (r) => r.authors }, { id: "venue", head: "Journal", record: true, value: (r) => r.venue }],
    search: (r) => [r.terms, r.pmid, r.doi, r.named], record: (r) => {
      if (!r.full) return waiting(r); const who = r.authors?.split("; ") ?? [], more = r.n > who.length ? `${fmt.n(r.n - who.length)} more not held here` : "";
      const line = (label, x) => h("div", {}, h("dt", {}, label), h("dd", {}, x));
      const tags = ASKS.map((a) => { const t = Object.entries(r.tags[a]); return line(`${ASK[a].name} words`, t.length ? h("ul", { class: "why" }, t.map(([id, w]) => h("li", {}, h("b", {}, nameOf(a, id)), `, ${w}`))) : "No matching words"); });
      return { ids: [["PMID", r.pmid], ["DOI", r.doi]].filter(([, v]) => v), links: [[r.doi ? "Paper" : "Record", r.url], ...(r.pmid ? [["PubMed", `https://pubmed.ncbi.nlm.nih.gov/${r.pmid}/`]] : []), ...(r.source?.startsWith("https://europepmc.org/") ? [["Affiliations at Europe PMC", r.source]] : [])].filter(([, u]) => u),
        more: h("dl", { class: "paper" }, line("Affiliations", h("ul", { class: "why" }, r.units.map((u) => h("li", {}, h("b", {}, u.name), u.name === u.with ? "" : `, counts with ${u.with}`, u.by.length ? `: ${some(u.by)}` : "")))), ...(more ? [line("Author list", `${who.length} of ${fmt.n(r.n)} names; ${more}`)] : []), line("Kind", TYPES[r.type] ?? r.type), ...tags,
          line("Index terms", r.terms || "None given"), line("Counts", h("span", {}, howPaper(r).text, " ", h("button", { type: "button", class: "ev-act", onclick: () => howPaper(r).show() }, "Draw it")))) };
    } });
  for (const [kind, l] of [["pairs", pairs], ["partners", partners], ["units", units], ["papers", works]]) { l.kind = kind; l.unit = "papers"; }

  /* The filters stand in the list, as words that can be changed. */
  const words = Object.fromEntries(["topic", ...ASKS].map((id) => [id, h("button", { type: "button", class: "k-word", "data-ask": id, "aria-haspopup": "dialog", "aria-expanded": "false" })])), backTo = h("button", { type: "button", class: "ev-act back", onclick: () => onback() });
  const every = h("button", { type: "button", class: "ev-act every", onclick: () => onfilter({ topic: "", question: [], setting: [], design: [] }) }, "Show all"); works.el.querySelector(".ev-says").after(h("div", { class: "asks", role: "group", "aria-label": "Show only" }, words.topic, every, h("span", { class: "by-words" }, "Words in title or index terms"), ...ASKS.map((a) => words[a]))); works.el.querySelector(".ev-find").after(h("div", { class: "backs" }, backTo));
  let all = [], f = { topic: "", question: [], setting: [], design: [] }, about = {};
  let redraw = null; // an open sheet follows the choices made in it
  const pass = (r, but) => (but === "topic" || !f.topic || r.topic === f.topic) && ASKS.every((a) => a === but || has(r, a, f[a]));
  const word = (id) => { const v = f[id]; if (id === "topic") return v || "Any subject"; if (!v.length) return ASK[id].any; const g = ASK[id].group; if (g && g[1].length === v.length && g[1].every((x) => v.includes(x))) return g[0]; return v.length > 2 ? `${nameOf(id, v[0])} and ${v.length - 1} more` : v.map((x, i) => i ? nameOf(id, x).replace(/^[A-Z](?=[a-z])/, (y) => y.toLowerCase()) : nameOf(id, x)).join(" or "); };
  for (const [id, b] of Object.entries(words)) b.addEventListener("click", () => {
    const box = h("div", { role: "dialog", "aria-label": id === "topic" ? "Subject" : ASK[id].name, class: "asking" }), rest = all.filter((r) => pass(r, id));
    const draw = (focus) => {
      const row = (key, name, n, on, run, cls = "") => h("button", { type: "button", class: `k-row ${cls}`, "data-key": key, "aria-pressed": String(on), disabled: !n && !on ? true : null, onclick: run }, h("span", {}, name), h("span", { class: "n" }, fmt.n(n)));
      if (id === "topic") box.replaceChildren(row("", "Any subject", rest.length, !f.topic, () => { closeSheet(true); onfilter({ topic: "" }); }), ...SUBJECTS.map((x) => row(x, x, rest.filter((r) => r.topic === x).length, f.topic === x, () => { closeSheet(true); onfilter({ topic: x }); })));
      else {
        // what is counted here is words, not what the paper is about
        const { all: opts, any, group } = ASK[id], on = f[id], flip = (x) => onfilter({ [id]: f[id].includes(x) ? f[id].filter((y) => y !== x) : [...f[id], x] }), full_ = group && group[1].every((x) => on.includes(x));
        box.replaceChildren(h("p", { class: "worded" }, "Papers with these words in title or index terms"), row("", any, rest.length, !on.length, () => onfilter({ [id]: [] })), ...(group ? [row("*", group[0], rest.filter((r) => has(r, id, group[1])).length, full_, () => onfilter({ [id]: full_ ? [] : [...group[1]] }))] : []), ...Object.keys(opts).map((x) => row(x, opts[x][0], rest.filter((r) => has(r, id, [x])).length, on.includes(x), () => flip(x), group ? "in" : "")), row(NONE, nameOf(id, NONE), rest.filter((r) => has(r, id, [NONE])).length, on.includes(NONE), () => flip(NONE)));
      }
      if (focus !== undefined) box.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
    };
    redraw = () => { if (!box.isConnected) { redraw = null; return; } const at = document.activeElement; draw(box.contains(at) ? at.dataset.key : undefined); };
    draw(); openSheet(b, box);
  });
  const chosen = () => ["topic", ...ASKS].filter((id) => f[id].length).map((id) => word(id));
  function filter(next) {
    f = { topic: next.topic, question: next.question, setting: next.setting, design: next.design }; for (const [id, b] of Object.entries(words)) { b.textContent = word(id); b.classList.toggle("set", !!f[id].length); }
    const some = all.filter((r) => pass(r)), c = chosen(); every.hidden = !c.length; works.set({ rows: some, total: all.length }); redraw?.(); return some;
  }

  let quiet = false; const each = [pairs, partners, units, works, studies.pairs, studies.partners, studies.works]; for (const l of each) l.onopen = (is) => { if (!quiet && !is) onclose(); };
  const corner = { opener: null, get isOpen() { return each.some((l) => l.isOpen); }, toggle: null, close() { each.find((l) => l.isOpen)?.close(true); } };
  return { pairs, partners, units, works, corner, filter, at: (kind) => each.find((l) => l.kind === kind && l.unit === unit()),
    /** Opens this one, or none, without telling the page. */
    show(kind, first) {
      if (quiet) return;
      const want = each.find((l) => l.kind === kind && l.unit === unit());
      if (want ? want.isOpen : !corner.isOpen) return;
      quiet = true;
      const active = document.activeElement;
      const current = each.find((l) => l.isOpen);
      const from = document.querySelector('.open-list[aria-expanded="true"]') ?? current?.opener ?? corner.opener;
      if (want) {
        want.opener = from;
        want.open(from, { quiet: first && !current && active !== from, keyboardList: true });
      } else current?.close();
      quiet = false;
    },
    load(rows, info) { about = info; all = rows; backTo.textContent = info.back; }, get all() { return all; }, chosen, passes: () => all.filter((r) => pass(r)), filtered: () => ASKS.some((a) => f[a].length),
    /** A row as the server sends it: what the list and its filters need. The bits say what title and index terms match. */
    row: ([id, title, published, topic, type, bits], types) => ({ id, title, published, topic: SUBJECTS[topic] ?? "", type: types[type] ?? type, tags: Object.fromEntries(ASKS.map((a) => [a, Object.fromEntries(BITS.flatMap(([ask, x], i) => (ask === a && Math.floor(bits / 2 ** i) % 2 ? [[x, ""]] : [])))])) }),
    /** The rest of a paper, put on its row: the words it matched, the names on the paper, and which author gave which. */
    fill(r, [, venue, terms, pmid, doi, url, source, n, places, authors, who]) {
      if (r.full) return r; Object.assign(r, { venue, terms, pmid, doi, url, source, n, places, authors, full: true, lost: false }); tag(r); const all = authors?.split("; ") ?? [], ids = places.split(",");
      r.units = ids.map((id, i) => ({ ...names(id), by: who.filter(([, ...at]) => at.includes(i)).map(([a]) => all[a]) })).sort((a, b) => a.with.localeCompare(b.with) || (a.name === a.with ? -1 : 1)); r.named = r.units.map((u) => `${u.name}; ${u.with}`).join("; "); return r;
    },
    save(kind, choices, what) {
      const base = { choices, dates: dates(), source: SOURCE }, slug = (x) => x.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (kind === "papers") return download({ snapshot: snapshot(), ...base, file: slug(`papers ${about.file}`), what, shown: works.says, rows: works.rows, definitions: [...about.defs, "Question, setting and design are read from words in the title and index terms. A paper can match several, and “no matching words” means none of the words was found, not that the paper is about something else", "Affiliations here, by author: the authors held whose own affiliations on the paper name the institution. Some records give affiliations for the whole paper only", "Authors: a list over 30 names is held in part, the first ten, the last and some between"], columns: [
        ...works_(works), { id: "pair", head: "Pair ID", value: () => about.pair }, { id: "a2", head: "Affiliations here", value: (r) => r.units.map((u) => u.name).join("; ") }, { id: "a4", head: "Affiliations here, by author", value: (r) => r.units.filter((u) => u.by.length).map((u) => `${u.name}: ${u.by.join(", ")}`).join("; ") || null }, { id: "a3", head: "Institutions counted", value: (r) => [...new Set(r.units.map((u) => u.with))].join("; ") }, { id: "a5", head: "Authors on the paper", value: (r) => r.n }, { id: "k", head: "Kind", value: (r) => TYPES[r.type] ?? r.type }, ...ASKS.map((a) => ({ id: a, head: `${ASK[a].name}, by words`, value: (r) => said(r, a) || gap("na", "no matching words") })), ...ASKS.map((a) => ({ id: `${a}w`, head: `${ASK[a].name}, words found`, value: (r) => Object.values(r.tags[a]).join("; ") || gap("na", "no matching words") })), { id: "t", head: "Index terms", value: (r) => r.terms }, { id: "p", head: "PMID", value: (r) => r.pmid }, { id: "d", head: "DOI", value: (r) => r.doi }, { id: "u", head: "Link", value: (r) => r.url }, { id: "w", head: "Work ID", value: (r) => r.id }] });
      if (kind === "units") return download({ snapshot: snapshot(), ...base, file: "internal-affiliations", what, shown: units.isOpen ? units.says : undefined, rows: units.rows.length ? units.rows : about.units, definitions: about.defs, columns: [{ id: "name", head: "Name on the paper", value: (r) => r.name }, { id: "with", head: "Counts with", value: (r) => r.with }, { id: "n", head: "Papers", value: (r) => r.n }, { id: "why", head: "Note", value: (r) => r.why ?? "counted with it" }] });
      const l = kind === "pairs" ? pairs : partners, rows = l.rows; return download({ snapshot: snapshot(), ...base, file: slug(`shared papers ${about.file}`), what, shown: l.says, rows, definitions: about.defs, columns: [{ id: "pair", head: "Pair ID", value: (r) => [r.a, r.b].sort().join("~") }, { id: "a", head: "Institution", value: (r) => full(r.a) }, { id: "b", head: "Partner", value: (r) => full(r.b) }, { id: "n", head: "Shared papers", value: (r) => (r.kin ? KIN : r.n), means: "papers whose authors’ affiliations name both" }, { id: "both", head: "Papers naming both", value: (r) => (r.kin ? r.both : r.n) }, { id: "e", head: "Expected papers", value: (r) => (r.kin ? KIN : r.expected), means: "papers of the one × papers of the other ÷ eligible papers, unrounded" }, { id: "t", head: "Ratio to expected", value: (r) => (r.kin ? KIN : r.n < 10 ? FEW : r.times), means: "shared papers ÷ expected papers, not worked out under 10 shared papers" }, { id: "s", head: "Ratio is", value: (r) => (r.kin ? KIN : r.n < 10 ? FEW : r.n < 30 ? "unstable, under 30 papers" : "from 30 papers or more") }, { id: "na", head: "Papers of the institution", value: (r) => r.na }, { id: "nb", head: "Papers of the partner", value: (r) => r.nb }, ...SUBJECTS.map((x) => ({ id: x, head: x, unit: "papers", value: (r) => (r.kin ? KIN : r.by[x] ?? 0) })), { id: "note", head: "Note", value: (r) => (r.why ?? r.note ?? "") || (r.kin ? "not counted" : "counted")}] });
    } };
  function works_() { return [{ id: "title", head: "Paper", value: (r) => r.title }, { id: "date", head: "Published", unit: "date", value: (r) => r.published }, { id: "venue", head: "Journal", value: (r) => r.venue }, { id: "topic", head: "Subject", value: (r) => r.topic || null, means: "one subject to a paper, given by The Valley Desk from its title, journal and index terms" }, { id: "authors", head: "Authors", value: (r) => r.authors }]; }
}
