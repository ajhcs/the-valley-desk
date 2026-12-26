import { resourceBase } from "../shared/edition.js";
// Two sources, two places. Each source is a level laid across the two places: its ends stand at the two figures, and its bubble goes to the higher side.
import { createState, h, s, fmt, announce, ready, fail, embedded, loadGeo, q } from "../shared/page.js";
import { corner, openSheet, closeSheet, sheetOpen, find, link, mend } from "../shared/corner.js";
import { list as rowsOf, download, gap, NA, UNREPORTED } from "../shared/evidence.js";
import { TOPICS, SOURCES } from "./topics.js";
import { CS, place, stateOf, ones, pct, load, get, lean, pairs, tracts, aged, agedOpposite, aloneOpposite, yearOf } from "./figures.js";

const $ = (id) => document.getElementById(id), page = $("page"), svg = $("draw"), still = matchMedia("(prefers-reduced-motion: reduce)"), KS = ["a", "b"];
const HOME = { topic: "disability", county: "42017", with: "34007", view: "", shade: "", tract: "", list: "" }, state = createState(HOME);
const clean = (v) => { const o = { ...v }; if (!TOPICS.some((t) => t.id === o.topic)) o.topic = HOME.topic; if (!CS.includes(o.county)) o.county = HOME.county; if (!CS.includes(o.with) || o.with === o.county) o.with = o.county === HOME.with ? HOME.county : HOME.with; if (o.view !== "pairs") o.view = ""; if (!KS.includes(o.shade)) o.shade = ""; if (!["counties", "pairs", "opposite", "tracts"].includes(o.list)) o.list = ""; if (o.tract && !town[o.tract]) o.tract = ""; if (o.tract && ![o.county, o.with].includes(o.tract.slice(0, 5))) o.tract = ""; if (o.tract && !o.shade) o.shade = "a"; return o; };
let st = { ...HOME }, T = TOPICS[0], P, town = {}, shapes = new Map(), src = [], L, now = null, aim = null, raf = 0, small = null, look = "", loud = false, miss = "", acts;
const src9 = (k, t = T) => SOURCES[t[k].s], color = (k, t = T) => src9(k, t).color, pts = (d) => `${Math.abs(d).toFixed(1)} ${Math.abs(d) === 1 ? "point" : "points"}`, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pen = document.createElement("canvas").getContext("2d"), wide = (t, px, w = 600) => { pen.font = `${w} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };

/* ---------- census tracts ---------- */
const tractName = (id) => { const n = town[id] || place(id.slice(0, 5)); return `${n}, tract ${+(id.slice(5) / 100).toFixed(2)}`; };
const tractFig = (id, k) => small?.[k]?.get(id) ?? null;
function outline(geo) {
  const X = Math.cos(40 * Math.PI / 180), add = (key, g) => { const polys = g.type === "MultiPolygon" ? g.coordinates : [g.coordinates], e = shapes.get(key[0]) ?? shapes.set(key[0], { tracts: [], box: [1e9, 1e9, -1e9, -1e9] }).get(key[0]); const pts = polys.map((p) => p.map((r) => r.map(([x, y]) => [x * X, -y]))); for (const p of pts) for (const [x, y] of p[0]) { e.box[0] = Math.min(e.box[0], x); e.box[1] = Math.min(e.box[1], y); e.box[2] = Math.max(e.box[2], x); e.box[3] = Math.max(e.box[3], y); } if (key[1]) e.tracts.push({ id: key[1], pts }); else e.edge = pts; };
  for (const f of geo[0].features) add([f.properties.county, f.properties.id.slice(6)], f.geometry); for (const f of geo[1].features) add([f.properties.county, null], f.geometry);
}

/* ---------- the room ---------- */
const domain = (t) => { const all = KS.flatMap((k) => CS.map((c) => get(t, k, c))).concat(aged(t) ? CS.map((c) => get(t, "aged", c)) : []).filter(Boolean), lo = Math.min(...all.map((r) => r.lo ?? r.v)), hi = Math.max(...all.map((r) => r.hi ?? r.v)); const step = hi - lo > 30 ? 10 : hi - lo > 12 ? 5 : hi - lo > 6 ? 2 : 1, a = lo < hi * .25 ? 0 : lo - step * .15; return { a, b: hi + step * .1, ticks: Array.from({ length: 60 }, (_, i) => i * step).filter((v) => v >= a && v <= hi) }; };
function layout() { const sayHigh = L?.sayHigh;
  const W = Math.max(280, page.clientWidth), phone = W < 700, seen = innerHeight - (parseFloat(getComputedStyle(document.body).marginBottom) || 0) * 0, low = seen < 760; page.classList.toggle("l-phone", phone); page.classList.toggle("l-low", low);
  const l = { sayHigh, W, phone, low, th: phone ? 8 : 14, open: !!st.shade, M: phone ? 20 : clamp(W * .07, 40, 116) };
  l.titleY = phone ? 20 : low ? 22 : 44;
  // The one axis stands left of the figures, so that no figure ever covers it.
  if (phone) { const x1 = 133, x2 = W - 99; Object.assign(l, { H: 0, x1, x2, axis: 34, off: 18, yT: 122, yB: 452, land: l.open ? Math.min(150, (W - 60) / 2) : 84, names: 474 }); l.keyY = l.names + 62; l.landTop = l.keyY + 260; }
  else { const H = Math.max(seen, 600), side = 158, span = clamp(W - side * 2 - 60, 380, 860), x1 = Math.max((W - span) / 2, side + 46), land = Math.min(clamp(H * .19, 116, 190), W * .17), clear = x1 + span + land * .56 < W - 210; Object.assign(l, { H, x1, x2: x1 + span, axis: x1 - side - 8, off: 26, land, landTop: H - (clear ? (low ? 30 : 44) : low ? 58 : 76) - land }); l.names = l.landTop - 78; if (!l.open) { l.land = Math.min(74, W - 8 - l.x2 - 102); l.names = H - (low ? 144 : 138); l.landTop = l.names + 1; } l.keyY = l.names + 6; l.yB = l.names - (low ? 20 : 26); l.yT = l.titleY + (low ? 90 : 98); }
  if (!st.view) {
    // Reserve the source comparison before placing either end of the level.
    const extra = phone ? 126 : W < 1020 ? 96 : 68;
    l.yT += extra;
    if (phone || l.yB - l.yT < 300) {
      l.yB += extra; l.names += extra; l.keyY += extra; l.landTop += extra; l.H += extra;
    }
  }
  l.landX = [0, 1].map((i) => (phone ? W * (i ? .75 : .25) : (i ? l.x2 : l.x1) + (l.open ? 0 : (i ? 1 : -1) * (l.land < 74 ? 102 + l.land / 2 : Math.min(146, W - 45 - l.x2))))); return l;
}
const Y = (v) => L.yB - (v - L.dom.a) / (L.dom.b - L.dom.a) * (L.yB - L.yT);
/** The steps of the picture of all pairs: one name for each county at the head of its column and the end of its row. */
function stairs() {
  const n = P.order.length, last = Math.max(...P.order.slice(-1).map((c) => wide(place(c).replace(" County", ""), L.phone ? 13 : 16))) + 12, x0 = L.phone ? 14 : L.M, top = L.phone ? 110 + (L.sayHigh ?? 170) + 12 : L.titleY + (L.low ? 56 : 88), room = L.phone ? 460 : L.H - top - (L.low ? 52 : 64), w = (L.W - x0 - (L.phone ? 10 : L.M) - last) / (n - 1), hh = room / n;
  return { x0, top, w, h: hh, most: Math.max(...P.all.flatMap((p) => [Math.abs(p.a.d), Math.abs(p.b.d)])) || 1 };
}
const cellLine = (S, p, k) => { const x = S.x0 + p.i * S.w, y = S.top + p.j * S.h, pad = S.w * .12, half = p[k].d / S.most * S.h * .23, cy = y + S.h * ((k === "a") === P.over ? .33 : .68); return [x + pad, cy + half, x + S.w - pad, cy - half]; };

/* ---------- what is drawn ---------- */
const G = Object.fromEntries(["unit", "grid", "lands", "posts", "gaps", "ranges", "cells", "planks", "ink"].map((k) => [k, s("g", { class: k === "cells" ? "pairs" : ["planks", "unit"].includes(k) ? "" : "big2" })])); svg.append(s("defs", {}, s("pattern", { id: "l-none", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("line", { x1: 0, x2: 0, y1: 0, y2: 5, stroke: "var(--field)", "stroke-width": 1.4 }))), ...Object.values(G)); const WIDE = 10, veil = [0, 1, 2, 3, 4].map((i) => s("rect", { width: 6, height: 6 })); svg.querySelector("defs").append(...veil.map((e, i) => s("pattern", { id: `l-wide${i}`, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(-45)" }, e, s("line", { x1: 0, x2: 0, y1: 0, y2: 6, stroke: "var(--paper)", "stroke-width": 2.6 }))));
const loose = (r) => r && r.lo !== null && (r.moe !== undefined ? 100 * r.moe / r.d : (r.hi - r.lo) / 2) > WIDE;
const N = {}; for (const k of KS) { const n = N[k] = { plank: s("path", { class: "plank", "data-plank": k }), g: s("g"), name: s("text", { class: "off", "text-anchor": "middle" }), glass: s("rect", { class: "glass" }), says: ["apart", "overlap", "apart"].map((w) => s("text", { class: "in", "text-anchor": "middle" }, w)), l1: s("line", { class: "limit" }), l2: s("line", { class: "limit" }), bubble: s("ellipse"), note: s("text", { class: "off plain", "text-anchor": "middle" }), num: KS.map(() => s("text", { class: "big" })), rng: KS.map(() => s("text", { class: "rng" }, s("tspan"), s("tspan"), s("tspan"), s("tspan"))), bar: KS.map(() => s("path", { class: "span" })) }; n.g.append(n.glass, n.l1, n.l2, ...n.says, n.bubble, n.name, n.note); G.planks.append(n.plank); G.ink.append(n.g, ...n.num, ...n.rng); G.ranges.append(...n.bar); }
const AGED = s("path", { class: "aged", "data-aged": "" }); const AGEDNAME = s("text", { class: "agedname", "text-anchor": "middle" }, "CDC, age-adjusted"); const DASHES = s("g", { class: "big2" }, AGED, AGEDNAME); // the CDC figures adjusted for age, a second level of dashes
G.planks.before(G.cells); G.planks.after(G.posts); G.planks.before(DASHES); // under the levels, so that their words break the dashes
 G.posts.after(G.gaps); const GAP = KS.map(() => { const g = { line: s("path", { class: "between" }), big: s("text", { class: "far" }), unit: s("text", { class: "far2" }), who: s("text", { class: "far2" }) }; G.gaps.append(g.line, g.big, g.unit, g.who); return g; });
/** The numbers behind the picture as it should end up. */
function target() {
  const o = {}, solo = !st.view, S = L.stairs, p = P.all.find((x) => [x.l, x.r].includes(st.county) && [x.l, x.r].includes(st.with));
  for (const k of KS) {
    const e = lean(T, k, st.county, st.with), v = [get(T, k, st.county), get(T, k, st.with)]; if (!e) { o[k] = null; continue; }
    const c = !solo && p ? cellLine(S, p, k) : null, y1 = c ? c[1] : Y(ones(e.L.v)), y2 = c ? c[3] : Y(ones(e.R.v)); o[k] = { x1: c ? c[0] : L.x1, y1, x2: c ? c[2] : L.x2, y2, th: c ? (L.phone ? 5 : 7) : L.th, v0: ones(e.L.v), v1: ones(e.R.v), d: e.d, pos: stand(e) };
    v.forEach((r, i) => { o[k][`n${i}`] = Y(ones(r.v)); o[k][`h${i}`] = Y(r.hi ?? r.v); o[k][`w${i}`] = Y(r.lo ?? r.v); });
  }
  if (o.b) [st.county, st.with].forEach((c, i) => { o.b[`g${i}`] = aged(T) ? Y(ones(get(T, "aged", c).v)) : o.b[`n${i}`]; });
  const top = L.yT + (L.phone ? 0 : 8), under = (k) => (k === "b" && aged(T) ? (L.phone ? 32 : 22) : 0), foot = L.names - (L.phone ? 46 : 42); // the line for the age-adjusted figure stands under CDC's
  for (const k of KS) if (o[k]) for (const f of ["n0", "n1"]) o[k][f] = clamp(o[k][f], top, foot - under(k));
  if (o.a && o.b) for (const i of [0, 1]) { // the two figures at one post never touch
    const a = o.a, b = o.b, f = `n${i}`, up = a[f] <= b[f] ? a : b, down = up === a ? b : a, need = (L.phone ? 60 : 58) + under(up === a ? "a" : "b"), d = Math.abs(a[f] - b[f]); if (d >= need) continue; const mid = clamp((a[f] + b[f]) / 2, top + need / 2, foot - under(down === a ? "a" : "b") - need / 2); up[f] = mid - need / 2; down[f] = mid + need / 2;
  }
  // Two levels that lie on one another: the one behind is drawn wider, so both colors run the whole way.
  L.close = solo && !!o.a && !!o.b && Math.max(Math.abs(o.a.y1 - o.b.y1), Math.abs(o.a.y2 - o.b.y2)) < L.th; if (L.close) { o.a.th = L.th + 3; o.b.th = L.th / 2; }
  // Where the two ranges at a post run past each other they stand in two lanes.
  for (const i of [0, 1]) { const meet = o.a && o.b && o.a[`h${i}`] < o.b[`w${i}`] + 6 && o.b[`h${i}`] < o.a[`w${i}`] + 6; if (o.a) o.a[`s${i}`] = meet ? 1 : 0; if (o.b) o.b[`s${i}`] = 0; }
  return o;
}
/** Where the bubble stands, from -1 to 1: between the lines while the two ranges overlap, past one of them when they are apart. */
const LINE = .47, clear9 = () => (L.vial ? ((L.phone ? 6.5 : 10) + 2.5) / L.vial.half : .07), stand = (e) => { const lim = e.d >= 0 ? e.right : e.left, r = lim ? Math.abs(e.d) / lim : 1, u = e.meet === false ? LINE + Math.max(.13, (.84 - LINE) * (1 - 1 / Math.max(r, 1)), clear9()) : Math.min(r * LINE, LINE - clear9()); return Math.sign(e.d) * u; };
/** The glass is as long as its three words need; where two levels lie close on a phone it is short and the words stand under the drawing. */
const vial = () => { const span = L.x2 - L.x1, near = L.phone && ["a", "b"].every((k) => aim[k]) && Math.abs(aim.a.y1 + aim.a.y2 - aim.b.y1 - aim.b.y2) / 2 < 40; return near ? { half: 36, g: 9, near } : L.phone ? { half: Math.min(68, span * .465), g: 15 } : { half: Math.min(124, span * .19), g: 20 }; }, U = (k) => (L.phone && !L.vial.near ? .5 : k === "a" ? (L.phone ? .26 : .28) : L.phone ? .74 : .72);
function draw() {
  const V = L.vial, crossed = (k, u) => { const a = now[k], b = now[k === "a" ? "b" : "a"]; if (!a || !b) return true; const at = (z) => z.y1 + (z.y2 - z.y1) * u; return at(a) <= at(b); };
  for (const k of KS) {
    const n = N[k], z = now[k], gone = !z; for (const e of [n.plank, n.g, ...n.num, ...n.rng, ...n.bar]) e.style.display = gone ? "none" : ""; if (gone) continue;
    const len = Math.hypot(z.x2 - z.x1, z.y2 - z.y1), slope = Math.atan2(z.y2 - z.y1, z.x2 - z.x1), t = z.th / 2, up = t / Math.cos(slope), side = L.phone ? 1 : 1.5;
    at(n.plank, { d: `M${z.x1} ${z.y1 - up}L${z.x2} ${z.y2 - up}V${z.y2 + up}L${z.x1} ${z.y1 + up}Z` }); n.plank.style.fill = L.pale ? `color-mix(in oklab, ${color(k)} 26%, var(--paper))` : color(k); at(n.g, { transform: `translate(${z.x1} ${z.y1}) rotate(${slope * 180 / Math.PI})` });
    const u = U(k), mid = len * u, g = V.g; at(n.glass, { x: mid - V.half, y: -g, width: 2 * V.half, height: 2 * g, rx: g }); n.glass.style.stroke = color(k);
    for (const [e, x] of [[n.l1, mid - LINE * V.half], [n.l2, mid + LINE * V.half]]) at(e, { x1: x, x2: x, y1: -g, y2: g });
    at(n.bubble, { cx: mid + clamp(z.pos * V.half, V.g - V.half, V.half - V.g), cy: V.near ? 0 : -g * .42, rx: L.phone ? 6.5 : 10, ry: V.near ? g * .6 : g * .38 }); n.says.forEach((e, i) => { e.style.display = L.phone || V.near || (V.half < 62 && i !== 1 && !e.classList.contains("yes")) ? "none" : ""; e.style.fontWeight = V.half < 62 ? 400 : ""; at(e, { x: mid + (i - 1) * V.half * (LINE + .9) / 2, y: g * .7 }); }); n.bubble.style.cssText = `fill:color-mix(in oklab, ${color(k)} 45%, var(--paper));stroke:${color(k)};stroke-width:1.5`;
    const sideOf = (x) => (L.phone && L.close ? x === "a" : crossed(x, U(x))), over = sideOf(k), rows = n.note.children.length, row = L.phone ? 16 : 18, out9 = L.phone && k === "a" && now.b && over === sideOf("b") ? 18 + 16 * N.b.note.children.length : 0, first = g + (L.phone ? 6 : 8) + out9; // the words stand on the side away from the other level, the name nearest
    const ny = over ? -first - row * rows : first + 12, half = n.name.getComputedTextLength() / 2 + 7, cos = Math.cos(slope), sin = Math.sin(slope), inX = [ny, ny - 12].map((y) => y * sin), low = Math.max(...inX) / cos + half, high = (z.x2 - z.x1 + Math.min(...inX)) / cos - half; // on a steep level the name slides along, clear of both posts
    at(n.name, { x: L.phone && low < high ? clamp(mid, low, high) : mid, y: ny }); n.name.style.fill = color(k); [...n.note.children].forEach((e, i) => at(e, { x: mid, y: over ? -first - row * (rows - 1 - i) : first + 12 + row * (i + 1) }));
    for (const i of [0, 1]) {
      const x = i ? L.x2 : L.x1, out = i ? 1 : -1, y = z[`n${i}`], fx = x + out * L.off, anchor = i ? "start" : "end"; at(n.num[i], { x: fx, y: y + (L.phone ? 3 : 8), "text-anchor": anchor }); n.num[i].textContent = pct(aim[k]?.[`v${i}`] ?? z[`v${i}`]); n.num[i].style.fill = color(k);
      at(n.rng[i], { "text-anchor": anchor }); const [r1, r2, r3, r4] = n.rng[i].children, low9 = (e, dy) => (dy ? at(e, { x: fx, y: y + dy }) : ["x", "y"].forEach((f) => e.removeAttribute(f))); low9(r1, L.phone ? 19 : 27); low9(r2, L.phone ? 35 : 0); low9(r3, L.phone ? 51 : 45); low9(r4, L.phone ? 67 : 0);
      const lane = x + out * ((L.phone ? 5 : 7) + z[`s${i}`] * (L.phone ? 7 : 9)), cap = L.phone ? 2.5 : 3.5, hi = z[`h${i}`], lo = z[`w${i}`]; at(n.bar[i], { d: `M${lane - cap} ${hi}h${2 * cap}M${lane} ${hi}V${lo}M${lane - cap} ${lo}h${2 * cap}` }); n.bar[i].style.stroke = color(k);
    }
  }
  if (!aged(T) || st.view) AGEDNAME.style.display = "none";
  AGED.style.display = now.b && aged(T) ? "" : "none"; if (now.b && aged(T)) { at(AGED, { d: `M${now.b.x1} ${now.b.g0}L${now.b.x2} ${now.b.g1}` }); AGED.style.stroke = color("b"); }
  between();
}
/** The dashes are named along themselves, on whichever side is free. Without room, the name stands under the drawing. */
function nameDashes() {
  AGEDNAME.style.display = "none"; if (L.phone || st.view || !aged(T) || !aim.b) return false; const { a, b } = aim, W9 = wide("CDC, age-adjusted", 13, 400), span = L.x2 - L.x1, on = (p, q, u) => p + (q - p) * u, dash = (u) => on(b.g0, b.g1, u);
  const free = (y0, y1, u) => y0 > L.yT && y1 < L.yB && [a, b].every((z) => { if (!z) return true; const k = z === a ? "a" : "b", near = Math.abs(u - U(k)) * span < L.vial.half + W9 / 2 + 24, m = near ? L.vial.g + 68 : L.th / 2 + 5; return [-1, 0, 1].every((e) => { const y = on(z.y1, z.y2, u + e * W9 / 2 / span); return y + m < y0 || y - m > y1; }); });
  for (const u of [.4, .5, .33, .6, .28]) for (const dy of [19, -9]) { const y = dash(u) + dy; if (!free(y - 12, y + 4, u)) continue; at(AGEDNAME, { x: 0, y: 0, transform: `translate(${L.x1 + span * u} ${y}) rotate(${Math.atan2(b.g1 - b.g0, span) * 180 / Math.PI})` }); AGEDNAME.style.display = ""; return true; }
  return false;
}
/** The distance between the two sources in each county, along its post and named: between the levels where there is room, or else beside them. */
function between() {
  const { a, b } = now; L.told = true; GAP.forEach((g, i) => {
    const on = !!a && !!b, c = i ? st.with : st.county; for (const e of Object.values(g)) e.style.display = on ? "" : "none"; if (!on) return;
    const v = diff(get(T, "a", c), get(T, "b", c)), end = i ? "y2" : "y1", x = i ? L.x2 : L.x1, way = i ? -1 : 1, t = L.th / 2, [hi, lo] = a[end] < b[end] ? [a, b] : [b, a]; at(g.line, { d: `M${x} ${hi[end]}V${lo[end]}` });
    const n = Math.abs(v).toFixed(1), rows = L.phone ? [n, v ? "points" : "apart", v ? `${src9(v > 0 ? "b" : "a").tiny} higher` : ""] : [`${n} points`, "", v ? `${src9(v > 0 ? "b" : "a").tiny} higher` : "between sources"], w = Math.max(wide(rows[0], L.phone ? 18 : 22), ...rows.slice(1).map((r) => wide(r, 13, 400))), high = L.phone ? 50 : 42;
    if (L.phone && 2 * w + 24 > L.x2 - L.x1) rows[2] = "";
    /* how far each level, and the dashes under CDC's, reach over the width of the words */
    const run = (p, q) => { const f = (u) => p + (q - p) * u, u = (16 + w) / (L.x2 - L.x1); return i ? [f(1 - u), f(1)] : [f(0), f(u)]; }, of = (z) => [...run(z.y1, z.y2), ...(z === b && aged(T) ? run(b.g0, b.g1) : [])], near = i ? "b" : "a", meets = L.phone || (i ? 1 - U("b") : U("a")) * (L.x2 - L.x1) - L.vial.half < 24 + w, pad = (z) => (meets && (L.phone || z === now[near]) ? L.vial.g + (L.phone ? 4 : 8) : t + 6), roof = Math.max(...of(hi)) + pad(hi), floor = Math.min(...of(lo)) - pad(lo);
    let y = (roof + floor) / 2 - high / 2; if (floor - roof < high) { if (L.phone) { L.told = false; for (const e of [g.big, g.unit, g.who]) e.style.display = "none"; return; } /* on the side of the two levels away from the name of the level that is near, unless the dashes run there */
      const all = (f, m) => f(...[a, b].flatMap((z) => run(z.y1, z.y2).map((q) => q + m * pad(z)))), spots = [all(Math.max, 1), all(Math.min, -1) - high], dash = aged(T) ? run(b.g0, b.g1) : null, free = (q) => q > L.yT - 6 && q + high < L.names - 2 && !(dash && Math.max(...dash) > q - 4 && Math.min(...dash) < q + high + 4); if (now[near][end] > now[near === "a" ? "b" : "a"][end]) spots.reverse(); y = spots.find(free) ?? spots[0]; }
    const tx = x + way * (L.phone ? 8 : 16), anchor = i ? "end" : "start", put9 = (e, text, dy) => { e.textContent = text; at(e, { x: tx, y: y + dy, "text-anchor": anchor }); };
    if (L.phone) { put9(g.big, rows[0], 16); put9(g.unit, rows[1], 31); put9(g.who, rows[2], 46); } else { put9(g.big, rows[0], 18); put9(g.unit, "", 0); put9(g.who, rows[2], 37); }
  });
}
/** What the drawing itself says once it is at rest, read back from where the ends stand. */
const read = () => { for (const k of KS) { const z = now[k], v = (y) => (L.dom.a + (L.yB - y) / (L.yB - L.yT) * (L.dom.b - L.dom.a)).toFixed(1); at(N[k].plank, { "data-figures": z && !st.view ? `${v(z.y1)} ${v(z.y2)}` : "", "data-tips": z ? (z.y2 < z.y1 - .01 ? "right" : z.y2 > z.y1 + .01 ? "left" : "level") : "" }); const e = lean(T, k, st.county, st.with); at(N[k].g, { "data-level": k, "data-ranges": !e || e.meet === null ? "" : e.meet ? "overlap" : "apart" }); N[k].says.forEach((n, i) => n.classList.toggle("yes", !!e && (e.meet ? i === 1 : i === (e.d > 0 ? 2 : 0)))); N[k].says[1].textContent = L.vial.half > 100 ? "ranges overlap" : "overlap"; } GAP.forEach((g, i) => at(g.line, { "data-between": now.a && now.b && !st.view ? Math.abs(diff(...KS.map((k) => get(T, k, i ? st.with : st.county)))).toFixed(1) : "" })); };
const at = (e, a) => { for (const k in a) e.setAttribute(k, a[k]); };
const ease = (u) => (u < .5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2), settle = (u) => 1 + 2.1 * (u - 1) ** 3 + 1.1 * (u - 1) ** 2; // the bubble runs a little past its place and comes back
let scale = "";
const rest = () => { scale = T.id + L.open; draw(); read(); svg.classList.remove("l-going", "l-rescale"); };
/** On the way the levels and their figures move together. What would be wrong until they arrive is out of sight. */
function travel(ms = 620) {
  cancelAnimationFrame(raf); aim = target(); if (!now || still.matches || !ms || document.hidden) { now = structuredClone(aim); rest(); return; }
  svg.classList.add("l-going"); svg.classList.toggle("l-rescale", scale !== T.id + L.open); const from = structuredClone(now), t0 = performance.now(); const go = (t) => { const u = clamp((t - t0) / ms, 0, 1), e = ease(u); now = {}; for (const k of KS) { const A = from[k] ?? aim[k], B = aim[k]; if (!B) { now[k] = null; continue; } now[k] = {}; for (const f in B) now[k][f] = A[f] + (B[f] - A[f]) * e; now[k].pos = A.pos + (B.pos - A.pos) * settle(u); } draw(); if (u < 1) raf = requestAnimationFrame(go); else { now = structuredClone(aim); rest(); } }; raf = requestAnimationFrame(go);
}

/* ---------- the parts that stand still ---------- */
function ground() {
  G.grid.replaceChildren(...L.dom.ticks.flatMap((v) => [s("line", { class: "grid", x1: L.axis + 7, x2: L.x2, y1: Y(v), y2: Y(v) }), s("text", { class: "axis", x: L.axis, y: Y(v) + 4.5, "text-anchor": "end" }, `${v}%`)]));
  G.posts.replaceChildren(...[L.x1, L.x2].map((x) => s("line", { class: "staff", x1: x, x2: x, y1: L.yT - 8, y2: L.names - 6 })));
}
/** Words set in lines no wider than the room. */
const lineUp = (text, room) => text.split(" ").reduce((a, w) => { const last = a.at(-1); if (last && wide(`${last} ${w}`, 13, 400) <= room) a[a.length - 1] = `${last} ${w}`; else a.push(w); return a; }, []);
const bin = (v) => T.cuts.filter((c) => v >= c).length, tint = (i, k) => `color-mix(in oklab, ${color(k)} ${[10, 28, 50, 74, 100][i]}%, var(--paper))`;
let drawn = "";
function lands() {
  const key = [st.county, st.with, L.W, L.land, L.landTop, L.open].join(); if (key !== drawn) {
    drawn = key; G.lands.replaceChildren(...[st.county, st.with].map((c, i) => {
      const e = shapes.get(c), x = L.landX[i], w = L.phone || !L.open ? L.land : L.land * 1.12, z = Math.min(w / (e.box[2] - e.box[0]), L.land / (e.box[3] - e.box[1])), ox = x - z * (e.box[0] + e.box[2]) / 2, oy = L.landTop - z * e.box[1] + (L.land - z * (e.box[3] - e.box[1])) * .5, d = (ps) => ps.map((p) => p.map((r) => `M${r.map(([a, b]) => `${(ox + a * z).toFixed(1)} ${(oy + b * z).toFixed(1)}`).join("L")}Z`).join("")).join("");
      const g = s("g", { "data-land": c }, (L.open ? e.tracts : []).map((t) => s("path", { class: "t", "data-tract": t.id, d: d(t.pts), "fill-rule": "evenodd" })), s("path", { class: "co", d: d(e.edge) }), s("path", { class: "halo" }), s("path", { class: "pick" })); return g;
    }));
  }
  paint();
}
function paint() {
  if (!L.open) return; const k = st.shade, one = small && !small[k];  veil.forEach((e, i) => (e.style.fill = tint(i, k)));
  for (const n of G.lands.querySelectorAll(".t")) { const id = n.dataset.tract, r = tractFig(id, k), any = KS.some((x) => tractFig(id, x)); n.style.fill = !small ? "var(--surface)" : one ? tint(bin(get(T, k, id.slice(0, 5)).v), k) : r ? (loose(r) ? `url(#l-wide${bin(r.v)})` : tint(bin(r.v), k)) : "url(#l-none)"; n.classList.toggle("none", !any); n.style.stroke = one ? n.style.fill : ""; }
  mark();
}
function mark() { const id = look || st.tract; for (const g of G.lands.children) { const d = id && g.dataset.land === id.slice(0, 5) ? g.querySelector(`[data-tract="${id}"]`)?.getAttribute("d") ?? "" : ""; g.querySelector(".halo").setAttribute("d", d); g.querySelector(".pick").setAttribute("d", d); } }
function ends() {
  for (const [i, c] of [st.county, st.with].entries()) {
    const box = $(i ? "right" : "left"), id = look?.startsWith(c) ? look : !look && st.tract.startsWith(c) ? st.tract : "", n = shapes.get(c).tracts.length; box.style.setProperty("--k-on", "var(--text)");
    const one = small && L.open && !small[st.shade]; let [word, state9, line, land] = box.children; if (!word) { word = h("button", { class: "k-word", id: i ? "place-b" : "place-a", "aria-haspopup": "dialog", onclick: () => choosePlace(i) }); state9 = h("p"); line = h("p", { class: "l-tract" }); land = h("button", { class: "l-land", type: "button", "data-open": "", onclick: () => { state.set({ shade: "a" }); $("shade").querySelector("[data-by=a]")?.focus({ preventScroll: true }); } }); box.replaceChildren(word, state9, line, land); }
    land.hidden = L.open; land.setAttribute("aria-label", `${place([st.county, st.with][i])}, map of its census tracts`);
    word.textContent = place(c); word.setAttribute("aria-label", `${place(c)}, ${stateOf(c)}. Change the ${i ? "second" : "first"} place`); state9.textContent = stateOf(c); state9.hidden = !!id && !L.phone;
    line.replaceChildren(...(id ? [h("b", {}, L.phone ? tractName(id).split(", tract")[0] : tractName(id)), h("br"), L.phone ? `tract ${tractName(id).split(", tract ")[1]}  ` : "", ...KS.flatMap((k, j) => { const r = tractFig(id, k); return [h("b", { style: { color: color(k), "margin-left": j ? "12px" : "0" } }, r ? pct(r.v) : small?.[k] ? "no figure" : "county figure only")]; })] : one ? (L.phone ? [place(c)] : []) : [h("button", { class: "l-count", "data-tracts": c, onclick: () => openList("tracts") }, L.phone ? `${place(c).replace(" County", "")}, ${n} tracts` : `${n} census tracts`)]));
    if (L.phone) { Object.assign(box.style, { left: `${(i ? L.x2 : L.x1) - 80}px`, width: "160px", top: `${L.names}px` }); Object.assign(line.style, { left: `${L.W * (i ? .5 : 0) - (i ? L.x2 : L.x1) + 80}px`, width: `${L.W / 2}px`, top: `${L.landTop - L.names - (id ? 42 : 26)}px` }); } else { Object.assign(box.style, { left: `${(i ? L.x2 : L.x1) - 150}px`, width: "300px", top: `${L.names}px` }); line.style.cssText = ""; }
    if (!L.open) { const z = L.land + 8; Object.assign(land.style, { left: `${L.landX[i] - z / 2 - parseFloat(box.style.left)}px`, top: `${L.landTop - 4 - L.names}px`, width: `${z}px`, height: `${z}px` }); }
  }
}
/** What the two levels say, in words: for the reader who listens, for Source and for the download. */
const bare = (c) => place(c).replace(" County", "");
function verdict() {
  const [a, b] = KS.map((k) => lean(T, k, st.county, st.with)); if (!a || !b) return "One answer only"; if (!a.d || !b.d) return a.d || b.d ? `A tie in the ${src9(a.d ? "b" : "a").name}`.replace("the County", "County") : "A tie in both sources";
  const meet = a.meet && b.meet ? ", but ranges overlap in both" : a.meet || b.meet ? `, but the ${src9(a.meet ? "a" : "b").tiny} ranges overlap` : ""; return `${a.d * b.d < 0 ? "Opposite answers" : "Same order"}${meet}`;
}
/** CDC's figures adjusted for age, and whether they turn the order of the two counties. */
function byAge() { if (!aged(T)) return null; const v = [st.county, st.with].map((c) => get(T, "aged", c)), e = lean(T, "b", st.county, st.with); if (!v[0] || !v[1] || !e) return null; const z = ones(ones(v[1].v) - ones(v[0].v)); return { v, z, turns: !!e.d && z * e.d <= 0 }; }
/** The Census survey for the other source's year alone, and whether it turns the order of the two counties. */
function byYear() { const v = [st.county, st.with].map((c) => get(T, "alone", c)), e = lean(T, "a", st.county, st.with); if (!v[0] || !v[1] || !e) return null; const z = ones(ones(v[1].v) - ones(v[0].v)); return { v, z, turns: !!e.d && z * e.d <= 0 }; }
/** What another reading of the same source does to the order, said beside its level only when it turns it. */
const turned = (k) => { const x = k === "b" ? byAge() : byYear(); return x?.turns ? [`${x.z ? "opposite" : "the same"} ${k === "b" ? "when age-adjusted" : `in ${yearOf(T)} alone`}`] : []; };
// Publisher cautions apply to the two modeled County Health Rankings measures.
const crossState = () => stateOf(st.county) !== stateOf(st.with);
const withinStateOnly = (k) => k === "b" && T.id === "poverty" && crossState();
function sentence(k) {
  const e = lean(T, k, st.county, st.with), S = src9(k), head = `${S.name}, ${T[k].who ? `${T[k].who}, ` : ""}${S.when}`; if (!e) return `${head}: not reported.`;
  const hi = e.high ?? st.with, lo = hi === st.with ? st.county : st.with, f = (c) => { const r = get(T, k, c); return `${pct(r.v)} in ${place(c)}${r.lo !== null ? ` (${S.level}% range ${r.lo.toFixed(1)}–${r.hi.toFixed(1)})` : ""}`; };
  if (withinStateOnly(k)) return `${head}: ${f(st.county)} and ${f(st.with)}. Compare these estimates only within a state.`;
  return `${head}: ${f(hi)} and ${f(lo)}, ${e.d ? `${pts(e.d)} apart` : "the same"}${e.meet === null ? "" : e.meet ? "; the ranges overlap" : "; the ranges do not overlap"}.`;
}
const inWords = (n) => (n ? String(n) : "none"), makers = () => `${T.a.table ? `U.S. Census Bureau, American Community Survey 5-year and 1-year estimates, table ${T.a.table}` : ""}; ${T.b.s === "cdc" ? "Centers for Disease Control and Prevention, PLACES, 2024 release" : "University of Wisconsin Population Health Institute, County Health Rankings, 2025"}`;
/** The sentence to cite: both sources for the two counties, or the count of pairs; then who is left out, what is modeled, and who published it. */
function cite() {
  const age = byAge(), alone = byYear(), who9 = T.a.all === T.b.all ? `${T.a.all}.` : `${KS.map((k) => `${src9(k).name}: ${T[k].all[0].toLowerCase()}${T[k].all.slice(1)}`).join("; ")}.`, model = T.b.s !== "cdc" ? src9("b").how : `${src9("b").name === "CDC model" ? "CDC’s figures are" : "County Health Rankings’ figures are"} modeled${aged(T) ? "; neither source is adjusted for age unless stated" : ""}.`;
  if (st.view) { const n = P.opposite.length; return `${T.name}: ${n} of ${P.all.length} pairs of the nine counties around Philadelphia are in opposite order in the Census survey, ${src9("a").when}, and ${src9("b").name === "CDC model" ? "the CDC model" : src9("b").name}, ${src9("b").when}${n ? `; ${inWords(P.clear.length)} of the ${n} ${P.clear.length === 1 ? "has" : "have"} ranges apart in both` : ""}${P.ties.length ? `; ${P.ties.length} more ${P.ties.length === 1 ? "is" : "are"} tied in one source` : ""}.${aged(T) ? ` With CDC’s figures adjusted for age, ${agedOpposite(T)} are in opposite order.` : ""} With the Census survey for ${yearOf(T)} alone, ${inWords(aloneOpposite(T))} ${aloneOpposite(T) === 1 ? "is" : "are"}. ${who9} ${model} Source: ${makers()}.`; }
  const off = [st.county, st.with].map((c) => diff(get(T, "a", c), get(T, "b", c))), [A, B] = KS.map((k) => src9(k).name === "County Health Rankings" ? "County Health Rankings" : `The ${src9(k).name}`), up = (x) => (x > 0 ? B : A), inC = [st.county, st.with].map(place);
  const both = off.some((x) => typeof x !== "number") || off.every((x) => !x) ? "" : off[0] * off[1] > 0 ? ` ${up(off[0])} ${up(off[0]) === "County Health Rankings" ? "are" : "is"} higher in both, by ${Math.abs(off[0]).toFixed(1)} points in ${inC[0]} and ${Math.abs(off[1]).toFixed(1)} in ${inC[1]}.` : "";
  const tr = st.tract && small ? ` ${tractName(st.tract)}, ${place(st.tract.slice(0, 5))}: ${KS.map((k) => { const r = tractFig(st.tract, k); return `${src9(k).name} ${r ? `${pct(r.v)} (${src9(k).level}% range ${r.lo.toFixed(1)}–${r.hi.toFixed(1)})` : small[k] ? "no figure" : "county figure only"}`; }).join(", ")}.` : "";
  return `${T.name}, ${place(st.county)}, ${stateOf(st.county)}, and ${place(st.with)}, ${stateOf(st.with)}. ${KS.map(sentence).join(" ")}${both}${age ? ` Adjusted for age, CDC has ${pct(age.v[0].v)} in ${place(st.county)} and ${pct(age.v[1].v)} in ${place(st.with)}${age.turns ? (age.z ? ", the opposite order" : ", the same") : ""}.` : ""}${alone ? ` For ${yearOf(T)} alone, the Census survey has ${pct(ones(alone.v[0].v))} in ${place(st.county)} and ${pct(ones(alone.v[1].v))} in ${place(st.with)}${alone.turns ? (alone.z ? ", the opposite order" : ", the same") : ""}.` : ""}${tr} ${who9} ${model} Source: ${makers()}.`;
}
function words() {
  const t = $("title"); let w = t.querySelector("button"); if (!w) t.replaceChildren(w = h("button", { class: "k-word", id: "question", "aria-haspopup": "dialog", onclick: chooseTopic })); w.textContent = T.name; t.style.fontSize = L.phone ? "min(var(--t-3), 5.75vw)" : ""; Object.assign(t.style, { left: `${L.M}px`, top: `${L.titleY}px` });
  const readings = $("readings");
  readings.hidden = !!st.view;
  Object.assign(readings.style, { left: `${L.M}px`, right: `${L.M}px`, top: `${L.titleY + (L.phone ? 88 : 91)}px` });
  readings.replaceChildren(...KS.map((k) => {
    const src = src9(k), e = lean(T, k, st.county, st.with);
    const order = !e ? "Unavailable" : withinStateOnly(k) ? "Compare within a state" : e.high ? `${bare(e.high)} higher by ${pts(e.d)}` : "Same displayed estimate";
    const ranges = withinStateOnly(k) ? `${src.level}% ranges shown` : !e?.known ? "range unavailable" : `${src.level}% ranges ${e.meet ? "overlap" : "are separate"}`;
    return h("p", {}, h("b", { style: { color: color(k) } }, `${src.short} · ${src.when}${T[k].who ? ", " + T[k].who : ""}`), h("span", {}, `${order} · ${ranges}`));
  }));
  const box = $("say"), S = L.stairs;
  box.hidden = !st.view;
  if (st.view) {
    const n = P.opposite.length, row = (v, t, c = "") => h("p", { class: c }, h("b", {}, v), h("span", {}, t));
    box.replaceChildren(h("div", { class: "l-counts" }, row(n ? h("button", { class: "ev-act", id: "opposite", "aria-label": `${n} of ${P.all.length} pairs in opposite order. List them`, onclick: () => openList("opposite") }, `${n} of ${P.all.length}`) : `0 of ${P.all.length}`, "pairs in opposite order", "l-first"),
      ...(n ? [row(`${P.clear.length} of ${n === 1 ? "that 1" : `the ${n}`}`, "with ranges apart in both", "l-first")] : []), ...(aged(T) ? [row(String(agedOpposite(T)), "opposite, CDC age-adjusted")] : []), row(String(aloneOpposite(T)), `opposite, Census ${yearOf(T)} alone`), ...(P.ties.length ? [row(String(P.ties.length), "tied in one source")] : [])),
      h("div", { class: "l-key" }, KS.map((k) => h("span", { style: { "--c": color(k) } }, h("i"), `${src9(k).mark ?? src9(k).name}, ${src9(k).when}`)), h("span", {}, `Slope: points apart, up to ${S.most.toFixed(1)}`)));
    if (L.phone) Object.assign(box.style, { left: "20px", width: `${L.W - 40}px`, top: "110px" }); else { const x = S.x0 + S.w * 4.35; Object.assign(box.style, { left: `${x}px`, width: `${Math.min(460, L.W - x - L.M)}px`, top: `${S.top + (L.low ? 24 : 6)}px` }); }
  }
  for (const k of KS) { const S9 = src9(k), e = lean(T, k, st.county, st.with), n = N[k]; n.name.textContent = L.phone ? S9.short : `${S9.short}, ${S9.when}`; n.note.replaceChildren(...(L.phone ? [] : [S9.kind]).concat(L.phone ? [] : turned(k)).map((w) => s("tspan", {}, w))); [st.county, st.with].forEach((c, i) => { const r = get(T, k, c), [x, y, z, z2] = n.rng[i].children, g = k === "b" && aged(T) ? get(T, "aged", c) : null; z.textContent = g ? (L.phone ? "adjusted" : `age-adjusted ${pct(g.v)}`) : ""; z2.textContent = g && L.phone ? pct(g.v) : ""; x.textContent = r ? `${S9.level}% range${L.phone ? "" : " "}` : ""; y.textContent = r ? `${r.lo.toFixed(1)}–${r.hi.toFixed(1)}` : ""; }); }
  const gone = $("miss"); gone.textContent = miss; Object.assign(gone.style, { left: `${L.M}px`, top: `${L.titleY + (L.phone ? 38 : L.low ? 50 : 54)}px` }); glassKey(); key(); turn(); svg.setAttribute("aria-label", st.view ? `${P.all.length} pairs of counties, two sources for each` : `${KS.map((k) => { const e = lean(T, k, st.county, st.with); return `${src9(k).name}: ${place(st.county)} ${e ? pct(e.L.v) : "not reported"}, ${place(st.with)} ${e ? pct(e.R.v) : "not reported"}`; }).join(". ")}`);
}
const gapOf = (k) => { const e = lean(T, k, st.county, st.with); return !e ? [] : [...(T[k].who ? [T[k].who] : []), e.d ? `${bare(e.high)} ${pts(e.d)} higher` : "the same in both counties", ...(e.meet === null || !L.phone ? [] : [e.meet ? "ranges overlap" : "ranges apart"])]; };
/** What the dashes are, once, under the picture; on a phone each source in full before it. */
function glassKey() {
  const box = $("glass"); box.hidden = !!st.view; if (st.view) return;
  box.replaceChildren(...(L.phone ? KS.map((k) => h("p", {}, h("b", { style: { color: color(k) } }, src9(k).short), h("span", {}, [src9(k).kind, ...turned(k)].join(", ")))) : []), ...(L.phone && !L.told ? [h("p", {}, h("b", {}, "Between the two sources"), h("span", {}, [st.county, st.with].map((c) => `${bare(c)} ${pts(diff(get(T, "a", c), get(T, "b", c)))}`).join(", ")))] : []), ...(aged(T) && !nameDashes() ? [h("span", {}, s("svg", { width: 44, height: 16, "aria-hidden": "true" }, s("path", { d: "M1 8H43", class: "aged", style: `stroke:${color("b")}` })), "CDC, age-adjusted")] : []));
  const room = L.phone ? L.W - 40 : L.x2 - L.x1 - 200; Object.assign(box.style, { left: `${L.phone ? 20 : L.x1 + 100}px`, width: `${room}px`, top: `${L.keyY}px` });
}
function key() {
  const box = $("shade"), k = st.shade, one = small && !small[k], gaps = small && !one && [st.county, st.with].some((c) => shapes.get(c).tracts.some((t) => !tractFig(t.id, k))); box.hidden = !!st.view || !L.open; if (box.hidden) return; const had = document.activeElement?.dataset?.by;
  box.replaceChildren(h("div", { class: "l-bys", role: "group", "aria-label": "Census tracts shaded by" }, KS.map((x) => h("button", { class: "l-by", type: "button", "data-by": x, "aria-pressed": String(x === k), style: { "--c": `color-mix(in oklab, ${color(x)} 84%, var(--text))` }, onclick: () => state.set({ shade: x }) }, src9(x).short)), h("button", { class: "l-shut", type: "button", "data-by": "", "aria-label": "Close the maps of census tracts", onclick: () => { state.set({ shade: "", tract: "" }); $("left").querySelector(".l-land").focus({ preventScroll: true }); } }, s("svg", { width: 12, height: 12, viewBox: "0 0 12 12", "aria-hidden": "true" }, s("path", { d: "M1 1L11 11M11 1L1 11" })))),
    h("div", { class: "l-ramp" }, [0, 1, 2, 3, 4].map((i) => h("span", { style: { "--c": tint(i, k) } }, h("i"), h("b", {}, i ? `${T.cuts[i - 1]}${i === 4 ? "%+" : ""}` : `<${T.cuts[0]}%`)))), h("div", { class: "l-notes" }, h("span", {}, one ? "one figure for each county" : `% of ${T.people} in each tract`), ...(one || !small ? [] : [[small[k].size && [...small[k].values()].some(loose), "url(#l-wide3)", `range over ±${WIDE} points`], [gaps, "url(#l-none)", "no figure"]].filter((x) => x[0]).map(([, f, w]) => h("span", {}, s("svg", { width: 14, height: 14, "aria-hidden": "true" }, s("rect", { x: .5, y: .5, width: 13, height: 13, style: `fill:${f};stroke:var(--field)` })), w)))));
  if (had !== undefined) box.querySelector(`[data-by="${had}"]`)?.focus({ preventScroll: true });
}
/** One half of the count, with the square that stands for it in the small stairs. */
const half = (kind, count, words) => h("span", { class: "l-half" }, s("svg", { width: 9, height: 9, "aria-hidden": "true" }, s("rect", { x: 1, y: 1, width: 7, height: 7, "data-pair9": kind })), h("span", {}, h("b", {}, count), ` ${words}`));
function turn() {
  const b = $("turn"), n = P.opposite.length, clear = P.clear.length, u = L.phone ? 8 : L.low ? 9 : 10, me = P.all.find((p) => inPair(p));  function inPair(p) { return [p.l, p.r].includes(st.county) && [p.l, p.r].includes(st.with); }
  b.replaceChildren(...(st.view ? [s("svg", { width: 56, height: 40, "aria-hidden": "true" }, KS.map((k) => { const z = (me?.[k].d ?? 0) / L.stairs.most * 16; return s("line", { x1: 3, x2: 53, y1: (k === "a" ? 30 : 10) + z / 2, y2: (k === "a" ? 30 : 10) - z / 2, stroke: color(k), "stroke-width": 7 }); })), h("span", {}, h("b", {}, me ? `${bare(me.l)} and ${bare(me.r)}` : "Back"))]
    : [s("svg", { width: 8 * u, height: 8 * u, "aria-hidden": "true" }, P.all.map((p) => s("rect", { x: p.i * u + 1, y: (p.j - 1) * u + 1, width: u - 2, height: u - 2, "data-pair9": p.how === "opposite" ? (P.clear.includes(p) ? "apart" : "overlap") : "" })), P.all.filter(inPair).map((p) => s("rect", { x: p.i * u - 1, y: (p.j - 1) * u - 1, width: u + 2, height: u + 2, style: "fill:none;stroke:var(--text);stroke-width:1.5" }))), h("span", { class: "l-both" }, half("overlap", `${n} of ${P.all.length} pairs`, "in opposite order"), n ? half("apart", `${clear} of ${n === 1 ? "that 1" : `the ${n}`}`, "with ranges apart in both") : null)]));
  b.setAttribute("aria-label", st.view ? `Back to ${place(st.county)} and ${place(st.with)}` : `${n} of ${P.all.length} pairs of counties are in opposite order${n ? `, ${clear} of the ${n} with ranges apart in both sources` : ""}. Show every pair`);
}
function put() { // where the words that depend on others' height go
  const sh = $("shade"), b = $("turn");
  if (L.phone) { const y = L.landTop + L.land + 18; if (!st.view) { Object.assign(sh.style, { left: "20px", width: `${L.W - 40}px`, top: `${y}px` }); Object.assign(b.style, { left: "20px", right: "auto", top: `${L.keyY + $("glass").offsetHeight + 24}px` }); L.H = y + (sh.hidden ? 0 : sh.offsetHeight) + 76; } else { const S = L.stairs; Object.assign(b.style, { left: "20px", right: "auto", top: `${S.top + S.h * 9 + 22}px` }); L.H = S.top + S.h * 9 + 22 + 48 + 64; } }
  else { const room = L.x2 - L.x1 - 2 * (L.land * .56 + 28), w = Math.min(room, 500), gk = $("glass"); Object.assign(sh.style, { left: `${(L.x1 + L.x2 - w) / 2}px`, width: `${w}px` }); sh.style.top = `${Math.max(L.keyY + gk.offsetHeight + 12, L.landTop + (L.land - sh.offsetHeight) / 2)}px`; Object.assign(b.style, { left: "auto", right: `${L.M}px`, top: `${L.titleY - (L.low ? 10 : 0)}px` }); b.className = ""; page.classList.remove("l-short"); const past = () => $("title").offsetLeft + $("title").offsetWidth + 28 > b.offsetLeft; if (past()) b.classList.add("l-thin"); if (past()) b.classList.add("l-bare"); if (past()) page.classList.add("l-short"); if (!st.view && !sh.hidden) L.H = Math.max(L.H, sh.offsetTop + sh.offsetHeight + (L.low ? 8 : 20)); }
  $("miss").style.maxWidth = `${L.phone ? L.W - 40 : b.offsetLeft - L.M - 24}px`; const head = miss ? [] : lineUp(T.axis, L.phone ? L.W - 40 : b.offsetLeft - L.M - 24);
  G.unit.replaceChildren(...head.map((w, i) => s("text", { class: "axis", x: L.M, y: L.titleY + (L.phone ? 57 : L.low ? 66 : 69) + i * 17 }, `${w} `)));
  page.style.height = `${L.H}px`; at(svg, { width: L.W, height: L.H });
}

/* ---------- every pair ---------- */
let focusCell = "";
function cells() {
  const S = L.stairs, me = P.all.find((p) => [p.l, p.r].includes(st.county) && [p.l, p.r].includes(st.with)); focusCell = me?.id ?? P.all[0]?.id; const th = L.phone ? 5 : 7;
  G.cells.replaceChildren(...P.order.map((c, i) => s("text", { class: "who", x: S.x0 + i * S.w + (L.phone ? 3 : S.w * .12), y: S.top + i * S.h + S.h * .5 + 6 + (i === 0 ? S.h * .18 : 0) }, place(c).replace(" County", ""))),
    ...P.all.map((p) => s("g", { class: "cell", role: "button", tabindex: p.id === focusCell ? 0 : -1, "data-pair": p.id, "data-how": p.how, "aria-label": `${place(p.l)} and ${place(p.r)}: ${p.how === "opposite" ? "opposite order" : p.how === "tie" ? "a tie in one source" : "same order"}. ${KS.map((k) => `${src9(k).name} ${p[k].d ? `${pts(p[k].d)} higher in ${place(p[k].high)}` : "the same"}`).join(", ")}`, onclick: () => open(p) },
      s("rect", { class: "bed", x: S.x0 + p.i * S.w + 1.5, y: S.top + p.j * S.h + 1.5, width: Math.max(0, S.w - 3), height: S.h - 3 }), p === me ? s("rect", { class: "mine", x: S.x0 + p.i * S.w + 1.5, y: S.top + p.j * S.h + 1.5, width: Math.max(0, S.w - 3), height: S.h - 3 }) : null,
      p === me ? null : KS.map((k) => { const [x1, y1, x2, y2] = cellLine(S, p, k); return s("line", { x1, y1, x2, y2, "stroke-width": th, style: `stroke:${p.how !== "opposite" ? `color-mix(in oklab, ${color(k)} 26%, var(--paper))` : color(k)}` }); }))));
}
const open = (p) => state.set({ county: p.l, with: p.r, view: "", tract: "" });
G.cells.addEventListener("keydown", (e) => { const id = e.target.dataset?.pair; if (!id) return; const p = P.all.find((x) => x.id === id); if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(p); $("turn").focus({ preventScroll: true }); return; } const [di, dj] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? []; if (di === undefined) return; e.preventDefault(); const to = P.all.find((x) => x.i === p.i + di && x.j === p.j + dj); if (!to) return; e.target.setAttribute("tabindex", -1); const n = G.cells.querySelector(`[data-pair="${to.id}"]`); n.setAttribute("tabindex", 0); n.focus(); });
$("turn").onclick = () => state.set({ view: st.view ? "" : "pairs" });

