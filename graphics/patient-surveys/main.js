import { createState, h, s, announce, commons, ready, fail } from "../shared/page.js";
import { corner, link, mend, openSheet, closeSheet, find as finder } from "../shared/corner.js";
import { list, download, gap } from "../shared/evidence.js";
import { icon } from "../shared/icons.js";
import { textWidth, fontsReady } from "../shared/reading.js";
import { load, valueOf, match, rankOf, TOPICS, FACTS, WHOLE, ASKED } from "./data.js";
import { balloon } from "./balloon.js";

/*
 * Nine strips, one for each topic patients were asked about, all on one percent scale. The two chosen hospitals speak above the line, each balloon with its
 * figure in it and its tail on the figure; the bar between the tails is the gap. The other hospitals are dots under the line.
 * Choosing a topic narrows the strips and opens a chart beside them: the topic's own dots leave the strip and rise to the share who would recommend.
 */
const $ = (x) => document.querySelector(x), page = $("#page"), art = $("#art"), stage = $("#stage"), MOVE = 560, HUP = "facility:390111", TEMPLE = "facility:390027";
const state = createState({ hospital: HUP, other: TEMPLE, x: "", y: "recommend", order: "apart", list: "", facts: false }), FEW = 100; // Medicare's own mark: under 100 surveys, read with care
const calm = matchMedia("(prefers-reduced-motion: reduce)"), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), mix = (a, b, t) => a + (b - a) * t, mixes = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
const ROWS = [...TOPICS, ...FACTS], SPAN_Y = [48, 94], MINUS = "\u2212", DASH = "\u2013", NONE = "no data";
const A = "var(--viz-1)", B = "var(--viz-2)", small = (color) => s("svg", { class: "bub", viewBox: "0 0 18 20", width: 18, height: 20, "aria-hidden": "true" }, s("path", { d: balloon(3, 19, 9.6, 8.4, 7.4), style: { fill: color ?? "none", stroke: color ?? "currentColor" } }));
let D, G, now, over = null, kept = null, rows, run = 0, acts, hospitals, questions, cur = null, cloud = null;
const by = (id) => D.all.find((x) => x.id === id), tidy = (n) => Math.round(n * 10) / 10, r2 = (r) => (r === null ? "too few" : r.toFixed(2).replace("-", MINUS).replace(`${MINUS}0.00`, "0.00"));
const units = (it, v) => (v === null ? NONE : `${v}%`), points = (v) => `${v} ${v === 1 ? "point" : "points"}`, within = (x) => x.n !== null && x.n >= FEW;

/** Everything the address asks for, worked out once: which topic is open, on which question, and how each goes with the whole. */
function read() {
  const v = state.value, it = ASKED.get(v.x) ?? null, a = by(v.hospital), b = by(v.other), whole = WHOLE[v.y], yOf = (x) => valueOf(x, whole);
  const items = ROWS.map((row) => {
    const me = row.id === it?.row ? it : row, pts = D.heard.filter((x) => within(x) && valueOf(x, me) !== null && yOf(x) !== null), va = valueOf(a, me), vb = valueOf(b, me);
    return { ...me, row: row.id, topic: row, open: row.id === it?.row, va, vb, apart: va === null || vb === null ? null : Math.abs(va - vb), fit: match(pts.map((x) => [valueOf(x, me), yOf(x)])), pool: pts.map((x) => valueOf(x, me)) };
  });
  const near = (p, q) => (q.fit.r ?? -2) - (p.fit.r ?? -2), wide = (p, q) => (q.apart ?? -1) - (p.apart ?? -1) || near(p, q);
  const survey = items.filter((x) => x.kind === "topic").sort(v.order === "apart" ? wide : near), facts = items.filter((x) => x.kind === "fact").sort((p, q) => Math.abs(q.fit.r ?? 0) - Math.abs(p.fit.r ?? 0));
  const open = items.find((x) => x.open) ?? null; return { ...v, it: open, lead: open ?? survey[0], a, b, whole, yOf, survey, facts, shown: v.facts || open?.kind === "fact", items: [...survey, ...facts], heard: D.heard.filter(within).length };
}

/* ---- where everything goes ---- */
function measure() {
  const W = Math.max(320, page.clientWidth), H = innerHeight, phone = W < 700, mid = !phone && W < 1180, low = !phone && H < 800;
  for (const [k, on] of Object.entries({ phone, mid, low, one: !!now.it })) document.body.classList.toggle(k, on);
  const M = phone ? 20 : mid ? 36 : Math.round(Math.max(64, W * .07)); document.body.style.setProperty("--k-margin", `${M}px`);
  const inner = W - M * 2, open = !!now.it, top = phone ? 62 : 58, side = open && !phone ? Math.round(clamp(inner * .4, 320, 500)) : 0, room = side ? inner - side - (mid ? 34 : 56) : inner;
  const names = phone ? 0 : open ? (mid ? 148 : 232) : mid ? 236 : 300, x0 = phone ? 10 : names + 24, x1 = room - (phone ? 12 : 16), n = now.shown ? 12 : 9;
  const spare = H - stage.offsetTop - top - 98, row = phone ? 92 : clamp(spare / 9, 62, 84), r = phone ? 15.5 : row < 66 ? 15.5 : row < 78 ? 16 : 18;
  G = { W, H, M, phone, mid, low, inner, top, side, room, names, x0, x1, row, r, open, line: 2 * r + (phone ? 34 : row < 66 ? 10 : 12), n };
  // Every small dot is one size in all the strips: the largest at which the tallest stack still fits under its line.
  const pt = (x1 - x0) / (D.span9[1] - D.span9[0]), under = row - G.line - 7; G.each = 0; for (let c = 1; c <= 4; c++) { const e = Math.min((pt * .96) / c, under / Math.ceil(D.most / c), 6.4); if (e > G.each) Object.assign(G, { each: e, cols: c }); }
}
const xOf = (it, v) => mix(G.x0, G.x1, (v - SPAN(it)[0]) / (SPAN(it)[1] - SPAN(it)[0])), SPAN = (it) => (it.kind === "topic" ? D.span9 : it.span);
/** One strip: the two balloons lean away from each other, and dots of one percent hang under the line in one stack. */
function strip(it) {
  const y = G.line, r = G.r, two = [now.a, now.b].map((x) => valueOf(x, it)), xs = two.map((v) => (v === null ? null : xOf(it, v))), up = y - r - (G.phone ? 11 : 12), lean = r * .55, first = xs[0] === null || xs[1] === null || xs[0] <= xs[1] ? 0 : 1;
  const say = xs.map((x, i) => (x === null ? null : [x, y - 1, x + (i === first ? -1 : 1) * lean, up, r]));
  // Under about two bodies of room, the balloons are pushed apart until neither lies on the other.
  if (say[0] && say[1]) { const [p, q] = first === 0 ? say : [say[1], say[0]], need = 2 * r + 30 - (q[2] - p[2]); if (need > 0) { p[2] -= need / 2; q[2] += need / 2; } for (const m of [p, q]) { const lo = r - (G.phone ? 6 : 14), hi = G.x1 + 14 - r; m[2] = clamp(m[2], lo, hi); } }
  const piles = new Map(), dots = D.heard.map((x) => { const v = valueOf(x, it); if (v === null || x === now.a || x === now.b) return null; if (!piles.has(v)) piles.set(v, []); piles.get(v).push(x); return v; });
  for (const p of piles.values()) p.sort((m, n) => within(n) - within(m) || m.id.localeCompare(n.id));
  return { say, dots: dots.map((v, i) => (v === null ? (xs[D.heard[i] === now.a ? 0 : 1] !== null && (D.heard[i] === now.a || D.heard[i] === now.b) ? [xs[D.heard[i] === now.a ? 0 : 1], y] : null) : hang(xOf(it, v), y, piles.get(v), D.heard[i]))), dot: G.each / 2 - .15, xs };
}
/** Dots of one percent hang in a block under it, filled row by row from the middle. */
function hang(x, y, pile, me) { const i = pile.indexOf(me), k = Math.floor(i / G.cols), wide = Math.min(G.cols, pile.length - k * G.cols); return [x + ((i % G.cols) - (wide - 1) / 2) * G.each, y + 6 + G.each / 2 + k * G.each]; }
function plan() {
  let y = G.top; const to = new Map();
  for (const it of now.items) { const fact = it.kind === "fact"; if (it === now.facts[0]) { G.facts = y + 8; y += 46; } to.set(it.row, { y, vis: fact && !now.shown ? 0 : 1, ...strip(it) }); if (!fact || now.shown) y += G.row + (fact ? 14 : 0); }
  G.end = y; G.nine = G.top + 9 * G.row; G.rows = to;
  // The chart beside the strips, or under them on a phone. It is as tall as the window lets it be.
  if (now.it) {
    const left = G.phone ? 0 : G.inner - G.side + (G.mid ? 14 : 24), wide = G.phone ? G.inner : G.side - (G.mid ? 14 : 24), high = G.phone ? 300 : clamp(G.nine - G.top - 292 + 40, 190, 380), top = G.phone ? G.end + 26 : 0, head = 86;
    G.box = { left, top, wide, x0: left + 40, x1: left + wide - 12, y0: top + head + 28, y1: top + head + high, high }; $("#beside").style.cssText = `left:${left}px;top:${top}px;width:${wide}px`; $("#fit").style.top = `${head + high + 40}px`; $("#answers").style.top = `${head + high + 78}px`;
  }
  G.height = now.it ? Math.max(G.end + 4, G.box.top + $("#answers").offsetTop + $("#answers").offsetHeight + 8) : G.end + 4;
}
const bx = (it, v) => mix(G.box.x0, G.box.x1, (v - SCALE(it)[0]) / (SCALE(it)[1] - SCALE(it)[0])), byy = (v) => mix(G.box.y1, G.box.y0, (v - SPAN_Y[0]) / (SPAN_Y[1] - SPAN_Y[0])), SCALE = (it) => { if (it.kind === "fact") return it.span; const v = D.heard.map((x) => valueOf(x, it)).filter((n) => n !== null), lo = Math.floor((Math.min(...v) - 2) / 10) * 10, hi = Math.min(100, Math.ceil((Math.max(...v) + 1) / 10) * 10); return [lo, hi]; };
/** The open topic's dots: from their own strip to the chart, or from where they stood in the chart. */
const spots = () => D.heard.map((x) => { const v = valueOf(x, now.it), y = now.yOf(x); return v === null || y === null ? null : [bx(now.it, v), byy(y)]; });

