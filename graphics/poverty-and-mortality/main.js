import { graphicPath } from "../shared/edition.js";
// Poverty under the ground, deaths above it: 18 planning districts in order of poverty, and the stair of causes between two of them.
import { createState, h, s, fmt, announce, loadGeo, ready, fail, embedded } from "../shared/page.js";
import { corner, openSheet, closeSheet, sheetOpen, find, link, mend } from "../shared/corner.js";
import { list as things, key, answer, say, download, figure, gapMark, WITHHELD } from "../shared/evidence.js";
import * as D from "./data.js";
const { is, span, name, first } = D;

const HOME = { a: "central", b: "north", cause: "all", year: 2024, since: 0, list: "" }, state = createState(HOME);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, t) => a + (b - a) * t, still = matchMedia("(prefers-reduced-motion: reduce)");
const clean = (v) => { const ok = (g) => D.districts.some((d) => d.g === g), year = D.YEARS.includes(v.year) ? v.year : 2024, a = ok(v.a) ? v.a : HOME.a; let b = ok(v.b) ? v.b : HOME.b; if (b === a) b = a === HOME.b ? HOME.a : HOME.b; return { a, b, cause: D.cause(v.cause) ? v.cause : "all", year, since: D.YEARS.includes(v.since) && v.since < year ? v.since : 0, list: ["districts", "causes"].includes(v.list) ? v.list : "" }; };
const one = (v) => fmt.n(Math.abs(v) < .05 ? 0 : v, 1), change = (v) => (Math.abs(v) < .05 ? "0.0" : `${v > 0 ? "+" : "−"}${fmt.n(Math.abs(v), 1)}`), word = (id) => D.cause(id).name;
let st, L, now = null, raf = 0, over = "", hint = "", held = null, W = 0, geo, order = [], flux = 0, foot = 0, calm = 0;
const to5 = (y) => `five years to ${y}`, WORDS = { overdose: "drug opioid fentanyl", injuries: "accident unintentional falls", homicide: "murder violence", lung: "smoking", "lung-disease": "copd emphysema respiratory", flu: "influenza", covid: "coronavirus", sepsis: "infection blood", kidney: "renal", heart: "cardiac" };