/* ---------- choosing ---------- */
const miniOf = (t) => { const [a, b] = KS.map((k) => lean(t, k, st.county, st.with)), most = Math.max(...pairs(t).all.flatMap((p) => [Math.abs(p.a.d), Math.abs(p.b.d)])) || 1; return s("svg", { width: 72, height: 40, "aria-hidden": "true" }, [[a, "a", 30], [b, "b", 11]].map(([e, k, y]) => { const z = e ? e.d / most * 17 : 0; return s("line", { x1: 4, x2: 68, y1: y + z / 2, y2: y - z / 2, stroke: color(k, t), "stroke-width": 6 }); })); };
function chooseTopic() {
  openSheet($("question"), h("div", { "aria-label": "Question" }, TOPICS.map((t) => { const [a, b] = KS.map((k) => lean(t, k, st.county, st.with)); return h("button", { class: "k-row l-q", type: "button", "data-topic": t.id, "aria-pressed": String(t === T), onclick: () => { closeSheet(true); state.set({ topic: t.id }); } }, miniOf(t), h("span", {}, t.name, h("small", {}, `${src9("a", t).name}, ${src9("b", t).name}${a && b ? `: ${a.d * b.d < 0 ? "opposite" : a.d && b.d ? "same order" : "a tie"}` : ""}`))); })));
}
/** The nine counties open over the drawing when they do not all fit under the name. */
const above = (word) => { let y = null; return { getBoundingClientRect() { const b = word.getBoundingClientRect(), high = word.ownerDocument.querySelector(".k-sheet:not([hidden])")?.offsetHeight ?? 0, full = Math.max(high, y ?? 0); y = full; return L.phone || innerHeight - b.bottom - 24 > full || b.top - 24 < full ? b : { bottom: b.top - full - 20 }; } }; };
function choosePlace(i) {
  const mine = i ? st.with : st.county, other = i ? st.county : st.with, order = [...CS].sort((x, y) => place(x).localeCompare(place(y))), type = find({ placeholder: "County or state", "aria-label": "Find a county", oninput: () => fill(type.input.value) }), body = h("div");
  const fill = (w) => { const f = w.trim().toLowerCase(), hit = order.filter((c) => `${place(c)} ${stateOf(c)} ${c.startsWith("42") ? "pa" : "nj"}`.toLowerCase().split(" ").some((x) => x.startsWith(f)) || place(c).toLowerCase().startsWith(f)); body.replaceChildren(...(hit.length ? hit.map((c) => h("button", { class: "k-row l-c", type: "button", "data-place": c, "aria-pressed": String(c === mine), onclick: () => { closeSheet(true); if (c !== mine) state.set(c === other ? { county: st.with, with: st.county } : i ? { with: c, tract: "" } : { county: c, tract: "" }); } }, h("span", {}, place(c)), ...KS.map((k) => { const r = get(T, k, c); return h("span", { style: { "--c": color(k) } }, r ? pct(r.v) : "not reported"); }))) : [h("p", { class: "l-heads" }, "No county by that name")])); };
  fill(""); openSheet($(i ? "place-b" : "place-a"), h("div", { "aria-label": i ? "Second place" : "First place" }, type.el, h("div", { class: "l-c l-heads" }, h("span", {}, `In place of ${place(mine)}`), ...KS.map((k) => h("span", { style: { "--c": color(k) } }, src9(k).short))), body), { below: above($(i ? "place-b" : "place-a")), ...(matchMedia("(pointer: coarse)").matches ? {} : { focus: type.input }) });
}
G.lands.addEventListener("click", (e) => { const id = e.target.dataset?.tract; if (id && !e.target.classList.contains("none")) { look = ""; state.set({ tract: id === st.tract ? "" : id }); } });
G.lands.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; const n = e.target, id = n.classList?.contains("t") && !n.classList.contains("none") ? n.dataset.tract : ""; if (id !== look) { look = id; mark(); ends(); } }); G.lands.addEventListener("pointerleave", () => { if (look) { look = ""; mark(); ends(); } });

