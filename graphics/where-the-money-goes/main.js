import { resourceBase } from "../shared/edition.js";
import { filingNote } from "../shared/filing-order.js";
// Two $100 notes, one for each hospital, cut up where its money goes. Both stay whole. The chosen piece of each opens onto the line between them, from $0, among every other filer.
// "Every piece" lays all the pieces out that way. The same pieces make both pictures.
import { q, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, link, mend, openSheet, closeSheet, find as finder } from "../shared/corner.js";
import { unavailable, nearest, gapMark } from "../shared/evidence.js";
import { CUTS, UNIVERSITY, pieceOf, gather, wholeWords, share, dollars, per, inside, field, standing, usd, big, day, apart } from "./data.js";
import { border, seal, stage } from "./note.js";
import { makeLists, saveFilers, swatch } from "./lists.js";

const HOME = { a: "231352166", b: "232825878" }, state = createState({ filer: HOME.a, with: HOME.b, year: 2025, cut: "uses", line: "pay", use: "management", view: "notes", scale: "same", list: "" });
const app = document.querySelector("#app"), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), pen = document.createElement("canvas").getContext("2d");
const wide = (t, size, weight = 600) => { pen.font = `${weight} ${size}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const chosen = () => state.value[CUTS[state.value.cut].at], SIDES = ["a", "b"], TOP = { buys: 60, uses: 100 }, NS = "http://www.w3.org/1999/xlink";
const still = matchMedia("(prefers-reduced-motion: reduce)"); let settle = 0, D, uses = { key: "" }, lists, acts, over = null, dotOver = null, shownCut = null, turn = 0, G = null;

/* ---------- what never moves ---------- */
const title = h("h1", {}, "Where each $100 goes, "), yearWord = h("button", { type: "button", class: "k-word", id: "year", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => openYears() }); title.append(yearWord);
const cutter = h("div", { class: "cutter", role: "group", "aria-label": "Cut the $100 by" }, Object.entries(CUTS).map(([k, c]) => h("button", { type: "button", "data-cut": k, onclick: () => state.set({ cut: k }) }, c.name)));
const basis = h("span", { class: "basis" }); cutter.append(basis);
const views = h("div", { class: "views", role: "group", "aria-label": "Picture" }, [["notes", "Two $100 notes"], ["rows", "Every piece"]].map(([k, t]) => h("button", { type: "button", "data-view": k, onclick: () => state.set({ view: k }) }, s("svg", { width: 60, height: 34, viewBox: "0 0 60 34", "aria-hidden": "true" }), h("span", {}, t))));
const svg = s("svg", { class: "sheet", "aria-hidden": "true" }), defs = s("defs"), layer = (c) => s("g", { class: c }), L = { bands: layer("bands"), grid: layer("grid"), bed: layer("bed"), beams: layer("beams"), a: layer("side-a"), b: layer("side-b"), mids: layer("mids"), dots: layer("dots"), text: layer("text") };
svg.append(defs, L.grid, L.bands, L.bed, L.beams, L.a, L.b, L.mids, L.dots, L.text);
const names = Object.fromEntries(SIDES.map((k) => { const word = h("button", { type: "button", class: "k-word", id: `name-${k}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => openNames(k) }), facts = h("span", { class: "facts" }); return [k, { el: h("div", { class: `name side-${k}` }, word, facts), word, facts }]; }));
const gone = Object.fromEntries(SIDES.map((k) => [k, h("div", { class: `gone side-${k}` })])), hits = h("div", { class: "hits", role: "group", "aria-label": "Pieces of the $100" });
const lane = h("div", { class: "lane", tabindex: "0", role: "slider", "aria-label": "Every filer, lowest to highest" }), board = h("div", { class: "board" }, svg, names.a.el, names.b.el, gone.a, gone.b, hits, lane), legend = h("div", { class: "legend" });
/* Two words on the drawing itself: the pieces with no room for a name lead to the picture that names them all, and the scale can be stretched. */
const more = h("button", { type: "button", class: "act more", onclick: () => (more.dataset.piece ? pick(more.dataset.piece) : state.set({ view: "rows" })) }), stretch = h("button", { type: "button", class: "act stretch", onclick: () => state.set({ scale: state.value.scale === "own" ? "same" : "own" }) }); board.append(more, stretch);
const S = stage();

/* ---------- one piece of a note ---------- */
const makePiece = (side) => () => { const el = s("svg", { class: "piece" }, s("rect", { class: "face" }), s("use", { href: `#border-${side}` }), s("rect", { class: "edge" })); return el; };
const drawPiece = (n, el) => {
  const w = n.w > 0 ? Math.max(n.w, .8) : 0, [face, use, edge] = el.children; el.setAttribute("x", n.x); el.setAttribute("y", n.y); el.setAttribute("width", w); el.setAttribute("height", n.h); el.style.opacity = n.o;
  face.setAttribute("width", w); face.setAttribute("height", n.h); use.setAttribute("x", -Math.max(0, Math.min(n.ox, G.N - w))); use.setAttribute("y", (n.h - G.nh) / 2); edge.setAttribute("x", .5); edge.setAttribute("y", .5); edge.setAttribute("width", Math.max(.1, w - 1)); edge.setAttribute("height", Math.max(.1, n.h - 1));
};
const makeText = (cls) => () => s("text", { class: cls, "text-anchor": "middle" });
const drawText = (n, el) => { el.setAttribute("x", n.x); el.setAttribute("y", n.y); el.style.fontSize = `${n.s}px`; el.style.opacity = n.o; if (n.turn) el.setAttribute("transform", `rotate(${-90 * n.turn} ${n.x} ${n.y})`); else el.removeAttribute("transform"); };
/** Text is always placed by its middle, so that it can travel between two places set in different ways. */
function text(key, words, { x, y, size = 16, cls = "", at = "middle", o = 1, weight = 600, from, turn = 0 }) {
  const lines = [words].flat(), w = Math.max(...lines.map((t) => wide(t, size, weight))), mid = at === "start" ? x + w / 2 : at === "end" ? x - w / 2 : x, up = size * 1.2;
  const el = S.put(key, L.text, makeText(cls), { x: mid, y: y - (lines.length - 1) * up / 2, s: size, o, turn }, (n, e) => { drawText(n, e); for (const [i, t] of [...e.children].entries()) { t.setAttribute("x", n.x); if (i) t.setAttribute("dy", n.s * 1.2); } }, from, true);
  el.setAttribute("class", cls); el.dataset.key = key; if (el.dataset.words !== lines.join("|")) { el.replaceChildren(...lines.map((t) => s("tspan", {}, t))); el.dataset.words = lines.join("|"); } return { l: mid - w / 2, r: mid + w / 2 };
}
/** Lines set from one left edge, the first at y. */
const block = (key, words, { y, size, ...o }) => words.forEach((t, i) => text(`${key}${i || ""}`, t, { ...o, at: "start", size, y: y + i * size * 1.2 }));
const rect = (key, where, cls, to) => { const e = S.put(key, where, () => s("rect", { class: cls }), { o: 1, ...to }, (n, el) => { for (const p of ["x", "y"]) el.setAttribute(p, n[p]); el.setAttribute("width", Math.max(0, n.w)); el.setAttribute("height", Math.max(0, n.h)); el.style.opacity = n.o; }); e.setAttribute("class", cls); e.dataset.key = key; return e; };

