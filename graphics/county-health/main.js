// Clear county differences: two banks of 95% ranges, and the open space between them.
import { q, createState, h, s, announce, ready, fail, COUNTIES } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as findLine, link, mend } from "../shared/corner.js";
import { list as things, download, gap, gapMark, range } from "../shared/evidence.js";
import { build, pair, byMeasure, byCounty, groups, countyName, stateOf, PA } from "./model.js";
import { lay, LABEL } from "./layout.js";

const HOME = { county: "42101", with: "42091", measure: "csmoking", view: "", list: "", show: "" };
const state = createState(HOME), app = document.querySelector("#app"), still = matchMedia("(prefers-reduced-motion: reduce)");
let measures, src, st = {}, L, over = "", live = new Map(), clock = 0, prog = 1, W = 0;
const pc = (v) => `${v.toFixed(1)}%`, pts = (v) => `${Math.abs(v).toFixed(1)} ${Math.abs(v) === 1 ? "point" : "points"}`, span = (x) => `${x.lo.toFixed(1)}–${x.hi.toFixed(1)}`, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ease = (u) => u * u * (3 - 2 * u);
const NUM = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight"], cName = (c) => COUNTIES[c];
const unpublished = (c) => gap("unreported", `not published for ${stateOf(c)}`);

/* ---------- what is on the page ---------- */
const word = (id, ink) => h("button", { id, type: "button", class: "k-word", "data-ink": ink, "aria-haspopup": "dialog", "aria-expanded": "false" });
const wordA = word("a", "a"), wordB = word("b", "b"), wordM = word("measure"), rest = h("span", { id: "rest" }), who = h("span", { id: "who" });
const sub = h("p", { id: "sub" }), now = h("section", { id: "now", "aria-label": "Chosen measure" }), pics = h("div", { id: "pics", role: "group", "aria-label": "Picture" }), legend = h("div", { id: "key", role: "group", "aria-label": "Key" });
const side = h("div", { id: "side" }, h("header", {}, h("h1", {}, h("span", {}, "Clear differences,"), " ", wordA, " ", h("span", { class: "and" }, "and ", wordB, rest)), sub), now, pics, legend);
const art = s("svg", { id: "art", "aria-hidden": "true" }), gRows = s("g", {}), gTop = s("g", { class: "late" }), gBack = s("g", { class: "late" }), hits = h("div", { id: "hits", role: "group", "aria-label": "Rows of the drawing" }), tags = h("div", { id: "tags", class: "late" }), empty = h("div", { id: "empty", hidden: true }), blank = h("div", { id: "blank", hidden: true }), lost = h("button", { type: "button", id: "lost", class: "ev-act" });
art.append(gBack, gRows, gTop); const fig = h("div", { id: "fig" }, art, hits, tags, blank, empty), main = h("div", { id: "draw" }, fig, lost); app.append(side, main);

const pen = document.createElement("canvas").getContext("2d"), wide = (t, size, bold) => { pen.font = `${bold ? 600 : 400} ${size}px "IBM Plex Sans"`; return pen.measureText(t).width; };