/* ---------- lists, download, source ---------- */
const fig = (k, r) => (r ? r.v : UNREPORTED), rangeOf = (r) => (r && r.lo !== null ? { low: ones(r.lo), high: ones(r.hi) } : gap("na", "no range published"));
const col = (k, value) => ({ id: k, get head() { return src9(k).short; }, unit: "%", get of() { return src9(k).when; }, decimals: 1, value, always: true, get means() { return `${T[k].all}; ${src9(k).how}`; } });
const diff = (a, b) => (a && b ? ones(ones(b.v) - ones(a.v)) : NA);
const facts = (k, r) => (!r ? [] : [...(r.lo !== null ? [[`${src9(k).short}, ${src9(k).level}% range`, rangeOf(r), "%", 1]] : []), ...(r.n !== undefined ? [[`${src9(k).short}, with it`, Math.round(r.n), T.people], [`${src9(k).short}, out of`, Math.round(r.d), T.people]] : [])]);
const apart9 = (a, b) => { const d = diff(a, b); return typeof d !== "number" ? [] : [[minus(), d ? `${src9(d > 0 ? "b" : "a").short} ${pts(d)} higher` : "the same"]]; }, minus = () => `${src9("b").tiny} minus ${src9("a").tiny}`;
const adjusted = (c) => { const r = aged(T) && get(T, "aged", c); return r ? [["CDC model, adjusted for age", r.v, "%", 1], ["CDC model, adjusted for age, 95% range", { low: r.lo, high: r.hi }, "%", 1]] : []; };
const alone = (c) => { const r = get(T, "alone", c); return r ? [[`Census survey, ${yearOf(T)} alone`, r.v, "%", 1], [`Census survey, ${yearOf(T)} alone, 90% range`, rangeOf(r), "%", 1]] : []; };
const census = (g) => (T.a.table ? [[`Census table ${T.a.table}`, `https://data.census.gov/table/ACSDT5Y2024.${T.a.table}?g=${g}`]] : []), sourceUrl = (k, tract) => src.find((d) => d.id === (T[k].table ? `regional:acs-2024-${T[k].ds}` : tract ? "regional:cdc-ai6z-tcin" : SOURCES[T[k].s].ds))?.source_url;
const originals = (g, tract, id) => [...census(g), ...KS.filter((k) => !T[k].table && (!tract || T[k].tract)).map((k) => (T[k].s === "cdc" ? [id ? `CDC PLACES, this ${tract ? "tract" : "county"}` : "CDC PLACES, 2024 release", id ? `https://data.cdc.gov/resource/${tract ? "ai6z-tcin" : "fu4u-a9bh"}.json?locationid=${id}&measureid=${T[k].code}` : sourceUrl(k, tract)] : ["County Health Rankings, 2025", sourceUrl(k, tract)]))];
const COLS = {};
const counties = rowsOf({ name: "Counties", things: ["county", "counties"], sort: ["a", "down"], columns: (COLS.counties = [{ id: "name", head: "County", value: (r) => place(r.id) }, col("a", (r) => fig("a", get(T, "a", r.id))), col("b", (r) => fig("b", get(T, "b", r.id))), { id: "gap", get head() { return minus(); }, unit: "points", decimals: 1, value: (r) => diff(get(T, "a", r.id), get(T, "b", r.id)), means: "second source minus first, from the figures as shown" }, { id: "state", head: "State", value: (r) => stateOf(r.id), record: true }]),
  record: (r) => ({ ids: [["County FIPS", r.id]], facts: [...KS.flatMap((k) => facts(k, get(T, k, r.id))), ...adjusted(r.id), ...alone(r.id), ...apart9(get(T, "a", r.id), get(T, "b", r.id))], links: originals(`050XX00US${r.id}`, false, r.id) }) });