/* ---------- where everything goes ---------- */
/** The places of the pieces along a whole note, in dollars. A line below zero is a credit: it lies hatched over the end, where the other pieces run past $100. */
function along(r, cut) {
  let x = 0; const out = new Map(); if (!r) return out; const all = CUTS[cut].pieces.map((p) => [p.id, share(r, cut, p.id)]);
  for (const [id, v] of all) { if (v < 0) continue; out.set(id, { x, w: v ?? 0, v }); x += v ?? 0; }
  let back = x; for (const [id, v] of all) if (v < 0) { out.set(id, { x: back + v, w: -v, v, credit: true }); back += v; }
  return out;
}
const CUTWIDE = 5, COLUMN = 300;
function measure() {
  const W = app.clientWidth - 2 * parseFloat(getComputedStyle(app).paddingLeft), phone = W < 620, tight = innerHeight < 800, col = W >= 940 ? COLUMN : 0, gap = phone ? 2.5 : CUTWIDE, k = (W - col - 9 * gap) / (col ? 100 : 100.6);
  return { W, phone, tight, col, gap, k, N: 100 * k, nh: phone ? 84 : clamp((innerHeight - (col ? 618 : 640)) / 2, 58, 128), strip: phone ? 24 : tight ? 22 : 26 };
}
/** How far the drawing may run past the text on either side. */
const spare = (m) => Math.min(30, (app.clientWidth - m.W) / 2);
/** A round top for a scale of its own, just over the largest figure on it. */
const roundTop = (v) => [.05, .1, .2, .5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 80, 100].find((x) => x >= v * 1.02) ?? 100;
const topOf = (f) => roundTop(Math.max(.01, ...f.seen.map((d) => d.v), ...(f.rows ?? []).filter((d) => f.away.includes(d.ein) && D.pair().includes(d.ein)).map((d) => d.v)));
/** Dots that would hide each other are stacked on the line, the two chosen ones first, so that they stay on it. */
function pile(f, x, r, most) {
  const v = state.value, mine = (d) => d.ein === v.filer || d.ein === v.with, set = [], out = new Map();
  for (const d of [...f.seen].sort((a, b) => mine(b) - mine(a) || D.who.get(b.ein).whole - D.who.get(a.ein).whole || a.v - b.v)) {
    const at = x(d.v), size = mine(d) ? r + 2.5 : D.who.get(d.ein).whole ? r + 1.5 : r; let up = 0, y = 0;
    for (; up <= most; up++) { y = up ? (r > 4 ? 2.5 : 1.5) + up * (2 * r + 1) : 0; if (!set.some((q) => Math.hypot(q.at - at, q.y - y) < q.size + size - .5)) break; } if (up > most) y = 0;
    set.push({ at, y, size }); out.set(d.ein, { x: at, y, r: mine(d) ? r + 2.5 : r });
  } return out;
}
/** The whole note, uncut: pieces of the shown cut pushed together. */
function draw(joined = false) {
  const v = state.value, cut = joined ? shownCut : v.cut, on = joined && shownCut !== v.cut ? null : chosen(), pieces = CUTS[cut].pieces, R = { a: D.at(v.filer, v.year), b: D.at(v.with, v.year) }, at = { a: along(R.a, cut), b: along(R.b, cut) }, F = new Map(pieces.map((p) => [p.id, field(D, v.year, cut, p.id)]));
  const m = measure(), fresh = !G || G.W !== m.W || G.nh !== m.nh; G = { ...m, at, R, F, cut, pos: new Map() };
  if (fresh) defs.replaceChildren(...SIDES.map((k) => border(`border-${k}`, m.N, m.nh, m.phone)), s("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0 0V6" })));
  board.dataset.view = v.view; const height = v.view === "rows" && !joined ? rows(pieces, on) : notes(pieces, on, joined); G.H = height; G.spansOf = () => SIDES.flatMap((k) => pieces.map((p) => [p.id, S.get(`piece:${k}:${cut}:${p.id}`)?.el])).filter(([, e]) => e); hits.style.height = `${v.view === "rows" ? 0 : height}px`; const e = spare(m); svg.style.left = `${-e}px`; svg.setAttribute("width", m.W + 2 * e); svg.setAttribute("height", height); svg.setAttribute("viewBox", `${-e} 0 ${m.W + 2 * e} ${height}`); board.style.height = `${height}px`;
}
const put = (side, id, to, credit) => { const el = S.put(`piece:${side}:${G.cut}:${id}`, L[side], makePiece(side), { o: 1, ...to }, drawPiece); el.setAttribute("class", `piece${credit ? " credit" : ""}`); el.dataset.key = `piece:${side}:${G.cut}:${id}`; if (credit) queueMicrotask(() => L[side].append(el)); return el; };
const place = (el, x, y, w) => { el.style.left = `${x}px`; el.style.top = `${y}px`; el.style.width = w ? `${w}px` : ""; };