/* ---- made once ---- */
function build() {
  art.append(s("g", { id: "scale" }), s("path", { id: "lead" }), s("g", { id: "strips" }), s("g", { id: "chart" }, s("g", { id: "grid" }), s("line", { id: "trend" }), s("g", { id: "guides" }), s("g", { id: "cloud" }), s("g", { id: "names" })), s("g", { id: "told" }));
  const talk = (c) => s("g", { class: `say ${c}` }, s("path"), s("text", { "text-anchor": "middle" }));
  rows = new Map(ROWS.map((t) => {
    const hit = s("rect", { class: "hit" }), line = s("line", { class: "line" }), bar = s("rect", { class: "bar", height: 7, rx: 0 }), dots = D.heard.map((x) => s("circle", { "data-id": x.id })), a = talk("a"), b = talk("b"), num = s("text", { class: "gap", "text-anchor": "middle" }), ends = s("g", { class: "ends" });
    const g = s("g", { class: "strip", "data-row": t.id }, hit, ends, line, ...dots, bar, a, b, num), label = h("button", { type: "button", class: "name", "data-x": t.id }), box = h("div", { class: "row", "data-row": t.id }, label);
    const press = () => state.set({ x: now.it?.row === t.id ? "" : t.id }); label.onclick = press; g.addEventListener("click", press); $("#strips").append(g); $("#rows").append(box);
    g.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") point(nearest(e, t.id)); }); g.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") point(null); });
    return [t.id, { t, g, hit, line, bar, dots, a, b, num, ends, label, box }];
  }));
  $("#cloud").append(...D.heard.map((x) => s("circle", { "data-id": x.id })), talk("a"), talk("b"));
  $("#chart").prepend(s("rect", { class: "hit", id: "field" })); $("#chart").addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") { const m = nearest(e); art.style.cursor = m ? "pointer" : ""; point(m); } }); $("#chart").addEventListener("pointerleave", () => { art.style.cursor = ""; if ($("#reader").getAttribute("aria-expanded") !== "true") point(null); }); $("#chart").addEventListener("click", (e) => { const m = nearest(e); if (m) { point(m); hospitalSheet(m); } });
}
const shift = (n, x, y) => n.setAttribute("transform", `translate(${tidy(x)} ${tidy(y)})`), set = (n, o) => { for (const [k, v] of Object.entries(o)) n.setAttribute(k, v); };
function speak(g, m, word) { g.style.display = m ? "" : "none"; if (!m) return; g.children[0].setAttribute("d", balloon(...m)); set(g.children[1], { x: tidy(m[2]), y: tidy(m[3] + 4.6) }); if (word !== undefined) g.children[1].textContent = word; }

/* ---- one step of the drawing, from where it was to where it goes ---- */
function paint(t, from, to) {
  const e = ease(t);
  for (const [id, r] of rows) {
    const p = from.rows.get(id), q = to.rows.get(id), y = mix(p.y, q.y, e), vis = mix(p.vis, q.vis, e), both = (m, n) => (m && n ? mixes(m, n, e) : n); shift(r.g, 0, y); r.box.style.transform = `translateY(${tidy(y)}px)`; for (const n of [r.g, r.box]) { n.style.opacity = vis; n.style.visibility = vis < .02 ? "hidden" : ""; }
    speak(r.a, both(p.say[0], q.say[0])); speak(r.b, both(p.say[1], q.say[1])); const [m, n] = [both(p.say[0], q.say[0]), both(p.say[1], q.say[1])], ok = m && n; r.bar.style.display = r.num.style.display = ok ? "" : "none";
    if (ok) { const x = Math.min(m[0], n[0]), w = Math.abs(m[0] - n[0]); set(r.bar, { x: tidy(x), y: G.line - 3.5, width: tidy(w) }); set(r.num, { x: tidy((m[2] + n[2]) / 2), y: tidy(m[3] + (G.r > 15 ? 8 : 7) + (r.num.classList.contains("most") ? 2 : 0)) }); }
    r.dots.forEach((d, i) => { const v = both(p.dots[i], q.dots[i]); d.style.display = v ? "" : "none"; if (v) set(d, { cx: tidy(v[0]), cy: tidy(v[1]), r: q.dot }); });
  }
  if (to.cloud) { const c = [...$("#cloud").children]; D.heard.forEach((x, i) => { const q = to.cloud[i], p = from.cloud?.[i] ?? q, v = q && mixes(p, q, e), chosen = x === now.a || x === now.b; c[i].style.display = v && !chosen ? "" : "none"; if (v) set(c[i], { cx: tidy(v[0]), cy: tidy(v[1]), r: 3.4 }); if (chosen) { const g = c[D.heard.length + (x === now.a ? 0 : 1)], other = to.cloud[D.heard.indexOf(x === now.a ? now.b : now.a)], left = !other || (q && (q[0] < other[0] || (q[0] === other[0] && x === now.a))); speak(g, v ? [v[0], v[1], clamp(v[0] + (left ? -1 : 1) * 10, G.box.x0 + 17, G.box.x1 - 6), Math.max(v[1] - 28, G.box.top + 100), 16.5] : null, q ? `${now.yOf(x)}%` : ""); } }); for (const k of ["a", "b"]) if (D.heard.indexOf(now[k]) < 0) c[D.heard.length + (k === "a" ? 0 : 1)].style.display = "none"; }
}
function go(quick = false) {
  const id = ++run, to = { rows: G.rows, cloud: now.it ? spots() : null }, first = !cur, abs = (r) => r.dots.map((d) => d && [d[0], d[1] + r.y]), from = first ? to : { rows: cur.rows, cloud: now.it ? cur.cloud ?? abs(cur.rows.get(now.it.row)) : null };
  stage.style.height = `${G.height}px`; set(art, { viewBox: `0 0 ${G.inner} ${G.height}` }); art.style.height = `${G.height}px`; $("#chart").style.display = now.it ? "" : "none"; cur = to; marks(); chart();
  if (first || quick || calm.matches) { stage.classList.remove("moving"); paint(1, to, to); return finish(); }
  stage.classList.add("moving"); let t0; const tick = (n) => { if (id !== run) return; t0 ??= n; const t = clamp((n - t0) / MOVE, 0, 1); paint(t, from, to); if (t < 1) requestAnimationFrame(tick); else { stage.classList.remove("moving"); finish(); } }; paint(0, from, to); requestAnimationFrame(tick);
}
function finish() { guides(); names(); told(); reader(); }

