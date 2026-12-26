// Two flights of stairs, one for each group of people. A step is an age: as wide as its share of the people, as high as its share with a disability.
// Put the same floor of ages under both and the steps line up, so only the heights differ.
import { q, h, s, createState, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, links, mend } from "../shared/corner.js";
import { list, agree, download } from "../shared/evidence.js";
import { AGES, SAID, FIPS, SEXES, YEARS, setYears, full, short, load, line, cell, group, rate } from "./model.js";

const $ = (id) => document.getElementById(id), stage = $("stage"), board = $("board"), svg = $("draw"), TOP = 58;
const state = createState({ county: "42101", other: "42017", who: "all", in: "all", ages: "b", view: "two", years: "2024", age: "", list: "", sort: "", find: "" });
const still = matchMedia("(prefers-reduced-motion: reduce)"), f1 = (v) => (v === null ? "no data" : v === 0 ? "0%" : v > 0 && v < .05 ? "<0.1%" : `${v.toFixed(1)}%`), f0 = (v) => Math.round(v).toLocaleString("en-US"), pm = (v) => `±${v.toFixed(1)}`;
let hot = null; // an age under the pointer

/* ---------- what is compared ---------- */
const both = (v) => v.who === "both";
/** The two groups, the first and the second. */
const pair = (v) => (both(v) ? [group(v.in, "w"), group(v.in, "m")] : [group(v.county, v.who), group(v.other, v.who)]);
const label = (v, g, long = true) => (both(v) ? SEXES[g.sex] : (long ? full : short)(g.place));
/** The ages may also be those of someone outside the pair ("x"), kept by name when a county is changed among the nine. */
const cur = (v) => (["a", "b", "all", "own"].includes(v.ages) ? v.ages : "x"), other3 = (v) => { const [, place, sex] = /^(all|\d{5})([wm]?)$/.exec(v.ages); return { place, sex: sex || v.who }; };
const floorMix = (v, id) => (id === "x" ? group(other3(v).place, other3(v).sex).mix : id === "a" ? pair(v)[0].mix : id === "b" ? pair(v)[1].mix : group("all", both(v) ? "all" : v.who).mix);
/** The ages a group stands on. */
const mixOf = (v, g, ages = cur(v)) => (ages === "own" ? g.mix : floorMix(v, ages));
const FLOORS = ["b", "a", "all", "own"], ROWS = ["x", ...FLOORS], floorsOf = (v) => (cur(v) === "x" ? ROWS : FLOORS);
const folk = { w: "women and girls", m: "men and boys" };
const floorName = (v, id, tight = false) => (id === "x" ? (both(v) ? `${other3(v).sex === "w" ? "Women" : "Men"} in ${other3(v).place === "all" ? "nine counties" : short(other3(v).place)}` : `Ages of ${short(other3(v).place)}`) : (id === "a" || id === "b") && (tight || !both(v)) ? (both(v) ? (id === "a" ? "Women’s, girls’ ages" : "Men’s, boys’ ages") : `Ages of ${short(id === "a" ? v.county : v.other)}`) : id === "own" ? "Each its own ages" : id === "all" ? "Ages of nine counties" : `Ages of ${both(v) ? SEXES[id === "a" ? "w" : "m"].toLowerCase() : full(id === "a" ? v.county : v.other)}`);
const poss = (t) => `${t}’s`, withAges = (v, id = cur(v)) => (id === "x" ? (both(v) ? `the ages of ${folk[other3(v).sex]} in ${other3(v).place === "all" ? "nine counties" : full(other3(v).place)}` : `${poss(full(other3(v).place))} ages`) : id === "own" ? "their own ages" : id === "all" ? "the nine counties’ ages" : both(v) ? `the ages of ${SEXES[id === "a" ? "w" : "m"].toLowerCase()}${v.view === "nine" ? ` in ${v.in === "all" ? "nine counties" : full(v.in)}` : ""}` : `${poss(full(id === "a" ? v.county : v.other))} ages`);
/** The ages as a condition, for the title and wherever a rate is one that nobody has. */
const ifAges = (v, id = cur(v)) => (id === "own" ? `each at ${both(v) ? "their" : "its"} own ages` : `if ${v.view === "nine" ? "all" : "both"} had ${withAges(v, id)}`);
/** The same ages in two or three words, beside a rate. */
const agesTag = (v, id) => (id === "own" ? "own ages" : id === "all" ? "nine counties’ ages" : id === "x" ? (both(v) ? `${other3(v).sex === "w" ? "women" : "men"}, ${other3(v).place === "all" ? "nine counties" : short(other3(v).place)}` : `${poss(short(other3(v).place))} ages`) : both(v) ? (id === "a" ? "women’s, girls’ ages" : "men’s, boys’ ages") : `${poss(short(id === "a" ? v.county : v.other))} ages`);
/** Two rates, their difference as shown, and whether it is larger than its margin. */
function against(A, B) { if (A.p === null || B.p === null) return { a: f1(A.p), b: f1(B.p), none: true, d: 0, clear: false }; const g = agree(A.p, B.p, { unit: "%", least: 1, most: 1 }), m = Math.hypot(A.m, B.m); return { ...g, ...(/^0(\.0)? /.test(g.apart) && A.p !== B.p ? { apart: "less than 0.1 points" } : {}), m, clear: Math.abs(A.p - B.p) > m, d: A.p - B.p }; }
/** Whose ages the figure of group i stands on. */
const onAges = (v, i) => { const id = cur(v), it = both(v) ? "their" : "its"; return id === "own" || id === "ab"[i] ? `at ${it} own ages` : `if ${it} ages were ${withAges(v).replace(/^the ages of (.*)$/, "those of $1").replace(/ ages$/, "")}`; };
/** Another county takes a place. The ages stay with the county they came from; in the two-county picture they leave with it, among the nine they stay. */
function swap(v, change) {
  const n = { ...v, ...change }, id = cur(v); if (id === "all" || id === "own") return change;
  const src = id === "x" ? v.ages : both(v) ? `${v.in}${id === "a" ? "w" : "m"}` : id === "a" ? v.county : v.other, at = both(v) ? [`${n.in}w`, `${n.in}m`] : [n.county, n.other], k = at.indexOf(src);
  return { ...change, ages: k >= 0 ? "ab"[k] : id === "x" || v.view === "nine" ? src : id };
}
const pct = (x) => (x === null ? null : 100 * x);
/** A group's figure as the page shows it: at one age, or at all of them on the ages chosen. */
const val = (v, g, on, ages) => (on === null ? rate(g, mixOf(v, g, ages)) : { p: pct(g.p[on]), m: pct(g.m[on]) }), bare = (x) => (x.none ? "" : /less/.test(x.apart) ? "<0.1" : x.apart.replace(/ points?$/, ""));
const gapSays = (x) => (x.none ? "no difference to give" : x.clear ? `${x.apart} apart (90% margin ${pm(x.m)})` : `${x.apart} apart, inside the 90% margin of ${pm(x.m)}`);