/* ---------- the marks ---------- */
const KEYS = ["y", "ha", "hb", "ax0", "ax1", "av", "bx0", "bx1", "bv", "ox0", "ox1", "nameX", "valA", "valB", "gx", "on"];
const lit = (id) => id === over || id === L.chosen;
/** One row as numbers. The overlap is what the two ranges share, or nothing at the middle of the gap. */
function shape(p) {
  const l = Math.max(p.ax0, p.bx0), r = Math.min(p.ax1, p.bx1), m = (l + r) / 2, open = p.r.clear;
  return { ...p, ox0: open ? m : Math.min(l, r - .75), ox1: open ? m : Math.max(r, l + .75), on: 1 };
}
function node(id) {
  const n = { id, g: s("g", { class: "row" }), a: s("rect", { class: "bar a" }), b: s("rect", { class: "bar b" }), o: s("rect", { class: "both" }), ta: s("rect", { class: "tick" }), tb: s("rect", { class: "tick" }), name: s("text", { class: "name", "text-anchor": "end" }), va: s("text", { class: "val a" }), vb: s("text", { class: "val b" }), gap: s("text", { class: "gap", "text-anchor": "middle" }) };
  n.g.append(n.a, n.b, n.o, n.ta, n.tb, n.name, n.va, n.vb, n.gap); return n;
}
const box = (e, x0, x1, y, h) => { e.setAttribute("x", x0.toFixed(2)); e.setAttribute("width", Math.max(0, x1 - x0).toFixed(2)); e.setAttribute("y", (y - h / 2).toFixed(2)); e.setAttribute("height", Math.max(0, h).toFixed(2)); };
const at = (e, x, y) => { e.setAttribute("x", x.toFixed(2)); e.setAttribute("y", y.toFixed(2)); };
function put(n, v) {
  box(n.a, v.ax0, v.ax1, v.y, v.ha); box(n.b, v.bx0, v.bx1, v.y, v.hb); box(n.o, v.ox0, v.ox1, v.y, v.hb); box(n.ta, v.av - 1, v.av + 1, v.y, v.ha); box(n.tb, v.bv - 1, v.bv + 1, v.y, v.hb);
  const d = n.big ? 5.5 : 4.5; at(n.name, v.nameX, v.y + d - (n.rise ?? 0)); at(n.va, v.valA, v.y + d); at(n.vb, v.valB, v.y + d); at(n.gap, v.gx, v.y + d); n.g.style.opacity = v.on;
}
/** What each row says and how strongly it stands, apart from where it is. */
function dress(n, p) {
  const { r } = p, own = lit(r.id), counties = L.view === "counties"; n.big = p.big; n.g.setAttribute("class", `${n.fresh ? "fresh " : ""}row${r.clear ? " clear" : ""}${own ? " own" : ""}${p.big ? " big" : ""}`); n.g.dataset.id = r.id;
  n.name.textContent = r.name; n.name.setAttribute("text-anchor", p.over ? "start" : "end"); n.rise = p.over ?? 0; n.va.textContent = counties ? "" : pc(r.a.v); n.vb.textContent = pc(r.b.v);
  n.va.setAttribute("text-anchor", r.up ? "start" : "end"); n.vb.setAttribute("text-anchor", counties || r.up ? "end" : "start"); n.gap.textContent = p.say; n.gap.setAttribute("text-anchor", p.gapEnd);
}
/** The two counties change places: every bar stays where it is and takes the other color. */
const PAIRS = [["ax0", "bx0"], ["ax1", "bx1"], ["av", "bv"], ["ha", "hb"], ["valA", "valB"]];
function trade(n) {
  for (const [x, y] of [["a", "b"], ["ta", "tb"], ["va", "vb"]]) [n[x], n[y]] = [n[y], n[x]];
  n.a.setAttribute("class", "bar a"); n.b.setAttribute("class", "bar b"); n.va.setAttribute("class", "val a"); n.vb.setAttribute("class", "val b");
  for (const v of [n.from, n.to]) for (const [x, y] of PAIRS) [v[x], v[y]] = [v[y], v[x]];
}
/** Rows that pass another on the way travel without their words. */
function crossing(was, is) { const old = new Map(was.map((id, i) => [id, i])), both = is.filter((id) => old.has(id)); return new Set(is.filter((id) => !old.has(id) || both.some((o) => (both.indexOf(o) - both.indexOf(id)) * (old.get(o) - old.get(id)) < 0))); }
const mix = (f, t, u) => { const v = {}; for (const k of KEYS) v[k] = f[k] + (t[k] - f[k]) * u; return v; };
function place(jump) {
  const t0 = performance.now(), next = new Map(), nowAt = (n) => (n.u < 1 ? mix(n.from, n.to, n.u) : n.to), turn = L.was && L.was !== L.view, passes = L.wasRows && !turn ? crossing(L.wasRows, L.rows.map((p) => p.r.id)) : new Set();
  if (L.swap) for (const n of live.values()) trade(n);
  const oldOwn = [...live.values()].find((n) => !n.gone && n.id === L.wasOwn), start = turn && oldOwn ? nowAt(oldOwn) : null, target = turn && (L.rows.find((p) => p.r.id === L.chosen) ?? L.rows[0]);
  for (const p of L.rows) {
    const id = p.r.id, to = shape(p); let n = live.get(id); const same = n && !turn; if (turn && id === L.chosen && oldOwn) { n = oldOwn; live.delete(oldOwn.id); n.id = id; } else if (n && turn) n = null;
    const from = same || (n && turn) ? { ...nowAt(n) } : start ? { ...start, on: 0 } : { ...to, on: 0 }; n ??= node(id); live.delete(id); n.id = id; n.gone = false; n.fresh = id !== L.chosen && (turn || passes.has(id)); dress(n, p); n.from = from; n.to = to; n.u = 0; n.p = p; next.set(id, n);
  }
  for (const n of live.values()) { if (n.gone) { n.g.remove(); continue; } n.from = nowAt(n); n.to = target ? { ...shape(target), on: 0 } : { ...n.from, on: 0 }; n.u = 0; n.gone = true; n.g.classList.add("fresh"); }
  const all = [...[...live.values()].filter((n) => n.gone && n.g.isConnected), ...next.values()]; live = new Map(all.map((n) => [n.gone ? `gone:${n.id}` : n.id, n])); gRows.replaceChildren(...all.map((n) => n.g));
  cancelAnimationFrame(clock); const time = jump || still.matches ? 0 : 560; let worded = false;
  const tick = () => {
    prog = time ? clamp((performance.now() - t0) / time, 0, 1) : 1; const u = ease(prog), home = prog > .8;
    for (const [k, n] of live) { n.u = u; put(n, prog < 1 ? { ...mix(n.from, n.to, u), ...(n.gone && { on: n.from.on * Math.max(0, 1 - prog * 1.7) }) } : n.to); if (prog === 1 && n.gone) { n.g.remove(); live.delete(k); } }
    if (home && !worded) { worded = true; for (const n of live.values()) if (!n.gone) { n.fresh = false; n.g.classList.remove("fresh"); } }
    fig.dataset.moving = prog === 1 ? "" : turn && !home ? "turn" : "1"; if (prog < 1) clock = requestAnimationFrame(tick);
  }; tick();
}
/** Pointing: the row answers at once, nothing else moves. */
function point(id) {
  id ??= ""; if (over === id || fig.dataset.moving) return; over = id;
  for (const n of live.values()) if (!n.gone) dress(n, n.p);
  readout(); table.point(id || null);
}