function notes(pieces, on, joined) {
  const { W, phone, tight, nh, k, strip, col, at, R, F } = G, v = state.value, own = v.scale === "own", tall = (c) => { place(names[c].el, 0, parseFloat(names[c].el.style.top) || 0, W); names[c].el.classList.remove("stacked"); return names[c].el.offsetHeight; }, gap = joined ? 0 : G.gap, f = F.get(on), here = pieces.find((p) => p.id === on), can = f && topOf(f) <= 60;
  const top = own && f ? topOf(f) : 100, neg = own && f ? Math.max(0, ...f.seen.map((d) => -d.v)) : 0, kk = G.N / (top + neg * 1.1), z = neg * 1.1 * kk, dots = f ? pile(f, (x) => z + x * kk, 5, 4) : new Map(), high = Math.max(0, ...[...dots.values()].map((d) => d.y)), low = f ? Math.min(0, ...f.of.map((d) => d.v)) < 0 : false;
  // From the top: name, note, the way down to the line, the line, the way up from the second note, note, name.
  const open = phone ? 26 : tight ? 24 : 38, side = phone ? 0 : 20, say = phone ? 18 : 0, ya = tall("a") + 8 + side, sa = ya + nh + open, hy = sa + strip + say, hh = col || joined || !here ? 0 : heading(here, 0, hy + 14, W, false), ly = hy + hh + (tight ? 32 : 40) + high, link = !col && (can || own) ? 30 : 0, sb = ly + (tight ? 30 : 38) + (low ? 16 : 0) + link + say, yb = sb + strip + open, foot = yb + nh;
  G.y = { a: ya, b: yb }; G.strips = { a: sa, b: sb }; G.lane = { y: ly, x0: z, k: kk, high }; G.X = 100 * k + 9 * gap + 30; G.named = new Set(); G.rowsOf = { a: [], b: [] }; G.spans = { a: new Map(), b: new Map() }; place(names.a.el, 0, 0, W); place(names.b.el, 0, foot + 8 + side, W);
  for (const s_ of SIDES) {
    let x = 0; const small = [], out = []; for (const p of pieces) { const c = at[s_].get(p.id); if (!c || c.v === null) continue; const w = c.w * k, from = c.credit ? x - gap - w : x; G.spans[s_].set(p.id, { l: from, r: from + w }); const el = put(s_, p.id, { x: from, y: G.y[s_], w, h: nh, ox: Math.min(c.x * k, G.N - w) }, c.credit); const lit = p.id === on && !joined; el.classList.toggle("lit", lit); if (!joined && !name(s_, p, c, from, w, lit, out)) small.push([p, c, from + w / 2, lit]); if (!c.credit) x += w + gap; }
    if (joined) continue; const end = Math.max(...[...G.spans[s_].values()].map((q) => q.r), 0); if (col) sliver(s_, small, end); else if (small.length && s_ === "a") G.small = small;
    const first = G.spans[s_].get(pieces[0].id), w = first ? first.r - first.l : 0; if (!phone && nh > 84 && w >= 22 + wide(pieces[0].brief ?? pieces[0].name, 16) + 14 + 82) { const e = S.put(`seal:${s_}`, L.text, seal, { x: first.r - 42, y: G.y[s_] + nh / 2, o: 1 }, (n, q) => { q.setAttribute("transform", `translate(${n.x} ${n.y})`); q.style.opacity = n.o; }); e.setAttribute("class", `seal side-${s_}${pieces[0].id === on ? " lit" : ""}`); }
    if (!here) continue; const c = at[s_].get(on), q = G.spans[s_].get(on), y = G.strips[s_];
    if (!q) { text(`sum:${s_}`, R[s_] ? "left blank" : `no ${v.year} return`, { x: z, at: "start", y: y + strip / 2 + 5.6, size: 16, cls: `amount side-${s_}` }); continue; }
    const w1 = c.w * kk, l1 = z - (c.credit ? w1 : 0), up = s_ === "a", y1 = up ? ya + nh : yb, y2 = up ? y : y + strip;
    const beam = S.put(`beam:${s_}`, L.beams, () => s("g", {}, s("path", { class: "beam" }), s("path", { class: "ray" })), { o: 1, a1: q.l, a2: q.r, b1: l1, b2: l1 + w1, y1, y2 }, (n, e) => { e.children[0].setAttribute("d", `M${n.a1} ${n.y1}L${n.b1} ${n.y2}H${n.b2}L${n.a2} ${n.y1}Z`); e.children[1].setAttribute("d", `M${n.a1} ${n.y1}L${n.b1} ${n.y2}M${n.a2} ${n.y1}L${n.b2} ${n.y2}`); e.style.opacity = n.o; }); beam.setAttribute("class", `side-${s_}`); beam.dataset.key = `beam:${s_}`;
    rect(`strip:${s_}`, L.beams, `strip side-${s_}${c.credit ? " credit" : ""}`, { x: l1, y, w: Math.max(w1, w1 ? 1 : 0), h: strip }); parts(s_, here, c, kk, z);
  }
  more.hidden = stretch.hidden = true;
  if (!joined) {
    if (f) { laneOf(on, f, { x0: z, k: kk, y: ly, r: 5, open: true, dots, high }); axis(z, kk, top, ly + 16, ly + 22, own ? stepOf(top) : 10); if (low) below(f, z, kk, ly); }
    if (!col && G.small?.length) { const n = G.small.length; more.hidden = false; more.dataset.piece = n === 1 ? G.small[0][0].id : ""; more.replaceChildren(h("span", {}, n === 1 ? G.small[0][0].brief ?? G.small[0][0].name : `${n} more pieces`)); more.setAttribute("aria-label", n === 1 ? G.small[0][0].name : `${n} more pieces, show every piece`); more.style.fontSize = ""; place(more, 0, ya + nh + (phone ? 5 : 8)); more.style.left = `${W - more.offsetWidth}px`; }
    if (col && here) { const hx = G.X, listed = ya + (G.rowsOf.a.length ? G.rowsOf.a.at(-1).y - ya + 16 : 0), y0 = heading(here, hx, Math.max(hy - strip - 2, listed), W - hx, true); G.keyAt = tight ? null : [hx, y0]; } else G.keyAt = null;
    if (can || own) { stretch.hidden = false; stretch.textContent = own ? "Back to $100" : `Stretch to $${topOf(f ?? { seen: [] })}`; place(stretch, 0, ly + 30 + (low && !col ? 16 : 0)); stretch.style.left = `${G.N - stretch.offsetWidth + (col ? 9 * gap : 0)}px`; } spot();
  }
  G.small = null; hitboxes(pieces, joined ? null : "notes"); lane.hidden = joined || !f?.seen.length; place(lane, -8, ly - 30 - high, (col ? 100 * k + 9 * gap : W) + 16); lane.style.height = `${46 + high}px`; laneFacts(on);
  return foot + side + 8 + names.b.el.offsetHeight + 4;
}
const stepOf = (top) => [.01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 20].find((s) => top / s <= 6.01);
/** Words broken into lines no wider than w; null when one word is too wide or there are too many lines. */
function lines(t, w, size, weight, most) { const out = [""]; for (const x of t.split(" ")) { if (wide(x, size, weight) > w) return null; const n = `${out.at(-1)} ${x}`.trim(); if (wide(n, size, weight) <= w) out[out.length - 1] = n; else out.push(x); } return out.length <= most ? out : null; }
/** A piece says its amount and its name on itself; a narrow one has its name at the note's outer edge. False when it has room for neither. */
function name(side, p, c, x, w, lit, out) {
  const { phone, nh, y, W, col } = G, amount = usd(c.v), edge = !c.x && !phone ? 10 : 0, pad = phone ? 5 : 12, room = w - 2 * pad, on = lit ? " lit" : "", say = p.brief ?? p.name, size = [22, 16, 13].find((z) => z <= Math.max(16, nh * .24) && wide(amount, z) <= room), mid = y[side] + nh / 2; if (c.credit) return false;
  for (const z of phone ? [13] : [16, 13]) { const t = size && lines(say, room - edge, z, 600, Math.min(z > 13 ? 2 : 3, Math.floor((nh - 20 - size) / (z * 1.2)))); if (!t) continue; const all = size + t.length * z * 1.2, y0 = mid - all / 2 + size * .8; text(`amt:${side}:${p.id}`, amount, { x: x + pad + edge, at: "start", y: y0, size, cls: `amount side-${side}${on}` }); block(`name:${side}:${p.id}`, t, { x: x + pad + edge, y: y0 + z * 1.3, size: z, cls: `tag${on}` }); G.named.add(`${side}${p.id}`); return true; }
  const slim = [16, 13].find((z) => (!phone || z < 16) && wide(amount, z) + 8 <= w);
  if (slim) { text(`amt:${side}:${p.id}`, amount, { x: x + w / 2, y: mid + slim * .36, size: slim, cls: `amount side-${side}${on}` }); }
  else if (!col && w >= 16 && wide(amount, 13) + 14 < nh) { text(`amt:${side}:${p.id}`, amount, { x: x + w / 2 + 4.5, y: mid, size: 13, turn: 1, cls: `amount turned side-${side}${on}` }); return true; }
  else return false;
  if (phone) return true; const n = wide(say, 13), cx = clamp(x + w / 2, n / 2, W - n / 2); if (out.some((q) => cx - n / 2 < q.r + 12 && cx + n / 2 > q.l - 12)) return true; out.push({ l: cx - n / 2, r: cx + n / 2 }); text(`name:${side}:${p.id}`, say, { x: cx, y: side === "a" ? y.a - 8 : y.b + nh + 17, size: 13, cls: "tag" }); G.named.add(`${side}${p.id}`); return true;
}
/** The slivers at the end of a note, each on a thread to its own name and amount. */
function sliver(side, small, end) {
  const { nh, y, X, W } = G, step = G.tight ? 15 : 18, n = small.length, tall = n * step, y0 = side === "a" ? (tall > nh ? y.a : y.a + (nh - tall) / 2) : tall > nh ? y.b + nh - tall : y.b + (nh - tall) / 2; if (!n) return;
  small.forEach(([p, c, cx, lit], i) => { const row = y0 + (i + .5) * step, cy = y[side] + 14 + (nh - 28) * (n === 1 ? .5 : i / (n - 1)), el = S.put(`thread:${side}:${p.id}`, L.text, () => s("g", {}, s("path"), s("circle", { r: 2 })), { o: 1, cx: Math.min(cx, end), cy, end: end + 6, x: X - 7, row }, (q, e) => { e.children[0].setAttribute("d", `M${q.cx} ${q.cy}H${q.end}L${q.x} ${q.row}`); e.children[1].setAttribute("cx", q.cx); e.children[1].setAttribute("cy", q.cy); e.style.opacity = q.o; }); el.setAttribute("class", `thread side-${side}${lit ? " lit" : ""}`);
    text(`name:${side}:${p.id}`, p.brief ?? p.name, { x: X, at: "start", y: row + 4.6, size: 13, weight: lit ? 600 : 400, cls: `tag${lit ? " lit in" : " thin"}` }); text(`amt:${side}:${p.id}`, usd(c.v), { x: W, at: "end", y: row + 4.6, size: 13, cls: `amount side-${side}` }); G.named.add(`${side}${p.id}`); G.rowsOf[side].push({ id: p.id, y: row }); });
}
/** The name of the chosen piece and how far apart the two are. Returns how tall it is, or in the column where it ends. */
function heading(p, x, y, room, column) {
  const v = state.value, [a, b] = SIDES.map((k) => share(G.R[k], G.cut, p.id)), gap = a === null || b === null || [v.filer, v.with].some((e) => G.F.get(p.id).away.includes(e)) ? "" : usd(a) === usd(b) ? "Same to the cent" : `${apart(a, b)} apart`, size = 16, t = lines(p.name, room, size, 600, 4) ?? [p.name];
  if (column) { let q = y + 14; block(`head:${G.cut}:${p.id}`, t, { x, y: q, size, cls: "tag" }); q += (t.length - 1) * size * 1.2; if (gap) { q += 30; text("apart", gap, { x, at: "start", y: q, size: 22, cls: "apart" }); } return q + 12; }
  const last = t.length * size * 1.2, w = wide(t.at(-1), size), one = gap && w + 16 + wide(gap, size, 600) <= room; block(`head:${G.cut}:${p.id}`, t, { x, y: y + size * 1.2 - 5, size, cls: "tag" }); if (gap) text("apart", gap, { x: one ? x + w + 16 : x, at: "start", y: y + last - 5 + (one ? 0 : size * 1.25), size, cls: "apart" }); return last + 14 + (gap && !one ? size * 1.25 : 0);
}
/** A filer below $0 has its own tick and its name under the line. */
function below(f, z, k, y) { const d = [...f.of].sort((a, b) => a.v - b.v)[0], x = z + d.v * k, words = `${D.who.get(d.ein).short} ${usd(d.v)}`, side = d.ein === state.value.filer ? " side-a" : d.ein === state.value.with ? " side-b" : ""; rect("tick:low", L.grid, "tick zero", { x: x - .5, y: y + 6, w: 1, h: 20 }); rect("tick:zero", L.grid, "tick zero", { x: z - 1, y: y - 12, w: 2, h: 19 }); text("lane:low", words, { x: Math.max(0, x - 4), at: "start", y: y + 38, size: 13, cls: `lanetext${side}` }); }
const nth = (f, ein, v) => { const q = standing(D, f, ein); return q ? `${q.words} of ${q.n}` : f.away.includes(ein) ? "not ranked, pay is on line 24" : D.who.get(ein).whole && v !== null ? "not ranked" : ""; };
/** The chosen piece on the line's own scale, scored into what it is made of. Its amount, its place and the names of its largest parts stand after it, or in it where there is more room. */
function parts(side, p, c, k, z) {
  const { W, phone, strip, col } = G, lim = col ? (side === "b" && (state.value.scale === "own" || topOf(G.F.get(p.id)) <= 60) ? 100 * G.k - 78 : G.X - 34) : phone || side === "b" ? W : W - 104, r = G.R[side], y = G.strips[side], all = inside(r, G.cut, p.id, uses.rows), bar = z + (c.credit ? 0 : c.w * k), size = phone ? 16 : strip > 23 ? 22 : 16, amount = usd(c.v), own = nth(G.F.get(p.id), state.value[side === "a" ? "filer" : "with"], c.v), l0 = wide(amount, size), l = l0 + (own ? 12 + wide(own, 13, 600) : 0), out = bar + l + 14 <= lim, base = y + strip / 2;
  if (!c.credit && !all.some((x) => x.usd < 0)) { let x = z; all.forEach((q, i) => { if (i) rect(`score:${side}:${i}`, L.text, "score", { x: x - .5, y, w: 1, h: strip }); x += per(r, q.usd) * k; }); }
  const x0 = out ? bar + 10 : bar - 12 - l, on = out ? "" : " lit"; text(`sum:${side}`, amount, { x: x0, at: "start", y: base + size * .36, size, cls: `amount side-${side}${on}` });
  if (own) text(`nth:${side}`, own, { x: x0 + l0 + 12, at: "start", y: base + size * .36, size: 13, weight: 600, cls: `part${on}` });
  if (all.length < 2) return; const say1 = (q) => `${wholeWords(q.name.replace(", as each filer reports it", ""))} ${usd(per(r, q.usd))}`, rowsMost = strip > 23 && !phone ? 2 : 1;
  const fit = (room, most = rowsMost) => { for (let n = Math.min(all.length, 9); n; n--) { const words_ = all.slice(0, n).map(say1), rest = all.length - n, out_ = [""]; if (rest) words_.push(`${rest} more`); words_.forEach((t, i) => { const end = i < words_.length - 1 ? "," : "", line = `${out_.at(-1)} ${t}${end}`.trim(); if (!out_.at(-1) || wide(line, 13, 400) <= room) out_[out_.length - 1] = line; else out_.push(t + end); }); if (out_.length <= most && out_.every((t) => wide(t, 13, 400) <= room)) return [n, out_]; } return [0, []]; };
  const outer = phone ? fit(W) : out ? fit(lim - bar - l - 28) : [0, []], within = !phone && !outer[0], inner = within ? fit(bar - z - 24 - (out ? 0 : l + 14), 1) : outer, [n, t] = within ? inner : outer; if (!n) return;
  block(`part:${side}`, t, { x: phone ? 0 : within ? z + 12 : bar + l + 24, y: phone ? (side === "a" ? y + strip + 14 : y - 7) : base + 4.7 - (t.length - 1) * 7.8, size: 13, weight: 400, cls: `part thin${within && !phone ? " lit" : ""}` });
}
/** Every filer on one line. */
function laneOf(id, f, { x0, k, y, r, open, dots, high = 0 }) {
  const key = `${G.cut}:${id}`, v = state.value, top = []; if (f.mid !== null) rect(`mid:${key}`, L.mids, "mid", { x: x0 + f.mid * k - 1, y: y - (open ? 13 + high : r + 5), w: 2, h: open ? 23 + high : 2 * r + 10 });
  G.pos.set(id, f.seen.map((d) => { const at = dots.get(d.ein); return { ein: d.ein, x: at.x, y: y - at.y }; }));
  for (const d of f.seen) {
    const side = d.ein === v.filer ? "a" : d.ein === v.with ? "b" : "", whole = D.who.get(d.ein).whole, at = dots.get(d.ein), el = S.put(`dot:${key}:${d.ein}`, L.dots, () => s("path", { "data-ein": d.ein, "data-line": id }), { x: at.x, y: y - at.y, r: at.r, o: 1 }, (n, e) => { const q = n.r; e.setAttribute("d", whole ? `M${n.x - q} ${n.y - q}h${2 * q}v${2 * q}h${-2 * q}Z` : `M${n.x - q} ${n.y}a${q} ${q} 0 1 0 ${2 * q} 0a${q} ${q} 0 1 0 ${-2 * q} 0Z`); e.style.opacity = n.o; });
    el.setAttribute("class", `dot${side ? ` side-${side}` : ""}${whole ? " whole" : ""}`); if (side) top.push(el); else if (whole) top.unshift(el);
  }
  L.dots.append(...top);
  if (!open) return; const size = 13, all = [...f.of].sort((a, b) => a.v - b.v), lo = all[0], hi = all.at(-1), taken = [], ty = y - 18 - high;
  const edge = G.col ? G.X - 24 : G.W, label = (n, x, words, cls = "") => { const w = wide(words, size), m = taken[0]; let c = clamp(n === "hi" ? x + w / 2 - 8 : n === "lo" ? x - w / 2 + 8 : x, w / 2, edge - w / 2); if (m && n === "hi") c = Math.max(c, m.r + 18 + w / 2); if (m && n === "lo") c = Math.min(c, m.l - 18 - w / 2); if (c - w / 2 < 0 || c + w / 2 > edge || x < c - w / 2 - 40 || x > c + w / 2 + 40) return; taken.push({ l: c - w / 2, r: c + w / 2 }); return text(`lane:${n}`, words, { x: c, y: ty, size, cls: `lanetext ${cls}` }); };
  if (f.mid !== null) label("mid", x0 + f.mid * k, G.phone ? `Median of ${f.n} filers ${usd(f.mid)}` : `Median of ${f.n} Delaware Valley hospital filers ${usd(f.mid)}${f.blank ? `, ${f.blank} left it blank` : ""}`, "strong");
  for (const [n, d] of [["hi", hi], ["lo", lo]]) if (d) { const side = d.ein === v.filer ? " side-a" : d.ein === v.with ? " side-b" : ""; const say = (name) => label(n, x0 + d.v * k, `${n === "hi" ? "Highest" : "Lowest"}, ${name} ${usd(d.v)}`, side), w = D.who.get(d.ein); (w.short === "MCES" && say(w.name)) || say(w.short); }
}
function axis(x0, k, top, y, ty, step, tall) {
  rect("axis", L.grid, "rule", { x: tall ? x0 : 0, y: tall ? y : y - 16.5, w: top * k + (tall ? 0 : x0), h: 1 });
  const every = step * k < 34 ? step * 2 : step; for (let i = 0; i * every <= top + 1e-9; i++) { const d = +(i * every).toFixed(2); rect(`tick:${d}`, L.grid, `tick${tall ? " long" : ""}`, { x: x0 + d * k - .5, y: tall ? y : y - 16, w: !tall && !i ? 2 : 1, h: tall ? tall : !i ? 10 : 6 }); text(`num:${d}`, `$${top < 5 && d ? d.toFixed(step < .1 ? 2 : step < 1 ? 2 : 0) : d}`, { x: x0 + d * k, y: ty, size: 13, weight: 400, cls: "num" }); }
}