/* ---- words and figures ---- */
const text = (x, y, words, cls = "", anchor = "start") => s("text", { x: tidy(x), y: tidy(y), class: cls || null, "text-anchor": anchor === "start" ? null : anchor }, words);
function words() {
  const { a, b, it, lead } = now;
  const summary = (x, value, color) => {
    const response = x.v.response === null ? "response rate unavailable" : x.v.response + "% response rate";
    const count = x.n === null ? x.why : x.n.toLocaleString("en-US") + " surveys, " + response;
    return h("div", {}, h("strong", { class: color }, x.short, " ", units(lead, value)), h("span", {}, count));
  };
  $("#survey-counts").replaceChildren(h("p", {}, lead.label, lead.apart === null ? "" : " · " + points(lead.apart) + " apart"),
    summary(a, lead.va, "va"), summary(b, lead.vb, "vb"));
  for (const x of now.items) { const r = rows.get(x.row); r.g.classList.toggle("open", x.open); r.box.classList.toggle("open", x.open); r.label.replaceChildren(h("span", {}, x.topic.label), ...(now.order === "match" ? [h("small", { class: "r" }, r2(x.fit.r))] : [])); r.label.setAttribute("aria-pressed", String(x.open)); r.label.setAttribute("aria-label", `${x.topic.label}. ${a.short} ${units(x, x.va)}, ${b.short} ${units(x, x.vb)}${x.apart === null ? "" : `, ${points(x.apart)} apart`}${now.order === "match" ? `, correlation ${r2(x.fit.r)}` : ""}`); r.label.style.width = `${G.phone ? G.inner : G.names}px`; r.label.style.height = G.phone ? "" : `${G.row}px`; }
  // Reading order follows the drawing, and the topic in hand keeps the keyboard.
  const held = document.activeElement, box = $("#rows"), want = now.items.map((x) => rows.get(x.row).box); if (want.some((n, i) => box.children[i] !== n)) { box.append(...want); if (box.contains(held)) held.focus({ preventScroll: true }); }
  const o = $("#order"); o.textContent = now.order === "apart" ? "Most points apart first" : `Strongest correlation with ${now.whole.noun} first`; const f = $("#facts"); f.firstChild.textContent = now.shown ? "Remove surveys returned and emergency care" : "Add surveys returned and emergency care"; f.setAttribute("aria-expanded", String(now.shown));
  $("#beside").hidden = !it; if (!it) return;
  const parts = Object.keys(it.topic.parts).length, t = $("#topic"); t.textContent = it.label; t.className = parts ? "k-word" : ""; t.disabled = !parts; if (parts) { t.setAttribute("aria-haspopup", "dialog"); t.setAttribute("aria-expanded", "false"); t.setAttribute("aria-label", `${it.label}, choose one question`); } else for (const k of ["aria-haspopup", "aria-expanded", "aria-label"]) t.removeAttribute(k);
  $("#yname").textContent = now.whole.label; const ya = now.yOf(a), yb = now.yOf(b), y = $("#ygap"); y.textContent = ya === null || yb === null ? "" : ya === yb ? "the same" : `${points(Math.abs(ya - yb))} apart`; y.className = ya === yb ? "" : ya > yb ? "va" : "vb"; $("#fit").replaceChildren(h("b", { class: "r" }, it.fit.r === null ? "Too few hospitals" : r2(it.fit.r)), it.fit.r === null ? "" : ` correlation across ${it.fit.n} hospitals`); $("#answers").replaceChildren(detail(it));
}
/** The words patients chose, all of them, and where that puts each hospital. */
function detail(x) {
  const { a, b } = now, v = (h0, m) => (h0.v[m] === undefined || h0.v[m] === null ? null : `${h0.v[m]}%`), of = (q) => { const n = valueOf(q, x); return n === null ? null : !within(q) ? "not ranked" : rankOf(n, x.pool).text; };
  const cell = (w, c) => h("td", { class: c, "aria-label": w === null ? NONE : null }, w ?? DASH), line = (w, p, q, cls) => h("tr", { class: cls }, h("th", { scope: "row" }, w), cell(p, "va"), cell(q, "vb"));
  return h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, h("span", { class: "sr-only" }, "Answer")), h("th", { scope: "col", class: "va" }, a.short), h("th", { scope: "col", class: "vb" }, b.short))), h("tbody", {}, (x.answers ?? [[null, x.label]]).map(([m, w]) => line(w, m ? v(a, m) : units(x, x.va), m ? v(b, m) : units(x, x.vb), "")), line(`Rank of ${x.pool.length} hospitals${x.kind === "fact" ? ", highest first" : ""}`, of(a), of(b), "rank")));
}
/** Everything on the strips that does not move. */
function marks() {
  const { a, b } = now, it = now.items[0], [lo, hi] = SPAN(it), every = (G.x1 - G.x0) / ((hi - lo) / 10) < 46 ? 20 : 10, sc = [], foot = G.top + 9 * G.row - 6, widest = Math.max(...now.survey.map((x) => x.apart ?? 0));
  for (let v = lo; v <= hi; v += 10) { const x = xOf(it, v); sc.push(s("line", { class: "rise", x1: x, x2: x, y1: G.top - 8, y2: foot })); if ((hi - v) % every === 0) sc.push(text(x, G.top - 14, `${v}%`, "tick", "middle")); } sc.push(text(G.x1 + (G.phone ? 10 : 18), G.top - (G.phone ? 30 : 32), "of patients", "tick", "end")); $("#scale").replaceChildren(...sc);
  for (const x of now.items) {
    const r = rows.get(x.row), top = x.apart !== null && x.apart > 0 ? (x.va > x.vb ? "a" : "b") : ""; set(r.hit, { x: -10, y: 0, width: G.room + 20, height: G.row }); set(r.line, { x1: G.x0, x2: G.x1, y1: G.line, y2: G.line }); r.bar.setAttribute("class", `bar ${top}`); r.num.setAttribute("class", `gap ${top}${x.kind === "topic" && x.apart > 0 && x.apart === widest ? " most" : ""}`);
    r.num.replaceChildren(String(x.apart ?? ""), ...(x === now.items[0] && x.apart !== null && Math.abs(xOf(x, x.va) - xOf(x, x.vb)) > 92 ? [s("tspan", { class: "unit", dx: 5 }, x.apart === 1 ? "point" : "points")] : [])); r.a.children[1].textContent = units(x, x.va); r.b.children[1].textContent = units(x, x.vb); r.g.style.setProperty("--say", "13px");
    r.dots.forEach((d, i) => { const q = D.heard[i]; d.setAttribute("class", `${q === a || q === b ? "own" : ""}${within(q) ? "" : " few"}${q === over ? " hot" : ""}`); });
    r.a.classList.toggle("thin", a.n !== null && !within(a)); r.b.classList.toggle("thin", b.n !== null && !within(b));
    r.ends.replaceChildren(...(x.kind === "fact" ? [text(G.x0, G.row + 9, `${x.span[0]}%`, "tick"), text(G.x1, G.row + 9, `${x.span[1]}%`, "tick", "end")] : []), ...[[a, x.va, "a"], [b, x.vb, "b"]].filter(([q, v]) => v === null && (q.n !== null || x === now.items[0] || x.kind === "fact")).map(([q, , c], i) => { const other = [x.va, x.vb].find((v) => v !== null), right = other !== undefined && xOf(x, other) < (G.x0 + G.x1) / 2; return text(right ? G.x1 : G.x0 + 4, G.line - 12 - i * 18, `${q.short}: ${q.n === null && x.kind === "topic" ? "no survey published" : "no figure"}`, `none ${c}`, right ? "end" : "start"); }));
  }
  Object.assign($("#facts").style, { transform: `translateY(${tidy(G.facts)}px)` }); Object.assign($("#order").style, { left: 0, top: `${G.phone ? 0 : G.top - (G.mid || G.open ? 58 : 40)}px` });
  // The open strip runs into the chart it opened.
  $("#lead").setAttribute("d", now.it ? (() => { const y = G.rows.get(now.it.row).y, l = -12, r = G.room + (G.phone ? 12 : 10), b0 = G.box; return G.phone ? `M${l} ${y}H${r}V${y + G.row}H${l}Z` : `M${l} ${y}H${r}V-16H${G.inner + 16}V${G.height - 2}H${r}V${y + G.row - 2}H${l}Z`; })() : ""); $("#lead").setAttribute("class", now.it ? "on" : "");
}
function chart() {
  if (!now.it) return; const { x0, x1, y0, y1, left, wide, top } = G.box, it = now.it, [lo, hi] = SCALE(it), step = it.kind === "fact" ? it.ticks[1] - it.ticks[0] : 10, g = []; set($("#field"), { x: left, y: top + 74, width: wide, height: y1 - top - 74 + 30 });
  for (let v = lo; v <= hi; v += step) { const x = bx(it, v), t = text(x, y1 + 18, `${v}%`, "tick", "middle"); t.dataset.x = x; g.push(s("line", { class: "rise", x1: x, x2: x, y1: y0 - 6, y2: y1 }), t); }
  for (const v of [50, 60, 70, 80, 90]) { const y = byy(v), t = text(x0 - 7, y + 4, `${v}%`, "tick", "end"); t.dataset.y = y; g.push(s("line", { class: "rise", x1: x0, x2: x1, y1: y, y2: y }), t); } g.push(s("line", { class: "line", x1: x0, x2: x1, y1, y2: y1 })); $("#grid").replaceChildren(...g);
  for (const k of ["a", "b"]) $(`#cloud .say.${k}`).classList.toggle("thin", now[k].n !== null && !within(now[k]));
  const t = $("#trend"); t.style.display = it.fit.r === null ? "none" : ""; if (it.fit.r !== null) { const p = Math.min(...it.pool), q = Math.max(...it.pool), Y = (v) => byy(clamp(it.fit.base + it.fit.slope * v, ...SPAN_Y)); set(t, { x1: bx(it, p), x2: bx(it, q), y1: Y(p), y2: Y(q) }); }
  [...$("#cloud").children].slice(0, D.heard.length).forEach((d, i) => d.setAttribute("class", `${within(D.heard[i]) ? "" : "few"}${D.heard[i] === over ? " hot" : ""}`));
}
/** The figures of the hospitals in question, on both scales of the chart. */
function guides() {
  const out = []; if (!now.it) return $("#guides").replaceChildren(); const { x0, y1 } = G.box, all = [[over && over !== now.a && over !== now.b ? over : null, "hot"], [now.a, "a"], [now.b, "b"]].flatMap(([x, c]) => { const m = x && cur.cloud[D.heard.indexOf(x)]; return m ? [{ x, c, m }] : []; });
  for (const { c, m } of all) out.unshift(s("path", { class: `guide ${c}`, d: `M${x0},${Math.round(m[1]) + .5}H${Math.round(m[0]) + .5}V${y1}` }));
  const axis = (at, value, least, draw) => { const put = []; for (const q of all) { const v = value(q.x), p = q.m[at]; if (put.some((o) => o.v === v || (o.c === "hot" && Math.abs(o.p - p) < least))) continue; put.push({ v, p, c: q.c }); } put.sort((p, q) => p.p - q.p); for (let i = 1; i < put.length; i++) { const d = least - (put[i].p - put[i - 1].p); if (d > 0) { put[i].p += d / 2; put[i - 1].p -= d / 2; } } put.forEach((o) => out.push(draw(o))); return put.map((o) => o.p); };
  const ys = axis(1, now.yOf, 14, (o) => text(x0 - 7, o.p + 4, `${o.v}%`, `at ${o.c}`, "end")), xs = axis(0, (x) => valueOf(x, now.it), 32, (o) => text(o.p, y1 + 18, `${o.v}%`, `at ${o.c}`, "middle"));
  for (const t of $("#grid").querySelectorAll("text")) t.style.visibility = (t.dataset.y && ys.some((y) => Math.abs(y - t.dataset.y) < 13)) || (t.dataset.x && xs.some((x) => Math.abs(x - t.dataset.x) < 33)) ? "hidden" : ""; $("#guides").replaceChildren(...out);
}
/** A name goes to the first free place round its own mark. */
function names() {
  if (!now.it) return $("#names").replaceChildren(); const { x0, x1, y0, y1, top } = G.box, m = cur.cloud, dots = D.heard.map((x, i) => ({ x, m: m[i] })).filter((q) => q.m), put = [], taken = [], out = [];
  const bodies = [...$("#cloud").querySelectorAll(".say")].filter((g) => g.style.display !== "none").map((g) => [+g.children[1].getAttribute("x"), +g.children[1].getAttribute("y") - 4.6]), at = (x) => m[D.heard.indexOf(x)], most = (f) => dots.filter((q) => within(q.x)).sort((p, q) => f(q.x) - f(p.x))[0]?.x;
  const want = [[now.a, "a"], [now.b, "b"], ...(over && over !== now.a && over !== now.b ? [[over, "hot"]] : []), ...dots.filter((q) => !within(q.x)).map((q) => [q.x, "few"]), [most((x) => valueOf(x, now.it)), ""], [most((x) => -now.yOf(x)), ""]];
  for (const [x, c] of want) { const p = x && at(x); if (!p || put.includes(x)) continue; put.push(x); const said = c === "few" || c === "hot" || !within(x) ? `${x.short}, ${x.n.toLocaleString("en-US")} surveys` : x.short, bold = c && c !== "few" ? 600 : 400, w = textWidth(said, 13, bold), body = c === "a" || c === "b" ? bodies[c === "a" ? 0 : Math.min(1, bodies.length - 1)] : null, [px, py] = body ?? p, k = body ? 22 : 8;
    const free = [[px + k, py + 4], [px - k - w, py + 4], [px - w / 2, py - k - 3], [px - w / 2, py + k + 9], ...(body ? [[px + 13, py - 17], [px - w - 13, py - 17], [px + 13, py + 27], [px - w - 13, py + 27]] : [[px + 6, py - 9], [px - w - 6, py - 9], [px + 6, py + 18], [px - w - 6, py + 18]])].map(([l, y], i) => { const b = [l, y - 11, l + w, y + 3]; let cost = i; if (b[0] < x0 - 4 || b[2] > x1 + 14 || b[1] < top + 74 || b[3] > y1) cost += 1e5; cost += 300 * taken.filter((t) => b[0] < t[2] + 4 && b[2] > t[0] - 4 && b[1] < t[3] + 1 && b[3] > t[1] - 1).length + 20 * dots.filter((q) => q.x !== x && q.m[0] + 4 > b[0] && q.m[0] - 4 < b[2] && q.m[1] + 4 > b[1] && q.m[1] - 4 < b[3]).length + 200 * bodies.filter(([u, v]) => (!body || u !== px || v !== py) && u + 17 > b[0] && u - 17 < b[2] && v + 17 > b[1] && v - 17 < b[3]).length; return { b, l, y, cost }; }).sort((p1, q1) => p1.cost - q1.cost)[0];
    if (!c && free.cost >= 20) continue; if (c === "few" && free.cost >= 200) continue; taken.push(free.b); out.push(s("text", { x: tidy(free.l), y: tidy(free.y), class: `nm ${c}`, "data-id": x.id }, said)); }
  for (const [x, c] of [[now.a, "a"], [now.b, "b"]].filter(([x]) => !at(x))) out.push(text(x0 + 8, y1 - 34 + (c === "b" ? 20 : 0), `${x.short}: ${x.n === null ? "no survey published" : "no figure"}`, `nm ${c}`));
  $("#names").replaceChildren(...out);
}
/** What the small marks are, said once, in the first strip; and the hospital under the pointer, named in the strip where it is. */
function told() {
  const out = [], first = now.survey[0], p = cur.rows.get(first.row), y = p.y, ink = D.heard.map((x, i) => ({ x, d: p.dots[i] })).filter((q) => q.d && q.x !== now.a && q.x !== now.b), hot = over && over !== now.a && over !== now.b ? over : null, few = ink.filter((q) => !within(q.x)), rest = ink.filter((q) => within(q.x));
  if (hot) { const id = G.hot && !G.phone ? G.hot : first.row, r = cur.rows.get(id), d = r.dots[D.heard.indexOf(hot)], it = now.items.find((x) => x.row === id); if (d) { const words = `${hot.short} ${valueOf(hot, it)}%`, w = textWidth(words, 13, 600), x = d[0] + 9 + w > G.x1 + 14 ? d[0] - 9 - w : d[0] + 9; out.push(s("text", { x: tidy(x), y: tidy(r.y + G.row - 5), class: "nm hot", "data-id": hot.id }, words)); } }
  else { const light = [[now.a, "a"], [now.b, "b"]].find(([x]) => x.n !== null && !within(x)), words = light ? `${light[0].short}, only ${light[0].n} surveys` : `${rest.length} other hospitals`, w = textWidth(words, 13, light ? 600 : 400), kind = light ? `nm ${light[1]}` : "tell", left = Math.min(...rest.map((q) => q.d[0])), right = Math.max(...rest.map((q) => q.d[0])), f = few[0], fw = f ? textWidth(`${f.x.short}, only ${f.x.n} surveys`, 13) : 0, low = y + G.line + 19; if (!G.open && left - 10 - w > G.x0 - 4) out.push(text(left - 10, low, words, kind, "end")); else if (!G.open && (!f || right + 9 + w < f.d[0] - 8)) { const far = G.x1 + 10 - w, over = right + 8 > far; out.push(text(Math.min(right + 8, far), y + G.line + (over ? 27 : 16), words, kind)); };
    // The chart names it as well, so an open topic leaves the strip clear. On a phone the name stands over the line, tied to its dot.
    if (f && !now.it) { const says = `${f.x.short}, only ${f.x.n} surveys`, from = f.d[0] + 9, clear = !rest.some((q) => q.d[0] > f.d[0]); if (!G.phone && clear && from + fw < G.room + 12) out.push(text(from, y + G.line + 16, says, "tell"));
      else { const end = Math.min(G.x1 + 10, f.d[0] + fw - 8), up = y + G.line - 16, bodies = p.say.filter(Boolean); if (bodies.every((m) => m[2] + m[4] + 6 < end - fw || m[2] - m[4] - 6 > end)) out.push(s("path", { class: "tie", d: `M${tidy(f.d[0])},${tidy(f.d[1] + y - 3)}V${tidy(up + 5)}` }), text(end, up, says, "tell", "end")); } } }
  $("#told").replaceChildren(...out);
}

