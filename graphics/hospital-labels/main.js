import { createState, h, s, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as line2type, links, mend } from "../shared/corner.js";
import { list as table, gap, gapMark, download as save } from "../shared/evidence.js";
import { matches } from "../shared/names.js";
import { MEASURES, measure, fig, said, diff, H, SOURCES, OUT, LONE, byId, load, LABELS, label as tagOf, val, why, doubted, late, meet, pc, share, spread, middle, span, periodOf, datesOf } from "./data.js";
import { put, run, get } from "./scene.js";

/* A label is tied to a hospital with string. Untie two of them, hold every hospital under one label against every hospital under the other, and each pair is
   one square in the color of the label that comes out ahead. Stars are blue and rust, health systems teal and ochre, so that no color stands for two labels. The page opens on "Every measure", where the squares lie in a
   row and half blue is what a coin flip gives, because one measure alone can be the exception. They stand as a grid under "Every pair" and fold back into
   their hospitals under "Every hospital". */

const state = createState({ measure: "OP_18b", view: "all", more: "5", fewer: "2", name: "penn-medicine", other: "jefferson-health", order: "stars", pair: "", hospital: "", show: "", list: "" });
const app = document.querySelector("#app"), coarse = matchMedia("(pointer: coarse)"), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const BLOCKS = [{ k: "stars", a: "more", b: "fewer" }, { k: "name", a: "name", b: "other" }];
const INK = { stars: ["var(--viz-1)", "var(--viz-2)"], name: ["var(--sys-1)", "var(--sys-2)"] }, tint = (k, res) => (k === "name" && res !== "tie" ? `name-${res}` : res);
const VIEWS = { all: "Every measure", pairs: "Every pair", labels: "Every hospital" };
const mon = (d) => { const t = d.length < 8 ? `${d.slice(0, 7)}-01` : d; return span(t, t).split(" to ")[0]; };
const N = (n) => n.toLocaleString("en-US"), hospitals = (n) => `${n} hospital${n === 1 ? "" : "s"}`, pairs = (n) => `${N(n)} pair${n === 1 ? "" : "s"}`;

