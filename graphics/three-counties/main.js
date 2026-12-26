import { createState, h, s, ready, fail, announce, commons, COUNTIES } from "../shared/page.js";
import { corner, links, mend, wordSign, openSheet, closeSheet, sheetOpen, find } from "../shared/corner.js";
import { list, nearest, agree, round, download, gapMark, gap, WITHHELD, SNAPSHOT } from "../shared/evidence.js";
import { load, MEASURES, ORDER, YEARS, STATE } from "./data.js";
import { frame, layout, between, wide, forget, say, behind, stands, ending, POST, countyToggle } from "./layout.js";
import { hospitalPanel, countyCard, countyActs, warm } from "./places.js";

const DEF = ["42101", "42091", "34007"], BASE = { county: DEF[0], with: DEF.slice(1), front: 1, measure: "overdose", year: "2024", only: false, map: false, place: "", list: false, care: "" }, state = createState(BASE);
const still = matchMedia("(prefers-reduced-motion: reduce)"), mouse = matchMedia("(pointer: fine)"), n1 = (v) => v.toFixed(1), $ = (id) => document.getElementById(id);
const bez = (t) => { let u = t; for (let i = 0; i < 6; i++) { const x = 3 * u * (1 - u) ** 2 * .3 + 3 * u * u * (1 - u) * .1 + u ** 3 - t, d = .9 * (1 - u) ** 2 + 6 * u * (1 - u) * (.1 - .3) + 3 * u * u * .9; u -= x / (d || 1); } return 3 * u * u * (1 - u) + u ** 3; };
/** On a phone two names need a wider part of their county than the roomiest point gives. */
const NUDGE = { 42045: [-4, 1], 34015: [13, 7], 34021: [3, -1], 34007: [-4, -3] };
const SEAT = [(r) => `M${-r} 0a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`, (r) => { const a = n1(r * .89); return `M-${a} -${a}H${a}V${a}H-${a}z`; }, (r) => { const a = n1(r * 1.24); return `M0 -${a}L${a} 0L0 ${a}L-${a} 0z`; }];
const FIRST = YEARS[0], LAST = YEARS.at(-1), SPANS = YEARS.length - 1;
const COLORS = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)"];