/* ---- pointing at one hospital: it darkens in every strip, and says its figures ---- */
function nearest(e, row) {
  const b = art.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; if (row) { G.hot = row; const r = cur.rows.get(row), l = r.dots.map((d, i) => [d && Math.hypot(d[0] - x, d[1] + r.y - y), D.heard[i]]).filter((q) => q[0] !== null).sort((p, q) => p[0] - q[0])[0]; return l && l[0] < 12 ? l[1] : null; }
  G.hot = null; const l = (cur.cloud ?? []).map((d, i) => [d && Math.hypot(d[0] - x, d[1] - y), D.heard[i]]).filter((q) => q[0] !== null).sort((p, q) => p[0] - q[0])[0]; return l && l[0] < (e.pointerType === "touch" ? 30 : 20) ? l[1] : null;
}
/** The hospital whose record is open stays marked when nothing else is pointed at. */
function point(x, fromList = false) {
  x ??= kept; if (x === over) return; over = x; for (const r of rows.values()) r.dots.forEach((d, i) => { const on = D.heard[i] === x; d.classList.toggle("hot", on); if (on) r.g.insertBefore(d, r.bar); }); const c = [...$("#cloud").querySelectorAll("circle")]; for (const d of c) d.classList.toggle("hot", d.dataset.id === x?.id); if (!stage.classList.contains("moving")) finish(); if (!fromList) hospitals?.point(x?.id ?? null);
}
function keep(id) { kept = D.heard.find((x) => x.id === id) ?? null; point(kept, true); }
/** One button lies over the hospital being read. Arrow keys carry it to the next one. */
function reader() {
  const b = $("#reader"), x = over ?? (D.heard.includes(now.a) ? now.a : now.b), i = D.heard.indexOf(x), it = now.lead, r = cur.rows.get(it.row), m = now.it ? cur.cloud[i] : r.dots[i] && [r.dots[i][0], r.dots[i][1] + r.y]; b.hidden = !m; if (!m) return; Object.assign(b.style, { left: `${m[0] - 12}px`, top: `${m[1] - 12}px`, width: "24px", height: "24px" });
  b.setAttribute("aria-label", `${x.name}: ${it.label}, ${units(it, valueOf(x, it))}; ${now.whole.label.toLowerCase()}, ${now.yOf(x)}%; ${x.n.toLocaleString("en-US")} completed surveys`);
}
function step(d, up) {
  const it = now.lead, k = up ? now.yOf : (x) => valueOf(x, it), t = up ? (x) => valueOf(x, it) : now.yOf, all = D.heard.filter((x) => valueOf(x, it) !== null).sort((p, q) => k(p) - k(q) || t(p) - t(q) || p.id.localeCompare(q.id)), i = all.indexOf(over ?? now.a); G.hot = null; point(all[clamp(i + d, 0, all.length - 1)]); announce($("#reader").getAttribute("aria-label"));
}