/* ---------- letters round the marks ---------- */
const T = (x, y, t, o = {}) => s("text", { x, y, ...o }, t);
function around() {
  const back = [], top = [];
  if (L.view === "counties" && L.rows.length) {
    for (const t of L.ticks) back.push(s("path", { class: "grid", d: `M${t.x} ${L.top - 10}V${L.height}` }), T(t.x, L.top - 16, `${t.t}%`, { class: "tickt", "text-anchor": "middle" }));
    const a = L.rows[0], label = `${cName(st.a)} ${pc(a.r.a.v)}`, w = wide(label, 16, true); top.push(T(clamp(a.av, Math.min(L.left + w / 2, L.inner - w / 2), L.inner - w / 2), 14, label, { class: "crown", "text-anchor": "middle" }));
  }
  if (L.view === "measures" && L.rows.length) {
    // The two banks and the space between them are named over the drawing, with the one length that compares them.
    const t = L.rows.some((p) => p.inside) ? "Points between ranges" : "", w = t ? wide(t, 13, true) / 2 : 12, z = clamp(L.zero, w + 20 + wide("← Lower", 13, true), L.inner - w - 20 - wide("Higher →", 13, true)), n = [1, 2, 5, 10].reduce((m, v) => (v * L.k <= 100 ? v : m), 1), half = (n * L.k) / 2;
    top.push(T(z, 13, t, { class: "head", "text-anchor": "middle" }), T(z - w - 20, 13, "← Lower", { class: "head", "text-anchor": "end" }), T(z + w + 20, 13, "Higher →", { class: "head" }), s("path", { class: "ruler", d: `M${L.zero - half} 22V32M${L.zero - half} 27H${L.zero + half}M${L.zero + half} 22V32` }), T(L.zero + half + 8, 31.5, n === 1 ? "1 point" : `${n} points`));
  }
  // The place each label at the side belongs to.
  for (const m of L.marks) if (m.y0 !== undefined) back.push(s("path", { class: `brace g${m.g}`, d: `M${L.inner + 10} ${m.y0 + 3}V${m.y1 - 3}` }));
  gBack.replaceChildren(...back); gTop.replaceChildren(...top);
  const sets = groups(L.all.rows), unit = L.view === "counties" ? ["county", "counties"] : ["measure", "measures"];
  tags.replaceChildren(...L.marks.map((m) => {
    const n = sets[m.g].length, up = m.g === 0, name = m.g === 1 ? "Ranges overlap" : L.view === "counties" ? `${cName(st.a)} clearly ${up ? "higher" : "lower"}` : `${cName(up ? st.a : st.b)} clearly higher`, ink = m.g === 1 ? "" : L.view === "counties" || up ? "a" : "b";
    return h("button", { type: "button", class: `tag ${ink}${m.at === undefined ? " flat" : ""}`, "data-group": m.g, "data-key": `g${m.g}`, "aria-pressed": String(st.show === SETS[m.g]), style: m.at === undefined ? { left: "0px", top: `${m.y}px` } : { left: `${L.inner + 22}px`, top: `${m.at - 30}px`, width: `${LABEL}px` }, onclick: () => openOnly(SETS[m.g]) }, h("span", { class: "n" }, h("b", {}, n), ` of ${L.all.rows.length}`), h("span", {}, name), h("span", { class: "sr-only" }, `, ${n} ${unit[n === 1 ? 0 : 1]}`));
  }));
}
/** One button for each row: arrows move, Enter chooses, a second press opens its record. */
function touch() {
  const held = hits.contains(document.activeElement) ? document.activeElement.dataset.id : null, first = L.rows.find((p) => p.r.id === L.chosen) ?? L.rows[0];
  hits.replaceChildren(...L.rows.map((p) => h("button", { type: "button", tabindex: p === first ? 0 : -1, "data-id": p.r.id, "aria-pressed": String(p.r.id === L.chosen), "aria-label": `${L.view === "counties" ? countyName(p.r.id) : p.r.name}: ${words(p.r)}`, style: { top: `${(p.mid ?? p.y) - p.pitch / 2}px`, height: `${p.pitch}px`, width: `${L.inner}px` }, onclick: () => (p.r.id === L.chosen ? openRecord(p.r.id) : choose(p.r.id)), onpointerenter: (e) => { if (e.pointerType === "mouse") point(p.r.id); }, onfocus: (e) => { if (e.target.matches(":focus-visible")) point(p.r.id); }, onblur: () => point("") })));
  if (held) (hits.querySelector(`[data-id="${CSS.escape(held)}"]`) ?? hits.querySelector("[tabindex='0']"))?.focus({ preventScroll: true });
}
hits.addEventListener("pointerleave", () => point(""));
hits.addEventListener("keydown", (e) => { const l = [...hits.children], i = l.indexOf(document.activeElement), to = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (i < 0 || (!to && !["Home", "End"].includes(e.key))) return; e.preventDefault(); const n = l[e.key === "Home" ? 0 : e.key === "End" ? l.length - 1 : clamp(i + to, 0, l.length - 1)]; l[i].tabIndex = -1; n.tabIndex = 0; n.focus(); });
/* A press that slides down the rows keeps the one it ends on. */
let pressed = null; const rowAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.("#hits button")?.dataset.id ?? null;
hits.addEventListener("pointerdown", (e) => { pressed = e.pointerType !== "touch" && e.button === 0 ? rowAt(e) : null; });
addEventListener("pointerup", (e) => { const from = pressed, to = from === null ? null : rowAt(e); pressed = null; if (to !== null && to !== from && to !== L.chosen) choose(to); });
const choose = (id) => state.set(st.view === "counties" ? { with: id } : { measure: id });

