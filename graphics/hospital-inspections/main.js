import { q, createState, ready, fail, announce, h } from "../shared/page.js";
import { corner, openSheet, find as finder, closeSheet, link, mend } from "../shared/corner.js";
import { answer, say, who, figure, list, key, gap, download, copyId } from "../shared/evidence.js";
import { find, plain, short as said_, former, sortKey, entity, normal, rollup } from "../shared/names.js";
import { SUBJECTS, subject, ruleName } from "./rules.js";
import { layout, tile, HOLLOW, BLUE, RUST, FIRST, LAST, OUTCOMES } from "./layout.js";

const curl = (t) => t.replaceAll("'", "’"), short = (p) => curl(said_(p)), full = (p) => curl(plain(p));
const $ = (s) => document.querySelector(s), stage = $("#stage"), wall = $("#wall"), air = $("#air"), labels = $("#labels"), sheet = $("#sheet"), cursor = $("#cursor"), keyBox = $("#key"), said = $("#said"), root = document.documentElement;
const g = wall.getContext("2d"), a = air.getContext("2d"), calm = matchMedia("(prefers-reduced-motion: reduce)");
const MOVE = 560, SETTLE = 240, GATHER = 760, STAGGER = 26, FILE = "https://qcor.cms.gov/Hospital_2567_Reports";
const WAYS = ["year", "hospital", "subject"];
const MONTHS = "January February March April May June July August September October November December".split(" ");
const day = (d) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8)}, ${d.slice(0, 4)}`, brief = (d) => figure(d, "date");
const INSPECTIONS = ["inspection", "inspections"], CITATIONS = ["citation", "citations"], HOSPITALS = ["hospital", "hospitals"], count = (n) => n.toLocaleString("en-US");
/** Moss-Magee stays in one piece at the end of a line. */
const whole = (name) => name.split(" ").flatMap((w, i) => [i ? " " : "", w.includes("-") ? h("span", { class: "whole" }, w) : w]);

/* cubic-bezier(.3, 0, .1, 1), the same curve the words use */
const ease = (t) => { if (t >= 1) return 1; let lo = 0, hi = 1, x = t; for (let i = 0; i < 16; i++) { x = (lo + hi) / 2; (.9 * (1 - x) ** 2 * x + .3 * (1 - x) * x * x + x ** 3 < t) ? (lo = x) : (hi = x); } return 3 * (1 - x) * x * x + x ** 3; };
const mix = (p, r, t) => p + (r - p) * t;

let V, M, G, T, U, PLACES, SYSTEMS, FACILITY, state, drawn, aim = null, trial = null, arriving = false, now, from, t0 = 0, dur = 0, raf = 0, hover = null, C, H0 = 0;
const live = new Map();
/** An inspection without a published rule: what the outcome record says of it. A finding with no rule named is not "nothing cited"; an outcome that is missing, or that says cited where the only tag is an opening comment, is neither. */
const OUT = { none: { word: "Nothing cited", list: "none cited", snug: "0 of 0" }, found: { word: "Finding, no rule named", list: "no rule named", snug: "no rule" }, unclear: { word: "Outcome unclear", list: "unclear", snug: "unclear" } };
const outcome = (o, b) => (o === "no deficiencies" ? "none" : o === "deficiencies cited" && /^opening comment/.test(b) ? "found" : "unclear"), noRule = (v) => OUT[v.out];

/* ---------- data ---------- */
async function load() {
  const [rows, titles] = await Promise.all([q("visits"), q("rules")]), title = new Map(titles.map((r) => [r.code, r.name]));
  const rules = new Map(), kind = (t) => (/^Complaint/.test(t) ? "Complaint" : "Routine");
  V = rows.map((r, i) => {
    const place = find(r.h); if (!place) throw new Error(`no name for ${r.h}`);
    const cites = (r.c ? r.c.split(";") : []).map((x) => { const [code, level] = x.split("|"), s = subject(code), name = ruleName(code, title.get(code)), k = `${s}/${name}`; if (!rules.has(k)) rules.set(k, { key: k, s, name, code, codes: new Set(), n: 0 }); const u = rules.get(k); u.codes.add(code); u.n++; return { code, title: title.get(code), rule: u, serious: level === "C", level }; });
    return { i, id: r.id, d: r.d, y: +r.d.slice(0, 4), place, name: full(place), short: short(place), kind: kind(r.t), type: r.t, ccn: r.h.split(":")[1], as: r.a, city: r.w, transplant: !!r.p, cites, out: cites.length ? "" : outcome(r.o, r.b), basis: r.o === "deficiencies cited" ? (r.b?.startsWith("opening") ? "The opening comment states a finding" : "Recorded as cited, but its only tag is an opening comment") : "No outcome in the record" };
  });
  M = [];
  for (const v of V) { v.marks = []; const all = v.cites.length ? v.cites : [null]; for (const c of all) { const m = { i: M.length, v, c }; M.push(m); v.marks.push(m); } }
  U = new Map(V.flatMap((v) => v.cites.map((c) => [c.code, c.rule]))); // rules with one name are one rule, found by any of their numbers
  PLACES = [...new Set(V.map((v) => v.place))];
  FACILITY = new Map(); for (const v of V) if (!v.transplant || !FACILITY.has(v.place)) FACILITY.set(v.place, v.ccn);
  const under = new Map(); for (const p of PLACES) { const s = rollup(p, "ownership"); (under.get(s) ?? under.set(s, []).get(s)).push(p); } SYSTEMS = new Map([...under].filter(([, l]) => l.length > 1).sort((p, r) => full(p[0]).localeCompare(full(r[0]))));
}

/* ---------- what is chosen ---------- */
/* While the list of choices is open, whatever is pointed at is tried on the wall. */
const way = () => state.value.by || "hospital", facility = (p) => `facility:${FACILITY.get(p)}`;
const chosen = () => trial ?? state.value.mark, single = () => (trial ? null : U.get(state.value.rule) ?? null), only = () => state.value.how === "only";
const is = (m, k, u) => !!m.c && (u ? m.c.rule === u : k === "serious" ? m.c.serious : m.c.rule.s === k), hit = (m) => is(m, chosen(), single()), has = (v) => v.marks.some(hit), grave = (v) => v.cites.some((c) => c.serious);
const visit = () => V.find((v) => v.id === state.value.visit) ?? null, place = () => (state.value.hospital ? find(state.value.hospital) : null), system = () => SYSTEMS.get(state.value.system) ?? null;
const span = () => { const [p, r] = state.value.year.split("-").map(Number); return p ? [p, r || p] : null; }, inYears = (v) => { const y = span(); return !y || (v.y >= y[0] && v.y <= y[1]); };
const within = (v) => { const s = system(); return !s || s.includes(v.place); };
/** Everything the system and the years leave, before highlighting; and the part of it that is counted now. */
const scope = () => V.filter((v) => within(v) && inYears(v)), counted = () => (only() ? scope().filter(has) : scope());
/* By year the other years stay, drawn back; elsewhere they leave. */
const shownNow = () => V.filter((v) => within(v) && (way() === "year" || inYears(v)) && (!only() || has(v)));
const name = (k = chosen(), u = single()) => u?.name ?? (k === "serious" ? "Serious citations" : SUBJECTS[k]);
const withIt = () => (!single() && chosen() === "serious" ? "with a serious citation" : `cited for ${name()}`);
const when = () => { const y = span(); return !y ? "2010 to 2026" : y[0] === y[1] ? String(y[0]) : `${y[0]} to ${y[1]}`; };
const reach = (l) => { const p = l[0].y, r = l.at(-1).y; return p === r ? String(p) : `${p} to ${r}`; };
const tally = (k = chosen(), u = single(), l = counted()) => l.reduce((n, v) => n + v.marks.filter((m) => is(m, k, u)).length, 0);
/** The same facts wherever an inspection is pointed at, touched or reached by a key. */
const matching = (v) => { const n = v.marks.filter(hit).length, all = v.cites.length; if (!all) return noRule(v).word; return `${figure(all, CITATIONS)}, ${n || "none"} ${chosen() === "serious" && !single() ? "serious" : `for ${name()}`}`; };
const site = (v) => (v.transplant ? "Transplant program" : v.city);

/* ---------- the list and the corner ---------- */
const cites = (v) => h("ol", { class: "codes" }, v.cites.map((c) => h("li", { class: hit({ c }) ? "hit" : "" }, h("b", {}, c.code), ` ${c.rule.name}${c.serious ? ", serious" : ""}`)));
/* Beside the drawing there is no room for a column of counts, so the type carries them. */
const snug = () => root.classList.contains("k-beside") && !document.querySelector(".ev-list.is-full");
const table = list({
  name: "Inspections", things: INSPECTIONS, needs: 860, sort: ["date", "down"],
  columns: [
    { id: "name", head: "Hospital", value: (v) => v.name, show: (_, v) => (v.transplant ? `${v.short}, transplant program` : v.short) },
    { id: "date", head: "Date", unit: "date", value: (v) => v.d, means: "date of the inspection" },
    { id: "kind", head: "Type", get of() { return snug() ? "matching of all citations" : undefined; }, value: (v) => v.kind, show: (k, v) => (snug() ? `${k}, ${v.cites.length ? `${v.marks.filter(hit).length} of ${v.cites.length}` : noRule(v).snug}` : k) },
    { id: "hits", head: "Matching", of: "of all citations", value: (v) => v.marks.filter(hit).length, show: (n, v) => (v.cites.length ? `${n} of ${v.cites.length}` : noRule(v).list) }, { id: "site", head: "Site", value: site },
  ],
  search: (v) => [v.id, v.name, v.as, v.city, ...aliases(v.place), v.out ? noRule(v).word : "", ...v.cites.flatMap((c) => [c.code, c.rule.name, SUBJECTS[c.rule.s]])],
  record: (v) => ({ ids: [["Inspection", v.id], ["Medicare number", v.ccn]], facts: [["Hospital", v.name], ["Reported as", v.as], ["City", v.city], ...(v.out ? [["Outcome", noRule(v).word]] : []), ...(v.out && v.out !== "none" ? [["Basis", v.basis]] : [])], more: v.cites.length ? cites(v) : null, links: [["All of Medicare’s inspection reports", FILE]] }),
  where: (id) => { const v = V.find((x) => x.id === id), b = T.box?.[v.i] ?? T.marks[v.marks[0].i], r = wall.getBoundingClientRect(); return b && { top: r.top + b.y, bottom: r.top + b.y + b.h }; },
  onroom: () => { const s = snug(); if (s !== snug.was) { snug.was = s; tell(); } },
  onchoose: (id) => { const v = V.find((x) => x.id === id); state.set(v ? opens(v) : { visit: "" }); },
  onpoint: (id) => { const v = V.find((x) => x.id === id); look(v && { v, m: v.marks.find((m) => m.c) ?? v.marks[0] }); },
});
const acts = corner({ list: table, reset: () => { closeMenu(); const list = state.value.list; state.set({ by: "", mark: "serious", how: "", rule: "", hospital: "", system: "", year: "", visit: "", step: "", open: "", list }); },
  source: () => ({ cite: cite(),
    from: [[link("Hospital survey events and published Form CMS-2567 tags", FILE), ", Centers for Medicare & Medicaid Services. January 13, 2010 to September 2, 2026, Commons data of December 24, 2026."], "80 hospitals in Philadelphia, Bucks, Chester, Delaware and Montgomery counties, Pennsylvania, and Burlington, Camden, Gloucester and Mercer counties, New Jersey."],
    counted: ["One inspection is one survey event in Medicare’s file. A citation is one rule found not met.", `Outcomes are read by The Valley Desk from Medicare’s opening comments and tags. ${count(V.filter((v) => v.out === "found").length)} inspections state a finding but name no rule, so how serious it was is not known. ${count(V.filter((v) => v.out === "unclear").length)} have an outcome record that is empty, or that says cited where the only tag is an opening comment.`, "Serious means condition-level: a whole set of Medicare requirements was not met.", "The file has no inspection without a citation before 2012, so earlier totals are at least that many, and shares are taken from 2012 on.", "A hospital and its transplant program are inspected separately and counted together here. Systems are the owners today, or the last ones."],
    marks: ["By year, a square’s area is its number of citations.", "The file gives no address for a single report."] }),
  download: () => { const vs = listed().rows, y = span();
    download({ file: "hospital-inspections", what: "Citations made in hospital inspections, one row for each citation, and one for each inspection with no rule named", shown: `${figure(vs.reduce((n, v) => n + v.marks.length, 0), ["row", "rows"])}, ${figure(vs.length, INSPECTIONS)}`,
      choices: { Hospital: place() ? full(place()) : system() ? `${full(state.value.system)}, ${system().length} hospitals` : "All 80 hospitals", Years: when(), Highlighted: name(), Shown: only() ? "Only inspections with a highlighted citation" : "All inspections", Address: location.href },
      dates: y ? `${y[0]} to ${y[1]}` : "January 13, 2010 to September 2, 2026", definitions: ["Inspection: one survey event in Medicare’s file", "Citation: one rule found not met", "Serious: condition-level, a whole set of Medicare requirements not met", "Hospital: a hospital together with its transplant program; the Medicare number tells them apart", "Outcome: read by The Valley Desk from Medicare's opening comments and tags. Finding, no rule named: the comment states a finding and no rule is published. Outcome unclear: the outcome record is empty, or says cited where the only tag is an opening comment", "Before 2012 the file has no inspection without a citation, so inspections that cited nothing are unknown for 2010 and 2011, not zero", "Medicare gives the inspectors’ written findings for 416 of the 735 inspections; they are not in this copy. No inspection has an address of its own"],
      source: ["Centers for Medicare & Medicaid Services, Form CMS-2567 hospital survey events", FILE], rows: vs.flatMap((v) => v.marks),
      columns: [["Hospital", (m) => m.v.name], ["Medicare number", (m) => m.v.ccn], ["Name as reported", (m) => m.v.as], ["City", (m) => m.v.city], ["Inspection", (m) => m.v.id], ["Date", (m) => m.v.d], ["Type as reported", (m) => m.v.type], ["Outcome", (m) => (m.c ? "Cited" : noRule(m.v).word)], ["Rule number", (m) => m.c?.code ?? none(m)], ["Rule", (m) => m.c?.rule.name ?? none(m)], ["Title as published", (m) => (m.c ? m.c.title ?? gap("unreported", "no title published") : none(m))], ["Subject", (m) => (m.c ? SUBJECTS[m.c.rule.s] : none(m))], ["Level", (m) => (m.c ? { C: "Condition", S: "Standard", E: "Element" }[m.c.level] : none(m))], ["Highlighted", (m) => (m.c ? (hit(m) ? "yes" : "no") : none(m))]].map(([head, value], i) => ({ id: String(i), head, value })) }); } }); stage.append(acts.el);
const none = (m) => gap(m.v.out === "none" ? "na" : "unreported", noRule(m.v).word.toLowerCase());
acts.source.addEventListener("click", () => closeMenu(), true);
const listed = () => { const all = counted(), p = place(); return { rows: p ? all.filter((v) => v.place === p) : all, total: all.length, p }; };
function tell() {
  const { rows, total, p } = listed(), bits = [p && short(p), only() && `inspections ${withIt()}`].filter(Boolean);
  table.set({ rows, total: p || only() ? scope().length : total, chosen: state.value.visit && rows.some((v) => v.id === state.value.visit) ? state.value.visit : null, lit: only() ? null : { says: `inspections ${withIt()}`, has },
    only: bits.length ? { says: bits.join(", "), clear: () => state.set({ hospital: "", visit: "", how: "" }) } : null });
}
const openList = () => { if (!table.isOpen) table.open(acts.list); };

/* ---------- drawing ---------- */
function colors() {
  const probe = h("i", { style: "transition: none !important" }), c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); stage.append(probe); C = {};
  for (const [k, v] of Object.entries({ blue: "--map-2", deep: "--viz-1", rust: "--viz-2", ink: "--text", field: "--field", paper: "--paper", line: "--line" })) { probe.style.color = `var(${v})`; c.clearRect(0, 0, 1, 1); c.fillStyle = getComputedStyle(probe).color; c.fillRect(0, 0, 1, 1); C[k] = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); }
  probe.remove(); C.ramp = Array.from({ length: 17 }, (_, i) => `rgb(${C.blue.map((b, j) => Math.round(mix(b, C.rust[j], i / 16)))})`);
  C.css = (k) => `rgb(${C[k]})`;
}
/* An opened inspection keeps its own fill and gains an ink edge: an empty square means nothing cited. */
const opened = () => { const v = visit(); return v && sheet.kind === "visit" && !sheet.hidden && now[v.marks[0].i].w ? v : null; };

function draw() {
  const k = G.dpr; g.setTransform(k, 0, 0, k, 0, 0); g.clearRect(0, 0, G.W, G.H);
  const open = opened(), rest = raf === 0;
  if (T.unknown) hatch(T.unknown, rest || from?.by === T.by ? 1 : Math.min(1, (performance.now() - t0) / dur));
  const some = recede(), pale = (m) => { if (some) g.globalAlpha = depth[m.v.i]; };
  for (const pass of [0, 1]) {
    let last = -1;
    for (let i = 0; i < M.length; i++) {
      const p = now[i]; if (!p.w || p.c === HOLLOW || (p.r > .5 ? 1 : 0) !== pass) continue;
      const c = Math.round(p.r * 16); if (c !== last) g.fillStyle = C.ramp[last = c]; pale(M[i]);
      g.fillRect(p.x, p.y, p.w, p.h);
    }
  }
  for (const out of OUTCOMES) { const { ink, line, dash } = pen(out), o = line / 2; g.strokeStyle = C.css(ink); g.lineWidth = line; g.setLineDash(dash);
    for (const near of some ? new Set(depth) : [1]) { g.globalAlpha = near; g.beginPath(); for (let i = 0; i < M.length; i++) { const p = now[i]; if (p.c === HOLLOW && M[i].v.out === out && p.w > 1.2 && p.h > 1.2 && (!some || depth[M[i].v.i] === near)) g.rect(p.x + o, p.y + o, p.w - line, p.h - line); } g.stroke(); } }
  g.setLineDash([]);
  g.globalAlpha = 1; if (T.by === "year" && !arriving) figures(rest || from?.by === "year" ? 1 : Math.max(0, Math.min(1, ((performance.now() - t0) / dur - .7) / .3)));
  edges(open, rest);
}
/* No area where no rule is published: a thin outline for nothing cited, a heavy blue one for a finding without a rule, a broken one for an outcome that is unclear. */
const PEN = { none: { ink: "field", line: 1, dash: [] }, found: { ink: "deep", line: 2, dash: [] }, unclear: { ink: "ink", line: 1, dash: [2, 2] } }, pen = (out) => PEN[out];
/* The hospital or the years in question come forward at once; the others draw back, and return, a little after. */
const BACK = .3; let depth = null, depthAt = 0, depthRaf = 0;
const front = () => { const y = T.by === "year" && span(), p = T.by === "hospital" && (aim || hover?.v) ? aim ?? new Set([hover.v.place]) : visit() || place() ? new Set([visit()?.place ?? place()]) : null; return y || p ? (v) => (!y || inYears(v)) && (!p || p.has(v.place)) : null; };
function recede() {
  const to = front(), t = performance.now(), first = !depth, step = calm.matches || first ? 1 : depthRaf ? (t - depthAt) / 260 : 0; let some = false, more = false; depthAt = t; depth ??= V.map(() => 1);
  for (const v of drawn) { const want = !to || to(v) ? 1 : BACK, was = depth[v.i], d = to && want === 1 ? 1 : want > was ? Math.min(want, was + step) : Math.max(want, was - step); depth[v.i] = d; some ||= d < 1; more ||= d !== want; }
  cancelAnimationFrame(depthRaf); depthRaf = more ? requestAnimationFrame(() => { if (raf) { depthAt = performance.now(); recede(); } else draw(); }) : 0; return some;
}
/* The largest square says how many citations it is, where the words fit: the measure for all the others. */
function figures(alpha) {
  const v = T.figure, b = v && T.box[v.i]; if (!alpha || !b || hover?.v === v || b.w < textWidth("citations", 12, 600) + 2) return; g.textAlign = "center"; g.textBaseline = "alphabetic";
  const part = v.marks.filter(hit).length / v.marks.length; if (part > .4 && part < .8) return; // the words would lie across two colors
  g.globalAlpha = alpha * (depth[v.i] < 1 ? .5 : 1); g.fillStyle = C.css(part > .5 ? "paper" : "ink"); const x = b.x + b.w / 2, y = b.y + b.h * .42;
  g.font = '600 16px "IBM Plex Sans", sans-serif'; g.fillText(v.cites.length, x, y); g.font = '600 12px "IBM Plex Sans", sans-serif'; g.fillText("citations", x, y + 13); g.globalAlpha = 1;
}
/* No clean inspection before 2012 is in the file: ground that is not known, not ground that is empty. */
function hatch(u, alpha) {
  g.save(); g.globalAlpha = alpha; g.beginPath(); g.rect(u.x, u.y, u.w, u.h); g.clip(); g.strokeStyle = C.css("field"); g.lineWidth = 1; g.beginPath();
  for (let d = -u.h; d < u.w; d += 6) { g.moveTo(u.x + d, u.y + u.h); g.lineTo(u.x + d + u.h, u.y); } g.stroke(); g.restore();
}
/* Ink edges: the open inspection, and whatever is being pointed at. A square that is pointed at shows the citations it is made of. */
function edges(open, rest) {
  g.strokeStyle = C.css("ink"); const rim = (b, o, w) => { g.lineWidth = w; g.strokeRect(b.x - o, b.y - o, b.w + 2 * o, b.h + 2 * o); };
  if (open) { const v = visit(); if (T.box) rim(around(v), 1, 2); else for (const m of v.marks) if (m.c && now[m.i].w) rim(now[m.i], .25, 1.5); }
  if (hover && rest) {
    if (hover.rule) { g.fillStyle = C.css("ink"); for (const m of M) if (m.c?.rule === hover.rule && now[m.i].w) { const p = now[m.i]; g.fillRect(p.x, p.y, p.w, p.h); } }
    else if (T.box?.[hover.v.i]) {
      const b = T.box[hover.v.i], n = hover.v.cites.length;
      if (T.by === "year" && n > 1) { g.fillStyle = C.css("paper"); g.fillRect(b.x, b.y, b.w, b.h); const k = hover.v.marks.filter(hit).length; tile(n).forEach(([a, u, w, hh], i) => { g.fillStyle = C.ramp[i < k ? 16 : 0]; g.fillRect(b.x + a * b.w + .5, b.y + (1 - u - hh) * b.h + .5, w * b.w - 1, hh * b.h - 1); }); }
      rim(b, n || T.by === "hospital" ? 1 : 2, 2);
    }
  }
}
const around = (v) => { let x = 1e9, y = 1e9, X = -1e9, Y = -1e9; for (const m of v.marks) { const p = now[m.i]; x = Math.min(x, p.x); y = Math.min(y, p.y); X = Math.max(X, p.x + p.w); Y = Math.max(Y, p.y + p.h); } return { x, y, w: X - x, h: Y - y }; };

function frame(t) {
  const u = Math.min(1, (t - t0) / dur), e = ease(u);
  if (u >= 1) { now = T.marks; raf = 0; arriving = false; }
  else { now = T.marks.map((b, i) => { const p = from[i]; return { x: mix(p.x, b.x, e), y: mix(p.y, b.y, e), w: mix(p.w, b.w, e), h: mix(p.h, b.h, e), r: mix(p.r, b.r, e), c: b.c }; }); raf = requestAnimationFrame(frame); }
  draw(); seat();
}
function go(ms, was) {
  cancelAnimationFrame(raf); raf = 0;
  if (!now || !ms || calm.matches) { now = T.marks; draw(); seat(); return; }
  from = now; from.by = was ?? T.by; t0 = performance.now(); dur = ms; raf = requestAnimationFrame(frame);
}

/* Once, on opening the page. By hospital the inspections rise from the ground, each onto its hospital's stack. By year every inspection's citations stand apart, then close into its square. */
function gather() {
  if (calm.matches || way() === "subject" || visit() || place()) return 0;
  if (way() === "hospital") { const seen = T.marks.filter((p) => p.w), ground = Math.max(...seen.map((p) => p.y + p.h)); now = T.marks.map((p) => (G.phone ? { ...p, x: G.X0 } : { ...p, y: ground - p.h })); arriving = true; go(GATHER); return GATHER + 40; }
  now = T.marks.slice();
  for (const v of drawn) if (v.cites.length) {
    const o = T.box[v.i], all = [...v.marks].sort((p, r) => hit(r) - hit(p)); tile(all.length).forEach(([a, u, w, hh], i) => { const m = all[i], c = G.phone ? { x: u, y: a, w: hh, h: w } : { x: a, y: 1 - u - hh, w, h: hh };
      now[m.i] = { ...T.marks[m.i], x: o.x + (c.x + c.w * .22) * o.w, y: o.y + (c.y + c.h * .22) * o.h, w: c.w * o.w * .56, h: c.h * o.h * .56 }; });
  }
  arriving = true; go(GATHER); return GATHER + 40;
}

/* ---------- words on the picture ---------- */
function put(list, still) {
  const keep = new Set(); let last = null;
  for (const l of list) {
    keep.add(l.key); let e = live.get(l.key); const fresh = !e;
    if (fresh) { e = h("div"); live.set(l.key, e); if (last) last.after(e); else labels.prepend(e); e.style.opacity = 0; } // read and tabbed through in the order it is drawn
    last = e;
    e.className = `t ${l.cls ?? ""}${fresh || still ? " now" : ""}`;
    const sig = l.sig ?? l.text; if (e.sig !== sig) { e.sig = sig; e.replaceChildren(l.node ? l.node() : h("span", {}, String(l.text))); }
    l.after?.(e); e.style.transform = `translate(${l.x}px, ${l.y}px)`;
    if (still) { clearTimeout(e.wait); e.style.transition = "none"; e.style.opacity = l.dim ? 0 : 1; e.offsetWidth; e.style.transition = ""; }
    else if (fresh && calm.matches) e.style.opacity = l.dim ? 0 : 1; else if (fresh) { e.offsetWidth; const wait = l.quick || calm.matches || !raf ? 0 : 300; clearTimeout(e.wait); e.wait = setTimeout(() => { e.style.opacity = l.dim ? 0 : 1; }, wait); } else { clearTimeout(e.wait); e.style.opacity = l.dim ? 0 : 1; }
  }
  for (const [k, e] of live) if (!keep.has(k)) { live.delete(k); clearTimeout(e.wait); e.style.opacity = 0; e.inert = true; if (raf) setTimeout(() => e.remove(), 180); else e.remove(); }
}
function words(still = false) {
  const L = [], v = visit(), y = span(), totals = T.steps ? scope().reduce((m, x) => m.set(x.place, (m.get(x.place) ?? 0) + 1), new Map()) : null;
  if (T.unknown) L.push({ key: "unknown", cls: T.unknown.turn ? "turn" : "", x: Math.round(T.unknown.x + T.unknown.w / 2), y: Math.round(T.unknown.y + T.unknown.h / 2), sig: "unknown", node: () => h("span", { class: "ground" }, "Not in file") });
  for (const x of T.axis ?? []) L.push({ key: `y${x.year}`, cls: "", x: x.x, y: x.y, sig: "y", node: () => h("button", { type: "button", class: "name year", "data-year": x.year, "aria-pressed": "false", onclick: (e) => state.set({ year: e.currentTarget.ariaPressed === "true" ? "" : String(x.year) }) }, String(x.year)), after: (e) => { e.firstChild.ariaPressed = String(!!y && x.year >= y[0] && x.year <= y[1]); } });
  for (const x of T.tops ?? []) L.push({ key: `n${x.year}`, cls: "two", x: x.x, y: x.y, sig: `${x.n}${x.unit}`, node: () => h("span", { "data-total": x.year }, h("b", {}, count(x.n)), x.unit ? " citations" : "") });
  const held = aim?.values().next().value ?? hover?.v?.place ?? v?.place ?? place(); if (T.names) T.steps = T.names(held);
  for (const s of T.steps ?? []) L.push({ key: `s${s.place}`, cls: G.phone ? "" : "two", x: s.x, y: s.y, sig: "s", node: () => h("button", { type: "button", class: "name step", "data-place": s.place, onclick: () => state.set({ hospital: facility(s.place), visit: "" }) }, h("b", {}, s.short), " ", h("span", { class: "rust" }), h("span", {})), after: (e) => { const [, n, of] = e.firstChild.children; e.firstChild.classList.toggle("on", s.place === held); n.textContent = s.hits; const n_ = totals.get(s.place); of.textContent = ` of ${n_}${s.i || G.phone ? "" : n_ === 1 ? " inspection" : " inspections"}`; } });
  for (const s of T.towers ?? []) L.push({ key: `f${s.s}`, cls: s.cls, x: s.x, y: s.y, sig: `f${s.w}`, node: () => h("button", { type: "button", class: "name tower", "data-subject": s.s, style: s.w ? { width: `${s.w}px` } : {}, onclick: () => state.set({ mark: s.s, rule: "", open: "rules", visit: "", hospital: "" }) }, SUBJECTS[s.s]), after: (e) => { e.firstChild.classList.toggle("rust", s.s === (single()?.s ?? chosen())); } });
  const told = hover && !G.phone ? pointed() : []; said.classList.toggle("aside", told[0]?.key === "peek" || !!menu?.sky || !!menu?.over); L.push(...told); put(L, still);
}
/* What is under the pointer is named where it will open, in the sky. With something already open, it is named under the title. */
function pointed() {
  const r = hover.rule, v = hover.v; if (!r && v === visit()) return [];
  const facts = v ? [`${site(v)}. ${v.kind}`, matching(v)] : [];
  if (sheet.hidden) return [{ key: "peek", quick: true, cls: "now peek", x: T.sky.x, y: T.sky.y, sig: `${r?.key}${v?.id}`, node: () => h("div", { style: { width: `${T.sky.w}px` } }, r ? [h("p", { class: "head" }, `${r.name}, `, figure(tally("", r), CITATIONS)), h("p", {}, v.name), h("p", {}, `${day(v.d)}. ${v.kind}`)] : [h("p", { class: "head" }, whole(v.name)), h("p", {}, day(v.d)), ...facts.map((t) => h("p", {}, t))]) }];
  return [{ key: "aside", quick: true, cls: "two now aside", x: T.aside.x, y: T.aside.y, sig: `${r?.key}${v?.id}`, node: () => (r ? h("span", {}, h("b", {}, r.name), `, ${figure(tally("", r), CITATIONS)}`) : h("span", {}, h("b", {}, v.short), `, ${brief(v.d)}. ${v.kind}. ${matching(v)}`)) }];
}

/* The chosen word, what is done with it, and the key: what every mark is, in its own unit. */
const mark = (kind) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 14 14"); s.setAttribute("width", 14); s.setAttribute("height", 14);
  s.innerHTML = { rust: '<path class="hit" d="M0 0h14v14H0z"/>', blue: '<path d="M0 0h14v14H0z"/>', part: '<path d="M0 0h14v14H0z"/><path class="hit" d="M0 9h14v5H0z"/>', open: '<path class="none" d="M.5 .5h13v13H.5z"/>', tick: '<path class="tick" d="M3 2h2v10H3zM9 2h2v10H9z"/>', found: '<path class="found" d="M1 1h12v12H1z"/>', unclear: '<path class="unclear" d="M.5 .5h13v13H.5z"/>' }[kind]; return s; };
/* The first line is the act, on the mark it colors; the second names the other marks, each count in its own unit. */
function captions() {
  if (!$("#swatch").firstChild) $("#swatch").append(mark("rust"));
  const by = way(), all = scope(), vs = counted(), n = tally(), serious = chosen() === "serious" && !single(), cs = vs.reduce((s, v) => s + v.cites.length, 0), un = Object.fromEntries(OUTCOMES.map((o) => [o, vs.filter((v) => v.out === o).length])), clean = un.none + un.found + un.unclear, kept = vs.filter(has).length, any = only() || all.some(has), sys = system(), y = span();
  const where = place() ? (sys ? `at all ${sys.length} hospitals` : "at all 80 hospitals") : "";
  $("#mark").textContent = name(); $("#doing").textContent = only() ? (by === "subject" ? "Showing only" : "Showing only inspections with") : "Highlighting";
  $("#doing").hidden = !!place() && !only() && !G.phone && G.X1 - G.X0 < 1100; // the panel stands beside this line
  $("#across").textContent = any ? where || (only() ? "" : "across all inspections") : `none across ${figure(all.length, INSPECTIONS)}`;
  const b = $("#only"); b.hidden = !any; b.textContent = only() ? "Show all" : `Show matches only${where && ", all hospitals"}`;
  const rest = by === "subject" && only() ? 0 : cs - n, others = vs.length - clean - kept, items = [];
  if (by === "hospital") items.push(others && { id: "b", mark: mark("blue"), name: serious ? "Cited, none serious" : "Cited, other rules only", count: others, unit: INSPECTIONS });
  const blue = by !== "hospital" && rest && { id: "b", mark: mark("blue"), name: serious ? "Not serious" : "For other rules", count: rest, unit: CITATIONS };
  if (by === "year") items.push({ id: "c", mark: mark("part"), name: "Cited, sized by citations", count: vs.length - clean, unit: INSPECTIONS });
  const about = by === "hospital" ? "One square, one inspection" : by === "subject" ? "One square, one citation" : "";
  const rest_ = by === "subject" ? [] : ["none", "found", "unclear"].filter((o) => un[o]).map((o) => ({ o, name: o === "none" && (!y || y[0] < WHOLE) ? `${OUT.none.word} (from ${WHOLE})` : OUT[o].word, n: un[o] }));
  const sig = JSON.stringify([by, about, blue && blue.count, blue && blue.name, items.map((x) => x && [x.name, x.count]), rest_]), box = $("#marks"); if (box.sig !== sig) { box.sig = sig; $("#kinds").replaceChildren(...[about && h("span", {}, about), blue && h("span", { id: "rest" }, key({ items: [blue] }).el), items.some(Boolean) && key({ items: items.filter(Boolean) }).el].filter(Boolean)); const line = (l) => l.map((x) => h("li", {}, h("button", { type: "button", class: "ev-item", "data-out": x.o, "aria-label": `List the ${figure(x.n, INSPECTIONS)}: ${OUT[x.o].word}`, onclick: () => outList(x.o) }, h("span", { class: "ev-mark", "aria-hidden": "true" }, mark(x.o === "none" ? (by === "year" ? "tick" : "open") : x.o)), h("span", {}, x.name), h("span", { class: "ev-n" }, count(x.n))))); box.replaceChildren(...(rest_.length ? [h("div", { class: "ev-key" }, h("ul", {}, line(rest_)))] : [])); }
  said.hidden = !!kindNow(); const o = overall(); said.replaceChildren(o.el); said.text = o.text;
}
/** The inspections behind a count in the key, whatever hospital is open. */
const outList = (o) => { if (place() || visit()) state.set({ hospital: "", visit: "" }); table.set({ search: OUT[o].word }); openList(); };
/** Inspections that cited nothing are in the file only from 2012, so a count that reaches back further is the least it can be. */
const WHOLE = 2012, floor = () => { const y = span(); return !y || y[0] < WHOLE; }, least = (n, unit, cap) => `${floor() ? (cap ? "At least " : "at least ") : ""}${figure(n, unit)}`;
/** How many, in how many inspections, at how many hospitals: what is highlighted beside all there is. */
function reckon() {
  const all = scope(), vs = all.filter(has), at = new Map(); for (const v of vs) at.set(v.place, (at.get(v.place) ?? 0) + 1);
  return { all, vs, n: tally(chosen(), single(), all), cs: all.reduce((s, v) => s + v.cites.length, 0), at: at.size, twice: [...at.values()].filter((x) => x > 1).length, places: new Set(all.map((v) => v.place)).size };
}
const region = () => (system() ? full(state.value.system) : "Philadelphia region");
/** Set as figures, two columns under their names. The counts open the records and the hospitals behind them. */
function overall() {
  const { all, vs, n, cs, at, twice, places } = reckon(), serious = chosen() === "serious" && !single();
  if (!all.length) { const none = answer({ quiet: true }); none.set(say`No inspections in the file, ${when()}${system() ? `, ${region()}` : null}.`); return none; }
  const act = (id, k, run, does) => (k ? h("button", { type: "button", class: "ev-act", id, "aria-label": `${does} ${count(k)} ${id === "records" ? "inspections" : "hospitals"}`, onclick: run }, count(k)) : "0"), names = () => state.set({ open: "hospitals", visit: "", hospital: "" });
  const row = (label, one, every) => h("tr", {}, h("th", { scope: "row" }, label), h("td", {}, one), h("td", {}, every)), short_ = serious ? "Serious" : name();
  const el = h("table", { class: "tally" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, region()), h("th", { scope: "col", class: "rust" }, short_), h("th", { scope: "col" }, "All"))), h("tbody", {},
    row("Citations", count(n), count(cs)), row("Medicare inspections", act("records", vs.length, openList, "List the"), [floor() ? h("span", { class: "least" }, "at least ") : null, count(all.length)]),
    row("Hospitals inspected", act("places", at, names, "Name the"), count(places)), row("In 2 or more inspections", act("again", twice, names, "Name the"), "")));
  return { el, text: `${short_}: ${figure(n, CITATIONS)} of ${count(cs)}, in ${count(vs.length)} of ${least(all.length, MEDICARE)}, at ${at} of ${figure(places, HOSPITALS)}, ${twice} of them in 2 or more inspections` };
}
/** The answer to cite: whatever is open, with its unit, place, dates and what the file leaves out. */
function cite() {
  const y = span(), v = visit(), p = place(), serious = chosen() === "serious" && !single(), u = single(), dates = y ? when() : "January 13, 2010 to September 2, 2026", end = "Centers for Medicare & Medicaid Services, Form CMS-2567 hospital survey events, Commons data of December 24, 2026.";
  const what = u ? `${u.name} (${[...u.codes].sort().join(", ")})` : name(), means = "serious means condition-level, a whole set of Medicare requirements not met", early = floor() ? "Inspections that cited nothing are not in the file before 2012." : null;
  if (v) { const bad = v.cites.filter((c) => c.serious), some = v.marks.filter(hit).length; return [`${v.name}${v.transplant ? ", transplant program" : ""}, Medicare inspection ${v.id} on ${day(v.d)} (${v.kind.toLowerCase()}): ${v.cites.length ? `${figure(v.cites.length, CITATIONS)}, ${bad.length ? `${bad.length} serious (${bad.map((c) => `${c.code} ${c.rule.name}`).join("; ")})` : "none serious"}${serious ? "" : `, ${some || "none"} for ${what}`}` : { none: "nothing cited", found: "the opening comment states a finding, and no rule is named", unclear: "outcome unclear" }[v.out]}.`, v.cites.length ? `Here ${means}.` : null, end]; }
  if (p) {
    const mine = scope().filter((x) => x.place === p); if (!mine.length) return [`${full(p)}: no Medicare inspection in the file, ${dates}.`, end];
    const bad = mine.filter(grave), n = mine.filter((x) => x.transplant).length, some = mine.filter(has), from = Math.max(WHOLE, y?.[0] ?? FIRST), all = scope().filter((x) => x.y >= WHOLE), others = all.filter((x) => x.place !== p), part = (l) => { const c = l.filter((x) => x.kind === "Complaint"); return c.length ? `${figure(c.filter(has).length / c.length * 100, "%", 1)} (${c.filter(has).length} of ${count(c.length)})` : "none"; };
    return [`${full(p)}: ${least(mine.length, MEDICARE)}, ${dates}, ${bad.length ? `${bad.length} with a serious citation, ${bad.length > 1 ? `${reach(bad)}, the latest on` : "on"} ${day(bad.at(-1).d)}` : "none with a serious citation"}${n && n < mine.length ? `; ${n} of the ${mine.length} were of its transplant program` : ""}.`, serious ? null : `${some.length ? figure(some.length, INSPECTIONS) : "None"} cited ${what}.`,
      all.some((x) => x.place === p && x.kind === "Complaint") && others.length ? `Complaint inspections ${serious ? "with a serious citation" : `cited for ${what}`}, ${from === (y?.[1] ?? LAST) ? from : `${from} to ${y?.[1] ?? LAST}`}: ${part(all.filter((x) => x.place === p))}, and ${part(others)} at the ${new Set(others.map((x) => x.place)).size} other ${system() ? `${region()} ` : ""}hospitals inspected.` : null, `Here ${means}.`, early, end];
  }
  const { all, vs, n, cs, at, twice, places } = reckon(), where = system() ? `${system().length} ${region()} hospitals in the Philadelphia region` : "hospitals in the Philadelphia region (nine Pennsylvania and New Jersey counties)"; if (!all.length) return [`No Medicare inspections in the file for the ${where}, ${dates}.`, end];
  return [`${places} ${system() ? "of " : ""}${where} had ${least(all.length, MEDICARE)}, ${dates}, with ${figure(cs, CITATIONS)}.`, `${count(n)} ${serious ? n === 1 ? "was serious" : "were serious" : `${n === 1 ? "was" : "were"} for ${what}`}${n ? `, in ${figure(vs.length, INSPECTIONS)} at ${figure(at, HOSPITALS)}; ${twice || "none"} of those hospitals had ${serious ? "a serious citation" : "one"} in 2 or more inspections` : ""}.`, serious ? "Serious means condition-level: a whole set of Medicare requirements was not met." : null, early, end];
}
const MEDICARE = ["Medicare inspection", "Medicare inspections"];
$("#only").addEventListener("click", () => state.set({ how: only() ? "" : "only" }));
for (const b of document.querySelectorAll("[data-by]")) b.addEventListener("click", () => { if (b.dataset.by !== way()) state.set({ by: b.dataset.by, open: b.dataset.by === "subject" || state.value.open === "hospitals" ? state.value.open : "" }); });

/* ---------- the sheet in the sky ---------- */
let shown = "", flights = [], fraf = 0;
const S = { get visit() { return G.mid ? { s: 9, p: 11, cols: 14 } : G.phone ? { s: 10, p: 12, cols: 12 } : { s: 11, p: 13, cols: 16 }; }, get rules() { return { s: 5, p: 6, cols: G.phone ? 20 : 24 }; }, small: { s: 6, p: 8, cols: 5 } };
function squares(marks, k) {
  const n = marks.length, W = Math.min(k.cols, n) * k.p - (k.p - k.s), H = Math.ceil(n / k.cols) * k.p - (k.p - k.s), NS = "http://www.w3.org/2000/svg", e = document.createElementNS(NS, "svg"), d = ["", ""];
  marks.forEach((m, i) => { d[hit(m) ? 1 : 0] += `M${(i % k.cols) * k.p} ${Math.floor(i / k.cols) * k.p}h${k.s}v${k.s}h-${k.s}z`; });
  e.setAttribute("class", marks[0].c ? "m" : `m none ${marks[0].v.out}`); e.setAttribute("width", W); e.setAttribute("height", H); e.setAttribute("aria-hidden", "true");
  d.forEach((x, i) => { if (!x) return; const p = document.createElementNS(NS, "path"); p.setAttribute("d", x); if (i) p.setAttribute("class", "hit"); e.append(p); }); return e;
}
// Count survey events once even when an inspection names several conditions.
// Keep program rows separate, then use the same hospital grouping as the wall.
function repeatVisits() {
  const all = scope(), serious = all.filter(grave), hospitals = new Set(all.map(v => v.place));
  const grouped = new Map();
  for (const v of serious) {
    if (!grouped.has(v.place)) grouped.set(v.place, []);
    grouped.get(v.place).push(v);
  }
  const ranked = [...hospitals].sort((a, b) => (grouped.get(b)?.length ?? 0) - (grouped.get(a)?.length ?? 0) || full(a).localeCompare(full(b)));
  const repeats = ranked.filter(p => grouped.get(p)?.length >= 2);
  const dates = all.length ? `${brief(all[0].d)} to ${brief(all.at(-1).d)}` : when();
  $("#repeat").replaceChildren(h("b", {}, `${repeats.length} of ${hospitals.size} hospitals had at least two inspections with a serious citation`),
    ` · ${dates}. Serious means a whole Medicare condition of participation went unmet.`);
  const programs = all.filter(v => v.transplant);
  $("#split").textContent = `${all.length} inspections on file · Hospital ${all.length - programs.length} (${serious.filter(v => !v.transplant).length} serious), transplant program ${programs.length} (${programs.filter(grave).length} serious). Programs count with their hospitals.` +
    (floor() ? " Visits citing nothing are missing before 2012." : "");
  const select = $("#review");
  select.replaceChildren(...ranked.map(p => h("option", { value: facility(p) }, `${full(p)} · ${grouped.get(p)?.length ?? 0}`)));
  select.hidden = !ranked.length;
  select.onchange = () => state.set({ hospital: select.value, visit: "", open: "" });
  const focus = visit()?.place ?? place();
  const p = hospitals.has(focus) ? focus : ranked[0];
  if (p) select.value = facility(p);
  const rows = (grouped.get(p) ?? []).slice().reverse();
  const row = v => h("tr", {}, h("td", {}, h("button", { type: "button", onclick: () => {
    state.set({ hospital: facility(p), visit: v.id, how: "", mark: "serious", rule: "", open: "" });
    if (!G.phone) sheet.scrollIntoView({ block: "nearest" });
    sheet.querySelector("button")?.focus({ preventScroll: true });
  } }, brief(v.d))), h("td", {}, v.transplant ? "Transplant" : "Hospital"), h("td", {}, v.kind), h("td", {}, String(v.cites.filter(c => c.serious).length)));
  $("#dated").replaceChildren(rows.length ? h("table", {},
    h("thead", {}, h("tr", {}, ["Inspection", "Program", "Type", "Serious citations"].map(t => h("th", { scope: "col" }, t)))),
    h("tbody", {}, rows.map(row))) : h("p", {}, "No inspections with serious citations in this selection."));
}

const opens = (v) => ({ visit: v.id, hospital: state.value.hospital ? facility(v.place) : "" });
const button = (cls, k, text, run, attrs = {}) => h("button", { type: "button", class: cls, "data-k": k, onclick: run, ...attrs }, text);
const nums = (u) => { const all = [...u.codes].sort(); return all.length === 1 ? copyId(all[0], "Rule") : `Rules ${all.slice(0, 3).join(", ")}${all.length > 3 ? ` and ${all.length - 3} more` : ""}`; };
/** The way back, a step at a time: subject, rule, hospital. */
function crumbs(kind) {
  const s = state.value, u = single(), p = visit()?.place ?? place(), out = [], add = (k, text, to) => out.push(button("crumb", `up-${k}`, text, () => state.set({ visit: "", hospital: "", ...to }), { "data-up": k }));
  if (u && (kind !== "hospitals" || SUBJECTS[u.s])) add("subject", SUBJECTS[u.s], { mark: u.s, rule: "", open: "rules" });
  if (kind !== "hospitals" && kind !== "rules") { if (u) add("rule", `${u.name}, ${u.code}`, { open: "hospitals" }); else if (s.open) add("mark", name(), { open: s.open }); }
  if (kind === "hospitals" && !u && s.mark !== "serious") add("rules", `${name()}, by rule`, { open: "rules" });
  if (kind === "visit") add("hospital", short(p), { hospital: facility(p) }); return out;
}
/** 31 inspections, 5 with a serious citation, 2015 to 2023, the latest on November 15, 2023. */
function record(p, small) {
  const mine = scope().filter((v) => v.place === p), bad = mine.filter(grave), one = answer({ small, quiet: true }), extra = [], n = mine.filter((v) => v.transplant).length, y = span();
  if (!mine.length) { const all = V.filter((v) => v.place === p), near = all.reduce((b, v) => (Math.abs(v.y - y[0]) <= Math.abs(b - y[0]) ? v.y : b), all[0].y); one.set(say`No inspection in the file, ${when()}.`); return [one.el, button("ev-act", "near", `View ${near}`, () => state.set({ year: String(near) }))]; }
  const lead = least(mine.length, INSPECTIONS, true);
  one.set(!bad.length ? say`${lead}, ${`none with a serious citation`}, ${y ? when() : reach(mine)}.` : bad.length === 1 ? say`${lead}, ${who("1 with a serious citation", "var(--viz-2)")}, on ${day(bad[0].d)}.` : say`${lead}, ${who(`${bad.length} with a serious citation`, "var(--viz-2)")}, ${reach(bad)}, the latest on ${day(bad.at(-1).d)}.`);
  if (!small && n && n < mine.length) { const k = mine.filter((v) => v.transplant && grave(v)).length; extra.push(h("p", { class: "also" }, `Transplant program ${n} of ${mine.length}, ${k || "none"} serious`)); } return [one.el, ...extra];
}
const pct = (n, of) => (of ? h("span", {}, h("b", {}, figure(n / of * 100, "%", 1)), h("i", {}, `${n} of ${count(of)}`)) : h("span", {}, "no inspections"));
/** The same years, the same type of inspection: this hospital beside the others. Shares need every inspection, so they start where the file has those that cited nothing. */
function beside(p) {
  const y = span() ?? [FIRST, LAST], from = Math.max(WHOLE, y[0]), dates = from === y[1] ? String(from) : `${from} to ${y[1]}`; if (y[1] < WHOLE) return h("p", { class: "also" }, `No shares before ${WHOLE}: inspections that cited nothing are not in the file`);
  const all = scope().filter((v) => v.y >= WHOLE), others = all.filter((v) => v.place !== p), n = new Set(others.map((v) => v.place)).size, cell = (l, k) => { const some = l.filter((v) => v.kind === k); return h("td", {}, pct(some.filter(has).length, some.length)); };
  return h("table", { class: "beside" }, h("caption", {}, `Inspections ${withIt()}, ${dates}`), h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Type"), h("th", { scope: "col" }, short(p)), h("th", { scope: "col" }, system() ? `${n} other ${full(state.value.system)} ${n === 1 ? "hospital" : "hospitals"}` : `${n} other hospitals`))), h("tbody", {}, ["Complaint", "Routine"].map((k) => h("tr", {}, h("th", { scope: "row" }, k), cell(all.filter((v) => v.place === p), k), cell(others, k)))));
}
/* What stands in the sky: one inspection, one hospital, the hospitals behind what is highlighted, a subject's rules, or only the answer. */
const slim = () => G.phone || T.sky.w < 425;
const kindNow = () => (visit() ? "visit" : place() ? "hospital" : state.value.open === "hospitals" ? "hospitals" : state.value.open === "rules" && way() === "subject" && chosen() !== "serious" ? "rules" : "");
let order = { id: "", s: [] };
/* With the list beside it the sheet leaves the inspections to the list. */
const listing = () => table.isOpen && root.classList.contains("k-beside");
function byRow(marks, of) { const out = new Map(); for (const m of marks) { const k = of(m); (out.get(k) ?? out.set(k, []).get(k)).push(m); } return out; }
const VIEWS = {
  visit(v) {
    const R = [...byRow([...v.marks].sort((p, r) => hit(r) - hit(p)), (m) => m.c?.rule.s ?? "")].map(([s, marks]) => ({ s, marks })); if (order.id !== v.id) order = { id: v.id, s: [...R].sort((p, r) => r.marks.some(hit) - p.marks.some(hit) || r.marks.length - p.marks.length).map((r) => r.s) }; R.sort((p, r) => order.s.indexOf(p.s) - order.s.indexOf(r.s));
    const mine = V.filter((x) => x.place === v.place && inYears(x) || x === v), at = mine.indexOf(v), some = mine.filter(has), step = state.value.step === "match" && some.length ? some : mine, before = step.findLast((x) => mine.indexOf(x) < at), after = step.find((x) => mine.indexOf(x) > at), go = (x) => state.set(opens(x)), i = step.indexOf(v);
    const what = step === some ? ` ${chosen() === "serious" && !single() ? "serious" : "matching"}` : "", pos = i < 0 ? `Not among the ${step.length}${what}` : step.length === 1 ? `The only ${what ? what.trim() : "one"}` : i === step.length - 1 ? `Latest of ${step.length}${what}` : i === 0 ? `First of ${step.length}${what}` : `${i + 1} of ${step.length}${what}`;
    const arrow = (x, k, text) => h("button", { type: "button", class: `arrow ${k}`, "data-k": k, disabled: !x, "aria-label": x ? `${text}, ${day(x.d)}` : `${text}, none`, onclick: () => go(x) }, x ? brief(x.d) : k === "prev" ? "None before" : "None after");
    const choose = (k, text, n) => h("button", { type: "button", class: "pick", "data-k": `step${k}`, "data-step": k || "all", "aria-pressed": String((state.value.step === "match" && !!some.length) === !!k), disabled: !n, onclick: () => state.set({ step: k }) }, text);
    const row = (r, late) => { r.el = squares(r.marks, S.visit); if (!r.s) return h("li", { style: late }, h("div", { class: "row none" }, h("span", {}, noRule(v).word), r.el), v.out === "none" ? null : h("p", { class: "basis" }, v.basis));
      const all = r.s === chosen() && !single(), some = r.marks.filter(hit), show = v.cites.length <= 8 || some.length ? (single() || chosen() === "serious") && v.cites.length > 8 ? some : r.marks : [];
      return h("li", { style: late }, h("button", { type: "button", class: `row${all ? " hit" : ""}`, "data-k": r.s, "data-topic": r.s, "aria-pressed": String(all), onclick: () => { if (!all) state.set({ mark: r.s, rule: "" }); } }, h("span", {}, SUBJECTS[r.s]), r.el), show.length ? h("ol", {}, show.map((m) => h("li", { class: hit(m) && !all ? "hit" : "" }, h("b", {}, m.c.code), ` ${m.c.rule.name}${m.c.serious ? ", serious" : ""}`))) : null); };
    return { R, k: S.visit, title: v.name, row, top: [...record(v.place, true), h("div", { class: "when" }, h("span", { class: "date" }, day(v.d)), h("span", { class: "pos" }, pos)), h("div", { class: "step" }, arrow(before, "prev", "Inspection before"), arrow(after, "next", "Inspection after"), h("span", { class: "picks", role: "group", "aria-label": "Step through" }, choose("", `All ${mine.length}`, 1), choose("match", chosen() === "serious" && !single() ? `Serious ${some.length}` : `Matching ${some.length}`, some.length))), h("p", { class: "facts" }, `${site(v)}. ${v.kind}${v.cites.length ? `. ${matching(v)}` : ""}`)],
      end: [h("p", { class: "ids" }, copyId(v.id, "Inspection"), h("span", {}, "This report’s address is not in the file"), link("All of Medicare’s inspection reports", FILE))] };
  },
  hospital(p) {
    const mine = scope().filter((v) => v.place === p), hits = mine.filter(has).reverse(), last = mine.at(-1), serious = chosen() === "serious" && !single();
    const row = (r, late) => { r.el = squares(r.marks, S.small); return h("li", { style: late }, button("row at", r.v.id, [h("span", {}, brief(r.v.d)), h("span", {}, r.v.kind + (r.v.transplant ? ", transplant program" : "")), h("span", {}, r.marks[0].c ? `${r.marks.filter(hit).length} of ${figure(r.marks.length, CITATIONS)}` : noRule(r.v).word), r.el], () => state.set({ visit: r.v.id }), { "data-visit": r.v.id })); };
    const n = hits.length; return { next: n && !listing() ? (n === 1 ? "The 1, by date" : `The ${n}, by date`) : undefined, R: listing() ? [] : hits.map((v) => ({ v, marks: [...v.marks].sort((p, r) => hit(r) - hit(p)) })), k: S.small, plain: slim(), title: full(p), row, top: [...record(p), !serious && mine.length ? h("p", { class: "also rust" }, n ? `${figure(n, INSPECTIONS)} ${withIt()}, ${reach([...hits].reverse())}` : `None ${withIt()}`) : null, ...(mine.length ? [h("p", { class: "go" }, button("ev-act", "latest", mine.length === 1 ? `Open it, ${brief(last.d)}` : `Latest of ${mine.length}, ${brief(last.d)}`, () => state.set({ visit: last.id })), listing() ? null : button("ev-act", "all", mine.length === 1 ? "List it" : `List all ${mine.length}`, openList)), beside(p)] : [])],
      end: [] };
  },
  hospitals() {
    const u = single(), all = V.filter((v) => within(v) && has(v)), vs = all.filter(inYears), groups = [...byRow(vs.flatMap((v) => v.marks.filter(hit)), (m) => m.v.place)].map(([p, marks]) => ({ p, marks, vs: vs.filter((v) => v.place === p) })).sort((p, r) => r.vs.length - p.vs.length || sortKey(p.p).localeCompare(sortKey(r.p))), y = span(), tall = Math.max(...Array.from({ length: LAST - FIRST + 1 }, (_, i) => all.filter((v) => v.y === FIRST + i).length));
    const strip = h("div", { class: "strip", role: "group", "aria-label": "Inspections a year" }, Array.from({ length: LAST - FIRST + 1 }, (_, i) => { const yr = FIRST + i, n = all.filter((v) => v.y === yr).length, on = !!y && yr >= y[0] && yr <= y[1]; return h("button", { type: "button", "data-k": `yr${yr}`, "data-strip": yr, "aria-pressed": String(on), "aria-label": `${yr}, ${figure(n, INSPECTIONS)}`, disabled: !n && !on, class: y && !on ? "off" : "", onclick: () => state.set({ year: on && y[0] === y[1] ? "" : String(yr) }) }, h("span", {}, String(n)), h("i", { style: { height: `${n / tall * 44}px` } }), h("em", {}, `’${String(yr).slice(2)}`)); }));
    const twice = groups.filter((r) => r.vs.length > 1).length, years = (l) => [...byRow(l, (v) => v.y)].map(([yr, x]) => (x.length > 1 ? `${yr}\u00a0×${x.length}` : yr)).join(", ");
    const row = (r, late, i) => { r.el = squares(r.marks, S.small); return [i === 0 && twice ? h("li", { class: "group" }, `In 2 or more inspections, ${figure(twice, HOSPITALS)}`) : i === twice ? h("li", { class: "group" }, `In one inspection, ${figure(groups.length - twice, HOSPITALS)}`) : null, h("li", { style: late }, button("row where", r.p, [h("span", {}, short(r.p)), h("b", {}, String(r.vs.length)), h("span", {}, years(r.vs))], () => state.set({ hospital: facility(r.p), visit: "" }), { "data-hospital": r.p, "aria-label": `${short(r.p)}, ${figure(r.vs.length, INSPECTIONS)}: ${years(r.vs)}` }))]; };
    const one = answer({ small: true, quiet: true }); one.set(say`${figure(tally(chosen(), u, vs), CITATIONS)} in ${figure(vs.length, INSPECTIONS)} at ${figure(groups.length, HOSPITALS)}`);
    return { R: groups, k: S.small, plain: true, title: name(), row, top: [u ? h("p", { class: "ids" }, nums(u)) : null, one.el, h("p", { class: "unit" }, "Inspections a year"), strip], end: [] };
  },
  rules() {
    const k = chosen(), R = [...byRow(scope().flatMap((v) => v.marks.filter((m) => is(m, k))), (m) => m.c.rule)].map(([u, marks]) => ({ u, marks })).sort((p, r) => r.marks.length - p.marks.length || p.u.name.localeCompare(r.u.name));
    const row = (r, late, i) => { r.el = squares(r.marks, S.rules); return h("li", { style: late }, h("button", { type: "button", class: `row${single() === r.u ? " hit" : ""}`, "data-k": r.u.key, "data-rule": r.u.code, onclick: () => state.set({ rule: r.u.code, open: "hospitals" }) }, h("span", {}, r.u.name), h("b", {}, i ? count(r.marks.length) : figure(r.marks.length, CITATIONS)), r.el)); };
    return { R, k: S.rules, title: SUBJECTS[k], row, top: [h("p", { class: "go" }, `${figure(R.reduce((n, r) => n + r.marks.length, 0), CITATIONS)}, ${when()}`, button("ev-act", "where", "By hospital", () => state.set({ open: "hospitals", rule: "" })))], end: [] };
  },
};
function open(instant) {
  const kind = kindNow(), id = kind === "visit" ? visit().id : kind === "hospital" ? place() : kind === "hospitals" ? `${state.value.mark}/${state.value.rule}` : kind, s = state.value, want = kind ? [kind, id, s.mark, s.rule, s.year, s.system, s.step, s.how, listing(), G.W].join("|") : "";
  if (want === shown && !sheet.hidden === !!kind) { seatSheet(); return; }
  const same = kind && sheet.kind === kind && sheet.of === id && !sheet.hidden, was = same ? [] : back(), held = sheet.contains(document.activeElement) ? document.activeElement.dataset.k ?? "shut" : null, scroll = same ? sheet.querySelector(".body")?.scrollTop : 0;
  shown = want; sheet.kind = kind; sheet.of = id; said.hidden = !!kind;
  if (!kind) { sheet.hidden = true; sheet.rows = null; document.body.style.paddingBottom = ""; fly(was, instant); if (held) cursor.focus({ preventScroll: true }); return; }
  const o = VIEWS[kind](kind === "visit" ? visit() : kind === "hospital" ? place() : null), up = crumbs(kind);
  const cross = h("button", { type: "button", class: "shut", "data-k": "shut", "aria-label": "Close", onclick: () => shut() }); cross.innerHTML = '<svg viewBox="0 0 16 16"><path d="M2 2 14 14M14 2 2 14" fill="none"/></svg>';
  sheet.replaceChildren(h("header", {}, up.length ? h("nav", { "aria-label": "Back to" }, up) : null, h("h2", {}, whole(o.title)), cross), h("div", { class: "body" }, o.top, !o.R.length ? null : h("ul", {}, o.R.map((r, i) => o.row(r, { "--late": `${Math.min(i, 12) * STAGGER + (o.plain ? 0 : MOVE * .72)}ms` }, i))), o.end), h("button", { type: "button", class: "ev-act down", "data-k": "down", onclick: () => { const u = sheet.querySelector(".body"); u.scrollBy({ top: Math.max(60, u.clientHeight - 60), behavior: calm.matches ? "auto" : "smooth" }); } }, "More")); sheet.next = o.next;
  sheet.hidden = false; sheet.className = `${kind}${slim() ? " slim" : ""}`; seatSheet(); if (scroll) sheet.querySelector(".body").scrollTop = scroll;
  if (held) (sheet.querySelector(`[data-k="${CSS.escape(held)}"]:not(:disabled)`) ?? sheet.querySelector(".shut")).focus({ preventScroll: true });
  sheet.rows = o.plain ? [] : o.R; sheet.k = o.k;
  if (same || instant || calm.matches || !now) { if (!instant) fly(was, instant); else flights = []; return; }
  sheet.classList.add("in"); if (o.plain) { fly(was); return; } sheet.classList.add("fly");
  const out = []; o.R.forEach((r, at) => r.marks.forEach((m, i) => { if (now[m.i].w) out.push({ m, el: r.el, i, k: o.k, r: hit(m) ? 1 : 0, hollow: !m.c, back: false, late: Math.min(at, 12) * STAGGER }); }));
  fly([...was, ...out]);
}
/* Whatever is open goes home before the next thing leaves. */
function back() {
  if (sheet.hidden || !sheet.rows) return []; const out = [], clip = sheet.getBoundingClientRect();
  for (const r of sheet.rows) { const b = r.el.getBoundingClientRect(); if (b.top > clip.bottom || b.bottom < clip.top) continue; r.marks.forEach((m, i) => out.push({ m, k: sheet.k, i, r: hit(m) ? 1 : 0, hollow: !m.c, back: true, late: 0, b: { x: b.left, y: b.top } })); }
  return out;
}
let f0 = 0;
function fly(list, instant) {
  cancelAnimationFrame(fraf); fraf = 0; flights = instant || calm.matches ? [] : list; draw();
  if (!flights.length) { a.clearRect(0, 0, air.width, air.height); sheet.classList.remove("fly"); return; }
  f0 = performance.now(); const end = MOVE + Math.max(...flights.map((f) => f.late)), tick = (t) => {
    const u = (t - f0) / end, memo = new Map(), at = (late) => { if (!memo.has(late)) memo.set(late, ease(Math.min(1, Math.max(0, (t - f0 - late) / MOVE)))); return memo.get(late); }, k = G.dpr, home = wall.getBoundingClientRect(), clip = sheet.getBoundingClientRect();
    a.setTransform(k, 0, 0, k, 0, 0); a.clearRect(0, 0, innerWidth, innerHeight);
    if (u >= 1) { flights = []; fraf = 0; sheet.classList.remove("fly"); draw(); return; }
    for (const f of flights) { const e = at(f.late);
      const p = now[f.m.i], b = f.b ?? f.el.getBoundingClientRect(), x = (f.b ? b.x : b.left) + (f.i % f.k.cols) * f.k.p, y = (f.b ? b.y : b.top) + Math.floor(f.i / f.k.cols) * f.k.p, q0 = f.back ? 1 - e : e;
      a.globalAlpha = !f.back && y > clip.bottom ? Math.max(0, 1 - q0 * 1.4) : 1;
      const X = mix(home.left + p.x, x, q0), Y = mix(home.top + p.y, y, q0), W = mix(p.w, f.k.s, q0), HH = mix(p.h, f.k.s, q0);
      if (f.hollow) { const { ink, line, dash } = pen(f.m.v.out); a.strokeStyle = C.css(ink); a.lineWidth = line; a.setLineDash(dash); a.strokeRect(X + line / 2, Y + line / 2, W - line, HH - line); a.setLineDash([]); } else { a.fillStyle = C.ramp[Math.round(16 * f.r)]; a.fillRect(X, Y, W, HH); }
    }
    a.globalAlpha = 1; fraf = requestAnimationFrame(tick);
  }; fraf = requestAnimationFrame(tick);
}
function seatSheet() {
  if (sheet.hidden) return; const p = T.sky; queueMicrotask(more);
  Object.assign(sheet.style, G.phone ? { left: "", top: "", width: "", maxHeight: "" } : { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, maxHeight: `${p.h}px` });
  document.body.style.paddingBottom = G.phone ? `${sheet.offsetHeight}px` : "";
}
const more = () => {
  const u = sheet.querySelector(".body"); if (!u) return; const left = () => u.scrollHeight - u.scrollTop - u.clientHeight > 6; sheet.classList.toggle("more", left());
  if (u.fitted || !left()) return; u.fitted = true; const top = u.getBoundingClientRect().top - u.scrollTop, end = [...u.querySelectorAll("li, tr, p")].map((e) => e.getBoundingClientRect().bottom - top).filter((y) => y <= u.clientHeight + 1).at(-1); if (end > 80) u.style.maxHeight = `${Math.ceil(end) + 4}px`; // it stops between two rows, never across one
  const t = u.querySelector(".beside"); sheet.querySelector(".down").textContent = sheet.next && t && t.getBoundingClientRect().bottom <= u.getBoundingClientRect().bottom + 1 ? sheet.next : "More"; // what comes next, by name
};
sheet.addEventListener("scroll", more, true);
/* Out one step at a time, the way in: the inspection, its hospital, then the page. */
const shut = () => { const s = state.value; if (kindNow()) state.set(s.visit ? { visit: "" } : s.hospital ? { hospital: "" } : { open: "" }); if (sheet.hidden) cursor.focus({ preventScroll: true }); };

/* ---------- touch, pointer, keys ---------- */
const marksIn = () => (T.box ? drawn : drawn.flatMap((v) => v.marks).filter((m) => m.c && T.marks[m.i].w)), boxOf = (o) => (T.box ? T.box[o.i] : T.marks[o.i]);
let near = null;
/* A small mark is found by the nearest one: within 14 px of a mouse, 24 of a finger. */
function pick(x, y, reach) {
  let best = null, bd = reach; near ??= marksIn();
  for (const o of near) { const b = boxOf(o), dx = Math.max(b.x - x, 0, x - b.x - b.w), dy = Math.max(b.y - y, 0, y - b.y - b.h), d = Math.hypot(dx, dy); if (d < bd || (d === 0 && best === null)) { bd = d; best = o; if (!d) break; } }
  return best && (T.box ? { v: best } : { v: best.v, m: best });
}
const point = (e) => { const r = wall.getBoundingClientRect(); return pick(e.clientX - r.left, e.clientY - r.top, e.pointerType === "touch" ? 24 : 14); };
function look(p) {
  const next = p && (!T.box ? (p.m?.c ? { ...p, rule: p.m.c.rule } : null) : p); if (next?.v === hover?.v && next?.rule === hover?.rule) return;
  if (menu || aim) return; hover = next || null; wall.style.cursor = p ? "pointer" : ""; draw(); words(); if (hover?.v) table.point(hover.v.id); else table.point(null);
}
let down = null, dragged = false;
wall.addEventListener("pointerdown", (e) => { if (e.button) return; down = { x: e.clientX, y: e.clientY }; dragged = false; });
wall.addEventListener("pointermove", (e) => {
  const p = point(e);
  if (down && T.box && (dragged || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7)) {
    if (!dragged && e.pointerType === "touch" && Math.abs(e.clientY - down.y) >= Math.abs(e.clientX - down.x)) { down = null; return; } // a finger going up or down is scrolling
    if (!dragged) { dragged = true; wall.setPointerCapture(e.pointerId); }
    if (p && p.v.id !== state.value.visit) { quick = true; state.set(opens(p.v), { replace: down.pushed }); down.pushed = true; quick = false; }
    if (hover) look(null); return;
  }
  if (e.pointerType !== "touch" && !raf) look(p);
});
wall.addEventListener("pointerup", () => { down = null; });
// the answer waits for the click, or a touch would also press whatever the sheet puts under the finger
wall.addEventListener("click", (e) => { if (dragged) return; const p = point(e); if (p) spot = p; seat(); choose(p); });
/* A square opens its inspection. Among the subjects it opens the rule it belongs to, which is what pointing shows. */
function choose(p) {
  if (!p) return shut();
  if (T.box) { p.v.id === state.value.visit ? state.set({ visit: "" }) : state.set(opens(p.v)); return; }
  const u = p.m.c.rule; state.set({ mark: chosen() === "serious" ? "serious" : u.s, rule: u.code, open: "hospitals", visit: "", hospital: "" });
}
wall.addEventListener("pointercancel", () => { down = null; }); wall.addEventListener("pointerleave", () => { if (!down) look(null); });
let quick = false, spot = null;
function seat() {
  const v = visit(), there = (s) => s && (T.box ? T.box[s.v.i] : s.m?.c && T.marks[s.m.i].w); if (v && spot?.v !== v) spot = { v, m: v.marks[0] };
  if (!there(spot)) { near ??= marksIn(); const o = near.at(-1); if (!o) { cursor.hidden = true; return; } spot = T.box ? { v: o, m: o.marks[0] } : { v: o.v, m: o }; } cursor.hidden = false;
  const b = T.box ? T.box[spot.v.i] : T.marks[spot.m.i]; cursor.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
  const text = `${!T.box ? `${spot.m.c.rule.name}, ${spot.m.c.code}. ` : ""}${spot.v.name}, ${day(spot.v.d)}. ${site(spot.v)}. ${spot.v.kind}. ${matching(spot.v)}`; if (cursor.ariaLabel !== text) cursor.ariaLabel = text;
}
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
cursor.addEventListener("keydown", (e) => {
  const d = ARROWS[e.key]; if (!d && e.key !== "Home" && e.key !== "End") return; e.preventDefault();
  const items = (near ??= marksIn()), cur = T.box ? spot.v : spot.m, c = boxOf(cur), cx = c.x + c.w / 2, cy = c.y + c.h / 2; let best = null, bd = 1e9;
  if (!d) best = e.key === "Home" ? items[0] : items.at(-1);
  else for (const o of items) { if (o === cur) continue; const b = boxOf(o), dx = b.x + b.w / 2 - cx, dy = b.y + b.h / 2 - cy, ahead = dx * d[0] + dy * d[1], side = Math.abs(dx * d[1]) + Math.abs(dy * d[0]); if (ahead < 1) continue; const cost = ahead + side * 2.4; if (cost < bd) { bd = cost; best = o; } }
  if (!best) return; spot = T.box ? { v: best, m: best.marks[0] } : { v: best.v, m: best }; seat(); look(spot); if (state.value.visit && T.box) { quick = true; state.set(opens(spot.v), { replace: true }); quick = false; } cursor.scrollIntoView({ block: "nearest" });
});
cursor.addEventListener("click", () => choose(spot));
cursor.addEventListener("focus", () => { if (cursor.matches(":focus-visible")) look(spot); }); cursor.addEventListener("blur", () => look(null));
/* A rule or a hospital in the sheet is shown on the wall. */
sheet.addEventListener("pointerover", (e) => { if (e.pointerType === "touch" || raf) return; const u = T.box ? null : U.get(e.target.closest("[data-rule]")?.dataset.rule), p = T.by === "hospital" && e.target.closest("[data-hospital]")?.dataset.hospital; if (sheet.kind === "rules") { hover = u ? { rule: u, v: null } : null; draw(); words(); } else if (sheet.kind === "hospitals" && !menu) { aim = p ? new Set([p]) : null; draw(); words(); } });
sheet.addEventListener("pointerleave", () => { if ((hover?.rule || aim) && !raf && !menu) { hover = null; aim = null; draw(); words(); } });

/* ---------- choices ---------- */
/* On a wide page the subjects stand in the open sky, in place of what was there. Everything else opens on the shared sheet. */
let menu = null;
function closeMenu(refocus, commit) { if (!menu) return; const { el, btn, sky, over } = menu; menu = null; if (over) { sheet.style.visibility = ""; said.classList.remove("aside"); } if (sky) el.remove(); else closeSheet(refocus); if (aim) { aim = null; if (!commit) { draw(); words(); } } if (sky) { sheet.style.visibility = ""; said.classList.remove("aside"); if (trial) { trial = null; if (!commit) { arrange(SETTLE); } } } btn.setAttribute("aria-expanded", "false"); if (refocus && sky) btn.focus({ preventScroll: true }); }
function openMenu(btn, el, sky, o = {}) {
  const mine = menu?.btn === btn; closeMenu(mine); if (mine) return; look(null); menu = { el, btn, sky: sky && !G.phone && T.sky.h > 330 };
  if (!menu.sky) { openSheet(btn, el, { dock: true, ...o, onclose: () => { if (menu?.el === el) { menu.sky = false; closeMenu(); } } }); return; }
  closeSheet(); btn.setAttribute("aria-expanded", "true"); stage.append(el); sheet.style.visibility = "hidden"; said.classList.add("aside"); el.classList.add("sky"); const row = Math.max(20, Math.min(26, Math.floor((T.sky.h - 10) / el.children.length))); el.style.setProperty("--row", `${row}px`); el.style.setProperty("--rest", `${Math.max(6, Math.min(18, T.sky.h - row * el.children.length))}px`); Object.assign(el.style, { left: `${T.sky.x}px`, top: `${T.sky.y}px`, width: `${T.sky.w}px` });
  (el.querySelector('[aria-checked="true"]') ?? el.querySelector("button")).focus({ preventScroll: true });
  el.addEventListener("keydown", (e) => { const items = [...el.querySelectorAll("button")], i = items.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (d && items.length) { e.preventDefault(); items[(i + d + items.length) % items.length].focus(); } if (e.key === "Tab") closeMenu(true); });
}
addEventListener("keydown", (e) => { if (e.key !== "Escape" || e.defaultPrevented) return; if (menu) closeMenu(true); else if (!sheet.hidden) shut(); });
addEventListener("pointerdown", (e) => { if (menu?.sky && !menu.el.contains(e.target) && !menu.btn.contains(e.target)) closeMenu(); });

/* The choices stand in the sky, and the wall wears whichever is pointed at. */
$("#mark").addEventListener("click", (e) => {
  const vs = scope(), inspect = way() === "hospital", n = (k) => (inspect ? vs.filter((v) => v.marks.some((m) => is(m, k))).length : tally(k, null, vs)), all = [["serious", n("serious")], ...Object.keys(SUBJECTS).map((k) => [k, n(k)]).sort((p, r) => r[1] - p[1])], top = Math.max(1, ...all.map((x) => x[1]));
  const wear = (k) => { if (!menu?.sky || chosen() === k) return; trial = k; for (const b of el.children) b.classList.toggle("worn", b.dataset.mark === k); arrange(SETTLE); }, row = G.phone || T.sky.h <= 330 ? "k-row" : "";
  const el = h("div", { class: "menu subjects", role: "menu", "aria-label": "Highlight" }, ...all.map(([k, n], i) => h("button", { type: "button", role: "menuitemradio", "aria-checked": String(k === state.value.mark && !single()), "data-mark": k, class: `${row} ${k === state.value.mark ? "worn" : ""}`, disabled: !n && k !== state.value.mark, onpointerenter: (e) => { if (e.pointerType !== "touch") wear(k); }, onfocus: () => wear(k), onclick: () => { closeMenu(false, true); state.set({ mark: k, rule: "", open: way() === "subject" && k !== "serious" ? state.value.open : state.value.open === "rules" ? "" : state.value.open }); $("#mark").focus({ preventScroll: true }); } }, name(k, null), h("span", { class: "bar", style: { "--b": `${n / top * 100}px` } }, i ? count(n) : figure(n, inspect ? INSPECTIONS : CITATIONS)))));
  openMenu(e.currentTarget, el, true);
});
/* Every system and hospital by name, or by any other name it goes by. Pointing at one brings its column forward. */
const aliases = (p) => [short(p), full(p), sortKey(p), entity(p).official?.name ?? "", ...former(p).map((x) => x.name), ...entity(p).spellings.map((x) => x.text)];
$("#find").addEventListener("click", (e) => {
  const mine = place(), own = state.value.system, vs = V.filter(inYears), of = (l) => { const some = vs.filter((v) => l.includes(v.place)); return [some.filter(has).length, some.length]; }, order = [...PLACES].sort((p, r) => short(p).localeCompare(short(r)));
  const show = (l) => { if (menu?.el !== el || G.phone || way() !== "hospital") return; aim = l ? new Set(l) : null; draw(); words(); }, take = (to) => { closeMenu(false, true); state.set({ visit: "", open: "", ...to }); $("#find").focus({ preventScroll: true }); };
  const row = (id, text, l, on, to, hay, attrs) => { const [n, all] = of(l), b = h("button", { type: "button", class: "k-row pickrow", "aria-current": String(on), ...attrs, onpointerenter: (e) => { if (e.pointerType !== "touch") show(l); }, onfocus: (e) => { if (e.currentTarget.matches(":focus-visible")) show(l); }, onclick: () => take(to) }, h("span", {}, text), h("span", {}, h("b", { class: "rust" }, count(n)), ` of ${count(all)}`)); b.hay = ` ${normal(hay.join(" "))}`; return b; };
  const every = row("", "All 80 hospitals", PLACES, !mine && !own, { hospital: "", system: "" }, ["all every"], { "data-all": "" }), sys = [...SYSTEMS].map(([s, l]) => row(s, `${full(s)}, ${l.length} hospitals`, l, own === s && !mine, { system: s, hospital: "" }, [full(s), said_(s), ...entity(s).spellings.map((x) => x.text)], { "data-system": s })), all = order.map((p) => row(p, short(p), [p], p === mine, { hospital: facility(p), system: system()?.includes(p) ? own : "" }, aliases(p), { "data-hospital": p, title: full(p) }));
  const group = (text, rows) => h("div", { role: "group", "aria-label": text }, h("p", { class: "grouped" }, text), rows), A = group("Systems, by owner now or last", sys), B = group("Hospitals", all), rows = [every, ...sys, ...all], none = h("p", { class: "grouped", hidden: true }, "No hospital by that name");
  const { input: box, el: top } = finder({ "aria-label": "Hospital or system name", placeholder: "Hospital or system", enterkeyhint: "go", oninput: () => { const w = normal(box.value).split(" ").filter(Boolean); for (const b of rows) b.hidden = !w.every((x) => b.hay.includes(` ${x}`)); A.hidden = sys.every((b) => b.hidden); B.hidden = all.every((b) => b.hidden); none.hidden = rows.some((b) => !b.hidden); const one = rows.find((b) => !b.hidden); if (w.length && one) show(one.dataset.hospital ? [one.dataset.hospital] : SYSTEMS.get(one.dataset.system)); else show(null); } });
  const el = h("div", { class: "menu places", role: "dialog", "aria-label": "Find a hospital", onkeydown: (e) => { const open = rows.filter((b) => !b.hidden), i = open.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1 }[e.key]; if (e.key === "Enter" && i < 0) { e.preventDefault(); if (box.value.trim()) (open.find((b) => b.dataset.hospital && b.hay.startsWith(` ${normal(box.value)}`)) ?? open[0])?.click(); } else if (to !== undefined) { e.preventDefault(); e.stopPropagation(); if (to < 0) box.focus(); else open[Math.min(to, open.length - 1)]?.focus(); } } }, top, h("p", { class: "grouped unit" }, `Inspections ${withIt()}`), every, A, B, none);
  openMenu(e.currentTarget, el, false, { keys: false, focus: G.phone ? el : box });
  if (menu?.el === el && !G.phone && T.sky.w >= 330 && T.sky.h > 300) { const b = el.getBoundingClientRect(), w = wall.getBoundingClientRect(), x = Math.min(T.sky.x - 21, G.W - b.width - 12), y = T.sky.y - 12; el.style.left = `${parseFloat(el.style.left) + w.left + x - b.left}px`; el.style.top = `${parseFloat(el.style.top) + w.top + y - b.top}px`; el.style.maxHeight = `${T.sky.h + 16}px`; said.classList.add("aside"); sheet.style.visibility = "hidden"; menu.over = true; } // in the sky, so the column it brings forward is in sight
});
/* From one year to another. A year alone is pressed twice, or on the wall. */
$("#years").addEventListener("click", (e) => {
  const y = span() ?? [FIRST, LAST], put = (i, yr) => { const n = [...y]; n[i] = yr; if (n[0] > n[1]) n[1 - i] = yr; closeMenu(false, true); state.set({ year: n[0] === FIRST && n[1] === LAST ? "" : n[0] === n[1] ? String(yr) : n.join("-") }); $("#years").focus({ preventScroll: true }); };
  const half = (i, text) => h("div", { class: "yearly", role: "group", "aria-label": text }, h("p", {}, text), h("div", {}, Array.from({ length: LAST - FIRST + 1 }, (_, k) => FIRST + k).map((yr) => h("button", { type: "button", class: "k-item", "data-from": i ? null : yr, "data-to": i ? yr : null, "aria-pressed": String(y[i] === yr), onclick: () => put(i, yr) }, String(yr)))));
  openMenu(e.currentTarget, h("div", { class: "menu span", role: "dialog", "aria-label": "Years" }, half(0, "From"), half(1, "To"), span() ? h("button", { type: "button", class: "k-row", "data-allyears": "", onclick: () => { closeMenu(false, true); state.set({ year: "" }); } }, "All years, 2010 to 2026") : null), false);
});

/* ---------- laying out ---------- */
function measure() {
  const W = stage.clientWidth, H = innerHeight, phone = W < 820, mid = !phone && W < 1200, X0 = W < 600 ? 20 : Math.round(W * .1);
  return { W, H: phone ? H : Math.max(H, 640), phone, mid, X0, X1: W - X0, dpr: Math.min(3, window.devicePixelRatio || 1) };
}
function size() {
  G = measure(); stage.classList.toggle("phone", G.phone); stage.classList.toggle("mid", G.mid); stage.style.setProperty("--k-margin", `${G.X0}px`); stage.style.setProperty("--x0", `${G.X0}px`);
  air.width = innerWidth * G.dpr; air.height = innerHeight * G.dpr; air.style.width = `${innerWidth}px`; air.style.height = `${innerHeight}px`;
}
const at = (e, p) => { e.style.transform = G.phone ? "" : `translate(${p.x}px, ${p.y}px)`; };
function arrange(ms) {
  const by = way(), was = T?.by; if (G.phone) keyBox.style.width = said.style.width = ""; captions(); drawn = shownNow(); near = null; // the head is measured at the width it will have
  T = layout(by, V, drawn, M, G, { hit, subjects: SUBJECTS, only: only(), also: visit()?.place ?? place(), text: textWidth, head: $("#head").offsetHeight, acted: $("#rust").offsetWidth, titled: textWidth("Inspections by hospital year subject", 38, 600) + 24, scoped: textWidth($("#find").textContent + $("#years").textContent, 22) + 34 });
  T.by = by; G.H = T.H; for (const m of M) if (!T.marks[m.i]) { const p = now?.[m.i]; T.marks[m.i] = p ? { x: p.x + p.w / 2, y: p.y + p.h / 2, w: 0, h: 0, c: m.c ? (hit(m) ? RUST : BLUE) : HOLLOW, r: hit(m) ? 1 : 0 } : { x: G.X0, y: T.H / 2, w: 0, h: 0, c: m.c ? BLUE : HOLLOW, r: 0 }; } // what is not shown closes where it stood
  if (H0 !== T.H || wall.width !== G.W * G.dpr) { H0 = T.H; stage.style.height = `${T.H}px`; wall.width = G.W * G.dpr; wall.height = T.H * G.dpr; wall.style.width = `${G.W}px`; wall.style.height = `${T.H}px`; }
  if (!ms) stage.classList.add("still"); at($("main h1"), T.title); at($("#scope"), T.scope); at($("#rust"), T.act); at(keyBox, T.foot); keyBox.classList.toggle("first", by !== "year"); keyBox.style.width = G.phone ? "" : `${G.X1 - G.X0}px`; at(said, T.sky); said.style.width = G.phone ? "" : `${T.sky.w}px`; if (!ms) { stage.offsetWidth; stage.classList.remove("still"); }
  if (ms && was !== by && !calm.matches) keyBox.animate([{ opacity: 0 }, { opacity: 0, offset: .6 }, { opacity: 1 }], ms); // what it names has to be there first
  go(ms, was); words(!ms);
}
const ctx = document.createElement("canvas").getContext("2d");
const textWidth = (s, px = 13, w = 400) => { ctx.font = `${w} ${px}px "IBM Plex Sans", sans-serif`; return ctx.measureText(s).width; };
function reveal(still) {
  if (!G.phone || sheet.hidden || !(visit() || place()) || quick || table.isOpen) return; const s = !visit() && T.steps?.find((x) => x.place === place()), b = visit() ? (T.box ? T.box[visit().i] : T.marks[visit().marks[0].i]) : s && { y: s.y - 8, h: 30 }; if (!b) return; const top = wall.getBoundingClientRect().top + b.y, floor = innerHeight - sheet.offsetHeight - 30;
  if (top + b.h > floor || top < 20) scrollBy({ top: top + b.h - floor + 40, behavior: still || calm.matches ? "auto" : "smooth" });
}

try {
  await Promise.all([load(), document.fonts.load('400 13px "IBM Plex Sans"'), document.fonts.load('600 38px "IBM Plex Sans"')]);
  state = createState({ by: "", mark: "serious", how: "", rule: "", hospital: "", system: "", year: "", visit: "", step: "", open: "", list: false });
  /* A hospital may be named by its Medicare number or by any name it goes by. */
  const clean = () => { const s = state.value, p = s.hospital ? find(s.hospital) : null; s.hospital = p && FACILITY.has(p) ? facility(p) : ""; if (s.visit && !visit()) s.visit = ""; if (s.visit && s.hospital) s.hospital = facility(visit().place); if (!SYSTEMS.has(s.system) || (s.hospital && !SYSTEMS.get(s.system).includes(place()))) s.system = "";
    if (!WAYS.includes(s.by) || s.by === "hospital") s.by = ""; if (s.mark !== "serious" && !Object.hasOwn(SUBJECTS, s.mark)) s.mark = "serious"; const u = U.get(s.rule); s.rule = u?.code ?? ""; if (u && s.mark !== "serious") s.mark = u.s;
    const [y, z] = (/^(\d{4})(?:-(\d{4}))?$/.exec(s.year) ?? []).slice(1).map(Number); s.year = y >= FIRST && y <= LAST && !(z <= y) && !(z > LAST) && !(y === FIRST && z === LAST) ? (z ? `${y}-${z}` : String(y)) : ""; if (s.how !== "only") s.how = ""; if (s.step !== "match") s.step = ""; if (!["rules", "hospitals"].includes(s.open)) s.open = ""; };
  const heads = () => { repeatVisits(); const by = way(), p = place(), s = state.value; $("#noun").textContent = by === "hospital" ? "Inspections" : "Citations"; for (const b of document.querySelectorAll("[data-by]")) b.setAttribute("aria-pressed", String(b.dataset.by === by)); $("#find").textContent = p ? short(p) : s.system ? `${full(s.system)}, ${system().length} hospitals` : "All 80 hospitals"; $("#years").textContent = span() ? when() : "2010 to September 2026"; acts.changed(Object.entries(s).some(([k, v]) => k !== "list" && v !== (k === "mark" ? "serious" : ""))); };
  mend(state, clean);
  table.onopen = (is) => { state.set({ list: is }, { replace: true }); };
  size(); colors(); heads(); arrange(0); open(true); draw(); tell(); if (state.value.list) table.open(acts.list, { quiet: true }); const arrival = gather(); reveal(true);
  const wall_ = (s) => [way(), s.mark, s.rule, s.how, s.system, s.year, !!s.hospital, G.phone && !!kindNow()].join("|"); // on a phone what is open changes what stands above the drawing
  let drew = wall_(state.value), wayWas = way();
  /* The arrangement stays when a hospital is chosen or let go: only the three words change it. */
  state.subscribe((_, changed) => {
    if (changed && !changed.includes("by") && !state.value.by && way() !== wayWas) state.set({ by: wayWas }, { replace: true });
    const kept = JSON.stringify(state.value); clean(); const s = state.value, moved = way() !== wayWas; if (changed && kept !== JSON.stringify(s)) mendAddress(); wayWas = way(); hover = null; closeMenu(false, true);
    heads(); if (moved && G.phone) scrollTo({ top: 0 }); const next = wall_(s); if (next !== drew) { drew = next; arrange(moved || changed === null || !changed.every((k) => ["mark", "rule", "open"].includes(k)) ? MOVE : SETTLE); } else words();
    open(quick); draw(); seat(); tell(); if (changed === null && s.list !== table.isOpen) s.list ? table.open(acts.list, { quiet: true }) : table.close(); reveal();
    const v = visit(), p = place(); if (!changed?.includes("list")) announce(v ? cursor.ariaLabel : p ? `${full(p)}. ${sheet.querySelector(".ev-answer")?.textContent ?? ""}` : `${$("main h1").innerText}. ${$("#doing").textContent} ${name()} ${$("#across").textContent}. ${said.text}`);
  });
  const mendAddress = () => { const p = new URLSearchParams(location.search); for (const [k, v] of Object.entries(state.value)) if (k !== "list") v && !(k === "mark" && v === "serious") ? p.set(k, v) : p.delete(k); const t = p.toString().replaceAll("%2C", ",").replaceAll("%3A", ":"); history.replaceState(null, "", t ? `?${t}` : location.pathname); };
  const refit = () => { const n = measure(); if (n.W === G.W && n.dpr === G.dpr && (n.phone || n.H === high)) return; high = n.H; closeMenu(false, true); trial = null; hover = null; size(); H0 = 0; arrange(0); shown = ""; open(true); draw(); }; let high = measure().H;
  new ResizeObserver(refit).observe(stage); addEventListener("resize", refit);
  const repaint = () => { colors(); draw(); }; matchMedia("(prefers-color-scheme: dark)").addEventListener("change", repaint); new MutationObserver(repaint).observe(root, { attributeFilter: ["data-theme"] });
  setTimeout(ready, arrival); // the page is whole once its squares have closed
} catch (e) { fail(e); }
