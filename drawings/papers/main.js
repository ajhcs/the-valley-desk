import { get, mount, bleed, faces, layer, createState, h, s, fmt, announce, ready, fail } from "../shared/page.js";
import { corner, closeSheet, link, mend } from "../shared/corner.js";
import { learn, short, full } from "./publishers.js";
import { WIDE, TALL, NARROW, seat } from "./places.js";
import { SUBJECTS, mix, wide, axis, comb, opened, closed, blend, path, dots, settle, share, lies, around } from "./rope.js";
import { title as heading, say, papers, ratio, usual, exact } from "./title.js";
import { lists, PUBLICATIONS } from "./papers.js";
import { ASK, ASKS, NONE, has as hasTag } from "./ask.js";
import { gather, flat, flatPairs, studyLists, studies, HOME, PHASES } from "./studies.js";

/* A university and its own health system are never counted together. Between them runs a rope with no number, until it is asked for. */
const OWN = { "penn-medicine~upenn": ["Penn Medicine", "the University of Pennsylvania"], "jefferson-health~thomas-jefferson-university": ["Jefferson Health", "Thomas Jefferson University"], "temple-health~temple-university": ["Temple Health", "Temple University"] };
const why = (k) => `${OWN[k][0]} is ${OWN[k][1]}’s own health system`;
const WEIGH = 10, FIRM = 30; // a ratio is worked out from 10 shared papers, and is unstable under 30: that rope is hatched
const FINE = 1.25; // no rope is drawn finer than 1.25 px, and the key says up to how many papers that is
/** Schools that carry a health system's name: a paper from one names both institutions by itself. */
const JOINT = { "cooper-health~rowan-university": "Cooper Medical School of Rowan University", "rowan-university~virtua-health": "the Rowan-Virtua schools" };
const key = (a, b) => (a < b ? `${a}~${b}` : `${b}~${a}`), ends = (k) => (k ? k.split("~") : []), still = matchMedia("(prefers-reduced-motion: reduce)");
/** The curve of --m-ease, cubic-bezier(.3, 0, .1, 1). */
const ease = (t) => { let u = t; for (let i = 0; i < 7; i++) { const m = 1 - u, x = .9 * u * m * m + .3 * u * u * m + u * u * u - t, d = .9 * m * m - 1.2 * u * m + .6 * u * m + 2.7 * u * u; u = Math.min(1, Math.max(0, u - x / (d || 1))); } return 3 * u * u * (1 - u) + u * u * u; };

const { host, app: main, near } = mount("papers"), base = host.dataset.from, coarse = matchMedia("(pointer: coarse)"), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** The first and the last year are left out of the address, so that an address without years means all there are, next year too. */
const state = createState("papers", { what: "papers", institution: "", partner: "", vs: "", by: "papers", scope: "", topic: "", question: [], setting: [], design: [], list: "", show: "", paper: "", count: false, from: "", to: "", link: "" });