/* ---- the answer, to cite: written from the same figures as the drawing ---- */
function citation() {
  const { a, b, it, whole, yOf } = now, apart = (d) => (d ? `${points(d)} apart` : "the same"), none = D.all.length - D.heard.length, tail = [`Completed surveys: ${[a, b].map((x) => `${x.short} ${x.n !== null ? x.n.toLocaleString("en-US") : "none published"}`).join(", ")}.`,
    `Stays from January 1 to December 31, 2025; survey percentages adjusted by Medicare for who answered and how. Left out of ranks and correlation: ${D.heard.length - now.heard} hospital with under ${FEW} surveys and ${none} with no published survey.`,
    `Centers for Medicare & Medicaid Services, Patient survey (HCAHPS)${["sepsis", "unseen"].includes(it?.row) ? " and Timely and Effective Care" : ""}, released November 12, 2026; gaps and correlation by The Valley Desk.`];
  if (!it) return [`Share of surveyed patients at ${a.name} and at ${b.name}: ${now.survey.map((q) => `${q.label}, ${units(q, q.va)} and ${units(q, q.vb)}${q.apart === null ? "" : `, ${apart(q.apart)}`}`).join("; ")}.`, ...tail].join(" ");
  const of = it.kind === "topic" ? " of surveyed patients" : it.row === "returned" ? " of surveys" : " of patients", parts = Object.keys(it.parts).length;
  const two = (f, share) => { const [p, q] = [f(a), f(b)], one = (v, x, w = "") => (v === null ? `no figure for ${x.name}` : `${v}%${w} at ${x.name}`); return `${one(p, a, share)}, ${one(q, b, p === null ? share : "")}${p === null || q === null ? "" : `, ${apart(Math.abs(p - q))}`}`; };
  const pool = now.survey.map((q) => q.apart ?? -1), widest = it.kind === "topic" && it.id === it.row && it.apart > 0 && it.apart === Math.max(...pool);
  return [`${it.label.replace(/, 2024$/, "")}${parts && it.id === it.row ? ` (average of ${parts} questions)` : ""}: ${two((x) => valueOf(x, it), of)}${widest ? `, ${pool.filter((v) => v === it.apart).length > 1 ? "among the widest gaps" : "the widest gap"} of 9 topics` : ""}${it.when === "2024" ? ", 2024" : ""}.`,
    `${whole.label}: ${two(yOf, " of surveyed patients")}.`, it.fit.r === null ? `Too few hospitals for a correlation, ${it.fit.n}.` : `The two have a correlation of ${r2(it.fit.r)} across ${it.fit.n} hospitals in nine counties around Philadelphia with at least ${FEW} completed surveys.`, ...tail].join(" ");
}