try {
  const { get, hospitals, shapes } = await load(); await document.fonts.load('400 16px "IBM Plex Sans"'); await document.fonts.load('600 16px "IBM Plex Sans"'); forget();
  const beds = (c) => hospitals.filter((r) => r.county_fips === c).length, M = (id) => MEASURES.find((m) => m.id === id), county = (c) => `${COUNTIES[c]} County`;

  /** The state, made safe: three different counties, a year on the line, a measure that exists. The measure stays when the year has no figures for it. */
  const now = () => {
    const v = state.value, trio = []; for (const c of [ORDER.includes(v.county) ? v.county : DEF[0], ...v.with, ...DEF, ...ORDER]) if (trio.length < 3 && ORDER.includes(c) && !trio.includes(c)) trio.push(c);
    const year = YEARS.includes(+v.year) ? +v.year : 2024, m = M(v.measure) ?? MEASURES[0], out = { trio, front: [1, 2, 3].includes(v.front) ? v.front - 1 : 0, year, open: m.id, only: v.only, map: v.map, place: ORDER.includes(v.place) ? v.place : "", care: ORDER.includes(v.care) ? v.care : "" };
    const has = trio.map((c) => get(m.id, c, year)?.v).filter((x) => x != null), hi = Math.max(...has), lo = Math.min(...has);
    /* highest and lowest get a further decimal where their difference would not follow from the figures shown */
    out.gap = has.length > 1 ? agree(hi, lo, { unit: m.kind, least: m.least, most: m.most }) : null; out.places = out.gap?.decimals ?? m.least; return out;
  };
  mend(state, () => { const v = now(); return { county: v.trio[0], with: v.trio.slice(1), front: v.front + 1, measure: v.open, year: String(v.year), place: v.place, care: v.care, list: state.value.list && !v.care }; });

  /* ---------- the drawing's parts, made once ---------- */
  const host = $("app"), title = h("h1"), svg = s("svg", { id: "pic", role: "group", "aria-label": "Three counties on ten measures" }), when = s("svg", { id: "when", role: "group", "aria-label": "Year" });
  const hatch = s("defs", {}, s("pattern", { id: "hatch", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0 0V5", stroke: "var(--text)", "stroke-width": 1.6 })));
  const act = (node, label, run) => { node.setAttribute("role", node.getAttribute("role") ?? "button"); if (label) node.setAttribute("aria-label", label); node.addEventListener("click", run); node.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); run(e); } }); return node; };
  const ring = () => s("rect", { class: "ring", rx: 2 }), box = (n, x, y, w, h) => { n.setAttribute("x", n1(x)); n.setAttribute("y", n1(y)); n.setAttribute("width", n1(Math.max(0, w))); n.setAttribute("height", n1(Math.max(0, h))); };

  // the year
  const yr = { big: s("text", { class: "t4 year" }), base: s("path", { class: "y-base" }), have: s("path", { class: "y-have" }), ticks: s("path", { class: "y-ticks" }), a: s("text", { class: "t1" }), z: s("text", { class: "t1" }), av: s("text", { class: "t1", "data-end": "first" }), zv: s("text", { class: "t1", "data-end": "last" }), zero: s("path", { class: "y-zero" }), at: s("path", { class: "y-at" }), hit: s("rect", { class: "hit y-hit" }) };
  yr.block = s("g", { class: "handle", id: "year", tabindex: 0, role: "slider", "aria-label": "Year", "aria-valuemin": FIRST, "aria-valuemax": LAST, "aria-orientation": "horizontal" }, s("rect", { class: "hit", x: -22, y: -22, width: 44, height: 44 }), s("rect", { class: "ring", x: -13, y: -17, width: 26, height: 34, rx: 2 }), s("path", { class: "block", d: "M-9 -13H9V13H-9z" }), s("path", { class: "groove", d: "M-3 -6V6M3 -6V6" }));
  yr.past = [0, 1, 2].map((i) => { const l = s("path", { class: "y-line" }), o = s("path", { class: "y-guess" }), m = s("path", { class: "y-mark" }); return { g: s("g", { class: `then s${i}` }, l, o, m), l, o, m }; }); const gPast = s("g", { id: "past", "aria-hidden": "true" }, yr.zero, yr.at, yr.past.map((o) => o.g));
  when.append(yr.big, gPast, yr.base, yr.have, yr.ticks, yr.a, yr.z, yr.av, yr.zv, yr.hit, yr.block);

  // the three names, over their shapes: a touch brings one forward, in bold over its rule, with what can be done with the place beside its shape
  const names = [0, 1, 2].map((i) => { const hit = s("rect", { class: "hit" }), swap = s("rect", { class: "hit" }), r = ring(), t = s("text", { class: "name" }), st = s("text", { class: "st" }), rule = s("path", { class: "k-sign" }), g = s("g", { class: `seat s${i}`, "data-seat": i + 1, tabindex: 0 }, swap, hit, r, t, st, rule); act(g, null, () => touchSeat(i)); hover(g, () => i); return { g, hit, swap, r, t, st, rule, w: 0 }; });
  const word = (cls, i, run) => { const hit = s("rect", { class: "hit" }), r = ring(), a = s("text"), sign = s("path", { class: "k-sign" }), g = s("g", { class: `do ${cls} s${i}`, "data-of": i + 1, tabindex: 0, "aria-expanded": "false" }, hit, r, a, sign); act(g, null, run); hover(g, () => i); return { g, hit, r, a, sign, w: 0 }; };
  const doing = [0, 1, 2].map((i) => { const swap = word("swap", i, () => touchSwap(i)), care = word("care", i, () => openHospitals(now().trio[i], care.g)); return { g: s("g", {}, swap.g, care.g), swap, care }; });
  const gNames = s("g", { role: "group", "aria-label": "Counties" }, names.map((o, i) => [o.g, doing[i].g]));

  let last = null, rest = null; for (const t of ["pointermove", "pointerdown"]) addEventListener(t, (e) => { last = { x: e.clientX, y: e.clientY }; }, true);
  // nine shapes in one scale
  const land = ORDER.map((c) => { const p = s("path", { d: shapes.all[c].d, "vector-effect": "non-scaling-stroke", "fill-rule": "evenodd" }), g = s("g", { class: "land", "data-c": c }, p); act(g, county(c), () => touchLand(c)); g.addEventListener("keydown", (e) => walk(e, c)); hover(g, () => now().trio.indexOf(c)); point(g, c); return { c, g, p }; });
  const gLand = s("g", { role: "group", "aria-label": "Nine counties" }, land.map((o) => o.g));
  const tags = ORDER.map(() => { const a = s("text"), b = s("text", { class: "b" }), bar = s("path", { class: "bar" }), lead = s("path", { class: "lead" }); return { g: s("g", { class: "tag", "aria-hidden": "true" }, lead, bar, a, b), a, b, bar, lead }; }), gTags = s("g", { "pointer-events": "none" }, tags.map((o) => o.g));

  // ten rows. Closed, a row has its quarter lines and three bars; open, one line with the scale's end
  const nought = s("text", { class: "t1", "text-anchor": "middle" }, "0"), high = s("text", { class: "t1", id: "high" }, "Highest of the three");
  const rails = MEASURES.map((m, i) => {
    const hit = s("rect", { class: "hit" }), r = ring(), grid = s("path", { class: "grid" }), axis = s("path", { class: "axis" }), line = s("path", { class: "line" }), rungs = s("path", { class: "rungs" }), ticks = ORDER.map((c) => s("path", { class: "tick" })), lanes = [0, 1, 2].map(() => s("rect", { class: "hit lane" }));
    const text = [0, 1, 2, 3, 4].map(() => s("text", { class: "w" })), end = s("text", { class: "t1 end", "data-end-of": m.id }), own = s("text", { class: "t1 own" }, "This row ends at");
    const g = act(s("g", { class: "rail", role: "radio", "data-measure": m.id }, hit, lanes, r, grid, axis, rungs, line, ticks), null, () => touchRail(i)); lanes.forEach((q, k) => hover(q, () => k)); g.addEventListener("keydown", (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); let k = i; do k = (k + d + 10) % 10; while (rails[k].g.style.display === "none"); touchRail(k); rails[k].g.focus({ preventScroll: !G.phone }); });
    return { say: s("g", { class: "said", "data-of": m.id }, text), text, end, own, g, hit, r, grid, axis, line, rungs, ticks, lanes };
  });
  const gRails = s("g", { role: "radiogroup", "aria-label": "Measure" }, rails.map((o) => o.g)), gSaid = s("g", { "aria-hidden": "true", "pointer-events": "none" }, rails.map((o) => [o.say, o.end, o.own]));
  const link = (id, run) => { const o = { hit: s("rect", { class: "hit" }), r: ring(), t: s("text", { class: "act" }), w: 0 }; o.g = act(s("g", { id, tabindex: 0 }, o.hit, o.r, o.t), null, run); return o; }, only = link("only", () => state.set({ only: !state.value.only }));
  /* the measures without this year, in one line, with the nearest that has them */
  const fold = { say: s("text"), go: link("view", () => { state.set({ year: String(nearest(M("overdose").years, now().year)) }); yr.block.focus({ preventScroll: true, focusVisible: false }); }) }; fold.g = s("g", { id: "fold" }, fold.say, fold.go.g);

  // on the open row one line from each county to its own mark, and nowhere else
  const threads = [0, 1, 2].map((i) => { const p = s("path", { class: "thread" }); return { g: s("g", { class: `tie s${i}` }, p), p }; }), gThreads = s("g", { "aria-hidden": "true", "pointer-events": "none" }, threads.map((o) => o.g)), span = s("path", { class: "span" });
  const marks = [0, 1, 2].map((i) => { const all = MEASURES.map((m) => { const b = s("path", { class: "bar" }), p = s("path", { class: "mark" }), w = s("path", { class: "held-back" }), t = s("text", { class: "val", "data-val": m.id }), f = s("path", { class: "flag", "fill-rule": "evenodd" }); return { g: s("g", { "data-row": m.id }, b, p, w, t, f), b, p, w, t, f }; }); return { g: s("g", { class: `marks s${i}` }, all.map((o) => o.g)), all }; }), gMarks = s("g", { "aria-hidden": "true", "pointer-events": "none" }, marks.map((o) => o.g));

  // the nine figures on the open row, each with what stands behind it: three beside their shapes, six under the scale with their names
  const fan = ORDER.map((c) => { const hit = s("rect", { class: "hit" }), r = ring(), stem = s("path", { class: "stem" }), n = s("text", { class: "n" }, COUNTIES[c]), f = s("text", { class: "fig" }), k = s("text", { class: "t1" }), g = act(s("g", { class: "one", "data-c": c, tabindex: 0, "aria-haspopup": "dialog", "aria-expanded": "false" }, stem, hit, r, n, f, k), null, () => touchCounty(c)); hover(g, () => now().trio.indexOf(c)); for (const [t, on] of [["pointerenter", 1], ["focus", 1], ["pointerleave", 0], ["blur", 0]]) g.addEventListener(t, () => { table.point(on ? c : null); spot = on ? c : null; light(); }); return { c, g, hit, r, stem, n, f, k }; });
  const gFan = s("g", { role: "group", "aria-label": "Counties on this measure", id: "fan" }, fan.map((o) => o.g));

  const rows_ = s("g", {}, gRails, nought, high, gSaid, span, gThreads, gMarks, only.g, fold.g);
  svg.append(hatch, rows_, gLand, gNames, gFan, gTags);

  /* ---------- the title ---------- */
  /* Where the drawing is taller than the window, the three figures stand under the title and stay there. Once the names above the shapes are out of sight, each has its name. */
  const what = h("p", { class: "a-what" }), three = h("div", { class: "a-three" }), bar = h("div", { id: "answer" }, title, what, three, when); let told = "";
  function tell(v) {
    const m = M(v.open), has = m.years.includes(v.year); title.replaceChildren(m.name, h("span", { class: "sr-only" }, `, ${v.trio.slice(0, 2).map((c) => COUNTIES[c]).join(", ")} and ${COUNTIES[v.trio[2]]}, ${v.year}`));
    what.textContent = m.line + (m.id === "apps" && [2020, 2025].includes(+v.year) ? ", 53 weeks" : "");
    three.replaceChildren(...(has ? v.trio : []).map((c, i) => { const d = get(m.id, c, v.year); return h("p", { class: `s${i}${i === v.front ? " on" : ""}` }, s("svg", { width: 14, height: 14, viewBox: "-8 -8 16 16", "aria-hidden": "true" }, s("path", { d: SEAT[i](d?.modeled ? 5 : 6), class: d?.v == null ? "off" : d.modeled ? "guess" : "" })), h("b", {}, say(m, d, v.places)), h("span", {}, COUNTIES[c])); }));
    const now = cite().split(/[.] (?=[A-Z])/)[0]; if (told && told !== now && has) announce(now); told = now;
  }
  const scrolled = () => { if (!cur) return; const y = svg.getBoundingClientRect().top, b = cur.block.map((q) => q.y + y); bar.classList.toggle("past", Math.min(...b) < bar.offsetHeight + 8 || Math.max(...b) > innerHeight - (G.phone ? 150 : 20)); }; addEventListener("scroll", scrolled, { passive: true });
  /** What someone would quote: the three figures in order, what stands behind each, what is modeled or withheld, and who published them. */
  function cite() {
    const v = now(), m = M(v.open), [t, , by] = FROM[m.by], whole = (c) => `${county(c)}, ${STATE(c)}`, from = ` Source: ${by === "Census Bureau" ? "U.S. Census Bureau" : { CDC: "Centers for Disease Control and Prevention", BLS: "U.S. Bureau of Labor Statistics", BEA: "U.S. Bureau of Economic Analysis" }[by]}, ${t}, from the Valley Desk Data Commons, ${SNAPSHOT}.`;
    if (!m.years.includes(v.year)) return `${m.name}: no ${v.year} figures for these counties. Figures here run from ${m.years[0]} to ${m.years.at(-1)}.${from}`;
    const cell = (c) => ({ c, d: get(m.id, c, v.year) }), row = v.trio.map(cell).sort((a, b) => (b.d?.v ?? -1) - (a.d?.v ?? -1)), more = v.place && !v.trio.includes(v.place) ? cell(v.place) : null, all = more ? [...row, more] : row;
    const one = ({ c, d }) => `${whole(c)}, ${d?.v == null ? "withheld" : `${say(m, d, v.places)} (${d.modeled ? "modeled" : m.count === "$B" ? `${behind(m, d)} in all` : behind(m, d)})`}`, d0 = row[0].d, day = (x) => new Date(`${x}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
    return `${m.name}${m.said ?? ` ${m.unit}`}, ${v.year}${m.basis ? `, ${m.basis}` : ""}: ${row.map(one).join("; ")}.${v.gap ? ` Highest to lowest: ${m.kind ? v.gap.apart.replace("points", "percentage points") : `${v.gap.apart} ${m.ends}`}.` : ""}${more ? ` For comparison: ${one(more)}.` : ""}${all.some((r) => r.d?.modeled) ? " Modeled rates are CDC estimates where deaths are few; CDC withholds the count." : ""}${all.some((r) => r.d?.v == null) ? " Withheld figures are not disclosed by the Bureau of Labor Statistics." : ""}${m.id === "apps" && d0?.begins ? ` Counted in whole weeks, ${day(d0.begins)} to ${day(d0.ends)}.` : ""}${m.id === "hospshare" ? " Government hospital jobs are not counted." : ""}${from}`;
  }

  /* ---------- the swap: which place goes, then which comes ---------- */
  const seek = find({ placeholder: "County or state", "aria-label": "Find a county or state", oninput: () => { hand = null; rest = last; sift(); }, "aria-describedby": "swap-head", onkeydown: (e) => { if (e.key === "Enter") { if (aimed) touchLand(aimed); } else if (e.key === "ArrowDown") { e.preventDefault(); picks.querySelector("button:not(:disabled):not([hidden])")?.focus(); } } });
  const swapHead = h("p", { class: "p-head", id: "swap-head", "aria-live": "polite" }), picks = h("div", { class: "picks" }), nope = h("p", { class: "nope", hidden: true }, "No county or state here has that name"), stay = h("button", { type: "button", class: "ev-act", onclick: () => shut() });
  const rows = [...ORDER].sort((a, b) => COUNTIES[a].localeCompare(COUNTIES[b])).map((c) => { const f = h("span", { class: "p-fig" }), b = h("button", { type: "button", class: "k-row", "data-c": c, onclick: () => touchLand(c) }, h("span", {}, `${COUNTIES[c]}, ${STATE(c) === "Pennsylvania" ? "PA" : "NJ"}`), f); point(b, c); return { c, b, f }; }); picks.append(...rows.map((r) => r.b));
  picks.addEventListener("keydown", (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const all = [...picks.querySelectorAll("button:not(:disabled):not([hidden])")], i = all.indexOf(document.activeElement) + d; i < 0 ? seek.input.focus() : all[Math.min(all.length - 1, i)].focus(); });
  const panel = h("div", { id: "swap", role: "group", "aria-labelledby": "swap-head", hidden: true }, swapHead, seek.el, picks, nope, stay); let aimed = null, hand = null;
  /* a county that slides under a resting pointer has not been pointed at */
  function point(node, c) { const over = (e) => { if (rest && Math.hypot(e.clientX - rest.x, e.clientY - rest.y) < 3) return; rest = null; if (hand !== c) aim(c); }; node.addEventListener("pointerenter", over); node.addEventListener("pointermove", over); node.addEventListener("focus", () => aim(c)); for (const t of ["pointerleave", "blur"]) node.addEventListener(t, () => aim(null)); }
  const plain = (t) => t.toLowerCase().replace(/[^a-z ]/g, "").trim(), fits = (c) => { const w = plain(seek.input.value), t = ` ${plain(`${COUNTIES[c]} county ${STATE(c)}`)} ${STATE(c) === "Pennsylvania" ? "pa" : "nj"}`; return !w || w.split(/\s+/).every((x) => t.includes(` ${x}`)); };
  function sift() { for (const r of rows) r.b.hidden = !fits(r.c); for (const L of land) L.g.classList.toggle("off", now().map && !fits(L.c)); tags.forEach((T, j) => T.g.classList.toggle("off", !fits(ORDER[j]))); nope.hidden = rows.some((r) => !r.b.hidden); panel.classList.toggle("asked", !!seek.input.value); aim(hand); }
  /** The county under the hand or in focus, else the first that answers what is typed, completes the sentence. Enter takes the one it names. */
  function aim(c) { const v = now(); if (!v.map) return; hand = c; const typed = plain(seek.input.value) ? rows.find((r) => fits(r.c) && !v.trio.includes(r.c))?.c : null; aimed = c && !v.trio.includes(c) ? c : typed ?? null; head(v); for (const L of land) L.g.classList.toggle("aimed", L.c === aimed); for (const r of rows) r.b.classList.toggle("k-at", r.c === aimed); }
  function head(v) { const k = `${v.trio[v.front]}|${aimed}`; if (swapHead.dataset.k === k) return; swapHead.dataset.k = k; swapHead.replaceChildren(...["Replace ", h("b", { style: { color: COLORS[v.front] } }, COUNTIES[v.trio[v.front]]), " with", aimed ? [" ", h("b", {}, COUNTIES[aimed])] : ""].flat()); }

  /* ---------- the list, the corner ---------- */
  const NONE = (y) => gap("unreported", `${y} unavailable`), val = (m, c, y) => (m.years.includes(y) ? get(m.id, c, y)?.v ?? WITHHELD : NONE(y));
  const cur$ = () => M(now().open), COUNT = { death: "Deaths", job: "Jobs", application: "Applications" };
  const columns = [
    { id: "county", head: "County", value: (r) => COUNTIES[r.id] },
    { id: "value", get head() { return cur$().name; }, get unit() { return cur$().kind || cur$().unit; }, get of() { return cur$().unit; }, get decimals() { return now().places; }, get means() { return cur$().means; }, value: (r) => r.v },
    { id: "apart", get head() { const v = now(); return `From ${COUNTIES[v.trio[v.front]]}`; }, get of() { return cur$().kind === "%" ? "points" : cur$().unit; }, value: (r) => r.apart, show: (x) => (x === 0 ? "0" : `${x > 0 ? "+" : "\u2212"}${say(cur$(), { v: Math.abs(x) }, now().places).replace("%", "")}`) },
    { id: "n", get head() { const c = cur$().count; return COUNT[c[0]] ?? (cur$().id === "gdp" ? "Total GDP" : "Total income"); }, get unit() { return cur$().count; }, value: (r) => r.n },
    { id: "basis", head: "Basis", value: (r) => r.basis },
    { id: "state", head: "State", value: (r) => STATE(r.id) },
  ];
  const does = () => ({ v: now(), colors: COLORS, count: beds, mark: (i) => s("svg", { width: 16, height: 16, viewBox: "-8 -8 16 16" }, s("path", { d: SEAT[i](6), fill: COLORS[i] })), replace: (k, c) => { closeSheet(true); swapIn(k, c); }, forward: (i) => { closeSheet(true); bring(i); }, map: (i) => { closeSheet(true); if (table.isOpen && table.el.dataset.mode === "foot") table.close(); openMap(i); }, hospitals: (c, by) => openHospitals(c, by) });
  const care = hospitalPanel({ all: hospitals, colors: COLORS, mark: (i) => does().mark(i), pick: (c) => state.set({ care: c }), close: () => shutHospitals() });
  const table = list({
    name: "Counties", things: ["county", "counties"], columns, sort: ["value", "down"], needs: 860, search: (r) => [STATE(r.id), STATE(r.id) === "Pennsylvania" ? "PA" : "NJ"],
    mark: (r) => { const i = now().trio.indexOf(r.id); return i < 0 ? s("svg", { width: 16, height: 16, viewBox: "-8 -8 16 16" }, s("path", { d: "M0 -6V6", stroke: "var(--field)", "stroke-width": 1.5 })) : s("svg", { width: 16, height: 16, viewBox: "-8 -8 16 16" }, s("path", { d: SEAT[i](6), fill: COLORS[i] })); },
    record: (r) => { const y = now().year; return { facts: MEASURES.filter((m) => m.id !== now().open && m.years.includes(y)).map((m) => { const d = get(m.id, r.id, y); return [m.name, d?.v == null ? WITHHELD : `${say(m, d)} ${m.unit}${d.modeled ? ", modeled" : ""}`]; }), more: h("p", { class: "acts" }, countyActs(r.id, does(), "ev-act")), links: [[`Hospitals in ${county(r.id)}`, commons(`?view=hospital-index&county=${r.id}`)]] }; },
    where: (id) => fan[ORDER.indexOf(id)]?.g, onchoose: (id) => state.set({ place: id ?? "" }, { replace: true }), onpoint: (id) => { spot = id; light(); },
  });
  /** The difference between the two figures as they are shown, so that the row adds up. The download has them unrounded. */
  const shownGap = (m, a, b, p) => +(round(a, p) - round(b, p)).toFixed(p);
  function fill(v) {
    const m = M(v.open), lead = get(m.id, v.trio[v.front], v.year)?.v, has = m.years.includes(v.year);
    const all = ORDER.map((id) => { const d = get(m.id, id, v.year), x = val(m, id, v.year); return { id, v: x, apart: d?.v == null || lead == null ? (has ? WITHHELD : NONE(v.year)) : shownGap(m, d.v, lead, v.places), n: !has ? NONE(v.year) : d?.n ?? WITHHELD, basis: !has ? NONE(v.year) : d?.v == null ? WITHHELD : d.modeled ? "modeled" : "reported" }; });
    table.set({ rows: v.only ? all.filter((r) => v.trio.includes(r.id)) : all, total: 9, only: v.only ? { says: "the three compared", clear: () => state.set({ only: false }) } : null, chosen: v.place && (!v.only || v.trio.includes(v.place)) ? v.place : null });
  }
  const FROM = [["Mapping Injury, Overdose, and Violence, December 7, 2026 release", "https://data.cdc.gov/d/psx4-wq38", "CDC"], ["Quarterly Census of Employment and Wages", "https://www.bls.gov/cew/", "BLS"], ["Personal Income by County", "https://www.bea.gov/data/income-saving/personal-income-by-county", "BEA"], ["GDP by County", "https://www.bea.gov/data/gdp/gdp-by-county", "BEA"], ["Business Formation Statistics", "https://www.census.gov/econ/bfs/", "Census Bureau"]];
  const acts = corner({ reset: () => state.reset(), download: () => save(), list: table, source: () => ({
    cite: cite(), from: [links([...FROM, ["Hospital Provider Cost Report, 2024 file (CSV)", "https://data.cms.gov/sites/default/files/2026-10/46b1f5a0-a9dd-4431-beee-2ee7194b4135/CostReport_2024_Final.csv", "CMS, for hospital staff"]])],
    counted: ["Deaths are counted by the county where the person lived. Income is counted where people live; jobs, pay and output where the work is. Output and business applications are divided by residents.", "Pay covers private and government jobs. Job shares are of private jobs, so government hospitals are outside them. Staff in a cost report cover the hospital’s own year and are not the same count.", "Some firearm deaths are also homicides or suicides."],
    marks: [{ mark: gapMark("withheld"), text: "Withheld by the Bureau of Labor Statistics." }, { mark: s("svg", { width: 14, height: 14, viewBox: "-8 -8 16 16" }, s("path", { d: SEAT[0](6), fill: "none", stroke: "currentColor", "stroke-width": 2 })), text: "Modeled by CDC, because deaths are few. CDC withholds the count." }],
    credit: "U.S. Bureau of Economic Analysis; U.S. Bureau of Labor Statistics; U.S. Census Bureau; Centers for Medicare & Medicaid Services; CDC National Center for Injury Prevention and Control, free at data.cdc.gov. No endorsement by CDC, ATSDR, HHS or the U.S. government is implied." }) });
  const field = h("div", { id: "field" }, svg, panel); host.replaceChildren(bar, field, acts.el);
  table.onopen = (is) => { if (state.value.list !== is) state.set(is ? { list: true, care: "" } : { list: false }, { replace: true }); };

  /* ---------- motion ---------- */
  let G = null, cur = null, raf = 0, hold = null, hot = -1, spot = null, seatOf = {};
  const part = (t, a, b) => bez(Math.max(0, Math.min(1, (t - a) / (b - a))));
  function carry(ms = 620) {
    const v = now(), to = layout({ G, v, get, shapes, held: !!hold, order: hold?.order }), from = cur; cancelAnimationFrame(raf); dress(v, to);
    if (!from || still.matches || !ms) { paint(cur = to); keep(); return settle(); }
    svg.classList.add("moving"); const map = from.map !== to.map, t0 = performance.now(), step = (n) => {
      const t = Math.min(1, Math.max(0, (n - t0) / ms)), e = bez(t); cur = between(from, to, e); cur.said = to.said; cur.order = to.order;
      if (map) cur.map = from.map + (to.map - from.map) * (to.map ? part(t, 0, .75) : part(t, .25, 1)); else regroup(from, to, t);
      paint(cur); keep(); if (t < 1) raf = requestAnimationFrame(step); else settle();
    };
    raf = requestAnimationFrame(step);
  }
  /** The three travel. The other six leave their old places before they stand in the new ones, so that no name crosses another. */
  function regroup(from, to, t) {
    const trio = now().trio, first = t < .5, side = first ? from : to, moved = Math.round(from.open) !== to.open; cur.open = side.open; cur.fanO = moved ? (first ? 1 - part(t, 0, .4) : part(t, .55, 1)) : 1;
    ORDER.forEach((c, j) => { const a = from.fan[j], b = to.fan[j]; if (trio.includes(c) || (Math.abs(a.x - b.x) < .5 && Math.abs(a.vy - b.vy) < .5)) return; const p = first ? a : b; cur.fan[j] = { ...p, o: first ? a.o * (1 - part(t, 0, .35)) : b.o * part(t, .55, 1) }; if (!moved) Object.assign(cur.fan[j], { tx: a.tx + (b.tx - a.tx) * bez(t) }); });
  }
  /** On a phone the touched row stays under the thumb while the ones above it open and close. */
  let pin = null;
  const keep = () => { if (pin && G.phone) scrollTo({ top: cur.rows[pin.i].top - pin.y, behavior: "instant" }); scrolled(); };
  let figures = null;
  const figureOut = (i) => { const v = now(), m = MEASURES[i], k = `${i}|${v.year}|${v.places}|${v.trio}|${G.phone}`; if (figures === k) return; figures = k; const y = m.years.includes(v.year) ? v.year : nearest(m.years, v.year); ORDER.forEach((c, j) => { const d = get(m.id, c, y), mine = v.trio.includes(c), says = say(m, d, m.id === v.open ? v.places : m.least); fan[j].f.textContent = !mine && !G.phone && d?.modeled ? `${says} modeled` : says; fan[j].k.textContent = mine || G.phone ? stands(m, d) : ""; }); };
  let arrived = null;
  const settle = () => { svg.classList.remove("moving"); pin = null; const f = arrived; arrived = null; f?.(); };

  /** Everything that changes at once: words, numbers, names for a screen reader, who is in front. */
  function dress(v, to) {
    const wasMap = svg.classList.contains("map"); tell(v);
    seatOf = { ...seatOf, ...Object.fromEntries(v.trio.map((c, i) => [c, i])) };
    svg.classList.toggle("map", v.map); when.classList.toggle("map", v.map); host.classList.toggle("mapped", v.map); { const { map, list, place, care, ...kept } = state.value, { map: a, list: b, place: c, care: d, ...base } = BASE; acts.changed(JSON.stringify(kept) !== JSON.stringify(base)); }
    const o = M(v.open), has = o.years.includes(v.year); yr.big.textContent = v.year; yr.block.setAttribute("aria-valuenow", v.year); yr.block.setAttribute("aria-valuetext", has ? String(v.year) : `${v.year}, ${o.name} unavailable`);
    const Y = G.year, at = (y) => Y.x0 + ((Y.x1 - Y.x0) * (y - FIRST)) / SPANS, ys = o.years;
    yr.have.setAttribute("d", `M${at(ys[0])} ${Y.ruler}H${at(ys.at(-1))}`); yr.ticks.setAttribute("d", YEARS.map((y) => `M${n1(at(y))} ${Y.ruler - (ys.includes(y) ? 6 : 3)}v${ys.includes(y) ? 12 : 6}`).join(""));
    /* the years at the two ends are the first and last with figures; beside each, the figure of the county in front */
    [[yr.a, yr.av, ys[0], 0], [yr.z, yr.zv, ys.at(-1), 1]].forEach(([t, f, y, last]) => { const d = get(o.id, v.trio[v.front], y), text = G.phone || d?.v == null ? "" : say(o, d), w = wide(text, 13, 600), wy = wide(String(y), 13), all = wy + (text ? w + 5 : 0), x = G.phone ? at(y) - wy / 2 : last ? Math.min(Y.x1 + 12, at(y) + wy / 2 + 8) - all : Math.max(Y.x0 - 4, at(y) - wy / 2 - 8); t.textContent = y; t.setAttribute("x", n1(x)); f.textContent = text; f.setAttribute("class", `t1 y-fig s${v.front}`); f.setAttribute("x", n1(x + wy + 5)); });
    v.trio.forEach((c, i) => {
      const o = names[i], front = i === v.front, D = doing[i], whole = `Replace ${COUNTIES[c]}`, n = `${beds(c)} ${beds(c) === 1 ? "hospital" : "hospitals"} now`; o.t.textContent = COUNTIES[c]; o.t.style.fontWeight = front ? 600 : 400; o.st.textContent = POST(c); o.g.setAttribute("aria-label", county(c)); o.g.setAttribute("aria-pressed", front); o.c = c; o.front = front;
      D.swap.a.textContent = whole; D.swap.w = wide(whole, 16); D.care.a.textContent = n; D.care.w = wide(n, 16);
      D.swap.g.setAttribute("aria-label", whole); D.swap.g.setAttribute("aria-expanded", v.map); D.care.g.setAttribute("aria-label", `${n} in ${county(c)}`); D.care.g.setAttribute("aria-expanded", v.care === c); for (const q of [D.swap, D.care]) q.g.tabIndex = front && !v.map ? 0 : -1; D.g.style.pointerEvents = front ? "" : "none"; if (front) D.g.removeAttribute("aria-hidden"); else D.g.setAttribute("aria-hidden", "true");
    });
    MEASURES.forEach((m, i) => {
      const r = rails[i], R = to.rows[i], q = to.said[i], on = R.on > 0, open = R.open > 0, fig = v.trio.map((c) => `${COUNTIES[c]} ${say(m, get(m.id, c, v.year))}`).join(", "), folded = R.show && !on, text = folded && !open ? ["Deaths"] : q.name;
      r.g.setAttribute("aria-checked", open); r.g.tabIndex = open && !v.map ? 0 : -1; r.g.style.display = r.say.style.display = R.show ? "" : "none"; r.g.setAttribute("aria-label", on ? `${m.name}, ${m.unit}. ${fig}` : `${open ? m.name : "Deaths"}, ${v.year} unavailable`); r.say.classList.toggle("open", open);
      r.text.forEach((t, k) => { const mine = k < text.length ? text[k] : open ? q.more[k - text.length] : ""; t.textContent = mine ?? ""; t.setAttribute("class", k < text.length ? "w" : "unit"); t.setAttribute("x", G.M); t.setAttribute("y", k * q.step + (G.phone && k >= text.length ? 1 : 0)); }); r.down = (text.length + (open ? q.more.length : 0)) * q.step + (q.toggleBelow ? 32 : 0);
      r.wide = Math.max(...text.map((t) => wide(t, 16, open ? 600 : 400))); r.tall = text.length * q.step; if (R.show) r.end.textContent = q.end; r.own.style.display = open && on && m.own && !G.phone ? "" : "none"; r.end.style.display = R.show ? "" : "none";
      v.trio.forEach((c, k) => { const d = get(m.id, c, v.year), x = marks[k].all[i]; if (on) { x.t.textContent = d?.v == null ? "withheld" : ending(m, d); x.p.classList.toggle("guess", !!d?.modeled); x.b.classList.toggle("guess", !!d?.modeled); } x.t.classList.toggle("first", k === v.front); x.f.setAttribute("d", shapes.all[c].d); x.f.dataset.top = to.flag[k][i].o; x.g.dataset.part = on && d?.v != null ? (d.v / R.max).toFixed(3) : ""; x.g.dataset.rank = on && d?.v != null ? 1 + v.trio.filter((q) => (get(m.id, q, v.year)?.v ?? -1) > d.v).length : ""; });
    });
    only.t.textContent = countyToggle(v.only); only.w = wide(only.t.textContent, 16, 600); only.g.style.display = has && !v.map ? "" : "none";
    { const none = to.fold.o > 0, near = nearest(M("overdose").years, v.year), big = none && !has && !G.phone; fold.g.style.display = none && !v.map ? "" : "none"; fold.say.textContent = has && !G.phone ? `${v.year} unavailable` : has ? `${v.year} unavailable` : `Deaths: ${v.year} unavailable`; fold.say.style.fontSize = big ? "22px" : ""; fold.go.t.textContent = `View ${near}`; fold.go.t.style.fontSize = big ? "22px" : ""; fold.go.w = wide(`View ${near}`, big ? 22 : 16, 600); fold.x = wide(fold.say.textContent, big ? 22 : 16) + (big ? 24 : 18); }
    ORDER.forEach((c, j) => {
      const m = o, d = get(m.id, c, v.year), k = v.trio.indexOf(c), q = fan[j], b = behind(m, d); q.g.setAttribute("class", `one${k >= 0 ? ` in s${k}` : ""}${c === v.place ? " at" : ""}${d?.v == null ? " no" : ""}`); q.g.setAttribute("aria-label", `${county(c)}, ${has ? `${say(m, d, v.places)}${d?.v == null ? "" : ` ${m.unit}`}${b ? `, ${b}` : ""}` : `${v.year} unavailable`}`); q.g.tabIndex = v.map || to.fan[j].o < .5 ? -1 : 0; q.stem.style.display = q.n.style.display = k >= 0 ? "none" : "";
      const L = land[j]; L.g.setAttribute("class", `land${k >= 0 ? ` in s${k}` : seatOf[c] !== undefined && !v.map ? ` s${seatOf[c]} out` : ""}${v.map && k === v.front ? " going" : ""}${k >= 0 && has && d?.v == null && !v.map ? " kept" : ""}`); L.g.tabIndex = v.map ? 0 : -1; L.g.setAttribute("aria-label", v.map && k < 0 ? `Replace ${COUNTIES[v.trio[v.front]]} with ${COUNTIES[c]}` : county(c)); if (v.map) L.g.removeAttribute("aria-hidden"); else L.g.setAttribute("aria-hidden", "true"); L.g.setAttribute("aria-disabled", String(k >= 0 && k !== v.front));
      tags[j].a.textContent = k >= 0 ? "" : COUNTIES[c]; const short = !has ? "" : G.phone && m.kind === "$" && d?.v > 999 ? `$${Math.round(d.v / 1000)}K` : say(m, d, v.places); tags[j].b.textContent = short; tags[j].g.setAttribute("class", `tag${k >= 0 ? ` in s${k}` : ""}${d?.modeled ? " guess" : ""}${has && d?.v == null ? " no" : ""}`); tags[j].share = has ? (d?.v ?? 0) / m.max : 0; tags[j].w = Math.max(k >= 0 ? 0 : wide(COUNTIES[c], G.phone ? 13 : 16), has && d?.v == null ? wide(short, G.phone ? 13 : 16) : wide(short, G.phone ? 16 : 22, 600));
    });
    for (const i of [0, 1, 2].sort((a, b) => (a === v.front) - (b === v.front))) { gThreads.append(threads[i].g); gMarks.append(marks[i].g); gPast.append(yr.past[i].g); }
    /* the swap */
    panel.hidden = !v.map; if (v.map) { if (!wasMap) { seek.input.value = ""; aimed = hand = null; rest = last; } head(v); stay.textContent = `Keep ${COUNTIES[v.trio[v.front]]}`; for (const r of rows) { const k = v.trio.indexOf(r.c); r.b.disabled = k >= 0; r.b.style.setProperty("--c", k >= 0 ? COLORS[k] : ""); r.b.classList.toggle("in", k >= 0); r.f.textContent = has ? say(o, get(o.id, r.c, v.year), v.places) : ""; } panel.style.top = `${G.phone ? 54 : G.nameY - 18}px`; } sift();
    fill(v); light();
  }

  function paint(S) {
    const f = G.phone, op = 1 - Math.min(1, S.map * 1.7), Y = G.year, hx = hold?.x ?? Y.x0 + ((Y.x1 - Y.x0) * S.year) / SPANS, v = now(), place = (n, x, y) => n.setAttribute("transform", `translate(${n1(x)} ${n1(y)})`), fade = (n, o) => { n.style.opacity = o.toFixed(2); n.style.visibility = o < .02 ? "hidden" : ""; };
    svg.setAttribute("viewBox", `0 0 ${G.W} ${n1(S.tall)}`); svg.style.height = `${n1(S.tall)}px`; rows_.style.opacity = op.toFixed(2); rows_.style.display = op < .02 ? "none" : "";
    place(yr.block, hx, Y.ruler);
    { const step = (Y.x1 - Y.x0) / SPANS, k = Math.max(0, Math.min(SPANS, (hx - Y.x0) / step)), a = Math.floor(k), b = Math.min(SPANS, a + 1); yr.zero.setAttribute("d", `M${Y.x0} ${n1(Y.floor)}H${Y.x1}`); yr.at.setAttribute("d", `M${n1(hx)} ${n1(Y.roof - 4)}V${Y.ruler - 13}`);
      S.past.forEach((row, i) => { const o = yr.past[i], F = S.front[i]; let d = "", g = ""; row.forEach((q, j) => { const x = n1(Y.x0 + step * j); if (q.k > .5) { d += `${j && row[j - 1].k > .5 ? "L" : "M"}${x} ${n1(q.y)}`; if (q.q > .5) g += `M${n1(+x - 2.5)} ${n1(q.y)}a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0z`; } }); o.l.setAttribute("d", d); o.l.style.strokeWidth = `${1.4 + F * 1.2}px`; o.o.setAttribute("d", g); const on = row[a].k > .5 && row[b].k > .5 || row[Math.round(k)].k > .5; o.m.classList.toggle("guess", row[Math.round(k)].q > .5); o.m.setAttribute("d", on ? SEAT[i](3.4 + F) : ""); place(o.m, hx, row[a].y + (row[b].y - row[a].y) * (k - a)); }); }

    /* the rows */
    MEASURES.forEach((m, i) => {
      const R = rails[i], r = S.rows[i], o = r.open, X1 = G.X1, live = r.on * r.show; place(R.g, 0, r.c); place(R.say, 0, r.ly); R.say.style.opacity = r.show.toFixed(2);
      box(R.hit, G.M - 12, r.top - r.c, G.W - 2 * G.M + (f ? 24 : 40), r.h); box(R.r, G.M - 7, r.ly - r.c - 18, R.wide + 14, R.tall + 4);
      R.grid.setAttribute("d", f ? "" : [1, 2, 3, 4].map((k) => `M${n1(G.X0 + ((X1 - G.X0) * k) / 4)} ${n1(r.top - r.c)}v${n1(r.h)}`).join("")); R.grid.style.opacity = Math.max(0, (1 - 2 * o) * live);
      R.axis.setAttribute("d", o > .5 ? (f ? "" : `M${n1(G.X0)} -9V9`) : f ? `M${n1(G.X0)} ${n1(-G.lane * 1.5 - 1)}v${n1(G.lane * 3 + 2)}` : `M${n1(G.X0)} ${n1(r.top - r.c)}v${n1(r.h)}`); R.axis.style.opacity = live;
      R.line.setAttribute("d", f ? "" : `M${n1(G.X0)} 0H${n1(X1)}M${n1(X1)} -5V5`); R.line.style.opacity = o * live;
      R.end.setAttribute("x", n1(f ? X1 + 6 : X1 + 9)); R.end.setAttribute("text-anchor", f ? "end" : "start"); R.end.setAttribute("y", n1(f ? r.top + 20 : r.c + 4.5)); R.end.style.opacity = live; R.own.setAttribute("x", n1(X1 + 9)); R.own.setAttribute("y", n1(r.c - 13)); R.own.style.opacity = Math.max(0, o * 2 - 1);
      R.lanes.forEach((q, s) => { const L = S.lane[s][i]; box(q, G.X0, L.y - r.c - G.lane / 2, L.k > .5 ? L.x - G.X0 + 90 : 90, o > .5 ? 0 : G.lane); });
      let rung = ""; S.tick[i].forEach((t, j) => { const c = ORDER[j], q = S.fan[j], six = t.six * t.k * live * o, spotted = c === (spot ?? v.place) && !v.trio.includes(c) && t.k * live > .5, T = R.ticks[j]; T.classList.toggle("at", spotted); if (f && o > .5) { T.setAttribute("d", six > .02 ? `M${n1(t.x)} ${n1(q.ty - r.c - 7)}v14` : ""); if (six > .5 && q.o > .5) rung += `M${G.X0} ${n1(q.ty - r.c)}H${n1(Math.min(t.x, q.stop ?? t.x))}`; } else T.setAttribute("d", spotted && o < .5 ? `M${n1(t.x)} ${n1(-r.h / 2 + 3)}V${n1(r.h / 2 - 3)}` : six > .02 ? `M${n1(t.x)} ${n1(-7 * six)}V${n1(7 * six)}` : ""); }); R.rungs.setAttribute("d", rung);
    });
    { const end = S.rows.at(-1); place(nought, G.X0 - 12 * end.open, S.floor + 14 + (end.c + 4.5 - S.floor - 14) * end.open); } nought.style.display = f ? "none" : ""; place(high, S.high.x, S.high.y); fade(high, S.high.o ** 3 * S.fanO);
    { const i = Math.round(S.open), r = S.rows[i], y = r.ly + rails[i].down + (f ? -20 : 0), x = f ? G.X1 + 6 - only.w : G.M; fade(only.g, S.fanO * op); only.t.setAttribute("x", n1(x)); only.t.setAttribute("y", n1(y)); box(only.hit, x - 6, y - (f ? 26 : 18), only.w + 12, f ? 40 : 26); box(only.r, x - 5, y - 17, only.w + 10, 24); }
    { place(fold.g, S.fold.x, S.fold.y); fade(fold.g, S.fold.o ** 2); const x = fold.x ?? 0; fold.go.t.setAttribute("x", n1(x)); box(fold.go.hit, x - 6, -26, fold.go.w + 12, 40); box(fold.go.r, x - 5, -21, fold.go.w + 10, 30); }

    /* the bars, their ends, and whose is longest */
    marks.forEach((K, s) => S.lane[s].forEach((L, i) => {
      const o = K.all[i], r = S.rows[i], q = S.flag[s][i], live = r.show * r.on; o.g.style.display = live < .02 ? "none" : ""; o.g.style.opacity = live.toFixed(2);
      const e = o.b.classList.contains("guess") ? 1 : 0, hh = Math.max(0, L.h - 1.5 * e); o.b.setAttribute("d", L.h > .1 && L.k > .02 ? `M${n1(G.X0 + e)} ${n1(L.y - hh / 2)}H${n1(L.x)}v${n1(hh)}H${n1(G.X0 + e)}z` : "");
      place(o.p, L.x, L.y); o.p.setAttribute("d", L.k > .02 ? SEAT[s](+n1(L.r * L.k)) : ""); place(o.w, G.X0 + 9, L.y); o.w.setAttribute("d", L.w > .5 ? SEAT[s](5) : ""); place(o.t, L.k > .5 ? L.x + 13 : G.X0 + 20, L.y + 4.6); fade(o.t, L.o ** 2);
      o.f.setAttribute("transform", `translate(${n1(q.x)} ${n1(q.y)}) scale(${q.s.toFixed(3)})`); fade(o.f, q.o);
    }));
    { const i = Math.round(S.open), x = v.trio.map((_, s) => S.lane[s][i]).filter((q) => q.k > .5).map((q) => q.x); span.setAttribute("d", !f && x.length > 1 ? `M${n1(Math.min(...x))} ${n1(S.rows[i].c)}H${n1(Math.max(...x))}` : ""); fade(span, S.fanO * S.rows[i].on); }
    threads.forEach((T, s) => { const q = S.thread[s], F = S.front[s], h = q.y1 - q.y0; T.p.setAttribute("d", f ? "" : `M${n1(q.x0)} ${n1(q.y0)}C${n1(q.x0)} ${n1(q.y0 + h * .62)} ${n1(q.x1)} ${n1(q.y1 - h * .72)} ${n1(q.x1)} ${n1(q.y1)}`); T.p.style.strokeWidth = `${2 + 1.6 * F}px`; fade(T.g, q.o * S.fanO); T.p.dataset.to = v.open; });

    /* the three counties */
    names.forEach((o, i) => {
      const b = S.block[i], F = S.front[i], w = wide(o.t.textContent, b.ns, o.front ? 600 : 400) - (b.ns > 20 ? o.t.textContent.length * b.ns * .01 : 0), r = b.ns * .03 + 1, y = b.ns * .25, st = f ? 13 : 13; place(o.g, b.x, b.y); fade(o.t, S.map > .02 ? 1 : S.fanO); fade(o.st, S.map > .02 ? 1 : S.fanO); fade(o.rule, S.map > .02 ? 1 : S.fanO); o.t.style.fontSize = `${n1(b.ns)}px`; o.st.setAttribute("x", n1(w + (f ? 4 : 7)));
      const lead = f && S.map < .5 ? b.tx : 0; o.t.setAttribute("x", lead); o.st.setAttribute("x", n1(lead + w + (f ? 4 : 7))); o.rule.setAttribute("d", F > .01 ? `M${lead} ${n1(y)}h${n1(w * F)}v${n1(r)}h${n1(-w * F)}z` : "");
      const wd = Math.max(44, lead + w + 10 + wide("PA", st)); box(o.hit, -6, -b.ns - 2, wd + 8, b.ns + 12); box(o.r, lead - 4, -b.ns, wd - lead + 4, b.ns * 1.4); box(o.swap, f ? 0 : -4, f ? -14 : b.ns * .3, f ? 74 : b.z.w + 10, S.map > .5 ? 0 : f ? 72 : b.sy + b.z.h / 2 - b.y - b.ns * .3);
      const D = doing[i], show = S.fanO * Math.max(0, F * 2 - 1) * (1 - Math.min(1, S.map * 3)); D.g.style.opacity = show.toFixed(2); D.g.style.display = show > .02 || (o.front && !v.map) ? "" : "none"; place(D.g, b.x + b.ax, b.y + b.ay);
      [[D.swap, 0, 0], [D.care, f ? D.swap.w + (G.W < 375 ? 14 : 28) : 0, f ? 0 : b.as ?? 0]].forEach(([q, x, y]) => { q.a.setAttribute("x", x); q.a.setAttribute("y", n1(y)); q.sign.setAttribute("d", wordSign(x, q.w, y, 16, q === D.swap ? S.map : +(v.care === o.c))); const tap = f || !mouse.matches ? 40 : Math.min(30, b.as ?? 30); box(q.hit, x - 6, y - 5.5 - tap / 2, q.w + 12, tap); box(q.r, x - 5, y - 18, q.w + 10, 26); });
    });
    figureOut(Math.round(S.open));
    S.fan.forEach((q, j) => {
      const o = fan[j], mine = v.trio.includes(o.c), a = q.o * (mine ? S.fanO : 1) * (1 - Math.min(1, S.map * 2.5)); o.g.style.opacity = a.toFixed(2); o.g.style.display = a < .02 ? "none" : ""; o.g.style.pointerEvents = a < .5 ? "none" : "";
      const anchor = mine || f ? "start" : "middle"; for (const t of [o.n, o.f, o.k]) t.setAttribute("text-anchor", anchor); place(o.n, q.nx, q.ny); o.n.style.fontSize = o.n.style.fontSize = f ? "16px" : "13px"; place(o.f, q.x, q.vy); o.f.style.fontSize = `${n1(q.vs)}px`; place(o.k, q.cx, q.cy);
      const y0 = q.ny - 12, y1 = q.ty + 8; o.stem.setAttribute("d", f || mine || o.g.classList.contains("no") ? "" : `M${n1(q.tx)} ${n1(y1)}v${n1(Math.min(3, (y0 - y1) / 3))}L${n1(q.x)} ${n1(y0 - 2)}V${n1(y0)}`); for (const r of [o.hit, o.r]) box(r, q.bx, q.by, q.bw, q.bh);
    });
    S.shape.forEach((q, j) => {
      const L = land[j], i = v.trio.indexOf(L.c), sh = shapes.all[L.c]; place(L.g, q.x, q.y); L.p.setAttribute("transform", `scale(${q.s.toFixed(4)})`); L.g.style.opacity = i < 0 && S.map < .02 ? 0 : Math.sqrt(q.o).toFixed(2); L.g.style.display = q.o < .01 ? "none" : "";
      const T = tags[j], x = q.x + sh.heart[0] * q.s, y = q.y + sh.heart[1] * q.s, w = T.w ?? 0, own = i >= 0, away = L.c === "42101" && (f || w > 60), long = f ? 64 : 60, at = away ? (f ? [G.W * .1, q.y + (sh.h * q.s) / 2 + 76] : [q.x - sh.w * q.s * 2.1, q.y + (sh.h * q.s) / 2 + 28 * q.s]) : [x - w / 2 + (f ? NUDGE[L.c]?.[0] ?? 0 : L.c === "42101" ? -6 : 0), y + (own ? (f ? 2 : 4) : f ? 8 : 12) + (f ? NUDGE[L.c]?.[1] ?? 0 : 0)];
      T.g.classList.toggle("out", away); place(T.g, at[0], at[1]); T.a.setAttribute("y", f ? -17 : -23); T.b.setAttribute("y", 0); T.bar.setAttribute("d", T.share ? `M0 ${f ? 6 : 8}h${n1(T.share * long)}v${f ? 4 : 6}h${n1(-T.share * long)}z` : ""); T.lead.setAttribute("d", away ? `M${n1(Math.max(T.share * long, w) + 7)} ${f ? 8 : 11}L${n1(q.x + sh.foot[0] * q.s - at[0])} ${n1(q.y + sh.foot[1] * q.s - at[1] - 3)}` : "");
    });
    gTags.setAttribute("opacity", Math.max(0, S.map * 4 - 3).toFixed(2)); gTags.style.display = S.map > .75 ? "" : "none";
    panel.style.opacity = Math.max(0, Math.min(1, (S.map - .6) * 2.5)).toFixed(2);
  }

  /* ---------- touches ---------- */
  function bring(i) { if (i !== now().front) state.set({ front: i + 1, map: false }); }
  let opened = false;
  /** One place goes and another comes. The measure, the year and who is in front stay. */
  function swapIn(k, c, o) { const v = now(), trio = [...v.trio], was = trio[k]; if (trio.includes(c)) return; trio[k] = c; state.set({ county: trio[0], with: trio.slice(1), place: "", map: false, care: v.care === was ? c : v.care }, o); announce(`${COUNTIES[c]} replaced ${COUNTIES[was]}`); }
  function touchSeat(i) { const v = now(); if (i === v.front) return; if (v.map) state.set({ front: i + 1 }, { replace: true }); else bring(i); }
  function touchSwap(i) { if (now().map) shut(); else openMap(i); }
  function openMap(i) { opened = true; if (scrollY > 40) scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" }); state.set({ front: i + 1, map: true }); if (mouse.matches) seek.input.focus({ preventScroll: true, focusVisible: false }); }
  function shut() { const i = now().front; if (opened) { opened = false; history.back(); } else state.set({ map: false }, { replace: true }); returnTo = doing[i].swap.g; if (!now().map) home(); }
  let returnTo = null; const home = () => { const g = returnTo; returnTo = null; if (g) { g.parentNode.style.display = ""; g.focus({ preventScroll: true, focusVisible: false }); } };
  function touchLand(c) { const v = now(); if (!v.map) return; const i = v.trio.indexOf(c); if (i === v.front) return shut(); if (i >= 0) return; opened = false; swapIn(v.front, c, { replace: true }); names[v.front].g.focus({ preventScroll: true, focusVisible: false }); }
  /** A county on the open rail opens its record; in the list, when that is open. Nothing is swapped until it is said which goes. */
  function touchCounty(c) {
    const v = now(), m = M(v.open), d = get(m.id, c, v.year); if (table.isOpen) return state.set({ place: v.place === c ? "" : c }, { replace: true });
    const by = fan[ORDER.indexOf(c)].g; if (sheetOpen(by)) return closeSheet(true); openSheet(by, countyCard(c, { ...does(), m, d, year: v.year, value: say(m, d, v.places), stands: behind(m, d) }), { focus: undefined });
  }
  /** The hospitals stand beside the drawing, so that the rail and the three counties stay in sight; along the foot where there is no room beside. */
  let opener = null;
  function openHospitals(c, by) { if (now().care === c && care.isOpen) return shutHospitals(); opener = by.closest(".k-sheet") ? fan[ORDER.indexOf(c)].g : by.closest(".ev-list") ? acts.list : by; closeSheet(); state.set({ care: c, list: false }); care.el.focus({ preventScroll: true }); if (care.foot) { const b = svg.getBoundingClientRect(), r = cur.rows[cur.open | 0]; scrollBy({ top: b.top + r.top - bar.offsetHeight - 4, behavior: still.matches ? "instant" : "smooth" }); } }
  function shutHospitals() { state.set({ care: "" }); const to = opener?.isConnected ? opener : doing[now().front].care.g; opener = null; to.focus({ preventScroll: true, focusVisible: false }); }
  function showHospitals() { const v = now(); care.show(v.care, v.trio); }
  function touchRail(i) { const m = MEASURES[i]; if (m.id === now().open) return; pin = { i, y: cur.rows[i].top - scrollY }; state.set({ measure: m.id }); }
  /** Arrow keys on the map go to the nearest county that way. */
  function walk(e, c) {
    if (e.key === "Escape") { e.preventDefault(); return shut(); } const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); const a = shapes.all[c]; let best = null;
    for (const o of ORDER) { if (o === c) continue; const b = shapes.all[o], x = b.cx - a.cx, y = b.cy - a.cy, on = x * d[0] + y * d[1], off = Math.abs(x * d[1] - y * d[0]); if (on > 0 && on > off * .5 && (!best || on + off * 1.5 < best.w)) best = { o, w: on + off * 1.5 }; }
    if (best) land[ORDER.indexOf(best.o)].g.focus();
  }
  addEventListener("keydown", (e) => { if (e.key === "Escape" && now().map && !e.defaultPrevented) shut(); });
  /** A county under the pointer, under a finger or in focus is lit in every row; the other two step back. */
  function hover(node, seat) { const on = () => { hot = seat(); light(); }, off = () => { hot = -1; light(); }; node.addEventListener("pointerenter", on); node.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && off()); node.addEventListener("focus", () => node.matches(":focus-visible") && on()); node.addEventListener("blur", off); }
  addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" && hot >= 0 && !e.target.closest?.(`.s${hot}, .lane`)) { hot = -1; light(); } }, true);
  function light() {
    const v = now(), i = hot >= 0 ? hot : v.trio.indexOf(spot), at = spot ?? v.place; svg.classList.toggle("lit", i >= 0 && !v.map);
    [marks, threads, names].forEach((set) => set.forEach((T, k) => T.g.classList.toggle("hot", k === i))); v.trio.forEach((c, k) => { land[ORDER.indexOf(c)].g.classList.toggle("hot", k === i); }); ORDER.forEach((c, j) => { fan[j].g.classList.toggle("hot", v.trio.indexOf(c) === i && i >= 0); fan[j].g.classList.toggle("at", c === at); }); if (cur) paint(cur);
  }

  /* the year: held, it follows the hand; let go, it finds its year */
  const toYear = (e) => { const b = when.getBoundingClientRect(), Y = G.year, x = Math.max(Y.x0, Math.min(Y.x1, e.clientX - b.left)); return { x, year: FIRST + Math.round(((x - Y.x0) / (Y.x1 - Y.x0)) * SPANS) }; };
  const setYear = (y, o) => y !== now().year && state.set({ year: String(y) }, o);
  for (const node of [yr.hit, yr.block]) {
    node.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); closeSheet(); yr.block.classList.add("quiet"); yr.block.focus({ preventScroll: true }); node.setPointerCapture(e.pointerId); const p = toYear(e); hold = { x: p.x, moved: false, order: cur.order }; if (p.year === now().year) carry(160); held(p); });
    node.addEventListener("pointermove", (e) => { if (hold) held(toYear(e)); });
    for (const t of ["pointerup", "pointercancel"]) node.addEventListener(t, () => { if (!hold) return; const x = hold.x; hold = null; if (cur) cur.year = ((x - G.year.x0) / (G.year.x1 - G.year.x0)) * SPANS; carry(320); });
  }
  function held(p) { hold.x = p.x; if (p.year !== now().year) { setYear(p.year, { replace: hold.moved }); hold.moved = true; } else if (cur) yr.block.setAttribute("transform", `translate(${n1(p.x)} ${G.year.ruler})`); }
  yr.block.addEventListener("keydown", (e) => { yr.block.classList.remove("quiet"); const y = now().year, to = { ArrowLeft: y - 1, ArrowDown: y - 1, ArrowRight: y + 1, ArrowUp: y + 1, Home: FIRST, End: LAST }[e.key]; if (to === undefined) return; e.preventDefault(); setYear(Math.max(FIRST, Math.min(LAST, to))); });

  function save() {
    const v = now(), chosen = M(v.open), counties = v.only ? v.trio : ORDER, rows = [chosen, ...MEASURES.filter((m) => m !== chosen && m.years.includes(v.year))].flatMap((m) => counties.map((c) => ({ m, c, y: v.year, d: get(m.id, c, v.year), x: val(m, c, v.year) }))), past = chosen.years.filter((y) => y !== v.year).flatMap((y) => v.trio.map((c) => ({ m: chosen, c, y, d: get(chosen.id, c, y), x: val(chosen, c, y) }))), has = (r) => r.m.years.includes(r.y), none = NONE(v.year); rows.push(...past);
    download({ file: `three-counties-${v.year}-${chosen.id}`, what: "Yearly county figures on ten measures", choices: { "Compared": v.trio.map(county).join(", "), "Brought forward": county(v.trio[v.front]), Measure: chosen.name, Year: v.year, Counties: v.only ? "the three compared" : "all nine" }, shown: `${rows.length} rows: the chosen measure first, then every other measure with ${v.year} figures, then the chosen measure in its other years for the three compared`,
      dates: `January 1 to December 31, ${v.year}, and for the last ${past.length} rows each year named; business applications are counted in whole weeks, with their own dates in the Period columns`, units: "The unit of each value is in the Unit column", definitions: [...new Set(rows.map((r) => r.m))].map((m) => `${m.name} (${m.unit}): ${m.means}`).concat("Modeled: CDC models the rate and withholds the count where deaths are few", "Withheld: the Bureau of Labor Statistics does not disclose the figure"), source: FROM.map(([t, u, by]) => `${by}, ${t}, ${u}`),
      columns: [{ head: "Measure", value: (r) => r.m.name }, { head: "County", value: (r) => county(r.c) }, { head: "State", value: (r) => STATE(r.c) }, { head: "County FIPS", value: (r) => r.c }, { head: "Year", value: (r) => String(r.y) }, { head: "Period begins", value: (r) => r.d?.begins ?? `${r.y}-01-01` }, { head: "Period ends", value: (r) => r.d?.ends ?? `${r.y}-12-31` }, { head: "Value", value: (r) => r.x }, { head: "Unit", value: (r) => (r.m.kind === "%" ? `percent ${r.m.unit}` : r.m.kind === "$" ? `dollars ${r.m.unit}` : r.m.count[0] === "death" ? `deaths ${r.m.unit}` : `applications ${r.m.unit}`) }, { head: "Behind it", value: (r) => (!has(r) ? none : r.d?.n ?? WITHHELD) }, { head: "Behind it counts", value: (r) => (r.m.count === "$B" ? "dollars" : r.m.count[1]) }, { head: "Basis", value: (r) => (!has(r) ? none : r.d?.v == null ? WITHHELD : r.d.modeled ? "modeled" : "reported") }, { head: "Compared here", value: (r) => (v.trio.includes(r.c) ? "yes" : "no") }], rows });
  }

  /* ---------- size and state ---------- */
  function size() {
    const W = Math.min(1680, Math.max(320, Math.floor(host.parentElement.clientWidth))), foot = table.isOpen && table.el.dataset.mode === "foot" ? table.el.offsetHeight : care.foot, room = innerHeight - foot, phone = W < 860, small = !phone && (room < 790 || W < 1240);
    host.classList.toggle("small", phone); host.classList.toggle("short", small); const line = room < 790 ? 74 : 112, roll = phone || room - line < 560, high = phone ? 0 : line + (roll ? 26 : 0); host.classList.toggle("roll", roll); bar.style.height = phone ? "" : `${high}px`;
    G = frame(W, room - high); const Y = G.year; for (const q of [svg, when]) q.classList.toggle("phone", G.phone); when.style.height = `${G.phone ? 98 : line}px`; host.style.setProperty("--m", `${G.M}px`); panel.style.setProperty("--w", `${G.X0 - G.M - 14}px`); bar.style.setProperty("--cut", `${W - Y.x0 + 110}px`);
    yr.big.setAttribute("x", Y.x); yr.big.setAttribute("text-anchor", phone ? "start" : "end"); yr.big.setAttribute("y", Y.y); yr.base.setAttribute("d", `M${Y.x0} ${Y.ruler}H${Y.x1}`); for (const t of [yr.a, yr.z, yr.av, yr.zv]) t.setAttribute("y", n1(Y.ruler + Y.lab));
    box(yr.hit, Y.x0 - 16, Y.ruler - 20, Y.x1 - Y.x0 + 32, 40); host.style.setProperty("--foot", `${G.phone ? 0 : G.foot - 10}px`);
    G.seat.forEach((x, i) => bar.style.setProperty(`--x${i}`, `${n1(x)}px`)); figures = null; carry(0);
  }
  state.subscribe(() => { if (state.value.list !== table.isOpen) state.value.list ? table.open(acts.list, { quiet: true }) : table.close(); showHospitals(); carry(hold ? 200 : 620); if (returnTo && !now().map) home(); });
  /* The page arrives once: the counties stand there, and every bar is drawn out from zero to its figure. */
  size(); if (state.value.list) table.open(acts.list, { quiet: true }); showHospitals();
  let was = `${host.parentElement.clientWidth}|${innerHeight}`; const again = () => { const is = `${host.parentElement.clientWidth}|${G.phone ? 0 : innerHeight}|${table.isOpen && table.el.dataset.mode}|${care.foot}`; if (is !== was) { was = is; size(); } }; new ResizeObserver(() => requestAnimationFrame(again)).observe(document.body); addEventListener("resize", again);
  if (still.matches || now().map) ready(); else { arrived = ready; cur = structuredClone(cur); cur.lane.forEach((row) => row.forEach((L) => Object.assign(L, { x: G.X0, o: 0 }))); cur.flag.forEach((row) => row.forEach((q) => Object.assign(q, { x: G.X0, s: .05, o: 0 }))); cur.thread.forEach((q) => (q.x1 = G.X0)); cur.high.o = 0; paint(cur); carry(800); }
  setTimeout(warm, 1200);
} catch (e) { fail(e); }