async function begin() {
  await near(state); const [P] = await Promise.all([get(base), faces(400, 500, 600)]), ids = P.institutions.map(([id]) => id); for (const [id, name] of P.institutions) learn(id, name);
  /* What is counted: papers, or clinical studies when they are asked for. Both come in the same shape, so one drawing serves them. */
  const PAPERS = { years: P.years, last: P.last, sizes: flat(P.sizes, P.years, "f"), rows: flatPairs(P.pairs, ids, P.subjects, P.years), wholes: flat(P.wholes, P.years, "f"), kin: flat(P.kin, P.years, "k"), joint: flat(P.joint, P.years, "k") }; let mode = "papers", D = PAPERS, S = null, YEARS = P.years;
  const N0 = {}, N = {}; for (const r of PAPERS.sizes) if (r.f !== "*") N0[r.f] = (N0[r.f] ?? 0) + r.n; // N0: all years, which holds the places still; N: the years chosen
  let total = 0, pairTotal = 0, shared = 0, dates = "";
  const ALSO = { "philadelphia-va-medical-center": "Corporal Michael J. Crescenz VA Medical Center veterans", chop: "Children's Hospital of Philadelphia", "cooper-health": "Cooper University Health Care", "penn-medicine": "University of Pennsylvania Health System", "thomas-jefferson-university": "TJU", "trinity-health-mid-atlantic": "St. Mary Medical Center Langhorne" };
  const pairs = new Map(), whole = {}, both = {}, joint = {}, all = [], every = new Map(), unitRows = P.units.map(([id, name, f]) => ({ id, name, f: ids[f], n: 0 })), unitYears = P.units.flatMap(([id, , , ...n]) => n.map((v, i) => ({ id, y: P.years[i], n: v })));
  const long = (day, year) => new Date(`${day}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", ...(year && { year }) }), lastDay = () => long(D.last), copied = P.copied ? long(P.copied, "numeric") : "";
  let most = 0; const inTrials = () => mode === "studies", amount = (n, more = "") => (inTrials() ? studies(n, more) : papers(n, more)), kinds = () => (inTrials() ? PHASES : SUBJECTS), least = () => (inTrials() ? 1 : WEIGH);
  function take(what) { mode = what; D = what === "studies" ? S : PAPERS; YEARS = D.years; for (const id in N0) N0[id] = 0; for (const r of D.sizes) if (r.f !== "*") N0[r.f] += r.n; every.clear(); for (const r of D.rows) { const k = `${r.a}~${r.b}`; every.set(k, (every.get(k) ?? 0) + r.n); } most = Math.max(...every.values()); }
  take("papers"); // the scale of the ropes belongs to all years, and stays when fewer are chosen
  /** Every count, for the years chosen. Counted in the year of the representative record. Co-mentions can come from one author or affiliation and do not establish collaboration, so the years add up. */
  function tally(from, to) {
    const fits = (r) => r.y >= from && r.y <= to, sum = (into, k, n) => (into[k] = (into[k] ?? 0) + n);
    for (const id in N0) N[id] = 0; total = shared = pairTotal = 0; pairs.clear(); all.length = 0; for (const o of [whole, both, joint]) for (const k in o) o[k] = 0; for (const u of unitRows) u.n = 0;
    for (const r of D.sizes) if (fits(r)) { if (r.f === "*") total += r.n; else N[r.f] += r.n; } for (const r of D.kin) if (fits(r)) sum(both, r.k, r.n); for (const r of D.joint) if (fits(r)) sum(joint, r.k, r.n);
    const unit = new Map(unitRows.map((u) => [u.id, u])); for (const r of unitYears) if (fits(r)) unit.get(r.id).n += r.n; for (const r of D.wholes) if (fits(r)) { sum(whole, r.f, r.n); }
    for (const r of D.rows) if (fits(r)) { const k = `${r.a}~${r.b}`, p = pairs.get(k) ?? { k, a: r.a, b: r.b, n: 0, by: {} }; p.n += r.n; sum(p.by, r.topic, r.n); pairs.set(k, p); }
    for (const p of pairs.values()) { p.expected = N[p.a] * N[p.b] / total; p.times = p.n / p.expected; all.push(p); pairTotal += p.n; } shared = whole["*"] ?? 0;
    dates = to < YEARS.at(-1) ? (from === to ? `January to December ${from}` : `January ${from} to December ${to}`) : from === to ? `January 1 to ${lastDay()}, ${to}` : `January ${from} to ${lastDay()}, ${to}`;
  }
 const units = new Map(unitRows.map((r) => [r.id, r])), unitsOf = (f) => unitRows.filter((r) => r.f === f && r.id !== f);
  const unitName = (id) => { const u = units.get(id), f = u?.f ?? id; return { id, name: id === f ? full(f) : u.name, with: full(f), f }; };
  /** Institutions a paper counts for, and its pairs: never a university with its own health system. */
  const countsOf = (r) => { const f = [...new Set(r.places.split(",").map((id) => unitName(id).f))], p = f.flatMap((a, i) => f.slice(i + 1).map((b) => key(a, b))); return { f, pairs: p.filter((k) => !OWN[k]), kin: p.filter((k) => OWN[k]) }; };

  const held = (x) => Object.hasOwn(N0, x), good = (a, b) => !!a && !!b && a !== b && every.has(key(a, b));
  /** Only what the data holds: an address with an unknown place opens on the region. */
  const read = () => {
    const v = state.value; let inst = held(v.institution) ? v.institution : "", partner = held(v.partner) && v.partner !== inst ? v.partner : ""; const e = v.link.split("~");
    if (e.length === 2 && e.every(held) && e[0] !== e[1]) [inst, partner] = e[1] === inst ? [e[1], e[0]] : e; // an older address
    if (!inst && partner) [inst, partner] = [partner, ""];
    const trials = v.what === "studies", lk = partner ? key(inst, partner) : "", own = v.scope === "own" && !partner && !trials, list = !v.list ? "" : partner ? (v.list === "pairs" ? "pairs" : v.list === "papers" && ((OWN[lk] && !trials) || every.has(lk)) ? "papers" : "partners") : own ? "units" : inst ? "partners" : "pairs";
    const y = [v.from || YEARS[0], v.to || YEARS.at(-1)].map(Number), [from, to] = y.every((x) => YEARS.includes(x)) ? y.sort() : [YEARS[0], YEARS.at(-1)];
    const ask = Object.fromEntries(ASKS.map((a) => [a, partner && !trials ? v[a].filter((x) => x === NONE || x in ASK[a].all) : []]));
    return { what: trials ? "studies" : "papers", inst, partner, link: lk, vs: partner && !trials && !OWN[lk] && v.vs !== partner && good(inst, v.vs) ? v.vs : "", by: v.by === "size" && !trials ? "size" : "papers", own, from, to, topic: partner && (trials ? PHASES : SUBJECTS).includes(v.topic) && (every.has(lk) || OWN[lk]) ? v.topic : "", ...ask, list: list || "", show: ["shared", "none", "apart"].includes(v.show) && !trials && (list === "pairs" || list === "partners") ? v.show : "", paper: v.paper, count: v.count && !!v.paper && !trials };
  };

  /* ---------- the page ---------- */
  const svg = s("svg", { class: "map", role: "group", "aria-label": "Institutions" });
  const hatch = (id, cls) => s("pattern", { id, class: cls, width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(38)" }, s("rect", { width: 5, height: 5 }), s("line", { x1: 0, x2: 0, y1: 0, y2: 5 }));
  const defs = s("defs", {}, ...["on", "ghost"].map((c) => hatch(`thin-${c}`, `weave ${c}`)), hatch("kin-on", "weave kin on"));
  const back = s("g", { class: "lies" }), stubs = s("g", { class: "stubs" }), above = s("g"), loose = s("g", { class: "loose" }, s("path", { d: "M-4 0H12" }), s("path", { class: "fray", d: "M11 -2.6C15 -3 18 -6 24 -6.6M11 -.9C16 -1 20 -2.4 27 -2M11 .9C16 1 20 3 26 2.6M11 2.6C15 3 18 6.4 22 7.6" })), pull = s("path", { class: "pull" });
  const discs = s("g"), front = s("g"), names = s("g", { class: "names" }), figure = s("text", { class: "figure", "text-anchor": "middle" });
  svg.append(defs, back, stubs, above, pull, loose, discs, front, figure, names);
  const swatch = (id) => s("svg", { width: 16, height: 10, viewBox: "0 0 16 10", "aria-hidden": "true" }, s("rect", { width: 16, height: 10, fill: `url(#${id})` }));
  const asks_ = () => `${L.chosen().map((x, i) => (i ? x.replace(/^./, (y) => y.toLowerCase()) : x)).join(", ")}, by words in title or index terms`;
  /** The answer for the choice on the page, to stand alone in a report. What is only pointed at is not in it. */
  const cite = () => {
    if (inTrials()) return citeStudies(); const { inst: a, partner: b, link: k, vs, topic } = now, p = pairs.get(k), n = p?.n ?? 0, m = Object.values(N).filter(Boolean).length, by = `The Valley Desk publications, from Europe PMC, Crossref and publishers’ records${copied ? `, snapshot of ${copied}` : ""}.`, rule = P.exact ? "Retracted papers are left out and versions of a paper count once." : "Provisional counts group linked preprints only and may include retractions and duplicate printings.", apart = "A university and its own health system are not counted as sharing papers.";
    const made = (x, y) => `${exact(N[x] * N[y] / total)} expected from size alone (${fmt.n(N[x])} × ${fmt.n(N[y])} ÷ ${fmt.n(total)} papers)`, weigh = (o, x, y) => (o?.n >= WEIGH ? `, ${fmt.n(o.times, 2)} times the ${made(x, y)}` : `, against ${made(x, y)}; too few for a ratio`);
    if (now.count && sheet) return [`One paper${sheet.r.pmid ? `, PMID ${sheet.r.pmid},` : ""} names ${parts_(sheet.c.f.map(full))}. It counts once among ${fmt.n(shared)} shared papers, once for each of ${sheet.c.f.length} institutions and once in each of ${sheet.c.pairs.length} pairs, so all pairs add up to ${fmt.n(pairTotal)}, ${dates}.`, by];
    if (OWN[k]) return [`${fmt.n(both[k] ?? 0)} papers name both ${full(a)} and ${full(b)}, ${dates}. They are not counted as shared, because ${why(k)}.`, rule, by];
    if (k) {
      const o = vs && pairs.get(key(a, vs)), of = (r, y) => r.by[y] ?? 0, some = N[a] && N[b], asked = sheetOf === `${k}|${span_}` && L.filtered();
      return [`${n ? fmt.n(n) : "No"} ${n === 1 ? "paper names" : "papers name"} both ${full(a)} and ${full(b)} among the authors’ affiliations, ${dates}${some ? weigh(p, a, b) : `; no papers name ${full(N[a] ? b : a)}`}.`, n >= WEIGH && n < FIRM ? "Under 30 papers the ratio is unstable." : "", joint[k] && n ? `${fmt.n(joint[k])} of the ${fmt.n(n)} name ${JOINT[k]}, counted with Rowan University.` : "", asked ? `${asks_()}: ${fmt.n(L.passes().length)} of ${papers(n)}.` : topic && n ? `${topic}: ${fmt.n(of(p, topic))} of ${papers(n)}, ${share(of(p, topic), n)}${o?.n ? `, against ${share(of(o, topic), o.n)} with ${full(vs)}` : ""}.` : "", vs ? `${full(a)} with ${full(vs)}: ${papers(o?.n ?? 0)}${N[vs] ? weigh(o, a, vs) : ""}.` : "", rule, by];
    }
    if (now.own) { const ks = Object.keys(OWN).filter((o) => !a || ends(o).includes(a)), c = a ? both[ks[0]] ?? 0 : both["*"]; return [`${fmt.n(c)} papers name ${a ? (ks[0] ? `both ${ends(ks[0]).map(full).join(" and ")}` : `${full(a)} and a university or health system of its own`) : "one of three Philadelphia universities and its own health system"}, ${dates}. They are not counted as shared.`, rule, by]; }
    const top1 = highest(a), best = top1 ? `Among pairs with 30 or more shared papers the highest ratio is that of ${full(top1.a)} and ${full(top1.b)}: ${papers(top1.n)}${weigh(top1, top1.a, top1.b)}.` : "";
    return [a ? (N[a] ? `${fmt.n(whole[a] ?? 0)} of ${full(a)}’s ${papers(N[a])} name another of ${m} Delaware Valley institutions, ${dates}.` : `No papers here name ${full(a)}, ${dates}.`) : `${fmt.n(shared)} of the ${fmt.n(total)} papers that name any of ${m} Delaware Valley institutions name two or more of them, ${dates}.`, now.by === "size" ? best : "", apart, rule, by];
  };
  const citeStudies = () => {
    const { inst: a, partner: b, link: k, topic } = now, p = pairs.get(k), posted = `first posted ${dates}`, by = `ClinicalTrials.gov, sites in the nine-county Delaware Valley${copied ? `, as held by The Valley Desk on ${copied}` : ""}.`, rule = "The registry names sites, not sponsors: a study in common does not show that the two worked together. Sites it does not name count for no institution, and withdrawn studies are left out.", home = [a, b].find((x) => HOME[x]);
    if (home) return [`A study site named only for ${full(home)} is counted with ${full(HOME[home])}.`, by];
    if (k) return [`${p?.n ? fmt.n(p.n) : "No"} clinical ${p?.n === 1 ? "study lists" : "studies list"} a site at both ${full(a)} and ${full(b)}, ${posted}, of ${fmt.n(N[a])} at the first and ${fmt.n(N[b])} at the second.`, topic && p ? `${topic}: ${fmt.n(p.by[topic] ?? 0)} of the ${fmt.n(p.n)}.` : "", rule, by];
    if (a) return [`${fmt.n(whole[a] ?? 0)} of the ${studies(N[a])} at ${full(a)} also list a site at another Delaware Valley institution, ${posted}.`, rule, by];
    return [`${fmt.n(shared)} of ${fmt.n(total)} clinical studies list sites at two or more of ${Object.values(N).filter(Boolean).length} Delaware Valley institutions, ${posted}.`, rule, by];
  };
  const source = () => (inTrials() ? { cite: cite().filter(Boolean), from: [[link("ClinicalTrials.gov", "https://clinicaltrials.gov/"), `, studies first posted ${dates}${copied ? `, as held on ${copied}` : ""}.`]],
    counted: ["Two institutions have a study in common when the registry names each as a site of it. It names sites here, not sponsors, so this does not show that they worked together.", "Hospitals count with their health system, and so does a site named only for a university.", `${fmt.n(S.asked)} studies have a site in the region; ${fmt.n(S.named)} name one of these institutions. Sites listed as “Research Site” and the like count for none, so some studies in common are missed.`, "Withdrawn studies are left out."] } : { cite: cite().filter(Boolean),
    from: [[link("The Valley Desk publications", PUBLICATIONS), `, ${dates}. Nearly all are records in Europe PMC; the rest are from Crossref and publishers.${copied ? ` Snapshot of ${copied}.` : ""}`]],
    counted: ["A co-mention means both institutions appear across the work’s records. One author or affiliation can name both. This does not establish collaboration. Schools count with their university, hospitals with their health system. Versions of one paper count once, in the year of the representative record" + (P.exact ? ". Retracted records are left out." : ". Provisional counts group linked preprints only and may include retractions."), `Expected is papers of the one × papers of the other ÷ the ${fmt.n(total)} papers that name any institution here.`, "Each paper has one subject, given by The Valley Desk from title, journal and index terms.", "Question, setting and design are words found in the title and index terms. A paper that uses other words is not found."],
    marks: [{ mark: swatch("thin-on"), text: "Fewer than 30 shared papers: the ratio is unstable." }, { mark: swatch("kin-on"), text: "A university and its own health system: not counted as shared." }] });
  const spanSet = (from, to) => ({ from: from === YEARS[0] ? "" : String(from), to: to === YEARS.at(-1) ? "" : String(to) });
  const go = (next, o) => { hover = null; part(null); state.set(next, o); };
  /** One partner in place of another: the one before stays as an outline, unless another is already kept. */
  const pickPartner = (id) => { const n = now, was = n.partner && n.partner !== id && good(n.inst, n.partner) ? n.partner : ""; go({ institution: n.inst, partner: id, link: "", paper: "", count: false, vs: !id ? "" : was && (!n.vs || n.vs === id) ? was : n.vs === id ? "" : n.vs, list: n.list === "papers" && id ? "papers" : n.list ? "partners" : "" }); };
  const pickInst = (id) => { const n = now; if (id && id === n.partner) return swap(); go({ institution: id || n.partner, partner: id ? n.partner : "", link: "", paper: "", count: false, list: n.list && !(n.list === "papers" && id) ? "partners" : n.list && id ? n.list : n.list ? "partners" : "" }); };
  const swap = () => go({ institution: now.partner, partner: now.inst, link: "", vs: now.vs && good(now.partner, now.vs) && now.vs !== now.inst ? now.vs : "" });
  const letGo = () => { if (now.count) go({ paper: "", count: false }); else if (now.partner) pickPartner(""); else if (now.inst) pickInst(""); else if (now.own) go({ scope: "", list: now.list ? "partners" : "" }); };
  const defList = () => (now.partner ? (OWN[now.link] || every.has(now.link) ? "papers" : "partners") : now.own ? "units" : "partners");
  const top = heading({ count: { rows: () => [["papers", "Papers", !inTrials()], ["studies", "Clinical studies", inTrials()]], set: (what) => { if (what !== now.what) go({ what, topic: "", paper: "", count: false, scope: "", list: now.list === "units" ? "partners" : now.list }); } }, choose: (x) => ("institution" in x ? pickInst(x.institution) : now.inst ? pickPartner(x.partner) : pickInst(x.partner)), swap, clear: letGo, read: (by) => { if (by !== now.by) go({ by }); }, compare: (id) => go({ vs: id }), open: () => { const to = (id) => HOME[id] ?? id; if (inTrials() && [now.inst, now.partner].some((id) => HOME[id])) go({ institution: to(now.inst), partner: to(now.partner) === to(now.inst) ? "" : to(now.partner), link: "" }); else go({ list: defList(), show: "" }); },
    sum: () => [["", short(now.inst), papers(N[now.inst])], ["×", short(now.partner), papers(N[now.partner])], ["÷", "All papers here", papers(total)], ["=", "Expected for their size", exact(N[now.inst] * N[now.partner] / total)]],
    years: { now: () => ({ all: YEARS, from: now.from, to: now.to, last: lastDay() }), set: (from, to) => { if (from !== now.from || to !== now.to) go({ ...spanSet(from, to), paper: "", count: false }); } },
    rows: (which) => Object.keys(N).filter((id) => which === "institution" || id !== now.inst).map((id) => { const k = now.inst && which !== "institution" ? key(now.inst, id) : "", p = pairs.get(k); return { id, on: id === (which === "institution" ? now.inst : which === "vs" ? now.vs : now.partner), n: k ? p?.n ?? (OWN[k] ? .5 : 0) : N[id], off: which === "vs" && (!p || id === now.partner), note: inTrials() && HOME[id] ? `with ${short(HOME[id])}` : k ? (OWN[k] ? "not counted" : amount(p?.n ?? 0)) : amount(N[id]), units: unitsOf(id).map((u) => u.name), also: (ALSO[id] ?? "") }; }).filter((r) => which !== "vs" || !r.off).sort((a, b) => b.n - a.n) });
  const touches = { rope: ropeMark, where: (id) => { const n = nodes.get(String(id).split("~").find((x) => x !== now.inst)); return n?.g; }, names: unitName, dates: () => dates, unit: () => mode, snapshot: () => copied, detail: (r) => one(r.id).then((x) => L.fill(r, x.words)), onsearch: (words) => { if (words.trim()) whole_().catch(() => {}); },
    onpair: (id) => { const [a, b] = ends(id); go({ institution: a ?? "", partner: b ?? "", vs: "", link: "", paper: "", count: false, list: "pairs" }); }, onpartner: (id) => pickPartner(id ?? ""),
    onpoint: (id, unit) => peek(!id ? null : id.includes("~") ? { pair: id } : { place: unit ? unitName(id).f : id }),
    onunit: (r) => { const [a, b] = now.inst === r.b ? [r.b, r.a] : [r.a, r.b]; go({ institution: a, partner: b, link: "", scope: "", list: "papers" }); },
    onpaper: (id) => go({ paper: id ?? "", count: false }), onfilter: (x) => go({ ...x, paper: "", count: false }), onclose: () => state.set({ list: "" }, { replace: true }), onback: () => go({ list: "partners", paper: "", count: false }), onshow: (id) => go({ show: now.show === id ? "" : id }),
    howPaper: (r) => { const c = countsOf(r); return { text: `Once in the region, once for ${c.f.length === 1 ? "its institution" : `each of ${c.f.length} institutions`}, ${c.pairs.length ? `once in ${c.pairs.length === 1 ? "one pair" : `each of ${c.pairs.length} pairs`}` : "in no pair"}${c.kin.length ? `. Left out: ${c.kin.map((k) => ends(k).map(short).join(" and ")).join("; ")}` : ""}.`, show: () => go({ paper: r.id, count: true }) }; } }, T_ = studyLists(touches), L = lists({ ...touches, studies: T_ });
  L.corner.toggle = () => { if (L.corner.isOpen) state.set({ list: "" }, { replace: true }); else state.set({ list: defList() }, { replace: true }); };
  const RULE = () => `Expected papers: papers of the one × papers of the other ÷ ${total} eligible papers. Eligible: papers that name any of the ${Object.values(N).filter(Boolean).length} institutions here, ${P.exact ? "not retracted, versions counted once" : "provisional counts group linked preprints only and may include retractions"}`;
  const DEFS = () => [RULE(), "Counted in the year of the representative record. Co-mentions can come from one author or affiliation and do not establish collaboration", ...(joint[now.link] ? [`${fmt.n(joint[now.link])} of these papers name ${JOINT[now.link]}, which counts with Rowan University`] : []), "Not counted: a university and its own health system. Not the same as no shared papers", "Schools count with their university, hospitals with their health system", "A paper naming three institutions counts once in the region, once for each institution and once in each of three pairs, so the pairs add up to more than the regional total"];
  const acts = corner({ at: "papers", reset: () => { state.reset(); top.focus(); }, source, list: L.corner,
    download: async () => {
      if (inTrials()) { const kind = now.list || (every.has(now.link) ? "papers" : now.inst ? "partners" : "pairs"), who = now.partner && kind === "papers" ? [now.inst, now.partner].map(full) : now.inst ? [full(now.inst)] : ["Delaware Valley"]; listRows(); if (kind === "papers" && !(await trialRows().then(() => true, stuck("The studies")))) return; return T_.save(kind, { file: `studies in common ${who.join(" ")}`, what: kind === "papers" ? "Clinical studies with a site at both institutions" : "Clinical studies in common, by pair of institutions", dates: `first posted ${dates}`, choices: { [who.length > 1 ? "Institutions" : "Institution"]: who.join(" and "), ...(kind === "papers" && now.topic ? { Phase: now.topic } : {}), Years: now.from === now.to ? now.from : `${now.from} to ${now.to}`, Address: location.href } }); }
      const kind = now.list || (now.partner && (OWN[now.link] || every.has(now.link)) ? "papers" : now.own ? "units" : now.inst ? "partners" : "pairs"), p = pairs.get(now.link); if (kind === "papers" && !(await load().then(whole_).then(() => true, stuck("The papers")))) return;
      const names = now.partner && kind === "papers" ? [now.inst, now.partner].map(full) : now.inst ? [full(now.inst)] : ["Delaware Valley"], ask = Object.fromEntries([["Subject", now.topic], ...ASKS.map((a) => [`${ASK[a].name}, by words`, now[a].map((x) => (x === NONE ? "no matching words" : ASK[a].all[x][0])).join(" or ")])].filter(([, v]) => v));
      listRows(); L.load(L.all, { back: backWord(), file: names.join(" "), pair: now.link, units: unitList(), defs: kind === "papers" ? [...(p ? [`Shared papers: ${p.n}. Expected: ${p.expected} = ${N[p.a]} × ${N[p.b]} ÷ ${total}. Ratio: ${p.times}`] : [`${why(now.link)}. These papers are not counted as shared`]), ...DEFS()] : DEFS() });
      L.save(kind, { [now.partner && kind === "papers" ? "Institutions" : "Institution"]: names.join(" and "), ...(kind === "papers" ? { "Pair ID": now.link, ...ask } : {}), ...(now.show ? { "Shown": { shared: "those that share papers", none: "those that share none", apart: "those not counted" }[now.show] } : {}), Years: now.from === now.to ? now.from : `${now.from} to ${now.to}`, "Rope width": now.by === "size" ? "times expected" : "shared papers", Address: location.href }, kind === "papers" ? "Papers that name both institutions" : kind === "units" ? "Hospitals and schools, and the institution each counts with" : "Shared papers by pair of institutions");
    } });
  /** A paper that names three: drawn as the three ropes it adds one to. */
  const showExample = async () => { if (now.count) return letGo(); const ask = (who) => get(`${base}/example/${who}/${now.from}-${now.to}`).catch(() => null), x = [await ask(now.partner && !OWN[now.link] ? now.link : now.inst || "all")].find((x) => x?.id) ?? (now.inst ? await ask("all") : null); if (!x?.id) return; go({ paper: x.id, count: true }); if (host.getBoundingClientRect().top < 0) host.scrollIntoView({ block: "start", behavior: still.matches ? "instant" : "smooth" }); /* the key is at the foot, the three places are not */ };
  const kItem = (cls, mark, ...text) => h("li", { class: cls }, h("span", { class: "km", "aria-hidden": "true" }, mark), h("span", {}, ...text)), kAct = (id, run) => h("button", { type: "button", class: "ev-act", "data-key": id, onclick: run });
  const kDisc = s("circle", { class: "core" }), kDiscBox = s("svg", {}, kDisc), kLine = s("line", { x1: 0, x2: 36 }), kLineBox = s("svg", { width: 36, class: "kline" }, kLine), kDiscText = h("span", {}), kLineText = h("span", { class: "scale" }), kOwn = kAct("own", () => go(now.own ? { scope: "", list: now.list ? "partners" : "" } : { scope: "own", institution: now.inst, partner: "", link: "", vs: "", paper: "", count: false, list: now.list ? "units" : "" })), kOwnText = h("span", {}), kOne = kAct("one", showExample);
  const kStub = h("span", {}), kNil = h("span", {}), kHome = h("li", { class: "k-home", hidden: true }, "A university’s sites count with its health system"), kFine = h("span", {}), kThin = h("span", {}), kBare = s("circle", { cx: 6, cy: 6, r: 6, class: "bare" });
  const tri = s("svg", { width: 20, height: 16, viewBox: "0 0 20 16" }, s("path", { d: "M3 13L10 3L17 13Z", class: "tri" }), ...[[3, 13], [10, 3], [17, 13]].map(([cx, cy]) => s("circle", { cx, cy, r: 2.6, class: "core" })));
  const keyed = h("ul", { class: "keys", "aria-label": "Key" }, kItem("k-disc", kDiscBox, kDiscText), kItem("k-line", kLineBox, kLineText), kItem("k-stub", s("svg", { width: 34, height: 14, viewBox: "0 0 34 14" }, s("circle", { cx: 7, cy: 7, r: 6, class: "core" }), s("path", { class: "stub", d: "M13 7H34" })), kStub), kItem("k-nil", s("svg", { width: 12, height: 12 }, kBare), kNil), kItem("k-thin", swatch("thin-on"), kThin), kItem("k-kin", swatch("kin-on"), kOwnText, " ", kOwn), kItem("k-fine", s("svg", { width: 24, height: 10 }, s("line", { x1: 0, x2: 24, y1: 5, y2: 5 })), kFine), kItem("k-tri", tri, "1 paper, 3 pairs ", kOne), kHome, h("li", { class: "k-map" }, "Not a map"));
  const caveat = h("p", { class: "section-note" });
  main.append(top.el, svg, keyed, acts.el); const title = top.el;

  /* ---------- things drawn once and kept ---------- */
  const ropes = new Map(), nodes = new Map();
  const add = (o) => { o.line = s("path", { class: "rope", "data-pair": o.k }); o.g = s("g", {}, o.line); back.append(o.g); ropes.set(o.k, Object.assign(o, { w: 0, u: 0, i: 1, bow: 0, arc: 0 })); };
  for (const k of Object.keys(OWN)) { const [a, b] = ends(k); add({ k, a, b, own: true, n: 0, both: 0, by: {} }); }
  const strung = () => { for (const [k] of [...every].sort((a, b) => a[1] - b[1])) { const [a, b] = ends(k); if (!ropes.has(k)) add({ k, a, b, n: 0, by: {}, expected: 0, times: 0 }); } }; strung();
  /** The ropes take the counts of the years chosen. */
  const refill = () => { for (const o of ropes.values()) { if (o.own) o.both = both[o.k] ?? 0; else Object.assign(o, pairs.get(o.k) ?? { n: 0, by: {}, times: 0, expected: N[o.a] * N[o.b] / total }); o.ready = null; } };
  for (const id of Object.keys(N0).filter((id) => N0[id]).sort((a, b) => N0[b] - N0[a])) { // a place with no papers has no part in a picture of shared ones
    const disc = s("circle", { class: "disc" }), hole = s("circle", { class: "hole" }), ring = s("circle", { class: "ring" });
    const g = s("g", { class: "place", role: "button", tabindex: "-1", "data-place": id }, ring, disc, hole), label = s("text", { class: "name", "data-name": id }), tie = s("path", { class: "tie" }), stub = s("path", { class: "stub", "data-stub": id }); names.append(tie); stubs.append(stub);
    discs.append(g); names.append(label); nodes.set(id, { id, g, disc, hole, ring, label, tie, stub, lead: false, next: false, r: 0, d: 0 });
    g.addEventListener("click", (e) => { if (e.detail === 0) touchPlace(id); }); // a screen reader's click; a pointer is read below
    g.addEventListener("focus", () => { roam = id; if (!quiet && g.matches(":focus-visible")) peek({ place: id }); }); g.addEventListener("blur", () => { if (!quiet) peek(null); });
  }
  /** The places that keep a name whatever is chosen, and at rest the ten next largest. */
  function rankPlaces() { const by = [...nodes.values()].sort((a, b) => N0[b.id] - N0[a.id]), wired = new Set([...every].filter(([, n]) => n >= (inTrials() ? 5 : 150)).flatMap(([k]) => ends(k))); for (const n of by) { n.lead = N0[n.id] >= (inTrials() ? 40 : 1000) || (inTrials() && !!HOME[n.id]); n.next = false; } for (const n of by.filter((n) => !n.lead && !wired.has(n.id) && N0[n.id]).slice(0, 10)) n.next = true; }
  rankPlaces();
  let quiet = false, subject = null, roam = "upenn", at = {}, W = 0, H = 0, edge = 0, phone = false, K = 1, R = 1, C = 1, T = 60, k0 = 1, sheet = null, hover = null, now = read(), span_ = "";
  const spanOf = (v) => `${v.from}-${v.to}`; tally(now.from, now.to); span_ = spanOf(now); refill();
  const pos = (id) => at[id], radius = (id) => nodes.get(id).r;

  /* ---------- measure ---------- */
  /** As high as the window, within reason. The bars of a phone come and go as it scrolls, and change nothing here. */
  let high = innerHeight, across = innerWidth; const tall = () => { if (!coarse.matches || innerWidth !== across) { high = innerHeight; across = innerWidth; } return document.body.clientWidth < 700 ? 1160 : clamp(high, 640, 960); };
  function layout() {
    { const { width, left } = bleed(main); W = width; edge = left; } phone = W < 700; main.classList.toggle("phone", phone); main.classList.toggle("slim", !phone && W < 1000); main.style.setProperty("--k-margin", `${edge}px`); H = tall(); main.style.height = `${H}px`; for (const id of [...nodes.keys()].sort()) for (const p of [WIDE, TALL]) seat(p, id);
    // The words keep their room at the top and the key at the foot; the places between them close up and never move for a choice.
    const plan = phone ? TALL : WIDE, tb = title.offsetTop, head = phone ? (W < 380 ? 312 : 268) : tb + (W < 860 ? 238 : 214), left = edge + title.offsetWidth, foot = phone ? 240 : W < 1000 ? 112 : 94, top = phone ? head - 30 : 0, fx = W / plan.size[0], fy = (H - top - (phone ? foot - 24 : 0)) / plan.size[1], k = k0 = Math.min(fx, phone ? fy * 1.1 : fy);
    const low = Math.min(520 * fy, head + 14 + (H - foot - 28 - head) * .5);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("width", W); svg.setAttribute("height", H);
    K = inTrials() ? k * (phone ? .5 : .8) : k / (phone ? 200 : 118); R = (phone ? 1 : 1.5) * k; C = (inTrials() ? (phone ? 1.05 : 1.9) : phone ? .25 : .41) * k; T = Math.max(phone ? 38 : 44, most * K);
    at = {}; for (const [id, n] of nodes) { n.r0 = Math.max(phone ? 2.6 : 3.4, C * Math.sqrt(N0[id]));
      let [x, y] = (!phone && W < 1000 && NARROW[id]) || plan.at[id], X = x * fx, Y = top + y * fy; n.r = n.r0;
      if (!phone) {
        if (Y < head + 12 && X < left + 14) { if (y < 262) X = left + 14 + n.r; else Y = head + 14 + (y - 262) / 258 * (low - head - 14); } else if (X < left + 14 && y >= 262 && y < 520) Y = Math.max(Y, head + 14 + (y - 262) / 258 * (low - head - 14));
        if (y >= 520) Y = low + (y - 520) / 322 * (H - foot - 14 - low); else if (520 * fy > low && X >= left + 14) Y = Math.min(Y, y / 520 * low);
      }
      if (!phone && X - n.r < left + 10 && Y - n.r < head + 6) { if (y < 262) X = left + 12 + n.r; else Y = head + 8 + n.r; } // the whole disc stands clear of the words, not only its middle
      at[id] = [X, Y]; { const big = N0[id] * (inTrials() ? 12 : 1); n.px = phone ? 13 : big > 1e4 ? 22 : big > 4500 ? 16 : 13; } if (n.px === 22 && k < .95) n.px = 16;
      n.r = n.d = sized(id);
    }
    // A rope goes around whatever stands in its way. Worked out for all years together, so that no choice bends one.
    const box = [[0, 0, left - 30, phone ? head : tb + 170]], stop = [...nodes.values()].map((n) => [n, [...at[n.id], n.r0, n.lead ? 60 : 16]]);
    if (!phone && H > 760) { const [x, y] = at["jefferson-health"], up = y - nodes.get("jefferson-health").r0; box.push([x - 56, up - 30, x + 56, up]); } // its name stands above it, where the rope to Princeton would cross
    if (inTrials()) for (const id of Object.keys(HOME)) box.push([at[id][0] - 175, at[id][1] + 2, at[id][0] + 175, at[id][1] + 24]); // the words under a university
    for (const o of ropes.values()) { o.ready = o.spot = null; o.stage = undefined; o.bow = o.arc = around(axis(at[o.a], at[o.b], 0, 0), o.own ? 11 * k : Math.max(FINE, (every.get(o.k) ?? 0) * K), stop.filter(([n]) => n.id !== o.a && n.id !== o.b).map((x) => x[1]), box, W, H); }
    home = { ...at }; for (const [id, n] of nodes) n.p = at[id]; stand();
  }
  /** The radius of a place for the years chosen. Its area is its papers. */
  const sized = (id) => Math.max(phone ? 2.6 : 3.4, C * Math.sqrt(N[id]));
  const girth = (n) => { n.disc.setAttribute("r", n.d.toFixed(2)); n.hole.setAttribute("r", Math.max(.5, n.d - .7).toFixed(2)); n.ring.setAttribute("r", n.d + 5); };
  /** Where a rope lies while its places are on the way. */
  const lie = (o) => { const p = nodes.get(o.a).p, q = nodes.get(o.b).p, f = p === at[o.a] && q === at[o.b] ? o.f : axis(p, q, radius(o.a), radius(o.b)); f.bow = o.arc; o.fd = f; o.line.setAttribute("d", `M0 0Q${(f.L / 2).toFixed(1)} ${(2 * f.bow).toFixed(1)} ${f.L.toFixed(1)} 0`); o.g.setAttribute("transform", `translate(${f.a[0]} ${f.a[1]}) rotate(${f.turn * 180 / Math.PI})`); };
  const put = (n) => { const [X, Y] = n.p; for (const c of [n.disc, n.hole, n.ring]) { c.setAttribute("cx", X); c.setAttribute("cy", Y); } n.hole.style.transformOrigin = `${X}px ${Y}px`; girth(n); };
  /** Puts every disc, and every rope between two of them, where it now is: p on the way, at when it has come. */
  function stand() {
    for (const n of nodes.values()) put(n);
    for (const o of ropes.values()) { o.f = axis(at[o.a], at[o.b], radius(o.a), radius(o.b)); o.f.bow = o.bow; lie(o); }
  }

  /**
   * Where the subjects of a pair have no room between its two places, the two step out to either side of them, and go home when the pair is left.
   * Places stand for clear ropes, not for a map, so that says nothing untrue.
   */
  let home = {}, away = [];
  /** Two places one above the other: their subjects would have to loop round them. The two turn to stand level, as near by as covers least. */
  function beside(o) {
    const m = o.ready, [l, r] = home[o.a][0] <= home[o.b][0] ? [o.a, o.b] : [o.b, o.a], t = title.getBoundingClientRect(), z = main.getBoundingClientRect(), low = keyed.getBoundingClientRect().top - z.top - 10, hw = m.box.flat / 2 + 122, hh = m.box.height / 2 + 8, wl = hw + 2 * radius(l), wr = hw + 2 * radius(r); let best = null, least = 1e9;
    for (let x = W * .06 + wl; x <= W * .94 - wr; x += 20) for (let y = hh + 24; y <= low - hh; y += 20) {
      let v = (Math.hypot(x - hw - radius(l) - home[l][0], y - home[l][1]) + Math.hypot(x + hw + radius(r) - home[r][0], y - home[r][1])) * .12; if (x - wl < t.right - z.left + 10 && y - hh < t.bottom - z.top + 10) v += 1e4;
      for (const n of nodes.values()) if (n.id !== o.a && n.id !== o.b) { const [X, Y] = home[n.id]; if (X + n.r > x - wl - 8 && X - n.r < x + wr + 8 && Y + n.r > y - hh && Y - n.r < y + hh) v += n.lead ? 40 + n.r * 2 : 6; }
      if (v < least) { least = v; best = { [l]: [x - hw - radius(l), y], [r]: [x + hw + radius(r), y] }; }
    }
    return best;
  }
  function step_out() {
    const face = (o) => { o.f = axis(at[o.a], at[o.b], radius(o.a), radius(o.b)); o.f.bow = o.bow; }, turn = (o, to) => { for (const id of [o.a, o.b]) at[id] = to?.[id] ?? home[id]; for (const x of ropes.values()) if ([x.a, x.b].some((id) => id === o.a || id === o.b)) face(x); };
    const o = !now.count && now.link && ropes.get(now.link); for (const x of away) if (x !== o) { turn(x); x.ready = null; } away = away.filter((x) => x === o); if (!o || o.own || !o.n) { if (away.length) { turn(o); away = []; } return; }
    { const t = title.getBoundingClientRect(), z = main.getBoundingClientRect(), low = t.bottom - z.top, b = o.spot; if (b && low > o.low + 4 && b.y - b.height / 2 < low + 6 && b.x - b.flat / 2 < t.right - z.left + 6) { o.stage = undefined; o.ready = null; } } // the words have grown into the subjects
    if (o.stage === undefined) {
      turn(o); o.ready = o.spot = null; const cost = open(o).cost; o.stage = null;
      const long = !phone && Math.max(...o.ready.rows.filter((r) => r.n).map((r) => { const d = dots(r.way); return d.slice(1).reduce((t, p, i) => t + Math.hypot(p[0] - d[i][0], p[1] - d[i][1]), 0); })) / (o.f.L + 1);
      if (long > 1.7) { const was = [o.ready, o.spot]; o.stage = beside(o); turn(o, o.stage); o.ready = o.spot = null; if (open(o).cost > Math.max(cost, 420)) { o.stage = null; turn(o); [o.ready, o.spot] = was; } }
      if (!o.stage && cost > 420) {
        const t = title.getBoundingClientRect(), z = main.getBoundingClientRect(), low = keyed.getBoundingClientRect().top - z.top, high = t.bottom - z.top, y = (high + low) / 2, [l, r] = home[o.a][0] <= home[o.b][0] ? [o.a, o.b] : [o.b, o.a], side = phone ? 8 : W * .1, was = [o.ready, o.spot];
        o.stage = { [l]: [side + radius(l), y], [r]: [W - side - radius(r), y] }; turn(o, o.stage); o.ready = o.spot = null; if (open(o).cost >= cost) { o.stage = null; turn(o); [o.ready, o.spot] = was; }
      }
    } else turn(o, o.stage);
    if (o.stage) away = [o];
  }

  /* ---------- what each thing should be, for a state ---------- */
  const width = (p) => (now.by === "size" ? p.times * R : p.n * K);
  /** What the title answers for: the choice, or what is being touched. */
  const shown = () => { const v = { ...now }; if (hover?.pair) { [v.inst, v.partner] = now.inst === ends(hover.pair)[1] ? ends(hover.pair).reverse() : ends(hover.pair); v.link = hover.pair; } else if (hover?.place && !now.count) { if (!now.inst) v.inst = hover.place; else if (hover.place !== now.inst) { v.partner = hover.place; v.link = key(hover.place, now.inst); } } if (v.link !== now.link) { v.topic = v.vs = ""; } return v; };

  /** Whom a place works with most, closest first by the reading in use, and with them every large place it has a figure for. These have ropes and names; the rest answer to touch. */
  function partners(id) {
    const size = now.by === "size", all = [...nodes.keys()].filter((x) => x !== id).map((x) => pairs.get(key(id, x)) && { id: x, p: pairs.get(key(id, x)) }).filter((x) => x && (!size || x.p.n >= WEIGH)).sort((a, b) => (size ? b.p.times - a.p.times : b.p.n - a.p.n));
    const best = all.filter((x) => !size || x.p.times >= 1.05).slice(0, phone ? 7 : 10).map((x) => x.id); return { best, top: all.length ? width(all[0].p) : 0, named: new Set([...best, ...all.map((x) => x.id).filter((x) => nodes.get(x).lead)]) };
  }

  /** At rest the ropes of so many papers and more: 150 for the four years, 40 for each year when fewer are chosen. */
  const floor = () => { const y = now.to - now.from + 1; return inTrials() ? (y === YEARS.length ? 5 : Math.max(2, y)) : y === YEARS.length ? 150 : 40 * y; };
  function goals() {
    const v = shown(), open = now.count ? "" : now.link, held = now.count ? "" : open ? "" : v.link && !now.inst ? "" : now.inst || v.inst, one = open || now.count ? "" : v.link, size = now.by === "size", near = held && partners(held); let fine = false;
    for (const o of ropes.values()) {
      if (now.count) { const c = sheet?.c, in_ = c?.pairs.includes(o.k), kin = c?.kin.includes(o.k); o.to = { w: in_ ? 2.5 : kin ? 9 * k0 : 0, u: 0, i: 1 }; paint(o, "on", o.own ? "kin" : ""); continue; }
      if (now.own) { const n = o.own ? o.both : 0; o.to = { w: n && (!now.inst || o.a === now.inst || o.b === now.inst) ? Math.max(4, n * K) : 0, u: 0, i: 1 }; paint(o, "on", o.own ? "kin" : ""); continue; }
      const mine = held && (o.a === held || o.b === held), strong = mine && near.named.has(o.a === held ? o.b : o.a), aside = now.inst && !mine, lit = o.k === one && !now.own, chosen = o.k === open;
      if (o.own) { o.to = { w: (open && !chosen) || (aside && !lit && !chosen) || !o.both ? 0 : 11 * k0, u: 0, i: 1 }; paint(o, "on", "kin"); continue; }
      const known = size ? o.n >= WEIGH : o.n > 0 && (!phone || o.n >= least() || lit), w = known ? width(o) : 0, rest = size ? known && o.times >= 2.5 : o.n >= floor();
      o.to = { w: chosen && !o.n ? 0 : chosen ? Math.max(FINE, w) : open || !known || !(lit || (held && mine ? strong : rest && !aside)) ? 0 : Math.max(FINE, w), u: chosen && o.n ? 1 : 0, i: 1 };
      paint(o, chosen || lit ? "on" : open || one || (held && !mine) ? "ghost" : "on", size && o.n < FIRM ? "thin" : "");
      if (o.tone === "on" && !chosen && o.to.w && w < FINE) fine = true;
    }
    { const rest = !now.inst && !now.link && !now.count, text = { papers: "1,000 shared papers", studies: "10 studies in common", times: "10× expected", share: "10% of a pair’s papers", one: "1 paper, not to scale", both: "1,000 papers naming both" }[keyGoal().unit]; if (kLineText.textContent !== text) kLineText.textContent = text; if (rest) kStub.textContent = size ? "Under 2.5× a pair" : `Under ${floor()} a pair`; keyed.dataset.stub = String(rest && !now.own); kHome.hidden = !inTrials(); kNil.textContent = inTrials() ? "No studies in common" : "No shared papers"; } kThin.textContent = now.by === "size" ? "Under 30 papers: unstable" : "Under 30: unstable";
    kFine.textContent = now.by === "size" ? `${(Math.floor(FINE / R * 10) / 10).toFixed(1)}× or less` : `Up to ${fmt.n(Math.floor(FINE / K))}`; keyed.dataset.open = String(!now.count && !!now.link && !!(ropes.get(now.link)?.n || OWN[now.link])); keyed.dataset.thin = String(now.by === "size" || !inTrials() && ( now.list === "pairs" || now.list === "partners")); keyed.dataset.own = String(!inTrials() && !now.count && (now.link ? !!OWN[now.link] : !now.inst || Object.keys(OWN).some((k) => ends(k).includes(now.inst))));
    keyed.dataset.fine = String(fine); keyed.dataset.bare = String(!!now.inst && !now.link && !now.own && !now.count);
  }
  function paint(o, tone, weave) { o.tone = tone; o.line.setAttribute("class", `rope ${tone} ${weave}`); o.line.style.stroke = weave && (o.own || width(o) > 1.9) ? `url(#${weave}-${weave === "kin" ? "on" : tone})` : ""; }
  function draw(o, t = 1) {
    o.line.style.strokeWidth = o.w < .05 ? "0" : o.w.toFixed(2);
    if (o.u <= .001 || (!o.n && !o.own)) { o.line.style.opacity = o.i.toFixed(2); if (o.bundle) { o.bundle.remove(); o.bundle = null; } return; }
    const m = open(o); o.line.style.opacity = Math.max(0, 1 - o.u * 12);
    if (!o.bundle || o.bundle.of !== m) {
      const fresh = !o.bundle; o.old = o.bundle && o.u > .99 && !still.matches ? new Map(o.bundle.of.rows.map((r) => [r.s, r])) : null; o.bundle?.remove(); o.paths = m.rows.map((r) => s("path", { class: "strand", "data-subject": r.s })); o.insides = m.rows.map((r) => s("path", { class: "strand inside", "data-subject": r.s })); o.lits = m.rows.map((r) => (r.lit ? s("path", { class: "strand part", "data-subject": r.s }) : null));
      o.bundle = s("g", { class: "bundle", "data-open": o.k }, ...o.paths, ...o.insides, ...o.lits, m.text); o.bundle.of = m; above.append(o.bundle); if (!fresh) o.bundle.classList.add("again"); dress();
    }
    const g = o.fd, from = m.f.flip ? { ...g, a: g.b, b: g.a, d: [-g.d[0], -g.d[1]], bow: -g.bow } : g;
    m.rows.forEach((r, i) => { // a name rides on its strand while the rope opens
      const was = t < 1 && o.old?.get(r.s), p = was && was.way ? blend(was.way, r.way, t) : blend(closed(from, r.off * o.w / m.total), r.way, o.u), w = was ? mix(was.draw, r.draw, t) : r.n ? mix(Math.max(.6, r.w * o.w / m.total), r.draw, o.u) : 0; const d_ = path(p); for (const x of [o.paths[i], o.insides[i]]) x.setAttribute("d", d_); o.paths[i].style.strokeWidth = w.toFixed(2); o.insides[i].style.strokeWidth = w > 3.4 ? ((w - 2.6) * Math.min(1, o.u * 1.6)).toFixed(2) : "0";
      if (o.lits[i]) { o.lits[i].setAttribute("d", path(p)); o.lits[i].style.strokeWidth = Math.max(1, w * r.lit).toFixed(2); }
      r.g.setAttribute("transform", `translate(${((p[3][0] + p[4][0] - r.way[3][0] - r.way[4][0]) / 2).toFixed(1)} ${((p[3][1] + p[4][1] - r.way[3][1] - r.way[4][1]) / 2 + (r.draw - w) / 2).toFixed(1)})`);
    });
    m.text.style.opacity = Math.max(0, Math.min(1, (o.u - .78) / .2)); o.bundle.style.opacity = o.to.u ? "" : o.u; // the strands of a pair that is left fade out of the way of the new names
  }
  /** What of each subject passes the filters, when the papers are in and a filter is on. */
  const litOf = (o) => (o.k === now.link && ASKS.some((a) => now[a].length) && sheetOf === `${o.k}|${span_}` ? Object.fromEntries(SUBJECTS.map((x) => [x, L.all.filter((r) => r.topic === x && passes(r)).length])) : null);
  /** The open form of a rope, worked out once for each size of page, comparison and set of filters. The place it opens in is kept. */
  function open(o) {
    const vs = o.k === now.link && now.vs ? pairs.get(key(now.inst, now.vs)) ?? { k: "none", by: {}, n: 0 } : null, lit = litOf(o), sign = `${vs?.k ?? ""} ${span_}|${lit ? JSON.stringify(lit) : ""}`; if (o.ready && (o.ready.sign === sign || o.k !== now.link)) return o.ready;
    const others = [...nodes.values()].filter((n) => n.id !== o.a && n.id !== o.b).map((n) => [...pos(n.id), n.r, n.lead ? 30 + n.r * 2 : 8]);
    const t = title.getBoundingClientRect(), z = main.getBoundingClientRect(), b = keyed.getBoundingClientRect(), keep = [[0, 0, t.right - z.left + 6, Math.max(t.bottom - z.top + 6, phone ? 206 : t.top - z.top + 204)], [0, b.top - z.top - 8, W, H]];
    // Where the names of the two places could stand; one of them has to stay free.
    const tags = [o.a, o.b].filter((id) => !(id in { upenn: 1, chop: 1 })).map((id) => { const n = nodes.get(id), [x, y] = pos(id), w = wide(short(id), 500, n.px), m = Math.max(w / 2 + 8, Math.min(W - w / 2 - 8, x)); return [[m - w / 2, y - n.r - 22, m + w / 2, y - n.r - 4], [m - w / 2, y + n.r + 4, m + w / 2, y + n.r + 22], [x + n.r + 5, y - 9, x + n.r + 11 + w, y + 9], [x - n.r - 11 - w, y - 9, x - n.r - 5, y + 9]].filter((b) => b[0] > 3 && b[2] < W - 3); });
    const over = o.n < FIRM ? (o.n === 1 ? `Their one ${inTrials() ? "study" : "paper"}` : `Their ${amount(o.n)}`) : `Share of their ${amount(o.n)}`;
    const all_ = T * (o.n < FIRM ? Math.max(.2, Math.sqrt(o.n / FIRM)) : 1), make = (tight) => comb(o.by, all_, phone ? 13 : 16, fmt.n, tight, phone || H < 760 ? 4 : 7, vs?.by, lit, phone ? 40 : 0, kinds(), phone ? "" : over); let c, box;
    if (o.spot) { c = make(o.spot.tight); const x = Math.max(c.flat / 2 + 4, Math.min(W - c.flat / 2 - 4, o.spot.x)); box = { ...o.spot, x, flat: c.flat, height: c.height, total: all_ }; }
    else { let tight; [c, box, tight] = [false, true].map((y) => { const c = make(y); return [c, settle(o.f, c, W, H, others, keep, tags), y]; }).reduce((a, b) => (b[1].cost + 30 < a[1].cost ? b : a)); o.spot = { ...box, tight }; o.low = t.bottom - z.top; }
    const text = s("g", { class: "lettering" }), l = box.x - box.flat / 2, end = l + box.flat; text.append(s("text", { class: "over", x: l, y: box.y - box.height / 2 + 12 }, phone ? "" : over));
    for (const r of c.rows) {
      r.way = opened(box.f, box, r); const y = box.y + r.y - r.band / 2 - 4.5, big = r.px > 13 ? "big" : "", up = box.y + r.top, high = r.y - r.top + r.band / 2 + 2;
      const nums = lit ? [[r.num, "num"]] : [[r.num, "num"], [r.pct, "num pct"], ...(vs ? [[r.old, "num old"]] : [])], say_ = `${r.s}, ${fmt.n(r.n)} of ${amount(c.sum)}, ${r.pct}${vs ? `, against ${r.old} with ${short(now.vs)}` : ""}`;
      r.g = s("g", { class: "row", role: "button", tabindex: r.n ? "0" : null, "aria-label": say_, "aria-disabled": r.n ? null : "true", "data-topic": r.s }, s("rect", { class: "hit", x: l - 6, y: up - 3, width: box.flat + 12, height: Math.max(high + 4, r.end - r.top) }), ...(vs && r.v ? [l, end - 5].map((x) => s("rect", { class: "was", x, y: box.y + r.y - Math.max(2, r.v) / 2, width: 5, height: Math.max(2, r.v) })) : []),
        ...r.lines.flatMap((w, i) => [s("text", { x: l, y: y - (r.lines.length - 1 - i) * 14.5, class: big }, w), " "]), ...nums.flatMap(([n, cls], i) => [s("text", { x: end - r.cols[i], y, class: `${cls} ${big}`, "text-anchor": "end" }, n), " "]));
      r.g.addEventListener("click", (e) => { if (e.detail === 0 && r.n) pickTopic(r.s); }); r.g.addEventListener("focus", () => { if (r.g.matches(":focus-visible")) part(r.s); }); r.g.addEventListener("blur", () => part(null)); text.append(r.g);
    }
    // the scale, beside the counts it belongs to
    const fy = box.y + c.foot, thick = o.n < FIRM ? all_ / c.sum : all_ / 10; text.append(s("g", { class: "gauge" }, s("rect", { x: l + .65, y: fy - 5 - Math.min(14, thick) / 2, width: 21, height: Math.max(1.3, thick - 1.3) }), s("text", { x: l + 30, y: fy }, o.n < FIRM ? `1 ${inTrials() ? "study" : "paper"}, ${share(1, c.sum)}` : phone ? `10% of their ${amount(o.n)}` : "10%"), s("text", c.two ? { x: l, y: fy + 18 } : { x: end, y: fy, "text-anchor": "end" }, inTrials() ? "One phase each" : "One subject each")));
    return (o.ready = { sign, cost: box.cost, rows: c.rows, box, text, total: all_, sum: c.sum, f: box.f });
  }
  /** Is this disc under the names or the strands of the open rope? */
  function under(n) {
    const [nx, ny] = pos(n.id); if (now.link ? !ends(now.link).includes(n.id) : n.id !== now.inst) { const t = title.getBoundingClientRect(), z = main.getBoundingClientRect(); if (nx - n.r < t.right - z.left && ny - n.r < t.bottom - z.top + 2 && nx > t.left - z.left - 10) return true; }
    const o = !now.count && now.link && ropes.get(now.link); if (!o || o.own || !o.n || ends(now.link).includes(n.id)) return false;
    if (o.stage && [o.a, o.b].some((id) => Math.hypot(at[id][0] - nx, at[id][1] - ny) < radius(id) + n.r + 3)) return true;
    const m = open(o), [x, y] = pos(n.id), b = m.box; if (Math.abs(x - b.x) < b.flat / 2 + n.r + 5 && Math.abs(y - b.y) < b.height / 2 + n.r + 5) return true;
    return m.rows.some((r) => (r.dots ??= dots(r.way)).some((d) => Math.hypot(d[0] - x, d[1] - y) < n.r + r.draw / 2 + 3));
  }

  /* ---------- names ---------- */
  /** Does a rope of width w cross a box? The box is measured along the rope and across it, then the rope along the page. */
  const crosses = (f, w, b) => {
    if (Math.abs(f.bow) > 1) { for (let i = 1; i < 28; i++) { const t = i / 28, o = lies(f, t), x = f.a[0] + f.d[0] * f.L * t - f.d[1] * o, y = f.a[1] + f.d[1] * f.L * t + f.d[0] * o; if (x > b[0] - w / 2 && x < b[2] + w / 2 && y > b[1] - w / 2 && y < b[3] + w / 2) return true; } return false; }
    const hx = (b[2] - b[0]) / 2, hy = (b[3] - b[1]) / 2, x = b[0] + hx - f.a[0], y = b[1] + hy - f.a[1], [c, z] = f.d, C = Math.abs(c), Z = Math.abs(z), l = f.L / 2, along = x * c + y * z;
    return Math.abs(along - l) < l + hx * C + hy * Z && Math.abs(y * c - x * z) < w / 2 + hx * Z + hy * C && Math.abs(x - l * c) < hx + l * C + w / 2 * Z && Math.abs(y - l * z) < hy + l * Z + w / 2 * C;
  };
  /** At rest a place whose ties are all too thin to be drawn shows the start of its largest one, broken off on the way to that partner. */
  function ties_(live, drawn, taken) {
    const long = phone ? 14 : 22, tied = new Set([...ropes.values()].filter((o) => o.to.w > 0 && !o.own).flatMap((o) => [o.a, o.b])), best = new Map(); if (!live && !now.own) for (const p of pairs.values()) for (const [a, b] of [[p.a, p.b], [p.b, p.a]]) if (p.n && !(best.get(a)?.n >= p.n)) best.set(a, { n: p.n, to: b });
    for (const n of nodes.values()) { const x = !tied.has(n.id) && !n.hid && n.id !== hover?.place && best.get(n.id); if (!x) { n.stub.setAttribute("d", ""); continue; } const [X, Y] = pos(n.id), [u, v] = pos(x.to), a = Math.atan2(v - Y, u - X); n.stub.setAttribute("d", `M${(X + Math.cos(a) * n.r).toFixed(1)} ${(Y + Math.sin(a) * n.r).toFixed(1)}l${(Math.cos(a) * long).toFixed(1)} ${(Math.sin(a) * long).toFixed(1)}`); for (const d of long > 16 ? [6, 14, 21] : [5, 12]) { const p = X + Math.cos(a) * (n.r + d), q = Y + Math.sin(a) * (n.r + d); taken.push([p - 2, q - 2, p + 2, q + 2, null, 24]); } }
  }
  function label() {
    const v = shown(), c3 = now.count ? sheet?.c.f ?? [] : [], e = now.count ? c3 : ends(v.link), size = now.by === "size", link = now.count ? "" : now.link, inst = now.count ? "" : now.inst, live = link || inst || now.count, taken = [], drawn = [...ropes.values()].filter((o) => o.to.w > 0 && o.tone !== "ghost");
    const kinOf = (id) => { if (inTrials()) return HOME[id] && !link ? `counts with ${short(HOME[id])}` : ""; const k = Object.keys(OWN).find((k) => ends(k).includes(id)); if (!k || link || now.count) return ""; if (now.own) return !inst || ends(k).includes(inst) ? (id === ends(k)[1] ? "" : papers(both[k])) : ""; return inst && inst !== id && ends(k).includes(inst) ? "not counted" : ""; }, with_ = (id) => pairs.get(key(inst, id)), force = (n) => e.includes(n.id) || n.id === inst || n.id === hover?.place;
    const { best, named } = inst && !link ? partners(inst) : { best: [], named: new Set() };
    const kin = inst && !link ? Object.keys(OWN).find((k) => ends(k).includes(inst)) : "", strong = new Set(!live && !now.own ? drawn.flatMap((o) => [o.a, o.b]) : []);
    const o1 = now.by === "papers" && !link && !now.count && !now.own && ropes.get(inst ? best[0] && key(inst, best[0]) : [...pairs.values()].reduce((a, b) => (a.n > b.n ? a : b)).k), fp = phone ? 16 : 22, room = o1 ? o1.f.L - o1.f.ra - o1.f.rb : 0;
    const onRope = o1 && o1.to.w > fp && room > wide(fmt.n(o1.n), 600, fp) + 8 && o1.tone === "on" ? o1 : null; figure.classList.toggle("off", !onRope || !!onRope.to.u);
    if (onRope) { const f = onRope.f, m = (f.ra + (f.L - f.ra - f.rb) / 2), off = lies(f, m / f.L), deg = f.turn * 180 / Math.PI; figure.textContent = fmt.n(onRope.n); figure.setAttribute("transform", `translate(${f.a[0] + f.d[0] * m - f.d[1] * off} ${f.a[1] + f.d[1] * m + f.d[0] * off}) rotate(${deg})`); figure.setAttribute("dy", fp * .35); figure.style.fontSize = `${fp}px`; const cx = f.a[0] + f.d[0] * m - f.d[1] * off, cy = f.a[1] + f.d[1] * m + f.d[0] * off, half = wide(fmt.n(onRope.n), 600, fp) / 2 + 3; taken.push([cx - half, cy - fp * .6, cx + half, cy + fp * .6, null, 2e4]); }
    for (const n of nodes.values()) { const [x, y] = pos(n.id), r = n.r; n.hid = under(n); n.g.classList.toggle("under", n.hid); if (!n.hid) taken.push([x - r, y - r, x + r, y + r, n.id, n.lead ? 1000 : link ? 90 : 140, [x, y, r]]); }
    ties_(live, drawn, taken); const t = title.getBoundingClientRect(), z = main.getBoundingClientRect(); taken.push([0, 0, t.left - z.left + title.offsetWidth + 6, t.bottom - z.top + 4, null, 2e4]);
    { const a = acts.el.getBoundingClientRect(); taken.push([a.right - 160 - z.left, a.top - z.top, W, H]); const k = keyed.getBoundingClientRect(); taken.push([0, k.top - z.top - 4, k.right - z.left + 4, H]); }
    if (link && ropes.get(link)?.n) { const m = open(ropes.get(link)), b = m.box; taken.push([b.x - b.flat / 2 - 1, b.y - b.height / 2 - 2, b.x + b.flat / 2 + 1, b.y + b.height / 2 + 2, null, 2e4]); for (const r of m.rows) for (const d of (r.dots ??= dots(r.way))) taken.push([d[0] - r.draw / 2, d[1] - r.draw / 2, d[0] + r.draw / 2, d[1] + r.draw / 2, null, 150]); }
    const rank = (n) => (force(n) ? 1e9 : 0) + (best.includes(n.id) ? 1e8 - best.indexOf(n.id) * 1e6 : 0) + N[n.id];
    for (const n of [...nodes.values()].sort((a, b) => rank(b) - rank(a))) {
      n.tie.setAttribute("d", "");
      const p = inst && !link && n.id !== inst ? with_(n.id) : null, first = best[0] === n.id, inset = n.id === "upenn" ? "Pennsylvania" : n.id === "chop" ? "CHOP" : inTrials() ? { "penn-medicine": "Medicine", "jefferson-health": "Jefferson", "temple-health": "Temple" }[n.id] ?? "" : "", fit = inset && [n.px, 16, 13].find((px) => px <= n.px && wide(inset, 600, px) / 2 + 3 < n.r && n.r > px * 1.7), inside = !!fit;
      const want = !n.hid && (force(n) || !(inTrials() && HOME[n.id]) && (live ? (now.count ? false : link ? n.lead : n.lead || named.has(n.id) || kin && ends(kin).includes(n.id)) : (now.own ? n.lead : n.lead || n.next || strong.has(n.id))));
      n.label.classList.toggle("off", !want && !(inside && !n.hid)); if (!want && !(inside && !n.hid)) continue;
      const num = p && (named.has(n.id) || force(n)) && !(onRope && first) && (!size || p.n >= WEIGH) ? (size ? ratio(p.times) : fmt.n(p.n)) : kinOf(n.id), px = inside ? fit : n.px, np = /^(not|name|counts)/.test(num) ? 13 : first ? (phone ? 16 : 22) : px, name = short(n.id), [x, y] = pos(n.id);
      n.label.style.fontSize = `${px}px`; n.label.classList.toggle("in", inside);
      const tail = (dx) => s("tspan", { class: "num", ...(dx ? { dx } : {}), style: { "font-size": `${np}px` } }, num);
      if (inside) {
        const lines = name.startsWith("Univ. of ") ? ["Univ. of", name.slice(9)] : inTrials() && name.includes(" ") ? name.split(" ") : [name], g = px * 1.12, all = lines.length + (num ? np / px : 0), y0 = y - (all - 1) * g / 2 + px * .35;
        n.label.setAttribute("text-anchor", "middle"); n.label.replaceChildren(...lines.map((l, i) => s("tspan", { x, y: y0 + i * g }, l)), ...(num ? [s("tspan", { class: "num", x, y: y0 + (lines.length - 1) * g + np * 1.1 + (np < px ? 6 : 0), style: { "font-size": `${np}px` } }, num)] : [])); continue;
      }
      const w = wide(name, 500, px) + (num ? 6 + wide(num, 600, np) : 0), up = Math.max(px, num ? np : 0) * .76, d = n.r * .72 + 5, g = n.r + 8;
      const spots = [[x, y + n.r + 6 + up, "middle"], [x, y - n.r - 8, "middle"], [x + g, y + up * .46, "start"], [x - g, y + up * .46, "end"], [x + d, y + d + up * .7, "start"], [x - d, y + d + up * .7, "end"], [x + d, y - d, "start"], [x - d, y - d, "end"]];
      const extra = n.next && !force(n) && !named.has(n.id); if (!extra) for (const r of force(n) ? (phone ? [26, 44, 62, 80, 98, 116, 134, 152] : [26, 44, 62]) : named.has(n.id) || strong.has(n.id) ? [26, 44] : [26]) spots.push([x, y + n.r + r + up, "middle"], [x, y - n.r - r, "middle"], [x + n.r + r, y + up * .46, "start"], [x - n.r - r, y + up * .46, "end"]);
      const box = ([X, Y, a]) => { const l = a === "middle" ? X - w / 2 : a === "end" ? X - w : X; return [l - 3, Y - up - 3, l + w + 3, Y + 5]; };
      for (const sp of spots) if (sp[2] === "middle") sp[0] = Math.max(w / 2 + 8, Math.min(W - w / 2 - 8, sp[0]));
      let win = null, least = 1e9, at_ = 0;
      const cost = (b, free = 0) => { let c = free + (b[0] < 4 || b[2] > W - 4 || b[1] < 4 || b[3] > H - 2 ? 9e4 : !phone && (b[0] < W * .04 || b[2] > W * .96) ? 30 : 0); for (const t of taken) if (t[4] !== n.id && b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1] && (!t[6] || Math.hypot(t[6][0] - Math.max(b[0], Math.min(b[2], t[6][0])), t[6][1] - Math.max(b[1], Math.min(b[3], t[6][1]))) < t[6][2] + 2)) c += t[5] ?? 1000; for (const o of drawn) if (crosses(o.f, o.to.w, b)) c += o.tone === "quiet" ? 8 : 6 + 18 * o.to.i + Math.min(60, 3 * o.to.w); return c; };
      const tied = (b) => { const X = Math.max(b[0] + 4, Math.min(b[2] - 4, x)), Y = Math.max(b[1] + 3, Math.min(b[3] - 1, y)), d = Math.hypot(X - x, Y - y); if (d - n.r <= 17) return 0; for (let f = n.r / d; f < 1; f += .05) { const u = x + (X - x) * f, v = y + (Y - y) * f; if (taken.some((t) => t[4] !== n.id && u > t[0] && u < t[2] && v > t[1] && v < t[3])) return 400; } return 0; }; // a line to a name stays clear of other names
      spots.forEach((sp, i) => { const b = box(sp), c = tied(b) + cost(b, hover && i === n.spot ? -90 : i === n.home ? -16 : i * 3); if (c < least) { least = c; win = sp; at_ = i; } });
      if (!hover) n.spot = at_; if (!live && !hover && !size) n.home = at_; // a name does not move because something else is pointed at
      if (least >= 1000 && num) { // no room for both on one line: the name stands over its disc and the figure under it
        const l = wide(name, 500, px) / 2, m = wide(num, 600, np) / 2, X = Math.min(W - l - 8, Math.max(l + 8, x)), Y = y - n.r - 8, Y2 = y + n.r + 6 + up, two = [[X - l - 3, Y - up - 3, X + l + 3, Y + 5], [x - m - 3, Y2 - up - 3, x + m + 3, Y2 + 5]];
        const fits = two.map((b) => cost(b) < 1000);
        if (fits[0]) { if (!fits[1]) two.pop(); taken.push(...two); n.label.setAttribute("text-anchor", "middle"); n.label.replaceChildren(s("tspan", { x: X, y: Y }, name), ...(fits[1] ? [" ", s("tspan", { class: "num", x, y: Y2, style: { "font-size": `${np}px` } }, num)] : [])); continue; }
      }
      if (least >= (link ? 150 : extra ? 60 : 1000) && !force(n)) { n.label.classList.add("off"); continue; }
      const b_ = box(win); taken.push(b_); if (link) for (const m of nodes.values()) if (!m.lead && m !== n && !m.hid) { const [X, Y] = pos(m.id); if (X + m.r > b_[0] && X - m.r < b_[2] && Y + m.r > b_[1] && Y - m.r < b_[3]) { m.hid = true; m.g.classList.add("under"); } }
      { const X = Math.max(b_[0] + 4, Math.min(b_[2] - 4, x)), Y = Math.max(b_[1] + 3, Math.min(b_[3] - 1, y)), far = Math.hypot(X - x, Y - y); if (far - n.r > 17) { n.tie.setAttribute("d", `M${x + (X - x) * n.r / far} ${y + (Y - y) * n.r / far}L${X} ${Y}`); for (let f = n.r / far; f < .95; f += .1) { const u = x + (X - x) * f, v = y + (Y - y) * f; taken.push([u - 3, v - 3, u + 3, v + 3, n.id, 60]); } } } // a name that found no room beside its place is tied to it
      n.label.setAttribute("x", win[0]); n.label.setAttribute("y", win[1]); n.label.setAttribute("text-anchor", win[2]); n.label.replaceChildren(name, ...(num ? [tail(6)] : []));
    }
    for (const n of nodes.values()) {
      const p = inst ? with_(n.id) : null, on = now.count ? c3.includes(n.id) : link ? ends(link).includes(n.id) : n.id === inst, touched = n.id === hover?.place || e.includes(n.id), own = inst && OWN[key(inst, n.id)], c = n.g.classList;
      c.toggle("on", on); n.label.classList.toggle("own", now.own || (inTrials() && !!HOME[n.id]) || (!!now.inst && !now.link && !!OWN[key(now.inst, n.id)])); c.toggle("nil", !N[n.id] && !on); c.toggle("open", !!live && !on && !touched); c.toggle("far", !!live && !on && !link && !p && !own && !touched && !now.count); n.label.classList.toggle("hollow", !!live && !on && !touched);
      n.g.setAttribute("aria-label", `${full(n.id)}, ${inst && n.id !== inst ? (own && !inTrials() ? `${why(key(inst, n.id))}, not counted` : `${inTrials() ? `${studies(p?.n ?? 0)} in common` : papers(p?.n ?? 0, "shared ")}${p?.n >= WEIGH && !inTrials() ? `, ${ratio(p.times)} expected` : ""} with ${short(inst)}`) : inTrials() && HOME[n.id] ? `study sites count with ${full(HOME[n.id])}` : amount(N[n.id])}`);
      n.g.setAttribute("aria-pressed", String(on)); n.g.setAttribute("tabindex", n.id === roam ? "0" : "-1");
    }
  }

  /* ---------- the words are the readout ---------- */
  /** What was asked for and did not come is said in the words, until the reader does something else. */
  let trouble = ""; const stuck = (what, next) => (e) => { console.error(e); trouble = `${what} could not be loaded. Try again.`; if (next) state.set(next, { replace: true }); trouble = `${what} could not be loaded. Try again.`; head(); announce(trouble); return false; };
  const parts_ = (ns) => (ns.length > 1 ? `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}` : ns[0] ?? "");
  /** The highest ratio there is, among pairs with enough papers for one. */
  const highest = (a) => all.filter((p) => p.n >= FIRM && (!a || p.a === a || p.b === a)).reduce((m, p) => (p.times > (m?.times ?? 0) ? p : m), null);
  const most_ = (a) => { const r = highest(a); return r ? [ratio(r.times), `most times expected, ${a ? short(r.a === a ? r.b : r.a) : `${short(r.a)} and ${short(r.b)}`}`] : ["too few", "times expected"]; };
  function head() {
    const note = inTrials() ? "Registry site names do not establish joint work or submitted results." :
      (P.exact ? "Linked preprints and grouped printings count once. Retracted records are excluded." : "Provisional counts group linked preprints only and may include retractions and duplicate printings.") + (copied ? ` Snapshot of ${copied}.` : "");
    if (caveat.textContent !== note) caveat.textContent = note;
    const v = shown(), { inst: a, partner: b } = v, k = v.link, p = pairs.get(k), own = OWN[k], x = { one: a ? short(a) : now.own || now.count ? "Any institution" : "any institution", two: b ? short(b) : "any partner", hasOne: !!a, hasTwo: !!b, by: now.by, still: true, kind: inTrials() ? "Studies" : "Papers", when: hover ? "" : dates };
    if (inTrials()) headStudies(x, a, b, p, v);
    else if (now.count) {
      const c = sheet?.c ?? { f: [], pairs: [], kin: [] };
      Object.assign(x, { title: "One paper, how often it counts", counting: true, when: "", what: sheet ? link(sheet.r.pmid ? `PMID ${sheet.r.pmid}` : "The paper", sheet.r.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${sheet.r.pmid}/` : sheet.r.url) : "", shared: ["1", `of ${fmt.n(shared)} shared papers`], size: [String(c.f.length), "institutions, once each"], times: [String(c.pairs.length), `of ${fmt.n(pairTotal)} in all pairs`] });
    } else if (own) Object.assign(x, { what: `${why(k)}${hover ? "" : ", "}`, shared: ["Not counted", ""], size: [fmt.n(both[k] ?? 0), "papers name both"], list: hover || now.list === "papers" ? "" : `Open the ${papers(both[k])}` });
    else if (k) {
      const n = p?.n ?? 0, few = n < WEIGH, shaky = !few && n < FIRM, was = v.vs && pairs.get(key(a, v.vs)), some = N[a] && N[b];
      const asked = !hover && !subject && p && sheetOf === `${k}|${span_}` && L.filtered() ? L.passes().length : null;
      Object.assign(x, { what: ["*", ` naming both${hover ? "" : ", "}`], row: short(b), shared: [fmt.n(n), "shared papers"], size: some ? [usual(N[a] * N[b] / total), "expected for their size"] : ["No papers", `name ${short(N[a] ? b : a)}`], sum: !hover && some, times: !some ? null : few ? ["too few", "times expected"] : [ratio(p.times), shaky ? "times expected, unstable" : "times expected"], shaky, part: n && joint[k] ? [fmt.n(joint[k]), `name ${JOINT[k]}`] : null,
        line: asked !== null ? say`${asks_()}: ${fmt.n(asked)} of ${papers(n)}.` : null, list: n && !hover && now.list !== "papers" ? (n === 1 ? "Open the paper" : `Open the ${papers(n)}`) : "",
        vs: !hover && n ? { id: v.vs, name: v.vs ? short(v.vs) : "another partner", cells: v.vs ? [fmt.n(was?.n ?? 0), usual(N[a] * N[v.vs] / total), was?.n >= WEIGH ? ratio(was.times) : "too few"] : null, shaky: was?.n >= WEIGH && was.n < FIRM } : null });
    } else if (now.own) {
      const ks = Object.keys(OWN).filter((o) => !a || ends(o).includes(a)), n = a ? (ks[0] ? both[ks[0]] : 0) : both["*"], u = a ? unitsOf(a).length : unitRows.filter((r) => r.f !== r.id).length;
      Object.assign(x, { what: a && !ks[0] ? "No university or health system of its own, " : "Papers naming a university and its own health system, ", shared: n ? [fmt.n(n), "papers naming both"] : null, size: [fmt.n(u), a ? `count with ${short(a)}` : "schools and hospitals counted with another"], list: (a && !u && !n) || now.list ? "" : "List them" });
    } else if (a) {
      const n = whole[a] ?? 0, rest = Object.keys(N).filter((id) => N[id] && id !== a).length;
      Object.assign(x, { what: ["*", ` naming another institution too${hover ? "" : ", "}`], still: !n, shared: N[a] ? [fmt.n(n), "shared papers"] : ["no papers", ""], size: N[a] ? [fmt.n(N[a]), "papers in all"] : null, times: N[a] && n ? most_(a) : null, list: n && !hover && !now.list ? `List ${rest} institutions` : "" });
    } else { const m = Object.values(N).filter(Boolean).length; Object.assign(x, { kind: "Shared papers", title: ["*", ", Delaware Valley"], still: false, shared: [fmt.n(shared), "shared papers"], size: [fmt.n(total), "papers in all"], times: most_(), when: dates, list: now.list ? "" : `List ${fmt.n(m * (m - 1) / 2)} pairs` }); }
    if (trouble && !hover) x.line = say`${trouble}`; top.set(x);
    kOwnText.textContent = now.own ? "Own health system: papers naming both" : "Own health system: not counted"; kOwn.textContent = now.own ? "Show partners" : "Show"; kOwn.setAttribute("aria-label", now.own ? "Show partners again" : "Show internal affiliations"); kOne.textContent = now.count ? "Put away" : "Show"; kOne.setAttribute("aria-label", now.count ? "Put the example away" : "Show one paper that counts in three pairs"); kOne.setAttribute("aria-pressed", String(now.count)); kOwn.setAttribute("aria-pressed", String(now.own));
  }

  /** The same words for studies. What a registry gives is the sites, so there is no expected count and no ratio: only the two totals the common ones are part of. */
  function headStudies(x, a, b, p, v) {
    const posted = `first posted${hover ? "" : " "}`, home = [a, b].find((id) => HOME[id]);
    x.when = hover ? "" : dates; x.lead = "At ";
    if (home) return Object.assign(x, { what: ["*", ` at ${short(home)} count with ${short(HOME[home])}`], when: "", shared: null, list: hover ? "" : `Show ${[a, b].filter(Boolean).map((id) => short(HOME[id] ?? id)).join(" and ")}` });
    if (b) { const n = p?.n ?? 0; return Object.assign(x, { what: ["*", ` with a site at both, ${posted}`], shared: [fmt.n(n), "studies in common"], size: [fmt.n(N[a]), `in all, ${short(a)}`], times: [fmt.n(N[b]), `in all, ${short(b)}`], list: n && !hover && now.list !== "papers" ? (n === 1 ? "Open the study" : `Open the ${studies(n)}`) : "" }); }
    if (a) return Object.assign(x, { what: ["*", ` with a site at another institution too, ${posted}`], shared: [fmt.n(whole[a] ?? 0), "studies in common"], size: [fmt.n(N[a]), "studies in all"], list: (whole[a] ?? 0) && !hover && !now.list ? `List ${Object.keys(N).filter((id) => N[id] && id !== a).length} institutions` : "" });
    const m = Object.values(N).filter(Boolean).length; return Object.assign(x, { kind: "Studies in common", title: ["*", ", Delaware Valley"], what: "posted ", shared: [fmt.n(shared), "studies in common"], size: [fmt.n(total), "studies in all"], list: now.list ? "" : `List ${fmt.n(m * (m - 1) / 2)} pairs` });
  }

  /* The key: a disc and a rope of so many papers. When a rope opens, its scale turns from papers to shares and the key goes with it. */
  let gauge = { n: 1000, w: 0, unit: "papers" };
  function keyGoal() {
    const o = !now.count && now.link && ropes.get(now.link); if (o?.n) return { n: 10, w: open(o).total / 10, unit: "share" }; if (now.count) return { n: 1, w: 2.5, unit: "one" };
    return inTrials() ? { n: 10, w: 10 * K, unit: "studies" } : now.by === "size" && !now.own ? { n: 10, w: 10 * R, unit: "times" } : { n: 1000, w: Math.max(1, 1000 * K), unit: now.own ? "both" : "papers" };
  }
  function drawKey(a, b, t) {
    const unit = t < .5 ? a.unit : b.unit, w = mix(a.w, b.w, t), high = Math.max(16, Math.ceil(w)); gauge = { n: b.n, w, unit };
    kLineBox.setAttribute("height", high); kLineBox.setAttribute("viewBox", `0 0 36 ${high}`); kLine.setAttribute("y1", high / 2); kLine.setAttribute("y2", high / 2); kLine.style.strokeWidth = `${w}px`; kLine.style.stroke = unit === "both" ? "url(#kin-on)" : ""; const r = C * Math.sqrt(inTrials() ? 100 : 1000), d = Math.ceil(r * 2), says = inTrials() ? "100 studies" : "1,000 papers"; if (kDiscBox.getAttribute("width") !== String(d) || kDiscText.textContent !== says) { kDiscBox.setAttribute("width", d); kDiscBox.setAttribute("height", d); kDiscBox.setAttribute("viewBox", `0 0 ${d} ${d}`); kDisc.setAttribute("cx", d / 2); kDisc.setAttribute("cy", d / 2); kDisc.setAttribute("r", r); kDiscText.textContent = says; }
  }

  /* ---------- the lists ---------- */
  function ropeMark(r) { const d = 16, w = r.kin ? 9 : Math.max(1.5, Math.min(11, Math.sqrt(r.n / most) * 11)); return s("svg", { width: d, height: d, viewBox: "0 0 16 16" }, s("line", { x1: 0, x2: 16, y1: 8, y2: 8, style: { "stroke-width": `${w}px`, stroke: r.kin ? "url(#kin-on)" : !r.n ? "var(--line)" : r.n < FIRM && !inTrials() ? "url(#thin-on)" : "var(--viz-1)" } })); }
  const rowOf = (a, b, id, name) => { const k = key(a, b), p = pairs.get(k), kin = !!OWN[k]; return { id, a, b, name, kin, both: both[k], why: kin ? why(k) : undefined, n: p?.n ?? 0, expected: N[a] * N[b] / total, times: p?.times ?? 0, na: N[a], nb: N[b], by: p?.by ?? {}, note: joint[k] ? `${fmt.n(joint[k])} of these papers name ${JOINT[k]}, counted with Rowan University` : "", words: [a, b].flatMap((x) => [full(x), short(x), ALSO[x] ?? "", ...unitsOf(x).map((u) => u.name)]) }; };
  const unitList = () => [...Object.keys(OWN).map((k) => { const [a, b] = ends(k); return { id: k, a, b, kin: true, name: `${full(a)} and ${full(b)}`, with: "kept apart", n: both[k], why: why(k) }; }), ...unitRows.filter((r) => r.f !== r.id).map((r) => ({ id: r.id, name: r.name, with: full(r.f), f: r.f, n: r.n }))].filter((r) => !now.inst || r.f === now.inst || r.a === now.inst || r.b === now.inst);
  let rowsFor = null; const backWord = () => `All partners of ${now.inst ? short(now.inst) : "the region"}`;
  /** The studies of the pair, in step with the years and the phase. */
  const trialRows = async () => { const k = now.link; if (!k) return; const all = every.has(k) ? await S.list(k) : []; if (now.link === k && inTrials()) T_.load(all.filter((r) => r.published.slice(0, 4) >= String(now.from) && r.published.slice(0, 4) <= String(now.to)), now.topic, backWord()); };
  function listRows() {
    if (inTrials()) {
      const sign = `studies|${now.inst}|${span_}`; if (rowsFor !== sign) { rowsFor = sign; const here = Object.keys(N).filter((id) => N[id]).sort(); if (now.inst) T_.partners.set({ rows: here.filter((id) => id !== now.inst).map((id) => rowOf(now.inst, id, id, full(id))) }); T_.pairs.set({ rows: here.flatMap((a, i) => here.slice(i + 1).map((b) => rowOf(a, b, key(a, b), `${short(a)} and ${short(b)}`))) }); }
      T_.partners.choose(now.partner || null); T_.pairs.choose(now.link || null); return;
    }
    const kind = now.partner ? "partners" : now.own ? "units" : now.inst ? "partners" : "pairs", sort = [now.by === "size" ? "times" : "n", "down"], sign = `${kind}|${now.inst}|${now.by}|${span_}|${now.show}`;
    if (rowsFor !== sign) {
      const had = rowsFor?.split("|"), resort = !had || had[2] !== now.by ? { sort } : {}; rowsFor = sign;
      const here = Object.keys(N).filter((id) => N[id]).sort(); if (now.inst) L.partners.split(here.filter((id) => id !== now.inst).map((id) => rowOf(now.inst, id, id, full(id))), now.show, resort);
      L.pairs.split(here.flatMap((a, i) => here.slice(i + 1).map((b) => rowOf(a, b, key(a, b), `${short(a)} and ${short(b)}`))), now.show, resort); L.units.set({ rows: unitList() });
    }
    L.partners.choose(now.partner || null); L.pairs.choose(now.link || null);
  }
  /** The papers of the pair, fetched when they are first asked for. */
  const passes = (r) => ASKS.every((a) => hasTag(r, a, now[a])), cache = new Map(); let sheetOf = "";
  async function load() {
    const k = now.link, mark = `${k}|${span_}`; if (!k || sheetOf === mark || !(OWN[k] || every.has(k))) return; if (!cache.has(k)) { const job = parts("pair", k).then((all) => { const seen = new Set(); return all.flatMap((x) => x.papers.map((r) => L.row(r, x.types))).filter((r) => !seen.has(r.id) && seen.add(r.id)); }); cache.set(k, job); job.catch(() => cache.delete(k)); if (cache.size > 6) cache.delete(cache.keys().next().value); }
    const rows = (await cache.get(k)).filter((r) => r.published.slice(0, 4) >= String(now.from) && r.published.slice(0, 4) <= String(now.to)); if (`${now.link}|${span_}` !== mark) return; sheetOf = mark; L.load(rows, { back: backWord(), file: "", defs: [] }); L.filter(now);
  }
  /** A long list comes in parts: the first says how many there are. */
  const parts = async (what, k) => { const first = await get(`${base}/${what}/${k}/0`); return [first, ...(await Promise.all(Array.from({ length: first.parts - 1 }, (_, i) => get(`${base}/${what}/${k}/${i + 1}`))))]; };
  /** One paper with everything. */
  const known = new Map(), one = (id) => { if (!known.has(id)) { const job = get(`${base}/paper/${encodeURIComponent(id)}`); known.set(id, job); job.catch(() => known.delete(id)); } return known.get(id); };
  /** Authors, journals, terms and places of every paper of the pair: for a search in them and for the download. Until they are in, a search finds titles. */
  const filling = new Map();
  async function whole_() {
    const k = now.link, mark = sheetOf; if (!mark || !cache.has(k)) return; const all = await cache.get(k); if (all.every((r) => r.full)) return;
    L.works.set({ only: { says: "matches in titles, until authors and terms are in" } });
    if (!filling.has(k)) { const job = parts("words", k).then((x) => { const by = new Map(all.map((r) => [r.id, r])); for (const { words } of x) for (const w of words) if (by.has(w[0])) L.fill(by.get(w[0]), w); }); filling.set(k, job); job.finally(() => filling.delete(k)).catch(() => {}); }
    try { await filling.get(k); } catch (e) { if (sheetOf === mark) L.works.set({ only: { says: "matches in titles: authors and terms could not be loaded" } }); throw e; } if (sheetOf === mark) { L.works.set({ only: null }); L.filter(now); }
  }
  async function lookUp() { const id = now.paper; if (!id || inTrials()) { sheet = null; return; } if (sheet?.r.id === id) return; const r = (sheetOf === `${now.link}|${span_}` && L.all.find((x) => x.id === id)) || null, x = await one(id).catch(() => null); if (now.paper !== id) return; if (!x) return now.count || !r ? state.set({ paper: "", count: false }, { replace: true }) : undefined; const got = L.fill(r ?? L.row(x.paper, x.types), x.words); sheet = { r: got, c: countsOf(got) }; if (now.count) update(); }

  /* ---------- motion ---------- */
  let first = true, frameId = 0, glideId = 0, land = null; // land() ends a move that is under way
  function run(ms) {
    cancelAnimationFrame(frameId); const all = [...ropes.values()], arcs = all.filter((o) => o.arc !== o.bow).map((o) => [o, o.arc]); for (const o of all) { if (!o.w) o.i = o.to.i; o.from = { w: o.w, u: o.u, i: o.i }; o.go = o.w !== o.to.w || o.u !== o.to.u || o.i !== o.to.i || (o.bundle && o.bundle.of !== open(o)); } const k1 = { ...gauge }, k2 = keyGoal(), grow = [...nodes.values()].filter((n) => n.d !== n.r || n.p[0] !== at[n.id][0] || n.p[1] !== at[n.id][1]).map((n) => [n, n.d, n.p, at[n.id]]), led = all.filter((o) => grow.some(([n, , p, q]) => p !== q && (n.id === o.a || n.id === o.b)) || o.arc !== o.bow);
    const step = (t) => { const T = 1 - (1 - t) ** 2; for (const [n, d, p, q] of grow) { n.d = mix(d, n.r, t); n.p = t === 1 ? q : [mix(p[0], q[0], T), mix(p[1], q[1], T)]; put(n); } for (const [o, a] of arcs) o.arc = t === 1 ? o.bow : mix(a, o.bow, T); for (const o of led) lie(o);  for (const o of all) if (o.go || t === 1) { o.w = mix(o.from.w, o.to.w, t); o.u = mix(o.from.u, o.to.u, t); o.i = mix(o.from.i, o.to.i, t); draw(o, t); if (t === 1) o.old = null; } drawKey(k1, k2, t); };
    if (still.matches || !ms) return step(1);
    const t0 = performance.now(), tick = (n) => { const t = Math.min(1, Math.max(0, (n - t0) / ms)); step(t === 1 ? 1 : ease(t)); if (t < 1) frameId = requestAnimationFrame(tick); }; frameId = requestAnimationFrame(tick);
  }
  /** Papers and studies change places on the same drawing: every disc and band travels to its new size. */
  function turn_to(what) {
    const was = [...nodes.values()].map((n) => [n, n.d]), arcs = [...ropes.values()].map((o) => [o, o.arc]); take(what); dye(); strung(); for (const o of [...ropes.values()].sort((a, b) => (every.get(a.k) ?? 0) - (every.get(b.k) ?? 0))) back.append(o.g); rankPlaces(); rowsFor = null; sheetOf = ""; away = []; now = read(); tally(now.from, now.to); span_ = spanOf(now); refill(); head(); layout();
    for (const [n, d] of was) { n.d = d; put(n); } for (const [o, a] of arcs) { o.arc = a; if (o.bundle && !(now.link === o.k && o.n)) { o.bundle.remove(); o.bundle = null; o.u = 0; } }
  }
  let fetching = null; const bring = () => (fetching ??= gather(`${base}/trials`, (id) => Object.hasOwn(N0, id)).then((x) => (S = x))); /* a failure is asked for again */
  const dye = () => { for (const x of [host, layer()]) x.classList.toggle("studies", inTrials()); };
  function update(ms = 0) {
    land?.(); now = read(); if (now.what !== mode) { if (now.what === "studies" && !S) { bring().then(() => update(ms), (e) => { fetching = null; stuck("Clinical studies", { what: "papers" })(e); }); return; } turn_to(now.what); } if (span_ !== spanOf(now)) { tally(now.from, now.to); span_ = spanOf(now); refill(); for (const n of nodes.values()) n.r = sized(n.id); rowsFor = null; } listRows(); if (`${now.link}|${span_}` !== sheetOf && sheetOf) { sheetOf = ""; }
    head(); step_out(); goals(); label(); acts.changed(!state.isDefault()); svg.classList.toggle("opened", !!now.link); svg.classList.toggle("owning", now.own); run(ms); dress();
    quiet = true; const kept = document.activeElement?.closest?.(".place"), seen = kept?.matches(":focus-visible"), e = now.count ? [] : ends(now.link); // the two places of an open rope stand in front of it
    for (const n of nodes.values()) { const to = e.includes(n.id) ? front : discs; if (n.g.parentNode !== to) to.append(n.g); }
    if (kept && document.activeElement !== kept) kept.focus({ preventScroll: true, focusVisible: seen }); quiet = false;
    follow();
  }
  /** What waits for the papers: the list, the filtered strands, the paper that was chosen. */
  async function follow() {
    if (inTrials()) { if (now.list === "papers") { const k = now.link; try { await trialRows(); } catch (e) { return stuck("The studies", { list: "" })(e); } if (!inTrials() || now.link !== k || now.list !== "papers") return; } L.show(now.list, first); first = false; if (now.list === "papers") T_.works.choose(now.paper || null); return; }
    const want = now.list, asks = ASKS.some((a) => now[a].length), k = now.link; if (want !== "papers") L.show(want, first); first = false;
    if (want === "papers" || (asks && k)) { const had = sheetOf === `${k}|${span_}`; try { await load(); } catch (e) { return stuck("The papers", { list: "", question: [], setting: [], design: [] })(e); } if (now.link !== k) return; if (had) L.filter(now); L.works.choose(now.paper || null); if (now.list === "papers") L.show("papers", !had); if (asks || ropes.get(k)?.ready?.sign.split("|")[1]) { land?.(); head(); step_out(); label(); run(0); } }
    await lookUp();
  }
  const pickTopic = (x) => go({ topic: now.topic === x ? "" : x, list: "papers", paper: "", count: false });

  /* ---------- touching ---------- */
  /** The first place stays while the second changes. */
  function touchPlace(id) { roam = id; if (now.count) go({ paper: "", count: false }); if (!now.inst) pickInst(id); else if (id === now.inst) letGo(); else pickPartner(id === now.partner ? "" : id); }
  const touchPair = (k) => { if (now.link === k) return pickPartner(""); const [a, b] = ends(k); if (b === now.inst) pickPartner(a); else if (a === now.inst) pickPartner(b); else go({ institution: a, partner: b, link: "", vs: "", paper: "", count: false, list: now.list ? (now.list === "units" ? "partners" : now.list) : "" }); };
  const nothing = () => letGo();

  function pick(x, y, coarse) {
    let best = null, d = 1e9;
    for (const n of nodes.values()) { if (n.hid) continue; const [X, Y] = pos(n.id), q = Math.hypot(x - X, y - Y) - n.r; if (q < (coarse ? 22 : n.r < 14 ? 13 : 9) && q < d) { d = q; best = { place: n.id }; } }
    if (best && (d < 4 || !coarse)) return best; if (strandOf([x, y])) return { inside: true };
    let r = null, m = coarse ? 13 : 6;
    for (const o of ropes.values()) {
      if (o.k === now.link || !o.to?.w || now.count || (now.inst && !now.link && o.a !== now.inst && o.b !== now.inst)) continue;
      const f = o.f, t = Math.max(0, Math.min(f.L, (x - f.a[0]) * f.d[0] + (y - f.a[1]) * f.d[1])), z = lies(f, t / f.L), q = Math.hypot(x - f.a[0] - t * f.d[0] + z * f.d[1], y - f.a[1] - t * f.d[1] - z * f.d[0]) - o.w / 2 - Math.min(2, o.w / 4);
      if (q < m) { m = q; r = { pair: o.k }; }
    }
    return best && (!r || d < m + 8) ? best : r;
  }
  /** The strand a pointer is on, by its name or by its line. */
  function strandOf(p) {
    const o = !now.count && now.link && ropes.get(now.link); if (!o || !o.n) return null; const m = open(o), b = m.box;
    if (Math.abs(p[0] - b.x) < b.flat / 2 + 6 && Math.abs(p[1] - b.y) < b.height / 2 + 6) return m.rows.find((r) => r.n && p[1] <= b.y + r.y + r.band / 2 + 4)?.s ?? null;
    let best = null, d = 8; for (const r of m.rows) if (r.n) for (const x of (r.dots ??= dots(r.way))) { const q = Math.hypot(x[0] - p[0], x[1] - p[1]) - r.draw / 2; if (q < d) { d = q; best = r.s; } } return best;
  }
  /** A strand being touched is read out in the answer, and the others step back. A chosen one stays so. */
  function part(x) { x ??= null; if (subject === x) return; subject = x; if (now.link && !now.count) head(); dress(); }
  function dress() { const x = subject || now.topic || null; above.classList.toggle("parted", !!x); for (const n of above.querySelectorAll("[data-subject]")) n.classList.toggle("on", n.dataset.subject === x); for (const n of above.querySelectorAll("[data-topic]")) { n.classList.toggle("on", n.dataset.topic === x); n.setAttribute("aria-pressed", String(n.dataset.topic === now.topic)); } }
  const same = (a, b) => a?.pair === b?.pair && a?.place === b?.place;
  function peek(next) { if (next?.inside) next = null; if (same(hover, next)) return; hover = next; (now.list === "pairs" || now.list === "partners") && L.at(now.list).point(!next ? null : now.list === "pairs" ? next.pair ?? null : next.place ?? ends(next.pair).find((x) => x !== now.inst) ?? null); head(); goals(); label(); run(240); if (next?.place && last && !down && loose.classList.contains("out")) dangle(next.place, last); }
  const point = (e) => { const r = svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  /** A loose rope end looks out of a place on the side the pointer is on. */
  function dangle(id, p) { loose.classList.toggle("out", !!id); if (!id) return; const [x, y] = pos(id), r = radius(id), l = nodes.get(id).label, b = r < 20 && hover && !l.classList.contains("off") ? l.getBBox() : null, a = b ? Math.atan2(y - b.y - b.height / 2, x - b.x - b.width / 2) : Math.atan2(p[1] - y, p[0] - x); loose.setAttribute("transform", `translate(${x + Math.cos(a) * r} ${y + Math.sin(a) * r}) rotate(${a * 180 / Math.PI})`); }
  let down = null, homing = 0, idle = 0, last = null, rest = null;
  svg.addEventListener("pointerdown", (e) => { if (e.button || (down?.touch && down.id !== e.pointerId)) return; cancelAnimationFrame(homing); pull.style.strokeWidth = "0px"; const p = point(e), hit = pick(...(last = p), e.pointerType !== "mouse"); down = { p, hit, id: e.pointerId, moved: false, touch: e.pointerType !== "mouse" }; if (hit?.place) svg.setPointerCapture(e.pointerId); });
  svg.addEventListener("pointermove", (e) => {
    const p = point(e); if (down && !down.touch && !e.buttons) drop(true); // let go outside the window
    if (down && down.id === e.pointerId) {
      if (!down.moved && Math.hypot(p[0] - down.p[0], p[1] - down.p[1]) > 7) { down.moved = true; clearTimeout(idle); if (down.hit?.place) { svg.classList.add("pulling"); down.from = down.hit.place; } }
      if (down.from) tug(p); return;
    }
    if (e.pointerType !== "mouse") return;
    const hit = pick(...p); dangle(hit?.place, p); svg.style.cursor = hit && !hit.inside ? "pointer" : "";
    last = p; if (rest) { if (Math.hypot(p[0] - rest[0], p[1] - rest[1]) < 4) return; rest = null; } // a pointer left lying after a choice is not pointing
    part(hit?.inside ? strandOf(p) : null); clearTimeout(idle); idle = setTimeout(() => peek(hit), hover ? 30 : 60);
  });
  svg.addEventListener("pointerleave", (e) => { if (e.pointerType !== "mouse") return; clearTimeout(idle); if (!down) { dangle(null); peek(null); part(null); } });
  /* Pull a rope from one place to another. It hangs a little until it reaches one, then draws tight at its true width. */
  let sag = 0;
  function line(x, y, X, Y, slack) { const L = Math.hypot(X - x, Y - y); pull.setAttribute("d", `M${x} ${y}Q${(x + X) / 2} ${(y + Y) / 2 + slack * Math.min(90, L * .22)} ${X} ${Y}`); down && (down.tip = [X, Y]); return Math.atan2(Y - ((y + Y) / 2 + slack * Math.min(90, L * .22)), X - (x + X) / 2); }
  function tug(p) {
    const a = down.from, hit = pick(...p, true)?.place, to = hit && hit !== a ? hit : null, own = to && !inTrials() && OWN[key(a, to)], q = to && pairs.get(key(a, to)), [x, y] = pos(a), [X, Y] = to ? pos(to) : p;
    sag = still.matches ? 0 : to ? 0 : 1; const turn = line(x, y, X, Y, sag); loose.setAttribute("transform", `translate(${X} ${Y}) rotate(${turn * 180 / Math.PI})`); loose.classList.toggle("out", !to);
    pull.style.strokeWidth = `${to ? (q ? Math.max(2, now.by === "size" && q.n < WEIGH ? 2 : width(q)) : 0) : 4}px`; pull.classList.toggle("met", !!to && !own);
    if (down.to !== to || !down.tugged) { down.to = to; down.tugged = true; for (const n of nodes.values()) n.g.classList.toggle("end", n.id === a || n.id === to), n.label.classList.toggle("end", n.id === a || n.id === to); peek(to ? { pair: key(a, to) } : { place: a }); }
  }
  function drop(cancel) {
    const d = down; down = null; svg.classList.remove("pulling"); pull.classList.remove("met"); if (!d) return;
    if (d.from) {
      loose.classList.remove("out"); if (d.to && !cancel) { pull.style.strokeWidth = "0px"; { if (now.inst === d.from) return pickPartner(d.to); return go({ institution: d.from, partner: d.to, link: "", vs: "", scope: "", paper: "", count: false }); } }
      const [x, y] = pos(d.from), [X, Y] = d.tip, t0 = performance.now(); peek(null);
      const home = (n) => { const t = still.matches ? 1 : ease(Math.min(1, Math.max(0, (n - t0) / 240))); line(x, y, mix(X, x, t), mix(Y, y, t), sag); if (t < 1) homing = requestAnimationFrame(home); else pull.style.strokeWidth = "0px"; }; home(t0); return;
    }
    if (cancel || d.moved) return;
    if (d.hit?.place) { nodes.get(d.hit.place).g.focus({ preventScroll: true, focusVisible: false }); touchPlace(d.hit.place); } else if (d.hit?.pair) touchPair(d.hit.pair); else if (d.hit?.inside) { const x = strandOf(d.p); if (x) pickTopic(x); } else nothing();
  }
  for (const [type, cancel] of [["pointerup", false], ["pointercancel", true]]) svg.addEventListener(type, (e) => { if (!down || down.id === e.pointerId) drop(cancel); });

  /* The arrows walk from place to place, Enter takes hold, Enter on a second place opens the rope between them. */
  svg.addEventListener("keydown", (e) => {
    const row = document.activeElement?.closest?.(".row"); if (row) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); const x = row.dataset.topic; pickTopic(x); } else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const r = [...above.querySelectorAll(".row[tabindex]")]; r[(r.indexOf(row) + (e.key === "ArrowDown" ? 1 : r.length - 1)) % r.length].focus(); } return; }
    const id = document.activeElement?.dataset?.place; if (!id) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); touchPlace(id); return; }
    const way = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key]; if (!way) return; e.preventDefault();
    const [x, y] = pos(id); let best = null, d = 1e9;
    for (const n of nodes.values()) { if (n.hid) continue; const [X, Y] = pos(n.id), a = (X - x) * way[0] + (Y - y) * way[1], b = Math.abs((X - x) * way[1]) + Math.abs((Y - y) * way[0]); if (n.id === id || a <= 0 || b > a * 1.6) continue; const c = a + b * 1.8; if (c < d) { d = c; best = n; } }
    if (best) { nodes.get(id).g.tabIndex = -1; best.g.tabIndex = 0; best.g.focus({ preventScroll: true }); }
  });
  /** Escape is for this drawing when the keyboard is in it, or nowhere while it is in view. */
  const mine = () => { const a = document.activeElement, b = host.getBoundingClientRect(); return host.contains(a) || layer().contains(a) || ((!a || a === document.body) && b.top < innerHeight * .6 && b.bottom > innerHeight * .4); };
  addEventListener("keydown", (e) => { if (e.key !== "Escape" || e.defaultPrevented || !mine()) return; if (down) return drop(true); if (read().list) return state.set({ list: "", paper: "" }, { replace: true }); nothing(); });

  /* ---------- go ---------- */
  if (host.dataset.partner && !state.asked() && held(host.dataset.partner)) state.set({ institution: host.dataset.partner }, { replace: true });
  if (state.value.what === "studies") { await bring(); take("studies"); strung(); rankPlaces(); dye(); now = read(); tally(now.from, now.to); refill(); }
  mend(state, () => { const { what, inst, partner, vs, by, own, topic, question, setting, design, list, paper, count, from, to, show } = read(); return { what, ...spanSet(from, to), show, institution: inst, partner, vs, by, scope: own ? "own" : "", topic, question, setting, design, list, paper, count, link: "" }; });
  state.subscribe(() => { trouble = ""; hover = null; loose.classList.remove("out"); clearTimeout(idle); rest = last; part(null); if (!document.querySelector(".asking, .yearly")) closeSheet(); update(); });
  const start = () => { svg.classList.add("still"); now = read(); drawKey(gauge, gauge, 1); head(); for (const o of ropes.values()) if (o.bundle) { o.bundle.remove(); o.bundle = null; } layout(); update(0); setTimeout(() => svg.classList.remove("still"), 120); };
  /** The list has come or gone beside the drawing: everything travels to where it now stands. */
  function make_room() {
    land?.(); if (first || still.matches) return start(); const was = Object.fromEntries([...nodes].map(([id, n]) => [id, [...n.p, n.d]])), bent = new Map([...ropes.values()].map((o) => [o, o.arc])), o = !now.count && ropes.get(now.link), ways = o?.bundle && [...nodes].every(([id, n]) => n.p === at[id]) ? o.ready.rows.map((r) => [r.s, r.way]) : null; start();
    const to = Object.fromEntries([...nodes].map(([id, n]) => [id, [...at[id], n.r]])), wayTo = o?.bundle ? o.ready.rows.map((r) => r.way) : null, t0 = performance.now(); cancelAnimationFrame(glideId); svg.classList.add("still"); names.style.opacity = "0";
    const set = (t) => { for (const [id, n] of nodes) { const a = was[id], b = to[id]; n.p = t === 1 ? at[id] : [mix(a[0], b[0], t), mix(a[1], b[1], t)]; n.d = mix(a[2], b[2], t); } for (const [o, b] of bent) o.arc = mix(b, o.bow, t); stand(); if (wayTo && o.bundle && ways) { o.ready.rows.forEach((r, i) => { const w = ways.find(([x]) => x === r.s)?.[1]; r.way = w && t < 1 ? blend(w, wayTo[i], t) : wayTo[i]; for (const x of [o.paths[i], o.insides[i], o.lits[i]]) x?.setAttribute("d", path(r.way)); }); o.ready.text.style.opacity = Math.max(0, (t - .88) / .12); } else if (o?.bundle) o.bundle.style.opacity = t < 1 ? Math.max(0, (t - .7) / .3) : ""; names.style.opacity = Math.max(0, (t - .88) / .12); };
    const tick = (n) => { const t = Math.min(1, Math.max(0, (n - t0) / 450)); set(t === 1 ? 1 : ease(t)); if (t < 1) glideId = requestAnimationFrame(tick); else land(); }; land = () => { cancelAnimationFrame(glideId); land = null; set(1); names.style.opacity = ""; svg.classList.remove("still"); }; set(0); glideId = requestAnimationFrame(tick);
  }
  if (now.inst && nodes.has(now.inst)) roam = now.inst; host.append(main); start(); drawKey(keyGoal(), keyGoal(), 1);
  let win = `${innerWidth}|${innerHeight}`; const fit = () => { const wide_ = document.body.clientWidth; if (wide_ < 120 || (wide_ === W && tall() === H)) return; const w = `${innerWidth}|${innerHeight}`; if (w === win && Math.abs(wide_ - W) > 100) make_room(); else start(); win = w; };
  new ResizeObserver(fit).observe(document.body); addEventListener("resize", fit);
  ready(main, state); host.after(caveat);
}
begin().catch((e) => fail(main, e));