function rows(pieces, on) {
  const { W, phone, at, F } = G, own = state.value.scale === "own", few = pieces.length < 5, full = W >= 1000, top = SIDES.some((c) => [...at[c].values()].some((q) => q.v > TOP[G.cut])) ? 100 : TOP[G.cut], rh = phone ? (few ? 110 : 98) : few ? 112 : clamp((innerHeight - 470) / pieces.length, 52, 60), bar = few ? (phone ? 9 : 18) : 8, nameW = full ? 246 : 190, col = full ? 128 : 66, xr = phone ? W - (own ? 44 : 8) : W - (own ? 140 : 92), two = phone || W < 1000;
  const neg = phone ? 0 : Math.max(0, ...pieces.flatMap((p) => F.get(p.id).seen.map((d) => -d.v / (own ? topOf(F.get(p.id)) : top)))), left = phone ? 0 : nameW + 2 * col + (full ? 22 : 14), x0 = left + (neg ? (neg / (1 + neg)) * (xr - left) + 8 : 0), kOf = (p) => (xr - x0) / (own ? topOf(F.get(p.id)) : top);
  const high = (c) => { const e = names[c].el; e.classList.toggle("stacked", !two); place(e, 0, 0, two ? W : W / 2 - 16); return e.offsetHeight; }, miss = (c) => (G.R[c] ? 0 : phone ? 72 : 42), ha = high("a") + miss("a"), hb = high("b") + miss("b"), head = (two ? ha + hb + 8 : Math.max(58, ha, hb)) + (phone ? 34 : 0), y0 = head + (G.tight ? 34 : 40);
  place(names.a.el, 0, 0, two ? W : W / 2 - 16); place(names.b.el, two ? 0 : W / 2 + 16, two ? ha + 4 : 0, two ? W : W / 2 - 16); G.lane = null; G.rows = { y0, rh, x0, k: new Map(pieces.map((p) => [p.id, kOf(p)])), top };
  more.hidden = true; stretch.hidden = false; stretch.textContent = own ? `One scale, $0 to $${top}` : "Stretch each row"; place(stretch, 0, phone ? y0 - 60 : y0 - 28);
  if (own) { rect("axis", L.grid, "rule", { x: x0, y: y0 - 6, w: xr - x0, h: 1 }); rect("tick:0", L.grid, "tick long", { x: x0 - .5, y: y0 - 6, w: 1, h: rh * pieces.length + 6 }); text("num:0", "$0", { x: x0, y: y0 - 14, size: 13, weight: 400, cls: "num" }); text("rowends", phone ? "Ends at" : "Row ends at", { x: phone ? W : xr + 44, at: "end", y: y0 - 14, size: 13, weight: 500, cls: "num ink" }); }
  else axis(x0, kOf(pieces[0]), top, y0 - 6, y0 - 14, 10, rh * pieces.length + 6);
  if (!phone) text("midhead", "Median", { x: W, at: "end", y: y0 - 14, size: 13, weight: 500, cls: "num ink" }); if (full) text("placehead", "Place, 1 is highest", { x: nameW + 2 * col, at: "end", y: y0 - 14, size: 13, weight: 500, cls: "num ink" });
  pieces.forEach((p, i) => {
    const y = y0 + i * rh, f = F.get(p.id), lit = p.id === on, k = kOf(p), by = y + (phone ? 28 : (rh - 2 * bar - (few ? 54 : 30)) / 2), mid = phone ? by + bar : y + rh / 2, ly = by + 2 * bar + (few ? (phone ? 34 : 40) : 21); if (lit) rect("bed", L.bed, "bed", { x: -14, y, w: W + 28, h: rh });
    text(`tag:${G.cut}:${p.id}`, p.brief ?? p.name, { x: 0, at: "start", y: phone ? y + 18 : mid + 5, size: full ? 16 : 13, weight: lit ? 600 : 500, cls: `tag${lit ? " lit" : ""}` });
    SIDES.forEach((side, j) => { const c = at[side].get(p.id); if (!c) return; const yy = by + j * (bar + 1), pl = standing(D, f, state.value[j ? "with" : "filer"]), ax = nameW + j * col + (full ? 72 : 62); if (c.v !== null) put(side, p.id, { x: x0 + (c.credit ? -c.w * k : 0), y: yy, w: Math.max(c.w * k, c.w ? 1 : 0), h: bar, ox: c.x * G.k }, c.credit);
      text(`amt:${side}:${p.id}`, usd(c.v), { x: phone ? W - (j ? 0 : 66) : ax, at: "end", y: phone ? y + 18 : mid + 5, size: phone || c.v === null ? 13 : 16, cls: `amount side-${side}` });
      if (full && pl) text(`place:${side}:${p.id}`, `${pl.rank}${pl.tied ? "=" : ""} of ${pl.n}`, { x: ax + 7, at: "start", y: mid + 5, size: 13, weight: 400, cls: `num placed side-${side}` }); });
    laneOf(p.id, f, { x0, k, y: ly, r: few ? 4 : 3, dots: pile(f, (v) => x0 + v * k, few ? 4 : 3, few ? 3 : 2) }); if (own) text(`end:${p.id}`, `$${topOf(f) < 1 ? topOf(f).toFixed(2) : topOf(f)}`, { x: phone ? W : xr + 44, at: "end", y: phone ? ly + 4 : mid + 5, size: 13, weight: 400, cls: "num" });
    if (!phone) text(`midv:${p.id}`, usd(f.mid), { x: W, at: "end", y: mid + 5, size: 16, weight: 400, cls: "num ink" }); else if (f.mid !== null) { const words = `Median ${usd(f.mid)}`, half = wide(words, 13, 500) / 2; text(`midv:${p.id}`, words, { x: clamp(x0 + f.mid * k, half, W - half), y: ly + 20, size: 13, weight: 500, cls: "num ink" }); }
  });
  const end = y0 + pieces.length * rh; lane.hidden = true; hitboxes(pieces, "rows"); spot(); return end + 8;
}