/* ---------- what is on the page ---------- */
const app = document.querySelector("#app"), chooser = (id, onclick, label) => h("button", { id, class: "k-word", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", onclick, ...(label ? { "aria-label": label } : {}) });
const causeWord = chooser("cause", chooseCause), yearWord = chooser("year", chooseYear), sinceWord = chooser("since", chooseSince), aWord = chooser("a", () => choosePlace("a")), bWord = chooser("b", () => choosePlace("b"));
const line = answer(), figs = h("div", { id: "figs" }), tieLine = h("p", { id: "tie" }), where = h("div", { id: "where" }, h("span", {}, "Philadelphia’s 18 planning districts, ", yearWord), sinceWord);
const head = h("div", { id: "head" }, h("div", { id: "name" }, h("h1", {}, h("span", { class: "poor" }, "Poverty"), " and deaths from ", causeWord), where), figs, line.el, tieLine);
const art = s("svg", { id: "art", "aria-hidden": "true" }), bands = h("div", { id: "bands", role: "group", "aria-label": "Districts" });
const stepsBox = h("div", { id: "steps" }), topEnd = h("div", { class: "end" }), lowEnd = h("div", { class: "end" }), levels = h("div", { id: "levels" }), stairName = h("p", { id: "stairname" }), stair = h("section", { id: "stair", "aria-labelledby": "stairname" }, stairName, topEnd, stepsBox, lowEnd, levels), map = s("svg", { id: "map", "aria-hidden": "true" }), marks = key({ items: [] }), keyBox = h("div", { id: "key" }, marks.el);
const plateSign = (solid) => s("svg", { width: 14, height: 18, viewBox: "0 0 14 18", "aria-hidden": "true" }, s("rect", { x: 1.25, y: 1.25, width: 11.5, height: 15.5, fill: solid ? "var(--text)" : "var(--paper)", stroke: "var(--text)", "stroke-width": 2 }));

line.el.classList.add("sr-only");
/* the two ends of the stair stay in place, so a word keeps the focus after a choice */
const E = { a: h("span", { class: "tag" }, plateSign(false), aWord), was: h("span"), now: h("span"), from: h("b"), to: h("b") };
topEnd.append(E.a, E.was, E.from); lowEnd.append(h("span", { class: "tag" }, plateSign(true), h("span", {}, bWord, E.now)), E.to);

/* ---------- the lists ---------- */
const earlier = () => (st.since ? [{ id: "was", head: `Deaths, ${span(st.since)}`, unit: "per 100,000 a year", decimals: 1, value: (r) => D.rate(r.g, st.cause, st.since) }, { id: "diff", head: "Change", unit: "per 100,000 a year", decimals: 1, value: (r) => D.deaths(r.g, st.cause, st.year, st.since) }, { id: "pdiff", head: "Change in poverty", unit: "points", decimals: 1, value: (r) => D.poorer(r.g, st.year, st.since) }] : []);
const districtCols = () => [
  { id: "name", head: "Place", value: (r) => (r.g === D.CITY ? "Philadelphia, whole city" : name(r.g)) },
  { id: "poverty", head: `In poverty, ${to5(st.year)}`, unit: "%", decimals: 1, value: (r) => D.poverty(r.g, st.year), means: "share of residents in poverty, as published by the City; a five-year survey estimate" },
  { id: "rate", head: `Deaths, ${span(st.year)}`, unit: "per 100,000 a year, age-adjusted", decimals: 1, value: (r) => D.rate(r.g, st.cause, st.year), means: "average of three yearly age-adjusted rates; withheld if any of the three was" },
  ...earlier(), { id: "count", head: "Deaths counted", unit: ["death", "deaths"], decimals: 0, value: (r) => D.count(r.g, st.cause, st.year), means: `deaths in the three years ${st.year - 2} to ${st.year}` },
  { id: "few", head: "Few deaths", record: true, value: (r) => (!is(D.rate(r.g, st.cause, st.year)) ? D.rate(r.g, st.cause, st.year) : !is(D.count(r.g, st.cause, st.year)) ? D.count(r.g, st.cause, st.year) : D.few(r.g, st.cause, st.year) ? "20 or fewer in at least one year" : "no, over 20 in each year"), means: "the City calls a yearly rate from 20 or fewer deaths unreliable" }];
const yearly = (g, id, y) => D.year(g, id, y), link9 = (g) => D.sources.filter((x) => !/population/.test(x.id) && (g === undefined || /citywide/.test(x.id) === (g === D.CITY))).map((x) => [/mortality/.test(x.id) ? "Deaths, original data" : /citywide/.test(x.id) ? "Whole city, original data" : "Poverty, original data", x.url]);
const districtList = things({ name: "Districts", things: ["place", "places"], needs: 860, onroom: room, columns: [{ id: "name", head: "Place", value: (r) => name(r.g) }], sort: ["name", "up"], keep: true,
  record: (r) => ({ facts: [...[st.since, st.year].filter(Boolean).flatMap((y) => [y - 2, y - 1, y]).flatMap((y) => { const x = yearly(r.g, st.cause, y), g = !x ? D.rate(r.g, st.cause, st.since && y <= st.since ? st.since : st.year) : x.held ? WITHHELD : null; return [[`${first(word(st.cause))}, ${y}`, g ?? `${one(x.rate)} per 100,000, ${x.n == null ? "deaths not reported" : `${fmt.n(x.n)} ${x.n === 1 ? "death" : "deaths"}`}`]]; }), ...(r.g === D.CITY ? [] : [["Residents, 2020", D.districts.find((d) => d.g === r.g).people, ["resident", "residents"]]])], links: link9(r.g) }),
  where: (id) => bandOf.get(id), onchoose: (id) => { if (id && id !== D.CITY) toB(id); }, onpoint: (id) => look(id ?? "") });
const causeCols = () => { const [ga, ya, gb, yb] = ends(); return [
  { id: "name", head: "Cause", value: (r) => `${first(word(r.id))}${D.cause(r.id).part ? `, part of ${word(D.cause(r.id).part)}` : ""}` }, { id: "a", head: st.since ? `${name(gb)}, ${span(ya)}` : name(ga), unit: "per 100,000 a year", decimals: 1, value: (r) => D.rate(ga, r.id, ya) }, { id: "b", head: st.since ? `${name(gb)}, ${span(yb)}` : name(gb), unit: "per 100,000 a year", decimals: 1, value: (r) => D.rate(gb, r.id, yb) },
  { id: "d", head: "Difference", unit: "per 100,000 a year", decimals: 1, value: (r) => { const u = D.rate(ga, r.id, ya), v = D.rate(gb, r.id, yb); return is(u) && is(v) ? D.less(v, u) : is(u) ? v : u; } },
  { id: "city", head: `Philadelphia, ${span(yb)}`, unit: "per 100,000 a year", decimals: 1, value: (r) => D.rate(D.CITY, r.id, yb), means: "the whole city, average of the City’s three yearly age-adjusted rates" },
  { id: "tie", head: "Rank correlation with poverty", decimals: 2, value: (r) => D.tie(r.id, st.year, st.since).r ?? { gap: "na", word: "under 8 districts" }, means: "Spearman, across districts with a figure" }]; };
/** Causes that the district deaths graphic, the map of single years, calls by another short name. */
const MAPPED = { "lung-disease": "lungs", injuries: "injury" };
const causeList = things({ name: "Causes", things: ["cause", "causes"], needs: 860, onroom: room, columns: [{ id: "name", head: "Cause", value: (r) => first(word(r.id)) }], sort: ["name", "up"], keep: true, search: (r) => `${D.cause(r.id).city} ${WORDS[r.id] ?? ""}`,
  record: (r) => { const [ga, ya, gb, yb] = ends(), c = D.cause(r.id), t = D.tie(r.id, st.year, st.since); return { facts: [["The City’s name", c.city], ...(c.part ? [["Counted inside", first(word(c.part))]] : []), [`Deaths counted, ${name(ga)}, ${span(ya)}`, D.count(ga, r.id, ya), ["death", "deaths"]], [`Deaths counted, ${name(gb)}, ${span(yb)}`, D.count(gb, r.id, yb), ["death", "deaths"]], [`Deaths counted, Philadelphia, ${span(yb)}`, D.count(D.CITY, r.id, yb), ["death", "deaths"]], ["Districts with a figure", `${t.n} of ${D.districts.length}`]], links: [[`${first(word(r.id))} on a map of the districts, each year`, `${graphicPath("district-deaths")}?cause=${MAPPED[r.id] ?? r.id}&district=${st.b}&with=${st.a}`], ...link9()] }; },
  where: (id) => stepOf.get(id)?.node, onchoose: (id) => { if (id && id !== st.cause) put({ cause: id }); } });
const acts = corner({ reset: () => state.reset(), source, download: save, list: [districtList, causeList] });
/** With the list along the foot the drawing is laid out for the height that is left, and brought into it. */
function room(r) { const was = foot; foot = r?.mode === "foot" && r.height > 200 ? r.height : 0; if (foot && !was && W >= 760) requestAnimationFrame(() => scrollTo({ top: Math.max(0, L.top - 8), behavior: "instant" })); }
app.append(art, bands, head, stair, map, keyBox, acts.el);

const put = (next, how) => state.set(next, how), ends = () => (st.since ? [st.b, st.since, st.b, st.year] : [st.a, st.year, st.b, st.year]);
const toB = (g) => { if (g === st.b) return; put(g === st.a ? { a: st.b, b: g } : { b: g }); }, toA = (g) => { if (g === st.a) return; put(g === st.b ? { a: g, b: st.a } : { a: g }); };

/* ---------- the drawing: made once, then moved ---------- */
const N = {}, bandOf = new Map(), stepOf = new Map(), at = (n, o) => { for (const k in o) n.setAttribute(k, o[k]); }, seen = (n, o) => { n.setAttribute("opacity", o); n.style.display = o > .01 ? "" : "none"; };
const unitD = s("text", { class: "ud" }), unitP = s("text", { class: "up" }), ground = s("path", { stroke: "var(--text)", fill: "none" }), clip = s("rect", {}), plates = { a: s("rect", {}), b: s("rect", {}) }, grips = { a: s("path", {}), b: s("path", {}) }, tags = ["one", "two", "three", "more", "rest"].map(() => ({ line: s("path", { stroke: "var(--text)", "stroke-width": 1, fill: "none" }), text: s("text") })), tagBox = s("g"), wholeD = s("path", { class: "whole" }), wholeP = s("path", { class: "whole" }), cityD = s("text", { id: "city-rate", class: "cityname" }), cityP = s("text", { id: "city-poverty", class: "cityname" }), tieD = s("path", { class: "whole" });
const fewPattern = () => s("pattern", { id: "few", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0 0V6", stroke: "var(--paper)", "stroke-width": 4 }));
/** A name on one line, or on two of about the same length. */
const split = (t) => { const w = t.split(" "); if (w.length < 2) return [t]; let best = null; for (let i = 1; i < w.length; i++) { const l = [w.slice(0, i).join(" "), w.slice(i).join(" ")], m = Math.max(...l.map((x) => x.length)); if (!best || m < best.m) best = { l, m }; } return best.l; };
function make() {
  const cols = s("g", { "clip-path": "url(#above)" }), rest = s("g"), nums = s("g", { class: "nums" }), names = s("g"); tagBox.append(...tags.flatMap((t) => [t.line, t.text])); art.append(s("defs", {}, s("clipPath", { id: "above" }, clip), fewPattern()), tagBox, cols, rest, wholeD, wholeP, tieD, cityD, cityP, nums, ground, plates.a, plates.b, grips.a, grips.b, names, unitD, unitP);
  for (const { g } of D.districts) {
    const n = (N[g] = { g, col: s("g"), rest: s("g"), slice: {}, back: s("rect", { class: "d other" }), whole: s("rect", { class: "d" }) }); n.col.append(n.back); for (const c of D.causes) if (c.id !== "all") n.col.append((n.slice[c.id] = s("rect", { class: "d" }))); n.few = s("rect", { fill: "url(#few)" }); n.col.append(n.whole, n.few); n.num = s("text", { id: `rate-${g}` }); n.pct = s("text", { id: `poverty-${g}` });
    n.poor = s("rect", { class: "p" }); n.lostD = s("rect", { class: "lost dl", "stroke-width": 1.3 }); n.lostP = s("rect", { class: "lost pl", "stroke-width": 1.3 }); n.wasD = s("path", { class: "was" }); n.wasP = s("path", { class: "was" }); n.held = gapMark("withheld", 16); n.name = s("text");
    n.rest.append(n.poor, n.lostD, n.lostP, n.wasD, n.wasP); n.says = s("g", {}, n.num, n.pct, n.held); nums.append(n.says); cols.append(n.col); rest.append(n.rest); names.append(n.name);
    const b = h("button", { class: "band", type: "button", "data-g": g, tabindex: -1 }); bandOf.set(g, b); bands.append(b);
    b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !held) look(g); }); b.addEventListener("pointerleave", () => { look(""); point(""); }); b.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !held) point(under(g, e.clientY - app.getBoundingClientRect().top)); }); b.addEventListener("focus", () => { if (b.matches(":focus-visible")) look(g); }); b.addEventListener("blur", () => look("")); b.addEventListener("click", () => { if (!b.dragged) toB(g); }); b.addEventListener("pointerdown", (e) => grab(e, g, b));
    b.addEventListener("keydown", (e) => { const i = order.indexOf(g), to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: order.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); bandOf.get(order[clamp(to, 0, order.length - 1)]).focus(); });
  }
}
/** The cause whose slice is at this height in a column of all causes. */
function under(g, y) {
  if (!L.tall || st.cause !== "all" || st.since || !now) return ""; let v = (L.gd - y) / now.kd; if (v < 0 || v > D.rate(g, "all", st.year)) return "";
  for (const c of D.slices) { const r = D.rate(g, c.id, st.year); if (!is(r)) continue; if (v <= r) return c.id; v -= r; } return "rest";
}
/** Where everything should be, in the units of the data. */
function goal() {
  const G = { kd: L.up / (D.most(st.cause) * 1.0), kp: L.down / D.mostPoor(), all: st.cause === "all" ? 1 : 0, was: st.since ? 1 : 0, pa: order.indexOf(st.a), pb: order.indexOf(st.b) };
  const cd = D.rate(D.CITY, st.cause, st.year), cp = D.poverty(D.CITY, st.year); G.city = is(cd) ? cd : 0; G.cityOn = is(cd) ? 1 : 0; G.cityPoor = is(cp) ? cp : 0;
  for (const { g } of D.districts) {
    const r = D.rate(g, st.cause, st.year), all = D.rate(g, "all", st.year), w = st.since ? D.rate(g, st.cause, st.since) : r, p = D.poverty(g, st.year), q = st.since ? D.poverty(g, st.since) : p; G[`x_${g}`] = order.indexOf(g); G[`v_${g}`] = is(r) ? r : 0; G[`w_${g}`] = is(w) ? w : is(r) ? r : 0; G[`p_${g}`] = is(p) ? p : 0; G[`q_${g}`] = is(q) ? q : is(p) ? p : 0; G[`all_${g}`] = is(all) ? all : 0; G[`f_${g}`] = st.cause !== "all" && D.few(g, st.cause, st.year) ? 1 : 0; G[`g_${g}`] = is(D.deaths(g, st.cause, st.year, st.since)) ? 0 : 1; G[`c_${g}`] = st.since && !(is(w) && is(r)) ? 0 : 1;
    let y = 0; for (const c of D.slices) { const v = D.rate(g, c.id, st.year), hh = is(v) ? v : 0, on = c.id === st.cause; G[`y_${g}_${c.id}`] = on ? 0 : y; G[`h_${g}_${c.id}`] = hh; G[`o_${g}_${c.id}`] = on || G.all ? 1 : 0; for (const k of D.causes) if (k.part === c.id) { const u = D.rate(g, k.id, st.year); G[`y_${g}_${k.id}`] = k.id === st.cause ? 0 : y; G[`h_${g}_${k.id}`] = is(u) ? u : 0; G[`o_${g}_${k.id}`] = k.id === st.cause ? 1 : 0; } y += hh; }
  }
  /* the number over a chosen column steps up where a neighbour's would touch it */
  const top = (g) => Math.max(G[`v_${g}`], G[`w_${g}`]) * G.kd; order.forEach((g, i) => { const on = g === st.b || (g === st.a && !st.since) || N[g].num.textContent.length > 6; G[`l_${g}`] = on && L.tall && L.numbers && L.band < 54 && [order[i - 1], order[i + 1]].some((o) => o && Math.abs(top(o) - top(g)) < 14 && N[o].num.textContent.length + N[g].num.textContent.length > 11) ? (Math.max(...[order[i - 1], order[i + 1]].filter(Boolean).map(top).filter((t) => Math.abs(t - top(g)) < 14)) - top(g)) + 15 : 0; });
  return G;
}
/* one curve for everything that moves */
const bez = (t) => { let a = 0, b = 1; for (let i = 0; i < 20; i++) { const m = (a + b) / 2; (3 * m * (1 - m) ** 2 * .3 + 3 * m * m * (1 - m) * .1 + m ** 3 < t ? (a = m) : (b = m)); } const m = (a + b) / 2; return 3 * m * m * (1 - m) + m ** 3; };
function travel(ms) {
  cancelAnimationFrame(raf); const to = goal(); flux = 0; if (!ms || !now || still.matches) { now = to; draw(); return; } const from = { ...now }, t0 = performance.now(), sorts = D.districts.some(({ g }) => from[`x_${g}`] !== to[`x_${g}`]);
  const f = (t) => { const u = clamp((t - t0) / ms, 0, 1), e = bez(u), g = {}; for (const k in to) g[k] = u === 1 ? to[k] : k === "kd" ? from.kd * (to.kd / from.kd) ** e : mix(from[k] ?? to[k], to[k], e); now = g; flux = sorts ? clamp(Math.min(u / .18, (1 - u) / .22), 0, 1) : 0; draw(); if (u < 1) raf = requestAnimationFrame(f); }; raf = requestAnimationFrame(f);
}
function box(n, u, w, side, a, b) { // side 1 is above the ground (deaths), -1 below it (poverty); a and b are distances from the ground
  const len = Math.max(0, b - a); if (L.tall) at(n, { x: u, width: w, y: side > 0 ? L.gd - b : L.gp + a, height: len }); else at(n, { y: u, height: w, x: side > 0 ? L.gd + a : L.gp - b, width: len });
}
const rule = (n, u, w, side, v) => n.setAttribute("d", L.tall ? `M${u - 2} ${side > 0 ? L.gd - v : L.gp + v}h${w + 4}` : `M${side > 0 ? L.gd + v : L.gp - v} ${u - 2}v${w + 4}`);
function label(n, u, w, side, v) { if (L.tall) at(n, { x: u + w / 2, y: side > 0 ? L.gd - v - 7 : L.gp + v + 16, "text-anchor": "middle" }); else at(n, { y: u + w / 2 + 4.5, x: side > 0 ? L.gd + v + 6 : L.gp - v - 6, "text-anchor": side > 0 ? "start" : "end" }); }
/** The city's line leaves out a district whose number stands at its height, so that no scrap of it reads as a sign. */
function across(y, k) {
  let d = "", pen = false; const by = D.districts.map(({ g }) => [now[`x_${g}`], N[g][k]]).sort((a, b) => a[0] - b[0]);
  by.forEach(([, t], i) => { const b = +t.getAttribute("y"), hit = t.textContent && t.style.display !== "none" && y > b - 13 && y < b + 4, x = L.u0 + i * L.band; if (hit) { pen = false; return; } d += `${pen ? "" : `M${x} ${y}`}H${x + L.band}`; pen = true; }); return d;
}
function draw() {
  const G = now, w = L.band - L.space, seam = L.tall || L.up > 200 ? 1 : .6;
  for (const { g } of D.districts) {
    const n = N[g], u = L.u0 + G[`x_${g}`] * L.band + L.space / 2, v = G[`v_${g}`] * G.kd, old = G[`w_${g}`] * G.kd, p = G[`p_${g}`] * G.kp, q = G[`q_${g}`] * G.kp, two = (g === st.a && !st.since) || g === st.b, r = D.rate(g, st.cause, st.year);
    const quiet = two ? 1 : 1 - flux; n.col.style.opacity = n.rest.style.opacity = n.says.style.opacity = two ? "" : 1 - .55 * flux;
    for (const e of [n.col, n.rest]) { e.classList.toggle("two", two); e.classList.toggle("over", over === g); } n.col.classList.toggle("lit", !!hint && st.cause === "all");
    box(n.back, u, w, 1, 0, G[`all_${g}`] * G.kd); seen(n.back, G.all); box(n.whole, u, w, 1, 0, G[`all_${g}`] * G.kd); seen(n.whole, G.all * G.was);
    for (const c of D.causes) if (c.id !== "all") { const e = n.slice[c.id], y = G[`y_${g}_${c.id}`] * G.kd, hh = G[`h_${g}_${c.id}`] * G.kd, _ = box(e, u, w, 1, y, y + hh); e.style.stroke = "var(--paper)"; e.style.strokeWidth = `${G.all * seam}px`; const fine = L.phone && !L.big.includes(c.id) && c.id !== st.cause; e.classList.toggle("this", c.id === hint); e.style.opacity = hint && G.all === 1 && c.id !== hint ? .25 : ""; seen(e, fine ? G[`o_${g}_${c.id}`] * (1 - G.all) : G[`o_${g}_${c.id}`]); }
    box(n.few, u, w, 1, 0, v); seen(n.few, G[`f_${g}`] * (1 - G.all));
    n.back.classList.toggle("this", hint === "rest"); n.back.style.opacity = hint && hint !== "rest" && G.all === 1 ? .35 : "";
    box(n.poor, u, w, -1, 0, p); box(n.lostD, u + .65, w - 1.3, 1, Math.min(v, old), old); seen(n.lostD, old - v > .3 && is(r) ? G.was * G[`c_${g}`] : 0); box(n.lostP, u + .65, w - 1.3, -1, Math.min(p, q), q); seen(n.lostP, q - p > .3 ? G.was : 0);
    rule(n.wasD, u, w, 1, old); seen(n.wasD, is(r) ? G.was * G[`c_${g}`] : 0); rule(n.wasP, u, w, -1, q); seen(n.wasP, G.was);
    label(n.num, u, w, 1, Math.min(L.up, Math.max(v, old)) + (G[`l_${g}`] ?? 0)); label(n.pct, u, w, -1, Math.max(p, q)); const roomy = L.numbers || two || over === g; seen(n.num, is(D.deaths(g, st.cause, st.year, st.since)) && roomy ? quiet : 0); seen(n.pct, roomy ? quiet : 0); n.name.setAttribute("opacity", quiet); for (const e of [n.num, n.pct, n.name]) e.classList.toggle("on", two || over === g);
    if (L.tall) at(n.held, { x: u + w / 2 - 8, y: L.gd - Math.min(v, L.up) - 26 }); else at(n.held, { x: L.gd + Math.min(v, L.up) + 8, y: u + w / 2 - 8 }); seen(n.held, clamp(G[`g_${g}`] * 3 - 2, 0, 1));
    n.name.style.fill = Math.abs((held?.end === "b" ? held.i : G.pb) - G[`x_${g}`]) < .5 ? "var(--paper)" : "var(--text)";
    if (L.tall) n.name.setAttribute("transform", `translate(${u + w / 2} ${(L.gd + L.gp) / 2}) rotate(-90)`); else n.name.setAttribute("transform", `translate(${(L.gd + L.gp) / 2} ${u + w / 2 + 4.5})`);
  }
  for (const end of ["a", "b"]) {
    const u = L.u0 + (held?.end === end ? held.i : G[`p${end}`]) * L.band + L.space / 2; { const t = L.tall ? { x: u - 1, y: L.gd + 5, width: w + 2, height: L.gp - L.gd - 10 } : { x: L.gp + 4, y: u, width: L.gd - L.gp - 8, height: w }; at(plates[end], { ...t, fill: end === "b" ? "var(--text)" : "var(--paper)", stroke: "var(--text)", "stroke-width": 2, rx: 2 }); at(grips[end], { d: L.tall ? `M${u + w / 2 - 6} ${t.y + 5}h12M${u + w / 2 - 6} ${t.y + 8.5}h12` : "", stroke: end === "b" ? "var(--paper)" : "var(--text)", "stroke-width": 1.2 }); }
    if (end === "a") { seen(plates.a, 1 - G.was); seen(grips.a, 1 - G.was); }
  }
  /* the city as a whole: one line across the districts, above the ground and below it */
  const e = L.u0 + 18 * L.band, cv = G.city * G.kd, cq = G.cityPoor * G.kp; at(wholeD, { d: L.tall ? across(L.gd - cv, "num") : `M${L.gd + cv} ${L.u0}V${e}` }); seen(wholeD, G.cityOn); at(wholeP, { d: L.tall ? across(L.gp + cq, "pct") : `M${L.gp - cq} ${L.u0}V${e}` });
  at(ground, { d: L.tall ? `M${L.u0} ${L.gd + .5}H${e}M${L.u0} ${L.gp - .5}H${e}` : `M${L.gd - .5} ${L.u0}V${e}M${L.gp + .5} ${L.u0}V${e}` });
}