/* ---------- where everything stands ---------- */
const floors = $("floors"), levels = $("levels"), panels = $("panels"), head = $("head");
const phone = () => board.clientWidth < 640;
/** All of the picture, as numbers that can be moved between. */
function target(v) {
  const W = board.clientWidth, small = phone(), nine = v.view === "nine", slim = W < 960, P = pair(v), own = v.ages === "own";
  const left = small ? 0 : slim ? 146 : 164, right = small ? 0 : slim ? 190 : 214, CW = W - left - right;
  const order = floorsOf(v), first = small ? (own ? 70 : 54) : own ? 56 : 48, rest = small ? 44 : 30, floorsH = first + (order.length - 1) * rest + 6;
  const headH = head.offsetHeight, inner = small ? 0 : board.clientHeight;
  let top, base, H, k;
  if (small) { top = headH + (nine ? (both(v) ? 48 : 30) : 18 + gap.offsetHeight + 10 + Math.max(...blocks.map((b) => b.box.offsetHeight)) + 34); const tall = nine ? 3 * 172 : 300; base = top + tall; H = base + 12 + floorsH; k = (tall - 24) / TOP; }
  else { H = inner; base = H - floorsH - 12; top = nine ? Math.max(headH + (both(v) ? 68 : 50), 60) : 10; k = (base - top) / TOP; }
  const T = { W, H, left, right, CW, base, top, k, nine, small, slim, floorsH, v, fl: new Map(), at: new Map(), rows: new Map(), lines: 1 };
  // the flights
  const spot = new Map();
  { // every county in its own place, highest first
    const cols = small ? 3 : 9, gap = small ? 16 : slim ? 12 : 22, X = 0, room = small ? W : W, pw = (room - gap * (cols - 1)) / cols, ph = small ? 172 : 0, foot = both(v) ? 44 : 28, over = both(v) ? 62 : 44, rk = small ? (172 - foot - over) / TOP : (base - foot - (nine ? top : headH + 50)) / TOP; T.foot = foot;
    const score = (c) => (both(v) ? Math.max(...["w", "m"].map((x) => rate(group(c, x), mixOf(v, group(c, x))).p ?? -1)) : rate(group(c, v.who), mixOf(v, group(c, v.who))).p ?? -1);
    [...FIPS].sort((a, b) => score(b) - score(a) || short(a).localeCompare(short(b))).forEach((c, i) => spot.set(c, { x: X + (i % cols) * (pw + gap), w: pw, base: small ? top + Math.floor(i / cols) * ph + ph - foot : base - foot, k: Math.max(1.6, rk), i }));
  }
  T.spot = spot;
  for (const c of FIPS) for (const x of both(v) ? ["w", "m"] : [v.who]) {
    const g = group(c, x), slot = P.indexOf(g), a = both(v) ? (x === "w" ? 0 : 1) : slot, sp = spot.get(c);
    T.fl.set(both(v) ? `${c}/${x}` : c, { ...sp, o: nine ? 1 : 0, mix: mixOf(v, g), p: g.p, m: g.m, c: a === 0 ? "a" : a === 1 ? "b" : "n", chosen: both(v) ? c === v.in : slot >= 0, place: c });
  }
  if (!nine) P.forEach((g, i) => T.fl.set(both(v) ? `${g.place}/${g.sex}` : g.place, { x: left, w: CW, base, k, o: 1, mix: mixOf(v, g), p: g.p, m: g.m, c: i ? "b" : "a", chosen: true, place: g.place, main: true }));
  // the rows of ages
  let y = base + 12; order.forEach((id) => { const on = id === cur(v), h = on ? first : rest; T.rows.set(id, { y, h, on: on ? 1 : 0 }); y += h + (on ? 6 : 0); });
  T.order = order;
  // the level of all ages together, beside the stairs: a county, the gap, the other county, each figure level with its line where there is room
  const R = P.map((g) => rate(g, mixOf(v, g))), mid = R.map((r) => base - (r.p ?? 0) * k), on = eff(v), at = on === null ? mid : P.map((g) => base - (g.p[on] ?? 0) * 100 * k), tall = blocks.map((b) => b.box.offsetHeight), off = blocks.map((b, i) => b.used.offsetTop + b.used.offsetHeight / 2 - tall[i] / 2), gh = gap.offsetHeight;
  if (small) { const y0 = headH + 18; T.gap = { x: 0, y: y0 + gh / 2 }; T.level = P.map((_, i) => ({ x: i * W * .5, y: y0 + gh + 10, o: nine ? 0 : 1, line: mid[i], off: 0 })); }
  else {
    const up = at[0] <= at[1] ? 0 : 1, lo = 1 - up, y2 = at.map((y, i) => y - off[i]), need = tall[up] / 2 + gh + tall[lo] / 2 + 28, lack = need - (y2[lo] - y2[up]); if (lack > 0) { y2[up] -= lack / 2; y2[lo] += lack / 2; }
    const over = y2[lo] + tall[lo] / 2 + 10 - base; if (over > 0) { y2[lo] -= over; y2[up] = Math.min(y2[up], y2[lo] - need); } const lift = 98 + tall[up] / 2 - y2[up]; if (lift > 0) { y2[up] += lift; y2[lo] = Math.max(y2[lo], y2[up] + need); }
    const x = left + CW + (slim ? 30 : 40); T.level = P.map((_, i) => ({ x, y: y2[i], o: nine ? 0 : 1, line: mid[i], off: off[i] })); T.gap = { x, y: (y2[up] + tall[up] / 2 + y2[lo] - tall[lo] / 2) / 2 };
  }
  words(T, P);
  return T;
}