const tip = (k) => (r) => (r[k].high ? `${place(r[k].high)}, ${pts(r[k].d)}` : "the same");
const every = rowsOf({ name: "Pairs of counties", things: ["pair of counties", "pairs of counties"], sort: ["how", "up"], onchoose: (id) => { const p = P.all.find((x) => x.id === id); if (p) state.set({ county: p.l, with: p.r, tract: "" }); }, columns: (COLS.pairs = [{ id: "name", head: "Pair", value: (p) => `${place(p.l).replace(" County", "")} and ${place(p.r).replace(" County", "")}`, width: 170 }, { id: "how", head: "Order", value: (p) => (p.how === "opposite" ? "opposite" : p.how === "tie" ? "tie in one source" : "same") , width: 92, order: ["opposite first", "same first"] }, ...KS.map((k) => ({ id: k, get head() { return `Higher, ${src9(k).short}`; }, value: tip(k), width: 150 })), ...KS.map((k) => ({ id: `${k}m`, get head() { return `Ranges, ${src9(k).short}`; }, value: (p) => (p[k].meet === null ? gap("na", "no range published") : p[k].meet ? "overlap" : "apart"), record: true }))]),
  record: (p) => ({ facts: KS.flatMap((k) => [p.l, p.r].map((c) => [`${place(c)}, ${src9(k).short}`, get(T, k, c).v, "%", 1])), links: originals(`050XX00US${p.l},050XX00US${p.r}`) }) });
