import { q, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, download, WITHHELD, UNREPORTED, isGap } from "../shared/evidence.js";

const $ = (x) => document.querySelector(x), main = $("main"), city = $("#city");
const Y0 = 2012, LAST = 2025, N = LAST - Y0 + 1, YEARS = Array.from({ length: N }, (_, i) => Y0 + i);
const state = createState({ a: "upper-northwest", b: "west-park", from: 2012, to: 2024, view: "years", lit: "", list: "", row: "" });
/** The City's own totals, and what its districts leave over. Neither is a district: they are never counted, ranked or compared as one. */
const CITY = "city", NONE = "none";
let now, V, NAME, IDS, ALL, SRC, early = new Set(), table, years, acts, geo, started = false, quick = false;

/* ---------- figures ---------- */
const n0 = new Intl.NumberFormat("en-US"), num = (v) => n0.format(v), signed = (v) => (v > 0 ? `+${num(v)}` : v < 0 ? `−${num(-v)}` : "0");
const word = (k, n) => (k === "b" ? (Math.abs(n) === 1 ? "birth" : "births") : Math.abs(n) === 1 ? "death" : "deaths");
const at = (d, y) => V.get(d)[y - Y0], has = (v) => typeof v === "number";
const gapOf = (d, y) => { const v = at(d, y); return has(v.b) && has(v.x) ? v.b - v.x : has(v.b) ? v.x : v.b; };
const leadText = (g) => (!has(g) ? g.word : g ? `${num(Math.abs(g))} more ${word(g > 0 ? "b" : "x", g)}` : "equal");
const moved = (k, d, f = now.from, t = now.to) => { const p = at(d, f)[k], r = at(d, t)[k]; return has(p) && has(r) ? r - p : has(p) ? r : p; };
const move = (k, v) => (!has(v) ? v.word : v ? `${num(Math.abs(v))} ${v > 0 ? "more" : "fewer"} ${word(k, v)}` : `${k === "b" ? "births" : "deaths"} the same`);
/** A figure in the table: signed on the page, in words for a screen reader. */
const said = (v, k, words) => [h("span", { class: `v ${k}`, "aria-hidden": "true" }, net(v)), h("span", { class: "sr-only" }, words)];
const range = () => YEARS.filter((y) => y >= now.from && y <= now.to);
const led = (d) => range().filter((y) => gapOf(d, y) < 0), known = (d) => range().filter((y) => has(gapOf(d, y)));
const LIT = {
  b: ["More births", (d) => gapOf(d, now.to) > 0, "years"], x: ["More deaths", (d) => gapOf(d, now.to) < 0, "years"], e: ["Equal", (d) => gapOf(d, now.to) === 0, "years"],
  fb: ["Fewer births", (d) => moved("b", d) < 0, "change"], fx: ["Fewer deaths", (d) => moved("x", d) < 0, "change"],
};
const isLit = (d) => !now.lit || (d !== NONE && LIT[now.lit][1](d));
const when = (y) => (early.has(y) ? `${y}, preliminary` : `${y}`);

/* ---------- where things stand ---------- */
const PLACE = { "upper-far-northeast": [5, 0], "lower-northwest": [0, 1], "upper-northwest": [1, 1], "upper-north": [2, 1], "lower-northeast": [3, 1], "central-northeast": [4, 1], "lower-far-northeast": [5, 1], "west-park": [0, 2], "lower-north": [1, 2], north: [2, 2], "river-wards": [3, 2], "north-delaware": [4, 2], west: [0, 3], "university-southwest": [1, 3], central: [2, 3], "lower-southwest": [0, 4], "lower-south": [1, 4], south: [2, 4] };
const LINE = 17, BIG = 24; let PAD = 9;
let turn = 0, rise = 0, fall = 0, REACH = 0;   // the widest a pair of changes gets, the largest rise and fall between any two years, and the people a large chart holds from foot to top: the same whatever is chosen
/** Where a large chart starts: at zero, or, for the two districts too tall for that, at the thousand below them. */
const FOOT = new Map();
const pen = document.createElement("canvas").getContext("2d"), wide = (t, px = 13) => { pen.font = `600 ${px}px 'IBM Plex Sans'`; return pen.measureText(t).width; };
const most = (d) => Math.max(...plain(d).flat().filter((v) => v === v), 1), net = (g) => (!has(g) ? g.word : g ? signed(g) : "equal");
let TEXT = new Map();   // the name and the widest figure of each district, so the scale holds still while the years move
function measure() {
  const W = main.clientWidth, slim = W < 840; main.classList.toggle("tight", !slim && W < 960);
  main.classList.toggle("slim", slim); main.classList.toggle("mid", !slim && W < 1100);
  const w = main.clientWidth - 2 * parseFloat(getComputedStyle(main).paddingLeft), low = !slim && innerHeight < 780; main.classList.toggle("short", low && w >= 1100); main.classList.toggle("low", low);
  PAD = slim ? 7 : 9; const tiles = {}; let H, pair, key, whole;
  /* the figure stands beside the name, or under it on a phone */
  const lines = (d, cw) => { const [name, fig] = TEXT.get(d); return name + (slim ? 0 : fig * (cw < 170 ? .73 : 1) + 8) <= cw - 2 * PAD ? 1 : 2; }, tall = (n) => PAD + (slim ? n * LINE + BIG : Math.max(n * LINE, BIG));
  if (slim) {
    const gx = 4, cw = (w - 2 * gx) / 3, ch = 142, ph = 306, kh = 128, half = (w - 16) / 2, wh = 118;
    whole = { x: 0, y: 14, w: half, h: wh }; tiles[NONE] = { x: half + 16, y: 14, w: half, h: wh, lines: 1 };
    main.classList.remove("fine"); pair = { x: 0, y: whole.y + wh + 22, w, h: ph * 2 + 18, one: ph, stack: true }; key = { x: 0, y: pair.y + pair.h + 18, w };
    const top = key.y + kh;
    [...IDS].sort((p, r) => PLACE[p][1] - PLACE[r][1] || PLACE[p][0] - PLACE[r][0]).forEach((d, i) => { tiles[d] = { x: (i % 3) * (cw + gx), y: top + Math.floor(i / 3) * ch, w: cw, h: ch - gx, lines: lines(d, cw) }; });
    H = top + 6 * ch;
  } else {
    /* the squares are set out like the city: its empty corner, across the river, holds the two charts; the whole city and what is in no district stand over it, on no ground */
    const gx = 4, cw = (w - 5 * gx) / 6, y0 = low ? 14 : 30, ch = Math.max(98, Math.min(168, innerHeight * .156)), at = (c, r) => ({ x: c * (cw + gx), y: y0 + r * ch, w: cw, h: ch - gx });
    for (const d of IDS) tiles[d] = { ...at(...PLACE[d]), lines: lines(d, cw) };
    whole = at(2, 0); tiles[NONE] = { ...at(3, 0), lines: 1 }; main.classList.toggle("fine", cw < 170);
    if (cw < 170) { const x = 2 * (cw + gx) + 46, half = (5 * (cw + gx) - 14 - x) / 2; Object.assign(whole, { x, w: half - 6 }); Object.assign(tiles[NONE], { x: x + half + 6, w: half - 6 }); }
    const inset = w > 900 ? 26 : 14, drop = low ? 10 : 18, y = y0 + 3 * ch + drop, end = Math.max(innerHeight - (low ? 50 : 64), y + 270); pair = { x: 3 * (cw + gx) + inset, y, w: 3 * cw + 2 * gx - inset, h: end - y }; key = { x: 0, y: y0 + 5 * ch + (low ? 2 : 10), w: 3 * cw + 2 * gx }; H = Math.max(end + 40, key.y + 60); main.style.setProperty("--col", `${cw + gx}px`);
  }
  city.style.height = `${H}px`;
  const text = tall(Math.max(...IDS.map((d) => tiles[d].lines))), k = Math.min(...IDS.map((d) => (tiles[d].h - tall(tiles[d].lines) - 6) / most(d))), kc = (Math.min(...IDS.map((d) => tiles[d].h)) - text - 40) / turn;
  const gap = pair.w > 520 ? 26 : pair.w > 440 ? 22 : 14, pw = pair.stack ? pair.w : (pair.w - gap) / 2, ph = pair.stack ? pair.one : pair.h, headed = low || (!slim && W < 1100) ? 126 : 138;
  const panes = ["a", "b"].map((id, i) => ({ id, x: pair.x + (pair.stack ? 0 : i * (pw + gap)), y: pair.y + (pair.stack ? i * (ph + 18) : 0), w: pw, h: ph, x0: 42, x1: pw - (pw < 205 ? 42 : 84), bare: pw < 205, y0: headed, y1: ph - 44 }));
  return { w, H, slim, tiles, k, kc, text, panes, key, whole };
}