/* ---- choices ---- */
const swap = (slot, id) => { const v = state.value, mine = slot === "a" ? v.hospital : v.other, yours = slot === "a" ? v.other : v.hospital; if (id === mine) return; state.set(id === yours ? { hospital: v.other, other: v.hospital } : { [slot === "a" ? "hospital" : "other"]: id }); };
function pairSheet(btn, slot) {
  const mine = slot === "a" ? now.a : now.b, f = finder({ "aria-label": "Find a hospital", placeholder: "Hospital, system or former name" }), box = h("div"), sorted = [...D.all].sort((p, q) => (now.yOf(q) ?? -1) - (now.yOf(p) ?? -1) || p.name.localeCompare(q.name));
  const fill = () => { const plain = (w) => w.toLowerCase().replaceAll("’", "'"), t = plain(f.input.value.trim()), hit = sorted.filter((x) => !t || [x.name, x.short, x.system, x.county, x.reported, ...x.was.map((w) => w.name)].map(plain).join(" ").includes(t)); box.replaceChildren(...(hit.length ? hit.map((x) => h("button", { type: "button", class: "k-row pick", "data-pick": x.id, "aria-pressed": String(x === mine), onclick: () => { closeSheet(true); swap(slot, x.id); } }, h("span", {}, x.name), h("b", {}, x.n === null ? "no survey" : `${now.yOf(x)}%`))) : [h("p", { class: "none" }, "No hospital by that name")])); };
  f.input.oninput = fill; f.input.addEventListener("keydown", (e) => { if (e.key !== "Enter" || !f.input.value.trim()) return; e.preventDefault(); box.querySelector(".pick")?.click(); }); fill(); openSheet(btn, h("div", { class: `choose ${slot}`, role: "dialog", "aria-label": `Replace ${mine.short}` }, f.el, h("p", { class: "cap" }, h("span", {}, `Replace ${mine.short}`), h("span", {}, now.whole.label)), box), { focus: f.input });
}
function askSheet(btn, t) {
  const row = (id, label) => { const it = ASKED.get(id), on = state.value.x === id, va = valueOf(now.a, it), vb = valueOf(now.b, it); return h("button", { type: "button", class: "k-row pick", "data-ask": id, "aria-pressed": String(on), onclick: () => { closeSheet(true); state.set({ x: id }); } }, h("span", {}, label), h("b", { class: "va" }, units(it, va)), h("b", { class: "vb" }, units(it, vb))); }, parts = Object.entries(t.parts);
  openSheet(btn, h("div", { class: "asks", role: "dialog", "aria-label": "One question of this topic" }, row(t.id, `${t.label}, average of ${parts.length}`), parts.map(([id, p]) => row(id, p.label))));
}
function hospitalSheet(x) {
  const pick = (slot, was, c) => h("button", { type: "button", class: "k-row", "data-slot": slot, onclick: () => { closeSheet(true); swap(slot, x.id); } }, small(c), h("span", {}, `Compare in place of ${was.short}`)), chosen = x === now.a || x === now.b;
  openSheet($("#reader"), h("div", { role: "dialog", "aria-label": x.name }, h("p", { class: "cap" }, h("span", {}, x.name)), chosen ? h("button", { type: "button", class: "k-row", "data-slot": "swap", onclick: () => { closeSheet(true); swap("a", now.b.id); } }, "Swap blue and rust") : [pick("a", now.a, A), pick("b", now.b, B)], h("button", { type: "button", class: "k-row", "data-open": "", onclick: () => { closeSheet(false); hospitals.open(acts.list); state.set({ list: "hospitals" }, { replace: true }); hospitals.choose(x.id); keep(x.id); } }, "Every answer and its record")), { onclose: () => setTimeout(() => { if (!$("#reader").matches(":focus")) point(null); }, 60) });
}