/* ---------- the figures ---------- */
const result = (r) => (r.missing ? "" : r.group === 1 ? "Ranges overlap" : `${cName(r.up ? r.ca : r.cb)} clearly higher`);
const words = (r) => (r.missing ? "not published for both counties" : `${cName(r.ca)} ${pc(r.a.v)}, 95% range ${span(r.a)}; ${cName(r.cb)} ${pc(r.b.v)}, 95% range ${span(r.b)}; ${pts(r.apart)} apart; ${r.clear ? `${pts(r.gap)} between the ranges` : "the ranges overlap"}`);
function readout() {
  const v = st.view === "counties", b = v && over ? over : st.b, m = !v && over ? measures.get(over) : st.m, r = pair(m, st.a, b), cell = (c, ...k) => h("span", { class: c }, ...k);
  wordM.textContent = m.name; who.textContent = `of ${m.who}, ${m.year}`;
  const line = (c, x, ink) => [cell(`who ${ink}`, cName(c)), ...(x ? [cell("num share", pc(x.v)), cell("num", span(x))] : [cell("none", gapMark(unpublished(c), 14), "not published")])];
  figures.replaceChildren(...(r.a || r.b ? [cell(""), cell("head", "Share"), cell("head", "95% range")] : []), ...line(st.a, r.a, "a"), ...line(b, r.b, "b"), ...(r.missing ? [] : [cell("rule"), cell("sum", "Points apart"), cell("num share", Math.abs(r.apart).toFixed(1)), r.clear ? cell("num gapnum", r.gap.toFixed(1)) : cell("num", r.meet ? `overlap ${r.meet.toFixed(1)}` : "ranges touch")]));
  now.dataset.result = r.missing ? "missing" : r.clear ? "clear" : "overlap";
}
const figures = h("div", { id: "figures" }); now.append(h("div", { class: "what" }, wordM, who), figures);

/* ---------- words that open a choice ---------- */
/** The pair's whole drawing, small. */
function thumb(rows, w = 60, t = 30) {
  if (!rows.length) return null; const k = w / 28, d = t / rows.length, kids = rows.flatMap((r, i) => { const [l, u] = r.up ? [r.b, r.a] : [r.a, r.b], mid = r.clear ? (l.hi + u.lo) / 2 : (Math.max(l.lo, u.lo) + Math.min(l.hi, u.hi)) / 2, x = (v) => clamp(w / 2 + (v - mid) * k, 0, w), bar = (o, c) => s("rect", { class: c, x: x(o.lo), y: i * d, width: Math.max(.5, x(o.hi) - x(o.lo)), height: d }); return [bar(r.a, "a"), bar(r.b, "b"), r.clear ? null : s("rect", { class: "both", x: x(Math.max(l.lo, u.lo)), y: i * d, width: Math.max(.5, x(Math.min(l.hi, u.hi)) - x(Math.max(l.lo, u.lo))), height: d })]; });
  return s("svg", { class: "thumb", viewBox: `0 0 ${w} ${t}`, width: w, height: t, "aria-hidden": "true" }, kids);
}
function pickCounty(by, me) {
  const other = me === "a" ? st.b : st.a, mine = me === "a" ? st.a : st.b, name = (c) => h("span", { class: "who" }, countyName(c), h("small", {}, stateOf(c)));
  const rows = Object.keys(COUNTIES).sort((x, y) => cName(x).localeCompare(cName(y))).map((c) => {
    const swap = c === other, all = swap ? null : byMeasure(measures, me === "a" ? c : other, me === "a" ? other : c).rows, n = all?.filter((r) => r.clear).length;
    return h("button", { type: "button", class: "k-row county", "data-id": c, "aria-pressed": String(c === mine), onclick: () => { closeSheet(true); if (c === mine) return; state.set({ show: "", ...(swap ? { county: st.b, with: st.a } : { [me === "a" ? "county" : "with"]: c }) }); } }, name(c), swap ? h("span", { class: "swap" }, "Change places") : [thumb(all, 84, 34), h("span", { class: "n" }, `${n} of ${all.length}`)]);
  });
  // Letters go to the county they begin.
  let typed = "", last = 0; const find = (e) => { if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || (e.key === " " && !typed)) return; const t = performance.now(); typed = (t - last < 1200 ? typed : "") + e.key.toLowerCase(); last = t; const hit = rows.find((n) => cName(n.dataset.id).toLowerCase().startsWith(typed.trim())); e.preventDefault(); hit?.focus(); };
  openSheet(by, h("div", { class: "pick", role: "dialog", "aria-label": "Counties", onkeydown: find }, h("p", { class: "pickhead" }, h("span", {}, "County"), h("span", {}, `Clearly different from ${cName(other)}`)), rows));
}
function pickMeasure(by) {
  const all = [...measures.values()].sort((x, y) => x.name.localeCompare(y.name)), rows = h("div", {}), plain = (t) => t.toLowerCase().normalize("NFKD");
  const fill = (t = "") => { const ask = plain(t).split(/\s+/).filter(Boolean), hit = all.filter((m) => { const w = plain(`${m.name} ${m.full} ${m.topic}`); return ask.every((a) => w.includes(a)); }); if (ask.length) hit.sort((x, y) => plain(y.name).startsWith(ask[0]) - plain(x.name).startsWith(ask[0]));
    rows.replaceChildren(...hit.map((m) => { const r = pair(m, st.a, st.b), t2 = ask.length && !ask.every((a) => plain(m.name).includes(a)) ? h("small", {}, m.full) : null; return h("button", { type: "button", class: "k-row", "data-id": m.id, "aria-pressed": String(m === st.m), onclick: () => { closeSheet(true); if (m !== st.m) state.set({ measure: m.id }); } }, h("span", { class: "who" }, m.name, t2), h("span", { class: "n" }, r.missing ? "not published" : r.clear ? `${pts(r.apart)} apart` : "ranges overlap")); }), ...(hit.length ? [] : [h("p", { class: "nohit" }, `No measure matches “${t}”`)])); };
  const line = findLine({ placeholder: "Measure", "aria-label": "Find a measure", oninput: (e) => fill(e.target.value) }); fill();
  openSheet(by, h("div", { class: "pick", role: "dialog", "aria-label": "Measures" }, line.el, h("p", { class: "pickhead" }, h("span", {}, `${all.length} measures`), h("span", {}, `${cName(st.a)} and ${cName(st.b)}`)), rows), { focus: line.input });
}
wordA.onclick = () => pickCounty(wordA, "a"); wordB.onclick = () => pickCounty(wordB, "b"); wordM.onclick = () => pickMeasure(wordM);

