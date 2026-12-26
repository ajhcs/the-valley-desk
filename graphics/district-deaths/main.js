import { graphicPath } from "../shared/edition.js";
// Eighteen districts, each drawn a second and a third time at the size of its deaths: once for the year before, once for the year now.
import { h, s, fmt, createState, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, answer, say, who, agree, round, download, gap, figure, isGap, nearest } from "../shared/evidence.js";
import { matches } from "../shared/names.js";
import * as D from "./data.js";
import { layout, SPOTS, openSpots, tie, clamp } from "./layout.js";
import { drawYears } from "./years.js";

const $ = (id) => document.getElementById(id), stage = $("stage"), city = $("city"), still = matchMedia("(prefers-reduced-motion: reduce)");
const state = createState({ cause: "overdose", measure: "rate", district: "river-wards", with: "north", since: 2017, year: 2024, view: "city", list: false, sort: "", find: "" });
const MEASURES = { rate: { unit: "per 100,000", head: "Deaths per 100,000 residents", tail: ", adjusted for age", d: 1 }, deaths: { unit: "deaths", head: "Deaths of residents", tail: "", d: 0 } };
const key2 = (m) => (m === "rate" ? "rate" : "n"), other = (m) => (m === "rate" ? "deaths" : "rate");
const val = (v, d, y, m = v.measure) => D.value(v.cause, m, d, y), name = (d) => (d === D.CITY ? "Philadelphia" : D.byId.get(d).name), num = (x, m) => figure(x, "", MEASURES[m].d), prelim = (y) => (D.districts.some((d) => D.at(state.value.cause, d.id, y).p) ? " preliminary" : "");
const NOUN = (v) => D.CAUSES[v.cause][1].replace(/^Deaths/, "deaths");

/* ---------- the drawing's parts, one set for each district ---------- */
const defs = s("defs", {}, ["now", "pale"].map((k) => s("pattern", { id: `few-${k}`, width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 5, height: 5, class: `c-few-${k}-bg` }), s("line", { x1: 1.25, x2: 1.25, y2: 5, class: `c-few-${k}` }))), s("pattern", { id: "held", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("line", { x1: 1, x2: 1, y2: 6, class: "c-held" })));
const under = s("g", { "aria-hidden": "true" }), axes = s("g", { class: "c-axes", "aria-hidden": "true" }), marks = s("g", {}), names = s("g", { class: "c-names", "aria-hidden": "true" }), whole = s("g", { class: "c-name is-city" }), M = new Map();
city.append(defs, under, axes, marks, names); names.append(whole);
function build() {
  for (const d of D.districts) {
    const land = s("path", { class: "c-land", "data-land": d.id }), stem = s("line", { class: "c-stem" }), now = s("path", { class: "c-now" }), then = s("path", { class: "c-then" }), hit = s("path", { class: "c-hit" }), lead = s("path", { class: "c-lead" }), text = s("g", { class: "c-name", "data-name": d.id }), g = s("g", { class: "c-mark", "data-d": d.id, role: "button", tabindex: "-1" }, stem, now, then, hit);
    under.append(land); marks.append(g); names.append(s("g", {}, lead, text)); M.set(d.id, { d, land, stem, now, then, hit, lead, text, g });
  }
}
const pathOf = (d, x, y, r) => (r < .3 ? "" : `M${d.ring.map(([a, b]) => `${(x + (a - d.x) * r).toFixed(1)} ${(y + (b - d.y) * r).toFixed(1)}`).join("L")}Z`);
/** A district on its way to being a plain dot: q runs from 0, its own outline, to 1, a circle. */
const DOT = 6, softened = (d, x, y, r, q) => { if (q <= 0) return pathOf(d, x, y, r); if (q >= 1) return `M${(x - DOT).toFixed(1)} ${y.toFixed(1)}a${DOT} ${DOT} 0 1 0 ${2 * DOT} 0a${DOT} ${DOT} 0 1 0 ${-2 * DOT} 0Z`; return `M${d.ring.map(([a, b]) => { const u = a - d.x, w = b - d.y, z = Math.hypot(u, w) || 1; return `${(x + lerp(u * r, u / z * DOT, q)).toFixed(1)} ${(y + lerp(w * r, w / z * DOT, q)).toFixed(1)}`; }).join("L")}Z`; };
const measured = new Map(), pen = document.createElement("canvas").getContext("2d");
const width = (t, font) => { const k = `${font}|${t}`; if (!measured.has(k)) { pen.font = `${font} "IBM Plex Sans"`; measured.set(k, pen.measureText(t).width); } return measured.get(k); };
/** A name in one line, or two when it is long. */
const lines = (t, one) => { const w = t.split(" "); if (one || t.length < 12 || w.length < 2) return [t]; return w.length === 3 ? [`${w[0]} ${w[1]}`, w[2]] : w; };