const tractList = rowsOf({ name: "Census tracts", things: ["census tract", "census tracts"], sort: ["a", "down"], onchoose: (id) => state.set({ tract: id ?? "" }), onpoint: (id) => { look = id ?? ""; mark(); ends(); }, columns: (COLS.tracts = [{ id: "name", head: "Census tract", value: (r) => tractName(r.id), width: 190, means: "the municipality or Philadelphia neighborhood that holds most of the tract" }, col("a", (r) => r.a?.v ?? (small?.a ? gap("na", "no figure") : gap("na", "county only"))), col("b", (r) => r.b?.v ?? (small?.b ? gap("na", "no figure") : gap("na", "county only"))), { id: "range", get head() { return `${src9("a").short}, ${src9("a").level}% range`; }, unit: "%", decimals: 1, value: (r) => (r.a ? rangeOf(r.a) : gap("na", "no figure")), means: "worked out here from the published margins" }, { id: "base", head: "Census survey, out of", get unit() { return T.people; }, decimals: 0, value: (r) => (T.a.table ? r.a?.d ?? gap("na", "no figure") : NA), means: "people the census share is worked out from" }, { id: "gap", get head() { return minus(); }, unit: "points", decimals: 1, value: (r) => diff(r.a, r.b), means: "second source minus first, from the figures as shown" }, { id: "county", head: "County", value: (r) => place(r.id.slice(0, 5)), record: true }]),
  record: (r) => ({ ids: [["Tract GEOID", r.id]], facts: [...KS.flatMap((k) => facts(k, r[k])), ...apart9(r.a, r.b), ["County", place(r.id.slice(0, 5))]], links: originals(`1400000US${r.id}`, true, r.id) }) });