/* ---------- the two pictures, the key ---------- */
const pic = (id) => h("button", { type: "button", class: "pic", "data-view": id, onclick: () => { if (st.view !== id) state.set({ view: id === "counties" ? id : "", show: "" }); } }), pA = pic("measures"), pB = pic("counties"); pics.append(pA, pB);
function small() {
  const m = byMeasure(measures, st.a, st.b).rows, c = byCounty(st.m, st.a).rows, w = 84, t = 44;
  let mini = null; if (c.length) { const lo = Math.min(...c.flatMap((r) => [r.a.lo, r.b.lo])), hi = Math.max(...c.flatMap((r) => [r.a.hi, r.b.hi])), x = (v) => ((v - lo) / (hi - lo)) * w, d = t / c.length; mini = s("svg", { class: "thumb", viewBox: `0 0 ${w} ${t}`, width: w, height: t, "aria-hidden": "true" }, s("rect", { class: "a", x: x(c[0].a.lo), width: x(c[0].a.hi) - x(c[0].a.lo), y: 0, height: t }), c.flatMap((r, i) => [s("rect", { class: "b", x: x(r.b.lo), width: x(r.b.hi) - x(r.b.lo), y: i * d + 1, height: d - 2 }), r.clear ? null : s("rect", { class: "both", x: x(Math.max(r.a.lo, r.b.lo)), width: Math.max(.6, x(Math.min(r.a.hi, r.b.hi)) - x(Math.max(r.a.lo, r.b.lo))), y: i * d + 1, height: d - 2 })])); }
  pA.replaceChildren(thumb(m, w, t) ?? "", h("span", {}, `${m.length} measures`)); pB.replaceChildren(mini ?? h("span", { class: "thumb hole" }, gapMark("unreported", 20)), h("span", {}, `${NUM[c.length + 1] ? c.length + 1 : 9} counties`));
  if (!c.length) pB.lastChild.textContent = "Every county";
  for (const p of [pA, pB]) p.setAttribute("aria-pressed", String(p.dataset.view === st.view));
}
const phone = () => app.classList.contains("phone");
/** The key counts what it names, and each count opens its rows. */
function keys() {
  const sv = (...k) => s("svg", { viewBox: "0 0 46 14", width: 46, height: 14, "aria-hidden": "true" }, ...k), R = (c, x, w) => s("rect", { class: c, x, width: w, y: 1, height: 12 }), clear = L.all.rows.filter((r) => r.clear).length, meet = L.all.rows.length - clear;
  const count = (id, show, mark, n, text) => h("button", { type: "button", class: "k", id, "data-key": id, disabled: !n, "aria-pressed": String(st.show === show), onclick: () => openOnly(show) }, mark, h("span", {}, h("b", {}, n), ` ${text}`));
  const held = document.activeElement?.closest?.("#key button")?.id;
  legend.replaceChildren(h("span", { class: "k", id: "k1" }, sv(R("bar a", 4, 38), R("tick", 22, 2)), "Estimate in its 95% range"), count("k2", "clear", sv(R("bar b", 0, 15), R("bar a", 31, 15)), clear, "clear: ranges do not meet"), count("k3", "overlap", sv(R("bar b dim", 0, 30), R("bar a dim", 16, 30), R("both", 16, 14)), meet, `overlap${meet === 1 ? "s" : ""}: no clear difference`));
  legend.hidden = !L.all.rows.length;
  if (held) document.getElementById(held)?.focus({ preventScroll: true });
}