/* ---------- touch ---------- */
function hitboxes(pieces, mode) {
  const v = state.value, on = chosen(); if (hits.dataset.cut !== v.cut) { hits.dataset.cut = v.cut; hits.replaceChildren(...CUTS[v.cut].pieces.map((p) => h("button", { type: "button", "data-piece": p.id, onclick: (e) => press(e, p.id), onfocus: (e) => { if (e.target.matches(":focus-visible")) point(p.id); }, onblur: () => point(null) }))); }
  hits.hidden = !mode || G.cut !== v.cut; if (hits.hidden) return; hits.style.height = `${mode === "rows" ? 0 : G.H ?? 0}px`;
  for (const p of pieces) {
    const b = hits.querySelector(`[data-piece="${p.id}"]`), a = SIDES.map((k) => share(G.R[k], G.cut, p.id)); b.setAttribute("aria-pressed", String(p.id === on)); b.setAttribute("aria-label", `${p.name}: ${SIDES.map((k, i) => `${D.who.get(v[k === "a" ? "filer" : "with"]).name} ${G.R[k] ? usd(a[i]) : "no return"}`).join(", ")} of each $100`);
    if (mode === "rows") { const i = pieces.indexOf(p); place(b, -14, G.rows.y0 + i * G.rows.rh, G.W + 28); b.style.height = `${G.rows.rh}px`; }
    else { const k = G.spans.a.has(p.id) ? "a" : "b", q = G.spans[k].get(p.id), w = q ? Math.max(28, q.r - q.l) : 0; place(b, q ? clamp((q.l + q.r - w) / 2, 0, G.X - w) : 0, G.y[k], w); b.style.height = `${G.nh}px`; b.disabled = !q; }
  }
}
/** The piece under a pointer: the nearest on that note, or along the slanted band between them. */
function under(e) {
  const box = board.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top; if (state.value.view === "rows") { const i = Math.floor((y - G.rows.y0) / G.rows.rh); return CUTS[state.value.cut].pieces[i]?.id ?? null; }
  const k = y > G.y.a - 22 && y < G.y.a + G.nh + 4 ? "a" : y > G.y.b - 4 && y < G.y.b + G.nh + 22 ? "b" : "", names_ = x > G.X - 14 ? SIDES.flatMap((q) => G.rowsOf[q]).filter((q) => Math.abs(q.y - y) <= 9)[0] : null; if (names_) return names_.id; if (!k || x > G.X - 14) return null;
  let best = null, far = 14; for (const [id, q] of G.spans[k]) { const d = x < q.l ? q.l - x : x > q.r ? x - q.r : -Math.min(6, q.r - q.l) / 100; if (d < far) { far = d; best = id; } } return best;
}
/** The filer nearest to a pointer in the row of a piece. */
function dotAt(e) {
  const box = board.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top, inRows = state.value.view === "rows", id = inRows ? under(e) : chosen(); let best = null, far = inRows ? 13 : 44;
  for (const d of G.pos.get(id) ?? []) { const n = inRows ? Math.hypot(d.x - x, d.y - y) : Math.hypot(d.x - x, (d.y - y) / 2); if (n < far) { far = n; best = d; } } return best && { id, ein: best.ein };
}
const pick = (id) => state.set({ [CUTS[state.value.cut].at]: id }), compare = (ein) => { const v = state.value; if (ein === v.with || ein === v.filer) return; state.set({ with: ein }); };
function press(e, id) { if (e.detail) { const d = dotAt(e); if (d && state.value.view === "rows") return compare(d.ein); const at = under(e); if (!at && state.value.view !== "rows") return; id = at ?? id; } if (id !== chosen()) pick(id); }
function point(id, dot = null) { const k = `${id}|${dot?.ein}|${dot?.id}`; if (k === `${over}|${dotOver?.ein}|${dotOver?.id}`) return; over = id; dotOver = dot; spot(true); }
hits.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; const d = state.value.view === "rows" ? dotAt(e) : null; point(under(e), d); }); hits.addEventListener("pointerleave", () => point(null)); hits.addEventListener("click", (e) => { if (e.target === hits) { const id = under(e); if (id) press(e, id); } });
lane.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") point(null, dotAt(e)); }); lane.addEventListener("pointerleave", () => point(null)); lane.addEventListener("click", (e) => { const d = dotAt(e); if (d) { point(null, d); compare(d.ein); } });
lane.addEventListener("blur", () => point(null)); lane.addEventListener("focus", () => { if (lane.matches(":focus-visible")) step(0); });
const ordered = () => [...(G.F.get(chosen())?.seen ?? [])].sort((a, b) => a.v - b.v);
function step(by, to) { const l = ordered(), i = l.findIndex((d) => d.ein === (dotOver?.ein ?? state.value.with)), n = clamp(to ?? (i < 0 ? 0 : i + by), 0, l.length - 1); if (l[n]) { point(null, { id: chosen(), ein: l[n].ein }); laneFacts(chosen()); } }
lane.addEventListener("keydown", (e) => { const m = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (m) step(m); else if (e.key === "Home") step(0, 0); else if (e.key === "End") step(0, 99); else if ((e.key === "Enter" || e.key === " ") && dotOver) compare(dotOver.ein); else return; e.preventDefault(); });
function laneFacts(id) { const l = ordered(), i = l.findIndex((d) => d.ein === (dotOver?.ein ?? state.value.with)), d = l[i]; if (!l.length) return; lane.setAttribute("aria-valuemin", d ? 1 : 0); lane.setAttribute("aria-valuemax", l.length); lane.setAttribute("aria-valuenow", i + 1); const p = d && standing(D, G.F.get(id), d.ein); lane.setAttribute("aria-valuetext", d ? `${D.who.get(d.ein).name}, ${usd(d.v)} of each $100 for ${pieceOf(state.value.cut, id).name}${p ? `, ${p.words} of ${p.n} hospital filers` : ""}. Enter compares with it.` : `No amount for ${D.who.get(state.value.with).name} in ${state.value.year}. Arrow keys go through ${l.length} filers.`); }
/** What is pointed at says its name in place. */
const tip = s("g", { class: "tip" }); svg.append(tip);
function spot() {
  const v = state.value; tip.replaceChildren(); more.classList.remove("under"); for (const e of L.text.children) e.classList.remove("hush"); for (const e of L.bands.children) e.classList.toggle("over", e.dataset.id === over && v.view === "notes"); for (const e of L.dots.children) e.classList.toggle("over", !!dotOver && e.dataset.ein === dotOver.ein && (v.view === "notes" || e.dataset.line === dotOver.id)); for (const b of hits.children) b.classList.toggle("over", b.dataset.piece === over); for (const [k, q] of G.spansOf?.() ?? []) q.classList.toggle("over", v.view === "notes" && k === over); hits.style.cursor = over && v.view === "notes" ? "pointer" : "";
  const hush = (test) => { for (const e of L.text.children) if (test(e.getAttribute("class") ?? "", e)) e.classList.add("hush"); };
  if (dotOver) {
    const d = G.F.get(dotOver.id)?.seen.find((c) => c.ein === dotOver.ein); if (!d) return; const w = D.who.get(d.ein), mine = d.ein === v.filer || d.ein === v.with, words = `${w.short} ${usd(d.v)}`, side = d.ein === v.filer ? "side-a" : d.ein === v.with ? "side-b" : "", act = mine ? "" : ", compare", W = wide(words + act, 13); let x, y;
    if (v.view === "notes") { hush((c) => c.includes("lanetext")); x = clamp(G.lane.x0 + d.v * G.lane.k - W / 2, 0, G.W - W); y = G.lane.y - 18 - G.lane.high; }
    else { const i = CUTS[G.cut].pieces.findIndex((p) => p.id === dotOver.id), far = Math.max(...G.F.get(dotOver.id).seen.map((c) => c.v), ...SIDES.map((k) => G.at[k].get(dotOver.id)?.v ?? 0)); x = Math.min(G.rows.x0 + far * G.rows.k.get(dotOver.id) + 14, G.W - (G.phone ? 0 : 84) - W); y = G.pos.get(dotOver.id).find((c) => c.ein === dotOver.ein).y + 5; if (x < G.rows.x0 + far * G.rows.k.get(dotOver.id) + 8) { x = clamp(G.rows.x0 + d.v * G.rows.k.get(dotOver.id) - W / 2, 0, G.W - W); y -= 16; } }
    tip.append(s("rect", { class: "back", x: x - 4, y: y - 14, width: W + 8, height: 19 }), s("text", { x, y, "font-size": 13, class: side }, words, s("tspan", { class: "act" }, act))); return;
  }
  if (over && v.view === "notes" && !SIDES.every((k) => G.named.has(`${k}${over}`) || !G.spans[k].has(over))) {
    const p = pieceOf(v.cut, over), a = SIDES.map((k) => (G.R[k] ? usd(share(G.R[k], v.cut, over)) : "no return")), size = 13, t = p.brief ?? p.name, w0 = wide(t, size) + 10, w1 = wide(a[0], size) + 10, W = w0 + w1 + wide(a[1], size), q = G.spans.a.get(over) ?? G.spans.b.get(over), x = clamp((q.l + q.r) / 2 - W / 2, 0, G.W - W), y = G.y.a + G.nh + 19; more.classList.add("under");
    tip.append(s("rect", { class: "back", x: x - 6, y: y - 15, width: W + 12, height: 21 }), s("text", { x, y, "font-size": size }, t), s("text", { x: x + w0, y, "font-size": size, class: "side-a" }, a[0]), s("text", { x: x + w0 + w1, y, "font-size": size, class: "side-b" }, a[1]));
  }
}