/* ---- lists ---- */
const RECORD = (x) => commons(`?view=records&subject_id=${encodeURIComponent(x.id)}&track=hospital-quality${x.cancer ? "-pch" : ""}`), DATASET = "https://data.cms.gov/provider-data/dataset/dgck-syfz", CANCER = "https://data.cms.gov/provider-data/dataset/iy27-wz37", NOT = () => gap("unreported", "not published"), LITTLE = (x) => gap("na", `not ranked: only ${x.n} surveys`), margin = (p, n) => 196 * Math.sqrt((p / 100) * (1 - p / 100) / n);
function makeLists() {
  const cell = (x, it) => { const v = valueOf(x, it); return v === null ? (x.n === null && it.kind !== "fact" ? NOT(x) : gap("unreported")) : v; };
  const columns = () => { const it = now.lead, w = now.whole; return [
    { id: "name", head: "Hospital", width: 210, value: (x) => x.name }, { id: "x", head: it.label, unit: "%", of: it.row === "returned" ? "of surveys" : "of patients", first: "down", value: (x) => cell(x, it), always: true, means: it.kind === "topic" ? `share of surveyed patients: ${it.label}` : it.label },
    { id: "y", head: w.label, unit: "%", of: "of patients", first: "down", value: (x) => (x.n === null ? NOT(x) : now.yOf(x)), always: true, means: `share of surveyed patients: ${w.label}` }, { id: "n", head: "Completed surveys", unit: "", value: (x) => (x.n === null ? NOT(x) : x.n), means: "completed surveys, January to December 2025" },
    { id: "back", head: "Returned", unit: "%", of: "of surveys", value: (x) => x.v.response ?? NOT(x), means: "survey response rate" }, { id: "system", head: "System or owner", value: (x) => x.system || gap("na", "independent") }, { id: "county", head: "County", value: (x) => x.county || gap("unreported") } ]; };
  hospitals = list({ name: "Hospitals", things: ["hospital", "hospitals"], needs: 760, columns: columns(), sort: ["y", "down"], search: (x) => [x.short, x.reported, x.ccn, ...x.was.map((w) => w.name)], where: (id) => { const i = D.heard.findIndex((x) => x.id === id); return i < 0 ? null : now.it ? $("#cloud").children[i] : rows.get(now.lead.row).dots[i]; },
    mark: (x) => (x === now.a ? small(A) : x === now.b ? small(B) : small()), onpoint: (id) => point(id ? D.heard.find((x) => x.id === id) ?? null : null, true), onchoose: (id) => keep(id),
    record: (x) => ({ ids: [["Medicare number", x.ccn]], facts: x.n === null ? [["Patient survey, 2025", gap("unreported", `not published: ${x.why}`)], ["In Medicare’s file as", x.reported]] : [...(now.lead.answers ?? []).map(([m, w]) => [`${now.lead.label}: ${w}`, x.v[m] ?? gap("unreported"), "%"]), ...now.whole.answers.map(([m, w]) => [`${state.value.y === "rating" ? "Rating" : "Would recommend"}: ${w}`, x.v[m] ?? gap("unreported"), "%"]), ["Chance alone, estimated", `±${margin(now.yOf(x), x.n).toFixed(1)} points on ${now.yOf(x)}%`], ["Dates of the stays", "January 1 to December 31, 2025"], ["In Medicare’s file as", x.reported]], links: [["All its records", RECORD(x)], x.cancer ? ["Medicare’s table for cancer hospitals", CANCER] : ["Medicare’s table", DATASET]],
      more: x.n === null ? null : h("div", { class: "puts" }, x === now.a ? null : h("button", { type: "button", class: "ev-act", onclick: () => swap("a", x.id) }, `Compare in place of ${now.a.short}`), x === now.b ? null : h("button", { type: "button", class: "ev-act", onclick: () => swap("b", x.id) }, `Compare in place of ${now.b.short}`)) }) });
  hospitals.columns = columns;
  const all = [...TOPICS].flatMap((t) => [ASKED.get(t.id), ...Object.keys(t.parts).map((id) => ASKED.get(id))]); questions = null;
  const make = () => list({ name: "Every question", things: ["answer", "answers"], needs: 760, columns: [{ id: "label", head: "What patients said", value: (x) => x.label }, { id: "a", head: now.a.short, unit: "%", value: (x) => x.va ?? NOT(now.a), always: true, first: "down" }, { id: "b", head: now.b.short, unit: "%", value: (x) => x.vb ?? NOT(now.b), always: true, first: "down" }, { id: "apart", head: "Apart", unit: "points", value: (x) => x.apart ?? gap("unreported"), first: "down" }, { id: "r", head: "Correlation", unit: "", decimals: 2, value: (x) => x.r ?? gap("na", "too few"), first: "down", means: "Pearson correlation between hospitals" }, { id: "kind", head: "Kind", value: (x) => (x.id === x.row ? "Topic, average of its questions" : `One question of ${ASKED.get(x.row).label}`), record: true }],
    sort: ["apart", "down"], keep: true, where: () => rows.get(now.lead.row).label, onchoose: (id) => { if (id && id !== state.value.x) state.set({ x: id }); }, record: (x) => ({ facts: [...x.answers.flatMap(([m, w]) => [[`${now.a.short}: ${w}`, now.a.v[m] ?? NOT(now.a), "%"], [`${now.b.short}: ${w}`, now.b.v[m] ?? NOT(now.b), "%"]]), [`Rank, ${now.a.short}`, x.va === null ? NOT(now.a) : !within(now.a) ? LITTLE(now.a) : `${rankOf(x.va, x.pool).text} of ${x.pool.length}`], [`Rank, ${now.b.short}`, x.vb === null ? NOT(now.b) : !within(now.b) ? LITTLE(now.b) : `${rankOf(x.vb, x.pool).text} of ${x.pool.length}`]], links: [["Medicare’s table", DATASET]] }) });
  questions = make(); questions.of = () => all.map((it) => { const va = valueOf(now.a, it), vb = valueOf(now.b, it), p = D.heard.filter((q) => within(q) && valueOf(q, it) !== null); return { ...it, va, vb, apart: va === null || vb === null ? null : Math.abs(va - vb), r: match(p.map((q) => [valueOf(q, it), now.yOf(q)])).r, pool: p.map((q) => valueOf(q, it)) }; });
}
function fillLists() {
  const cols = hospitals.columns(); hospitals.set({ columns: cols, rows: D.all }); questions.set({ rows: questions.of(), chosen: state.value.x });
}
const save = () => {
  const { a, b, lead: it, whole } = now, min = FEW, qs = state.value.list === "questions", from = ["Centers for Medicare & Medicaid Services, Patient survey (HCAHPS), Hospital, November 12, 2026 release", DATASET], base = { dates: "Stays from January 1 to December 31, 2025", source: from, choices: { "First hospital": `${a.name} (${a.ccn})`, "Second hospital": `${b.name} (${b.ccn})`, "Compared on": now.it ? it.label : "all nine topics", "Set against": whole.label, "Fewest completed surveys, for ranks and correlation": min }, definitions: ["Percentages are Medicare's, adjusted for who answered and how, in whole percents.", "A topic is the average of its own questions.", `Fox Chase Cancer Center is in Medicare's file of cancer hospitals: the same survey and period, ${CANCER}.`, `Correlation is Pearson's r between hospitals with at least ${min} completed surveys, each counted once. It describes hospitals, not single patients.`, ...(qs ? [] : ["Sepsis care (2025) and left emergency unseen (2024) are from Medicare, Timely and Effective Care, Hospital, https://data.cms.gov/provider-data/dataset/yv7e-xc69."])] };
  if (qs) return download({ ...base, file: "patient-survey-questions", what: `What patients said at ${a.name} and ${b.name}`, shown: questions.says, rows: questions.rows, columns: [{ id: "label", head: "What patients said", value: (x) => x.label }, { id: "a", head: a.name, unit: "%", value: (x) => x.va ?? NOT(a) }, { id: "b", head: b.name, unit: "%", value: (x) => x.vb ?? NOT(b) }, { id: "d", head: "Apart", unit: "points", value: (x) => x.apart ?? gap("unreported") }, { id: "r", head: "Correlation", value: (x) => x.r ?? gap("na", "too few") }] });
  download({ ...base, file: "patient-survey-hospitals", what: `What patients said at ${D.heard.length} hospitals in nine counties around Philadelphia`, shown: hospitals.says, rows: hospitals.rows, columns: [{ id: "name", head: "Hospital", value: (x) => x.name }, { id: "ccn", head: "Medicare number", value: (x) => x.ccn }, { id: "county", head: "County", value: (x) => x.county }, { id: "n", head: "Completed surveys", value: (x) => x.n ?? NOT(x) }, ...Object.entries(WHOLE).map(([id, w]) => ({ id, head: w.label, unit: "%", value: (x) => valueOf(x, w) ?? NOT(x) })), ...(it.id === it.row ? [] : [it]), ...TOPICS, ...FACTS].map((c) => (c.value ? c : { id: c.id, head: c.label, unit: "%", value: (x) => valueOf(x, c) ?? (c.kind === "fact" ? gap("unreported") : NOT(x)) })) });
};
const source = () => ({ cite: citation(), from: [[link("Patient survey (HCAHPS), Hospital", DATASET), ", Medicare, released November 12, 2026"], [link("Patient Survey, PPS-Exempt Cancer Hospital", CANCER), ", Medicare, released November 12, 2026, for Fox Chase"], [link("Timely and Effective Care, Hospital", "https://data.cms.gov/provider-data/dataset/yv7e-xc69"), ", Medicare, for sepsis care and patients who left emergency unseen"]],
  counted: [`Adults surveyed after a stay between January and December 2025, at ${D.heard.length} hospitals. ${D.all.length - D.heard.length} more in Medicare’s files have no published survey; they are in the list.`, "Medicare adjusts each percentage for who answered and how. A topic is the average of its questions."],
  marks: [{ mark: s("svg", { width: 16, height: 16, viewBox: "0 0 16 16" }, s("circle", { cx: 8, cy: 8, r: 3, class: "keydot few" })), text: `Under ${FEW} completed surveys: shown, but not in ranks, the trend or the correlation` }, { mark: s("svg", { width: 16, height: 16, viewBox: "0 0 16 16" }, s("line", { x1: 1, y1: 13, x2: 15, y2: 3, class: "keyline" })), text: "Straight line that fits the hospitals best. Correlation is 1 when all lie on it and 0 when there is none; it does not show a cause." }], credit: D.sources[0]?.attribution });