/* ---------- the list ---------- */
const NONE = (c) => (r) => (r.missing ? unpublished(c(r)) : null), absent = (r) => (r.a ? r.cb : r.ca), notThere = NONE(absent);
function columns() {
  const A = cName(st.a), B = cName(st.b), v = st.view === "counties", rng = (k, name) => ({ id: `${k}r`, head: `${name}, 95% range`, unit: "%", decimals: 1, record: true, value: (r) => (r[k] ? range(r[k].lo, r[k].hi) : unpublished(k === "a" ? r.ca : r.cb)), means: "the publisher’s 95% confidence limits" });
  const share = (k, name) => ({ id: k, head: name, unit: "%", decimals: 1, always: true, value: (r) => (r[k] ? r[k].v : unpublished(k === "a" ? r.ca : r.cb)), means: "modeled share of the people counted, adjusted for age" });
  const apart = { id: "apart", head: v ? `${A} minus county` : `${A} minus ${B}`, unit: "points", decimals: 1, value: (r) => notThere(r) ?? r.apart, means: "difference between the two estimates in percentage points" }, says = { id: "result", head: "Result", width: 150, value: (r) => notThere(r) ?? result(r), means: "clearly higher: the two 95% ranges do not meet; ranges that only touch count as overlapping" };
  const between = { id: "gap", head: "Between the ranges", unit: "points", decimals: 1, record: true, value: (r) => notThere(r) ?? (r.clear ? r.gap : gap("na", r.meet ? "ranges overlap" : "ranges touch")), means: "from the end of the lower range to the start of the higher one" };
  const shared = { id: "meet", head: "Overlap", unit: "points", decimals: 1, record: true, value: (r) => notThere(r) ?? (r.clear ? gap("na", "none, ranges do not meet") : r.meet), means: "the part both ranges cover; 0 when they only touch" };
  const tail = [{ id: "who", head: "Counted", record: true, value: (r) => r.m.who }, { id: "year", head: "Survey year", record: true, value: (r) => r.m.year }, { id: "topic", head: "Topic", record: true, value: (r) => r.m.topic }, { id: "full", head: "Publisher’s name", record: true, value: (r) => r.m.full }];
  return v ? [{ id: "name", head: "County", value: (r) => countyName(r.id) }, share("b", st.m.name), apart, says, share("a", A), rng("b", "County"), rng("a", A), between, shared, ...tail] : [{ id: "name", head: "Measure", value: (r) => r.name }, share("a", A), share("b", B), apart, says, rng("a", A), rng("b", B), between, shared, ...tail];
}
const api = (r) => `https://data.cdc.gov/resource/fu4u-a9bh.json?${new URLSearchParams({ $where: `measureid='${r.m.field}' and datavaluetypeid='AgeAdjPrv' and locationid in('${r.ca}','${r.cb}')` })}`;
const where = (id) => { const p = L.rows.find((x) => x.r.id === id), t = fig.getBoundingClientRect().top; return p ? { top: t + (p.mid ?? p.y) - p.pitch / 2, bottom: t + (p.mid ?? p.y) + p.pitch / 2 } : null; };
const table = things({ name: "Measures and counties", things: ["row", "rows"], columns: [{ id: "name", head: "Measure", value: (r) => r.name }], sort: ["apart", "down"], needs: 860, keep: true, where, search: (r) => `${r.m.full} ${r.m.topic}`,
  record: (r) => ({ ids: [["CDC measure", r.m.field], ["County FIPS", r.ca, cName(r.ca)], ["County FIPS", r.cb, cName(r.cb)]], links: [["CDC’s own rows", api(r)], ["CDC PLACES, county data", src.url]] }),
  onpoint: (id) => point(id), onchoose: (id) => { if (id && id !== (st.view === "counties" ? st.b : st.m.id)) choose(id); } });
let kind = "";
/** What the list can be cut to, as the address says it. "higher" and "lower" are the first county's side. */
const SETS = ["higher", "overlap", "lower"], cuts = { clear: (r) => r.clear, higher: (r) => r.group === 0, overlap: (r) => r.group === 1, lower: (r) => r.group === 2 };
function fill() {
  const all = L.all, { show } = st, A = cName(st.a), B = cName(st.b), rows = show === "missing" ? all.missing : show ? all.rows.filter(cuts[show]) : [...all.rows, ...all.missing];
  const says = { missing: "not published for both", overlap: "overlapping ranges", clear: "clear differences", higher: `${A} clearly higher`, lower: L.view === "counties" ? `${A} clearly lower` : `${B} clearly higher` }[show];
  const set = { rows, columns: columns(), only: show ? { says, clear: () => state.set({ show: "" }, { replace: true }) } : null, chosen: rows.some((r) => r.id === L.chosen) ? L.chosen : null }; if (kind !== L.view) { kind = L.view; set.sort = ["apart", "down"]; } table.set(set);
}
/** Which rows the list holds is in the address; it moves nothing in the drawing. */
function relist() { const v = clean(state.value); st.show = v.show; fill(); around(); keys(); if (v.list && !table.isOpen) table.open(acts.list, { quiet: true }); }
function openOnly(show) { state.set({ show: st.show === show && table.isOpen ? "" : show, list: "1" }, { replace: true }); }
function openRecord(id) { state.set({ show: "", list: "1" }, { replace: true }); table.choose(id); }
lost.onclick = () => openOnly("missing");