/* ---------- the words on the steps ---------- */
const pen = document.createElement("canvas").getContext("2d"), wide = (t, size, w = 500) => { pen.font = `${w} ${size}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const eff = (v) => hot ?? (v.age === "" ? null : +v.age);
/** Each rate beside its own tread, clear of treads, levels and each other. What finds no room is left to the list and to a touch. */
function words(T, P) {
  const { v, small, base, k, left, CW } = T, on = eff(v), blocks = []; T.words = []; const solid = [];
  if (T.nine) return;
  const F = P.map((g) => { let x = left; const mix = mixOf(v, g); return g.p.map((p, i) => { const w = mix[i] * CW, st = { x0: x, x1: x + w, y: base - (p ?? 0) * 100 * k, m: (g.m[i] ?? 0) * 100 * k }; x += w; return st; }); });
  F.forEach((f) => f.forEach((t, i) => { solid.push([t.x0, t.y - 2.5 - t.m, t.x1, t.y + 2.5 + t.m]); if (i) solid.push([t.x0 - 2, Math.min(t.y, f[i - 1].y), t.x0 + 2, Math.max(t.y, f[i - 1].y)]); }));
  T.level.forEach((l) => solid.push([left, l.line - 1.5, left + CW, l.line + 1.5]));
  if (on !== null) F.forEach((f) => solid.push([left, f[on].y - 1, left + CW, f[on].y + 1]));
  const head0 = head.getBoundingClientRect(), b0 = board.getBoundingClientRect(); if (!small) blocks.push([T.W - 160, 0, T.W, 100], [T.level[0].x - 34, Math.min(...T.level.map((l) => l.y)) - 40, T.W, Math.max(...T.level.map((l) => l.y)) + 40], [0, 0, head0.width, head0.bottom - b0.top + 4]);
  const levelsAt = T.level.map((l, i) => (P[i].p.includes(null) ? null : l.line)), crossed = (t, y, h) => levelsAt.some((l) => l !== null && (y < t.y ? l > y - h && l < t.y : l > t.y && l < y));
  const free = (b) => b[0] >= -4 && b[2] <= T.W + 4 && b[3] <= base - 1 && [...solid, ...blocks].every((o) => b[2] <= o[0] || b[0] >= o[2] || b[3] <= o[1] || b[1] >= o[3]);
  T.keyed = false;
  // the level names itself once; no figure stands in line with that name unless a leader ties it to its step
  let beside = null; const apartFrom = (b) => !beside || b[2] <= beside[0] || b[0] >= beside[2] || b[3] <= beside[1] || b[1] >= beside[3], tieClear = (x, y0, y1) => blocks.every((o) => x + 4 <= o[0] || x - 4 >= o[2] || Math.max(y0, y1) <= o[1] || Math.min(y0, y1) >= o[3]);
  { const l = Math.min(...T.level.map((x) => x.line)), t = "All ages together", w = wide(t, 13, 400), spotAt = [[left, l - 7], [left + 80, l - 7], [left, Math.max(...T.level.map((x) => x.line)) - 7]].find(([x, y]) => free([x, y - 12, x + w, y + 3])); if (spotAt) { blocks.push([spotAt[0], spotAt[1] - 12, spotAt[0] + w + 6, spotAt[1] + 6]); beside = [spotAt[0], spotAt[1] - 14, spotAt[0] + w + 60, spotAt[1] + 8]; T.words.push({ id: "level", t, x: spotAt[0], y: spotAt[1], cls: "key" }); } }
  const ask = []; F.forEach((f, j) => f.forEach((t, i) => ask.push({ j, i, t, first: i === on ? 0 : 1, w: t.x1 - t.x0 }))); ask.sort((a, b) => a.first - b.first || b.w - a.w);
  // under 5 the two treads all but touch: both figures stand to the left, in their order
  if (!small && P.every((g) => g.p[0] !== null)) { const big = on === 0, size = big ? 22 : 16, hi = P[0].p[0] >= P[1].p[0] ? 0 : 1; [hi, 1 - hi].forEach((j, n) => T.words.push({ id: `${j}0`, t: f1(P[j].p[0] * 100), x: left - 8, y: base - 3 - (1 - n) * (size + 1), cls: `rate ${j ? "b" : "a"}${big ? " big" : ""}`, end: true })); }
  for (const { j, i, t } of ask) {
    if (!small && !i && P.every((g) => g.p[0] !== null)) continue;
    if (P[j].p[i] === null) { if (t.x1 - t.x0 > 54) T.words.push({ id: `${j}${i}`, t: "no data", x: (t.x0 + t.x1) / 2, y: base - 28 - 16 * j, cls: `key none ${j ? "b" : "a"}`, mid: true }); continue; } const big = i === on, size = big ? (small ? 16 : 22) : small ? 13 : 16, text = f1(P[j].p[i] * 100), w = wide(text, size, 600), c = (t.x0 + t.x1) / 2, hgt = size * .74, other = F[1 - j][i], upper = t.y <= other.y, up = t.y - t.m - 8, down = t.y + t.m + hgt + 7;
    // over its own tread; a step too narrow for its figure has it above, or just outside its riser
    const own = t.x1 - t.x0, away = t.x0 - w / 2 - 7, fits = [c, t.x0 + w / 2 + 5, t.x1 - w / 2 - 4, c - 20, c + 20].filter((x) => x - w / 2 >= t.x0 && x + w / 2 <= t.x1), ups = [0, 6, 12, 18, 24, 30, 36].map((z) => up - z), downs = [0, 7, 14, 21, 28, 36, 44].map((z) => down + z), between = (y) => (upper ? y < other.y || y <= up : y - hgt > other.y);
    const tries = w + 2 <= own ? [...downs, ...ups].filter(between).flatMap((y) => fits.map((x) => [x, y])).concat(upper ? [[t.x1 - w / 2 - 6, up], [t.x1 - w / 2 - 6, up - 6]] : []) : [...(upper ? [[c, up], [t.x1 - w / 2 - 6, up], [t.x1 - w / 2, up], [c, up - 6]] : []), [away, t.y + hgt / 2], [c, up], [c, down], ...(i === 5 ? [[t.x1 + w / 2 + 7, t.y + hgt / 2]] : [])];
    let best = null; for (const [x, y] of tries) { const b = [x - w / 2 - 3, y - hgt - 2, x + w / 2 + 3, y + 3]; if (!crossed(t, y, hgt) && apartFrom(b) && free(b)) { best = { x, y, b }; break; } }
    if (!best && !small && i === 5) { const x = t.x1 + w / 2 + 8, y = t.y + hgt / 2, b = [x - w / 2 - 2, y - hgt - 2, x + w / 2 + 2, y + 3]; if (free(b)) best = { x, y, b }; }
    // no room on its own side of a level: beyond it, tied to its tread
    if (!best) for (const [x, y] of (upper ? [10, 16, 22, 28, 34, 42, 50, 58, 66].flatMap((z) => [c, t.x0 + 12, t.x1 - 12].map((x) => [x, t.y - z])) : [10, 16, 22, 28, 34, 42, 50, 58, 66].flatMap((z) => [c, t.x0 + 12, t.x1 - 12].map((x) => [x, t.y + hgt + z])))) { const b = [x - w / 2 - 3, y - hgt - 2, x + w / 2 + 3, y + 3]; if ((upper ? y : y - hgt) > other.y === !upper && free(b) && tieClear(Math.max(t.x0 + 3, Math.min(t.x1 - 3, x)), upper ? y + 3 : y - hgt - 3, t.y)) { best = { x, y, b, tie: [Math.max(t.x0 + 3, Math.min(t.x1 - 3, x)), upper ? y + 3 : y - hgt - 3, t.y] }; break; } }
    if (best) { blocks.push(best.b); T.words.push({ id: `${j}${i}`, t: text, x: best.x, y: best.y, cls: `rate ${j ? "b" : "a"}${big ? " big" : ""}`, mid: true, tie: best.tie }); }
  }
  // how to read a step, on the widest step of the lower flight
  const texts = ["Width: share of people that age", "Height: share with a disability"], tw = Math.max(...texts.map((t) => wide(t, 13, 400))) + 22;
  if (!small) { const i = 3, x0 = Math.max(F[0][i].x0, F[1][i].x0) + 12, x1 = Math.min(F[0][i].x1, F[1][i].x1) - 8, y1 = Math.max(F[0][i].y, F[1][i].y); if (x1 - x0 >= tw && base - y1 >= 50 && free([x0, base - 39, x0 + tw, base - 3])) { T.keyed = true; blocks.push([x0, base - 42, x0 + tw, base - 4]); texts.forEach((t, j) => T.words.push({ id: `key${j}`, t, x: x0 + 22, y: base - 25 + j * 17, cls: "key", mark: j })); } }
  // two steps of one age are read against each other: both figures or neither
  T.words = T.words.filter((x) => { if (!/^[01][0-5]$/.test(x.id) || +x.id[1] === on) return true; return P[1 - x.id[0]].p[x.id[1]] === null || T.words.some((y) => y.id === `${1 - x.id[0]}${x.id[1]}`); });
}

/* ---------- drawing ---------- */
const G = { fills: s("g", {}), lines: s("g", {}), notes: s("g", {}) }; svg.append(G.fills, G.lines, G.notes);
const nodes = new Map(), wordsAt = new Map();
/** One flight: a filled step, a pale band for the margin, and the tread with its nosing. */
function flight(id) {
  if (nodes.has(id)) return nodes.get(id);
  const n = { fill: s("g", {}), line: s("g", {}), steps: AGES.map(() => s("rect", {})), bands: AGES.map(() => s("rect", { class: "band" })), edge: s("path", { class: "edge" }), level: s("path", { class: "level" }) };
  n.fill.append(...n.steps); n.line.append(...n.bands, n.level, n.edge); G.fills.append(n.fill); G.lines.append(n.line); nodes.set(id, n); return n;
}
const drop = s("path", { class: "drop" }), dropB = s("path", { class: "drop b" }), across = [s("path", { class: "across a" }), s("path", { class: "across b" })], lead = [s("path", { class: "lead a" }), s("path", { class: "lead b" })];
G.fills.prepend(drop, dropB); G.notes.append(...across, ...lead); const textG = s("g", {}); G.notes.append(textG);
const levelOf = (f) => (f.p.includes(null) || f.mix.lost ? null : f.p.reduce((t, p, i) => t + p * f.mix[i], 0) * 100);
const r1 = (x) => Math.round(x * 10) / 10;
function paint(T) {
  const { v } = T, on = eff(v); board.style.height = T.small ? `${T.H}px` : ""; svg.setAttribute("viewBox", `0 0 ${T.W} ${T.H}`); svg.setAttribute("width", T.W); svg.setAttribute("height", T.H);
  const seen = new Set(), z = [...T.fl].sort((a, b) => "nab".indexOf(a[1].c) - "nab".indexOf(b[1].c));
  for (const [id, f] of z) {
    seen.add(id); const n = flight(id), hide = f.o < .01; for (const g of [n.fill, n.line]) { g.style.display = hide ? "none" : ""; g.style.opacity = f.o; g.setAttribute("class", `f-${f.c}${f.main ? " main" : ""}${f.chosen ? " chosen" : ""}`); } if (hide) continue;
    G.fills.append(n.fill); G.lines.append(n.line);
    let x = f.x, d = "", nose = f.main ? 4 : 2; const lip = Math.min(nose, f.w / 60);
    let open = true; f.p.forEach((p, i) => {
      const w = f.mix[i] * f.w, y = f.base - (p ?? 0) * 100 * f.k, m = (f.m[i] ?? 0) * 100 * f.k, a = n.steps[i], b = n.bands[i];
      a.setAttribute("x", r1(x)); a.setAttribute("y", r1(y)); a.setAttribute("width", Math.max(0, w + .3)); a.setAttribute("height", Math.max(0, f.base - y)); a.setAttribute("class", on === null ? "" : i === on ? "on" : "off");
      if (p === null) { a.setAttribute("height", 0); b.setAttribute("class", "gone"); b.style.display = ""; for (const [k, z] of [["x", r1(x)], ["y", r1(f.base - 22)], ["width", Math.max(0, w)], ["height", 22]]) b.setAttribute(k, z); open = true; x += w; return; }
      const y1 = Math.min(f.base, y + m); b.setAttribute("x", r1(x)); b.setAttribute("y", r1(y - m)); b.setAttribute("width", Math.max(0, w)); b.setAttribute("height", Math.max(0, y1 - y + m)); b.setAttribute("class", "band"); b.style.display = f.main ? "" : "none"; if (open) { open = false; d += `M${r1(x)} ${r1(y)}H${r1(x + w)}`; x += w; return; }
      const was = i ? f.base - (f.p[i - 1] ?? 0) * 100 * f.k : y; d += i ? `V${r1(y)}M${r1(x + (y < was ? -lip : 0))} ${r1(y)}` : `M${r1(x)} ${r1(y)}`; if (i && y >= was) d += `M${r1(x)} ${r1(was)}V${r1(y)}`; d += `H${r1(x + w)}`; x += w;
    });
    n.edge.setAttribute("d", d); const L = levelOf(f), ly = f.base - L * f.k; n.L = L; n.level.style.display = L === null || (!f.main && on !== null) ? "none" : ""; n.level.setAttribute("d", `M${r1(f.x)} ${r1(ly)}H${r1(f.x + f.w)}`);
  }
  for (const [id, n] of nodes) if (!seen.has(id)) { n.fill.remove(); n.line.remove(); nodes.delete(id); }
  // from the risers down to the ages they stand on; on a phone to the first strip, since names lie between the strips
  const pf = [...T.fl.values()].filter((f) => f.main).sort((a, b) => (a.c < b.c ? -1 : 1)), row = T.rows.get(cur(v)), fall = (f, y) => { let x = f.x, d = ""; f.mix.slice(0, -1).forEach((w) => { x += w * f.w; d += `M${r1(x)} ${f.base}V${r1(y)}`; }); return d; };
  const at0 = T.small ? T.base + 12 : row.y, split = v.ages === "own", strip = T.small ? 18 : 0; drop.setAttribute("d", pf[0] ? fall(pf[0], at0) : ""); dropB.setAttribute("d", split && pf[1] ? fall(pf[1], T.small ? at0 : row.y + (row.h - strip) / 2) : ""); drop.style.opacity = dropB.style.opacity = T.lines; drop.classList.toggle("a", split);
  pf.forEach((f, j) => { if (on === null || f.p[on] === null) { across[j].setAttribute("d", ""); return; } const x = f.x + f.mix.slice(0, on).reduce((a, b) => a + b, 0) * f.w, y = f.base - f.p[on] * 100 * f.k; across[j].setAttribute("d", `M${f.x} ${r1(y)}H${r1(x)}M${r1(x + f.mix[on] * f.w)} ${r1(y)}H${f.x + f.w}`); }); if (!pf.length) across.forEach((x) => x.setAttribute("d", ""));
  // levels
  T.level.forEach((l, j) => {
    const f = pf[j], L = f ? levelOf(f) : null, e = blocks[j]; e.box.style.transform = `translate(${r1(l.x)}px, ${r1(l.y)}px)${T.small ? "" : " translateY(-50%)"}`; e.box.style.opacity = l.o; e.box.style.visibility = l.o < .02 ? "hidden" : ""; const V = !f ? null : on === null ? L : pct(f.p[on]); if (f && e.num && on === null) e.num.textContent = f1(levelOf(trip?.to.fl.get(both(v) ? `${f.place}/${f.c === "a" ? "w" : "m"}` : f.place) ?? f)); e.box.disabled = !!T.nine;
    lead[j].setAttribute("d", f && V !== null && !T.small ? `M${r1(f.x + f.w)} ${r1(f.base - V * f.k)}H${r1(f.x + f.w + 10)}L${r1(l.x - 14)} ${r1(l.y + l.off)}H${r1(l.x - 6)}` : ""); lead[j].style.opacity = l.o;
  });
  { const [a] = T.level; gap.style.transform = `translate(${r1(T.gap.x)}px, ${r1(T.gap.y)}px) translateY(-50%)`; gap.style.opacity = a.o; gap.style.visibility = a.o < .02 ? "hidden" : ""; }
  // rows of ages
  for (const [id, r] of T.rows) placeRow(T, id, r);
  // counties
  for (const c of FIPS) { const e = cards.get(c), sp = T.spot.get(c), o = T.nine ? Math.max(0, 1 - 2 * T.lines) : 0; e.style.transform = `translate(${r1(sp.x)}px, ${r1(sp.base - TOP * sp.k)}px)`; e.style.width = `${r1(sp.w)}px`; e.style.height = `${r1(TOP * sp.k + T.foot)}px`; e.style.setProperty("--foot", `${T.foot}px`); e.style.opacity = o; e.style.visibility = T.nine ? "" : "hidden"; for (const n of e.querySelectorAll("[data-l]")) { const f = (trip?.to ?? T).fl.get(n.dataset.l); if (!f) continue; const y = on === null ? levelOf(f) : pct(f.p[on]); n.textContent = f1(y); } place(e.querySelector(".c-num"), sp, [...T.fl.values()].filter((f) => f.place === c && !f.main), on, on === null ? e.wide : 50, T.foot); }
  // words
  textG.replaceChildren(...T.words.filter((w) => w.tie).flatMap((w) => [s("path", { class: `tie ${w.cls}`, style: { opacity: w.tied ?? w.o ?? 1 }, d: `M${r1(w.tie[0])} ${r1(w.tie[1])}V${r1(w.tie[2])}` }), s("circle", { class: `tie ${w.cls}`, style: { opacity: w.tied ?? w.o ?? 1 }, cx: r1(w.tie[0]), cy: r1(w.tie[2]), r: 3 })]), ...T.words.map((w) => s("text", { x: r1(w.x), y: r1(w.y), class: w.cls, "text-anchor": w.mid ? "middle" : w.end ? "end" : "start", style: { opacity: w.o ?? 1 } }, w.t)), ...T.words.filter((w) => w.mark !== undefined).map((w) => s("path", { class: "sign", style: { opacity: w.o ?? 1 }, d: w.mark ? `M${w.x - 13} ${w.y - 11}v13m-3.5 -3.5l3.5 3.5l3.5 -3.5m-7 -6l3.5 -3.5l3.5 3.5` : `M${w.x - 21} ${w.y - 4.5}h16m-3.5 -3.5l3.5 3.5l-3.5 3.5m-9 0l-3.5 -3.5l3.5 -3.5` })));
}

/** A county's figure: on its level, or on the step of the chosen age, above whatever stands under it. */
function place(n, sp, fs, on, w, foot) {
  if (!fs.length) return; let left = 0; if (on !== null) left = Math.max(0, Math.min(sp.w, fs[0].mix.slice(0, on + 1).reduce((a, b) => a + b, 0) * sp.w) - w);
  let hi = 0; for (const f of fs) { if (on === null) hi = Math.max(hi, f.p.reduce((t, p, i) => t + p * f.mix[i], 0)); let x = 0; f.p.forEach((p, i) => { if (x < left + w - 1 && x + f.mix[i] * f.w > left + 1) hi = Math.max(hi, p); x += f.mix[i] * f.w; }); }
  n.style.left = `${r1(left)}px`; n.style.bottom = `${r1(foot + hi * 100 * sp.k + 5)}px`; n.style.textAlign = left ? "right" : ""; n.style.width = left ? `${w}px` : "";
}

/* ---------- moving ---------- */
let now = null, frame = 0, trip = null;
const late = (e) => (e < .3 ? 1 - e / .3 : e > .7 ? (e - .7) / .3 : 0); // words leave before others arrive
const mixN = (a, b, e) => a + (b - a) * e;
function blend(A, B, e) {
  const fl = new Map([...B.fl].map(([id, b]) => { const a = B.from.get(id); return [id, { ...b, ...Object.fromEntries(["x", "w", "base", "k", "o"].map((z) => [z, mixN(a[z], b[z], e)])), ...Object.fromEntries(["mix", "p", "m"].map((z) => [z, Object.assign(b[z].map((t, i) => (t === null ? null : mixN(a[z][i] ?? 0, t, e))), { lost: b[z].lost })])), main: b.main || (a.main && e < .5) }]; }));
  const b0 = B.gap, rows = new Map([...B.rows].map(([id, b]) => { const a = A.rows.get(id) ?? { ...b, y: A.base + 12 }; return [id, { y: mixN(a.y, b.y, e), h: mixN(a.h, b.h, e), on: b.on, o: A.rows.has(id) ? 1 : late(e) }]; })), gapAt = { x: mixN(A.gap.x, b0.x, e), y: mixN(A.gap.y, b0.y, e) };
  const level = B.level.map((b, i) => ({ ...b, x: mixN(A.level[i].x, b.x, e), y: mixN(A.level[i].y, b.y, e), off: mixN(A.level[i].off, b.off, e), o: b.o ? Math.max(A.level[i].o === 1 ? 1 : 0, 2 * e - 1) : Math.max(0, A.level[i].o - 2.5 * e) })), old = new Map(A.words.map((w) => [w.id, w]));
  const spot = new Map([...B.spot].map(([c, b]) => { const a = A.nine && B.nine ? A.spot.get(c) : b; return [c, { ...b, ...Object.fromEntries(["x", "w", "base", "k"].map((z) => [z, mixN(a[z], b[z], e)])) }]; }));
  return { ...B, H: B.H, spot, fl, rows, level, gap: gapAt, lines: mixN(A.lines, B.nine ? 0 : 1, e), words: B.words.map((w) => { const a = old.get(w.id); return a ? { ...w, tied: Math.max(0, e * 4 - 3), x: mixN(a.x, w.x, e), y: mixN(a.y, w.y, e), o: mixN(a.o ?? 1, 1, e) } : { ...w, o: Math.max(0, e * 2 - 1) }; }) };
}
function go(quick) {
  const to = target(state.value); cancelAnimationFrame(frame); trip = null; to.lines = to.nine ? 0 : 1;
  if (!now || quick || still.matches || now.small !== to.small) { now = to; paint(now); return; }
  // someone new in a pair takes over the stairs of the one who left
  const gone = [...now.fl].filter(([id, f]) => f.main && !to.fl.get(id)?.main).map(([, f]) => f); to.from = new Map([...to.fl].map(([id, b]) => { const a = now.fl.get(id); if (b.main && !a?.main && !now.nine) return [id, gone.find((g) => g.c === b.c) ?? gone.shift() ?? b]; return [id, a ?? { ...b, o: 0 }]; }));
  if (!to.nine && !now.nine) for (const [id, b] of to.fl) if (!b.main) to.from.set(id, b);
  trip = { from: now, to, t0: performance.now(), ms: now.nine !== to.nine ? 680 : 560 }; frame = requestAnimationFrame(step);
}
function step(t) { const u = Math.max(0, Math.min(1, (t - trip.t0) / trip.ms)), e = u < .5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2; if (u >= 1) { now = trip.to; trip = null; paint(now); return; } now = blend(trip.from, trip.to, e); paint(now); frame = requestAnimationFrame(step); }
/** A new size in the middle of a movement only moves its end. */
const refit = () => { if (!board.clientWidth) return; if (!trip) return go(true); const { from } = trip.to; trip.to = target(state.value); trip.to.lines = trip.to.nine ? 0 : 1; trip.to.from = from; };

/* ---------- the two levels ---------- */
const blocks = ["a", "b"].map((c) => { const box = h("button", { type: "button", id: `open-${c}`, class: `level ${c}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => sum(+(c === "b"), e.currentTarget) }); levels.append(box); return { box, num: null, used: box }; });
/** The difference at the ages chosen and at their own, the two largest figures, on the gap between the two counties. */
const gap = h("p", { id: "gap" }); levels.append(gap);