/* ---------- words ---------- */
/** Whether the legal name on the return is the name on the page. */
const same = (w) => { const f = (t) => t.toLowerCase().replace(/^the /, "").replace(/,? inc\.?$/, ""); return f(w.filed) === f(w.name); };
function utter() {
  const v = state.value, A = D.who.get(v.filer), B = D.who.get(v.with), R = { a: D.at(v.filer, v.year), b: D.at(v.with, v.year) };
  yearWord.textContent = v.year; yearWord.setAttribute("aria-label", `Years ended in ${v.year}. Change the year`);
  SIDES.forEach((k) => {
    const w = k === "a" ? A : B, r = R[k], n = names[k]; n.word.textContent = w.name; n.word.setAttribute("aria-label", `${w.name}. Change`);
    n.facts.textContent = r ? `${big(r.v.total)} spent, ${r.months < 11 ? `${r.months} months` : "year"} ended ${day(r.e)}${w.covers ? `, ${w.covers}` : ""}` : ""; const by = `, filed by ${w.filed}`; if (r && !w.whole && !same(w) && v.view === "notes" && wide(w.name, 22) + 24 + wide(n.facts.textContent + by, 16, 400) < measure().W) n.facts.textContent += by;
  });
}
/** The answer as it stands alone, for the source panel and for a screen reader after a choice. */
function cite() {
  const v = state.value, p = pieceOf(v.cut, chosen()), f = field(D, v.year, v.cut, p.id), who = [v.filer, v.with], r = who.map((e) => D.at(e, v.year)), n = r.map((x) => share(x, v.cut, p.id)), uni = f.seen.some((d) => d.ein === UNIVERSITY);
  const one = (i) => { const w = D.who.get(who[i]), q = standing(D, f, who[i]), by = `${same(w) ? "" : `filed by ${w.filed}, `}EIN ${w.number}`; if (!r[i]) return `no return ended in ${v.year} is held for ${w.name} (${by})`; const when = `${r[i].months < 11 ? `${r[i].months} months` : "year"} ended ${day(r[i].e)}`; return `${n[i] === null ? `the line was left blank by ${w.name}` : `${usd(n[i])} of each $100 spent at ${w.name}`} (${by}${w.covers ? `, ${w.covers}` : ""}, ${when}${q ? `, ${q.words} of ${q.n}` : ""})`; };
  return `${p.name}, ${v.year}: ${one(0)}, and ${one(1)}${n.includes(null) || who.some((e) => f.away.includes(e)) ? "" : usd(n[0]) === usd(n[1]) ? ", the same to the cent" : `, ${apart(...n)} apart`}. ${f.mid === null ? "No Delaware Valley hospital filer entered an amount" : `The median of ${f.n} Delaware Valley hospital filers was ${usd(f.mid)}${f.blank ? `; ${f.blank} left it blank` : ""}`}${uni ? `; the University of Pennsylvania is left out of the median and the places because its return covers the whole university` : ""}${f.away.map((e) => `; ${D.who.get(e).name} is left out because it puts its pay on line 24`).join("")}. IRS Form 990, Part IX ${p.form}, divided by all expenses on line 25, as filed.`;
}
function speak() {
  const v = state.value, A = D.who.get(v.filer), B = D.who.get(v.with), R = { a: D.at(v.filer, v.year), b: D.at(v.with, v.year) };
  SIDES.forEach((k) => {
    const w = k === "a" ? A : B, r = R[k];
    const have = D.yearsOf(w.ein), near = nearest(have, v.year); gone[k].hidden = !!r; if (!r && gone[k].dataset.for !== `${w.ein}${v.year}`) { gone[k].dataset.for = `${w.ein}${v.year}`; gone[k].replaceChildren(unavailable({ what: w.short, when: v.year, near, go: () => state.set({ year: near }), small: true })); } if (r) gone[k].dataset.for = "";
    if (!r && G) { if (v.view === "notes") { place(gone[k], 0, G.y[k], G.k * 100); gone[k].style.height = `${G.nh}px`; } else { const e = names[k].el; place(gone[k], parseFloat(e.style.left), parseFloat(e.style.top) + (G.phone ? 26 : 30), parseFloat(e.style.width)); gone[k].style.height = "auto"; } }
  });
  for (const b of cutter.querySelectorAll("[data-cut]")) b.setAttribute("aria-pressed", String(b.dataset.cut === v.cut)); showBasis(v); for (const b of views.children) { b.setAttribute("aria-pressed", String(b.dataset.view === v.view)); mini(b); }
  if (G.cut !== v.cut) return; const f = G.F.get(chosen()), uni = f?.seen.some((d) => d.ein === UNIVERSITY), others = f ? f.seen.filter((d) => ![v.filer, v.with, UNIVERSITY].includes(d.ein)).length : 0, mark = (c, d) => s("svg", { width: 14, height: 14, class: c, "aria-hidden": "true" }, s("path", { d }));
  { const col = v.view === "notes" && G.keyAt && G.col; if (col) { board.append(legend); place(legend, ...G.keyAt, G.W - G.keyAt[0]); } else if (legend.parentNode !== app) board.after(legend); legend.classList.toggle("beside", !!col); if (!col) legend.removeAttribute("style"); }
  legend.replaceChildren(...[[mark("dot", "M2.5 7a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0Z"), v.view === "notes" ? `${others} other Delaware Valley hospital filers` : "Other Delaware Valley hospital filers"], v.view === "rows" && [mark("mid", "M6 0h2v14h-2Z"), "Median hospital filer"], uni && [mark("dot whole", "M3 3h8v8h-8Z"), "Whole University of Pennsylvania, not in median"], ...[...new Set([v.filer, v.with])].filter((e) => D.who.get(e).whole && e !== UNIVERSITY && f?.seen.some((d) => d.ein === e)).map((e) => [mark(`dot whole side-${e === v.filer ? "a" : "b"}`, "M3 3h8v8h-8Z"), `${D.who.get(e).short}, not in median`]), ...(f?.away ?? []).map((e) => [gapMark("na", 14), `${D.who.get(e).short} puts pay on line 24, not placed`]), [...G.at.a.values(), ...G.at.b.values()].some((c) => c.credit) && [mark("hatched", "M0 0h14v14h-14Z"), "Credit, a line below $0"]].filter(Boolean).map(([m, t]) => h("span", {}, m, t)));
}
/** The selected measure and its denominator, before the ranks. */
function showBasis(v) {
  const p = pieceOf(v.cut, v[CUTS[v.cut].at]);
  const f = field(D, v.year, v.cut, p.id);
  basis.textContent = `Part IX ${p.form} per $100 of total expenses (line 25).${f.away.map(e => ` ${D.who.get(e).short} reports pay on line 24 and is excluded from this ranking.`).join("")}`;
}
/** The two pictures, small, from what is on the page. */
function mini(b) {
  const el = b.firstChild, v = state.value, out = [], pieces = CUTS[v.cut].pieces.slice(0, 5); SIDES.forEach((k, j) => { const r = D.at(v[j ? "with" : "filer"], v.year), c = along(r, v.cut); if (!r) { if (b.dataset.view === "notes") out.push(s("rect", { class: `side-${k} none`, x: .5, y: j * 19 + .5, width: 58, height: 13 })); return; } if (b.dataset.view === "notes") for (const p of c.values()) { if (p.v > 1) out.push(s("rect", { class: `side-${k}`, x: p.x * .59, y: j * 19, width: Math.max(.6, p.w * .59 - 1), height: 14 })); } else pieces.forEach((p, i) => out.push(s("rect", { class: `side-${k}`, x: 0, y: i * 7 + j * 3, width: Math.max(1, Math.min(58, (c.get(p.id)?.v ?? 0) * (v.cut === "buys" ? 1.1 : .59))), height: 2.4 }))); }); el.replaceChildren(...out);
}