const listOf = (v) => (v === "opposite" ? "pairs" : v), LISTS = { counties, pairs: every, tracts: tractList };
for (const [k, l] of Object.entries(LISTS)) l.onopen = (is) => { if (is) { if (listOf(st.list) !== k) state.set({ list: k }); } else queueMicrotask(() => { if (listOf(st.list) === k && !l.isOpen) state.set({ list: "" }); }); }; // one list in the place of another is one step
const openList = (k) => { loud = true; state.set(k === "tracts" && !st.shade ? { list: k, shade: "a" } : { list: k }); };
function fillLists() {
  const only = st.list === "opposite"; counties.set({ rows: CS.map((id) => ({ id })), columns: COLS.counties }); every.set({ columns: COLS.pairs, rows: only ? P.opposite : P.all, total: P.all.length, only: only ? { says: "pairs in opposite order", clear: () => state.set({ list: "pairs" }) } : null, chosen: P.all.find((p) => [p.l, p.r].includes(st.county) && [p.l, p.r].includes(st.with))?.id ?? null });
  tractList.set({ columns: COLS.tracts.filter((c) => T.b.tract || !["b", "gap"].includes(c.id)), rows: [st.county, st.with].flatMap((c) => shapes.get(c).tracts.map((t) => ({ id: t.id, a: tractFig(t.id, "a"), b: tractFig(t.id, "b") }))), chosen: st.tract || null });
}
function save() {
  const k = listOf(st.list) || "counties", open = LISTS[k], rg = (get9) => KS.flatMap((x) => [{ head: `${src9(x).name}, ${src9(x).level}% range`, unit: "%", value: (r) => { const f = get9(r, x); return f && f.lo !== null ? { low: f.lo, high: f.hi } : k === "tracts" ? gap("na", small?.[x] ? "no figure" : "county only") : UNREPORTED; } }]);
  const extra = k === "counties" ? [{ head: "On the page", value: (r) => (r.id === st.county ? "first place" : r.id === st.with ? "second place" : "no") }, { head: "County FIPS", value: (r) => `county ${r.id}` }, ...rg((r, x) => get(T, x, r.id)), ...(aged(T) ? [{ head: "CDC model, adjusted for age", unit: "%", value: (r) => get(T, "aged", r.id)?.v ?? UNREPORTED }, { head: "CDC model, adjusted for age, 95% range", unit: "%", value: (r) => { const f = get(T, "aged", r.id); return f ? { low: f.lo, high: f.hi } : UNREPORTED; } }] : []), { head: `Census survey, ${yearOf(T)} alone`, unit: "%", value: (r) => get(T, "alone", r.id)?.v ?? UNREPORTED }, { head: `Census survey, ${yearOf(T)} alone, 90% range`, unit: "%", value: (r) => { const f = get(T, "alone", r.id); return f ? { low: f.lo, high: f.hi } : UNREPORTED; } }] : k === "tracts" ? [{ head: "Census tract ID", value: (r) => `tract ${r.id}` }, ...rg((r, x) => r[x])] : KS.flatMap((x) => [{ head: `${src9(x).name}, second place minus first`, unit: "points", value: (p) => p[x].d }]);
  const cols = { counties: ["name", "state", "a", "b", "gap"], pairs: ["name", "how", "a", "b", "am", "bm"], tracts: ["name", "county", "a", "b", "base", "gap"] }[k].map((id) => COLS[k].find((c) => c.id === id));
  download({ file: `two-answers-${T.id}-${k}`, what: `${T.name}, two sources, ${k === "tracts" ? `census tracts in ${place(st.county)} and ${place(st.with)}` : k === "pairs" ? "every pair of the nine counties" : "nine counties around Philadelphia"}`, choices: { Question: T.name, "First place": `${place(st.county)}, ${stateOf(st.county)}`, "Second place": `${place(st.with)}, ${stateOf(st.with)}`, Answer: cite() }, shown: open.says, dates: KS.map((x) => `${src9(x).name}: ${src9(x).when}`).join("; "), address: location.href, definitions: [T.what, ...(aged(T) ? ["Not adjusted for age, in either source, unless a heading says so."] : []), ...(k === "pairs" ? KS.map((x) => `${src9(x).name}: ${T[x].all}. ${src9(x).how}`) : []), "The two sources use different ranges, 90% for the Census survey and 95% for the others. Census ranges use the approximate proportion formula with margins for both counts."], source: KS.map((x) => `${src9(x).name}: ${sourceUrl(x, k === "tracts" && T[x].tract)}`), columns: [...cols, ...extra], rows: open.rows });
}
function source() {
  return { cite: cite(), from: KS.map((k) => [h("b", {}, `${src9(k).name}: `), link(T[k].table ? `American Community Survey, table ${T[k].table}` : T[k].s === "cdc" ? "CDC PLACES, 2024 release" : "2025 release", sourceUrl(k)), `, ${src9(k).when}. ${src9(k).how}`]), counted: [T.what + ".", ...(aged(T) ? ["Neither figure is adjusted for age. CDC also publishes adjusted figures; the county list and the download give them."] : []), `The county list and the download also give the Census survey for ${yearOf(T)} alone, the year of the other source.`, ...KS.map((k) => [h("b", {}, `${src9(k).name}: `), `${T[k].all}.`])],
    marks: [h("span", {}, "The bubble goes to the side of the higher county. Between the lines, the published ranges of the two counties overlap; past a line, they are apart. Census ranges use the approximate proportion formula with margins for both counts. Overlap alone cannot establish a statistical difference."), h("span", {}, "Gray lines on the land: nobody counted, or no figure published. Each county is drawn to its own scale.")],
    credit: "Source: U.S. Census Bureau, American Community Survey 5-year and 1-year estimates; not endorsed or certified by the Census Bureau. Centers for Disease Control and Prevention, PLACES, free at data.cdc.gov; no endorsement by CDC, ATSDR, HHS or the U.S. Government is implied. University of Wisconsin Population Health Institute, County Health Rankings & Roadmaps 2025; no affiliation or endorsement is implied." };
}