/* ---------- the ages to stand on ---------- */
const rows = new Map(ROWS.map((id) => {
  const name = h("span", { class: "r-name" }), res = h("span", { class: "r-res" }), pick = h("button", { type: "button", class: "r-pick", "data-floor": id, onclick: () => { hold(); if (cur(state.value) !== id) state.set({ ages: id }); } }, h("span", { class: "r-ring" }), name, res), strips = (id === "own" ? ["a", "b"] : [id]).map((x) => h("div", { class: `r-strip s-${x}`, "data-strip": x }, AGES.map((t, i) => h("button", { type: "button", class: "seg-age", "data-age": i, onclick: () => setAge(i), onkeydown: (e) => { const to = { ArrowRight: i + 1, ArrowLeft: i - 1 }[e.key]; if (to === undefined || !AGES[to]) return; e.preventDefault(); strips.find((q) => q.dataset.strip === x).children[to].focus(); }, onfocus: (e) => { if (e.target.matches(":focus-visible")) point(i); }, onblur: () => point(null), onpointerenter: (e) => { if (e.pointerType === "mouse" && cur(state.value) === id) aim(i); }, onpointerleave: () => point(null) }, h("b", {}, t), h("i", {})))));
  const row = h("div", { class: "row" }, pick, ...strips); floors.append(row); return [id, { row, name, res, pick, strips }];
}));
const setAge = (i) => { hold(); hot = null; state.set({ age: state.value.age === String(i) ? "" : String(i) }); };
function placeRow(T, id, r) {
  const e = rows.get(id), { left, CW, W, small } = T, strip = small ? (r.on ? 18 : 30) : 0, pad = r.on ? 0 : 5; e.row.style.transform = `translateY(${r1(r.y)}px)`; e.row.style.height = `${r1(r.h)}px`; e.row.style.width = `${W}px`; e.pick.style.opacity = r.o ?? 1; const tall = (r.h - strip - (small ? 0 : pad * 2)) / e.strips.length;
  e.strips.forEach((n, j) => {
    n.style.left = `${left}px`; n.style.width = `${CW}px`; n.style.top = `${r1((small ? 0 : pad) + j * tall)}px`; n.style.height = `${r1(tall - (e.strips.length > 1 ? 1 : 0))}px`;
    const mix = floorMix(T.v, n.dataset.strip); let x = 0; [...n.children].forEach((b, i) => { const w = mix[i] * CW; b.style.left = `${r1(x)}px`; b.style.width = `${r1(w)}px`; x += w; });
  });
}
function fillRows(v) {
  const P = pair(v), on = eff(v), W = board.clientWidth, CW = phone() ? W : W - (W < 960 ? 310 : 364);
  for (const [id, e] of rows) {
    e.row.hidden = id === "x" && cur(v) !== "x"; if (e.row.hidden) continue;
    const is = cur(v) === id, told = v.view === "two" && v.age === "", R = P.map((g) => rate(g, mixOf(v, g, id))), x = against(...R); e.row.classList.toggle("on", is); e.pick.setAttribute("aria-pressed", String(is)); e.name.textContent = floorName(v, id, W < 960 && !phone()); e.res.replaceChildren(...(!told ? [] : x.none ? ["no data"] : [h("b", {}, bare(x)), id === floorsOf(v)[0] ? " points apart" : ""])); e.pick.setAttribute("aria-label", `${floorName(v, id)}: ${x.none ? "no figure" : `${x.apart} apart`}, ${label(v, P[0])} ${x.a}, ${label(v, P[1])} ${x.b}`);
    e.strips.forEach((n, j) => { const mix = floorMix(v, n.dataset.strip), one = e.strips.length < 2; [...n.children].forEach((b, i) => {
      const w = mix[i] * CW, share = `${(100 * mix[i]).toFixed(1)}%`, name = w >= wide(AGES[i], 13, 600) + (phone() ? 0 : 3), side = one ? w >= wide(share, 13, 400) + 4 : w >= wide(`${AGES[i]} ${share}`, 13, 600) + 14; b.tabIndex = is && !j ? 0 : -1; b.firstChild.textContent = is && name ? AGES[i] : is && i === 0 ? "<5" : ""; b.lastChild.textContent = is && side && name && !mix.lost ? share : ""; b.setAttribute("aria-pressed", String(v.age === String(i))); b.classList.toggle("lit", is && on === i); b.disabled = !is;
      b.setAttribute("aria-label", `Ages ${SAID[i]}, ${share} of people${v.view === "nine" ? "" : `: ${P.map((g) => `${label(v, g)} ${f1(pct(g.p[i]))}`).join(", ")}`}`);
    }); });
  }
}