/* ---------- corner ---------- */
const tally = () => {
  const rows = L.all.rows, [x, y, z] = groups(rows).map((g) => g.length), A = countyName(st.a), B = countyName(st.b), n = {}; for (const r of rows) n[r.m.year] = (n[r.m.year] ?? 0) + 1; const years = Object.keys(n).sort((p, q) => n[q] - n[p]);
  return st.view === "counties" ? `Against ${rows.length} other counties, the 95% ranges do not meet for ${x + z}, a clear difference: ${A} is higher than ${x || "none"} and lower than ${z || "none"}. They overlap for ${y || "none"}.`
    : `Of ${rows.length} measures published for both${years.length > 1 ? `, ${years.map((v, i) => `${n[v]} from ${i ? v : `the ${v} survey`}`).join(" and ")}` : ""}, the 95% ranges do not meet on ${x + z}, a clear difference: ${A} is higher on ${x || "none"} and ${B} on ${z || "none"}. They overlap on ${y || "none"}.`;
};
const source = () => { const r = pair(st.m, st.a, st.b), says = (c, x) => (x ? `${countyName(c)}, ${stateOf(c)}, ${pc(x.v)} (95% range ${span(x)})` : `${countyName(c)}, ${stateOf(c)}, not published`); return {
  cite: `${st.m.name}, modeled share of ${st.m.who}, adjusted for age, ${st.m.year}: ${says(st.a, r.a)}; ${says(st.b, r.b)}${r.missing ? "" : `; ${pts(r.apart)} apart, ${r.clear ? `with ${pts(r.gap)} between the ranges` : "and the ranges overlap"}`}. ${L.all.rows.length ? `${tally()} ` : ""}${L.all.missing.length ? `${L.all.missing.length} left out: not published for both. ` : ""}Source: CDC PLACES, county data, 2024 release, dataset fu4u-a9bh, ${src.url}, as of December 24, 2026.`,
  from: [[link(src.title, src.url), ". Survey years 2021 and 2022, as marked."]],
  counted: ["CDC estimates these shares with a statistical model from a telephone survey and census figures. They are not counts of patients.", "Clear means that the two published 95% ranges do not meet. That is a strict rule: two counties whose ranges overlap may still differ. With this many comparisons, a few clear ones can be chance.", "Four measures come from the 2021 survey, the rest from 2022. Seven social needs measures are published for New Jersey only."],
  credit: src.notice.split(" The 2024 release")[0] }; };
const save = () => download({ file: `clear-differences-${cName(st.a)}-${st.view === "counties" ? st.m.id : cName(st.b)}`.toLowerCase(), what: "Modeled county health estimates, adjusted for age, with 95% ranges", choices: st.view === "counties" ? { County: countyName(st.a), Measure: st.m.full, Against: "the other counties near Philadelphia" } : { Counties: `${countyName(st.a)} and ${countyName(st.b)}`, "Selected measure": `${st.m.name} (${st.m.field}), ${st.m.year}` }, shown: table.says, dates: st.view === "counties" ? st.m.year : "2021 and 2022, by measure", definitions: ["Clearly higher: the two 95% ranges do not meet; ranges that only touch count as overlapping", "Overlapping ranges do not show that two counties are the same"], source: [`${src.title}, ${src.publisher}`, src.url], columns: [
  ...columns(),
  { id: "measure", head: "CDC measure ID", value: r => r.m.field },
  { id: "first", head: "First county FIPS", value: r => r.ca },
  { id: "second", head: "Comparison county FIPS", value: r => r.cb },
  { id: "evidence", head: "CDC rows", value: api },
], rows: table.rows });
const acts = corner({ reset: () => state.reset(), source, download: save, list: table }); app.append(acts.el);
table.onopen = (is) => { if ((state.value.list === "1") !== !!is) state.set(is ? { list: "1" } : { list: "", show: "" }, { replace: true }); };