/* ---- drawing it all ---- */
function header() {
  for (const [slot, x] of [["a", now.a], ["b", now.b]]) { const b = $(`#pick-${slot}`), t = x.short.replace("(closed)", "").trim(); if (b.textContent !== t) b.textContent = t; b.setAttribute("aria-label", `${x.name.replace("(closed)", "").trim()}. Change hospital`); b.onclick = () => pairSheet(b, slot); }
  $("#where").textContent = `${D.heard.length} hospitals, nine counties around Philadelphia, Medicare’s HCAHPS survey, stays in 2025`;
}
function lay() { measure(); measure(); words(); plan(); }
function draw() { now = read(); if (over && !D.heard.includes(over)) over = null; header(); lay(); go(); fillLists(); acts.changed(!state.isDefault()); }
/** On a phone the chart stands under the nine strips, so it is brought into the window; closing it goes back to its strip. */
function follow(was) { if (!G.phone) return; const top = stage.getBoundingClientRect().top + scrollY, to = now.it ? top + G.box.top - 14 : was ? top + G.rows.get(was).y - 40 : null; if (to !== null) scrollTo({ top: to, behavior: calm.matches ? "instant" : "smooth" }); }
async function main() {
  [D] = await Promise.all([load(), fontsReady()]); const ids = new Set(D.all.map((x) => x.id)), all = D.heard.flatMap((x) => TOPICS.map((t) => valueOf(x, t))).filter((v) => v !== null); { const n = TOPICS.map((t) => { const c = {}; for (const x of D.heard) { const v = valueOf(x, t); if (v !== null) c[v] = (c[v] ?? 0) + 1; } return Math.max(...Object.values(c)); }); D.most = Math.max(...n); } D.span9 = [Math.floor(Math.min(...all) / 10) * 10, 100];
  const first = (v) => (ids.has(v.hospital) ? v.hospital : v.other === HUP ? TEMPLE : HUP);
  mend(state, (v) => ({ hospital: first(v), other: ids.has(v.other) && v.other !== first(v) ? v.other : first(v) === TEMPLE ? HUP : TEMPLE, x: ASKED.has(v.x) ? v.x : "", y: WHOLE[v.y] ? v.y : "recommend", order: ["match", "apart"].includes(v.order) ? v.order : "apart", list: ["hospitals", "questions"].includes(v.list) ? v.list : "" }));
  // An address from when the least number of surveys could be set still opens; that choice is gone.
  if (new URLSearchParams(location.search).has("min")) { const u = new URL(location.href); u.searchParams.delete("min"); history.replaceState(history.state, "", u); }
  now = read(); build(); makeLists(); acts = corner({ reset: () => state.reset(), source, download: save, list: [questions, hospitals] }); $("#foot").append(acts.el); $("#shut").append(icon("remove", { size: 18 }));
  $("#facts").onclick = () => state.set(now.shown ? { facts: false, ...(now.it?.kind === "fact" ? { x: "" } : {}) } : { facts: true }); $("#shut").onclick = () => { const id = now.it.row; state.set({ x: "" }); rows.get(id).label.focus({ preventScroll: true }); };
  $("#topic").onclick = () => now.it && Object.keys(now.it.topic.parts).length && askSheet($("#topic"), now.it.topic);
  $("#order").onclick = () => openSheet($("#order"), h("div", { role: "dialog", "aria-label": "Order" }, [["apart", "Most points apart first"], ["match", `Strongest correlation with ${now.whole.noun} first`]].map(([id, w]) => h("button", { type: "button", class: "k-row", "data-order": id, "aria-pressed": String(state.value.order === id), onclick: () => { closeSheet(true); state.set({ order: id }); } }, w))));
  $("#yname").onclick = () => openSheet($("#yname"), h("div", { role: "dialog", "aria-label": "Set against" }, Object.entries(WHOLE).map(([id, w]) => h("button", { type: "button", class: "k-row pick", "data-y": id, "aria-pressed": String(state.value.y === id), onclick: () => { closeSheet(true); state.set({ y: id }); } }, h("span", {}, w.label), h("b", { class: "va" }, units(w, valueOf(now.a, w))), h("b", { class: "vb" }, units(w, valueOf(now.b, w)))))));
  const rd = $("#reader"); rd.onclick = () => hospitalSheet(over ?? now.a); rd.onfocus = () => { if (rd.matches(":focus-visible")) point(over ?? now.a); }; rd.onblur = () => setTimeout(() => { if (document.activeElement !== rd && rd.getAttribute("aria-expanded") !== "true") point(null); }, 80);
  rd.addEventListener("keydown", (e) => { const d = { ArrowRight: [1], ArrowLeft: [-1], ArrowUp: [1, true], ArrowDown: [-1, true] }[e.key]; if (d && rd.getAttribute("aria-expanded") !== "true") { e.preventDefault(); step(...d); } });
  for (const [id, t] of [["questions", questions], ["hospitals", hospitals]]) t.onopen = (is) => { if (!is && t === hospitals) keep(null); if (is) state.set({ list: id }, { replace: true }); else if (state.value.list === id) state.set({ list: "" }, { replace: true }); };
  draw(); state.subscribe((_, changed) => { if (changed && changed.every((k) => k === "list" || k === "sort")) { acts.changed(!state.isDefault()); return; } closeSheet(); const was = now.it?.row; draw(); if (was !== now.it?.row) follow(was); });
  if (state.value.list) (state.value.list === "questions" ? questions : hospitals).open(acts.list, { quiet: true });
  const refit = () => { if (Math.max(320, page.clientWidth) === G.W && innerHeight === G.H) return; const phone = G.phone; lay(); if (phone && G.phone && innerHeight !== G.H) return; go(true); }; addEventListener("resize", refit); new ResizeObserver(() => requestAnimationFrame(refit)).observe(page); if (now.it) follow(); ready();
}
main().catch(fail);