/* ---------- nine counties ---------- */
const cards = new Map(FIPS.map((c) => { const e = h("button", { type: "button", class: "card", "data-place": c, onclick: () => takePlace(c) }); panels.append(e); return [c, e]; }));
function takePlace(c) { const v = state.value; if (both(v)) { if (c !== v.in) state.set(swap(v, { in: c })); } else if (c !== v.county && c !== v.other) state.set(swap(v, { other: c })); }
function fillCards(v) {
  const pw = now?.spot?.get(FIPS[0])?.w ?? 120, tight = wide("0.0 apart ±0.0", 13, 400) > pw - 4, roomy = wide("17.4%", 16, 600) + 5 + wide("own ages", 13, 400) <= pw, tag = roomy ? ["own ages", "same ages"] : ["own", "same"];
  for (const [c, e] of cards) {
    const gs = both(v) ? [group(c, "w"), group(c, "m")] : [group(c, v.who)], is = both(v) ? c === v.in : c === v.county || c === v.other, tone = both(v) ? "" : c === v.county ? " a" : c === v.other ? " b" : "", on = eff(v);
    e.className = `card${is ? " is" : ""}${tone}`; e.setAttribute("aria-pressed", String(is)); e.tabIndex = v.view === "nine" ? 0 : -1;
    const x = both(v) ? against(...gs.map((g) => val(v, g, on))) : null, foot = x && !x.none ? `${bare(x)} ${tight ? "" : "apart "}${pm(x.m)}` : "", id = (g) => (both(v) ? `${c}/${g.sex}` : c), tone2 = (i) => (both(v) ? "ab"[i] : ""), own = (g) => f1(rate(g, g.mix).p), same = gs.every((g) => mixOf(v, g) === g.mix);
    // the real rate first; the rate on the ages chosen under it or beside it, and named
    const nums = on !== null ? gs.map((g, i) => h("b", { class: tone2(i), "data-l": id(g) })) : both(v) ? [...(same ? [] : [h("small", {}, "own"), h("small", {}, "same")]), ...gs.flatMap((g, i) => [h("b", { class: tone2(i) }, own(g)), ...(same ? [] : [h("i", { class: tone2(i), "data-l": id(g) })])])] : [h("b", {}, own(gs[0]), v.ages === "own" ? "" : h("small", {}, ` ${tag[0]}`)), ...(same ? [] : [h("span", {}, h("i", { "data-l": id(gs[0]) }), h("small", {}, ` ${tag[1]}`))])];
    e.wide = both(v) ? (same ? 50 : 92) : v.ages === "own" ? 50 : Math.max(wide("17.4%", 16, 600) + 5 + wide(tag[0], 13, 400), same ? 0 : wide("17.4%", 13, 400) + 5 + wide(tag[1], 13, 400));
    e.replaceChildren(h("span", { class: `c-num${both(v) && on === null && !same ? " four" : ""}` }, nums), h("span", { class: "c-name" }, h("b", {}, short(c)), foot ? h("small", {}, foot) : ""));
    e.setAttribute("aria-label", `${full(c)}: ${gs.map((g) => `${both(v) ? `${SEXES[g.sex]} ` : ""}${on === null ? own(g) : f1(pct(g.p[on]))}`).join(", ")}${on !== null ? `, ages ${SAID[on]}` : ` at ${both(v) ? "their" : "its"} own ages${same ? "" : `; ${gs.map((g) => f1(rate(g, mixOf(v, g)).p)).join(", ")} with ${withAges(v)}`}`}. ${is ? "Chosen" : both(v) ? "Choose" : `Put in place of ${full(v.other)}`}`);
  }
  const says = $("key").querySelector(".k-pm"); if (says) says.textContent = tight ? "Below each name: points apart, ± 90% survey margin" : "±: 90% survey margin";
}