/* ---------- drawing it all ---------- */
const clean = (v) => { const a = COUNTIES[v.county] ? v.county : HOME.county; let b = COUNTIES[v.with] ? v.with : HOME.with; if (a === b) b = a === HOME.with ? HOME.county : HOME.with; return { county: a, with: b, measure: measures.has(v.measure) ? v.measure : HOME.measure, view: v.view === "counties" ? "counties" : "", list: v.list === "1" ? "1" : "", show: v.list === "1" && (v.show === "missing" || cuts[v.show]) ? v.show : "" }; };
/** The survey year of most measures; the others carry their own. */
const mainYear = () => { const n = {}; for (const m of measures.values()) n[m.year] = (n[m.year] ?? 0) + 1; return Object.keys(n).sort((x, y) => n[y] - n[x])[0]; };
let told = null, wait = 0;
function draw(jump) {
  const v = clean(state.value), was = L; st = { a: v.county, b: v.with, m: measures.get(v.measure), view: v.view || "measures", show: v.show }; over = "";
  const counties = st.view === "counties", all = counties ? byCounty(st.m, st.a) : byMeasure(measures, st.a, st.b); if (!counties) for (const r of all.rows) if (r.m.year !== mainYear()) r.name += `, ${r.m.year}`; app.dataset.view = st.view;
  const other = !counties && all.rows.find((r) => r.m.year !== mainYear())?.m.year; sub.textContent = `Modeled county estimates, adjusted for age, ${counties ? st.m.year : mainYear()} survey${other ? `, ${other} where marked` : ""}`;
  wordA.textContent = cName(st.a); wordB.textContent = cName(st.b); wordB.hidden = counties; rest.textContent = counties ? `${NUM[all.rows.length || all.missing.length]} counties` : "";
  const room = app.clientWidth; app.classList.toggle("phone", room < 640); app.classList.toggle("snug", room >= 640 && room < 1100); app.classList.toggle("close", room >= 1100 && room < 1330); const phone = room < 640, snug = !phone && room < 1100; app.style.setProperty("--k-margin", phone ? "20px" : snug ? "40px" : room < 1330 ? "56px" : `${Math.min(104, Math.round(room * .07))}px`);
  W = fig.clientWidth; const none = !counties && !!all.rows.length && !(st.m.by[st.a] && st.m.by[st.b]), H = phone ? 0 : Math.max(500, innerHeight - (innerHeight <= 760 ? 24 : 36) - 66 - (all.missing.length && all.rows.length ? 42 : 0) - (none ? 44 : 0));
  L = lay({ rows: all.rows, view: st.view, chosen: counties ? st.b : st.m.id, W, H, phone, wide, order: all.order }); Object.assign(L, { view: st.view, all, chosen: counties ? st.b : st.m.id, a: st.a, b: st.b, was: was?.view, wasOwn: was?.chosen, wasRows: was?.rows.map((p) => p.r.id), swap: was && was.view === st.view && !counties && was.a === st.b && was.b === st.a });
  blank.hidden = !none; if (none) { const y = L.height + 6; blank.style.top = `${y}px`; blank.style.setProperty("--zero", `${L.zero}px`); blank.replaceChildren(h("b", {}, st.m.name), h("span", {}, gapMark("unreported", 14), `not published for ${[st.a, st.b].every((c) => !st.m.by[c]) || !st.m.by[st.a] ? stateOf(st.a) : stateOf(st.b)}`)); L.height = y + blank.offsetHeight; }
  fig.style.height = `${Math.ceil(L.height + 4)}px`; art.setAttribute("viewBox", `0 0 ${W} ${Math.ceil(L.height + 4)}`); art.setAttribute("width", W); art.setAttribute("height", Math.ceil(L.height + 4));
  empty.hidden = !!all.rows.length; if (!all.rows.length) { const near = all.missing.find((r) => r.b); fig.style.height = "auto"; empty.replaceChildren(gapMark("unreported", 28), h("p", {}, `${st.m.name}: ${near ? "" : "nothing "}not published for ${stateOf(st.a)}`), near ? h("button", { type: "button", class: "ev-act", onclick: () => state.set({ county: near.id === st.b ? near.id : st.b in st.m.by ? st.b : near.id, with: st.b in st.m.by || near.id === st.b ? all.missing.find((r) => r.b && r.id !== (st.b in st.m.by ? st.b : near.id)).id : st.b }) }, `View ${countyName(st.b in st.m.by ? st.b : near.id)}`) : null); }
  const n = all.missing.length; lost.hidden = !n || !all.rows.length; lost.replaceChildren(gapMark("unreported", 14), counties ? `${n} ${PA(all.missing[0]?.id) ? "Pennsylvania" : "New Jersey"} counties, not published` : `${n} more, published for New Jersey only`);
  readout(); around(); touch(); place(jump); small(); keys(); fill(); acts.changed(!state.isDefault());
  document.title = counties ? `${st.m.name}: ${cName(st.a)} and the other counties` : `Clear differences: ${cName(st.a)} and ${cName(st.b)}`;
  const say = `${st.m.name}. ${words(pair(st.m, st.a, st.b))}. ${all.rows.length ? tally() : ""}`; clearTimeout(wait); if (told !== null && told !== say) wait = setTimeout(() => announce(say), 500); told = say;
}
try {
  const [rows, [from]] = await Promise.all([q("health"), q("source")]); src = from; measures = build(rows);
  mend(state, clean); await document.fonts.ready; draw(true); if (state.value.list) table.open(acts.list, { quiet: true });
  state.subscribe((v, changed) => {
    if (changed?.every((k) => k === "list" || k === "show")) { relist(); acts.changed(!state.isDefault()); return; }
    draw(); if (changed) return; if (v.list && !table.isOpen) table.open(acts.list, { quiet: true }); else if (!v.list && table.isOpen) table.close();
  });
  let size = `${app.clientWidth}x${innerHeight}`; const again = () => requestAnimationFrame(() => { const n = `${app.clientWidth}x${innerHeight}`; if (n !== size) { size = n; draw(true); } }); new ResizeObserver(again).observe(app); addEventListener("resize", again);
  ready();
} catch (e) { fail(e); }