/* ---------- where every part belongs for one state ---------- */
let L, now = null, frame = 0, ghost = "";
/** The city's own rate in the two years, or null: a count of the whole city is no measure for a district. */
const wholeAt = (v) => { const x = [v.since, v.year].map((y) => val(v, D.CITY, y)); return v.measure === "rate" && x.every((n) => n !== null) ? x : null; };
function target(v) {
  const P = new Map(), W = L.map?.w ?? 0, k = D.perUnit(v.cause, v.measure), pair = [v.district, v.with];
  if (L.city) for (const d of D.districts) {
    const a = val(v, d.id, v.since), b = val(v, d.id, v.year), x = L.map.x + d.x * W, y = L.map.y + d.y * W, r = (q) => (q === null ? 0 : Math.sqrt(q * k / d.A) * W);
    P.set(d.id, { a, b, x, y, r: r(b), o: b === null ? 0 : 1, tx: x, ty: y, tr: r(a), to: a === null ? 0 : 1, land: 1, stem: 0, dot: 0 });
  }
  else {
    const [lo, hi] = L.scale, { x: X, y: Y, s: S } = L.plot, X1 = (q) => X + (q - lo) / (hi - lo) * S, Y1 = (q) => Y + S - (q - lo) / (hi - lo) * S, size = clamp(S / 19, 19, 27); let i = 0;
    for (const d of D.districts) {
      const a = val(v, d.id, v.since), b = val(v, d.id, v.year), r = size / Math.sqrt(d.A), own = pair.includes(d.id) || ghost === d.id;
      if (a === null || b === null) { const p = L.out[i++]; P.set(d.id, { a, b, x: p.x, y: p.y, r: 0, o: 1, tx: p.x, ty: p.y, tr: 0, to: 0, land: 0, stem: 0, dot: 0, out: p }); }
      else P.set(d.id, { a, b, x: X1(a), y: Y1(b), r, o: 1, tx: X1(a), ty: Y1(a), tr: 0, to: 0, land: 0, stem: own ? 1 : 0, dot: own ? 0 : 1 });
    }
  }
  return P;
}
/** What is known of a district that has only one of the two years. */
const known = (v, id) => { const a = val(v, id, v.since), b = val(v, id, v.year); return a !== null ? `${num(a, v.measure)} in ${v.since}` : b !== null ? `${num(b, v.measure)} in ${v.year}` : ""; };
const outWide = (v, d) => { const t = known(v, d.id); return width(d.name, "600 13px") + (t ? 7 + width(t, "400 13px") : 0); };
/** Those left out of the picture of two years, in rows under it. */
function outside(v, w) {
  const all = D.districts.filter((d) => val(v, d.id, v.since) === null || val(v, d.id, v.year) === null); let x = 0, row = 0; const at = all.map((d) => { const need = 26 + outWide(v, d) + 20; if (x && x + need - 20 > w) { x = 0; row++; } const p = { d, x: x + 10, row }; x += need; return p; });
  return { at, h: all.length ? 34 + (row + 1) * 26 : 0 };
}
function plan() {
  const v = state.value, W = stage.clientWidth, H = innerHeight, phone = W < 700, isCity = v.view === "city";
  stage.dataset.size = phone ? "phone" : W >= 1100 ? "wide" : "mid"; stage.dataset.view = v.view; stage.style.setProperty("--m", `${phone ? 20 : clamp(W * .078, 36, 112)}px`);
  const box = (id) => { const e = $(id); return { w: e.offsetWidth, h: e.offsetHeight }; }, head = $("head").offsetTop + $("head").offsetHeight;
  L = layout({ W, H, city: isCity, head, pair: box("pair"), key: box("key"), views: box("views"), away: box("away"), spare: (w) => outside(v, w).h });
  if (!isCity) {
    const all = wholeAt(v), [lo, hi] = D.reach(v.cause, v.measure, [v.since, v.year]).map((x, i) => (all ? Math[i ? "max" : "min"](x, ...all) : x)), t = D.steps(lo, hi, L.phone ? 5 : 7); L.ticks = t; L.scale = [t[0], t.at(-1)];
    const o = outside(v, L.phone ? L.W - 2 * L.m : L.plot.s + 40), x0 = L.phone ? L.m : L.plot.x; L.outTop = L.plot.y + L.plot.s + 56; L.out = o.at.map((p) => ({ d: p.d, x: x0 + p.x, y: L.outTop + 24 + p.row * 26 }));
  }
  stage.style.height = `${L.H}px`; acts.el.classList.toggle("k-held", !L.phone && L.H > H + 4 && !document.documentElement.classList.contains("k-foot")); // in a short window the four acts stay in reach
  city.setAttribute("viewBox", `0 0 ${W} ${L.H}`); city.style.height = `${L.H}px`;
  for (const id of ["pair", "views", "key", "years", "away"]) { const p = L[id], e = $(id); e.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`; if (id === "years" || id === "pair") e.style.width = `${p.w}px`; }
}

/* ---------- drawing it ---------- */
function paint(P, v, moving = false) {
  const pair = [v.district, v.with];
  for (const [id, p] of P) {
    const m = M.get(id), d = m.d, A = D.at(v.cause, id, v.since), B = D.at(v.cause, id, v.year), on = pair.includes(id);
    m.land.setAttribute("d", L.map ? pathOf(d, L.map.x + d.x * L.map.w, L.map.y + d.y * L.map.w, L.map.w) : m.land.getAttribute("d") ?? ""); m.land.style.opacity = p.land; m.land.setAttribute("class", `c-land${p.b === null ? (B.why === "withheld" ? " is-held" : " is-none") : ""}`); m.g.classList.toggle("is-near", ghost === id);
    if (B.why === "withheld" && p.land) m.land.style.setProperty("--fill", "url(#held)"); else m.land.style.removeProperty("--fill");
    m.now.setAttribute("d", p.out ? pathOf(d, p.x - 2, p.y, 14 / Math.sqrt(d.A)) : softened(d, p.x, p.y, p.r, p.dot)); m.now.style.opacity = p.o; m.now.setAttribute("class", `c-now${on ? " is-on" : ""}${D.weak(B, v.measure) ? " is-few" : ""}${p.out ? (A.why === "withheld" || B.why === "withheld" ? " is-out" : " is-out is-none") : ""}`);
    m.then.setAttribute("d", p.out ? "" : pathOf(d, p.tx, p.ty, p.tr)); m.then.style.opacity = p.to; m.then.setAttribute("class", `c-then${on ? " is-on" : ""}${D.weak(A, v.measure) ? " is-few" : ""}`);
    for (const [k, q] of [["x1", p.tx], ["y1", p.ty], ["x2", p.x], ["y2", p.y]]) m.stem.setAttribute(k, q.toFixed(1)); m.stem.style.opacity = p.stem; m.stem.setAttribute("class", `c-stem${on ? " is-on" : ""}`);
    m.hit.setAttribute("d", p.land > .5 ? m.land.getAttribute("d") : p.out ? `M${p.x - 13} ${p.y - 13}h${34 + outWide(v, d)}v26h${-34 - outWide(v, d)}Z` : `M${p.x - 20} ${p.y - 20}h40v40h-40Z`);
    m.g.setAttribute("aria-pressed", String(id === v.district || id === v.with)); m.g.setAttribute("aria-label", tells(id, v)); if (on !== m.top) { m.top = on; if (on) marks.append(m.g); }
  }
  if (!moving) write(P, v, pair); names.style.opacity = moving ? 0 : 1;
}
const word = (v, id, y, m = v.measure) => { const x = val(v, id, y, m); return x === null ? D.missing(v.cause, id, y).word : num(x, m); };
const tells = (id, v) => `${name(id)}: ${word(v, id, v.since)} in ${v.since}, ${word(v, id, v.year)} in ${v.year}${val(v, id, v.year) === null ? "" : `, ${MEASURES[v.measure].unit}`}. ${id === v.district || id === v.with ? "Open its years" : `Compare with ${name(v.district)}`}`;
/** Nearest corner of a shape to a point, so a line ends on what it names. */
const reachOf = (p, d, x, y) => { let best = null, far = Infinity; const useNow = p.r >= p.tr, r = Math.max(p.r, p.tr) || (L.map ? L.map.w * .3 : 20), cx = useNow ? p.x : p.tx, cy = useNow ? p.y : p.ty; for (const [a, b] of d.ring) { const q = [cx + (a - d.x) * r, cy + (b - d.y) * r], z = Math.hypot(q[0] - x, q[1] - y); if (z < far) { far = z; best = q; } } return best; };
/** What a name says over it on the city: the later figure, or both years for the one under the pointer and, on a phone, for the chosen two. */
const weigh = (b) => (/c-v/.test(b.c) && !/then/.test(b.c) ? 600 : 400);
function figures(v, id, both, size) {
  const bit = (y, c) => { const x = val(v, id, y), big = x === null ? 13 : size; return { t: x === null ? D.missing(v.cause, id, y).word : num(x, v.measure), big, c: `${x === null ? "" : "c-v"}${both ? ` is-${c}` : ""}` }; }, bits = [...(both ? [bit(v.since, "then")] : []), bit(v.year, "now")], gap = both && size < 20 ? size < 16 ? 5 : 7 : 9; if (bits.length > 1 && bits[0].t === bits[1].t && val(v, id, v.since) === null) { bits.shift(); bits[0].c = ""; }
  return { bits, gap, big: Math.max(...bits.map((b) => b.big)), wide: bits.reduce((w, b) => w + width(b.t, `${weigh(b)} ${b.big}px`), gap * (bits.length - 1)) };
}
function print(m, f, parts, x, y, side, ns, lh, tall) {
  const left = side === "s" ? x : side === "e" ? x - f.wide : x - f.wide / 2, top = y - tall / 2; let at = left;
  for (const b of f.bits) { m.text.append(s("text", { class: b.c, x: f.bits.length > 1 ? at : x, y: top + f.big * .82, "text-anchor": f.bits.length > 1 ? "start" : { s: "start", m: "middle", e: "end" }[side], style: `font-size:${b.big}px` }, b.t)); at += width(b.t, `${weigh(b)} ${b.big}px`) + f.gap; }
  m.text.append(...parts.map((t, i) => s("text", { x, y: top + f.big + 1 + ns * .8 + i * lh, "text-anchor": { s: "start", m: "middle", e: "end" }[side], style: `font-size:${ns}px` }, t)));
}
const boxOf = (id) => { const e = $(id), p = L[id]; return [p.x - 6, p.y - 6, p.x + e.offsetWidth + 6, p.y + e.offsetHeight + 6]; };
function write(P, v, pair) {
  whole.replaceChildren(); for (const m of M.values()) { m.text.replaceChildren(); m.lead.setAttribute("d", ""); }
  if (L.city) writeCity(P, v, pair); else writeYears(P, v, pair);
}
function writeCity(P, v, pair) {
  const boxes = [], ties = [], loose = [], shows = D.shownIn(v.cause, v.year);
  const draw = (id, f, parts, x, y, side, ns, lh, tall) => { const m = M.get(id), l = tie([x, y, side], f, tall, P.get(id), L.map, m.d, reachOf); m.lead.setAttribute("d", `M${l.map((q) => q.map((z) => z.toFixed(1)).join(" ")).join("L")}`); print(m, f, parts, x, y, side, ns, lh, tall); ties.push(l); const x0 = side === "s" ? x : side === "e" ? x - f.full : x - f.full / 2; m.text.prepend(s("rect", { class: "c-pad", x: x0, y: y - tall / 2, width: f.full, height: tall })); boxes.push([x0, y - tall / 2, x0 + f.full, y + tall / 2]); };
  for (const id of [...pair, ...[...P.keys()].filter((k) => !pair.includes(k))]) {
    const p = P.get(id), m = M.get(id), d = m.d, on = pair.includes(id), few = D.weak(D.at(v.cause, id, v.year), v.measure); m.text.setAttribute("class", `c-name${on ? " is-on" : ""}`);
    if (L.phone && !on) continue; const spot = SPOTS[id], both = true;
    if (!shows && val(v, id, v.since) === null && !on) { continue; }
    const make = (size, ns, lh) => { const f = figures(v, id, both, size), parts = lines(d.name, spot[2] === "in" && !L.phone); f.full = Math.max(f.wide, ...parts.map((t) => width(t, `${on ? 600 : 400} ${ns}px`))); return { f, parts, ns, lh, tall: f.big + parts.length * lh }; }, full = on && (L.phone || L.map.w >= 560);
    const big = make(on ? 22 : !L.phone && L.map.w < 480 ? 13 : 16, full ? 16 : 13, full ? 19 : 15);
    if (!L.phone && spot[2] === "in") {
      const inside = (z) => p.b !== null && p.r * d.half * Math.sqrt(d.A) > z.f.full / 2 + 7 && p.r * d.up * Math.sqrt(d.A) > z.tall / 2 + 4, z = [big, ...(on ? [make(16, 13, 15)] : [])].find(inside);
      if (on && (!z || few)) { loose.push({ id, ...big }); continue; } const u = z ?? big; m.text.classList.add(on ? "is-in" : z ? "is-over" : "is-loose"); print(m, u.f, u.parts, p.x, p.y, "m", u.ns, u.lh, u.tall); boxes.push([p.x - u.f.full / 2, p.y - u.tall / 2, p.x + u.f.full / 2, p.y + u.tall / 2]); continue;
    }
    if (L.phone) loose.push({ id, ...big }); else draw(id, big.f, big.parts, L.map.x + spot[0] * L.map.w, L.map.y + spot[1] * L.map.w, spot[2], big.ns, big.lh, big.tall);
  }
  const own = marked(v); if (own) { const p = P.get(own), m = M.get(own), out = p.tr > p.r, [x, y] = m.d.ring.map(([a, b]) => [p.x + (a - m.d.x) * Math.max(p.r, p.tr), p.y + (b - m.d.y) * Math.max(p.r, p.tr)]).sort((a, b) => a[1] - b[1])[0];
    m.text.append(s("text", { class: "c-year is-in", x: p.x, y: p.y + 5, "text-anchor": "middle" }, out ? v.year : v.since), s("text", { class: `c-year ${out ? "is-then" : "is-now"}`, x, y: y - 6, "text-anchor": "middle" }, out ? v.since : v.year)); boxes.push([x - 18, y - 20, x + 18, y - 2]); }
  if (!loose.length) return;
  // those without a fixed place stand on the nearest open ground: no line through a name, and no two lines across each other
  const taken = [...boxes, ...($("away").hidden ? [] : [boxOf("away")]), boxOf("years"), boxOf("key"), boxOf("pair"), boxOf("views"), [0, 0, $("title").offsetWidth + L.m + 8, $("head").offsetTop + $("head").offsetHeight]], tries = loose.map((z) => openSpots(L.map, L.W, L.m, M.get(z.id).d, z.f.full, z.tall, taken).map((o) => ({ ...o, line: tie(o.at, z.f, z.tall, P.get(z.id), L.map, M.get(z.id).d, reachOf) })));
  const over = (l, b) => Array.from({ length: 25 }, (_, i) => i / 24).some((u) => { const x = lerp(l[0][0], l[1][0], u), y = lerp(l[0][1], l[1][1], u); return x > b[0] - 4 && x < b[2] + 4 && y > b[1] - 3 && y < b[3] + 3; }), turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), cross = (a, b) => turn(a[0], a[1], b[0]) * turn(a[0], a[1], b[1]) < 0 && turn(b[0], b[1], a[0]) * turn(b[0], b[1], a[1]) < 0;
  const through = (l, id) => { const p = P.get(id), d = M.get(id).d; return Array.from({ length: 14 }, (_, i) => i / 13).some((u) => Math.hypot(lerp(l[0][0], l[1][0], u) - p.x, lerp(l[0][1], l[1][1], u) - p.y) < Math.max(p.r, p.tr, 8 / Math.sqrt(d.A)) * Math.sqrt(d.A) * .55); };
  const alone = (o, z) => o.far + .5 * Math.hypot(o.line[0][0] - o.line[1][0], o.line[0][1] - o.line[1][1]) + [...P.keys()].filter((id) => id !== z.id && through(o.line, id)).length * 30 + (boxes.some((b) => over(o.line, b)) ? 900 : 0) + ties.filter((q) => cross(o.line, q)).length * 200 + (pair.some((id) => id !== z.id && through(o.line, id)) ? 160 : 0);
  let best = null, least = Infinity; tries.forEach((l, i) => l.forEach((o) => { o.cost = alone(o, loose[i]); }));
  if (loose.length === 1) { best = [tries[0].sort((a, b) => a.cost - b.cost)[0]]; }
  else for (const a of tries[0]) for (const b of tries[1]) { const c = a.cost + b.cost + Math.max(a.far, b.far) * .3; if (c >= least || (a.box[0] - 8 < b.box[2] && a.box[2] + 8 > b.box[0] && a.box[1] - 5 < b.box[3] && a.box[3] + 5 > b.box[1]) || over(a.line, b.box) || over(b.line, a.box) || cross(a.line, b.line)) continue; least = c; best = [a, b]; }
  best?.forEach((o, i) => { if (o) { const z = loose[i]; draw(z.id, z.f, z.parts, o.at[0], o.at[1], o.at[2], z.ns, z.lh, z.tall); } });
}
const leadOf = (r, p) => [[clamp(p.x, r[0], r[2]), r[1] > p.y ? r[1] + 1 : r[3] - 1], [p.x, p.y]];
/** The free place for a chosen name nearest to its mark in year against year; one that stands off gets a line to it. */
function nearby(p, w, hx, hy, fits, others, named) {
  const { x: X, y: Y, s: S } = L.plot, all = []; for (let y = Y; y < Y + S - 18; y += 5) for (let x = X + 4; x + w < X + S + 20; x += 5) { const far = Math.hypot(Math.max(0, x - p.x - hx, p.x - hx - x - w), Math.max(0, y - p.y - hy, p.y - hy - y - 18)); const theirs = others.some((o) => Math.hypot(Math.max(0, x - o.x - 8, o.x - 8 - x - w), Math.max(0, y - o.y - 8, o.y - 8 - y - 18)) <= far + 3); all.push({ r: [x, y, x + w, y + 18], a: "start", d: far + .25 * Math.hypot(x + w / 2 - p.x, y + 9 - p.y) + (theirs ? 60 : 0), far: far > 14 || theirs }); }
  const free = (o) => { if (!o.far) return true; const [[x, y], [u, z]] = leadOf(o.r, p); return ![.05, .15, .25, .35, .45, .55, .65, .75, .85, .95].some((q) => named.some((n) => lerp(x, u, q) > n[0] - 2 && lerp(x, u, q) < n[2] + 2 && lerp(y, z, q) > n[1] && lerp(y, z, q) < n[3])); };
  all.sort((a, b) => a.d - b.d); const one = all.find((o) => fits(false)(o) && free(o)), two = all.find((o) => fits(true)(o) && free(o)); return one && one.d < (two?.d ?? 0) + 40 ? one : two ?? one ?? null;
}
const lower = (v, p) => { const d = MEASURES[v.measure].d, q = round(round(p.b, d) - round(p.a, d), d); return p.a === p.b ? "no change" : `${q === 0 ? "under 0.1" : num(Math.abs(q), v.measure)} ${p.b > p.a ? "higher" : "lower"}`; };
function writeYears(P, v, pair) {
  const named = [], taken = [...(L.sides ?? [])]; for (const p of P.values()) if (!p.out) { const z = p.dot ? 8 : 13; taken.push([p.x - z, p.y - z, p.x + z, p.y + z]); if (p.stem) taken.push(Object.assign([p.x - 3, Math.min(p.y, p.ty), p.x + 3, Math.max(p.y, p.ty)], { thin: true })); }
  const own = (id) => pair.includes(id) || id === ghost, change = (id) => { const p = P.get(id); return p.a === null || p.b === null ? -1 : Math.abs(p.b - p.a); }, order = [...P.keys()].sort((a, b) => own(b) - own(a) || change(b) - change(a));
  /* the city's cross is named right after the two chosen */
  const nameCity = () => {
    const c = L.whole; if (!c) return; const { x: X, y: Y, s: S } = L.plot, w = width("Philadelphia", "600 13px"), at = [[12, -9], [-12 - w, -9], [-w / 2, 11], [-w / 2, -29], [9, 5], [-9 - w, 5], [9, -24], [-9 - w, -24]].map(([dx, dy]) => [c.x + dx, c.y + dy, c.x + dx + w, c.y + dy + 18]).filter((r) => r[0] > X + 3 && r[2] < X + S + (L.phone ? 0 : 22) && r[1] > Y - 6 && r[3] < Y + S - 2);
    const over = (r) => taken.filter((q) => r[0] - 3 < q[2] && r[2] + 3 > q[0] && r[1] < q[3] && r[3] > q[1]).reduce((n, q) => n + (q.thin ? 1 : 4), 0), r = at.sort((a, b) => over(a) - over(b))[0]; if (!r) return;
    taken.push(r); named.push(r); whole.append(s("text", { x: r[0], y: r[1] + 13.5 }, "Philadelphia"));
  };
  for (const [i, id] of order.entries()) {
    if (i === (ghost ? 3 : 2)) nameCity();
    const p = P.get(id), m = M.get(id), d = m.d, on = pair.includes(id); m.text.setAttribute("class", `c-name${on ? " is-on" : ""}`);
    if (p.out) { const t = known(v, id); m.text.append(s("text", { x: p.x + 16, y: p.y + 4.5 }, d.name)); if (t) m.text.append(s("text", { class: "c-known", x: p.x + 23 + width(d.name, `${on ? 600 : 400} 13px`), y: p.y + 4.5 }, t)); continue; }
    const full = on && !L.phone, ns = full ? 16 : 13, nf = `${on ? 600 : 400} ${ns}px`, { x: X, y: Y, s: S } = L.plot; let ok = null, says = d.name;
    for (const t of own(id) ? [`${d.name}, ${lower(v, p)}`, d.name] : [d.name]) {
      const w = width(t, nf), hx = p.dot ? 12 : d.half * p.r * Math.sqrt(d.A) + 7, hy = p.dot ? 9 : d.up * p.r * Math.sqrt(d.A) + 4, box = [...[-9, -5, -13, -1, -17].flatMap((o) => [[p.x + hx, p.y + o, "start"], [p.x - hx - w, p.y + o, "end"]]), [p.x - w / 2, p.y - hy - 18, "middle"], [p.x - w / 2, p.y + hy, "middle"], [p.x + hx * .7, p.y - hy - 12, "start"], [p.x + hx * .7, p.y + hy - 6, "start"], [p.x - hx * .7 - w, p.y - hy - 12, "end"], [p.x - hx * .7 - w, p.y + hy - 6, "end"]].map(([x, y, a]) => ({ r: [x, y, x + w, y + 18], a }));
      const fits = (loose) => ({ r }) => r[0] > X + 3 && r[2] < X + S + (L.phone ? 0 : L.wide ? 190 : 22) && r[1] > Y - 6 && r[3] < Y + S - 2 && !taken.some((q) => !(loose && q.thin) && r[0] - 3 < q[2] && r[2] + 3 > q[0] && r[1] < q[3] && r[3] > q[1]) && (loose || r[0] + r[1] - 1 > X + Y + S || r[2] + r[3] + 1 < X + Y + S);
      ok = box.find(fits(false)) ?? (own(id) ? nearby(p, w, hx, hy, fits, [...P.values()].filter((o) => o !== p && !o.out), named) : L.phone ? null : [nearby(p, w, hx, hy, (loose) => (o) => !loose && fits(false)(o), [...P.values()].filter((o) => o !== p && !o.out), named)].find((o) => o && o.d < 150)); says = t; if (ok) break; // a chosen name is always there: on the nearest free ground, over a thin line if it must be, never over a mark
    }
    if (!ok) continue; if (ok.far) { const [a, b] = leadOf(ok.r, p); m.lead.setAttribute("d", `M${a.map((q) => q.toFixed(1)).join(" ")}L${b.map((q) => q.toFixed(1)).join(" ")}`); for (let q = .1; q < 1; q += .2) { const x = lerp(a[0], b[0], q), y = lerp(a[1], b[1], q); taken.push([x - 2, y - 2, x + 2, y + 2]); } }
    taken.push(ok.r); named.push(ok.r); m.text.append(s("text", { x: ok.a === "start" ? ok.r[0] : ok.a === "end" ? ok.r[2] : (ok.r[0] + ok.r[2]) / 2, y: ok.r[1] + 13.5, "text-anchor": ok.a, style: `font-size:${ns}px` }, says));
  }
}
function drawAxes(v) {
  axes.replaceChildren(); if (L.city) return; const { x: X, y: Y, s: S } = L.plot, [lo, hi] = L.scale, at = (t) => (t - lo) / (hi - lo) * S, f = (t) => t.toLocaleString("en-US"), unit = MEASURES[v.measure].head;
  L.sides = [[X, Y + 2, X + 104, Y + 22], [X + S - 104, Y + S - 24, X + S, Y + S - 4]];
  axes.append(s("path", { class: "c-grid", d: L.ticks.map((t) => `M${X} ${Y + S - at(t)}H${X + S}M${X + at(t)} ${Y}V${Y + S}`).join("") }), s("path", { class: "c-diag", d: `M${X} ${Y + S}L${X + S} ${Y}` }),
    ...L.ticks.flatMap((t, i) => [s("text", { x: X - 8, y: Y + S - at(t) + 4.5, "text-anchor": "end" }, i || lo ? f(t) : ""), s("text", { x: X + at(t), y: Y + S + 18, "text-anchor": "middle" }, f(t))]),
    s("text", { class: "c-end is-now", x: X - (L.phone ? 34 : 30), y: Y - 14 }, `${unit}, ${v.year}`), s("text", { class: "c-end is-then", x: X + S, y: Y + S + 40, "text-anchor": "end" }, `${unit}, ${v.since}`),
    s("text", { class: "c-side", x: X + 6, y: Y + 17 }, `Higher in ${v.year}`), s("text", { class: "c-side", x: X + S - 6, y: Y + S - 9, "text-anchor": "end" }, `Lower in ${v.year}`));
  const all = wholeAt(v); L.whole = all && { x: X + at(all[0]), y: Y + S - at(all[1]) }; if (all) { const d = `M${L.whole.x - 9} ${L.whole.y}h18M${L.whole.x} ${L.whole.y - 9}v18`; axes.append(s("path", { class: "c-whole is-under", d }), s("path", { class: "c-whole", d })); L.sides.push([L.whole.x - 10, L.whole.y - 10, L.whole.x + 10, L.whole.y + 10]); }
  if (L.out.length) axes.append(s("text", { class: "c-side", x: L.out[0].x - 10, y: L.outTop + 4 }, L.out.every((p) => [v.since, v.year].every((y) => ["withheld", undefined].includes(D.at(v.cause, p.d.id, y).why))) ? `Withheld in ${v.since}, ${v.year} or both` : `No figure for ${v.since}, ${v.year} or both`));
}

/* ---------- movement: every mark goes from where it is to where it belongs, all together ---------- */
let trip = null;
const lerp = (a, b, e) => a + (b - a) * e;
function go(quick = false) {
  const v = state.value, to = target(v), from = now; cancelAnimationFrame(frame); trip = null; drawAxes(v);
  if (!from || quick || still.matches) { axes.style.opacity = 1; now = to; paint(to, v); return; }
  trip = { from, to, t0: performance.now(), swap: [...to].some(([id, p]) => p.land !== from.get(id).land) }; const ms = trip.swap ? 640 : 460;
  const step = (t) => { const u = clamp((t - trip.t0) / ms, 0, 1), e = u < .5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2; if (u >= 1) { const end = trip.to; trip = null; now = end; axes.style.opacity = 1; paint(end, state.value); return; }
    now = new Map([...trip.to].map(([id, p]) => { const o = trip.from.get(id), q = { ...p }; const a = { ...o }, z = { ...p }; if (!z.out && !o.out) { if (!z.o) z.r = o.r; if (!o.o) a.r = p.r; if (!z.to) z.tr = o.tr; if (!o.to) a.tr = p.tr; } /* a figure that is withheld fades at its size; it never shrinks to nothing */ for (const k of ["x", "y", "r", "o", "tx", "ty", "tr", "to", "land", "stem", "dot"]) q[k] = lerp(a[k], z[k], e); if (p.out && !o.out) q.out = e > .9 ? p.out : null; return [id, q]; }));
    axes.style.opacity = L.city ? 0 : e; paint(now, state.value, trip.swap); frame = requestAnimationFrame(step); };
  frame = requestAnimationFrame(step);
}

/* ---------- the two districts, their figures and the difference ---------- */
const told = answer(); told.el.classList.add("sr-only"); $("pair").before(told.el);
/** How far apart two districts are in one year, from the figures as printed. */
const apart = (v, one, two, y) => { const a = val(v, one, y), b = val(v, two, y); if (a === null || b === null) return null; const d = MEASURES[v.measure].d, q = Math.abs(round(a, d) - round(b, d)); return round(q, d) === 0 && a !== b ? "under 0.1" : num(q, v.measure); };
function table(v) {
  const m = v.measure, o = other(m), ids = [v.district, v.with], ys = [v.since, v.year], unit = { rate: "Per 100,000", deaths: "Deaths" };
  const cell = (id, y, k, i) => { const x = val(v, id, y, k), t = x === null ? D.missing(v.cause, id, y) : null; return h("button", { type: "button", class: `p-n${k === m ? " is-main" : ""}${t ? " is-gap" : ""}`, "data-cell": `${i}-${y === v.since && y !== v.year ? "since" : "year"}-${k}`, "aria-label": `${name(id)}, ${y}: ${t ? t.word : `${num(x, k)} ${MEASURES[k].unit}`}. Open its years`, onclick: () => openRecord(id) }, t ? t.word : num(x, k)); };
  const block = (id, i) => [h("p", { class: "p-name" }, h("span", { class: `p-line is-${i ? "b" : "a"}`, "aria-hidden": "true" }), h("button", { type: "button", class: "k-word", id: i ? "with" : "district", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => choose(e.currentTarget, i ? "with" : "district") }, name(id))), ...[m, o].flatMap((k) => [h("span", { class: k === m ? "is-main" : "" }, unit[k]), ...ys.map((y) => cell(id, y, k, i))])];
  const both = ys.map((y) => apart(v, ...ids, y));
  const none = ys.filter((y) => !D.shownIn(v.cause, y)), near = none.length ? nearest(D.yearsOf(v.cause).filter((y) => (none[0] === v.since ? y < v.year : y > v.since)), none[0]) : undefined;
  $("pair").replaceChildren(h("span"), h("b", { class: "is-then" }, v.since), h("b", { class: "is-now" }, v.year, prelim(v.year) ? h("small", {}, "preliminary") : null), ...block(ids[0], 0), ...(ids[0] === ids[1] ? [] : [...block(ids[1], 1), h("hr"), h("span", { class: "p-apart" }, "Apart", h("small", {}, m === "rate" ? "per 100,000" : "deaths")), ...both.map((x, i) => h("span", { class: `p-n p-apart${x === null ? " is-gap" : ""}`, "data-apart": i ? "year" : "since" }, x ?? "no figure"))]),
    h("span", { class: "p-city" }, m === "rate" ? h("span", { class: "p-line is-c", "aria-hidden": "true" }) : null, name(D.CITY)), ...ys.map((y) => { const b = cell(D.CITY, y, m, "city"); b.classList.remove("is-main"); return b; }),
    ...(near ? [h("p", { class: "p-near" }, `${none[0]} ${none[0] < 2020 && v.cause === "covid" ? "before COVID-19" : "not reported"}`, h("button", { type: "button", class: "ev-act", id: "near", onclick: () => state.set({ [none[0] === v.since ? "since" : "year"]: near }) }, `View ${near}`))] : []));
  const one = (id, y) => { const x = val(v, id, y); return x === null ? D.missing(v.cause, id, y) : num(x, m); };
  told.set(say`${who(name(ids[0]))} ${one(ids[0], v.year)} and ${who(name(ids[1]))} ${one(ids[1], v.year)} ${MEASURES[m].unit} in ${String(v.year)}, ${both[1] ?? "no figure"} apart. In ${String(v.since)}, ${one(ids[0], v.since)} and ${one(ids[1], v.since)}, ${both[0] ?? "no figure"} apart. Philadelphia as a whole: ${one(D.CITY, v.since)} and ${one(D.CITY, v.year)}. ${NOUN(v)}.`);
}

/* ---------- title, unit, key, drawings ---------- */
function head(v) {
  const c = D.CAUSES[v.cause], b = $("cause") ?? h("button", { type: "button", class: "k-word", id: "cause", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => causes(b) }); b.textContent = c[1]; if (!b.isConnected) $("title").replaceChildren(b, " ", h("span", {}, "in every Philadelphia district"));
  const u = $("measure") ?? h("button", { type: "button", class: "k-word", id: "measure", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => openSheet(u, h("div", { role: "dialog", "aria-label": "Counted as" }, Object.entries(MEASURES).map(([k, x]) => h("button", { type: "button", class: "k-row", "data-measure": k, "aria-pressed": String(k === state.value.measure), onclick: () => { closeSheet(true); state.set({ measure: k }); } }, `${x.head}${x.tail}`)))) });
  u.textContent = MEASURES[v.measure].head; $("unit").replaceChildren(u, `${MEASURES[v.measure].tail}${v.cause === "injury" ? ", without overdoses or motor vehicle crashes" : ""}`);
  document.title = `${c[1]} in every Philadelphia district, ${v.since} and ${v.year}`;
}
const swatch = (kind) => {
  const d = D.byId.get("river-wards"), at = (x, w) => pathOf(d, x, 10, w / Math.sqrt(d.A) * .9), p = at(14, 20), dot = (c) => s("path", { d: softened(d, 14, 10, 0, 1), class: c });
  const parts = { few: () => [s("path", { d: p, class: "c-now is-few is-on" }), s("path", { d: p, class: "c-then is-few is-on" })], now: () => [s("path", { d: at(14, 20), class: "c-now is-on" })], two: () => [s("path", { d: at(7, 12), class: "c-now is-on" }), s("path", { d: at(22, 12), class: "c-now" })], then: () => [s("path", { d: p, class: "c-then is-on" })], own: () => [s("path", { d: p, class: "c-land" })], held: () => [s("path", { d: p, class: "c-land is-held", style: "--fill:url(#held)" })], none: () => [s("path", { d: p, class: "c-land is-none" })], dot: () => [dot("c-now is-dot")], ring: () => [dot("c-now is-dot is-few")] };
  return s("svg", { viewBox: "0 0 28 20", width: 28, height: 20, "aria-hidden": "true" }, parts[kind]());
};
function legend(v) {
  const k = D.perUnit(v.cause, v.measure), d = D.byId.get("river-wards"), W = L?.map?.w ?? 600, [, hi] = D.reach(v.cause, v.measure), inCity = v.view === "city", step = [2, 4, 10, 20, 50, 100, 200, 500].filter((t) => t <= hi * .9 && Math.sqrt(t * k / d.A) * W * (Math.max(...d.ring.map((q) => q[0])) - Math.min(...d.ring.map((q) => q[0]))) < Math.min(118, W * .21)).at(-1) ?? 2, own = v.measure === "rate" ? D.value(v.cause, "rate", D.CITY, v.year) : null, span = own ? Math.sqrt(own * k / d.A) * W * (Math.max(...d.ring.map((q) => q[0])) - Math.min(...d.ring.map((q) => q[0]))) : 0, sizes = span > 52 && span < Math.min(132, W * .24) ? [own] : [step], cityFirst = sizes[0] === own, says = (t, i) => (cityFirst && !i ? `${num(t, "rate")} Philadelphia` : t.toLocaleString("en-US"));
  const r = (t) => Math.sqrt(t * k / d.A) * W, un = (Math.max(...d.ring.map((p) => p[1])) - d.y), rt = Math.max(...d.ring.map((p) => p[0])) - d.x, wd = Math.min(...d.ring.map((p) => p[0])) - d.x, R = r(sizes[0]), w = (rt - wd) * R, hh = d.up * 2 * Math.sqrt(d.A) * R;
  const ys = [v.since, v.year], any = (f) => D.districts.some((d) => ys.some((y) => f(D.at(v.cause, d.id, y)))), few = "Inferred warning, ≤20 deaths";
  const items = [...(inCity ? (marked(v) ? [] : [["then", v.since], ["now", `${v.year}${prelim(v.year)}`]]) : [["now", "Chosen district"], ["dot", "Other districts"]]), ...(any((x) => D.weak(x, v.measure)) ? [[inCity ? "few" : "ring", few]] : []), ...(any((x) => x.why === "withheld") ? [["held", "Withheld, small count"]] : []), ...(ys.some((y) => !D.shownIn(v.cause, y)) ? [["none", v.cause === "covid" && v.since < 2020 ? "Before 2020" : "Not reported"]] : [])];
  const scale = inCity && k ? s("svg", { class: "k-size", width: Math.ceil(w + 16 + Math.max(...sizes.map((t, i) => (cityFirst && !i ? 78 : width(says(t, i), "400 13px"))))), height: Math.ceil(hh + 14), role: "img", "aria-label": `Size: ${sizes.map(says).join(", ")} ${MEASURES[v.measure].unit}` }, sizes.map((t, i) => { const cy = hh + 7 - un * r(t), top = hh + 7 - d.up * 2 * Math.sqrt(d.A) * r(t); return [s("path", { class: "k-ring", d: pathOf(d, 1 - wd * R, cy, r(t)) }), s("text", { x: w + 12, y: i ? Math.max(top + 14, cityFirst ? 46 : 32) : 12 }, ...(cityFirst && !i ? [num(t, "rate"), s("tspan", { x: w + 12, dy: 15 }, "Philadelphia")] : [says(t, i)]))]; })) : null;
  $("key").replaceChildren(...(scale ? [h("p", { class: "k-head" }, `Area: ${v.measure === "rate" ? "deaths per 100,000" : "deaths"}`), scale] : []), h("ul", {}, items.map(([m, t]) => h("li", {}, swatch(m), h("span", { class: `is-${m}` }, t)))));
}
/** The deaths the City could not place, drawn beside the map: they are in no shape on it. */
function missing(v) {
  const coverage = [v.since, v.year].map(y => {
    const c = D.coverage(v.cause, y);
    return h("p", {}, h("b", {}, String(y) + prelim(y)), c ?
      ` · ${c.low === c.high ? c.high : c.low + "–" + c.high} deaths unassigned${c.hidden ? ` after allowing for ${c.hidden} withheld count${c.hidden === 1 ? "" : "s"}` : ""} · ${c.unreliable ?? "Unknown"} rate${c.unreliable === 1 ? "" : "s"} flagged by the City` :
      " · No complete district comparison");
  });
  $("reading").replaceChildren(...coverage, h("p", {}, "Withheld counts are below 10. Individual rate warnings are inferred from counts of 20 or fewer."));
  const a = D.away(v.cause, v.year), w = 176, e = $("away"); e.hidden = !a; if (!a) return; const n = a.of || 1, cut = a.of ? w - w / n : w * (1 - a.low), cells = a.of ? Array.from({ length: n - 1 }, (_, i) => [i * w / n, w / n - 2]) : [[0, cut - 2]];
  e.replaceChildren(s("svg", { width: w + 8, height: 22, viewBox: `0 0 ${w + 8} 22`, "aria-hidden": "true" }, cells.map(([x, z]) => s("rect", { x, y: 2, width: z, height: 18, class: "a-in" })), s("rect", { x: cut + 5, y: 2, width: w - cut - 2, height: 18, class: "a-out" })), h("p", {}, a.t));
}
/** The chosen district that carries the two years on its own shapes: "2017" by the outline, "2024" on the fill. */
const marked = (v) => { if (v.view !== "city" || !L?.map || L.map.w < 420) return null; return [v.district, v.with].find((id) => { const d = D.byId.get(id), k = D.perUnit(v.cause, v.measure), b = val(v, id, v.year), a = val(v, id, v.since), r = Math.sqrt((b ?? 0) * k / d.A) * L.map.w; return SPOTS[id][2] !== "in" && a !== null && b !== null && !D.weak(D.at(v.cause, id, v.year), v.measure) && d.half * Math.sqrt(d.A) * r > 34 && d.up * Math.sqrt(d.A) * r > 22; }) ?? null; };
const thumbs = { city: h("button", { type: "button", "data-view": "city" }), years: h("button", { type: "button", "data-view": "years" }) };
function views(v) {
  const mini = 40, ds = D.districts;
  for (const [k, b] of Object.entries(thumbs)) {
    b.onclick = () => state.set({ view: k }); b.setAttribute("aria-pressed", String(v.view === k)); const [lo, hi] = D.reach(v.cause, v.measure), q = (x) => 2 + (x - 0) / hi * 38;
    b.replaceChildren(s("svg", { viewBox: "0 0 44 44", width: 44, height: 44, "aria-hidden": "true" }, k === "city" ? ds.map((d) => s("path", { class: "t-land", d: pathOf(d, 3 + d.x * 37, 1 + d.y * 37, 37) })) : [s("path", { class: "t-line", d: "M2 42L42 2" }), ds.map((d) => { const a = val(v, d.id, v.since), c = val(v, d.id, v.year); return a === null || c === null ? null : s("circle", { cx: q(a), cy: 44 - q(c), r: 1.7 }); })]), h("span", {}, k === "city" ? "City" : `${v.since} against ${v.year}`));
  }
  if (!thumbs.city.isConnected) $("views").append(thumbs.city, thumbs.years);
}

/* ---------- choosing ---------- */
function causes(by) {
  const v = state.value, box = h("div", {}), line = find({ placeholder: "Cause of death", "aria-label": "Find a cause of death" });
  const row = (id) => { const n = D.shownIn(id, v.year); return h("button", { type: "button", class: `k-row${D.CAUSES[id][3] ? " x-part" : ""}`, "data-cause": id, "aria-pressed": String(id === v.cause), onclick: () => { closeSheet(true); state.set({ cause: id }); } }, h("span", {}, D.CAUSES[id][2]), h("i", {}, n ? `${n} of 18` : "none")); };
  const fill = () => { const t = line.input.value.trim(), ids = Object.keys(D.CAUSES), hit = t ? matches(t, ids, { words: (id) => [D.CAUSES[id][2], D.CAUSES[id][0], ...({ overdose: ["Accidental overdose", "Opioids"], homicide: ["Murder"], lungs: ["COPD"], covid: ["Coronavirus"], flu: ["Influenza"], stroke: ["Cerebrovascular disease"] }[id] ?? [])] }).map((x) => x.id) : ids; box.replaceChildren(...(hit.length ? hit.map(row) : [h("p", { class: "x-none" }, `No cause here is called “${t}”`)])); };
  line.input.oninput = fill; fill(); openSheet(by, h("div", { role: "dialog", "aria-label": "Cause of death", class: "x-sheet" }, line.el, h("p", { class: "x-cap" }, `Districts with a figure, ${v.year}`), box), { focus: by.matches(":focus-visible") || stage.clientWidth >= 700 ? line.input : undefined });
}
function choose(by, slot) {
  const v = state.value, box = h("div", {}), line = find({ placeholder: "District or neighborhood", "aria-label": `Find a district to replace ${name(v[slot])}` }), rest = v[slot === "with" ? "district" : "with"];
  const row = ({ id, by: why }) => h("button", { type: "button", class: "k-row", "data-pick": id, "aria-pressed": String(id === v[slot]), onclick: () => { closeSheet(true); take(id, slot); } }, h("span", {}, name(id), h("small", {}, why || D.byId.get(id).known.slice(0, 3).join(", "))), h("i", {}, word(v, id, v.year)));
  const fill = () => { const t = line.input.value.trim(), ids = D.districts.map((d) => d.id).sort((a, b) => (val(v, b, v.year) ?? -1) - (val(v, a, v.year) ?? -1)), hit = matches(t, ids, { words: (id) => [name(id), ...D.byId.get(id).places] }).map((x) => ({ id: x.id, by: t && !name(x.id).toLowerCase().includes(t.toLowerCase()) ? D.byId.get(x.id).places.filter((p) => p.toLowerCase().includes(t.toLowerCase())).slice(0, 3).join(", ") : "" })); box.replaceChildren(...(hit.length ? hit.map(row) : [h("p", { class: "x-none" }, `No district or neighborhood here is called “${t}”`)])); };
  line.input.oninput = fill; fill(); openSheet(by, h("div", { role: "dialog", "aria-label": `Replace ${name(v[slot])}`, class: "x-sheet" }, line.el, h("p", { class: "x-cap" }, `Replace ${name(v[slot])}`, h("span", {}, `${MEASURES[v.measure].unit === "deaths" ? "Deaths" : "Per 100,000"}, ${v.year}`)), box), { focus: by.matches(":focus-visible") || stage.clientWidth >= 700 ? line.input : undefined });
}
/** A district taken for one place while it stands in the other: the two change places. */
function take(id, slot) { const v = state.value, rest = slot === "with" ? "district" : "with"; ghost = ""; if (id === v[slot]) return refresh(); state.set(id === v[rest] ? { [slot]: id, [rest]: v[slot] } : { [slot]: id }); }
function touch(id) { const v = state.value; ghost = ""; if (id === v.district || id === v.with) openRecord(id); else take(id, "with"); }
function openRecord(id) { rows.open(acts.list); rows.choose(id); }

/* ---------- pointing: it outlines a district and gives its two years there; the chosen two, their figures and their lines stay ---------- */
let spot = null, idle = false; for (const t of ["pointerover", "pointermove"]) addEventListener(t, (e) => { idle = !!spot && spot[0] === e.clientX && spot[1] === e.clientY; if (t === "pointermove") spot = [e.clientX, e.clientY]; }, true); addEventListener("keydown", () => { idle = false; }, true);
function near(e) {
  const r = city.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, on = e.target.closest?.("[data-d], [data-name], [data-land]"); if (L.city) { if (on) return on.dataset.d ?? on.dataset.name ?? on.dataset.land; let best = null, far = 28; for (const d of D.districts) for (const [a, b] of d.ring) { const z = Math.hypot(L.map.x + a * L.map.w - x, L.map.y + b * L.map.w - y); if (z < far) { far = z; best = d.id; } } return best; }
  let best = on?.dataset.name ?? null, far = matchMedia("(pointer: coarse)").matches ? 30 : 24; if (!best && now) for (const [id, p] of now) { const z = p.out ? (Math.abs(p.y - y) < 13 && x > p.x - 13 && x < p.x + 22 + outWide(state.value, M.get(id).d) ? 0 : 99) : Math.min(Math.hypot(p.x - x, p.y - y), p.stem ? Math.hypot(p.tx - x, p.ty - y) + 4 : 99); if (z < far) { far = z; best = id; } } return best;
}
function point(id) { const v = state.value; id = id && id !== v.district && id !== v.with ? id : ""; city.style.cursor = id ? "pointer" : ""; if (id === ghost) return; ghost = id; refresh(); rows.point(id || null); }
function refresh() { const v = state.value; if (trip) return; now = target(v); paint(now, v); }
city.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !idle && !trip) point(near(e)); });
city.addEventListener("pointerleave", () => point(""));
city.addEventListener("click", (e) => { const id = near(e); if (id) { rove(id); touch(id); } });
let at = ""; const rove = (id) => { at = id; for (const [k, m] of M) m.g.setAttribute("tabindex", k === id ? "0" : "-1"); };
city.addEventListener("focusin", (e) => { const id = e.target.closest("[data-d]")?.dataset.d; if (id) { rove(id); if (e.target.matches(":focus-visible")) point(id); } }); city.addEventListener("focusout", () => point(""));
city.addEventListener("keydown", (e) => {
  const id = e.target.closest?.("[data-d]")?.dataset.d; if (!id) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); touch(id); return; }
  const k = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!k) return; e.preventDefault(); const me = now.get(id); let best, score = Infinity;
  for (const [o, p] of now) { if (o === id) continue; const dx = p.x - me.x, dy = p.y - me.y, on = dx * k[0] + dy * k[1], off = Math.abs(dx * k[1]) + Math.abs(dy * k[0]); if (on > 0 && off < on * 2.4 && on + 1.5 * off < score) { score = on + 1.5 * off; best = o; } } if (best) { rove(best); M.get(best).g.focus({ focusVisible: true }); }
});
function setYear(patch, hold) { state.set(patch, { replace: !!hold }); }

/* ---------- the list ---------- */
let cur = state.value; const cellOf = (r, y, m) => { const x = val(cur, r.id, y, m); return x === null ? D.missing(cur.cause, r.id, y) : x; }, moved = (r) => { const a = val(cur, r.id, cur.since), b = val(cur, r.id, cur.year), d = MEASURES[cur.measure].d; return a === null || b === null ? cellOf(r, a === null ? cur.since : cur.year, cur.measure) : round(round(b, d) - round(a, d), d); };
/** A change too small for its decimals is not called none. */
const moving = (x, r) => { const a = val(cur, r.id, cur.since), b = val(cur, r.id, cur.year); return x === 0 && a !== b ? `under 0.1 ${b > a ? "higher" : "lower"}` : `${x > 0 ? "+" : ""}${num(x, cur.measure)}`; };
const U = (m) => (m === "rate" ? "per 100,000" : ["death", "deaths"]), columns = [
  { id: "name", head: "Place", value: (r) => (r.id === D.CITY ? "Philadelphia, whole city" : name(r.id)), width: 150 },
  { id: "since", get head() { return String(cur.since); }, get unit() { return U(cur.measure); }, get decimals() { return MEASURES[cur.measure].d; }, first: "down", always: true, value: (r) => cellOf(r, cur.since, cur.measure) },
  { id: "year", get head() { return String(cur.year); }, get unit() { return U(cur.measure); }, get decimals() { return MEASURES[cur.measure].d; }, first: "down", always: true, value: (r) => cellOf(r, cur.year, cur.measure) },
  { id: "change", head: "Change", get unit() { return U(cur.measure); }, get decimals() { return MEASURES[cur.measure].d; }, first: "down", value: moved, show: (x, r) => (isGap(x) ? undefined : moving(x, r)) },
];
const pageOf = (id) => (id === D.CITY ? D.whole : D.book).source_url;
function record(r) {
  const v = cur, body = D.YEARS.map((y) => { const x = D.at(v.cause, r.id, y), t = x.why ? D.missing(v.cause, r.id, y).word : null; return h("tr", { class: y === v.since ? "is-then" : y === v.year ? "is-now" : null }, h("th", { scope: "row" }, y), t ? h("td", { colspan: 2 }, t) : [h("td", {}, num(x.r, "rate")), h("td", {}, num(x.n, "deaths"))], h("td", {}, [x.few ? (r.id === D.CITY ? "published warning" : "inferred warning") : "", x.p ? "preliminary" : ""].filter(Boolean).join(", "))); });
  const c = moved(r), lost = D.nowhere(v.cause, v.year) ?? 0; return { facts: [["Change", isGap(c) ? c : `${moving(c, r)} ${v.measure === "rate" ? "per 100,000" : Math.abs(c) === 1 ? "death" : "deaths"}, ${v.since} to ${v.year}`], r.id === D.CITY ? (lost > 0 ? ["In no district", `at least ${Math.floor(lost * 100)}% of deaths in ${v.year}`] : null) : ["Neighborhoods include", D.byId.get(r.id).known.join(", ") || D.byId.get(r.id).places.slice(0, 4).join(", ")]], more: h("table", { class: "x-years" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Year"), h("th", { scope: "col" }, "Per 100,000, adjusted for age"), h("th", { scope: "col" }, "Deaths"), h("th", { scope: "col" }, ""))), h("tbody", {}, body)), links: [[`${r.id === D.CITY ? "Citywide" : "District"} deaths, City of Philadelphia`, pageOf(r.id)], [r.id === D.CITY ? `Every cause in ${name(v.district)} and ${name(v.with)}, beside poverty` : `Every cause in ${name(r.id)}, beside poverty`, `${graphicPath("poverty-and-mortality")}?a=${r.id === v.with ? v.district : v.with}&b=${r.id === D.CITY ? v.district : r.id}`]] };
}
const rows = list({ name: "Districts", things: ["place", "places"], columns, sort: ["year", "down"], needs: 860, search: (r) => D.byId.get(r.id)?.places.join(" ") ?? "", record,
  mark: (r) => { if (r.id === D.CITY) return s("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true" }, s("path", { class: "c-whole", d: "M1 8H15M8 1V15" })); const d = D.byId.get(r.id), B = D.at(cur.cause, r.id, cur.year); return s("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true" }, s("path", { d: pathOf(d, 8, 8, 11 / Math.sqrt(d.A)), class: B.why ? `c-land ${B.why === "withheld" ? "is-held" : "is-none"}` : `c-now${r.id === cur.district || r.id === cur.with ? " is-on" : ""}${D.weak(B, cur.measure) ? " is-few" : ""}`, style: B.why === "withheld" ? "--fill:url(#held)" : null })); },
  where: (id) => M.get(id)?.g, onchoose: (id) => { if (id && id !== D.CITY && id !== state.value.district && id !== state.value.with) take(id, "with"); }, onpoint: (id) => { if (!trip && !(idle && id)) { const v = state.value, g = id && id !== D.CITY && id !== v.district && id !== v.with ? id : ""; if (g !== ghost) { ghost = g; refresh(); } } },
  onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (w) => state.set({ find: w }, { replace: true }) });
rows.onopen = (is) => state.set({ list: is }, { replace: true });
const fillRows = (v) => { cur = v; rows.set({ rows: [...D.districts.map((d) => ({ id: d.id })), { id: D.CITY }], columns }); };

/* ---------- the corner ---------- */
/** The sentence to cite: both districts in both years, how far apart, and what limits the figures. */
function cite() {
  const v = state.value, ids = [v.district, v.with], ys = [v.since, v.year], rate = v.measure === "rate", part = (id) => `${name(id)}, ${ys.map((y) => { const x = D.at(v.cause, id, y); return `${x.why ? D.missing(v.cause, id, y).word : rate ? `${num(x.r, "rate")} (${num(x.n, "deaths")} ${x.n === 1 ? "death" : "deaths"})` : num(x.n, "deaths")} in ${y}`; }).join(" and ")}`;
  const gaps = ys.map((y) => { const x = apart(v, ...ids, y); return x === null ? null : [x, y]; }).filter(Boolean), any = (f) => ids.some((id) => ys.some((y) => f(D.at(v.cause, id, y)))), early = ys.filter((y) => prelim(y)), lost = D.away(v.cause, v.year);
  return [`${D.CAUSES[v.cause][1]}${v.cause === "injury" ? ", not counting overdoses and motor vehicle crashes," : ""}${rate ? " per 100,000 residents, adjusted for age," : ""} among residents of two Philadelphia planning districts: ${ids.map(part).join("; ")}.`,
    `Philadelphia as a whole: ${part(D.CITY).replace("Philadelphia, ", "")}.`, lost ? `${lost.t} in ${v.year}, so district figures run low beside it.` : "",
    gaps.length ? `The two were ${gaps.map(([x, y], i) => `${x}${rate && !i ? " per 100,000" : ""}${i ? "" : " apart"} in ${y}`).join(" and ")}.` : "", early.length ? `Figures for ${early.join(" and ")} are preliminary.` : "", any((x) => x.why === "withheld") ? "The City withholds small counts and their rates." : "", rate && any((x) => x.few) ? "The Desk flags district rates based on 20 deaths or fewer." : "", `The City publishes no margin of error. City of Philadelphia, Vital Statistics, deaths by planning district and citywide, updated ${fmt.date(D.book.source_updated)}.`].filter(Boolean).join(" ");
}
const source = () => ({
  cite: cite(),
  from: [[link("Vital Statistics, Deaths by planning district", pageOf()), `. City of Philadelphia, updated ${fmt.date(D.book.source_updated)}.`], [link("Vital Statistics, citywide deaths", pageOf(D.CITY)), `. City of Philadelphia, with data from the Pennsylvania Department of Health, updated ${fmt.date(D.whole.source_updated)}.`], ["Neighborhood names: ", link("OpenDataPhilly", "https://opendataphilly.org/datasets/philadelphia-neighborhoods/"), "."]],
  counted: ["Deaths of Philadelphia residents of all ages, by planning district, January to December of each year. Rates are adjusted for age by the City.", "The City withholds small counts, and the rate with them. The smallest count it gives is 10. The districts do not add up to the city: some deaths are in no district, most of all overdoses. Philadelphia is the City’s own citywide figure.", "The City gives the number of unreliable rates by year and cause. The Desk infers individual district warnings from counts of 20 or fewer.", "The City publishes no margin of error, so a difference may be chance, above all where a rate is unreliable."],
  marks: [{ mark: swatch("now"), text: "Each shape is its district, redrawn so that its area is the figure. Equal areas are equal figures. The size is set anew for each cause and for rate or count." }], credit: D.whole.notice });
const save = () => {
  const v = state.value, out = rows.rows.flatMap((r) => D.YEARS.map((y) => ({ id: r.id, y, x: D.at(v.cause, r.id, y) }))), g = (k) => (r) => r.x[k] ?? D.missing(v.cause, r.id, r.y);
  download({ file: `philadelphia-districts-${v.cause}-${v.since}-${v.year}`, what: `${D.CAUSES[v.cause][1]} by planning district, Philadelphia`, choices: { Cause: D.CAUSES[v.cause][0].replace("Alzheimers", "Alzheimer’s"), "Compared on the page": `${name(v.district)} and ${name(v.with)}, ${v.since} and ${v.year}`, "Shown on the page as": `${MEASURES[v.measure].head}${MEASURES[v.measure].tail}` }, shown: `${rows.says}. Fourteen rows each, one for each year`, dates: "January 1, 2012 to December 31, 2025; 2025 is preliminary",
    definitions: ["Rates are adjusted for age by the City; the City publishes no margin of error", "Philadelphia, whole city: the City’s own citywide figure. The districts do not add up to it, as some deaths are in no district", "Unreliable rates use published citywide marks and inferred district warnings for counts of 20 or fewer", "Deaths of Philadelphia residents of all ages", "Withheld: the City does not give small counts; the smallest it gives is 10"], source: [`City of Philadelphia, ${D.book.title}`, pageOf(), D.whole.title, pageOf(D.CITY)],
    columns: [{ id: "d", head: "Place", value: (r) => (r.id === D.CITY ? "Philadelphia, whole city" : name(r.id)) }, { id: "y", head: "Year", value: (r) => String(r.y) }, { id: "r", head: "Rate", unit: "deaths per 100,000 residents", value: g("r"), means: "adjusted for age" }, { id: "n", head: "Deaths", unit: "deaths", value: g("n") }, { id: "f", head: "Rate unreliable", value: (r) => (r.x.why ? D.missing(v.cause, r.id, r.y) : r.x.few ? (r.id === D.CITY ? "published" : "inferred") : "no") }, { id: "s", head: "Status", value: (r) => (r.x.why ? D.missing(v.cause, r.id, r.y).word : r.x.p ? "preliminary" : "final") }], rows: out });
};
const acts = corner({ reset: () => { ghost = ""; const open = state.value.list; state.reset(); if (open) state.set({ list: true }, { replace: true }); }, source, download: save, list: rows }); stage.append(acts.el);
/** A shared address names every choice, so that it still means the same if the opening choice is ever another. */
acts.el.addEventListener("click", (e) => { if (!e.target.closest("[data-act=share]")) return; const p = new URLSearchParams(location.search); for (const k of Object.keys(HOME)) p.set(k, state.value[k]); history.replaceState(history.state, "", `?${p}`); }, true);

/* ---------- all of it ---------- */
const HOME = { cause: "overdose", measure: "rate", district: "river-wards", with: "north", since: 2017, year: 2024, view: "city" }, isHome = (v) => Object.entries(HOME).every(([k, x]) => v[k] === x);
let run = 0;
async function show(quick) {
  const my = ++run, v = state.value; await D.need(v.cause); if (my !== run) return;
  head(v); table(v); views(v); missing(v); legend(v); plan(); legend(v); plan(); drawYears($("years"), v, v.with, L, setYear); fillRows(v); if (!at) rove(v.district); go(quick); acts.changed(!isHome(v));
}
let wide = 0, high = 0; function refit() { const W = stage.clientWidth, H = innerHeight; if (W < 200 || W === wide && (H === high || W < 700)) return; wide = W; high = H; ghost = ""; show(true).catch(fail); }
try {
  await Promise.all([D.open(), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('400 13px "IBM Plex Sans"')]); build();
  mend(state, (v) => { const d = D.byId.has(v.district) ? v.district : "river-wards", w = D.byId.has(v.with) && v.with !== d ? v.with : d === "north" ? "river-wards" : "north", year = clamp(Math.round(v.year), 2013, 2025); return { cause: D.CAUSES[v.cause] ? v.cause : "overdose", measure: MEASURES[v.measure] ? v.measure : "rate", district: d, with: w, year, since: clamp(Math.round(v.since), 2012, year - 1), view: v.view === "years" ? "years" : "city" }; });
  const v = state.value; if (columns.some((c) => c.id === v.sort.split(".")[0])) rows.set({ sort: v.sort.split(".") }); else if (v.sort) state.set({ sort: "" }, { replace: true });
  wide = stage.clientWidth; high = innerHeight; await show(true); if (v.find) rows.set({ search: v.find });
  if (!still.matches && L.city) { const end = now; now = new Map([...end].map(([id, p]) => [id, { ...p, r: p.a === null ? 0 : p.tr }])); go(); await new Promise((r) => setTimeout(r, 520)); } // from the first year to the second, once
  state.subscribe((_, changed) => { if (changed && changed.every((c) => ["list", "sort", "find"].includes(c))) return; show().catch(fail); });
  new ResizeObserver(refit).observe(stage); addEventListener("resize", refit);
  if (v.list) rows.open(acts.list, { quiet: true });
  ready();
} catch (e) { fail(e); }