/* ---------- the slices named once, beside the last column ---------- */
function nameSlices() {
  const g = order.at(-1), show = L.tall && st.cause === "all" && !st.since, R = D.rate(D.CITY, st.cause, st.year), P = D.poverty(D.CITY, st.year), z = st.since, edge = L.u0 + 18 * L.band, own = L.gd - (is(R) ? R : 0) * L.up / D.most(st.cause);
  const cityAt = (n, y, v) => { n.style.display = L.tall && v !== null ? "" : "none"; n.replaceChildren(...["Philadelphia", v ?? ""].map((w, j) => s("tspan", { x: edge - L.space / 2 + 15, y: y + (j ? 16 : 2) - 5 }, w))); }, dv = D.deaths(D.CITY, st.cause, st.year, z), dp = D.poorer(D.CITY, st.year, z);
  cityAt(cityD, own, !is(R) ? null : !z ? one(R) : is(dv) ? change(dv) : null); cityAt(cityP, L.gp + (is(P) ? P : 0) * L.down / D.mostPoor(), !is(P) ? null : z ? change(dp) : figure(P, "%", 1)); at(tieD, { d: L.tall && is(R) ? `M${edge} ${own}h9` : "" });
  tagBox.setAttribute("class", show ? "tags" : "tags off"); if (!show) return;
  const k = L.up / D.most("all"), have = D.slices.map((c) => [c.id, D.rate(g, c.id, st.year)]).filter((x) => is(x[1])), x = L.u0 + 18 * L.band - L.space / 2, all = D.rate(g, "all", st.year); let y = 0; const out = [], cityRow = is(R) ? { v: R } : null;
  for (const [id, v] of have.slice(0, 3)) { out.push([id, split(`${first(word(id))}${star(id)}`), y + v / 2]); y += v; } const rest = have.slice(3).reduce((t, r) => t + r[1], 0); if (rest) out.push(["more", [`${have.length - 3} smaller`, "causes"], y + rest / 2]); y += rest; out.push(["rest", ["Other and", "withheld"], (y + all) / 2]);
  if (cityRow) { out.push(["city", ["", ""], R]); out.sort((a, b) => a[2] - b[2]); }
  let low = 1e9; const put9 = out.map(([id, t, v]) => { const hh = t.length * 14 + 3, want = L.gd - v * k, c = Math.min(want, low - hh / 2); low = c - hh / 2; return { id, t, want, c }; });
  const me = put9.find((p) => p.id === "city"); if (me) { cityAt(cityD, me.c, one(R)); at(tieD, { d: `M${edge} ${own}L${edge + 9} ${me.c}` }); } const slicesOnly = put9.filter((p) => p !== me);
  tags.forEach((e, i) => { const p = slicesOnly[i]; e.line.style.display = e.text.style.display = p ? "" : "none"; if (!p) return; at(e.line, { d: `M${x + 1} ${p.want}h3L${x + 9} ${p.c}h2` }); e.text.dataset.id = p.id; e.text.replaceChildren(...p.t.map((w, j) => s("tspan", { x: x + 15, y: p.c + (j - (p.t.length - 1) / 2) * 14 + 4.5 }, w))); });
}