/* ---------- putting it together ---------- */
let turnNo = 0, hush = 0;
async function update(v, changed, ms) {
  const was = st, next = clean(v); if (JSON.stringify(next) !== JSON.stringify(v)) return void state.set(next, { replace: true });
  const no = ++turnNo, fresh = !was || !L, topic = fresh || was.topic !== next.topic || !P, places = fresh || was.county !== next.county || was.with !== next.with; st = { ...next }; T = TOPICS.find((t) => t.id === st.topic); if (topic) { P = pairs(T); const mean = (k) => CS.reduce((a, c) => a + (get(T, k, c)?.v ?? 0), 0); P.over = mean("a") > mean("b"); } if (sheetOpen()) closeSheet(); if (!fresh && miss) { miss = ""; $("miss").textContent = ""; }
  if (topic || places) small = null; if (fresh || topic || places || was.view !== next.view || !was.shade !== !next.shade) { if (!fresh && (was.view !== next.view || !was.shade !== !next.shade) && !still.matches) { page.classList.add("l-moving"); clearTimeout(hush); hush = setTimeout(() => page.classList.remove("l-moving"), 440); } arrange(ms); } else { lands(); words(); draw(); ends(); put(); }
  if (!fresh && (topic || places || was.view !== next.view)) announce(st.view ? `${T.name}: ${P.opposite.length} of ${P.all.length} pairs in opposite order, ${P.clear.length} with ranges apart in both sources.` : `${T.name}. ${verdict()}. ${KS.map(sentence).join(" ")}`);
  syncList(); acts.changed(!state.isDefault()); if (!small) { const got = await tracts(T, [st.county, st.with]); if (no !== turnNo && (T.id !== state.value.topic || ![st.county, st.with].every((c) => [state.value.county, state.value.with].includes(c)))) return; small = got; paint(); key(); ends(); put(); fillLists(); } else fillLists();
}
function arrange(ms) {
  L = layout(); L.dom = domain(T); L.stairs = stairs(); L.pale = st.view && P.all.find((p) => [p.l, p.r].includes(st.county) && [p.l, p.r].includes(st.with))?.how !== "opposite"; page.classList.toggle("l-pairs", !!st.view); page.classList.toggle("l-solo", !st.view); aim = target(); L.vial = vial(); if (L.phone) { const was9 = now; now = aim; between(); now = was9; } ground(); cells(); words(); if (L.phone) L.landTop = L.keyY + $("glass").offsetHeight + 24 + $("turn").offsetHeight + 62; lands(); if (L.phone && st.view && $("say").offsetHeight !== L.sayHigh) { L.sayHigh = $("say").offsetHeight; L.stairs = stairs(); aim = target(); cells(); words(); } ends(); put(); for (const id of ["left", "right"]) $(id).hidden = !!st.view; travel(ms);
}
const syncList = () => { for (const k in LISTS) { const l = LISTS[k]; if (listOf(st.list) === k && !l.isOpen) { fillLists(); l.open(acts.list, { quiet: !loud }); } } loud = false; if (!st.list) for (const l of Object.values(LISTS)) if (l.isOpen) l.close(); };
/** What an address asked for that is not here, in words. */
function lost(p) {
  const c = ["county", "with"].map((k) => p.get(k)).filter((x) => x && !CS.includes(x)).map((x) => x.slice(0, 24)), t = p.get("topic"), to = clean(state.value);
  if (c.length) return `${c.join(" and ")} ${c.length > 1 ? "are" : "is"} not among the nine counties; showing ${bare(to.county)} and ${bare(to.with)}.`;
  const tr = p.get("tract"); if (tr && !to.tract) return `Census tract ${tr.slice(0, 11)} is not in ${bare(to.county)} or ${bare(to.with)}.`;
  return t && !TOPICS.some((x) => x.id === t) ? `There is no question “${t.slice(0, 24)}”. Showing ${TOPICS.find((x) => x.id === to.topic).name.toLowerCase()}.` : "";
}
try {
  const [geo, co, names, s9] = await Promise.all([loadGeo("tracts-2020"), loadGeo("counties"), fetch(resourceBase + "health-estimates/places.json").then((r) => r.json()), q("sources"), load(), ...["400", "600"].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`).catch(() => []))]);
  town = names; src = s9; outline([geo, co]); acts = corner({ reset: () => state.reset(), source, download: save, list: [counties, every, tractList] }); page.append(acts.el);
  st = null; miss = lost(new URLSearchParams(location.search)); mend(state, clean); state.subscribe((v, ch) => { update(v, ch).catch(fail); }); let seen = false; try { seen = sessionStorage.getItem("health-estimates") === "1"; sessionStorage.setItem("health-estimates", "1"); } catch {}
  await update(state.value, null, 0);
  if (!seen && !embedded && !still.matches && !st.view) { for (const k of KS) if (now[k]) { const z = now[k], m = (z.y1 + z.y2) / 2; Object.assign(z, { y1: m, y2: m, pos: 0 }); } draw(); travel(1000); } // once: both levels start level, then tip
  new ResizeObserver(() => { if (L && Math.max(280, page.clientWidth) !== L.W) arrange(0); }).observe(page); addEventListener("resize", () => { if (L) arrange(0); });
  requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add("l-live"))); ready();
} catch (e) { fail(e); }