/* ---------- the drawing: one set of numbers, drawn as it moves ---------- */
let cur = null, goal = null, frame = 0;
const mix = (a, b, t) => a + (b - a) * t, ease = (t) => (t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const plain = (d) => V.get(d).map((v) => [has(v.b) ? v.b : NaN, has(v.x) ? v.x : NaN]);
function aim() {
  const P = geo.panes[0], room = P.y1 - P.y0;
  const every = IDS.flatMap((d) => [moved("b", d), moved("x", d)]).filter(has), upAll = Math.max(0, ...every), downAll = Math.max(0, ...every.map((v) => -v));
  const m = now.view === "change" ? 1 : 0;
  return { m, f: now.from - Y0, t: now.to - Y0, k: m ? (room - 48) / (rise + fall) : room / REACH, a: FOOT.get(now.a), b: FOOT.get(now.b), upAll, downAll, vals: { a: plain(now.a), b: plain(now.b) } };
}
function between(A, B, t) {
  const o = {}; for (const c of ["m", "f", "t", "k", "a", "b", "upAll", "downAll"]) o[c] = mix(A[c], B[c], t);
  o.vals = {}; for (const p of ["a", "b"]) o.vals[p] = A.vals[p].map((v, i) => v.map((z, j) => { const e = B.vals[p][i][j]; return z === z && e === e ? mix(z, e, t) : e; })); return o;
}
/** The band between births and deaths. Where deaths pass births it turns over and shows its other face. */
function band(v, x, y) {
  let b = "", d = "", eb = "", ed = ""; const P = (X, Y) => `${X.toFixed(2)},${Y.toFixed(2)}`;
  for (let i = 0; i < v.length; i++) {
    const [p, r] = v[i]; if (p === p) eb += `${i && v[i - 1][0] === v[i - 1][0] ? "L" : "M"}${P(x(i), y(p))}`; if (r === r) ed += `${i && v[i - 1][1] === v[i - 1][1] ? "L" : "M"}${P(x(i), y(r))}`;
    if (i === v.length - 1) break; const [p2, r2] = v[i + 1]; if ([p, r, p2, r2].some((z) => z !== z)) continue;
    const g = p - r, g2 = p2 - r2, A = P(x(i), y(p)), B = P(x(i), y(r)), C = P(x(i + 1), y(p2)), D = P(x(i + 1), y(r2));
    if (g * g2 < 0) { const t = g / (g - g2), M = P(x(i + t), y(p + t * (p2 - p))), one = `M${A}L${M}L${B}Z`, two = `M${C}L${M}L${D}Z`; if (g > 0) { b += one; d += two; } else { d += one; b += two; } }
    else { const quad = `M${A}L${C}L${D}L${B}Z`; if (g + g2 > 0) b += quad; else if (g + g2 < 0) d += quad; }
  }
  return { b, d, eb, ed };
}
const set = (el, o) => { for (const [k, v] of Object.entries(o)) el.setAttribute(k, typeof v === "number" ? v.toFixed(2) : v); };
/** One ribbon or its two bars. A bar is the piece the edge lost or won, taken off the last year at the size it had there. */
function mark(id, parent, big) {
  const clip = s("rect"), c = s("clipPath", { id: `c-${id}` }, clip), e = {}; $("#defs").append(c);
  const g = s("g", { class: "t" }), ribbon = s("g"), inner = s("g", { "clip-path": `url(#c-${id})` });
  if (!big) for (const [n, cls] of [["fb", "far"], ["fx", "far"]]) ribbon.append(e[n] = s("path", { class: cls }));
  ribbon.append(inner); for (const [n, cls] of [["bb", "band b"], ["bx", "band x"], ["early", "early"], ["eb", "edge b"], ["ex", "edge x"], ["lb", "edge b late"], ["lx", "edge x late"]]) inner.append(e[n] = s("path", { class: cls }));
  e.zero = s("line", { class: "zero" }); e.b = s("rect", { class: "bar b" }); e.x = s("rect", { class: "bar x" }); g.append(ribbon, e.zero, e.b, e.x); parent.append(g);
  return { g, big, draw({ v, x, y, f, t, m, zero, slots, bw, left, right, k0, k }) {
    const p = band(v, x, y), pad = big ? 1.5 : .8, X0 = x(0), X1 = x(N - 1);
    const soon = early.has(LAST), firm = soon ? band(v.slice(0, N - 1), x, y) : p, late = soon ? band([v[N - 2], v[N - 1]], (i) => x(N - 2 + i), y) : { eb: "", ed: "" };
    if (!big) { set(e.fb, { d: firm.eb }); set(e.fx, { d: firm.ed }); } set(e.bb, { d: p.b }); set(e.bx, { d: p.d }); set(e.eb, { d: firm.eb }); set(e.ex, { d: firm.ed }); set(e.lb, { d: late.eb }); set(e.lx, { d: late.ed });
    set(clip, { x: x(f) - pad, y: -4000, width: Math.max(0, x(t) - x(f) + 2 * pad), height: 9000 });
    e.early.style.display = soon && t > N - 2 ? "" : "none"; { const [q0, q1] = [v[N - 2], v[N - 1]], ok = [...q0, ...q1].every((z) => z === z); set(e.early, { d: ok ? `M${x(N - 2)},${y(q0[0])}L${X1},${y(q1[0])}L${X1},${y(q1[1])}L${x(N - 2)},${y(q0[1])}Z` : "" }); }
    const o = Math.max(0, 1 - m * 1.8); ribbon.style.opacity = o; ribbon.style.display = o ? "" : "none";
    e.zero.style.opacity = m; set(e.zero, { x1: left, x2: right, y1: zero, y2: zero });
    const val = (j, i) => { const a = Math.floor(i), b = Math.min(N - 1, a + 1); return a === i ? v[a][j] : mix(v[a][j], v[b][j], i - a); };
    ["b", "x"].forEach((c, j) => { const p0 = val(j, f), p1 = val(j, t); if (!m || p0 !== p0 || p1 !== p1) { e[c].style.display = "none"; return; } e[c].style.display = "";
      const d = p1 - p0, y0 = mix(y(p0), zero, m), y1 = mix(y(p1), zero - d * k, m), w = mix(big ? 4 : 2, bw, m), xc = mix(x(t), slots[j], m), hh = Math.abs(y1 - y0); set(e[c], { x: xc - w / 2, y: Math.min(y0, y1) - (hh < 1 ? (1 - hh) / 2 : 0), width: w, height: Math.max(1, hh) }); });
  } };
}
let small = {}, large = {};
/** The foot of every square is zero people, on one scale, so a band that stands higher is a larger count. */
function tileFrame(d, c) { const T = geo.tiles[d], x0 = T.x + PAD, w = T.w - 2 * PAD, foot = T.y + T.h, top = T.y + geo.text + 20, slack = Math.max(0, T.h - geo.text - 40 - (c.upAll + c.downAll) * geo.kc); return { x: (i) => x0 + i / (N - 1) * w, y: (v) => foot - v * geo.k, zero: top + slack * .4 + c.upAll * geo.kc, slots: [x0 + w * .25, x0 + w * .75], bw: w * .42, left: x0, right: x0 + w }; }
function paneFrame(P, c) { const u = P.w; return { x: (i) => P.x + mix(P.x0, P.x1, i / (N - 1)), y: (v) => P.y + P.y1 - (v - c[P.id]) * c.k, zero: P.y + P.y0 + 16 + rise * c.k, slots: [P.x + u * .24, P.x + u * .78], bw: Math.min(96, u * .32), left: P.x, right: P.x + P.w }; }
function paint(c) {
  cur = c; for (const d of IDS) small[d].draw({ v: plain(d), f: c.f, t: c.t, m: c.m, k: geo.kc, ...tileFrame(d, c) });
  for (const P of geo.panes) large[P.id].draw({ v: c.vals[P.id], f: c.f, t: c.t, m: c.m, k: c.k, ...paneFrame(P, c) });
  labels(c);
}
function go(still) {
  cancelAnimationFrame(frame); goal = aim(); city.dataset.moving = "";
  const done = () => { delete city.dataset.moving; labels(goal, true); };
  if (still || !cur || matchMedia("(prefers-reduced-motion: reduce)").matches) { paint(goal); return done(); }
  const A = cur, t0 = performance.now(), step = (t) => { const u = Math.min(1, Math.max(0, (t - t0) / 560)); paint(u < 1 ? between(A, goal, ease(u)) : goal); if (u < 1) frame = requestAnimationFrame(step); else done(); };
  frame = requestAnimationFrame(step);
}

/* ---------- words on the drawing ---------- */
const tiles = {}, pane = {};
function build() {
  for (const d of ALL) {
    if (d !== NONE) small[d] = mark(d, $("#small"), false);
    const nums = { b: h("span", { class: "num b", "aria-hidden": "true" }), x: h("span", { class: "num x", "aria-hidden": "true" }) };
    const nm = h("span", { class: "nm" }, NAME.get(d)), sayIt = h("span", { class: "say" }), see = h("span", { class: "sub see" }), put = h("span", { class: "put", "aria-hidden": "true" });
    const el = h("button", { type: "button", class: d === NONE ? "tile over" : "tile", id: `t-${d}`, onclick: () => press(d) }, nm, sayIt, put, see);
    tiles[d] = { el, sayIt, see, put, nums }; $("#tiles").append(el, ...(d === NONE ? [] : [nums.b, nums.x]));
  }
  for (const id of ["a", "b"]) {
    large[id] = mark(`pane-${id}`, $("#large"), true); const own = id === "a";
    const e = { led: h("p", { class: "led" }), hair: h("i", { class: "hair", hidden: true }), ticks: [0, 1].map(() => h("span", { class: "tick" })), line: h("i", { class: "base" }), y0: h("span", { class: "end from" }), y1: h("span", { class: "end to" }), base: h("i", { class: "base" }), e0: h("span", { class: "end from quiet" }, Y0), e1: h("span", { class: "end to quiet" }, LAST), drag: h("div", { class: "drag" }), vals: {}, grips: {} };
    for (const c of ["b0", "x0", "b1", "x1", "bc", "xc"]) e.vals[c] = h("span", { class: `val ${c[0]}${c[1] === "0" ? " left" : c[1] === "c" ? " mid" : ""}` });
    if (own) for (const g of ["from", "to"]) e.grips[g] = h("button", { type: "button", class: `grip ${g}`, id: `grip-${g}`, role: "slider", "aria-label": g === "from" ? "First year" : "Last year" }, h("i"), h("span"));
    e.el = h("section", { class: "pane", id: `pane-${id}` }, e.line, e.base, e.led, ...e.ticks, e.drag, e.e0, e.e1, ...(own ? [] : [e.y0, e.y1]), e.hair, ...Object.values(e.vals), ...Object.values(e.grips)); pane[id] = e; $("#pair").append(e.el);
    wire(id, e);
  }

  $("#tiles").append(pane.floor = h("span", { class: "rod floor", "aria-hidden": "true" }, h("i"), h("span")), pane.y0 = h("span", { class: "end small" }), pane.y1 = h("span", { class: "end small" }));
  $("#early") ?? $("#defs").append(s("pattern", { id: "early", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0,0V5" })));
}
const place = (el, x, y, w, hh) => { el.style.left = `${x.toFixed(1)}px`; el.style.top = `${y.toFixed(1)}px`; if (w !== undefined) el.style.width = `${w.toFixed(1)}px`; if (hh !== undefined) el.style.height = `${hh.toFixed(1)}px`; };
/** Two labels at one end stand at their edges, and part when the edges are close. */
const year = (el, y) => el.replaceChildren(String(y), ...(early.has(y) ? [h("small", {}, " preliminary")] : []));
/** The figures of the first year stand over the upper edge and under the lower one, clear of the two years after it. */
function edge(P, c, Yy, k) {
  const i = Math.round(c.f), ys = c.vals[P.id].slice(i, Math.min(N, i + 4)).map((r) => r.map(Yy)), get = (j) => ys.map((r) => r[j]).filter((y) => y === y), j = k === "b" ? 0 : 1, first = ys[0], over = !(first[j] > first[1 - j]) && !(j && first[0] === first[1]), all = get(0).concat(get(1));
  const top = Math.min(...all) - 11, low = Math.max(...all) + 12; return over ? top : low;
}
const part = (a, b, least) => { const d = Math.abs(a - b); if (d >= least) return [a, b]; const m = (a + b) / 2, up = a <= b ? -1 : 1; return [m + up * least / 2, m - up * least / 2]; };
function labels(c, rest = false) {
  for (const P of geo.panes) {
    const e = pane[P.id], F = paneFrame(P, c), X = (i) => F.x(i) - P.x, Yy = (v) => F.y(v) - P.y, m = c.m > .5;
    const xs = [X(c.f), X(c.t)], own = P.id === "a", said = [c.f, c.t].map((i) => Y0 + Math.round(i));   // while it moves, a handle names the year it stands on
    if (own) for (const [i, g] of ["from", "to"].entries()) { place(e.grips[g], xs[i], P.h - 40); year(e.grips[g].lastChild, said[i]); }
    else for (const [i, el] of [e.y0, e.y1].entries()) { place(el, xs[i], P.h - 23); year(el, said[i]); }
    place(e.e0, X(0), P.h - 23); place(e.e1, X(N - 1), P.h - 23); e.e0.hidden = xs[0] - X(0) < 38; e.e1.hidden = X(N - 1) - xs[1] < 38;
    /* the round figures its height is read from; they hold still, and only name another thousand */
    for (const [i, el] of e.ticks.entries()) { el.hidden = m; el.textContent = num(FOOT.get(now[P.id]) + i * 1000); place(el, 0, P.y1 - (c.m > .5 ? 0 : i * 1000 * goal.k) - 17); } e.line.hidden = m; place(e.line, 0, P.y1 - 1000 * goal.k, P.x1);
    for (const [i, tag, dx] of [[c.f, "0", 0], [c.t, "1", 8]]) {
      const r = c.vals[P.id][Math.round(i)], said = goal.vals[P.id][Math.round(i)], [yb, yx] = r[0] !== r[0] || r[1] !== r[1] ? [r[0] === r[0] ? Yy(r[0]) : Yy(r[1]) + 16, r[1] === r[1] ? Yy(r[1]) : Yy(r[0]) + 16] : r[0] >= r[1] ? part(Yy(r[0]), Yy(r[1]), 15) : [...part(Yy(r[1]), Yy(r[0]), 15)].reverse();
      for (const [k, v, y] of [["b", said[0], yb], ["x", said[1], yx]]) { const el = e.vals[k + tag]; const lost = v !== v, why = lost ? at(now[P.id], Y0 + Math.round(i))[k] : null; el.hidden = m || (lost && r[0] !== r[0] && r[1] !== r[1] && k === "x"); if (el.hidden) el.textContent = ""; else { el.textContent = lost ? why.word ?? "" : tag === "0" || P.bare ? num(v) : `${num(v)} ${word(k, v)}`; place(el, X(i) + dx, (tag === "0" ? edge(P, c, Yy, k) : y === y ? y : P.y0 + 20) - 8); } }
    }
    for (const [j, k] of ["b", "x"].entries()) { const el = e.vals[`${k}c`], v = moved(k, now[P.id]); el.hidden = !(rest && now.view === "change"); if (el.hidden) el.textContent = ""; else { el.classList.toggle("bare", P.w < 235); el.textContent = P.w < 235 && has(v) ? `${signed(v)} ${word(k, v)}` : move(k, v); const len = has(v) ? v * c.k : 0; place(el, F.slots[j] - P.x, F.zero - P.y - (len >= 0 ? len + 21 : len - 2)); } }
  }
  { const d = "upper-north", T = geo.tiles[d], F = tileFrame(d, c), at = Math.min(T.y + T.h - 17, Math.max(...plain(d).flat().filter((v) => v === v).map(F.y)) + 6), off = c.m > .15; // the years, once, under a ribbon
    const said = [c.f, c.t].map((i) => Y0 + Math.round(i)), near = F.x(c.t) - F.x(c.f) < 42, hold = (x, half) => Math.min(Math.max(x, T.x + half + 7), T.x + T.w - half - 7);
    pane.y0.hidden = off; pane.y1.hidden = off || near; pane.y0.textContent = near ? said.join("–") : said[0]; pane.y1.textContent = said[1]; place(pane.y0, near ? hold((F.x(c.f) + F.x(c.t)) / 2, 34) : hold(F.x(c.f), 16), at); place(pane.y1, hold(F.x(c.t), 16), at); }
  pane.floor.hidden = c.m > .15;
  for (const d of IDS) { const t = tiles[d], F = tileFrame(d, c); for (const [j, k] of ["b", "x"].entries()) { const el = t.nums[k], v = moved(k, d); el.hidden = !(rest && now.view === "change"); el.style.opacity = isLit(d) ? 1 : .25; if (el.hidden) el.textContent = ""; else { el.textContent = has(v) ? signed(v) : v.word; const len = has(v) ? v * geo.kc : 0; place(el, F.slots[j], F.zero - (len >= 0 ? len + 17 : len - 3)); } } }
}
function layout() {
  geo = measure(); set($("#art"), { viewBox: `0 0 ${geo.w} ${geo.H}` });
  for (const d of ALL) { const T = geo.tiles[d]; place(tiles[d].el, T.x, T.y, T.w, T.h); }
  for (const P of geo.panes) { const e = pane[P.id]; place(e.el, P.x, P.y, P.w, P.h); place(e.base, 0, P.y1, P.x1); place(e.led, 0, P.y0 - 29, P.w); place(e.drag, 0, P.y0 - 10, P.w, P.y1 - P.y0 + 10); }
  for (const P of geo.panes) place($(`#card-${P.id}`), P.x, P.y, P.w); place($("#card-all"), geo.whole.x, geo.whole.y, geo.whole.w);
  { const T = geo.tiles["lower-south"]; rod(pane.floor, geo.k, 38, (v) => `0 to ${num(v)} people`); place(pane.floor, T.x + PAD, T.y + T.h - parseFloat(pane.floor.firstChild.style.height), T.w - 2 * PAD); }
  for (const d of IDS) { const T = geo.tiles[d]; tiles[d].el.classList.toggle("tall", most(d) * geo.k > T.h - geo.text - LINE - 2); }
  $("#pair").style.cssText = "left:0;top:0"; place($("#key"), geo.key.x, geo.key.y, geo.key.w);
}
/** The largest round number of people whose length still fits. */
const nice = (k, most) => [2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1].find((v) => v * k <= most) ?? 1;
const rod = (el, k, most, say) => { const v = nice(k, most); el.firstChild.style.height = `${(v * k).toFixed(1)}px`; el.lastChild.textContent = say ? say(v) : `${num(v)} ${v === 1 ? "person" : "people"}`; };

/* ---------- touching the drawing ---------- */
const NOTE = (d, y) => { const v = at(d, y); return `${when(y)}: ${has(v.b) ? num(v.b) : v.b.word} births, ${has(v.x) ? num(v.x) : v.x.word} deaths`; };
function ledLine(id, y) {
  const e = pane[id], d = now[id], P = geo.panes.find((p) => p.id === id);
  if (y !== undefined) { const v = at(d, y); e.led.replaceChildren(h("b", {}, y), early.has(y) ? " preliminary " : " ", h("span", { class: "of-b" }, `${has(v.b) ? num(v.b) : v.b.word} births`), ", ", h("span", { class: "of-d" }, `${has(v.x) ? num(v.x) : v.x.word} deaths`)); e.hair.hidden = now.view !== "years"; place(e.hair, mix(P.x0, P.x1, (y - Y0) / (N - 1)), P.y0 - 10, undefined, P.y1 - P.y0 + 10); return; }
  const n = led(d).length, all = known(d).length; e.hair.hidden = true;
  e.led.replaceChildren(h("button", { type: "button", class: "more", id: `led-${id}`, onclick: () => state.set({ list: `years:${d}${n ? ":x" : ""}`, row: "" }) }, "More deaths in ", h("b", {}, `${n} of ${all}`), " years"));
}
function wire(id, e) {
  let held = null, off = 0; const yearAt = (ev) => { const P = geo.panes.find((p) => p.id === id), x = ev.clientX - off - e.el.getBoundingClientRect().left; return Math.max(Y0, Math.min(LAST, Y0 + Math.round((x - P.x0) / (P.x1 - P.x0) * (N - 1)))); };
  const pull = (g, y, replace) => { quick = !!held || Math.abs(y - now[g]) < 2; const to = g === "from" ? Math.min(y, now.to - 1) : Math.max(y, now.from + 1); if (to !== now[g]) state.set({ [g]: to }, { replace }); quick = false; };
  for (const [g, el] of Object.entries(e.grips)) {
    let first = true;
    el.addEventListener("pointerdown", (ev) => { held = g; first = true; { const P = geo.panes.find((p) => p.id === id); off = ev.clientX - e.el.getBoundingClientRect().left - mix(P.x0, P.x1, (now[g] - Y0) / (N - 1)); } el.setPointerCapture(ev.pointerId); ev.preventDefault(); el.focus({ preventScroll: true }); });
    el.addEventListener("pointermove", (ev) => { if (held !== g) return; const was = now[g]; pull(g, yearAt(ev), !first); if (now[g] !== was) first = false; });
    for (const x of ["pointerup", "pointercancel"]) el.addEventListener(x, () => { held = null; off = 0; });
    el.addEventListener("keydown", (ev) => { const y = { ArrowRight: now[g] + 1, ArrowUp: now[g] + 1, ArrowLeft: now[g] - 1, ArrowDown: now[g] - 1, PageUp: now[g] + 5, PageDown: now[g] - 5, Home: Y0, End: LAST }[ev.key]; if (y === undefined) return; ev.preventDefault(); pull(g, Math.max(Y0, Math.min(LAST, y)), false); });
  }
  e.drag.addEventListener("pointermove", (ev) => { if (now.view === "years") ledLine(id, yearAt(ev)); });
  e.drag.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") ledLine(id); });
  e.drag.addEventListener("click", (ev) => { const y = yearAt(ev); if (ev.pointerType === "touch") return ledLine(id, y); state.set({ list: `years:${now[id]}`, row: `${now[id]}-${y}` }); });
}
/** A place already compared opens its years; any other takes the second place. */
function press(d) {
  if (d === now.a || d === now.b || d === NONE) return state.set({ list: `years:${d}`, row: "" });
  state.set({ b: d, ...(now.list.startsWith("years:") ? { list: `years:${d}`, row: "" } : {}) });
  if (geo.slim) { const r = pane.b.el.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) scrollBy({ top: r.top - 12, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" }); }
}

/* ---------- the answer ---------- */
const other = (x) => (x === "a" ? "b" : "a");
function pickPlace(by, x) {
  const rows = IDS.map((d) => ({ d, el: h("button", { type: "button", class: "k-row", "aria-pressed": String(d === now[x]), onclick: () => { closeSheet(true); if (d !== now[x]) state.set(d === now[other(x)] ? { a: now.b, b: now.a } : { [x]: d }); } }, h("span", {}, NAME.get(d)), h("span", {}, leadText(gapOf(d, now.to)))) }));
  const line = find({ placeholder: "Find a district", "aria-label": "Find a planning district", oninput: () => { const t = line.input.value.trim().toLowerCase().split(/\s+/); const hit = (r) => t.every((w) => NAME.get(r.d).toLowerCase().includes(w)), start = (r) => NAME.get(r.d).toLowerCase().startsWith(t.join(" ")); for (const r of rows) r.el.hidden = !hit(r); box.append(...[...rows].sort((p, r) => start(r) - start(p)).map((r) => r.el)); none.hidden = rows.some((r) => !r.el.hidden); box.append(none); } });
  const none = h("p", { class: "pick-none", hidden: true, style: { padding: "10px 20px" } }, "No district by that name"), box = h("div", { class: "pick", role: "group", "aria-label": `Planning district, ${when(now.to)}` }, rows.map((r) => r.el), none);
  openSheet(by, h("div", {}, line.el, box), { focus: innerWidth < 700 ? undefined : line.input });
}
function pickYear(by, g) {
  let typed = "", last = 0;
  const box = h("div", { class: "pick", onkeydown: (e) => { if (!/^\d$/.test(e.key) || e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); typed = e.timeStamp - last > 1500 ? e.key : (typed + e.key).slice(-4); last = e.timeStamp; const open = [...box.querySelectorAll(".k-row:not(:disabled)")], y = (el) => el.dataset.y; (open.find((el) => y(el).startsWith(typed)) ?? open.find((el) => y(el).endsWith(typed)))?.focus(); } },
    YEARS.map((y) => h("button", { type: "button", class: "k-row", "data-y": y, "aria-pressed": String(now[g] === y), disabled: g === "from" ? y >= now.to : y <= now.from, onclick: () => { closeSheet(true); state.set({ [g]: y }); } }, h("span", {}, y), h("span", {}, early.has(y) ? "preliminary" : ""))));
  openSheet(by, box);
}
function answer() {
  const below = IDS.filter(id => gapOf(id, now.to) < 0);
  const citywide = at(CITY, now.to), unplaced = at(NONE, now.to);
  const row = document.getElementById("reading");
  row.replaceChildren(h("b", {}, `${when(now.to)} · More deaths than births in ${below.length} of ${IDS.length} districts`),
    h("p", {}, ...below.flatMap((id, index) => [index ? " · " : "", h("button", { type: "button", onclick: () => press(id) },
      `${NAME.get(id)} (${signed(gapOf(id, now.to))})`)])),
    h("p", {}, `Philadelphia recorded ${num(citywide.b)} births and ${num(citywide.x)} deaths.`,
      has(unplaced.b) && has(unplaced.x) ? ` These include ${num(unplaced.b)} births and ${num(unplaced.x)} deaths with no district assigned.` : ""));

  const keep = document.activeElement?.id, w = (id, text, f) => h("button", { type: "button", class: "k-word", id, onclick: (e) => f(e.currentTarget) }, text);
  const tone = (g) => (has(g) && g ? (g > 0 ? "of-b" : "of-d") : ""), soon = early.has(now.to) ? h("span", { class: "sr-only" }, " preliminary") : null;
  const cell = (id, g, y, more, open) => h("button", { type: "button", class: "cell", id, onclick: open }, said(g, tone(g), `${leadText(g)} in ${when(y)}${more}`));
  const yearCells = (x, d) => ["from", "to"].map((g) => cell(`cell-${x}-${g}`, gapOf(d, now[g]), now[g], "", () => state.set({ list: `years:${d}`, row: `${d}-${now[g]}` }))), turned = (d) => [["b", "of-b"], ["x", "of-d"]].map(([k, c]) => h("span", { class: `turned ${k}` }, said(moved(k, d), c, move(k, moved(k, d)))));
  /* each district's figures stand over its own chart; the years are chosen once, over the first */
  const one = (x) => { const d = now[x], own = x === "a"; return h("div", { class: "card", id: `card-${x}` }, h("h2", {}, w(`who-${x}`, NAME.get(d), (el) => pickPlace(el, x))),
    h("div", { class: "row over" }, h("span", {}, "Births minus deaths"), h("span", {}, "Change")),
    h("div", { class: "row head" }, h("span", {}, own ? w("year-from", now.from, (el) => pickYear(el, "from")) : now.from), h("span", {}, own ? w("year-to", now.to, (el) => pickYear(el, "to")) : now.to, soon?.cloneNode(true)), h("span", { class: "of-b" }, "Births"), h("span", { class: "of-d" }, "Deaths")),
    h("div", { class: "row", id: `row-${x}` }, yearCells(x, d), turned(d))); };
  const [first, last] = yearCells("all", CITY), [births, deaths] = turned(CITY);
  $("#answer").replaceChildren(h("div", { class: "card whole", id: "card-all" }, h("dl", { id: "row-all" }, [["Philadelphia", last, "who"], ["Births minus deaths", String(now.to)], [`In ${now.from}`, first], ["Change in births", births], ["Change in deaths", deaths]].map(([t, v, c]) => h("div", { class: c }, h("dt", {}, t), h("dd", {}, v))))), one("a"), one("b"));
  if (keep && !document.activeElement?.id) document.getElementById(keep)?.focus({ preventScroll: true });
}
function views() {
  const box = $("#views"), pic = { years: s("svg", { viewBox: "0 0 26 18", "aria-hidden": "true" }, s("path", { class: "band b", d: "M0,2L15,9L0,14Z" }), s("path", { class: "band x", d: "M15,9L26,4V13Z" })), change: s("svg", { viewBox: "0 0 26 18", "aria-hidden": "true" }, s("rect", { class: "bar b", x: 4, y: 5, width: 7, height: 12 }), s("rect", { class: "bar x", x: 15, y: 1, width: 7, height: 4 }), s("path", { class: "zero", d: "M0,5H26" })) };
  box.replaceChildren(...[["years", "Year by year"], ["change", "Change"]].map(([id, t]) => h("button", { type: "button", class: "view", id: `view-${id}`, "aria-pressed": "false", onclick: () => now.view !== id && state.set({ view: id, lit: "" }) }, pic[id], h("span", {}, t))));
}
function keyBox() {
  const keep = document.activeElement?.id, chg = now.view === "change", kinds = Object.keys(LIT).filter((k) => LIT[k][2] === now.view), bar = h("span", { class: "rod" }, h("i"), h("span"));
  const n = (k) => IDS.filter(LIT[k][1]).length, meet = () => s("svg", { viewBox: "0 0 16 12", width: 16, height: 12, "aria-hidden": "true" }, s("path", { class: "edge b", d: "M0,1L9,6H16" }), s("path", { class: "edge x", d: "M0,11L9,6" }));
  $("#key").replaceChildren(...[h("h2", {}, chg ? `Change, ${now.from} to ${now.to}` : `Births minus deaths, ${now.to}`), ...(!chg && early.has(now.to) ? [h("span", { class: "zeroes" }, s("svg", { viewBox: "0 0 14 10", width: 14, height: 10, "aria-hidden": "true" }, s("rect", { class: "band b", width: 14, height: 10 }), s("rect", { class: "early", width: 14, height: 10 }), s("path", { class: "edge b late", d: "M0,1H14" })), "preliminary")] : []), ...kinds.map((k) => h("button", { type: "button", class: "kit", id: `lit-${k}`, "aria-pressed": String(now.lit === k), disabled: !n(k), onclick: () => state.set({ lit: now.lit === k ? "" : k }) }, k === "e" ? meet() : h("i", { class: k }), h("span", { class: "w" }, LIT[k][0]), h("span", { class: "n" }, `${n(k)} of ${IDS.length}`))),
    ...[WITHHELD, UNREPORTED].flatMap((w) => { const c = IDS.filter((d) => (chg ? [moved("b", d), moved("x", d)] : [gapOf(d, now.to)]).some((v) => v === w)).length; return c ? [h("span", { class: "zeroes" }, `${w.word} `, h("b", {}, `${c} of ${IDS.length}`))] : []; }), ...(chg ? [h("div", { class: "zeroes" }, h("i"), `${now.from} level`)] : []), now.lit ? h("button", { type: "button", class: "ev-act", id: "lit-list", onclick: () => state.set({ list: "districts", row: "" }) }, `List ${n(now.lit) === 1 ? "this district" : `these ${n(now.lit)}`}`) : chg ? bar : null].filter(Boolean));
  if (chg && !now.lit) rod(bar, geo.kc, 20); if (keep && !document.activeElement?.id) document.getElementById(keep)?.focus({ preventScroll: true });
}

/* ---------- lists ---------- */
const SOURCES = (city = false) => SRC.filter((r) => /citywide/.test(r.id) === city).map((r) => [/citywide/.test(r.id) ? "Births and deaths citywide, City of Philadelphia" : /Births/.test(r.title) ? "Births, City of Philadelphia" : "Deaths, City of Philadelphia", r.source_url]);
const yearTable = (d) => h("table", { class: "yrs" }, h("thead", {}, h("tr", {}, ["Year", "Births", "Deaths", "Difference"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, YEARS.map((y) => { const v = at(d, y), g = gapOf(d, y), f = (z) => (has(z) ? num(z) : z.word); return h("tr", { class: y === now.from || y === now.to ? "in" : null }, h("th", { scope: "row" }, early.has(y) ? `${y} preliminary` : y), h("td", {}, f(v.b)), h("td", {}, f(v.x)), h("td", {}, has(g) ? signed(g) : g.word)); })));
const DCOLS = [
  { id: "name", head: "District", value: (r) => r.name },
  { id: "gt", get head() { return `Births minus deaths, ${now.to}`; }, unit: "", decimals: 0, value: (r) => r.gt, means: "births minus deaths; below zero, more people died than were born" },
  { id: "db", head: "Change in births", unit: "", decimals: 0, value: (r) => r.db, means: "births in the last year minus births in the first year" },
  { id: "dx", head: "Change in deaths", unit: "", decimals: 0, value: (r) => r.dx, means: "deaths in the last year minus deaths in the first year" },
  { id: "gf", get head() { return `Births minus deaths, ${now.from}`; }, unit: "", decimals: 0, value: (r) => r.gf, means: "births minus deaths" },
  { id: "bt", get head() { return `Births, ${now.to}`; }, unit: ["birth", "births"], decimals: 0, value: (r) => r.bt }, { id: "xt", get head() { return `Deaths, ${now.to}`; }, unit: ["death", "deaths"], decimals: 0, value: (r) => r.xt },
  { id: "bf", get head() { return `Births, ${now.from}`; }, unit: ["birth", "births"], decimals: 0, value: (r) => r.bf }, { id: "xf", get head() { return `Deaths, ${now.from}`; }, unit: ["death", "deaths"], decimals: 0, value: (r) => r.xf },
  { id: "led", head: "Years with more deaths", unit: ["year", "years"], decimals: 0, value: (r) => r.led },
];
const YCOLS = [
  { id: "name", head: "Year", value: (r) => r.name, order: ["earliest first", "latest first"] }, { id: "b", head: "Births", unit: ["birth", "births"], decimals: 0, value: (r) => r.b }, { id: "x", head: "Deaths", unit: ["death", "deaths"], decimals: 0, value: (r) => r.x },
  { id: "g", head: "Births minus deaths", unit: "", decimals: 0, value: (r) => r.g, means: "births minus deaths" }, { id: "s", head: "Status", value: (r) => r.s, record: true },
];
const drow = (d) => ({ id: d, name: NAME.get(d), gt: gapOf(d, now.to), gf: gapOf(d, now.from), db: moved("b", d), dx: moved("x", d), bt: at(d, now.to).b, xt: at(d, now.to).x, bf: at(d, now.from).b, xf: at(d, now.from).x, led: led(d).length });
/** What stands behind a figure of the whole city: its districts, and what they leave over. */
const partsOf = (d, y) => { const f = (z, k) => (has(z) ? `${num(z)} ${word(k, z)}` : z.word), two = (e) => { const v = at(e, y); return `${f(v.b, "b")}, ${f(v.x, "x")}`; }, sum = (k) => (IDS.every((e) => has(at(e, y)[k])) ? IDS.reduce((n, e) => n + at(e, y)[k], 0) : UNREPORTED); return d === CITY || d === NONE ? [["All Philadelphia", two(CITY)], [`${IDS.length} districts`, `${f(sum("b"), "b")}, ${f(sum("x"), "x")}`], ["No district", two(NONE)]] : []; };
const yrow = (d, y, both) => ({ id: `${d}-${y}`, d, y, name: both ? `${NAME.get(d)}, ${y}` : String(y), b: at(d, y).b, x: at(d, y).x, g: gapOf(d, y), s: early.has(y) ? "Preliminary" : "Final" });
let syncing = false;
function lists() {
  const light = (id) => { for (const d of ALL) tiles[d].el.classList.toggle("point", d === id); };
  table = list({ name: "Districts", things: ["district", "districts"], columns: DCOLS, sort: ["gt", "up"], needs: 860, record: (r) => ({ links: SOURCES(), more: yearTable(r.id) }), where: (id) => tiles[id]?.el, onpoint: light, onchoose: (id) => { if (syncing) return; const d = id ?? ""; state.set({ row: d, ...(d && d !== now.a && d !== now.b ? { b: d } : {}) }); } });
  years = list({ name: "Years", things: ["year", "years"], columns: YCOLS, sort: ["name", "down"], needs: 860, where: (id) => { const d = String(id).slice(0, -5); return d === now.a ? pane.a.el : d === now.b ? pane.b.el : d === CITY ? $("#row-all") : tiles[d]?.el; }, record: (r) => ({ facts: [...(r.d === CITY || r.d === NONE ? partsOf(r.d, r.y) : [["District", NAME.get(r.d)]]), ["Status", r.s]], links: r.d === NONE ? [...SOURCES(true), ...SOURCES()] : SOURCES(r.d === CITY) }), onpoint: (id) => { for (const p of ["a", "b"]) ledLine(p, id && id.startsWith(now[p]) && id.slice(0, -5) === now[p] ? Number(id.slice(-4)) : undefined); }, onchoose: (id) => { if (!syncing) state.set({ row: id ?? "" }); } });
  table.onopen = (is) => { if (!syncing && (is || now.list === "districts")) state.set({ list: is ? "districts" : "", row: "" }, { replace: true }); };
  years.onopen = (is) => { if (!syncing && (is || now.list.startsWith("years"))) state.set({ list: is ? `years:${now.a}` : "", row: "" }, { replace: true }); };
}
function follow() {
  syncing = true;
  const [kind, d, part] = now.list.split(":"), T = kind === "districts" ? table : kind === "years" ? years : null;
  for (const o of [table, years]) if (o !== T && o.isOpen) o.close();
  if (T) {
    if (T === table) { const rows = IDS.filter(isLit).map(drow); table.set({ columns: DCOLS, rows, total: now.lit ? IDS.length : null, only: now.lit ? { says: `${LIT[now.lit][0]}, ${now.view === "change" ? `${now.from} to ${now.to}` : now.to}`, clear: () => state.set({ lit: "" }) } : null }); }
    else { const all = d ? YEARS.map((y) => yrow(d, y)) : IDS.flatMap((e) => YEARS.map((y) => yrow(e, y, true))), rows = part === "x" ? all.filter((r) => r.g < 0 && r.y >= now.from && r.y <= now.to) : all; years.set({ columns: YCOLS, rows, total: part === "x" ? range().filter((y) => has(gapOf(d, y))).length : null, only: d ? { says: `${NAME.get(d)}${part === "x" ? `, more deaths than births, ${now.from} to ${now.to}` : ""}`, clear: () => state.set({ list: part ? `years:${d}` : "years", row: "" }) } : null }); }
    if (!T.isOpen) T.open(acts.list, { quiet: !started }); T.choose(now.row || null);
  }
  syncing = false;
}

/* ---------- source and download ---------- */
/** The sentence to cite: the two districts, the whole, and the districts the key has picked out. */
function cite() {
  const { from: f, to: t } = now, fig = (v) => (has(v) ? num(v) : v.word);
  const say = (name, g0, g1, b, x) => `${name}: ${leadText(g0)} in ${f}, ${leadText(g1)} in ${t}; ${move("b", b)} and ${move("x", x)}`;
  const one = (d) => { const p = at(d, f), q = at(d, t); return `${say(NAME.get(d), gapOf(d, f), gapOf(d, t), moved("b", d), moved("x", d))} (births ${fig(p.b)} to ${fig(q.b)}, deaths ${fig(p.x)} to ${fig(q.x)}), with more deaths than births in ${led(d).length} of ${known(d).length} years.`; };
  const n = now.lit ? IDS.filter(LIT[now.lit][1]).length : 0, lit = !now.lit ? "" : `${LIT[now.lit][0]}${now.lit === "e" ? " numbers of births and deaths" : now.lit.length > 1 ? "" : now.lit === "b" ? " than deaths" : " than births"}, ${now.view === "change" ? `${f} to ${t}` : t}: ${n} of ${IDS.length} districts.`;
  return [`Births to and deaths of Philadelphia residents, by planning district, ${f} and ${t}.`, one(now.a), one(now.b), `${say("Philadelphia, the City’s own totals", gapOf(CITY, f), gapOf(CITY, t), moved("b", CITY), moved("x", CITY))} (births ${fig(at(CITY, f).b)} to ${fig(at(CITY, t).b)}, deaths ${fig(at(CITY, f).x)} to ${fig(at(CITY, t).x)}).`, `Of these, in no district: ${[f, t].map((y) => `${fig(at(NONE, y).b)} births and ${fig(at(NONE, y).x)} deaths in ${y}`).join(", ")}.`, lit, early.has(t) ? `${t} is preliminary.` : "", "Counts, not rates; people who move in or out are not counted.", "City of Philadelphia, vital statistics, births and deaths by planning district and citywide."].filter(Boolean).join(" ");
}
const DEFS = ["Births: live births to Philadelphia residents in the calendar year, by planning district", "Deaths: deaths of Philadelphia residents from all causes in the calendar year, by planning district", "Counts, not rates: they do not allow for how many people live in a district or how old they are", "People moving in or out are not counted", "Philadelphia: the City's own citywide total, not a sum of districts", "No district: the citywide total less the 18 districts"];
const kindOf = (r) => (/citywide/.test(r.id) ? "Citywide births and deaths" : /Births/.test(r.title) ? "Births by district" : "Deaths by district");
const source = () => ({ cite: cite(), from: SRC.map((r) => [link(kindOf(r), r.source_url), `, ${r.publisher.replace(/ \(.*/, "")}, ${Y0} to ${LAST}, updated October 1, 2026`]), counted: ["Live births to Philadelphia residents, and deaths of residents from all causes, by calendar year. Counts, not rates. People who move are not counted.", "2025 is preliminary. Philadelphia is the City’s own total. No district is that total less the 18 districts."], credit: `${SRC.find((r) => /mortality/.test(r.id)).notice} The birth and death data were supplied by the Bureau of Health Statistics and Research, Pennsylvania Department of Health, which disclaims responsibility for any analyses, interpretations or conclusions.` });
function save() {
  const base = { dates: `Calendar years ${now.from} and ${now.to}${early.has(now.to) ? " (2025 is preliminary)" : ""}`, source: ["City of Philadelphia, Vital Statistics, Natality and Mortality", ...new Set(SRC.map((r) => r.source_url))], definitions: DEFS }, choices = { Compared: `${NAME.get(now.a)} and ${NAME.get(now.b)}`, Years: `${now.from} to ${now.to}`, Address: location.href };
  if (years.isOpen) return download({ ...base, dates: `Calendar years ${Y0} to ${LAST}; 2025 is preliminary`, file: "philadelphia-births-deaths-by-year", what: "Births and deaths by planning district and year", choices, shown: years.says, columns: [{ id: "dn", head: "Place", value: (r) => NAME.get(r.d) }, { id: "yr", head: "Year", value: (r) => String(r.y) }, ...YCOLS.slice(1)], rows: years.rows });
  download({ ...base, file: "philadelphia-births-deaths-by-district", what: "Births and deaths by planning district, two years compared", choices, shown: table.isOpen ? table.says : "18 planning districts, the births and deaths in no district, and Philadelphia", columns: table.isOpen ? DCOLS : [{ ...DCOLS[0], head: "Place" }, { id: "kind", head: "Kind", value: (r) => (r.id === CITY ? "City’s own total" : r.id === NONE ? "total less the 18 districts" : "planning district") }, ...DCOLS.slice(1)], rows: table.isOpen ? table.rows : [...IDS, NONE, CITY].map(drow) });
}

/* ---------- follow the choices ---------- */
function render(still = false) {
  now = state.value; answer(); layout();
  for (const v of ["years", "change"]) $(`#view-${v}`).setAttribute("aria-pressed", String(now.view === v));
  keyBox();
  for (const d of ALL) {
    const t = tiles[d], g = gapOf(d, now.to), on = d === now.a || d === now.b, v = at(d, now.to), lit = d === NONE || isLit(d);
    t.el.classList.toggle("on", on); t.el.classList.toggle("dim", !lit); small[d]?.g.classList.toggle("dim", !lit);
    if (d !== NONE) { const n = now.view === "years" && lit && has(g) ? g : 0; t.el.style.setProperty("--g", n ? `color-mix(in oklab, var(--${n > 0 ? "births" : "deaths"}) ${(7 + 11 * Math.min(1, Math.abs(n) / 700)).toFixed(1)}%, var(--land))` : "var(--land)"); }
    t.sayIt.textContent = now.view === "years" || d === NONE ? net(g) : ""; t.sayIt.className = `say${has(g) && g ? (g > 0 ? " of-b" : " of-d") : ""}`; t.see.replaceChildren(h("span", { class: "of-b" }, `${has(v.b) ? num(v.b) : v.b.word} births`), h("span", { class: "comma" }, ", "), h("span", { class: "of-d" }, `${has(v.x) ? num(v.x) : v.x.word} deaths`));
    if (d === NONE) t.see.append(...[[`In ${now.from}`, gapOf(d, now.from), 0], ["Change in births", moved("b", d), "of-b"], ["Change in deaths", moved("x", d), "of-d"]].map(([w, z, c]) => h("span", { class: "part" }, h("span", {}, w), h("span", { class: c || (z < 0 ? "of-d" : z > 0 ? "of-b" : "") }, net(z)))));
    t.put.textContent = d === NONE ? "" : on ? "Years" : "Compare"; t.el.setAttribute("aria-pressed", String(on));
    t.el.setAttribute("aria-label", `${NAME.get(d)}, ${now.view === "change" ? `${now.from} to ${now.to}: ${move("b", moved("b", d))}, ${move("x", moved("x", d))}` : NOTE(d, now.to)}. ${on || d === NONE ? "List its years" : `Compare with ${NAME.get(now.a)}`}`);
  }
  for (const id of ["a", "b"]) { pane[id].el.setAttribute("aria-label", NAME.get(now[id])); ledLine(id); for (const g of ["from", "to"]) { const el = pane[id].grips[g]; if (el) for (const [k, v] of [["valuemin", Y0], ["valuemax", LAST], ["valuenow", now[g]], ["valuetext", when(now[g])]]) el.setAttribute(`aria-${k}`, v); } }
  go(still); $("#large").dataset.people = Math.round((geo.panes[0].y1 - geo.panes[0].y0) / goal.k);
  acts?.changed(!state.isDefault());
}
const speak = () => announce(["a", "b"].map((x) => `${NAME.get(now[x])}: ${leadText(gapOf(now[x], now.from))} in ${now.from}, ${leadText(gapOf(now[x], now.to))} in ${when(now.to)}; ${move("b", moved("b", now[x]))}, ${move("x", moved("x", now[x]))}.`).join(" "));
try {
  const [vals, hid, names, src] = await Promise.all([q("values"), q("withheld"), q("names"), q("source"), document.fonts.ready]);
  SRC = src; NAME = new Map(names.map((r) => [r.d, r.name])); IDS = names.map((r) => r.d).filter((d) => d in PLACE);
  const no = new Set(hid.map((r) => `${r.d}/${r.y}/${r.k}`)), got = new Map(vals.map((r) => [`${r.d}/${r.y}`, r])), cell = (d, y, k) => got.get(`${d}/${y}`)?.[k] ?? (no.has(`${d}/${y}/${k}`) ? WITHHELD : UNREPORTED);
  ALL = [...IDS, NONE]; NAME.set(CITY, "Philadelphia").set(NONE, "No district");
  V = new Map([...IDS, CITY].map((d) => [d, YEARS.map((y) => ({ b: cell(d, y, "b"), x: cell(d, y, "x") }))])); for (const r of vals) if (r.p) early.add(r.y);
  V.set(NONE, YEARS.map((y) => { const left = (k) => { const all = at(CITY, y)[k], ds = IDS.map((d) => at(d, y)[k]); return has(all) && ds.every(has) ? ds.reduce((n, v) => n - v, all) : UNREPORTED; }; return { b: left("b"), x: left("x") }; }));
  for (const d of ALL) TEXT.set(d, [wide(NAME.get(d)), Math.max(...YEARS.map((y) => wide(net(gapOf(d, y)), 22)))]);
  { const ends = (d) => { const all = plain(d).flat().filter((v) => v === v); return [Math.floor(Math.min(...all) / 1000) * 1000, Math.max(...all)]; }; REACH = Math.max(1000, ...IDS.map((d) => ends(d)[1] - ends(d)[0])); for (const d of IDS) FOOT.set(d, ends(d)[1] <= REACH ? 0 : ends(d)[0]); }
  for (const f of YEARS) for (const t of YEARS) if (f < t) { const all = IDS.flatMap((d) => [moved("b", d, f, t), moved("x", d, f, t)]).filter(has); turn = Math.max(turn, Math.max(0, ...all) + Math.max(0, ...all.map((v) => -v))); for (const v of all) { rise = Math.max(rise, v); fall = Math.max(fall, -v); } }
  mend(state, (v) => { const ok = (d) => IDS.includes(d), a = ok(v.a) ? v.a : "upper-northwest", b = ok(v.b) && v.b !== a ? v.b : a === "upper-far-northeast" ? "upper-northwest" : "upper-far-northeast"; let from = YEARS.includes(v.from) ? v.from : 2012, to = YEARS.includes(v.to) ? v.to : 2024; if (from > to) [from, to] = [to, from]; if (from === to) from === LAST ? from-- : to++;
    const view = v.view === "change" ? "change" : "years", L = v.list.split(":"), okList = v.list === "" || v.list === "districts" || v.list === "years" || (L[0] === "years" && (ok(L[1]) || L[1] === CITY || L[1] === NONE) && (L.length === 2 || (L.length === 3 && L[2] === "x"))); return { a, b, from, to, view, lit: LIT[v.lit]?.[2] === view ? v.lit : "", list: okList ? v.list : "", row: okList && v.list ? v.row : "" }; });
  now = state.value; build(); views(); lists();
  acts = corner({ reset: () => { state.reset(); $("#who-a")?.focus({ preventScroll: true }); }, source, list: [table, years], download: save }); main.append(acts.el);
  render(true); follow(); started = true;
  let talk; state.subscribe((_, c) => { now = state.value; const only = c && c.every((k) => k === "list" || k === "row"); if (only) acts.changed(!state.isDefault()); else { render(quick); clearTimeout(talk); talk = setTimeout(speak, 500); } follow(); });
  let size = `${main.clientWidth} ${innerHeight}`; addEventListener("resize", () => { if (main.clientWidth < 200) return; const k = `${main.clientWidth} ${innerHeight}`; if (k !== size) { size = k; render(true); } }); render(true); ready();
} catch (e) { fail(e); }