/* ---------- the parts that stay ---------- */
const word = h("button", { type: "button", class: "k-word", id: "measure", "aria-haspopup": "dialog", "aria-expanded": "false" }), rest = h("span", {}, " by stars and health system"), title = h("h1", {}, word, rest);
const views = Object.keys(VIEWS).map((v) => h("button", { type: "button", class: "view", "data-view": v, onclick: () => state.set({ view: v }) }));
const about = h("p", { class: "about" }), far = h("div", { class: "far", hidden: true });
const head = h("header", {}, h("div", { class: "top" }, h("div", {}, title, about), h("div", { class: "views", role: "group", "aria-label": "Picture" }, views)), far);
const ground = s("g"), cells = s("g"), marks = s("g"), svg = s("svg", { "aria-hidden": "true" }, s("defs", {}, s("pattern", { id: "tie", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 5, height: 5, class: "tieground" }), s("rect", { width: 1.6, height: 5, class: "tieline" }))), ground, cells, marks);
const over = h("div", { class: "over" }), stage = h("div", { class: "stage" });
for (const b of BLOCKS) {
  const w = (side) => h("button", { type: "button", class: `k-word ${side === "a" ? "first" : "second"}`, id: b[side], "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => chooseLabel(b, side) });
  b.wa = w("a"); b.wb = w("b"); b.head = h("h2", { class: "at head", "data-k": b.k }, b.wa, " against ", b.wb);
  b.tally = h("div", { class: "at tally", "data-block": b.k }); b.counts = ["win", "lose", "tie"].map((r) => h("button", { type: "button", class: `count ${r}`, "data-res": r, onclick: () => openPairs(`${b.k}.${r}`) })); b.read = h("div", { class: "read" }); b.share = h("div", { class: "share" }); b.tally.append(b.share, ...b.counts, b.read);
  b.field = h("button", { type: "button", class: "field", "data-block": b.k });
}
let groupOf, M, R = {}, lit = null, spots = [], acts, lists = {}, COLS = {}, drawn = {};

/* ---------- making marks ---------- */
const FILL = { win: INK.stars[0], lose: INK.stars[1], "name-win": INK.name[0], "name-lose": INK.name[1], tie: "url(#tie)" };
const cell = (parent = cells) => () => { const el = s("rect", { class: "cell" }); el.style.transition = "none"; parent.append(el); let was = null; return { el, set(n) { if (was && was !== n.c) el.style.transition = ""; was = n.c; el.setAttribute("x", n.x); el.setAttribute("y", n.y); el.setAttribute("width", Math.max(0, n.w)); el.setAttribute("height", Math.max(0, n.h)); el.setAttribute("rx", n.r ?? 0); el.style.fill = FILL[n.c] ?? n.c; el.style.opacity = n.o; } }; };
const stroke = (cls) => () => { const el = s("line", { class: cls }); ground.append(el); return { el, set(n) { el.setAttribute("x1", n.x); el.setAttribute("y1", n.y); el.setAttribute("x2", n.x2 ?? n.x); el.setAttribute("y2", n.y2 ?? n.y); el.style.opacity = n.o; } }; };
const path = (cls) => () => { const el = s("path", { class: cls }); marks.append(el); return { el, set(n) { el.setAttribute("d", n.d); el.style.opacity = n.o; } }; };
/* one measure's pairs in a row: the first label ahead, the same, the second ahead, cut into as many squares as there are pairs */
const strip = (k) => () => {
  const a = s("rect", { style: { fill: INK[k][0] } }), t = s("rect", { style: { fill: "url(#tie)" } }), b = s("rect", { style: { fill: INK[k][1] } }), cut = s("path", { class: "cut" }), el = s("g", {}, a, t, b, cut); cells.append(el);
  return { el, set(n) { const x1 = n.x + n.w * n.f, x2 = n.x + n.w * n.g; for (const [r, x, w] of [[a, n.x, x1 - n.x], [t, x1, x2 - x1], [b, x2, n.x + n.w - x2]]) { r.setAttribute("x", x); r.setAttribute("y", n.y); r.setAttribute("width", Math.max(0, w)); r.setAttribute("height", n.h); } let d = ""; for (let i = 1; i < n.n; i++) d += `M${n.x + n.w * i / n.n - .5} ${n.y}v${n.h}`; cut.setAttribute("d", d || "M0 0"); cut.style.opacity = n.q; el.style.opacity = n.o; } };
};
const html = (make) => () => { const el = make(); el.classList.add("at"); el.matches(".head") ? over.insertBefore(el, over.querySelector(":scope > :not(.head)")) : over.append(el); /* the two names are read before their figures, whichever picture came first */ return { el, set(n) { el.style.transform = `translate(${n.x}px, ${n.y}px) translate(${-(n.ax ?? 0) * 100}%, ${-(n.ay ?? .5) * 100}%)`; el.style.opacity = n.o; el.style.visibility = n.o < .02 ? "hidden" : ""; } }; };
const text = (key, cls, to, ...kids) => { const el = put(key, html(() => h("span", {})), to); el.className = `at ${cls}`; const k = kids.map((n) => (n instanceof Node ? n.outerHTML : n)).join("|"); if (el.dataset.t !== k) { el.dataset.t = k; el.replaceChildren(...kids); } return el; };
const pen = document.createElement("canvas").getContext("2d"), wide = (t, size = 13, weight = 400) => { pen.font = `${weight} ${size}px "IBM Plex Sans"`; return pen.measureText(t).width; };
/* a hospital's name with its figure on a tag, hole at the string end */
const tagged = (key, cls, to, x, t, name) => { const el = text(key, `hang ${cls}`, { ax: 1, ...to }, h("span", {}, name), h("b", { class: "tag" }, t)); el.dataset.h = x.id; return el; };
const tagW = (t) => wide(t, 13, 600) + 25;

/* ---------- the picture ---------- */
const ends = (v) => Object.fromEntries(BLOCKS.map((b) => [b.k, [tagOf(b.k, v[b.a]), tagOf(b.k, v[b.b])]]));
function draw(quick, viewNow) {
  const v = state.value, view = viewNow ?? v.view, E = ends(v); M = measure(v.measure); for (const b of BLOCKS) R[b.k] = meet(M, ...E[b.k]);
  drawn = { w: app.clientWidth, h: innerHeight }; app.classList.toggle("tight", app.clientWidth < 1180 && app.clientWidth >= 700); app.dataset.view = view; lit = null;
  heading(view); spots = [];
  const W = app.clientWidth, phone = W < 700, pad = parseFloat(getComputedStyle(app).paddingLeft), G = { W, phone, tight: W < 1180, pad, inner: W - 2 * pad, top: stage.getBoundingClientRect().top - app.getBoundingClientRect().top, base: innerHeight - 76 };
  const foot = { pairs: drawPairs, all: drawAll, labels: drawLabels }[view](G), tall = Math.max(foot + (phone ? 76 : 66), innerHeight - 4);
  stage.style.height = `${tall - G.top}px`; svg.setAttribute("width", W); svg.setAttribute("height", tall); svg.setAttribute("viewBox", `0 0 ${W} ${tall}`);
  run({ instant: quick }); relight(); sync();
}

/* both headings in one size: the larger, unless one of them has no room for it */
const headSize = (room) => (BLOCKS.every((b) => wide(`${R[b.k].a.short} against ${R[b.k].b.short}`, 22, 600) + 6 < room) ? 22 : 16);
const placeHead = (b, x, y, room, size) => {
  const [a, c] = [R[b.k].a, R[b.k].b], fits = (p, q) => wide(`${p} against ${q}`, size, 600) + 6 < room, use = fits(a.full, c.full) ? [a.full, c.full] : [a.short, c.short];
  [b.wa, b.wb].forEach((w, i) => { w.textContent = i && b.k === "stars" ? use[i].toLowerCase() : use[i]; }); put(`head-${b.k}`, html(() => b.head), { x, y, ay: 0 }); b.head.style.fontSize = size === 16 || (size > 16 && wide(`${use[0]} against ${use[1]}`, size, 600) + 6 > room) ? "1rem" : "";
};

function drawPairs({ phone, tight, pad, inner, top, base }) {
  const gapX = phone ? 0 : tight ? 28 : 48, bw = phone ? inner : (inner - gapX) / 2, side = bw >= 540 ? 160 : 0, L = 20, headAt = phone ? 40 : 46, f = (x) => fig(M, val(x, M));
  const need = (b, x) => wide(named(b, x)) + 8 + tagW(f(x)), max = (l) => Math.max(0, ...l), rs = BLOCKS.map((b) => R[b.k]), lost = Math.max(...BLOCKS.map((b) => (R[b.k].lost.length ? 26 : 0) + joined(b, R[b.k]).length * 22)), high = side ? 0 : Math.max(0, ...BLOCKS.map((b) => { if (!R[b.k].n) return 0; fillTally(b, R[b.k], true); b.tally.append(b.read); b.tally.classList.add("across"); b.tally.style.width = `${bw}px`; put(`tally-${b.k}`, html(() => b.tally), { x: 0, y: 0, ay: 0 }); b.tally.classList.toggle("wrapped", b.tally.offsetHeight > 58); return Math.max(60, b.tally.offsetHeight + 6); })), headH = headAt + high;
  let cw = 30, ch, nameW = [0, 0]; for (let i = 0; i < 3; i++) { nameW = rs.map((r) => max([...r.B.map((x) => need(BLOCKS[rs.indexOf(r)], x) + 20), ...r.A.map((x, c) => need(BLOCKS[rs.indexOf(r)], x) - 6 - c * cw - cw / 2)])); cw = Math.min(...rs.map((r, k) => (bw - nameW[k] - (side ? side + 26 : 2)) / Math.max(1, r.A.length))); }
  const stair = Math.max(...rs.map((r) => r.A.length)) * L + 16; ch = Math.min(...rs.map((r) => (base - top - headH - stair - lost) / Math.max(1, r.B.length)));
  const size = Math.min(cw, phone ? 26 : ch, 46); if (size >= 18) cw = ch = Math.floor(size * 2) / 2; else { ch = 18; cw = Math.max(9, Math.min(cw, 46)); }
  let y0 = top, foot = 0;
  BLOCKS.forEach((b, i) => {
    const r = R[b.k], bx = pad + (phone ? 0 : i * (bw + gapX)), gx = bx + nameW[i], gy = y0 + headH + (phone ? r.A.length * L + 16 : stair), gw = r.A.length * cw, gh = r.B.length * ch;
    placeHead(b, bx, y0 + 6, bw, phone ? 18 : headSize(bw));
    const ax = (c) => gx + c * cw + cw / 2;
    r.A.forEach((x, c) => { const y = gy - 15 - c * L - 4; put(`sa-${b.k}-${x.id}`, stroke(`string first ${b.k}`), { x: ax(c), y, x2: ax(c), y2: gy - 1 }); tagged(`ta-${b.k}-${x.id}`, `first ${b.k}${newly(b, x)}`, { x: ax(c) + 8, y }, x, f(x), named(b, x)); });
    r.B.forEach((y, j) => { const yy = gy + j * ch + ch / 2; put(`sb-${b.k}-${y.id}`, stroke(`string second ${b.k}`), { x: gx - 20, y: yy, x2: gx - 1, y2: yy }); tagged(`tb-${b.k}-${y.id}`, `second ${b.k}${newly(b, y)}`, { x: gx - 12, y: yy }, y, f(y), named(b, y)); });
    r.A.forEach((x, c) => r.B.forEach((y, j) => { const to = { x: gx + c * cw, y: gy + j * ch, w: cw - 1.5, h: ch - 1.5, r: 0, c: tint(b.k, r.of(x, y)), slow: 1 }; const el = put(`c:${b.k}:${x.id}:${y.id}`, cell(), to, { x: to.x + cw / 2, y: to.y + ch / 2, w: 0, h: 0, ...dotAt(b.k, x) }); el.dataset.res = r.of(x, y); spots.push({ b, x, y, l: to.x, t: to.y, w: cw, h: ch }); }));
    if (r.n) { let d = "", was = null; r.A.forEach((x, c) => { const n = r.B.findIndex((y) => r.of(x, y) === "win"), yy = gy - .75 + (n < 0 ? r.B.length : n) * ch, xx = gx - .75 + c * cw; d += was === null ? `M${xx} ${yy}` : `V${yy}`; d += `H${xx + cw}`; was = yy; }); if (r.win && r.win < r.n) put(`tear:${b.k}:${d}`, path("tear"), { d }); }
    else text(`none-${b.k}`, "nothing", { x: bx, y: gy + gh + 16 }, h("span", {}, `No pair: ${r.A.length ? r.b.short : r.a.short}, ${why((r.A.length ? r.b : r.a).all[0], M).word}`));
    b.field.style.cssText = `left:${gx - 4}px;top:${gy - 4}px;width:${gw + 6}px;height:${gh + 6}px`; b.field.hidden = !r.n; b.field.setAttribute("aria-label", `${pairs(r.n)}, ${r.a.full} across and ${r.b.full} down. Arrow keys go from pair to pair, Enter keeps one`);
    let yy = gy + gh + 8; if (r.lost.length && r.n) { text(`lost-${b.k}`, "lost", side ? { x: gx + gw, y: yy + 9, ax: 1 } : { x: bx, y: yy + 9, ax: 0 }, ...lostWords(r, side ? nameW[i] + gw : bw)); yy += 26; }
    if (r.n) for (const j of joined(b, r)) { text(`late-${b.k}-${j.x.id}`, "lost", side ? { x: gx + gw, y: yy + 9, ax: 1 } : { x: bx, y: yy + 9, ax: 0 }, h("span", {}, h("i", { class: `hang late ${j.side} ${b.k}` }, h("i", { class: "tag" })), j.says)); yy += 22; }
    if (!r.n) { foot = Math.max(foot, gy + gh + 40); if (phone) y0 = gy + gh + 70; return; }
    if (side) { fillTally(b, r); b.tally.append(b.read); b.tally.classList.remove("across", "wrapped"); b.tally.style.width = `${side}px`; } put(`tally-${b.k}`, html(() => b.tally), side ? { x: gx + gw + 26, y: gy - 4, ay: 0 } : { x: bx, y: y0 + headAt, ay: 0 });
    foot = Math.max(foot, side ? Math.max(yy, gy + b.tally.offsetHeight) : yy); if (phone) y0 = yy + 34;
  });
  return foot;
}
/* A hospital that came into its system after the measured period began: its tag is pale and says when, and the share is given without it. */
const newly = (b, x) => (b.k === "name" && late(x, M) ? " late" : ""), named = (b, x) => (newly(b, x) ? `${x.short}, joined ${mon(x.since)}` : x.short);
function joined(b, r, m = M) {
  if (b.k !== "name") return [];
  return [...r.A.map((x) => [x, "first"]), ...r.B.map((x) => [x, "second"])].filter(([x]) => late(x, m)).map(([x, side]) => { const less = (l) => ({ ...l, all: l.all.filter((z) => z !== x) }), z = meet(m, less(r.a), less(r.b)), p = z.n && !z.few && !r.few ? z.p : null; return { x, side, p, says: p === null ? "" : `Without ${x.short}: ${pc(p)} of ${pairs(z.n)}` }; }).filter((j) => j.says);
}
const lostWords = (r, room) => { const by = new Map(); for (const x of r.lost) { const g = why(x, M); by.set(g.word, [...(by.get(g.word) ?? []), x]); }
  const make = (named) => [...by].map(([w, xs]) => [why(xs[0], M), `${named && xs.length < 3 ? xs.map((x) => x.short).join(", ") : hospitals(xs.length)}: ${w}`]), fits = (l) => wide(l.map((p) => p[1]).join("")) + l.length * 36 < room, use = [make(true), make(false)].find(fits) ?? [[gap("unreported"), `${hospitals(r.lost.length)} without a figure`]];
  return use.map(([g, t]) => h("span", {}, gapMark(g, 13), t)); };
/* the share as a length, cut like a row of "Every measure", with the coin flip marked on it */
const gauge = (r) => h("div", { class: "gauge" }, h("div", { class: "bar" }, ["win", "tie", "lose"].filter((k) => r[k]).map((k) => h("i", { class: k, style: { width: `${100 * r[k] / r.n}%` } }))), h("i", { class: "flip" }), h("span", {}, "50%, a coin flip"));
function fillTally(b, r, brief) {
  const name = (l) => (brief ? l.short : l.full), t = { win: `${name(r.a)} ${M.wins}`, lose: `${name(r.b)} ${M.wins}`, tie: r.few ? "the same" : "the same, half each" };
  b.share.replaceChildren(h("p", {}, h("b", {}, r.few ? `${r.win} of ${r.n}` : pc(r.p)), h("span", {}, r.few ? (r.n === 1 ? "pair" : "pairs") : `of ${pairs(r.n)}`)), ...(r.few ? [] : [gauge(r)]));
  for (const c of b.counts) { const k = c.dataset.res, n = r[k]; c.hidden = !n && k === "tie"; c.disabled = !n; c.replaceChildren(h("b", {}, h("i", { class: "sw" }), pairs(n)), h("span", {}, t[k])); }
}
/* where a hospital's mark lies under "Every hospital", for squares that come out of it or go back into it */
const dotAt = (k, x) => { const d = get(`d:${k}:${x.id}`)?.now; return d && d.o > .5 ? { x: d.x, y: d.y, w: d.w, h: d.h, r: d.r, o: 0 } : {}; };

/* ---------- every measure ---------- */
/** On how many measures the first group is ahead in more than half of the pairs; then the same without each hospital that joined during a measured period. */
function above(k) {
  const E = ends(state.value)[k], of = (drop) => { const cut = (l) => (drop ? { ...l, all: l.all.filter((x) => x !== drop) } : l), z = MEASURES.map((m) => meet(m, ...E.map(cut))).filter((r) => r.n); return [z.filter((r) => r.p > 50).length, z.length, drop]; };
  return [of(), ...(k === "name" ? E.flatMap((l) => l.all).filter((x) => x.since && MEASURES.some((m) => late(x, m))).map(of).filter((z) => z[1]) : [])];
}
const ORDERS = { stars: "By stars, high to low", name: "By system, high to low", kind: "By kind of care" };
function drawAll({ phone, tight, pad, inner, top, base }) {
  const order = state.value.order, E = ends(state.value), rows = MEASURES.map((m) => ({ m, r: BLOCKS.map((b) => meet(m, ...E[b.k])) })), by = order === "kind" ? null : order === "stars" ? 0 : 1;
  if (by !== null) rows.sort((a, b) => (b.r[by].p ?? -1) - (a.r[by].p ?? -1) || a.m.i - b.m.i);
  rows.unshift(...rows.splice(rows.findIndex((z) => z.m === M), 1)); // the present measure stands first, apart, so that it is in view in every order
  const nameW = phone ? 0 : tight ? 206 : 232, pcW = phone ? 50 : 60, gapX = phone ? 10 : 24, pw = (inner - nameW - gapX) / 2 - pcW;
  // Keep the comparison controls inside their column and allow for a wrapped heading.
  app.style.setProperty("--group-width", `${pw + pcW}px`);
  const PX = (i) => pad + nameW + i * (pw + pcW + gapX);
  BLOCKS.forEach((b, i) => placeHead(b, PX(i), top + (phone ? 34 : 6), pw + pcW - 8, phone ? 13 : headSize(pw + pcW - 8)));
  if (!phone) top += Math.max(0, ...BLOCKS.map((b) => b.head.offsetHeight - 28));
  const counts = BLOCKS.map((b) => { const [won, ...less] = above(b.k); return { big: `${won[0]} of ${won[1]}`, says: "measures above 50%", less: less.map(([n, of, z]) => `${of === won[1] ? n : `${n} of ${of}`} without ${z.short}`) }; }), snug = !phone && counts.some((c) => wide(c.big, 38, 600) + wide(c.says, 16) + c.less.reduce((s, l) => s + wide(l, 16) + 18, 10) > pw + pcW), y0 = top + (phone ? 206 : snug ? 144 : 118), apart = phone ? 76 : 50, pitch = phone ? 48 : clamp((base - y0 - apart) / rows.length, 16.5, 24), hh = phone ? 16 : Math.round(pitch - 4), dense = pw / Math.max(1, ...rows.flatMap((z) => z.r.map((r) => r.n))) < 5;
  put("order", html(() => orderWord), { x: pad, y: phone ? top + 10 : y0 - 16 }); orderWord.textContent = ORDERS[order];
  BLOCKS.forEach((b, i) => {
    const x = PX(i), foot = y0 + apart + rows.length * pitch;
    // On short scales, center the endpoint over the last edge to clear the midpoint.
    text(`s0-${b.k}`, "tick", { x, y: y0 - 14 }, "0"); text(`s50-${b.k}`, "tick mid", { x: x + pw / 2, y: y0 - 14, ax: .5 }, phone ? "50%" : pw < 340 ? "50%, coin flip" : "50%, a coin flip"); text(`s100-${b.k}`, "tick", { x: x + pw, y: y0 - 14, ax: pw < (phone ? 112 : 170) ? .5 : 1 }, pw > 290 ? "100% of pairs" : "100%");
    // the count is the answer of this picture, so it is the largest thing in it
    const c = counts[i], el = text(`above-${b.k}`, `above ${b.k}${snug ? " snug" : ""}`, { x, y: top + (phone ? 108 : 42), ay: 0 }, h("b", {}, c.big), h("span", {}, c.says), ...c.less.map((l) => h("span", { class: "less" }, l))); el.id = `above-${b.k}`; el.style.width = snug ? `${pw + pcW}px` : "";
    if (!phone) put(`half-${b.k}`, () => { const it = stroke("coin")(); marks.append(it.el); return it; }, { x: x + pw / 2, y: y0 - 5, y2: foot + 2, x2: x + pw / 2 });
  });
  rows.forEach(({ m, r }, j) => {
    const y = y0 + j * pitch + (j ? apart : 0), on = m === M, by = y + (phone ? 25 : (pitch - hh) / 2);
    const el = put(`row-${m.id}`, html(() => h("button", { type: "button", "data-m": m.id, onclick: () => state.set({ measure: m.id, view: "pairs", pair: "", show: "" }) }, h("span", {}, m.name))), { x: pad - 8, y, ay: 0 }); el.className = `at row${on ? " on" : ""}`; el.style.width = `${inner + 16}px`; el.style.height = `${pitch}px`; el.setAttribute("aria-label", `${m.name}. ${r.map((z) => `${z.a.full} against ${z.b.full}: ${z.n ? `${share(z)}${z.few ? "" : ` of ${z.n}`} pairs` : "no pairs"}`).join(". ")}. Open the pairs`);
    BLOCKS.forEach((b, i) => {
      const z = r[i], x = PX(i);
      if (on) {
        const hospitals = `${z.A.length} × ${z.B.length} hospitals`;
        const caption = z.n ? `${hospitals}${phone ? "\n" : ", "}${z.n} ${z.n === 1 ? "pair" : "pairs"}\n${z.win} ${z.win === 1 ? "win" : "wins"} + ½ × ${z.tie} ${z.tie === 1 ? "tie" : "ties"}` : `${hospitals}\nNo pairs`;
        text(`sample:${b.k}`, "sample", { x, y: y + pitch + 3, ay: 0 }, caption);
      }
      if (!z.n) put(`none:${b.k}:${m.id}`, stroke("nofig"), { x, y: by + hh / 2, x2: x + pw, y2: by + hh / 2 });
      else if (on) { const seq = { win: 0, tie: z.win, lose: z.win + z.tie }, w = pw / z.n; for (const p of z.A) for (const q of z.B) { const k = z.of(p, q), n = seq[k]++; put(`c:${b.k}:${p.id}:${q.id}`, cell(), { x: x + n * w, y: by, w: dense ? Math.min(w + .8, pw - n * w) : w - 1, h: hh, r: 0, c: tint(b.k, k), slow: 1 }, { ...dotAt(b.k, p) }); } }
      else put(`bar:${b.k}:${m.id}`, strip(b.k), { x, y: by, w: pw, h: hh, f: z.win / z.n, g: (z.win + z.tie) / z.n, n: z.n, q: dense ? 0 : 1 });
      if (phone && z.n) put(`half-${b.k}-${m.id}`, () => { const it = stroke("coin")(); marks.append(it.el); return it; }, { x: x + pw / 2, y: by - 3, x2: x + pw / 2, y2: by + hh + 3 });
      const pcEl = text(`pc:${b.k}:${m.id}`, `pc${on ? " on" : ""}${z.n ? "" : " no"}`, { x: x + pw + (phone ? 6 : 8), y: by + hh / 2 }, z.n ? share(z) : "none"); pcEl.id = `pc-${b.k}-${m.id}`;
    });
  });
  return y0 + apart + rows.length * pitch;
}
const orderWord = h("button", { type: "button", class: "k-word", id: "order", "aria-haspopup": "dialog", "aria-expanded": "false" });
orderWord.onclick = () => openSheet(orderWord, h("div", {}, Object.entries(ORDERS).map(([k, t]) => h("button", { type: "button", class: "k-row", "aria-pressed": String(k === state.value.order), onclick: () => { closeSheet(true); state.set({ order: k }); } }, t))));

/* ---------- every label ---------- */
function drawLabels({ phone, tight, pad, inner, W, top, base }) {
  const vs = H.map((x) => val(x, M)).filter((v) => v !== null), nameW = phone ? 0 : tight ? 206 : 232, X0 = pad + nameW + 8, X1 = W - pad - (phone ? 8 : tight ? 188 : 344), countW = 122;
  const lo = Math.min(...vs), hi = Math.max(...vs), scale = d3.scaleLinear([lo, hi], [X0 + 12, X1 - 12]), X = (v) => scale(v), ay = top + (phone ? 40 : 14), better = (left) => (M.low === left ? M.wins : { shorter: "longer", lower: "higher", higher: "lower" }[M.wins]);
  const ticks = scale.ticks(phone ? 3 : tight ? 4 : 5), groups = [...LABELS.stars.map((l) => [l, "stars"]), ...LABELS.name.filter((l) => l.all.length > 1).map((l) => [l, "name"])], n = groups.length + 1, r0 = ay + 20, jump = 16, pitch = phone ? 50 : clamp((base - r0 - jump) / n, 22, 38), foot = r0 + n * pitch + jump;
  ticks.forEach((t) => { put(`g-${M.id}-${t}`, stroke("grid"), { x: X(t), y: ay + 10, x2: X(t), y2: foot }); text(`gt-${M.id}-${t}`, "tick", { x: X(t), y: ay, ax: .5 }, fig(M, t)); });
  if (!phone) text("endl", "tick", { x: X0 - 26, y: ay, ax: 1 }, `${better(true)} to the left`);
  text("midl", "tick midkey", { x: phone ? pad : tight ? X1 + 14 : W - pad - countW, y: phone ? top + 8 : ay, ax: phone || tight ? 0 : 1 }, h("i", {}), "group median");
  groups.forEach(([l, k], i) => row(l, k, r0 + i * pitch + (k === "name" ? jump : 0) + pitch / 2)); row({ kind: "name", id: "lone", full: "Others, one each", short: "Others, one each", all: LONE, lone: true }, "name", r0 + (n - 1) * pitch + jump + pitch / 2);
  function row(l, k, yy) {
    const xs = l.all.filter((x) => val(x, M) !== null), r = R[k], side = l.id === r.a.id ? "first" : l.id === r.b.id ? "second" : "", c = side === "first" ? INK[k][0] : side === "second" ? INK[k][1] : "var(--text)", cy = yy + (phone ? 11 : 0), at = xs.map((x) => X(val(x, M))), mid = !l.lone && xs.length > 2 ? middle(xs.map((x) => val(x, M))) : null, num = xs.length === l.all.length ? hospitals(xs.length) : `${xs.length} of ${hospitals(l.all.length)}`, line = { lo: Math.min(...at), hi: Math.max(...at), y: yy, min: X0 - 20, max: W - pad - countW - 62, quiet: [], right: [`n-${k}-${l.id}`, `mt-${k}-${l.id}`], pad };
    const el = l.lone ? text("lb-lone", "lbl lone", { x: pad, y: phone ? yy - 11 : yy }, l.full) : put(`lb-${k}-${l.id}`, html(() => h("button", { type: "button", id: `lb-${l.id}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => replace(e.currentTarget, l, k) }, h("span", { class: "k-word" }, l.full))), { x: pad, y: phone ? yy - 11 : yy }); if (!l.lone) { el.className = `at lbl ${side} ${k}`; el.firstChild.textContent = wide(l.full, 16, 600) > 214 ? l.short : l.full; }
    if (xs.length > 1 && !l.lone) put(`band-${k}-${l.id}`, cell(ground), { x: Math.min(...at) - 9, y: cy - 9, w: Math.max(...at) - Math.min(...at) + 18, h: 18, r: 9, c: side ? `color-mix(in oklab, ${c} 16%, var(--paper))` : "var(--surface)" });
    if (mid !== null) put(`mid-${k}-${l.id}`, stroke("mid"), { x: X(mid), y: cy - 13, x2: X(mid), y2: cy + 13 });
    if (phone) { text(`n-${k}-${l.id}`, "tick", { x: W - pad, y: yy - 11, ax: 1 }, mid === null ? num : `${fig(M, mid)}, ${num}`); line.quiet.push(`n-${k}-${l.id}`); }
    else { text(`n-${k}-${l.id}`, "tick", { x: W - pad, y: yy, ax: 1 }, num); if (mid !== null) text(`mt-${k}-${l.id}`, "tick midn", { x: W - pad - countW, y: yy, ax: 1 }, fig(M, mid)); }
    const placed = []; xs.forEach((x, i) => { const mine = l.lone ? (r.a.has(x) ? "first" : r.b.has(x) ? "second" : "") : side; let lane = 0; while (placed.some((p) => p.lane === lane && Math.abs(p.x - at[i]) < 9)) lane = lane <= 0 ? 1 - lane : -lane; placed.push({ x: at[i], lane }); const q = mine ? 6 : 4.5, dy = lane * 5, to = { x: at[i] - q, y: cy + dy - q, w: 2 * q, h: 2 * q, r: q, c: mine === "first" ? INK[k][0] : mine === "second" ? INK[k][1] : c }; const key = `d:${k}:${x.id}`; put(key, cell(marks), to).setAttribute("class", `cell dot ${mine}`); spots.push({ dot: true, k, x, cx: at[i], cy: cy + dy, key, line }); });
    if (side && !phone && xs.length > 1) for (const ax of [1, 0]) { const at0 = ax ? line.lo : line.hi, x = xs[at.indexOf(at0)], q = at0 + (ax ? -14 : 14), t = k === "name" && late(x, M) ? `${x.short}, joined ${mon(x.since)}` : x.short, w = wide(t); if (ax ? q - w > line.min : q + w < line.max) { const key = `end-${k}-${l.id}-${ax}`; text(key, "endname", { x: q, y: yy, ax }, t); line.quiet.push(key); } }
    if (side) for (const b of BLOCKS) if (b.k === k) for (const p of r.A) for (const q of r.B) if ((side === "first" ? p : null)) { const d = spots.find((z) => z.dot && z.k === k && z.x === p); if (d && get(`c:${k}:${p.id}:${q.id}`)) put(`c:${k}:${p.id}:${q.id}`, cell(), { x: d.cx - 6, y: d.cy - 6, w: 12, h: 12, r: 6, c: tint(k, r.of(p, q)), o: 0, slow: 1, gone: 1 }); }
  }
  return foot;
}
const dist = (v) => { const d = M.d + 1, n = v.toFixed(d); return `${n}${M.apart ? ` ${M.apart}` : ""}`; };

/* ---------- touch ---------- */
const kept = () => { const [k, a, b] = state.value.pair.split("."), r = R[k], x = r?.A.find((z) => z.ccn === a), y = r?.B.find((z) => z.ccn === b); return x && y ? { k, x, y } : null; };
function relight() {
  const view = app.dataset.view, now = lit ?? (view === "pairs" ? kept() : view === "labels" && byId.get(state.value.hospital) ? { x: byId.get(state.value.hospital) } : null);
  over.querySelectorAll(".dotname").forEach((n) => n.remove()); marks.querySelectorAll(".lead").forEach((n) => n.remove()); over.querySelectorAll(".hush").forEach((n) => n.classList.remove("hush"));
  if (view === "pairs") {
    const shown = state.value.show.split(".");
    for (const p of spots) { const el = get(`c:${p.b.k}:${p.x.id}:${p.y.id}`)?.el; if (!el) continue; const mine = now?.k === p.b.k, inA = mine && now.x === p.x, inB = mine && now.y === p.y; el.classList.toggle("dim", mine ? !(inA && inB) && !(inA && !now.y) && !(inB && !now.x) : shown[0] === p.b.k && el.dataset.res !== shown[1]); el.classList.toggle("half", mine && now.x && now.y && inA !== inB); el.classList.toggle("on", !!(inA && inB)); }
    over.querySelectorAll(".hang[data-h]").forEach((el) => { const mine = now && el.closest(".over") && el.dataset.h && (get(`ta-${now.k}-${el.dataset.h}`)?.el === el ? now.x?.id === el.dataset.h : get(`tb-${now.k}-${el.dataset.h}`)?.el === el ? now.y?.id === el.dataset.h : null); el.classList.toggle("lit", mine === true); el.classList.toggle("dim", mine === false); });
    const k = kept(); for (const b of BLOCKS) { const p = now?.k === b.k && now.x && now.y ? now : k?.k === b.k ? k : null, r = p && R[b.k].of(p.x, p.y), a = p && val(p.x, M), c = p && val(p.y, M), isKept = p && k && k.k === b.k && k.x === p.x && k.y === p.y; b.tally.classList.toggle("reading", !!p); b.read.replaceChildren(...(p ? [h("span", {}, `${p.x.short} ${fig(M, a)}, ${p.y.short} ${fig(M, c)}`), h("b", {}, r === "tie" ? "The same" : `${(r === "win" ? p.x : p.y).short} ${M.wins} by ${diff(M, a, c)}`), ...(isKept ? [h("button", { type: "button", class: "ev-act", onclick: () => { openPairs(""); lists.pairs.choose(idOf(b.k, p.x, p.y)); } }, "Both records")] : [])] : [])); }
  } else if (view === "labels") {
    for (const p of spots) { const el = get(p.key)?.el, on = now?.x === p.x; el?.classList.toggle("lit", on); if (!on) continue; const t = `${p.x.short} ${fig(M, val(p.x, M))}`, w = wide(p.x.short, 13, 600) + wide(` ${fig(M, val(p.x, M))}`) + 10, l = p.line, phone = app.clientWidth < 700; // the name stands at the end of its row, where it covers no other mark
      const [x, y, ax] = phone ? [app.clientWidth - 20, l.y - 11, 1] : l.hi + 12 + w < l.max ? [l.hi + 12, l.y, 0] : l.lo - 12 - w > l.min ? [l.lo - 12, l.y, 1] : [app.clientWidth - l.pad, l.y, 1];
      [...l.quiet, ...(ax === 1 && x > l.max ? l.right : [])].forEach((k) => get(k)?.el.classList.add("hush")); const n = h("span", { class: "at dotname", "aria-label": t }, h("b", {}, p.x.short), ` ${fig(M, val(p.x, M))}`); n.style.transform = `translate(${x}px, ${y}px) translate(${-ax * 100}%, -50%)`; over.append(n);
      if (phone || Math.abs((ax ? l.lo : l.hi) - p.cx) > 1) { const near_ = ax ? x - n.offsetWidth + 8 : x + 8, far_ = ax ? x - 8 : x + n.offsetWidth - 8, to = clamp(p.cx, near_, far_), up = phone ? l.y - 1 : l.y - 12; marks.append(s("path", { class: "lead", d: `M${p.cx} ${p.cy - 8}V${up}H${to}V${phone ? l.y - 3 : l.y - 8}` })); } } // a line ties the name to its own mark, not to the one at the end
  }
}
const light = (to) => { if (to?.x === lit?.x && to?.y === lit?.y && to?.k === lit?.k) return; lit = to; relight(); };
const near = (e) => { const b = app.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, view = app.dataset.view; if (view === "pairs") { const p = spots.find((p) => x >= p.l && x < p.l + p.w && y >= p.t && y < p.t + p.h); if (p) return { k: p.b.k, x: p.x, y: p.y }; const t = e.target.closest?.(".hang"); if (!t) return null; for (const b of BLOCKS) { if (get(`ta-${b.k}-${t.dataset.h}`)?.el === t) return { k: b.k, x: byId.get(t.dataset.h) }; if (get(`tb-${b.k}-${t.dataset.h}`)?.el === t) return { k: b.k, y: byId.get(t.dataset.h) }; } return null; } if (view !== "labels") return null; let best = null, d = coarse.matches ? 24 : 15; for (const p of spots) { const n = Math.hypot(p.cx - x, p.cy - y); if (n < d) { d = n; best = p; } } return best && { x: best.x }; };
const own = (e) => e.target.closest("header, .k-corner, .ev-list, .k-sheet, .tally, .head, .lbl, .row");
app.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; const p = own(e) ? null : near(e); app.classList.toggle("aim", !!p && (!!p.y && !!p.x || app.dataset.view === "labels")); light(p); });
app.addEventListener("pointerleave", () => light(null));
app.addEventListener("click", (e) => { if (own(e) || !e.detail) return; const p = near(e); if (!p) return; if (app.dataset.view === "labels") state.set({ hospital: state.value.hospital === p.x.id ? "" : p.x.id }); else if (p.x && p.y) keep(p); });
const idOf = (k, x, y) => `${k}.${x.ccn}.${y.ccn}`, keep = (p) => { const id = idOf(p.k, p.x, p.y); state.set({ pair: state.value.pair === id ? "" : id }); };
for (const b of BLOCKS) {
  const go = (p) => { light(p); b.field.setAttribute("aria-label", `${p.x.short} ${said(M, val(p.x, M))}, ${p.y.short} ${said(M, val(p.y, M))}: ${R[b.k].of(p.x, p.y) === "tie" ? "the same" : `${(R[b.k].of(p.x, p.y) === "win" ? p.x : p.y).short} ${M.wins} by ${diff(M, val(p.x, M), val(p.y, M))}`}`); };
  const now = () => (lit?.k === b.k && lit.x && lit.y ? lit : kept()?.k === b.k ? kept() : { k: b.k, x: R[b.k].A[0], y: R[b.k].B[0] });
  b.field.onfocus = () => { if (b.field.matches(":focus-visible")) go(now()); }; b.field.onblur = () => light(null);
  b.field.onkeydown = (e) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], r = R[b.k]; if (d) { e.preventDefault(); const p = now(); go({ k: b.k, x: r.A[clamp(r.A.indexOf(p.x) + d[0], 0, r.A.length - 1)], y: r.B[clamp(r.B.indexOf(p.y) + d[1], 0, r.B.length - 1)] }); } };
  b.field.onclick = (e) => { if (!e.detail) { e.stopPropagation(); const p = now(); keep(p); light(p); } };
}

/* ---------- the words ---------- */
/* what the figure on a tag is, in a few words; the whole definition is in Source and in the list */
const BRIEF = { OP_18b: "Median minutes", OP_18c: "Median minutes", OP_22: "Share of emergency patients", OP_23: "Stroke patients, within 45 minutes", OP_40: "Share of STEMI patients", SEP_1: "Share of severe sepsis patients", HAI_1: "Infections per one predicted", HAI_2: "Infections per one predicted", HAI_5: "Infections per one predicted", HAI_6: "Infections per one predicted", PSI_90: "Medicare’s index", COMP_HIP_KNEE: "Medicare patients, adjusted", PC_02: "Lower-risk first births", PC_07b: "Per 10,000 deliveries, adjusted", H_HSP_RATING_9_10: "Share of surveyed patients", H_RECMND_DY: "Patients answering “definitely”", H_COMP_6_Y_P: "Share of surveyed patients" };
const briefOf = (m) => BRIEF[m.id] ?? (m.file === "survey" ? "Patients answering “always”" : "Medicare patients, 30 days, adjusted");
function heading(view) {
  const v = state.value; word.textContent = M.name; document.title = `${M.name} by stars and by system`; const when = periodOf(M);
  const last = " by stars and health system"; word.hidden = view === "all"; rest.textContent = view === "all" ? `${MEASURES.length} measures${last}` : last; document.title = `${view === "all" ? "" : M.name}${rest.textContent}`;
  const where = "nine-county Delaware Valley", has = H.filter((x) => val(x, M) !== null).length;
  about.textContent = view === "all" ? `Medicare measures, rated hospitals, ${where}, ${datesOf(MEASURES)}` : `${briefOf(M)}, ${view === "labels" ? `${has} of ${H.length} ` : ""}rated hospitals, ${where}, ${when}`;
  views.forEach((b) => { b.setAttribute("aria-pressed", String(b.dataset.view === view)); b.replaceChildren(mini(b.dataset.view), h("span", {}, VIEWS[b.dataset.view])); });
  far.hidden = view !== "labels"; if (view !== "labels") return;
  const g = spread(M), top = g.top, turns = top?.less != null && (top.less > g.stars.mean) !== (g.name.mean > g.stars.mean), bare = (d) => dist(d).replace(/ (minutes|points)$/, "");
  far.replaceChildren(h("p", {}, `Average ${M.apart || "distance"} apart`), ...[["stars", "same stars"], ["name", "same health system"], ["any", "any two hospitals"]].map(([k, t]) => h("p", {}, h("b", { id: `mean-${k}` }, g[k].mean === null ? "none" : bare(g[k].mean)), h("span", {}, t), k === "name" && turns ? h("span", { class: "less" }, `${bare(top.less)} without ${top.name}`) : null)));
}
/* the three pictures, drawn small from what they hold now */
function mini(view) {
  const g = s("svg", { width: 60, height: 34, viewBox: "0 0 60 34", "aria-hidden": "true" }), box = (x, y, w, hh, c) => g.append(s("rect", { x, y, width: Math.max(0, w), height: hh, style: { fill: c } }));
  if (view === "pairs") BLOCKS.forEach((b, i) => { const r = R[b.k], u = Math.min(24 / Math.max(1, r.A.length), 34 / Math.max(1, r.B.length)); r.A.forEach((x, c) => r.B.forEach((y, j) => box((i ? 34 : 2) + c * u, j * u, u - .5, u - .5, { win: INK[b.k][0], lose: INK[b.k][1], tie: "var(--line)" }[r.of(x, y)]))); });
  else if (view === "all") { const E = ends(state.value), z = BLOCKS.map((b) => MEASURES.map((m) => meet(m, ...E[b.k])).filter((r) => r.n).sort((x, y) => y.p - x.p)); z.forEach((l, i) => { for (let k = 0; k < 8; k++) { const r = l[Math.round(k * (l.length - 1) / 7)]; if (!r) continue; box(i * 32, k * 4.4, 27 * r.p / 100, 3.2, INK[BLOCKS[i].k][0]); box(i * 32 + 27 * r.p / 100, k * 4.4, 27 * (1 - r.p / 100), 3.2, INK[BLOCKS[i].k][1]); } }); }
  else { const vs = H.map((x) => val(x, M)).filter((x) => x !== null), X = d3.scaleLinear([Math.min(...vs), Math.max(...vs)], [4, 56]); [R.stars.a, R.stars.b, R.name.a, R.name.b].forEach((l, k) => { for (const x of l.all) if (val(x, M) !== null) g.append(s("circle", { cx: X(val(x, M)), cy: 4 + k * 8.4, r: 2.2, style: { fill: INK[k < 2 ? "stars" : "name"][k % 2] } })); }); }
  return g;
}

/* ---------- choosing ---------- */
word.onclick = () => {
  const E = ends(state.value), f = line2type({ placeholder: "Find a measure", "aria-label": "Find a measure" }), rows = MEASURES.map((m) => h("button", { type: "button", class: "k-row", "data-m": m.id, "aria-pressed": String(m === M), onclick: () => { closeSheet(true); state.set({ measure: m.id, pair: "", show: "" }); } }, h("span", { class: "n" }, m.name), ...BLOCKS.map((b) => { const r = meet(m, ...E[b.k]); return h("span", { class: "p" }, r.n ? share(r) : "none"); }))), none = h("p", { class: "nomatch", hidden: true }, "No measure has that word");
  f.input.oninput = () => { const t = f.input.value.trim().toLowerCase().split(/\s+/); let n = 0; rows.forEach((r, i) => { const at = `${MEASURES[i].name} ${MEASURES[i].what}`.toLowerCase(); r.hidden = !t.every((w) => at.includes(w)); if (!r.hidden) n++; }); none.hidden = n > 0; };
  openSheet(word, h("div", { class: "chooser" }, f.el, h("p", { class: "cols" }, h("span", {}, "Share of pairs ahead"), h("span", {}, E.stars[0].short), h("span", {}, E.name[0].short)), rows, none), { focus: f.input });
};
const spanOf = (l) => { const vs = l.all.map((x) => val(x, M)).filter((x) => x !== null); const [a, b] = [Math.min(...vs), Math.max(...vs)].map((v) => fig(M, v)); return !vs.length ? "no figure" : a === b ? a : `${a.replace(UNITWORD, "")} to ${b}`; }, UNITWORD = / min$|%$/;
function setLabel(b, side, id) { const o = side === "a" ? "b" : "a", v = state.value; state.set({ [b[side]]: id, ...(v[b[o]] === id ? { [b[o]]: v[b[side]] } : {}), pair: "", show: "" }); }
function chooseLabel(b, side) {
  const by = side === "a" ? b.wa : b.wb, all = LABELS[b.k], now = state.value[b[side]], make = (l) => { const why = h("small", {}), el = h("button", { type: "button", class: "k-row", "data-l": l.id, "aria-pressed": String(l.id === now), onclick: () => { closeSheet(true); setLabel(b, side, l.id); } }, h("span", { class: "n" }, l.full, why), h("span", { class: "p" }, hospitals(l.all.length)), h("span", { class: "p r" }, spanOf(l))); return { l, el, why }; }, rows = all.map(make);
  if (b.k === "stars") return openSheet(by, h("div", { class: "chooser" }, rows.map((r) => r.el)));
  const f = line2type({ placeholder: "Find a health system or hospital", "aria-label": "Find a health system or hospital" }), box = h("div", {}, rows.map((r) => r.el)), none = h("p", { class: "nomatch", hidden: true }, "No health system with a rated hospital here");
  f.input.oninput = () => { const t = f.input.value.trim(); if (!t) { box.querySelectorAll(".unrated").forEach((n) => n.remove()); rows.forEach((r) => { r.el.hidden = false; r.why.textContent = ""; }); box.append(...rows.map((r) => r.el)); none.hidden = true; return; }
    // every open hospital is looked up, so that one without a star rating is named and never stands for something else
    const got = new Map(), low = t.toLowerCase(), sys = new Set(all.map((l) => l.id)), hits = matches(t, [...sys, ...H.filter((x) => x.sys).map((x) => x.id), ...OUT.map((x) => x.id)]), gone = (id) => OUT.find((x) => x.id === id), notes = [];
    const lead = hits.filter((x) => sys.has(x.id) && tagOf("name", x.id).full.toLowerCase().includes(low));
    for (const x of [...lead, ...hits]) { const out = gone(x.id), id = sys.has(x.id) ? x.id : out ? out.sys : byId.get(x.id).sys; if (out && x.how === "part of") continue; if (sys.has(id)) { if (!got.has(id)) got.set(id, out ? `${out.short} has no star rating and is not counted` : sys.has(x.id) ? (!x.by ? "" : OUT.some((o) => [o.full, o.short].includes(x.by)) ? `${x.by} has no star rating and is not counted` : `includes ${x.by}`) : `includes ${byId.get(x.id).short}`); } else if (out && !got.size && notes.length < 3) notes.push(h("button", { type: "button", class: "k-row unrated", "aria-pressed": "false", "aria-disabled": "true" }, h("span", { class: "n" }, out.full, h("small", {}, "no star rating, so not in this comparison")))); }
    box.querySelectorAll(".unrated").forEach((n) => n.remove()); for (const r of rows) { r.el.hidden = !got.has(r.l.id); r.why.textContent = got.get(r.l.id) ?? ""; } box.append(...notes, ...[...got.keys()].map((id) => rows.find((r) => r.l.id === id).el)); none.hidden = got.size + notes.length > 0; };
  openSheet(by, h("div", { class: "chooser" }, f.el, box, none), { focus: f.input });
}
function replace(by, l, k) { const b = BLOCKS.find((x) => x.k === k), r = R[k], act = (side, was) => h("button", { type: "button", class: "k-row", onclick: () => { closeSheet(true); setLabel(b, side, l.id); } }, `Put in place of ${was.full}`); openSheet(by, h("div", {}, l.id === r.a.id || l.id === r.b.id ? h("button", { type: "button", class: "k-row", onclick: () => { closeSheet(true); state.set({ view: "pairs" }); } }, `See ${r.a.full} against ${r.b.full}`) : [act("a", r.a), act("b", r.b)])); }

/* ---------- lists, source, download ---------- */
/** The sentence to cite, from what is chosen now. */
function cite() {
  const v = state.value, E = ends(v), where = "in the nine-county Delaware Valley", and = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`), out = ["Hospitals without a Medicare star rating are left out."]; let body;
  if (v.view === "all") body = `Across Medicare’s quality measures for ${datesOf(MEASURES)}, every rated hospital ${where} in one group held against every one in another, a tie counting as half: ${BLOCKS.map((b) => { const [won, ...less] = above(b.k); return `${E[b.k][0].full} is ahead of ${b.k === "stars" ? E[b.k][1].full.toLowerCase() : E[b.k][1].full} in more than half of the pairs on ${won[0]} of ${won[1]} measures${less.map(([n, of, x]) => ` (${n} of ${of} without ${x.full}, which joined in ${mon(x.since)})`).join("")}`; }).join("; ")}. Many of the measures feed the stars.`;
  else if (v.view === "labels") {
    const g = spread(M), at = (k) => (g[k].mean === null ? "not comparable" : dist(g[k].mean)), x = byId.get(v.hospital); body = `${M.name} (${lower(M.what)}, ${periodOf(M)}), ${g.count} rated hospitals ${where}: the average distance between two hospitals is ${at("stars")} with the same Medicare stars, ${at("name")} in one health system${g.top?.less != null ? ` (${dist(g.top.less)} without ${g.top.name})` : ""} and ${at("any")} for any two.${x ? ` ${x.full}: ${val(x, M) === null ? why(x, M).word : said(M, val(x, M))}.` : ""}`;
  } else {
    const one = (b) => { const r = R[b.k]; if (!r.n) return `${r.a.full} and ${r.b.full} have no pair to compare`; const j = joined(b, r).map((z) => `${pc(z.p)} without ${z.x.full}, which joined in ${mon(z.x.since)}`); return `${r.a.full} (${hospitals(r.A.length)}) against ${r.b.kind === "stars" ? r.b.full.toLowerCase() : r.b.full} (${r.B.length}) is ${M.wins} in ${r.few ? `${r.win} of ${pairs(r.n)}` : `${pc(r.p)} of ${pairs(r.n)}`}${r.tie ? `, with ${r.tie} the same${r.few ? "" : " and counted as half"}` : ""}${j.length ? ` (${j.join("; ")})` : ""}`; }, k = kept();
    body = `${M.name} (${lower(M.what)}, ${periodOf(M)}), rated hospitals ${where}, every hospital of one group held against every hospital of the other: ${BLOCKS.map(one).join("; ")}. A coin flip would give 50%.${k ? ` One pair: ${k.x.full} ${said(M, val(k.x, M))}, ${k.y.full} ${said(M, val(k.y, M))}.` : ""}`;
    const lost = [...new Map(BLOCKS.flatMap((b) => R[b.k].lost).map((x) => [x.id, x])).values()]; if (lost.length) { const by = new Map(); for (const x of lost) { const g = why(x, M).word; by.set(g, [...(by.get(g) ?? []), x.full]); } out.unshift(`No figure: ${[...by].map(([g, xs]) => `${xs.length > 3 ? hospitals(xs.length) : and(xs)}, ${g}`).join("; ")}.`); }
  }
  return [body, ...out, "Source: Centers for Medicare & Medicaid Services, hospital quality files, November 2026 release; health systems as of December 2026."];
}
const lower = (t) => (/^[A-Z][a-z]/.test(t) && !/^Medicare/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const FILES = { timely: "cms-hospital-timely-care-2026-11", deaths: "cms-hospital-complications-deaths-2026-11", births: "cms-hospital-maternal-health-2026-11", survey: "cms-hospital-patient-experience-2026-11", infections: "cms-hospital-hai-2026-11", returns: "regional:cms-hospital-readmissions-2026-11" };
const TITLES = { "cms-hospital-overall-stars-2026-11": "Medicare: overall star ratings", [FILES.timely]: "Medicare: timely and effective care", [FILES.deaths]: "Medicare: complications and deaths", [FILES.births]: "Medicare: maternal health", [FILES.survey]: "Medicare: patient survey", [FILES.infections]: "Medicare: infections", [FILES.returns]: "Medicare: returns to hospital" };
/* Medicare's own service gives one hospital's rows of a file */
const rowsOf = (file, x) => { const d = SOURCES.find((z) => z.id === file), id = d?.url.match(/dataset\/([a-z0-9]{4}-[a-z0-9]{4})/)?.[1]; return [`${TITLES[file]}, ${x.short}’s rows`, id ? `https://data.cms.gov/provider-data/api/1/datastore/query/${id}/0?${new URLSearchParams({ "conditions[0][property]": "facility_id", "conditions[0][value]": x.ccn, limit: "200" })}` : d?.url]; };
const care = (x) => [`Medicare Care Compare: ${x.short}`, `https://www.medicare.gov/care-compare/details/hospital/${x.ccn}`], since = (x) => (x.since ? `, since ${mon(x.since)}` : ""), sysOf = (x) => { const l = tagOf("name", x.sys); return !l || x.sys === x.id || l.full === x.full ? gap("na", "in no system here") : l.full; };
const sysText = (x) => (typeof sysOf(x) === "string" ? `${sysOf(x)}${since(x)}` : sysOf(x));
const count = (x) => { const c = x.cells.get(M.id); return c?.n === null || c?.n === undefined ? gap("unreported", "not in the file") : c.n; };
function openPairs(show) {
  if (show !== state.value.show) state.set({ show }, { replace: !show }); if (state.value.list !== "pairs") lists.pairs.open(acts.list);
  if (show && document.documentElement.classList.contains("k-foot")) { const b = BLOCKS.find((x) => show.startsWith(x.k)), room = innerHeight - lists.pairs.el.offsetHeight; scrollBy({ top: Math.max(b.head.getBoundingClientRect().top - 12, b.field.getBoundingClientRect().bottom + 8 - room) }); } // the list is along the foot: the squares it holds stay in view above it
}
/* Back and forward: the list follows the address */
function follow() { const id = state.value.list; for (const [k, l] of Object.entries(lists)) if (l.isOpen && k !== id) l.close(); if (id && !lists[id].isOpen) lists[id].open(acts.list, { quiet: true }); }
function makeLists() {
  const each = (k, o) => { lists[k] = table(o); COLS[k] = o.columns; lists[k].onopen = (is) => { if (is) state.set({ list: k }, { replace: true }); else if (state.value.list === k) state.set({ list: "", show: "" }, { replace: true }); }; };
  const unit = () => ({ min: "minutes", "%": "%" }[M.unit] ?? M.long);
  /* both comparisons are in the list until a count is opened, so a column can hold two groups */
  const group = (side) => { const E = ends(state.value), k = state.value.show.split(".")[0]; return BLOCKS.filter((b) => !R[k] || b.k === k).map((b) => E[b.k][side].full).join(" or "); }; groupOf = group;
  each("pairs", { name: "Pairs of hospitals", things: ["pair", "pairs"], sort: ["pair", "up"],
    columns: [{ id: "pair", head: "Pair", value: (r) => `${r.x.short}, ${r.y.short}` }, { id: "a", get head() { return group(0); }, get unit() { return unit(); }, get decimals() { return M.d; }, value: (r) => val(r.x, M), means: "the figure of the first hospital named" }, { id: "b", get head() { return group(1); }, get unit() { return unit(); }, get decimals() { return M.d; }, value: (r) => val(r.y, M), means: "the figure of the second hospital named" }, { id: "res", head: "Ahead", value: (r) => (r.res === "tie" ? "the same" : r.res === "win" ? r.r.a.full : r.r.b.full), means: "the group whose hospital has the figure the measure prefers" }, { id: "by", head: "Compared by", value: (r) => (r.k === "stars" ? "Stars" : "Health system") }],
    search: (r) => [r.x.full, r.y.full, ...r.x.old, ...r.y.old],
    record: (r) => ({ ids: [["Medicare number", r.x.ccn, r.x.short], ["Medicare number", r.y.ccn, r.y.short]], facts: [["Measure", `${M.name}: ${M.what}, ${periodOf(M)}`], ["Difference", diff(M, val(r.x, M), val(r.y, M))], ...[r.x, r.y].flatMap((x) => [[`${x.short}, ${M.n}`, count(x)], [`${x.short}, stars`, `${x.stars} of 5`], [`${x.short}, health system`, sysText(x)]])], links: [rowsOf(FILES[M.file], r.x), rowsOf(FILES[M.file], r.y), care(r.x), care(r.y)] }),
    onchoose: (id) => { if (state.value.view === "pairs") state.set({ pair: id ?? "" }); }, onpoint: (id) => { const r = lists.pairs.rows.find((z) => z.id === id); if (state.value.view === "pairs") light(r ? { k: r.k, x: r.x, y: r.y } : null); } });
  const both = (i) => ({ get head() { return Object.values(ends(state.value))[i][0].full; }, get of() { const l = Object.values(ends(state.value))[i][1]; return `ahead of ${i ? l.full : l.full.toLowerCase()}`; } });
  const cols = (i) => { const c = { id: `p${i}`, unit: "% of pairs", decimals: 0, value: (r) => (r.r[i].n ? (r.r[i].few ? gap("na", "too few for a share") : r.r[i].p) : gap("unreported", "no pairs")), show: (v) => (typeof v === "number" ? pc(v) : undefined), means: "share of pairs in which the first group’s hospital is ahead, a tie counting half" }; return Object.defineProperties(c, Object.getOwnPropertyDescriptors(both(i))); };
  each("measures", { name: "Measures", things: ["measure", "measures"], sort: ["p0", "down"], columns: [{ id: "name", head: "Measure", value: (r) => r.m.name }, cols(0), cols(1), { id: "when", head: "Period", value: (r) => periodOf(r.m) }], search: (r) => [r.m.what],
    record: (r) => ({ facts: [["What it is", r.m.what], ...r.r.map((z) => [`${z.a.full} against ${z.b.full}`, z.n ? `${z.win} ahead, ${z.tie} the same, ${z.lose} behind, of ${z.n} pairs of ${z.A.length} and ${hospitals(z.B.length)}` : gap("unreported", "no pairs")]), ...distances(r.m).map(([t, d, n]) => [`Average distance, ${t}`, d === null ? gap("unreported", "no pairs") : `${d.toFixed(r.m.d + 1)}${r.m.apart ? ` ${r.m.apart}` : ""}, ${pairs(n)}`])], links: [[`${TITLES[FILES[r.m.file]]}`, SOURCES.find((d) => d.id === FILES[r.m.file])?.url]], more: h("button", { type: "button", class: "ev-act", onclick: () => state.set({ measure: r.m.id, view: "pairs", pair: "", show: "" }) }, "See its pairs") }), onchoose: () => {}, onpoint: (id) => over.querySelectorAll(".row").forEach((n) => n.classList.toggle("aimed", n.dataset.m === id)) });
  each("hospitals", { name: "Hospitals", things: ["hospital", "hospitals"], sort: ["fig", "down"], columns: [{ id: "name", head: "Hospital", value: (r) => r.x.full }, { id: "fig", get head() { return M.name; }, get unit() { return unit(); }, get decimals() { return M.d; }, value: (r) => val(r.x, M) ?? why(r.x, M) }, { id: "stars", head: "Medicare stars", unit: "of 5", decimals: 0, value: (r) => r.x.stars }, { id: "sys", head: "Health system", value: (r) => sysOf(r.x), width: 180 }, { id: "county", head: "County", value: (r) => r.x.county, width: 110 }], search: (r) => [r.x.short, r.x.ccn, ...r.x.old],
    record: (r) => ({ ids: [["Medicare number", r.x.ccn]], facts: [["Measure", `${M.what}, ${periodOf(M)}`], [M.n[0].toUpperCase() + M.n.slice(1), count(r.x)], ["Health system", sysText(r.x)]], links: [rowsOf(FILES[M.file], r.x), care(r.x)] }),
    onchoose: (id) => state.set({ hospital: id ?? "" }), onpoint: (id) => { if (state.value.view === "labels") light(id ? { x: byId.get(id) } : null); } });
}
const distances = (m) => { const g = spread(m); return [["any", "any two hospitals"], ["stars", "two with the same stars"], ["name", "two in one health system"]].map(([k, t]) => [t, g[k].mean, g[k].n]); };
const pairRows = () => BLOCKS.flatMap((b) => { const r = R[b.k]; return r.A.flatMap((x) => r.B.map((y) => ({ id: idOf(b.k, x, y), k: b.k, x, y, r, res: r.of(x, y) }))); });
function sync() {
  if (!lists.pairs) return; const v = state.value; document.documentElement.dataset.pairs = v.show.split(".")[0]; const all = pairRows(), [k, res] = v.show.split("."), r = R[k], rows = r ? all.filter((z) => z.k === k && z.res === res) : all;
  lists.pairs.set({ rows, total: all.length, only: r ? { says: res === "tie" ? `${r.a.full} and ${r.b.full} the same` : `${(res === "win" ? r.a : r.b).full} ${M.wins}`, clear: () => state.set({ show: "" }, { replace: true }) } : null, chosen: rows.some((z) => z.id === v.pair) ? v.pair : null });
  const E = ends(v); lists.measures.set({ rows: MEASURES.map((m) => ({ id: m.id, m, r: BLOCKS.map((b) => meet(m, ...E[b.k])) })) });
  lists.hospitals.set({ rows: H.map((x) => ({ id: x.id, x })), chosen: v.hospital || null }); acts?.changed(!state.isDefault());
}
const DEFS = () => ["Every hospital of the first group is held against every hospital of the second. Ahead means shorter, lower or higher, as the measure’s name says, by any amount. A tie counts as half. A coin flip would give 50%.", "No share is given where a group has fewer than three hospitals with a figure.", "It describes these hospitals and is not a test of chance: one hospital can move a share a lot."];
const source = () => { const v = state.value, all = v.view === "all", gone = OUT.filter((x) => tagOf("name", x.sys) && ["acute", "cancer"].includes(x.type)).map((x) => `${x.short} (${tagOf("name", x.sys).short})`), top = spread(M), use = SOURCES.filter((d) => all || d.id === FILES[M.file] || d.id === "cms-hospital-overall-stars-2026-11");
  return { cite: cite(), from: [links(use.map((d) => [TITLES[d.id] ?? d.title, d.url, "November 2026 release"]))],
    counted: [...(all ? [] : [`${M.name}: ${M.what}, ${periodOf(M)}.`]), v.view === "labels" ? `Average distance is over every two hospitals with a figure. ${top.top ? `${top.top.name} makes up ${top.top.n} of the ${top.name.n} same-system pairs.` : ""}` : `${DEFS()[0]} ${DEFS()[2]}`, `Only hospitals with a star rating are in it. ${OUT.length} open hospitals here have none, among them ${gone.join(", ")}.`, `Health systems are as of December 2026. ${H.filter((x) => x.since > "2022-07").map((x) => `${x.short} joined ${tagOf("name", x.sys).full} in ${mon(x.since)}`).join(", ")}, so some figures are from before.`, `Many of these measures feed the stars, so some agreement is built in.${all || M.id === "PC_02" ? " Temple University Hospital’s first cesareans, 98% of 80 births, are in doubt and left out." : ""}`] }; };
function download() {
  const v = state.value, E = ends(v), k = { pairs: "pairs", all: "measures", labels: "hospitals" }[v.view], T = lists[k], vs = BLOCKS.map((b) => `${E[b.k][0].full} against ${E[b.k][1].full}`), one = v.view !== "all";
  const extra = k === "pairs" ? [["la", "Group of the first hospital named", (r) => r.r.a.full], ["lb", "Group of the second hospital named", (r) => r.r.b.full], ...[0, 1].flatMap((i) => [[`c${i}`, `${groupOf(i)}: Medicare number`, (r) => (i ? r.y : r.x).ccn], [`n${i}`, `${groupOf(i)}: ${M.n}`, (r) => count(i ? r.y : r.x)]])] : k === "hospitals" ? [["ccn", "Medicare number", (r) => r.x.ccn], ["n", M.n, (r) => count(r.x)], ["since", "In the system since", (r) => r.x.since || gap("unreported", "not on record")]] : BLOCKS.flatMap((b, i) => [["win", "ahead"], ["tie", "the same"], ["lose", "behind"]].map(([z, t]) => [`${b.k}${z}`, `${E[b.k][0].full}, pairs ${t}`, (r) => r.r[i][z]])).concat(["any two hospitals", "two with the same stars", "two in one health system"].map((t, i) => [`apart${i}`, `Average distance, ${t}, in the measure’s unit`, (r) => distances(r.m)[i][1]]));
  save({ file: `stars-or-system-${k}${one ? `-${M.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : ""}`, what: one ? `${M.name}, by stars and health system: ${VIEWS[v.view].toLowerCase()}` : "Medicare measures, by stars and health system", shown: T.says, dates: one ? periodOf(M) : datesOf(MEASURES), source: ["Medicare hospital quality files, November 2026 release", "https://data.cms.gov/provider-data/topics/hospitals"], definitions: [...(one ? [`${M.name}: ${M.what}.`] : []), ...DEFS(), ...(one ? joined(BLOCKS[1], R.name).map((j) => `${j.says}.`) : []), "Health systems are as of December 2026."],
    choices: { Place: "Nine-county Delaware Valley: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania; Burlington, Camden, Gloucester and Mercer in New Jersey", Stars: vs[0], "Health systems": vs[1], ...(v.show ? { Only: T.says } : {}), Address: location.href }, columns: [...COLS[k], ...extra.map(([id, head, value]) => ({ id, head, value }))], rows: T.rows });
}

/* ---------- start ---------- */
const right = (v) => { const ok = (k, id) => tagOf(k, id), out = { measure: measure(v.measure) ? v.measure : "OP_18b", view: v.view in VIEWS ? v.view : "all", order: v.order in ORDERS ? v.order : "stars", hospital: byId.has(v.hospital) ? v.hospital : "", list: ["pairs", "measures", "hospitals"].includes(v.list) ? v.list : "" };
  for (const [b, d] of [[BLOCKS[0], ["5", "2"]], [BLOCKS[1], ["penn-medicine", "jefferson-health"]]]) { const good = ok(b.k, v[b.a]) && ok(b.k, v[b.b]) && v[b.a] !== v[b.b]; out[b.a] = good ? v[b.a] : d[0]; out[b.b] = good ? v[b.b] : d[1]; }
  const [sk, sr] = v.show.split("."), sb = BLOCKS.find((b) => b.k === sk); out.show = sb && ["win", "tie", "lose"].includes(sr) && out.list === "pairs" && meet(measure(out.measure), tagOf(sk, out[sb.a]), tagOf(sk, out[sb.b]))[sr] ? v.show : ""; const [k, a, c] = v.pair.split("."), r = tagOf(k === "name" ? "name" : "stars", k === "name" ? out.name : out.more), q = tagOf(k === "name" ? "name" : "stars", k === "name" ? out.other : out.fewer); out.pair = r.all.some((x) => x.ccn === a) && q.all.some((x) => x.ccn === c) ? v.pair : ""; return out; };
try {
  await load(); await Promise.all(["600 38px", "600 16px", "400 13px"].map((f) => document.fonts.load(`${f} "IBM Plex Sans"`))); mend(state, right);
  { const v = state.value, E = ends(v); M = measure(v.measure); for (const b of BLOCKS) R[b.k] = meet(M, ...E[b.k]); } makeLists();
  acts = corner({ reset: () => state.reset(), source, download, list: [lists.measures, lists.pairs, lists.hospitals] }); app.append(head, stage, svg, over, ...BLOCKS.map((b) => b.field), acts.el);
  draw(true); let was = { ...state.value };
  state.subscribe((v, what) => { const only = (what ?? []).every((k) => ["pair", "hospital", "list", "show"].includes(k)) && what?.length; if (!what) follow(); const old = was; was = { ...v }; if (only) { relight(); sync(); return; } if (old.view === "all" && v.view === "pairs" && old.measure !== v.measure) draw(true, "all"); draw(false); if (old.view !== v.view && app.getBoundingClientRect().top < -40) scrollTo({ top: 0 }); });
  if (state.value.list) lists[state.value.list].open(acts.list, { quiet: true });
  const fit = () => { if (app.clientWidth !== drawn.w || innerHeight !== drawn.h) draw(true); }; new ResizeObserver(fit).observe(app); addEventListener("resize", fit); fit();
  ready();
} catch (e) { fail(e); }