/* ---------- choosing ---------- */
function openNames(side) {
  const v = state.value, now = side === "a" ? v.filer : v.with, other = side === "a" ? v.with : v.filer, f = field(D, v.year, v.cut, chosen()), p = pieceOf(v.cut, chosen()), top = Math.max(1, ...f.seen.map((d) => d.v)), norm = (t) => t.normalize("NFKD").toLowerCase().replace(/[’'.,-]/g, "");
  const list = h("div", {}), all = f.rows.map((d) => ({ ...d, w: D.who.get(d.ein) })).sort((a, b) => a.w.whole - b.w.whole || a.w.name.localeCompare(b.w.name)), none = h("p", { class: "none", hidden: true }, "No filer here has that name");
  const take = (ein) => { closeSheet(true); if (ein !== now) state.set(ein === other ? { filer: v.with, with: v.filer } : { [side === "a" ? "filer" : "with"]: ein }); };
  const rowsOf = all.map((d) => { const el = h("button", { type: "button", class: "k-row filer", "data-ein": d.ein, "aria-pressed": String(d.ein === now), onclick: () => take(d.ein) }, h("span", { class: "n" }, d.w.name, h("small", {}, d.ein === other ? "Trade places" : d.w.covers ? d.w.covers.replace(/^./, (c) => c.toUpperCase()) : d.w.parent)), h("span", { class: "v" }, d.r ? usd(d.v) : v.year > d.w.life[1] ? `filed until ${d.w.life[1]}` : v.year < d.w.life[0] ? (d.ein === "232201344" ? `counted from ${d.w.life[0]}` : `files from ${d.w.life[0]}`) : `no ${v.year} return`), h("i", { style: { width: `${d.v > 0 ? Math.min(64, (64 * d.v) / top) : 0}px` } })); return { el, whole: d.w.whole, words: norm(d.w.words.join(" ")) }; }), cutoff = h("div", { class: "colhead cutoff" }, "Not in the median or the places");
  const f_ = finder({ placeholder: "Hospital, former name, system or EIN", "aria-label": "Find a filer", oninput: (e) => { const t = norm(e.target.value).split(" ").filter(Boolean); for (const r of rowsOf) r.el.hidden = !t.every((x) => r.words.includes(x)); cutoff.hidden = !rowsOf.some((r) => r.whole && !r.el.hidden); none.hidden = rowsOf.some((r) => !r.el.hidden); }, onkeydown: (e) => { if (e.key !== "Enter") return; e.preventDefault(); if (!e.repeat) rowsOf.find((r) => !r.el.hidden)?.el.click(); } });
  list.append(f_.el, h("div", { class: "colhead" }, h("span", {}, `In place of ${D.who.get(now).short}`), h("span", {}, `${p.brief ?? p.name}, of each $100`)), ...rowsOf.filter((r) => !r.whole).map((r) => r.el), cutoff, ...rowsOf.filter((r) => r.whole).map((r) => r.el), none); list.className = `pick side-${side}`; list.setAttribute("role", "dialog"); list.setAttribute("aria-label", "Choose a filer"); openSheet(names[side].word, list, { focus: matchMedia("(pointer: coarse)").matches ? undefined : f_.input });
}
function openYears() {
  const v = state.value, id = chosen(), p = pieceOf(v.cut, id), get = (e, y) => share(D.at(e, y), v.cut, id), top = Math.max(1, ...D.years.flatMap((y) => [get(v.filer, y), get(v.with, y)])), A = D.who.get(v.filer), B = D.who.get(v.with);
  const cell = (side, ein, y) => { const r = D.at(ein, y), n = get(ein, y); return [h("span", { class: `v side-${side}` }, r ? usd(n) : "no return"), h("i", { class: `side-${side}`, style: { width: `${n > 0 ? (72 * n) / top : 0}px` } })]; };
  openSheet(yearWord, h("div", { class: "years", role: "dialog", "aria-label": "Choose a year" }, h("div", { class: "colhead" }, h("b", {}, p.name), h("span", { class: "side-a" }, A.short), h("span", { class: "side-b" }, B.short)), D.years.map((y) => h("button", { type: "button", class: "k-row", "data-year": y, "aria-pressed": String(y === v.year), onclick: () => { closeSheet(true); if (y !== v.year) state.set({ year: y }); } }, h("b", {}, y), ...cell("a", v.filer, y), ...cell("b", v.with, y)))));
}

/* ---------- keeping it together ---------- */
async function fetchUses() { const v = state.value, key = `${v.filer},${v.with},${v.year}`; if (uses.key === key) return; const rows = await q("uses", { filers: [v.filer, v.with], year: v.year }); const n = state.value; if (`${n.filer},${n.with},${n.year}` !== key) return; uses = { key, rows }; lists?.set(uses.rows); if (n.cut === "uses" && shownCut === "uses") { draw(); S.move(240).then(inOrder); } }
/** The words stand in the page in the order they are read, however they got there. */
const inOrder = () => { const at = (e) => [Math.round(e.getAttribute("y")), +e.getAttribute("x")]; L.text.append(...[...L.text.children].map((e) => [at(e), e]).sort(([a], [b]) => a[0] - b[0] || a[1] - b[1]).map(([, e]) => e)); };
async function show(first) {
  const mine = ++turn, v = state.value; over = dotOver = null; acts.changed(!state.isDefault());
  if (!first) announce(cite());
  if (first || (shownCut && shownCut !== v.cut)) { // the note is put together again, then cut the other way
    if (first) { shownCut = v.cut; utter(); } draw(true); speak(); await S.move(first ? 0 : 340); if (mine !== turn) return; if (!first) { for (const side of SIDES) L[side].replaceChildren(); S.clear("piece:"); } shownCut = v.cut; if (!first) { draw(true); S.move(0); } if (first) await new Promise((r) => setTimeout(r, still.matches ? 0 : 260)); if (mine !== turn) return;
  }
  if (!first && !still.matches) { board.classList.add("moving"); clearTimeout(settle); settle = setTimeout(() => board.classList.remove("moving"), 400); } utter(); draw(); speak(); fetchUses().catch(fail); lists.set(uses.key === `${v.filer},${v.with},${v.year}` ? uses.rows : null); await S.move(); if (mine === turn) inOrder();
}
const source = (src) => () => ({
  cite: cite(),
  from: [[link("IRS Form 990 returns", src.source_url), `, Part IX, Statement of Functional Expenses, as filed for years ended ${day(D.all.reduce((a, r) => (r.e < a ? r.e : a), "9"))} to ${day(D.all.reduce((a, r) => (r.e > a ? r.e : a), ""))}. Commons data of December 24, 2026.`], "The filers’ names for the parts of line 24 were read from the returns on December 24, 2026."],
  counted: [filingNote, "Pay before benefits is lines 5 to 7: officers and directors, other insiders, salaries and wages. Benefits and payroll taxes are lines 8 to 10.", "Dollars on a line, divided by all expenses (line 25) on the same return, times 100. Supplies and other costs joins lines 13, 14 and 24, because filers put the same bill on different ones.", "The median and the places are over the hospital filers that entered an amount. A filer is a legal organization and may run several hospitals.", "Not in the median or the places: ten parents, whose hospitals file their own returns; five filers mostly outside the nine counties; Thomas Jefferson University; the University of Pennsylvania; and returns from before a hospital opened. Tower Health is counted from fiscal 2018, its first year with hospitals here.", "Each filer decides what it calls management and general."],
  marks: [{ mark: swatch("side-a"), text: "A piece of the first hospital’s note, as long as its dollars. The solid piece is the chosen one; it opens onto the line between the notes." }, { mark: swatch("side-b"), text: "The same piece of the second hospital’s note." }], credit: src.notice,
});
try {
  const [filings, amounts, [src], words] = await Promise.all([q("filings"), q("amounts"), q("source"), fetch(resourceBase + "where-the-money-goes/filed-words.json").then((r) => r.json()), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('500 16px "IBM Plex Sans"'), document.fonts.load('400 16px "IBM Plex Sans"')]);
  D = gather(filings, amounts, words.returns); D.pair = () => [state.value.filer, state.value.with];
  mend(state, (v) => { const ok = (e, d) => (D.who.has(e) ? e : d), a = ok(v.filer, HOME.a); let b = ok(v.with, HOME.b); if (a === b) b = a === HOME.b ? HOME.a : HOME.b; return { filer: a, with: b, year: D.years.includes(v.year) ? v.year : D.years[0], cut: CUTS[v.cut] ? v.cut : "buys", line: pieceOf("buys", v.line) ? v.line : "pay", use: pieceOf("uses", v.use) ? v.use : "management", view: v.view === "rows" ? "rows" : "notes", scale: v.scale === "own" ? "own" : "same", list: ["filers", "lines", "years"].includes(v.list) ? v.list : "" }; });
  app.append(h("header", {}, h("div", {}, title, cutter), views), board, legend);
  lists = makeLists({ D, state, chosen, compare, point: (ein) => point(null, ein ? { id: chosen(), ein } : null), pick: (cut, id) => { if (state.value.cut === cut) pick(id); }, board });
  acts = corner({ reset: () => { lists.close(); state.reset(); }, source: source(src), download: () => (lists.save() || saveFilers(D, state.value, chosen())), list: lists.all }); app.append(acts.el); lists.set(null);
  state.subscribe((v, changed) => { if (changed?.length === 1 && changed[0] === "list") return acts.changed(!state.isDefault()); lists.sync(acts.list); show(); });
  await show(true); lists.sync(acts.list); const refit = () => { const m = measure(); if (m.W < 60 || (m.W === G.W && m.nh === G.nh && m.tight === G.tight)) return; utter(); draw(); speak(); S.move(0); inOrder(); }; addEventListener("resize", refit); new ResizeObserver(() => requestAnimationFrame(refit)).observe(app); ready();
} catch (e) { fail(e); }