/* ---------- the figures of the present choice ---------- */
/** The same two signs everywhere: an open and a filled plate for two districts, a line and a block for two periods. */
const sign = (end) => s("svg", { class: "sign", width: 11, height: 14, viewBox: "0 0 11 14", "aria-hidden": "true" }, st.since ? (end ? s("rect", { x: 1, y: 3, width: 9, height: 9, style: "fill:var(--alternate-4)" }) : s("path", { d: "M0 7h11", stroke: "var(--text)", "stroke-width": 2 })) : s("rect", { x: 1.5, y: 1.5, width: 7.5, height: 10.5, fill: end ? "var(--text)" : "var(--paper)", stroke: "var(--text)", "stroke-width": 1.5 }));
const RUNS_LOW = "overdose", stairHas = (id) => D.slices.some((x) => x.id === id), star = (id) => (id === RUNS_LOW ? "*" : "");
/** Two rows and their difference, where the stair does not stand beside the drawing; and, for one district in two periods, the levels the drawing gives only as a change. */
function drawFigures() {
  const [ga, ya, gb, yb] = ends(), c = st.cause, z = st.since, r = [D.rate(ga, c, ya), D.rate(gb, c, yb)], p = [D.poverty(ga, ya), D.poverty(gb, yb)], both = (v) => v.every(is), diff = both(r) ? change(D.less(r[1], r[0])) : "no figure", points = both(p) ? `${change(D.less(p[1], p[0]))} points` : "no figure";
  const shown = (v) => (is(v) ? one(v) : h("span", { class: "gone" }, v.gap === "na" ? null : gapMark(v, 14), v.word)), pct = (v) => figure(v, "%", 1);
  figs.replaceChildren(h("p", { class: "f-head" }, h("span", {}, z ? name(gb) : c === "all" ? "" : `${first(word(c))}${star(c)}`), h("span", { class: "f-p" }, "Poverty"), h("span", { class: "f-d" }, "Deaths per 100,000")),
    ...[0, 1].map((i) => h("p", { class: "f-row" }, h("span", { class: "f-name" }, sign(i), h("span", {}, z && !i ? h("span", { class: "f-who" }, `${name(gb)}, `) : null, z ? span([ya, yb][i]) : name([ga, gb][i]))), h("span", { class: "f-p" }, pct(p[i])), h("b", {}, shown(r[i])))), h("p", { class: "f-row f-diff" }, h("span", { class: "f-name" }, z ? "Change" : "Difference"), h("span", { class: "f-p" }, points), h("b", {}, diff)), h("p", { class: "f-row f-city" }, h("span", { class: "f-name" }, s("svg", { class: "sign", width: 11, height: 14, viewBox: "0 0 11 14", "aria-hidden": "true" }, s("path", { d: "M5.5 0v14", stroke: "var(--text)", "stroke-width": 1.2 })), "Philadelphia"), h("span", { class: "f-p" }, z ? `${change(D.poorer(D.CITY, yb, z))} points` : pct(D.poverty(D.CITY, yb))), h("b", {}, z ? (is(D.deaths(D.CITY, c, yb, z)) ? change(D.deaths(D.CITY, c, yb, z)) : "no figure") : shown(D.rate(D.CITY, c, yb)))));
  const level = (text, v, d, k) => h("p", { class: k }, h("span", {}, text), ...[0, 1].map((i) => h("span", { class: "side" }, sign(i), v[i])), h("b", {}, d));
  levels.replaceChildren(...(z ? [...(c === "all" ? [] : [level(`${first(word(c))}${star(c)}`, r.map((v) => (is(v) ? one(v) : gapMark(v, 14))), diff, "l-d")]), level("In poverty", p.map(pct), points, "l-p")] : []));
}
/** The sentence to cite, made from the same choice as the drawing. */
function cite() {
  const [ga, ya, gb, yb] = ends(), c = st.cause, z = st.since, R = [D.rate(ga, c, ya), D.rate(gb, c, yb)], P = [D.poverty(ga, ya), D.poverty(gb, yb)], src = (k) => D.sources.find((x) => x.id.endsWith(k)), d = src("mortality"), p = src("determinants"), t = D.tie(c, st.year, z), two = (v) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`, years = (y) => `${y - 2} to ${y}`;
  const val = (v) => (is(v) ? one(v) : v.gap === "na" ? `no figure (${v.word})` : v.word), pct = (v) => (is(v) ? `${one(v)}%` : v.word), gap = R.every(is) ? D.less(R[1], R[0]) : null, pg = P.every(is) ? D.less(P[1], P[0]) : null, few = c === "all" ? [] : [[ga, ya], [gb, yb]].filter(([g, y]) => D.few(g, c, y)).map(([g, y]) => (z ? years(y) : name(g))), low = z ? null : D.missed(c, st.year);
  return [z ? `Age-adjusted deaths from ${word(c)} per 100,000 residents a year in ${name(gb)}, a Philadelphia planning district: ${val(R[0])} in ${years(ya)} and ${val(R[1])} in ${years(yb)}${gap === null ? "" : `, ${Math.abs(gap) < .05 ? "no change" : `${one(Math.abs(gap))} ${gap < 0 ? "fewer" : "more"}`}`}.` : `Age-adjusted deaths from ${word(c)} per 100,000 residents a year, ${years(yb)}, in two Philadelphia planning districts: ${name(gb)}, ${val(R[1])}; ${name(ga)}, ${val(R[0])}${gap === null ? "" : `; ${gap === 0 ? "no difference" : `${one(Math.abs(gap))} ${gap > 0 ? "more" : "fewer"} in ${name(gb)}`}`}.`,
    z ? `Residents in poverty: ${pct(P[0])} in the ${to5(ya)}, ${pct(P[1])} in the ${to5(yb)}${pg === null ? "" : `, ${Math.abs(pg) < .05 ? "no change" : `${one(Math.abs(pg))} points ${pg < 0 ? "lower" : "higher"}`}`}.` : `Residents in poverty, ${to5(yb)}: ${pct(P[1])} and ${pct(P[0])}.`,
    `Philadelphia as a whole: ${z ? `${val(D.rate(D.CITY, c, ya))} and ${val(D.rate(D.CITY, c, yb))}` : val(D.rate(D.CITY, c, yb))} deaths per 100,000, ${z ? `${pct(D.poverty(D.CITY, ya))} and ${pct(D.poverty(D.CITY, yb))}` : pct(D.poverty(D.CITY, yb))} in poverty.`,
    c === "all" && !z ? "" : t.r === null ? `${t.n || "None"} of 18 districts ${t.n === 1 ? "has" : "have"} a figure${z ? " in both periods" : ""}.` : `Across ${t.n} of 18 districts the rank correlation ${z ? "of the two changes" : "with poverty"} is ${two(t.r)}, approximate 95% range ${two(t.low)} to ${two(t.high)}.`,
    few.length ? `With 20 or fewer deaths in a year, a warning inferred from the counts: ${few.join(" and ")}.` : "", c === RUNS_LOW ? `${first(D.nowhere(z ? yb : st.year))}, so district figures run low${low ? `: districts with a figure hold ${fmt.n(low.here)} of the city’s ${fmt.n(low.city)} deaths` : ""}.` : "",
    "Death rates are averages of three yearly rates, worked out by Valley Desk; the City publishes no margins.", `City of Philadelphia, ${d.title}, updated ${fmt.date(d.updated)}; ${p.title}, updated ${fmt.date(p.updated)}; and ${D.sources.find((x) => /citywide/.test(x.id)).title}, updated ${fmt.date(D.sources.find((x) => /citywide/.test(x.id)).updated)}.`].filter(Boolean).join(" ");
}

/* ---------- the words ---------- */
const people = "per 100,000 residents a year";
function words() {
  const [fromId, fromYear, toId, toYear] = ends();
  const parts = D.steps(fromId, fromYear, toId, toYear);
  const gapTotal = D.less(parts.to, parts.from);
  const compared = D.less(gapTotal, parts.rest.d);
  const label = st.since ? name(toId) + ", " + span(fromYear) + " to " + span(toYear) : name(fromId) + " to " + name(toId) + ", " + span(toYear);
  const coverage = [...new Set([fromYear, toYear])].map(y => {
    const m = D.missed("overdose", y);
    if (!m) return "";
    const high = m.city - m.here, low = Math.max(0, high - 9 * m.held);
    return `${span(y)} · ${low === high ? high : low + "–" + high} of ${fmt.n(m.city)} unintentional overdose deaths had no assigned district.`;
  });
  document.getElementById("reading").replaceChildren(
    h("b", {}, `${label} · All-cause difference of ${one(gapTotal)} deaths per 100,000 a year`),
    h("p", {}, `${one(parts.rest.d)} residual ${compared < 0 ? "−" : "+"} ${one(Math.abs(compared))} across comparable causes. The residual includes other causes, incomplete figures and rounding.`),
    h("p", {}, coverage.join(" "), " District rates are age-adjusted averages. Poverty is measured separately."));
  const c = st.cause, { a, b, year: y, since: z } = st, [A, B] = [name(a), name(b)], low = c === "all" ? "" : `${word(c)} `, plain = (x) => say(Object.assign([x], { raw: [x] })), adj = plain(` age-adjusted ${low}deaths ${people}`), bare = plain(` age-adjusted deaths ${people}`), none = plain("");
  causeWord.textContent = word(c); yearWord.textContent = span(y); sinceWord.textContent = z ? `Change since ${span(z)}` : y === 2014 ? "No earlier period" : "Compare with an earlier period"; sinceWord.disabled = y === 2014; sinceWord.setAttribute("aria-pressed", String(!!z));
  const rb = D.rate(b, c, y), pb = D.poverty(b, y); let text;
  if (z) { const r0 = D.rate(b, c, z), p0 = D.poverty(b, z), d = is(rb) && is(r0) ? D.less(rb, r0) : null, dp = D.less(pb, p0), pov = say`Poverty, five years to ${String(z)} and to ${String(y)}: ${figure(p0, "%", 1)} and ${figure(pb, "%", 1)}, ${Math.abs(dp) < .05 ? "no change" : `${one(Math.abs(dp))} points ${dp < 0 ? "lower" : "higher"}`}.`;
    text = d === null ? say`${B}, ${plain(word(c))}: ${is(r0) ? one(r0) : r0.gap === "na" ? plain("no figure") : r0}${is(r0) ? bare : none} in ${span(z)}, ${is(rb) ? one(rb) : rb}${is(rb) && !is(r0) ? bare : none} in ${span(y)}. ${pov}` : say`${B}: ${one(r0)}${adj} in ${span(z)}, ${one(rb)} in ${span(y)}, ${Math.abs(d) < .05 ? "no change" : `${one(Math.abs(d))} ${d < 0 ? "fewer" : "more"}`}. ${pov}`; }
  else { const ra = D.rate(a, c, y), d = is(ra) && is(rb) ? D.less(rb, ra) : null;
    text = d === null ? say`${B}: ${is(rb) ? one(rb) : plain(rb.gap === "na" ? `no figure, ${rb.word},` : `${word(c)} deaths ${rb.word}`)}${is(rb) ? adj : none} in ${span(y)}. ${A}: ${is(ra) ? one(ra) : ra}${is(ra) && !is(rb) ? adj : none}.` : say`${B}: ${one(rb)}${adj} in ${span(y)}, ${d === 0 ? "the same as" : `${one(Math.abs(d))} ${d > 0 ? "more" : "fewer"} than`} ${A} (${one(ra)}).`; }
  line.set(text); drawFigures(); reading();
  /* the marks */
  if (L?.phone) { two2(unitP, ["Share in poverty,", `${to5(y)}, ${z ? "largest fall first" : "lowest first"}`]); two2(unitD, [`Age-adjusted deaths`, `per 100,000 a year`]); }
  else { unitD.textContent = `${first(low ? `${word(c)}${star(c)} deaths` : "deaths")} per 100,000 residents a year, age-adjusted, ${span(y)}${z ? ", with the change" : ""}`; unitP.textContent = `Share of residents in poverty, ${to5(y)}, ${z ? "with the change in points, largest fall first" : "lowest first"}`; }
  const sw = (...k) => s("svg", { width: 22, height: 16, viewBox: "0 0 22 16" }, ...k), rust = (o = {}) => s("rect", { x: 4, y: 2, width: 14, height: 12, style: "fill:var(--alternate-4)", ...o }), blue = { x: 11, width: 9, style: "fill:var(--map-4)" }, anyFew = c !== "all" && D.districts.some((d) => D.few(d.g, c, y)), gone = D.districts.some((d) => !is(D.deaths(d.g, c, y, z)));
  marks.items([L?.phone && c === "all" && !z ? { id: "slice", name: "Heart, cancer, overdose*, other", mark: () => s("svg", { width: 44, height: 16, viewBox: "0 0 44 16" }, s("path", { d: "M0 2h13v12h-13ZM14 2h9v12h-9ZM24 2h7v12h-7Z", style: "fill:var(--alternate-4)" }), s("path", { d: "M32 2h12v12h-12Z", style: "fill:var(--alternate-3)" })) } : null,
    z ? { id: "is", name: `${span(y)}, poverty to ${y}`, mark: () => sw(rust({ x: 2, width: 9 }), rust(blue)) } : null, z ? { id: "was", name: `${span(z)}, poverty to ${z}`, mark: () => sw(s("path", { d: "M2 8h18", stroke: "var(--text)", "stroke-width": 2 })) } : null, z ? { id: "lost", name: "Fell by this much", mark: () => sw(s("rect", { x: 4, y: 2, width: 14, height: 12, fill: "none", stroke: "var(--alternate-4)", "stroke-width": 1.3 })) } : null,
    anyFew ? { id: "few", name: "Inferred warning, 20 or fewer deaths in a year", mark: () => sw(rust(), s("path", { d: "M4 6l4 -4M4 12l10 -10M8 14l10 -10M14 14l4 -4", stroke: "var(--paper)", "stroke-width": 2 })) } : null,
    gone ? { id: "held", name: c === "covid" && y < 2022 ? "Before COVID-19" : c === "covid" && z ? `No figure in ${span(z)}, before COVID-19` : z && c !== "all" ? "Withheld in either period" : "Withheld by the City", mark: () => gapMark("withheld", 16) } : null,
    stairHas(RUNS_LOW) ? { id: "short", name: first(D.nowhere(y)), mark: () => s("svg", { width: 12, height: 16, viewBox: "0 0 12 16" }, s("text", { x: 1, y: 19, style: "font:600 22px var(--sans);fill:var(--text)" }, "*")) } : null].filter(Boolean));
  for (const { g, name: n } of D.districts) {
    const m = N[g], v = D.deaths(g, c, y, z), p = D.poorer(g, y, z); m.num.textContent = is(v) ? (z ? change(v) : one(v)) : ""; m.pct.textContent = z ? change(p) : figure(p, "%", 1);
    const btn = bandOf.get(g); btn.setAttribute("aria-pressed", String(g === b)); btn.classList.toggle("grip", (g === a && !z) || g === b); btn.setAttribute("aria-label", `${n}${g === b ? ", chosen" : g === a && !z ? ", compared with" : ""}: ${is(v) ? `${z ? change(v) : one(v)} ${low}deaths ${people}` : v.word}, ${z ? `${change(p)} points` : figure(p, "%", 1)} in poverty`); btn.title = g === a || g === b ? "Drag to another district" : `Compare ${n} with ${z ? "its earlier rate" : A}`;
  }
  acts.changed(!state.isDefault()); drawStair(); drawMap();
}
const two2 = (n, rows) => n.replaceChildren(...rows.map((r, i) => s("tspan", { x: n.getAttribute("x") ?? 0, dy: i ? 16 : 0 }, r)));
/** One line that answers to what is pointed at. */
function reading() {
  const { a, b, cause: c, year: y, since: z } = st, id = hint || c, per = "per 100,000 a year"; let t = "";
  const at1 = (g, k) => { const v = D.rate(g, k, y); return is(v) ? one(v) : v.word; };
  if (over && hint === "rest") { let known = 0, gone = 0; for (const k of D.slices) { const v = D.rate(over, k.id, y); is(v) ? (known += v) : gone++; } t = `${name(over)}: ${one(D.rate(over, "all", y) - known)} ${per} from other causes${gone ? ` and ${gone} withheld` : ""}`; }
  else if (over) { const n = D.count(over, id, y); t = `${name(over)}, ${word(id)}: ${at1(over, id)}${is(n) ? ` ${per}, ${fmt.n(n)} deaths in ${span(y)}${D.few(over, id, y) ? ", 20 or fewer in a year" : ""}` : ` in ${span(y)}`}`; }
  else if (hint === "rest") { const [ga, ya, gb, yb] = ends(), S = D.steps(ga, ya, gb, yb), left = (g, y) => one(D.shown(D.rate(g, "all", y)) - S.has.reduce((t, x) => t + D.shown(D.rate(g, x.id, y)), 0)); t = z ? `Other and withheld: ${left(ga, ya)} ${per} in ${span(ya)}, ${left(gb, yb)} in ${span(yb)}` : `Other and withheld: ${left(gb, yb)} ${per} in ${name(gb)}, ${left(ga, ya)} in ${name(ga)}`; }
  else if (hint && !z) t = `${first(word(hint))}: ${at1(b, hint)} ${is(D.rate(b, hint, y)) ? `${per} ` : ""}in ${name(b)}, ${at1(a, hint)} in ${name(a)}`;
  tieLine.textContent = t;
}
function drawStair() {
  const [ga, ya, gb, yb] = ends(), S = D.steps(ga, ya, gb, yb), all = [S.from, S.to, ...S.has.map((x) => x.at + x.d), S.rest.at], lo = Math.min(...all), hi = Math.max(...all), X = (v) => (v - lo) / (hi - lo || 1) * 100, z = st.since, ends9 = z ? [span(ya), span(yb)] : [name(ga), name(gb)];
  stairName.textContent = "All causes, age-adjusted deaths per 100,000 a year"; stairName.style.textWrap = "balance";
  aWord.textContent = name(st.a); bWord.textContent = name(st.b); E.a.hidden = !!z; E.was.hidden = !z; E.was.textContent = span(ya); E.now.textContent = z ? `, ${span(yb)}` : ""; E.from.textContent = one(S.from); E.to.textContent = one(S.to);
  const rows = [{ id: "all", at: S.from, d: S.to - S.from }, ...S.has, { id: "rest", ...S.rest }, ...(S.rest.not.length ? [{ id: "heads", heads: true }] : []), ...S.rest.not.map((id) => ({ id, held: true }))], own = (r) => !z && r.id !== "all" && r.id === st.cause && !r.held, tall1 = (r) => (r.heads ? (ends9.some((t) => split(t).length > 1) ? 40 : Math.min(L.sub, 26)) : r.held ? L.sub : L.row + (own(r) ? 24 : 0)), tops = rows.map((_, i) => rows.slice(0, i).reduce((t, r) => t + tall1(r), 0)), live = new Set(rows.map((r) => r.id)); stepsBox.classList.toggle("pick", st.cause !== "all"); const stood = new Map([...stepOf].map(([id, e]) => [id, e.node.style.transform])), was = parseFloat(stepsBox.style.height) || 0, tallNow = rows.reduce((t, r) => t + tall1(r), 0); stepsBox.style.height = `${tallNow}px`; if (was && was !== tallNow && now && !still.matches) lowEnd.animate([{ transform: `translateY(${was - tallNow}px)` }, { transform: "none" }], { duration: 560, easing: "cubic-bezier(.3, 0, .1, 1)" }); stepsBox.style.setProperty("--row", `${L.row}px`);  stepsBox.style.setProperty("--sub", `${L.sub}px`);
  for (const [id, e] of stepOf) if (!live.has(id) || !!e.held !== !!rows.find((r) => r.id === id).held) { e.node.remove(); stepOf.delete(id); }
  const says = (g, y, c) => { const v = D.rate(g, c, y); return is(v) ? one(v) : v.word; };
  const inner = (g, y, c) => h("span", { class: "side" }, says(g, y, c));
  rows.forEach((r, i) => {
    if (r.heads) { let e = stepOf.get(r.id); if (!e) { e = { held: undefined, node: h("p", { class: "step sub heads", "aria-hidden": "true" }) }; stepOf.set(r.id, e); stepsBox.append(e.node); } e.node.style.transform = `translateY(${tops[i]}px)`; e.node.replaceChildren(h("span"), ...ends9.map((t) => h("span", { class: "side" }, split(t).map((w) => h("span", {}, w))))); return; }
    if (r.held) {
      let e = stepOf.get(r.id); if (!e) { e = { held: true, node: h("button", { class: "step sub", type: "button", "data-cause": r.id, onclick: () => put({ cause: st.cause === r.id ? "all" : r.id }), onpointerenter: (v) => { if (v.pointerType === "mouse") point(r.id); }, onpointerleave: () => point("") }) }; e.node.style.transform = `translateY(${tops[i]}px)`; stepOf.set(r.id, e); stepsBox.append(e.node); }
      e.node.style.transform = `translateY(${tops[i]}px)`; e.node.replaceChildren(h("span", {}, h("span", { class: "who" }, `${first(word(r.id))}${star(r.id)}`)), inner(ga, ya, r.id), inner(gb, yb, r.id));
      e.node.setAttribute("aria-label", `${first(word(r.id))}, in other and withheld: ${says(ga, ya, r.id)} in ${z ? span(ya) : name(ga)}, ${says(gb, yb, r.id)} in ${z ? span(yb) : name(gb)}`); e.node.setAttribute("aria-pressed", String(st.cause === r.id)); return;
    }
    let e = stepOf.get(r.id); if (!e) { const bar = h("i"), num = h("span", { class: "num" }), who = h("span", { class: "who" }), own9 = h("span", { class: "own" }); e = { bar, num, who, own: own9, node: h("button", { class: "step", type: "button", "data-cause": r.id, onclick: () => (r.id === "rest" ? openList("causes") : put({ cause: st.cause === r.id ? "all" : r.id })), onpointerenter: (v) => { if (v.pointerType === "mouse") point(r.id); }, onpointerleave: () => point("") }, h("span", {}, who), h("span", { class: "lane" }, bar), num, own9) }; e.node.style.transform = `translateY(${tops[i]}px)`; stepOf.set(r.id, e); stepsBox.append(e.node); }
    e.node.style.transform = `translateY(${tops[i]}px)`; e.who.textContent = r.id === "rest" ? (r.not.length ? "Other and withheld" : "Other causes") : `${first(word(r.id))}${star(r.id)}`; e.num.textContent = change(r.d); e.own.replaceChildren(...(own(r) ? [[ga, ya], [gb, yb]].map(([g, y], k) => h("span", {}, sign(k), `${ends9[k]} `, h("b", {}, says(g, y, r.id)))) : [])); e.bar.style.left = `${X(Math.min(r.at, r.at + r.d))}%`; e.bar.style.width = `${Math.abs(X(r.at + r.d) - X(r.at))}%`; e.bar.className = r.d < 0 ? "less" : ""; e.node.classList.toggle("rest", r.id === "rest"); e.node.classList.toggle("total", r.id === "all"); e.node.classList.toggle("holds", r.id === D.cause(st.cause).part || (r.id === "rest" && r.not.includes(D.cause(st.cause).part ?? st.cause))); e.node.classList.toggle("last", r.id === "rest" || r.id === "all");
    if (r.id === "rest") e.node.setAttribute("aria-label", `${e.who.textContent}, ${change(r.d)}. ${r.not.length ? `Withheld or not reported: ${r.not.map(word).join(", ")}. ` : ""}Open the list of causes`); else e.node.setAttribute("aria-pressed", String(st.cause === r.id));
  });
  if (now && !still.matches) for (const [id, e] of stepOf) if (stood.has(id) && stood.get(id) !== e.node.style.transform) for (const n of e.who ? [e.who, e.num] : [e.node]) n.animate([{ opacity: 1 }, { opacity: 0, offset: .15 }, { opacity: 0, offset: .72 }, { opacity: 1 }], { duration: 560, easing: "linear" });
  rows.forEach((r) => { const n = stepOf.get(r.id).node, k = rows.indexOf(r); if (stepsBox.children[k] !== n && document.activeElement !== n) stepsBox.insertBefore(n, stepsBox.children[k]); });
}
const shapes = new Map();
function drawMap() { for (const [g, p] of shapes) p.style.fill = "", p.setAttribute("class", g === st.b ? "two" : g === st.a && !st.since ? "one" : ""); for (const g of [st.a, st.b]) if (shapes.get(g)) map.append(shapes.get(g)); }
function look(g) { if (over === g) return; over = g; if (now) draw(); for (const [k, p] of shapes) p.style.fill = k === g && k !== st.b ? "var(--field)" : ""; if (districtList.isOpen) districtList.point(g || null); reading(); }
function point(id) { const v = id === "rest" || D.slices.some((c) => c.id === id) ? id : ""; if (hint === v || (v && performance.now() < calm)) return; hint = v; if (now) draw(); for (const [k, e] of stepOf) e.node.classList.toggle("hot", k === v && st.cause === "all"); reading(); }

/* ---------- room ---------- */
function size() {
  W = app.clientWidth; if (W < 200) return; const phone = W < 760, H0 = foot && !phone ? foot : innerHeight, beside = W >= 1160, low = H0 < 760, M = phone ? 16 : W < 1160 ? 24 : clamp(W * .045, 56, 104), side = beside ? clamp(W * .235, 300, 352) : 0, gapX = phone ? 0 : beside ? 112 : 96, w = W - 2 * M - side - gapX; app.classList.toggle("phone", phone); app.style.setProperty("--k-margin", `${M}px`);
  const top = phone ? 14 : low ? 20 : 48; Object.assign(head.style, phone ? { position: "static", width: "" } : { position: "absolute", left: `${M}px`, top: `${top}px`, width: `${w}px` }); app.classList.toggle("low", low); app.classList.toggle("beside", beside);
  L = { ...L, phone, big: D.slices.slice(0, 3).map((c) => c.id), row: phone ? 40 : low ? 25 : 30, sub: phone ? 40 : low ? 20 : 24 }; words();
  const y0 = phone ? tieLine.offsetTop + tieLine.offsetHeight : top + head.offsetHeight;
  L.tall = !phone; L.numbers = phone || w / 18 > 40; let H;
  if (L.tall) { const start = y0 + (low ? 10 : 26), lane = low ? 92 : 96, keyH = ((keyBox.style.width = `${w + (beside ? gapX - 20 : -120)}px`), keyBox.offsetHeight), under = (low ? 34 : 44) + keyH + (low ? 14 : 22), free = Math.max(low ? 190 : 240, H0 - start - 42 - lane - 20 - under); L.up = Math.round(free * .68); L.down = free - L.up; L.u0 = M; L.band = w / 18; L.space = clamp(L.band * .16, 4, 9); L.gd = start + 42 + L.up; L.gp = L.gd + lane; L.end = L.gp + L.down + 20; at(unitD, { x: M, y: start + 12, "text-anchor": "start" }); at(unitP, { x: M, y: L.end + 26, "text-anchor": "start" }); L.top = start; H = Math.max(foot ? 0 : H0, L.end + under); at(clip, { x: 0, y: start + 41, width: W, height: L.up + 1 }); }
  else { const start = y0 + 48; L.top = y0; L.u0 = start; L.band = 36; L.space = 6; const lane = 146; L.gp = M + 88; L.gd = L.gp + lane; L.down = 40; L.up = W - M - L.gd - 48; L.end = start + 18 * L.band; at(unitD, { x: W - M, y: start - 26, "text-anchor": "end" }); at(unitP, { x: M, y: start - 26, "text-anchor": "start" }); for (const n of [unitD, unitP]) for (const k of n.children) k.setAttribute("x", n.getAttribute("x")); at(clip, { x: L.gd, y: 0, width: W - L.gd, height: L.end + 40 }); H = L.end; }
  for (const { g, name: n } of D.districts) { const parts = L.tall ? split(n) : [n]; N[g].name.replaceChildren(...parts.map((t, i) => s("tspan", { x: 0, y: L.tall ? (i - (parts.length - 1) / 2) * 15 + 4.5 : 0 }, t))); N[g].name.setAttribute("text-anchor", "middle"); N[g].num.style.letterSpacing = L.tall && L.band < 47 && N[g].num.textContent.length > 5 ? "-.7px" : ""; N[g].pct.style.letterSpacing = L.tall && L.band < 44 ? "-.8px" : ""; }
  /* the stair beside the drawing, or under it */
  const keyY = L.tall ? L.end + (low ? 34 : 44) : L.end + 8; Object.assign(keyBox.style, { left: `${M}px`, top: `${keyY}px`, width: `${phone ? W - 2 * M : w + (beside ? gapX - 20 : -120)}px` });
  const nameW = beside && side < 330 ? 142 : 150; stair.style.setProperty("--names", `${nameW}px`);
  if (beside) { Object.assign(stair.style, { left: `${W - M - side}px`, top: `${top + 8}px`, width: `${side}px` }); const under = top + 8 + stair.offsetHeight + 24, room = H - 76 - under; map.style.display = room > 110 ? "" : "none"; const m = Math.min(210, room); Object.assign(map.style, { left: `${W - M - side + (side - m) / 2}px`, top: `${H - 80 - m}px`, width: `${m}px`, height: `${m}px` }); H = Math.max(H, under + 60); }
  else { const y = keyY + keyBox.offsetHeight + (phone ? 28 : 36), sw = phone ? W - 2 * M : Math.min(520, w * .62); Object.assign(stair.style, { left: `${M}px`, top: `${y}px`, width: `${sw}px` }); const m = phone ? 0 : Math.min(300, w + gapX - sw - 48); map.style.display = m ? "" : "none"; Object.assign(map.style, { left: `${M + sw + 48}px`, top: `${y + 20}px`, width: `${m}px`, height: `${m}px` }); H = y + stair.offsetHeight + 72; }
  app.style.height = `${H}px`; nameSlices(); at(art, { viewBox: `0 0 ${W} ${H}` }); art.style.height = `${H}px`; place();
}
function place() { order.forEach((g, i) => { const b = bandOf.get(g), u = L.u0 + i * L.band; Object.assign(b.style, L.tall ? { left: `${u}px`, width: `${L.band}px`, top: `${L.gd - L.up - 24}px`, height: `${L.end + 4 - (L.gd - L.up - 24)}px` } : { left: "8px", width: `${W - 16}px`, top: `${u}px`, height: `${L.band}px` }); b.tabIndex = g === st.b ? 0 : -1; if (bands.children[i] !== b && document.activeElement !== b) bands.insertBefore(b, bands.children[i]); }); }

/* ---------- a plate dragged along the ground ---------- */
function grab(e, g, node) {
  node.dragged = false; if (e.button || !L.tall || ((g !== st.a || st.since) && g !== st.b)) return; const end = g === st.a ? "a" : "b", x0 = e.clientX, left = app.getBoundingClientRect().left; let on = false; node.setPointerCapture(e.pointerId);
  const move = (v) => { if (!on && Math.abs(v.clientX - x0) < 5) return; if (!on) { on = true; node.dragged = true; app.classList.add("drag"); look(""); } const x = clamp(v.clientX - left, L.u0, L.u0 + 18 * L.band - 1), to = order[Math.floor((x - L.u0) / L.band)]; held = { end, i: clamp((x - L.u0) / L.band - .5, 0, 17) }; const other = end === "a" ? st.b : st.a; if (to !== st[end] && to !== other) { const again = node.moved; node.moved = true; put({ [end]: to }, { replace: again }); } draw(); };
  const stop = () => { node.removeEventListener("pointermove", move); node.removeEventListener("pointerup", stop); node.removeEventListener("pointercancel", stop); if (held && now) { now[`p${held.end}`] = held.i; } const dropped = held; held = null; node.moved = false; app.classList.remove("drag"); if (dropped) travel(220); setTimeout(() => { node.dragged = false; }); };
  node.addEventListener("pointermove", move); node.addEventListener("pointerup", stop); node.addEventListener("pointercancel", stop);
}

/* ---------- choosing ---------- */
/** The same districts in the same order: a small stair for each cause. */
function small(id) {
  const y = st.year, z = st.since, v = order.map((g) => D.deaths(g, id, y, z)), n = v.filter(is), hi = Math.max(0, ...n), lo = Math.min(0, ...n), Hh = 26, k = (Hh - 2) / (hi - lo || 1), base = 1 + hi * k, bw = 7;
  return s("svg", { viewBox: "0 0 126 28", width: "100%", height: 28, preserveAspectRatio: "none", "aria-hidden": "true" }, s("path", { d: `M0 ${base}H126`, stroke: "var(--text)", "stroke-width": .7 }), v.map((x, i) => (is(x) ? s("rect", { x: i * bw + .6, width: bw - 1.6, y: base - Math.max(0, x) * k, height: Math.max(.6, Math.abs(x) * k), style: "fill:var(--alternate-4)" }) : s("path", { d: `M${i * bw + 1.6} ${base - 2.5}l3.4 -3.4`, stroke: "var(--field)", "stroke-width": 1.2 }))));
}
function chooseCause() {
  const t = (id) => D.tie(id, st.year, st.since), val = (id) => t(id).r ?? -9, top = D.slices.map((c) => c.id).sort((a, b) => val(b) - val(a)), rows = ["all", ...top.flatMap((id) => [id, ...D.causes.filter((c) => c.part === id).map((c) => c.id).sort((a, b) => val(b) - val(a))])];
  const items = rows.map((id) => { const r = t(id).r; return h("button", { class: `k-row${D.cause(id).part ? " inside" : ""}`, type: "button", "data-pick": id, "aria-pressed": String(id === st.cause), onclick: () => { closeSheet(true); if (id !== st.cause) put({ cause: id }); } }, h("span", {}, first(word(id))), small(id), h("span", { class: "n" }, r === null ? `${t(id).n} ${t(id).n === 1 ? "district" : "districts"}` : `${r < 0 ? "−" : ""}${Math.abs(r).toFixed(2)}`)); });
  const f = find({ placeholder: "Find a cause", "aria-label": "Find a cause", oninput: () => { const w = f.input.value.trim().toLowerCase(), hit = (b) => { const id = b.dataset.pick, n = word(id).toLowerCase(), m = `${D.cause(id).city} ${WORDS[id] ?? ""}`.toLowerCase(); return n.startsWith(w) ? 0 : n.split(/[ -]/).some((x) => x.startsWith(w)) ? 1 : n.includes(w) ? 2 : m.split(/[ (]/).some((x) => x.startsWith(w)) || m.includes(w) ? 3 : 9; }; for (const b of [...items].sort((x, y) => (w ? hit(x) - hit(y) : 0) || items.indexOf(x) - items.indexOf(y))) { b.hidden = !!w && hit(b) === 9; b.classList.toggle("inside", !w && !!D.cause(b.dataset.pick).part); body.append(b); } } });
  const body = h("div", {}, items); openSheet(causeWord, h("div", { class: "causes" }, f.el, h("div", { class: "heads" }, h("span", {}, "Cause of death"), h("span", {}, st.since ? "Largest fall in poverty first" : "Least poverty to most"), h("span", { class: "n" }, "Rank correlation with poverty")), body), { focus: f.input });
}
function chooseYear() { openSheet(yearWord, h("div", {}, D.YEARS.map((y) => h("button", { class: "k-row", type: "button", "data-year": y, "aria-pressed": String(y === st.year), onclick: () => { closeSheet(true); if (y !== st.year) put({ year: y, since: st.since < y ? st.since : 0 }); } }, `Deaths ${y - 2} to ${y}, poverty in the ${to5(y)}`)))); }
function chooseSince() { openSheet(sinceWord, h("div", {}, [0, ...D.YEARS.filter((y) => y < st.year)].map((y) => h("button", { class: "k-row", type: "button", "data-since": y, "aria-pressed": String(y === st.since), onclick: () => { closeSheet(true); if (y !== st.since) put({ since: y }); } }, y ? `Change since ${span(y)}` : `${span(st.year)} only`)))); }
function choosePlace(end) {
  const rows = order.map((g) => { const r = D.rate(g, st.cause, st.year); return h("button", { class: "k-row", type: "button", "data-place": g, "aria-pressed": String(g === st[end]), onclick: () => { closeSheet(true); end === "a" ? toA(g) : toB(g); } }, h("span", {}, name(g)), h("span", { class: "n" }, figure(D.poverty(g, st.year), "%", 1)), h("span", { class: "n" }, is(r) ? one(r) : r.word)); });
  const f = find({ placeholder: "Find a district", "aria-label": "Find a district", oninput: () => { const w = f.input.value.trim().toLowerCase(), hit = (b) => { const n = b.firstChild.textContent.toLowerCase(); return n.startsWith(w) ? 0 : n.split(" ").some((x) => x.startsWith(w)) ? 1 : n.includes(w) ? 2 : 9; }; rows.sort((a, b) => (w ? hit(a) - hit(b) : 0) || order.indexOf(a.dataset.place) - order.indexOf(b.dataset.place)); for (const b of rows) { b.hidden = !!w && hit(b) === 9; body.append(b); } } });
  const body = h("div", {}, rows); openSheet(end === "a" ? aWord : bWord, h("div", { class: "places" }, f.el, h("div", { class: "heads" }, h("span", {}, "District"), h("span", {}, `In poverty, 5 years to ${st.year}`), h("span", {}, "Deaths per 100,000")), body), { focus: f.input });
}

/* ---------- the corner ---------- */
const lists = { districts: districtList, causes: causeList };
function fill() { districtList.set({ rows: [...D.districts.map((d) => ({ id: d.g, g: d.g })), { id: D.CITY, g: D.CITY }], columns: districtCols(), sort: districtList.isOpen ? undefined : [st.since ? "pdiff" : "poverty", "up"], chosen: st.b }); causeList.set({ rows: D.causes.map((c) => ({ id: c.id })), columns: causeCols(), sort: causeList.isOpen ? undefined : ["d", "down"], chosen: st.cause }); }
function openList(id) { if (!lists[id].isOpen) lists[id].open(acts.list); }
function sync() { for (const id in lists) { const want = state.value.list === id; if (want && !lists[id].isOpen) lists[id].open(acts.list, { quiet: true }); if (!want && lists[id].isOpen) lists[id].close(); } }
function source() {
  const src = (k) => D.sources.find((x) => x.id.endsWith(k)), d = src("mortality"), p = src("determinants"), w = src("citywide"), gone = D.missed("overdose", st.year);
  return { cite: cite(), from: [[link("Philadelphia vital statistics, deaths", d.url), ", 2012 to 2024, final figures. ", link("Social determinants of health", p.url), ", 2014, 2019 and 2024. ", link("Citywide vital statistics", w.url), ", the same years. City of Philadelphia, with data from the Pennsylvania Department of Health."]],
    counted: ["Deaths of residents, by the district they lived in. Each figure is the average of three yearly age-adjusted rates, worked out here; it is withheld if the City withheld one of the three.", "Poverty comes from five-year survey estimates. Added up from tracts, the Census Bureau’s for 2020 to 2024 give the City’s 2024 figure in 15 districts and come within a point in 3. For the whole city its 2019 and 2024 figures equal the Bureau’s; 2014 is taken to be the same kind.", "Philadelphia is the City’s own citywide figure, averaged over the same three years, not an average of the districts.", `The district figures do not add up to the city, as some deaths are in no district and small counts are withheld. Overdose runs lowest${gone ? `. ${first(D.nowhere(st.year))} in ${span(st.year)}: districts with a figure hold ${fmt.n(gone.here)} of the city’s ${fmt.n(gone.city)} unintentional overdose deaths` : ""}.`, "The City gives no margins, and marks a yearly rate as unreliable when few people died. That mark is not on the district figures; it is made again here for 20 or fewer deaths in any of the three years, which gives the City’s own number of marks.", "The rank correlation (Spearman) and its approximate 95% range are worked out here. They describe 18 places, not people, and do not show a cause. Residents move, so a district in two periods is not the same people."], credit: w.notice };
}
function save() {
  const c = causeList.isOpen, t = c ? causeList : districtList, z = st.since;
  download({ file: c ? `causes-of-death-${st.a}-${st.b}` : `poverty-and-${st.cause === "all" ? "all-causes" : st.cause}-by-district`, what: c ? `Death rates by cause, ${z ? `${name(st.b)}, ${span(z)} and ${span(st.year)}` : `${name(st.a)} and ${name(st.b)}`}` : `Poverty and deaths from ${word(st.cause)} in Philadelphia’s 18 planning districts`, choices: { Cause: first(word(st.cause)), Districts: `${name(st.a)} and ${name(st.b)}`, Period: `${st.year - 2} to ${st.year}`, ...(z ? { "Compared with": `${z - 2} to ${z}` } : {}) }, shown: t.says,
    dates: `Deaths ${st.year - 2}-01-01 to ${st.year}-12-31, poverty ${st.year}${z ? `; compared with deaths ${z - 2}-01-01 to ${z}-12-31, poverty ${z}` : ""}`, address: location.href, definitions: ["Death rate: average of three yearly age-adjusted rates per 100,000 residents, worked out from the City’s yearly figures. Withheld if any of the three years was withheld.", "Poverty: share of residents, a five-year survey estimate ending in the year named.", "Philadelphia, whole city: the City’s own citywide figure, averaged over the same three years.", "The district figures do not add up to the city; overdose rates in particular run low.", "Few deaths: 20 or fewer in at least one of the three years. The City calls such yearly rates unreliable.", ...(D.missed(st.cause, st.year) && !c ? [`Overdose deaths ${st.year - 2} to ${st.year}: ${fmt.n(D.missed(st.cause, st.year).here)} in the district table, small counts withheld, of ${fmt.n(D.missed(st.cause, st.year).city)} in the whole city. Both are unintentional overdoses.`] : [])], source: D.sources.filter((x) => !/population/.test(x.id)).map((x) => `${x.title}. ${x.url}`),
    columns: c ? [...causeCols(), { id: "official", head: "The City’s name for it", value: (r) => D.cause(r.id).city }] : [...districtCols(), ...(z ? [{ id: "pwas", head: `In poverty, ${to5(z)}`, unit: "%", value: (r) => D.poverty(r.g, z) }] : [])], rows: t.rows });
}

/* ---------- a change ---------- */
function update(v) {
  const next = clean(v), before = st; if (Object.keys(next).some((k) => next[k] !== v[k])) return void state.set(next, { replace: true }); st = next; const same = ["a", "b", "cause", "year", "since"].every((k) => before[k] === st[k]);
  if (!same) { calm = performance.now() + 750; /* rows that slide under a resting pointer are not pointed at */ over = ""; if (sheetOpen()) closeSheet(); hint = ""; order = D.order(st.year, st.since); size(); fill(); travel(before.cause !== st.cause || before.since !== st.since || before.year !== st.year ? 620 : held ? 0 : 420); } sync();
}
try {
  const [, g] = await Promise.all([D.load(), loadGeo("planning-districts"), ...["400", "600"].map((w) => document.fonts.load(`${w} 13px "IBM Plex Sans"`))]); geo = g;
  const pts = geo.features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat(2)), kx = Math.cos(40 * Math.PI / 180), xs = pts.map((p) => p[0] * kx), ys = pts.map((p) => -p[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], k = 1000 / Math.max(x1 - x0, y1 - y0);
  map.setAttribute("viewBox", `-10 -10 ${(x1 - x0) * k + 20} ${(y1 - y0) * k + 20}`); for (const f of geo.features) { const id = f.properties.id.split("-").slice(2).join("-"), d = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat().map((r) => `M${r.map((p) => `${((p[0] * kx - x0) * k).toFixed(1)} ${((-p[1] - y0) * k).toFixed(1)}`).join("L")}Z`).join(""), p = s("path", { d, onclick: () => toB(id), onpointerenter: () => look(id), onpointerleave: () => look("") }); shapes.set(id, p); map.append(p); }
  make(); st = clean(state.value); mend(state, clean); order = D.order(st.year, st.since); size(); fill(); state.subscribe(update);
  for (const id in lists) lists[id].onopen = (is9) => { const v = state.value.list; if (is9 && v !== id) state.set({ list: id }, { replace: true }); if (!is9 && v === id) state.set({ list: "" }, { replace: true }); }; sync(); size();
  travel(0); new ResizeObserver(() => { if (app.clientWidth !== W) { size(); travel(0); } }).observe(app); addEventListener("resize", () => { size(); travel(0); }); ready();
} catch (e) { fail(e); }