/* ---------- title, choosers, answer ---------- */
const word = (id, cls, text, open) => h("button", { type: "button", id, class: `k-word ${cls}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => open(e.currentTarget) }, text);
function choosePlace(slot) {
  return (by) => {
    const v = state.value, cur = v[slot], sexes = slot === "in", ids = [...(sexes ? ["all"] : []), ...[...FIPS].sort((a, b) => short(a).localeCompare(short(b)))], box = h("div", {}), field = find({ placeholder: "County", "aria-label": `Find a county to replace ${full(cur)}` });
    const row = (c) => h("button", { type: "button", class: "k-row d-row", "data-id": c, "aria-pressed": String(c === cur), onclick: () => { closeSheet(true); if (c === cur) return; if (slot === "county" && c === v.other) state.set(swap(v, { county: c, other: v.county })); else if (slot === "other" && c === v.county) state.set(swap(v, { other: c, county: v.other })); else state.set(swap(v, { [slot]: c })); } }, h("span", {}, full(c)), h("i", {}, (sexes ? ["w", "m"] : [v.who]).map((x) => h("span", {}, f1(rate(group(c, x), group(c, x).mix).p)))));
    const fill = () => { const t = field.input.value.trim().toLowerCase(), hits = ids.filter((c) => full(c).toLowerCase().includes(t)); box.replaceChildren(...(hits.length ? hits.map(row) : [h("p", { class: "d-none" }, `No county here is called “${field.input.value.trim()}”`)])); }; field.input.oninput = fill; fill();
    openSheet(by, h("div", { role: "dialog", "aria-label": `Replace ${full(cur)}`, class: "d-sheet" }, h("p", { class: "d-top" }, h("b", {}, `Replace ${full(cur)}`), h("span", {}, "Own ages")), field.el, box), { focus: by.matches(":focus-visible") || !phone() ? field.input : undefined });
  };
}
const WHO = [["all", "Everyone"], ["w", "Women and girls"], ["m", "Men and boys"], ["both", "Women and girls against men and boys"]];
const chooseWho = (by) => openSheet(by, h("div", { role: "dialog", "aria-label": "Who is counted" }, WHO.map(([id, t]) => h("button", { type: "button", class: "k-row", "data-who": id, "aria-pressed": String(id === state.value.who), onclick: () => { closeSheet(true); const v = state.value; if (id === v.who) return; const ages = cur(v) === "x" && (id === "both" || both(v)) ? { ages: "b" } : {}; state.set(id === "both" ? { who: id, in: v.county, ...ages } : { who: id, ...ages }); } }, t))));
/** The two periods, newest first, each with the two figures it gives for the present choice. */
const chooseYears = (by) => {
  const v = state.value, on = v.age === "" ? null : +v.age, rows = Object.keys(YEARS).reverse().map((y) => { setYears(y); return [y, against(...pair(v).map((g) => val(v, g, on)))]; }); setYears(v.years);
  openSheet(by, h("div", { role: "dialog", "aria-label": "Years", class: "d-sheet", style: Object.fromEntries(["--pa", "--pb"].map((k) => [k, getComputedStyle(stage).getPropertyValue(k)])) }, h("p", { class: "d-top" }, h("b", {}, "Five-year average"), h("span", {}, on === null ? floorName(v, cur(v)) : `Ages ${AGES[on]}`)), rows.map(([y, R]) => h("button", { type: "button", class: "k-row d-row", "data-years": y, "aria-pressed": String(y === v.years), onclick: () => { closeSheet(true); if (y !== state.value.years) state.set({ years: y }); } }, h("span", {}, YEARS[y]), h("i", {}, R.none ? "no data" : `${R.apart} apart`)))));
};
function titles(v) {
  const id = cur(v), tone = id === "a" || id === "b" ? id : "";
  if (v.age !== "") $("title").textContent = v.age === "0" ? "Disability under age 5" : `Disability at ages ${SAID[v.age]}`;
  else { const t = withAges(v), name = tone ? t.replace(/^the ages of |’s ages$/g, "") : "", [before, after] = name ? t.split(name) : ["", ""]; $("title").replaceChildren(name ? `Disability, if ${v.view === "nine" ? "all" : "both"} had ${before}` : `Disability, ${ifAges(v)}`, name ? h("span", { class: tone }, name) : "", after); }
  if (both(v)) $("who").replaceChildren(word("w-who", "both", [h("span", { class: "a" }, "Women and girls"), " and ", h("span", { class: "b" }, "men and boys")], chooseWho), " in ", word("w-in", "", v.in === "all" ? "nine counties" : full(v.in), choosePlace("in")));
  else $("who").replaceChildren(word("w-county", "a", full(v.county), choosePlace("county")), " and ", word("w-other", "b", full(v.other), choosePlace("other")), ", ", word("w-who", "", SEXES[v.who].toLowerCase(), chooseWho));
  $("who").append(", ", word("w-years", "when", YEARS[v.years], chooseYears)); if (v.age !== "") $("who").append(" ", h("button", { type: "button", class: "ev-act", id: "all-ages", onclick: () => { hot = null; state.set({ age: "" }); } }, "All ages"));
  $("who").append(h("small", { class: "d-scope" }, "Civilian population outside institutions · six age groups"));
  document.title = `${$("title").textContent}: ${$("who").textContent}`;
}
/** The gap, largest, at the ages chosen and at their own; then each county's real rate, and under it the rate it would have, named as such. */
function sides(v) {
  const P = pair(v), on = eff(v), id = cur(v), small = phone(), x = against(...P.map((g) => val(v, g, on))), room = small ? board.clientWidth / 2 - 10 : board.clientWidth < 960 ? 160 : 174;
  P.forEach((g, i) => {
    const b = blocks[i], c = "ab"[i], real = rate(g, g.mix), used = mixOf(v, g), same = on !== null || used === g.mix, r = rate(g, used), line = (cls, n, p, t) => h("span", { class: cls }, h("strong", { id: n, class: p === null ? "none" : "" }, f1(p)), h("small", {}, t));
    const t = agesTag(v, id), tag = wide(`with ${t}`, 13, 400) + 56 <= room ? `with ${t}` : t, first = line("real", `own-${c}`, on === null ? real.p : pct(g.p[on]), on === null ? "own ages" : `ages ${AGES[on]}`), second = same ? null : line("if", `if-${c}`, r.p, tag);
    b.box.style.maxWidth = `${room}px`; b.box.replaceChildren(h("b", {}, label(v, g, !small)), first, ...(second ? [second] : [])); b.num = second?.firstChild ?? null; b.used = second ?? first;
    b.box.setAttribute("aria-label", `${label(v, g)}, ${on !== null ? `${f1(pct(g.p[on]))} at ages ${SAID[on]}` : `${f1(real.p)} at ${both(v) ? "their" : "its"} own ages${same ? "" : `; ${f1(r.p)} ${onAges(v, i)}`}`}: the six ages it is made of`);
  });
  const one = (n, y, t) => h("span", { class: "g-one" }, h("strong", { id: n }, y.none ? "–" : bare(y)), h("small", {}, t), h("small", {}, y.none ? "no data" : y.clear ? pm(y.m) : `inside the margin, ${pm(y.m)}`)), alt = id === "own" ? "b" : "own";
  gap.replaceChildren(h("b", {}, "Points apart"), one("gap-now", x, on !== null ? `ages ${AGES[on]}` : id === "own" ? "own ages" : "same ages"), ...(on !== null ? [] : [one("gap-alt", against(...P.map((g) => val(v, g, null, alt))), alt === "own" ? "own ages" : agesTag(v, alt))]));
}
/** The sentence to cite, from what is chosen, never from what is only pointed at. */
function cite() {
  const v = state.value, P = pair(v), on = v.age === "" ? null : +v.age, where = both(v) ? (v.in === "all" ? ", nine counties of the Delaware Valley" : `, ${full(v.in)}`) : "", folks = both(v) ? "" : v.who === "all" ? "" : `, ${SEXES[v.who].toLowerCase()}`, T = (g) => (both(v) ? SEXES[g.sex].toLowerCase() : full(g.place)), out = [], std = on === null && v.ages !== "own";
  const first = on === null ? "own" : cur(v), lead = `Share of people with a disability${folks}${v.view === "nine" ? "" : where}, ${on === null ? "" : `ages ${SAID[on]}, `}${YEARS[v.years]}`;
  if (v.view === "nine") {
    const own = both(v) ? "each at their own ages" : "each at its own ages", of = (c, id) => (both(v) ? Math.max(...["w", "m"].map((x) => val(v, group(c, x), on, id).p ?? -1)) : val(v, group(c, v.who), on, id).p ?? -1);
    const line = (id) => [...FIPS].sort((a, b) => of(b, id) - of(a, id)).map((c) => `${full(c)} ${(both(v) ? ["w", "m"] : [v.who]).map((x) => f1(val(v, group(c, x), on, id).p)).join(" and ")}`).join("; ");
    const ends = (id) => {
      if (both(v)) { const X = FIPS.map((c) => against(val(v, group(c, "w"), on, id), val(v, group(c, "m"), on, id))), n = (f) => X.filter(f).length; return `Women and girls are higher in ${n((x) => x.clear && x.d > 0)} of the nine counties, lower in ${n((x) => x.clear && x.d < 0)}, inside the 90% margin in ${n((x) => !x.clear)}.`; }
      const all = FIPS.map((c) => ({ c, r: val(v, group(c, v.who), on, id) })).filter((x) => x.r.p !== null).sort((a, b) => b.r.p - a.r.p); return `${full(all[0].c)} and ${full(all.at(-1).c)} are ${gapSays(against(all[0].r, all.at(-1).r))}.`;
    };
    out.push(`${lead}${on === null ? `, ${own}` : ""}${both(v) ? ", women and girls, then men and boys" : ""}: ${line(first)}.`, ends(first)); if (std) out.push(`I${ifAges(v).slice(1)}: ${line(cur(v))}.`, ends(cur(v)));
  } else {
    const x = against(...P.map((g) => val(v, g, on, first))); out.push(`${lead}: ${T(P[0])} ${x.a}, ${T(P[1])} ${x.b}, ${gapSays(x)}.`);
    if (on === null) { const alt = v.ages === "own" ? "b" : cur(v), y = against(...P.map((g) => val(v, g, null, alt))); out.push(`If both had ${withAges(v, alt)}: ${y.a} and ${y.b}, ${gapSays(y)}.`); }
  }
  return [...out, std || (on === null && v.view === "two") ? "Rates with the ages of another group are what-if figures, not a county’s own rate, worked out by Valley Desk by direct standardization on six ages." : "", "Civilians outside institutions; nursing home residents are not counted.", "U.S. Census Bureau, American Community Survey 5-year estimates, table B18101."].filter(Boolean).join(" ");
}

/* ---------- the two pictures ---------- */
const mini = (nine, v) => { const P = pair(v), st = (g, X, W, k, c) => { let x = X, d = ""; mixOf(v, g).forEach((m, i) => { d += `${i ? "V" : `M${r1(x)} `}${r1(29 - (g.p[i] ?? 0) * k)}`; x += m * W; d += `H${r1(x)}`; }); return s("path", { class: c, d }); }; return s("svg", { viewBox: "0 0 46 32", width: 46, height: 32, "aria-hidden": "true" }, s("path", { d: "M1 30.5H45", class: "ground" }), nine ? [0, 1, 2, 3, 4].map((i) => st(P[i % 2], 1 + i * 9, 7.4, 38, "n")) : P.map((g, i) => st(g, 2, 42, 48, i ? "b" : "a"))); };
const views = [["two", ""], ["nine", "Nine counties"]].map(([id]) => h("button", { type: "button", "data-view": id, onclick: () => { hot = null; state.set({ view: id }); } })); $("views").append(...views);

/* ---------- lists ---------- */
const census = (c) => `https://data.census.gov/table/ACSDT5Y${state.value.years}.B18101?g=${c === "all" ? FIPS.map((x) => `050XX00US${x}`).join(",") : `050XX00US${c}`}`, code = (n) => `B18101, line ${n}`;
const groupName = (g) => `${full(g.place)}${g.sex === "all" ? "" : `, ${SEXES[g.sex].toLowerCase()}`}`;
/** The figure of one group taken apart: its six shares, the ages they are weighed by, and what each adds. */
function sum(i, by) {
  const v = state.value, g = pair(v)[i], mix = mixOf(v, g), r = rate(g, mix), own = mix === g.mix;
  openSheet(by, h("div", { role: "dialog", "aria-label": `${label(v, g)}, ${onAges(v, i)}`, class: `d-sum ${"ab"[i]}` }, h("table", {}, h("caption", {}, `${groupName(g)}, `, onAges(v, i)),
    h("thead", {}, h("tr", {}, ["Age", "With a disability", "", own ? "Share of its people" : `Share, ${withAges(v).replace(/^the /, "")}`, "Adds, points"].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, g.bands.map((b, k) => h("tr", { class: v.age === String(k) ? "is" : "" }, h("th", { scope: "row" }, AGES[k]), h("td", {}, b.yes === null ? "" : `${f0(b.yes)} of ${f0(b.all)}`), h("td", {}, f1(pct(b.p))), h("td", {}, `× ${(100 * mix[k]).toFixed(1)}%`), h("td", {}, b.p === null ? "no data" : (100 * b.p * mix[k]).toFixed(2))))),
    h("tfoot", {}, (own ? [[r, "All ages", true]] : [[r, `With ${agesTag(v, cur(v))}`, false], [rate(g, g.mix), "Own ages", true]]).map(([x, t, real]) => h("tr", {}, h("th", { scope: "row", colspan: 2 }, t), h("td", { colspan: 3 }, real && g.yes !== null ? `${f0(g.yes)} of ${f0(g.n)}, ` : "", f1(x.p), x.m === null ? "" : ` ${pm(x.m)}`)))))));
}
const steps = list({
  name: "Ages", things: ["step", "steps"], needs: 860, sort: ["age", "up"],
  columns: [
    { id: "name", head: "Group", value: (r) => `${both(state.value) ? SEXES[r.g.sex] : short(r.g.place)}, ${SAID[r.i]}`, width: 210 },
    { id: "p", head: "With a disability", unit: "%", decimals: 1, always: true, first: "down", value: (r) => (r.b.p === null ? null : 100 * r.b.p), means: "people with a disability as a share of everyone counted in the age group" },
    { id: "m", head: "Margin", unit: "± points", decimals: 1, always: true, value: (r) => (r.b.m === null ? null : 100 * r.b.m) },
    { id: "share", head: "Share of its people", unit: "%", decimals: 1, first: "down", value: (r) => 100 * r.b.share },
    { id: "yes", head: "People with a disability", unit: "people", first: "down", value: (r) => r.b.yes }, { id: "all", head: "People of that age", unit: "people", first: "down", value: (r) => r.b.all },
    { id: "age", head: "Age", unit: "", record: false, width: 60, order: ["youngest first", "oldest first"], value: (r) => r.i, show: (_, r) => AGES[r.i] },
  ],
  record: (r) => ({ ids: r.g.place === "all" ? [] : [["County code", r.g.place]], more: published(r.g, r.i), links: [["Census table B18101", census(r.g.place)]] }),
  where: (id) => { if (!now || now.nine) return null; const b = board.getBoundingClientRect(), g = pair(state.value)[+id[0]], y = b.top + now.base - (g.p[+id[1]] ?? 0) * 100 * now.k; return { top: y - 20, bottom: y + 20 }; },
  onchoose: (id) => { hold(); hot = null; lastStep = id; state.set({ age: id ? id[1] : "" }); }, onpoint: (id) => aim(id ? +id[1] : null), onroom: refit,
  onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (w) => state.set({ find: w }, { replace: true }),
});
/** The counts as the Census published them, each with its line. */
function published(g, i) {
  if (g.place === "all") return null; const sexes = g.sex === "all" ? ["w", "m"] : [g.sex];
  return h("table", { class: "d-lines" }, h("caption", {}, `Published counts, ages ${SAID[i]}`), h("tbody", {}, sexes.flatMap((x) => [0, 1].map((part) => { const c = cell(x, i, part, g.place); return h("tr", {}, h("th", { scope: "row" }, `${i < 2 ? (x === "w" ? "Girls" : "Boys") : x === "w" ? "Women" : "Men"}${part ? ", with a disability" : ", all"}`, h("small", {}, code(line(x, i, part)))), h("td", {}, f0(c.v)), h("td", {}, `±${f0(c.m)}`)); }))));
}
const noun = ["county", "counties"];
const places = list({
  name: "Nine counties", things: noun, needs: 860, sort: ["same", "down"],
  columns: [
    { id: "name", head: "County", value: (r) => `${full(r.g.place)}${both(state.value) ? `, ${SEXES[r.g.sex].toLowerCase()}` : ""}`, width: 170 },
    { id: "own", head: "At its own ages", unit: "%", decimals: 1, always: true, first: "down", value: (r) => rate(r.g, r.g.mix).p, means: "its own share with a disability, as the survey counts it" },
    { id: "same", head: "If it had the ages chosen", unit: "%", decimals: 1, always: true, first: "down", value: (r) => rate(r.g, mixOf(state.value, r.g)).p, means: "its own share with a disability at each age, for people of the ages chosen on the page" },
    { id: "sm", head: "Margin, ages chosen", unit: "± points", decimals: 1, value: (r) => rate(r.g, mixOf(state.value, r.g)).m }, { id: "om", head: "Margin, own ages", unit: "± points", decimals: 1, value: (r) => rate(r.g, r.g.mix).m },
    { id: "yes", head: "People with a disability", unit: "people", first: "down", value: (r) => r.g.yes }, { id: "n", head: "People counted", unit: "people", first: "down", value: (r) => r.g.n },
  ],
  record: (r) => ({ ids: [["County code", r.g.place]], links: [["Census table B18101", census(r.g.place)]] }), where: (id) => cards.get(id.slice(0, 5)),
  onchoose: (id) => { hold(); if (id) takePlace(id.slice(0, 5)); }, onroom: refit,
  onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (w) => state.set({ find: w }, { replace: true }),
});
let lastStep = null; const LISTS = { ages: steps, counties: places };
let filled = "";
function fillLists(v) {
  const P = pair(v), key = [v.county, v.other, v.who, v.in, v.ages, v.years].join(); if (key !== filled) {
    filled = key; steps.set({ rows: P.flatMap((g, j) => g.bands.map((b, i) => ({ id: `${j}${i}`, g, b, i }))), links: [h("span", {}, `${P.map(groupName).join(" and ")}, ${YEARS[v.years]}`)] });
    noun.splice(0, 2, ...(both(v) ? ["group in nine counties", "groups in nine counties"] : ["county", "counties"])); places.set({ rows: FIPS.flatMap((c) => (both(v) ? ["w", "m"] : [v.who]).map((x) => ({ id: `${c}${x}`, g: group(c, x) }))), links: [h("span", {}, `${v.ages === "own" ? "Each at its own ages" : `Ages chosen: ${withAges(v)}`}, ${both(v) ? "women and girls, men and boys" : SEXES[v.who].toLowerCase()}, ${YEARS[v.years]}`)] });
  }
  const pick = lastStep; steps.set({ chosen: v.age === "" ? null : pick?.[1] === v.age ? pick : `0${v.age}` });
}

/* ---------- pointing ---------- */
/** After a press the list can move under a pointer that stands still. Nothing counts as pointed at until the pointer itself moves. */
let last = [-1, -1], held = null; const hold = () => { held = last; };
for (const t of ["pointerover", "pointermove", "pointerdown"]) addEventListener(t, (e) => { last = [e.clientX, e.clientY]; if (held && Math.hypot(last[0] - held[0], last[1] - held[1]) > 2) held = null; }, true);
addEventListener("keydown", () => { held = null; }, true);
function aim(i) { if (i === null || !held) point(i); }
function point(i) { if (i === hot) return; hot = i; const v = state.value; sides(v); fillRows(v); fillCards(v); if (!trip && now) { const t = target(v); t.lines = t.nine ? 0 : 1; now = t; paint(now); } steps.point?.(i === null ? null : `0${i}`); }
/** The age under a place on the drawing: of the two treads there, the nearer. */
function under(e) {
  if (!now || now.nine) return null; const b = board.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; if (x < now.left || x > now.left + now.CW || y > now.base + 6) return null;
  let best = null, d = Infinity; for (const f of now.fl.values()) { if (!f.main) continue; let a = f.x; for (let i = 0; i < 6; i++) { a += f.mix[i] * f.w; if (x <= a || i === 5) { const t = f.base - f.p[i] * 100 * f.k, z = y > t ? 0 : t - y; const far = z + Math.abs(y - t) * .01; if (far < d) { d = far; best = i; } break; } } } return d < 44 ? best : null;
}
svg.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") { const i = under(e); svg.style.cursor = i === null ? "" : "pointer"; aim(i); } });
svg.addEventListener("pointerleave", () => point(null)); let from = [0, 0]; svg.addEventListener("pointerdown", (e) => { from = [e.clientX, e.clientY]; }); svg.addEventListener("click", (e) => { if (Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) return; const i = under(e); if (i !== null) setAge(i); });

/* ---------- the corner ---------- */
let book = {};
const source = () => ({
  cite: cite(),
  from: [links([["Sex by age by disability status, table B18101", census("all"), "U.S. Census Bureau"]]), `American Community Survey, ${YEARS[state.value.years]}, five years as one average. The Valley Desk Data Commons, December 24, 2026.`],
  counted: ["Disability: serious difficulty hearing, seeing, remembering or deciding, walking, bathing or dressing, or doing errands alone, as people reported it.", "Civilians outside institutions, so nursing home residents are not counted.", "On the same ages, each group keeps its own share with a disability at each of six ages; the shares are averaged by the ages chosen (direct standardization). The result is a what-if figure, not a count of people. Ages inside 35 to 64 or past 75 can still differ."],
  marks: ["± and, with two counties, the pale band are the 90% margin of error. For groups added together it is approximate, and the ages chosen are taken as known."], credit: book.notice.split(" Survey estimates:")[0],
});
const save = () => {
  const v = state.value, nine = v.view === "nine", G0 = nine ? FIPS.flatMap((c) => (both(v) ? ["w", "m"] : [v.who]).map((x) => group(c, x))) : pair(v), out = G0.flatMap((g) => [...g.bands.map((b, i) => ({ g, age: SAID[i], p: b.p === null ? null : 100 * b.p, m: b.m === null ? null : 100 * b.m, yes: b.yes, all: b.all, share: 100 * b.share, used: 100 * mixOf(v, g)[i] })), ...["own", ...(v.ages === "own" ? [] : [cur(v)])].map((id) => { const r = rate(g, mixOf(v, g, id)); return { g, age: id === "own" ? "all ages, its own" : `all ages, what if: ${withAges(v, id)}`, p: r.p, m: r.m, yes: id === "own" ? g.yes : undefined, all: id === "own" ? g.n : undefined, share: 100, used: 100 }; })]);
  const c = (id, headText, unit, value, means) => ({ id, head: headText, unit, value, means }), none = { gap: "na", word: "does not apply" };
  download({ file: `disability-same-ages-${(nine ? "nine-counties" : both(v) ? `${short(v.in)}-women-men` : `${short(v.county)}-${short(v.other)}`).toLowerCase().replace(/\s+/g, "-")}-${v.years - 4}-${v.years}`, what: "People with a disability by age, and for all ages on the ages chosen", choices: { Compared: nine ? "Nine counties of the Delaware Valley" : pair(v).map(groupName).join(" and "), Counted: both(v) ? "Women and girls, men and boys" : SEXES[v.who], Years: YEARS[v.years], "Ages used": v.ages === "own" ? "each its own" : withAges(v), ...(v.age === "" ? {} : { "Age highlighted": `${SAID[+v.age]}; every age is in the file` }) }, shown: `${out.length} rows: six ages and all ages for ${G0.length} groups`,
    dates: `January 1, ${v.years - 4} to December 31, ${v.years}, one five-year average`, definitions: ["Civilians outside institutions; nursing home residents are not counted", "With the ages of another group: each group's own share at each of six ages, averaged by the other group's ages (direct standardization); a what-if figure, not a count", "Margins are 90%, approximate for groups added together"], source: [`U.S. Census Bureau, ${v.years - 4}–${v.years} American Community Survey 5-Year Estimates, table B18101`, `https://data.census.gov/table/ACSDT5Y${v.years}.B18101`],
    columns: [c("place", "Place", "", (r) => full(r.g.place)), c("fips", "County code", "", (r) => (r.g.place === "all" ? none : r.g.place)), c("who", "People", "", (r) => SEXES[r.g.sex]), c("age", "Age", "", (r) => r.age), c("p", "With a disability", "%", (r) => r.p), c("m", "Margin", "points", (r) => r.m, "90% margin of error, plus or minus"), c("yes", "People with a disability", "people", (r) => (r.yes === undefined ? none : r.yes)), c("all", "People counted", "people", (r) => (r.all === undefined ? none : r.all)), c("share", "Share of the group's own people", "%", (r) => r.share), c("used", "Share used on the page", "%", (r) => r.used)], rows: out });
};
const acts = corner({ reset: () => { hot = null; const open = state.value.list; state.reset(); if (open) state.set({ list: open }, { replace: true }); }, source, download: save, list: [steps, places] }); stage.append(acts.el);
for (const [id, t] of Object.entries(LISTS)) t.onopen = (is) => { if (is) state.set({ list: id }, { replace: true }); else if (state.value.list === id) state.set({ list: "", find: "" }, { replace: true }); };

/* ---------- all of it ---------- */
const home = (v) => v.county === "42101" && v.other === "42017" && v.who === "all" && v.ages === "b" && v.view === "two" && v.years === "2024" && v.age === "" && !v.sort;
/** The two lines on how to read a step stand on the drawing, or under it when a step has no room. */
const keyed = () => $("key").classList.toggle("told", state.value.view === "two" && !!now && !!(trip?.to ?? now).keyed);
function show(quick) {
  if (document.querySelector(".d-sum")) closeSheet();
  const v = state.value; setYears(v.years); stage.dataset.who = both(v) ? "sexes" : "places"; stage.dataset.view = v.view; stage.dataset.ages = v.ages; titles(v); sides(v); fillRows(v); fillCards(v);
  const nine = v.view === "nine", mk = (d, cls = "sign") => s("svg", { width: 20, height: 14, viewBox: "0 0 20 14", "aria-hidden": "true" }, s("path", { class: cls, d })), item = (m, text, cls = "") => h("span", { class: cls }, m, text);
  $("key").replaceChildren(item(mk("M2 7h16m-3.5 -3.5l3.5 3.5l-3.5 3.5m-9 0l-3.5 -3.5l3.5 -3.5"), "Width: share of people that age", "k-step"), item(mk("M10 1v12m-3.5 -3.5l3.5 3.5l3.5 -3.5m-7 -5l3.5 -3.5l3.5 3.5"), "Height: share with a disability", "k-step"),
    nine ? item(mk("M1 7H19", "dots"), "All ages together") : item(s("svg", { width: 20, height: 14, viewBox: "0 0 20 14", "aria-hidden": "true" }, s("path", { class: "pale", d: "M0 1h20v12H0Z" }), s("path", { class: "tread", d: "M0 7h20" })), "90% survey margin, ±"), nine && both(v) ? item("", "±: 90% survey margin", "k-pm") : "", h("span", {}, "Nursing homes left out"));
  views.forEach((b) => { const nine = b.dataset.view === "nine"; b.replaceChildren(mini(nine, v), h("span", {}, nine ? "Nine counties" : both(v) ? "One place" : "Two counties")); b.setAttribute("aria-pressed", String(b.dataset.view === v.view)); });
  go(quick); fillCards(v); paint(now); keyed(); fillLists(v); acts.changed(!home(v));
}
try {
    const [cells, [d]] = await Promise.all([q("cells"), q("source"), document.fonts.ready, ...[400, 500, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`).catch(() => []))]); load(cells); book = d;
  const agesOf = (v, a, b) => { if (FLOORS.includes(v.ages)) return v.ages; const m = /^(all|\d{5})([wm]?)$/.exec(v.ages); if (!m || (m[1] !== "all" && !FIPS.includes(m[1])) || !!m[2] !== (v.who === "both")) return "b"; const at = v.who === "both" ? [`${v.in}w`, `${v.in}m`] : [a, b], k = at.indexOf(v.ages); return k < 0 ? v.ages : "ab"[k]; };
  mend(state, (v) => { const a = FIPS.includes(v.county) ? v.county : "42101", b = FIPS.includes(v.other) && v.other !== a ? v.other : a === "42017" ? "42101" : "42017"; return { county: a, other: b, who: ["all", "w", "m", "both"].includes(v.who) ? v.who : "all", in: v.in === "all" || FIPS.includes(v.in) ? v.in : "all", ages: agesOf(v, a, b), view: v.view === "nine" ? "nine" : "two", years: YEARS[v.years] ? v.years : "2024", age: /^[0-5]$/.test(v.age) ? v.age : "", list: LISTS[v.list] ? v.list : "" }; });
  const v = state.value, t = LISTS[v.list]; setYears(v.years); if (t) { const [id, way] = v.sort.split("."); if (id && ["up", "down"].includes(way)) t.set({ sort: [id, way] }); if (v.find) t.set({ search: v.find }); }
  show(true);
  if (!still.matches && !phone() && v.view === "two") { const end = now; const flat = { ...end, words: [], fl: new Map([...end.fl].map(([id, f]) => { const g = pair(v).find((x) => f.main && x.place === f.place && (!both(v) || id.endsWith(x.sex))); return [id, g ? { ...f, mix: g.mix } : f]; })) }; now = flat; go(); }
  state.subscribe((_, changed) => { if (changed?.every((c) => ["list", "sort", "find"].includes(c))) { acts.changed(!home(state.value)); return; } show(); });
  new ResizeObserver(() => { fillRows(state.value); sides(state.value); refit(); fillCards(state.value); paint(now); keyed(); }).observe(board);
  new ResizeObserver(() => { if (now && phone()) refit(); }).observe(head); // the figures stand under the header at the height it ends up with
  if (t) t.open(acts.list, { quiet: true });
  setTimeout(ready, still.matches ? 0 : 620);
} catch (e) { fail(e); }
