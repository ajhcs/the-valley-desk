import { num } from "./select.js";
import { q, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, links, mend } from "../shared/corner.js";
import { list, answer, say, download, unavailable, gap } from "../shared/evidence.js";
import { show, short } from "../shared/names.js";
import { nameOf, KINDS, unitOf, span, period, datedBy, care, month, verdict } from "./measures.js";

/* The five yardsticks, easiest first. Each is a ruler ("stick" in this file) with one notch per measure; it slides until its zero line parts the measures on which the VA hospital does better from the rest. */
const STICKS = [
  { id: "bot", name: "Bottom tenth of community hospitals", brief: "Bottom tenth", tiny: "Bottom tenth", than: "the bottom tenth of community hospitals", col: "Bottom tenth" },
  { id: "reg", name: "Community hospitals in the region", brief: "Community, in the region", tiny: "Community, region", than: "community hospitals in the region", col: "Community" },
  { id: "nat", name: "Community hospitals nationwide", brief: "Community, nationwide", tiny: "Community, U.S.", than: "community hospitals nationwide", col: "Community" },
  { id: "va", name: "VA hospitals nationwide", brief: "VA, nationwide", tiny: "VA, nationwide", than: "VA hospitals nationwide", col: "VA hospitals" },
  { id: "five", name: "Medicare five-star hospitals", brief: "Medicare five-star", tiny: "Medicare five-star", than: "Medicare five-star hospitals", col: "Five-star" },
];
const IDS = STICKS.map((x) => x.id), STICK = Object.fromEntries(STICKS.map((x) => [x.id, x])), STATIONS = ["642", "542"];
const START = { station: "642", release: "2026-1", stick: "", item: "", every: false, kind: "", only: false, list: false, cut: "", sort: "beats.down", find: "" };
const state = createState(START), $ = (x) => document.querySelector(x), main = $("#app"), art = $("#art"), over = $("#over"), stage = $("#stage");
const calm = matchMedia("(prefers-reduced-motion: reduce)"), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), WORD = { 1: "better", 0: "same", "-1": "worse" };
const line = answer(); $("#line").append(line.el);

/* ---------- the figures ---------- */
const cache = new Map(); let releases = [], sources = [], all = [], used = [], byId = new Map(), room = null, hover = null;
/** One measure has one number of decimals everywhere: those of its longest figure as published, at most four. */
const own = (v) => (v === null ? 0 : (String(+v.toFixed(4)).split(".")[1] ?? "").length);
const fig = (v, r, d = r.d) => (v === null ? "not given" : `${v.toFixed(d).replace(/^-/, "\u2212")}${r.unit === "%" ? "%" : ""}`);
const off = (r, k) => { const n = Math.abs(+r.score.toFixed(r.d) - +r.y[k].toFixed(r.d)).toFixed(r.d); return `${n}${r.unit === "%" ? (+n === 1 ? " point" : " points") : ""}`; };
async function load(station, release) {
  const key = `${station}|${release}`; if (cache.has(key)) return cache.get(key);
  const [fy, fq] = release.split("-"), rows = (await q("items", { station, fy, fq })).map((r) => {
    const y = Object.fromEntries(IDS.map((k) => [k, num(r[k])])), score = num(r.score), sign = r.dir === "↑" ? 1 : -1, o = { ...nameOf(r.label), record: r.id, file: r.file, zip: r.zip, label: r.label, rawUnit: r.unit, kind: KINDS.find((x) => x[0] === r.cat)?.[1] ?? r.cat, unit: unitOf(r.label, r.unit), up: sign > 0, score, y, t: period(r.pa, r.pb), dated: datedBy(r.pf), ct: span(r.ct), verdict: verdict(r.verdict), said: r.verdict };
    /* One step is the distance between the U.S. figure and the bottom tenth, so that days, deaths and percentages can stand on one stick. */
    const step = y.nat !== null && y.bot !== null ? Math.abs(y.nat - y.bot) : 0; o.s = {}; o.g = {};
    for (const k of IDS) { const d = score === null || y[k] === null ? null : +((score - y[k]) * sign).toFixed(6); o.s[k] = d === null ? null : Math.sign(d); o.g[k] = d === null || !step ? null : d / step; }
    o.d = Math.max(own(score), ...IDS.map((k) => own(y[k]))); o.full = score !== null && IDS.every((k) => y[k] !== null); o.beats = IDS.filter((k) => o.s[k] === 1).length; return o;
  });
  const seen = new Map(); for (const r of rows) { const n = seen.get(r.id) ?? 0; seen.set(r.id, n + 1); if (n) r.id += `-${n + 1}`; }
  cache.set(key, rows); return rows;
}
const tested = (r) => !!r.verdict && r.verdict !== "small";
/** Medicare's own test against the U.S. figure, among the measures in full color. */
const trial = (rows) => { const of = rows.filter((r) => isLit(r) && tested(r)), n = (w) => of.filter((r) => r.verdict === w).length; return { n: of.length, missing: rows.filter(isLit).length - of.length, better: n("better"), worse: n("worse"), same: n("same") }; };
const isLit = (r) => !state.value.kind || r.kind === state.value.kind, kindName = () => KINDS.find((k) => k[1] === state.value.kind)?.[2];
/** Along a stick: the furthest below first, then the same, then the furthest above. A gap that cannot be measured stands next to the zero line. */
const along = (k) => used.filter((r) => r.s[k] !== null).sort((a, b) => a.s[k] - b.s[k] || (a.g[k] ?? 0) - (b.g[k] ?? 0) || a.name.localeCompare(b.name));
let sticks = {};
function count() { sticks = {}; for (const k of IDS) { const rows = along(k), lit = rows.filter(isLit), of = (n) => lit.filter((r) => r.s[k] === n).length; sticks[k] = { rows, at: new Map(rows.map((r, i) => [r.id, i])), z: rows.filter((r) => r.s[k] < 1).length, better: of(1), same: of(0), worse: of(-1), n: lit.length }; } }

/* ---------- where everything belongs ---------- */
const pen = document.createElement("canvas").getContext("2d"), wide = (t, z = 16, w = 600) => { pen.font = `${w} ${z}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const HOLLOW = .34, tall = (r, k) => Math.abs(r.g[k] ?? HOLLOW);
/** What the list along the foot leaves of the window, or null when it is elsewhere. */
let open = null;
function measure() {
  const W = main.clientWidth, phone = W < 640; room = { W, phone, M: phone ? 16 : W < 1000 ? 32 : Math.round(W * .055), slim: W < 1000, H: open ?? innerHeight, low: innerHeight < 780, dock: open !== null };
  main.classList.toggle("is-phone", phone); main.classList.toggle("is-slim", room.slim || room.low); main.classList.toggle("is-dock", room.dock); main.classList.toggle("is-low", room.low || room.dock); main.classList.toggle("is-thin", phone || room.low || room.dock); main.classList.toggle("is-tight", room.low && room.slim && !phone && !room.dock); main.style.setProperty("--m", `${room.M}px`); main.style.setProperty("--k-margin", `${room.M}px`);
}
const FEW = 10, numText = (k) => { const c = sticks[k]; return state.value.kind || state.value.every || used.length < FEW ? [`${c.better} of ${c.n}`, " better"] : [`${c.better}`, " better"]; };
/** What Medicare's own test found, a line for each kind of dot, at the end of the one ruler that carries them. A ruler too thin for open dots names only the full ones. */
const testLines = (x, thin) => [
  ["better", `${x.better} better by Medicare’s test`],
  ...(x.worse ? [["worse", `${x.worse} worse`]] : []),
  ["same", `${x.same} ${thin ? "no difference found" : "without a detected difference"}`],
  ["", `${x.missing} without a usable test`],
];
const testRoom = () => { const { phone, low, dock } = room, n = testLines(trial(sticks.nat.rows), phone).length; return !sticks.nat.rows.length || (dock && phone) ? 0 : (phone ? 36 : 28) + n * (phone || low || dock ? 18 : 22); };
const nameOn = (k) => (room.phone ? STICK[k].tiny : room.W < 700 ? STICK[k].brief : STICK[k].name);
function flat(avail) {
  const { W, M, phone, dock } = room, body = phone || room.low || dock ? 14 : 18, big = phone ? 16 : 22, right = Math.max(phone ? wide("better", 16, 400) : 0, ...IDS.map((k) => wide(numText(k)[0], big) + (phone ? 0 : wide(numText(k)[1], 16, 400)))) + 14, stack = !room.low && !dock, size = dock ? 13 : 16, head = dock ? 20 : 26, side = Math.max(...IDS.map((k) => wide(`${sticks[k].worse} worse`, 16, 500) + (stack || phone || !sticks[k].same ? 0 : 10 + wide(`${sticks[k].same} same`, 16, 500)))) + 10, nameW = (k) => wide(nameOn(k), size) + 8;
  // Left of the zero line stand the longest worse side with its count, and every name.
  const Z = Math.max(...IDS.map((k) => sticks[k].z)), P = Math.max(1, ...IDS.map((k) => sticks[k].rows.length - sticks[k].z)), free = W - 2 * M - right, most1 = Math.max(...IDS.map(nameW)), top = used.length < FEW ? 64 : 40;
  let u = Math.min(top, (free - side) / (Z + P)); if (Z * u + side < most1) u = Math.min(top, (free - most1) / P);
  const x0 = M + Math.max(Z * u + side, most1), most = (k, sign, near = 1e9) => Math.max(0, ...sticks[k].rows.map((r, i) => (r.s[k] === sign && (Math.abs(i + .5 - sticks[k].z) - .5) * u < near ? tall(r, k) : 0)));
  let K = phone ? 34 : 58, ys, end; for (; K > 3; K -= .5) {
    let y = Math.max(most("bot", 1) * K + 10, head + 2); ys = { bot: y };
    IDS.forEach((k, j) => { const nx = IDS[j + 1], tie = sticks[k].same && stack ? 30 : 4; if (!nx) { end = y + body + Math.max(most(k, -1) * K + 6, tie); return; } y += body + Math.max(most(k, -1) * K + 6, most(k, -1, nameW(nx)) * K + head + 4, sticks[k].z * u < nameW(nx) ? tie + head : tie, most(nx, 1) * K + (phone && nx && sticks[nx].rows.length - sticks[nx].z >= sticks[k].rows.length - sticks[k].z ? 36 : 10) , k === "nat" ? testRoom() + (phone ? most(nx, 1) * K : 0) : 0); ys[nx] = y; }); if (end <= avail) break;
  }
  const spare = phone ? 0 : Math.min(18, Math.max(0, avail - end) / 5), out = {};
  IDS.forEach((k, j) => { const c = sticks[k], y = ys[k] + spare * j; out[k] = { x: x0, y, r: 0, u, k: K, b: body, z: c.z, n: c.rows.length, nx: x0 - 8, ny: y - head - 1, na: 1, px: x0 + (c.rows.length - c.z) * u + 8, py: y + body / 2 + (phone ? 10 : 0), wx: x0 - c.z * u - 8, wy: y + body / 2 - 11, show: 1 }; });
  return { sticks: out, end: end + spare * 4, zero: [x0, Math.max(6, Math.min(ys.bot - head, ys.bot - most("bot", 1) * K - 6)), end + spare * 4], K, big, Z, u, body };
}
/** One stick turned upright: its notches become rows, each with its name and both figures. The other four wait in the margin. */
function upright(turn) {
  const { W, M, phone } = room, c = sticks[turn], n = c.rows.length, tight = W < 1100, side = phone ? 0 : tight ? 190 : 246, L = M + (side ? side + (tight ? 16 : 44) : 0), R = W - M, z = 13, body = 14, top = phone ? 64 : 50, on = (sign) => c.rows.filter((r) => (r.s[turn] === 1 ? 1 : 0) === sign);
  const wrap = (t, max) => { if (!phone || wide(t, z, 500) <= max) return [t]; const o = [""]; for (const w of t.split(" ")) { if (wide(`${o.at(-1)} ${w}`, z, 500) > max && o.at(-1)) o.push(w); else o[o.length - 1] = `${o.at(-1)} ${w}`.trim(); } return o; };
  // Both figures stand beside each row where there is room, with the unit where there is more; on a phone they stand under its name.
  const need = side ? body + 28 + [0, 1].reduce((a, s) => a + Math.max(60, ...on(s).map((r) => wide(r.name, z, 500))), 0) : 0, table = W >= 1180 ? 2 : side && R - L - 150 >= need ? 1 : 0, figs = [0, 150, 372][table], rowsW = R - L - figs, half = (rowsW - body) / 2 - 12;
  const pitch = phone ? 14 * (1 + Math.max(1, ...c.rows.map((r) => wrap(r.name, half).length))) + 10 : n > 26 ? 17 : 26,  nameL = Math.max(60, ...on(1).map((r) => Math.max(...wrap(r.name, half).map((t) => wide(t, z, 500))))) + 14, nameR = Math.max(60, ...on(0).map((r) => Math.max(...wrap(r.name, half).map((t) => wide(t, z, 500))))) + 14;
  const far = (sign) => Math.max(.3, ...c.rows.filter((r) => r.s[turn] === sign).map((r) => tall(r, turn))), a = far(-1), b = far(1);
  // The stick stands where both sides can have the longest bars.
  let best = null; for (let x = L + nameL + body; x <= R - figs - nameR; x += 4) { const K = Math.min(130, (x - body - L) / a, (R - figs - x - 6) / b); if (!best || K > best.K) best = { x, K }; } best ??= { x: L + rowsW / 2, K: Math.min((rowsW / 2 - body) / a, (rowsW / 2 - 6) / b) };
  const { x, K } = best, out = {}, mini = side ? (side - 44) / 60 : 1; let y = 26;
  for (const k of IDS) {
    const s0 = sticks[k], zx = M + Math.max(...IDS.map((i) => sticks[i].z)) * Math.min(mini, 3.2), mu = Math.min(mini, 3.2);
    if (k === turn) { out[k] = { x, y: top + c.z * pitch, r: 90, u: pitch, k: K, b: body, z: c.z, n, nx: M, ny: y + 22, na: 0, px: x + 8, py: top - 22, wx: x - body - 8, wy: top - 34, show: 1 }; y += side ? 64 : 0; continue; }
    out[k] = { x: side ? zx : M, y: side ? y + 6 : -40, r: 0, u: mu, k: side ? 7 : 1, b: 6, z: s0.z, n: s0.rows.length, nx: M, ny: y + 26, na: 0, px: zx + (s0.rows.length - s0.z) * mu + 6, py: y + 8, wx: zx, wy: y - 20, show: side ? .5 : 0 }; y += side ? 72 : 0;
  }
  return { sticks: out, end: Math.max(top + n * pitch + 8, y + 10), side, sideEnd: y, zero: [x, top - 34, top], K, big: 22, u: pitch, x, L, R, top, pitch, table, wrap, half, figs, body };
}

/* ---------- drawing ---------- */
const G = {}, marks = new Map(), cur = { sticks: {}, marks: {}, zero: null, rows: 0 }; let arrived = null, shown = null, tracks = [], started = 0, plan = null, frame = 0, last = null;
const zero = s("line", { class: "s-zero" }), rowsG = s("g", { class: "s-rows" }), band = s("rect", { class: "s-band" }), tallG = s("text", { class: "s-tall" }, "Taller: further ahead"); art.append(band, zero, tallG);
for (const x of STICKS) {
  const g = s("g", { class: `s-stick s-${x.id}` }), bars = s("g"), body = s("rect", { class: "s-body" }), ties = s("g"), dots = s("g", { class: "s-dots" }), ticks = s("path", { class: "s-ticks" }), glass = s("g", { class: "s-glass" }), pane = s("rect", { rx: 2 }), text = s("text", { "text-anchor": "middle" });
  g.append(bars, body, ties, ticks, dots); glass.append(pane, text); art.append(g);
  const name = h("button", { type: "button", class: "s-name", id: `name-${x.id}`, onclick: () => state.set({ stick: state.value.stick === x.id ? "" : x.id }), onpointerenter: () => over.querySelectorAll(".s-name").forEach((n) => n.classList.toggle("is-near", n === name)), onpointerleave: () => name.classList.remove("is-near") });
  const count = (what) => h("button", { type: "button", class: `s-count s-${what}`, id: `${what}-${x.id}`, onclick: () => { const cut = `${x.id}.${what}`; state.set(state.value.cut === cut && state.value.list ? { cut: "", list: false } : { cut, list: true }); } });
  const right = h("span", { class: "s-right" }), left = h("span", { class: "s-left" }), test = h("button", { type: "button", class: "s-count s-test", id: `test-${x.id}`, onclick: () => state.set(state.value.cut === "nat.tested" && state.value.list ? { cut: "", list: false } : { cut: "nat.tested", list: true }) }), better = count("better"), worse = count("worse"), same = count("same"); right.append(better, ...(x.id === "nat" ? [test] : [])); left.append(worse, same);
  const slide = h("div", { class: "s-slide", id: `slide-${x.id}`, role: "slider", tabindex: "0", "aria-valuemin": "1" });
  slide.addEventListener("keydown", (e) => key(e, x.id)); slide.addEventListener("focus", () => { if (slide.matches(":focus-visible")) { near = x.id; point(state.value.item || at0(x.id)); } }); slide.addEventListener("blur", () => point(null));
  over.append(slide, left, right, name); G[x.id] = { g, bars, ties, dots, body, ticks, glass, pane, text, name, left, right, better, worse, same, test, slide }; marks.set(x.id, new Map());
}
art.append(rowsG); for (const k of IDS) art.append(G[k].glass);
let near = "reg"; const at0 = (k) => { const c = sticks[k]; return c.rows[clamp(c.z, 0, c.rows.length - 1)]?.id ?? null; };

const ease = (t) => { let a = 0, b = 1; const X = (p) => 3 * (1 - p) ** 2 * p * .3 + 3 * (1 - p) * p * p * .1 + p ** 3; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (X(m) < t) a = m; else b = m; } const p = (a + b) / 2; return 3 * (1 - p) * p * p + p ** 3; };
function track(o, to) { for (const [p, v] of Object.entries(to)) { if (typeof o[p] !== "number") o[p] = v; else if (o[p] !== v) tracks.push([o, p, o[p], v]); } }
function go(ms) {
  cancelAnimationFrame(frame); started = performance.now(); if (calm.matches || document.hidden) ms = 0;
  const tick = (now) => { const p = ms ? clamp((now - started) / ms, 0, 1) : 1, e = ease(p); for (const [o, k, a, b] of tracks) o[k] = p === 1 ? b : a + (b - a) * e; paint(); if (p < 1) frame = requestAnimationFrame(tick); else { tracks = []; stage.classList.remove("is-moving"); if (main.classList.contains("is-arriving")) { main.classList.remove("is-arriving"); } arrived?.(); for (const k of IDS) for (const [id, m] of cur.marks[k] ?? []) if (m.gone) { marks.get(k).get(id)?.remove(); marks.get(k).delete(id); cur.marks[k].delete(id); } } };
  if (ms) frame = requestAnimationFrame(tick); else tick(started);
}
const px = (n) => n.toFixed(2);
function paint() {
  for (const k of IDS) {
    const c = cur.sticks[k], n = G[k]; if (!c) continue; n.g.setAttribute("transform", `translate(${px(c.x)} ${px(c.y)}) rotate(${px(c.r)})`); n.g.style.opacity = c.show > .02 ? 1 : 0;
    const L = -c.z * c.u, len = c.n * c.u, gapW = c.u > 9 ? 2 : c.u > 4.5 ? 1 : c.u > 2.6 ? .6 : 0; n.body.setAttribute("x", px(L)); n.body.setAttribute("width", px(len)); n.body.setAttribute("height", px(c.b));
    let d = ""; const from = Math.ceil(-c.z - .01), to = Math.floor(c.n - c.z + .01); if (c.b > 8) for (let i = from; i <= to; i++) { if (c.u < 6 && i % 5) continue; const t = i % 10 === 0 ? .62 : i % 5 === 0 ? .46 : .26; d += `M${px(i * c.u)} 0v${px(c.b * t)}`; } n.ticks.setAttribute("d", d);
    for (const [id, m] of cur.marks[k]) {
      const e = marks.get(k).get(id), hi = Math.max(m.g > 0 || m.g < 0 ? 2 : 0, Math.abs(m.g) * c.k), x = (m.i - c.z) * c.u + gapW / 2, w = Math.max(.5, c.u - gapW); e.setAttribute("x", px(x)); e.setAttribute("width", px(w)); e.style.opacity = m.o;
      if (m.tie) { e.setAttribute("y", 0); e.setAttribute("height", px(c.b)); } else { e.setAttribute("y", px(m.g > 0 ? -hi : c.b)); e.setAttribute("height", px(hi)); }
    }
    // Medicare's own test stands in the ruler: a full dot where it finds a difference, an open one where it does not. Too thin a ruler keeps the full ones.
    for (const e of n.dots.children) { const m = cur.marks[k].get(e.dataset.dot); e.style.opacity = m && !m.gone ? m.o : 0; if (!m) continue; const thin = c.u < 7; e.style.display = thin && e.classList.contains("is-same") ? "none" : ""; e.setAttribute("cx", px((m.i - c.z + .5) * c.u)); e.setAttribute("cy", px(c.b * (thin ? .5 : .68))); e.classList.toggle("is-dim", !isLit(byId.get(e.dataset.dot) ?? {})); e.setAttribute("r", px(thin ? 1.9 : Math.min(3.4, c.b * .2))); }
    n.name.style.transform = `translate(${px(c.nx)}px,${px(c.ny)}px) translateX(${px(-100 * c.na)}%)`; n.right.style.transform = `translate(${px(c.px)}px,${px(c.py)}px) translateY(-50%)`; n.left.style.transform = `translate(${px(c.wx)}px,${px(c.wy)}px) translateX(-100%)`;
    // The glass: over the same measure on every ruler, with that yardstick's figure in it. It never leaves the ruler, so it covers neither the count at its end nor a small bar.
    const a = c.ca ?? 0; n.glass.style.opacity = a; if (a > 0) { const half = c.gw / 2, from = c.x + L, x = len > c.gw ? clamp(c.x + (c.c + .5 - c.z) * c.u, from + half, from + len - half) : from + len / 2; n.pane.setAttribute("x", px(x - half)); n.pane.setAttribute("y", px(c.y)); n.pane.setAttribute("width", px(c.gw)); n.pane.setAttribute("height", px(c.b)); n.text.setAttribute("x", px(x)); n.text.setAttribute("y", px(c.y + c.b / 2 + (c.b < 16 ? 4.6 : 5.6))); }
  }
  const z = cur.zero; if (z) { zero.setAttribute("x1", px(z.x)); zero.setAttribute("x2", px(z.x)); zero.setAttribute("y1", px(z.a)); zero.setAttribute("y2", px(z.b)); }
  rowsG.style.opacity = clamp((cur.rows - .93) / .07, 0, 1); band.style.opacity = cur.rows > .9 ? 1 : 0;
}

/** Everything finds its new place at once. */
function arrange(ms = 620, moves = true) {
  const v = state.value, turn = v.stick; measure(); art.style.height = "0"; stage.style.height = "0"; over.classList.toggle("is-turned", !!turn); main.classList.toggle("is-turned", !!turn);
  line.el.parentNode.style.setProperty("--room", `${tallest()}px`);
  const head = stage.offsetTop, keyBox = $("#key"), kinds = $("#kinds"), { M, W, phone, dock } = room, put = (el, x, y) => (el.style.transform = `translate(${x}px,${y}px)`);
  keyBox.className = turn ? "is-side" : "is-row"; kinds.className = ""; let P, foot = 0; const avail = Math.max(dock ? 188 : phone ? 420 : 300, room.H - head - (dock ? 6 : phone ? 150 : 20));
  if (turn) {
    P = upright(turn); const w = phone ? W - 2 * M : P.side; keyBox.style.width = kinds.style.width = `${w}px`; const y = phone ? P.end + 14 : P.sideEnd + 22; put(keyBox, M, y); const y2 = y + keyBox.offsetHeight + 16; put(kinds, M, y2);
    if (phone) foot = y2 + kinds.offsetHeight - P.end + 8; else P.end = Math.max(P.end, y2 + kinds.offsetHeight + 8);
  } else {
    // The key runs along the foot. The kinds have the empty corner beside the shortest rulers; when it is too narrow they join the foot.
    P = flat(avail); keyBox.style.width = `${W - 2 * M - (phone ? 0 : 210)}px`; const kh = keyBox.offsetHeight + (phone ? 18 : 22);
    if (!phone && !dock) P = flat(avail - kh);
    kinds.style.width = "max-content"; const w = kinds.offsetWidth, h = kinds.offsetHeight, ends = (y) => Math.max(...IDS.map((k) => { const c = P.sticks[k], up = Math.max(0, ...sticks[k].rows.map((r) => (r.s[k] === 1 ? tall(r, k) * c.k : 0))); return c.y + c.b + 10 > y ? c.px + wide(numText(k).join(""), P.big) : c.y - up > y ? 0 : 0; }));
    let y = P.end - h, x = phone || dock ? 1e9 : ends(y - 24) + 48;
    if (x + w <= W - M) { x = used.length < FEW ? x : Math.min(W - M - w, Math.max(x, (x + W - M - w) / 2)); put(kinds, x, y); put(keyBox, M, Math.max(P.end + 14, avail - kh + 4)); foot = kh; }
    else {
      kinds.className = "is-row"; kinds.style.width = `${W - 2 * M}px`; const h2 = kinds.offsetHeight + 10; if (!phone && !dock) P = flat(avail - kh - h2);
      const base = phone || dock ? P.end + 18 : Math.max(P.end + 12, avail - kh - h2 + 4); if (phone) { put(keyBox, M, base); put(kinds, M, base + kh); } else { put(kinds, M, base); put(keyBox, M, base + h2); } foot = kh + h2 + 14;
    }
  }
  P.high = Math.max(P.end + foot + (phone || dock ? 56 : turn ? 50 : 0), avail); plan = P; stage.style.height = `${P.high}px`; art.setAttribute("width", room.W); art.setAttribute("height", P.high); art.style.height = `${P.high}px`; art.style.touchAction = "pan-y";
  const first = !cur.zero, arrive = first && !calm.matches && !turn; tracks = [];
  for (const k of IDS) {
    const c = sticks[k], to = P.sticks[k], m = (cur.marks[k] ??= new Map()), els = marks.get(k), n = G[k], S = (cur.sticks[k] ??= {});
    if (arrive) { Object.assign(S, to, { x: to.x + (to.z - P.Z) * to.u, px: to.px + (to.z - P.Z) * to.u }); } // once: five equal sticks lie level, then slide to their counts
    track(S, to); n.g.classList.toggle("is-fine", to.u < 7);
    c.rows.forEach((r, i) => {
      const g = r.s[k] * tall(r, k); let e = els.get(r.id), at = m.get(r.id); if (!e) { e = s("rect"); els.set(r.id, e); at = { i, g: 0, o: first ? 1 : 0 }; m.set(r.id, at); if (first) at.g = g; }
      at.gone = false; at.tie = r.s[k] === 0; if (e.parentNode !== (at.tie ? n.ties : n.bars)) (at.tie ? n.ties : n.bars).append(e); e.dataset.item = r.id; track(at, { i, g, o: 1 }); e.dataset.s = r.s[k]; e.classList.toggle("is-hollow", r.g[k] === null && r.s[k] !== 0); e.dataset.test = k === "nat" && tested(r) ? r.verdict : "";
    });
    for (const [id, at] of m) if (!c.at.has(id)) { at.gone = true; track(at, { g: 0, o: 0 }); }
    n.dots.replaceChildren(...(k === (turn || "nat") ? c.rows.filter((r) => tested(r)).map((r) => s("circle", { "data-dot": r.id, class: `s-dot is-${r.verdict}` })) : []));
    const nm = turn ? STICK[k].brief : nameOn(k); n.name.textContent = nm; n.name.setAttribute("aria-pressed", String(turn === k)); n.name.setAttribute("aria-label", turn === k ? `${STICK[k].name}, every measure shown. Back to all five yardsticks` : `${STICK[k].name}: show every measure by name`);
    const [a, b] = numText(k); n.better.replaceChildren(...(c.rows.length ? [h("b", {}, a), room.phone && !turn ? b.trim() : b] : ["not given"])); n.better.classList.toggle("is-none", !c.rows.length); n.worse.replaceChildren(`${c.worse} worse`); n.same.replaceChildren(`${c.same} same`); n.same.hidden = !c.same;
    if (k === "nat") { const x = trial(c.rows); n.test.hidden = !!turn || !c.rows.length || (room.dock && room.phone); const says = testLines(x, room.phone); n.test.replaceChildren(...says.map(([w, t]) => h("span", {}, w ? s("svg", { width: 9, height: 9, viewBox: "0 0 9 9", "aria-hidden": "true" }, s("circle", { class: `s-dot is-${w}`, cx: 4.5, cy: 4.5, r: 3.4 })) : "", t))); n.test.style.left = room.phone ? `${room.W - room.M - 15 - Math.max(...says.map(([, t]) => wide(t, 13, 600))) - P.sticks.nat.px}px` : ""; n.test.setAttribute("aria-label", `Medicare’s own test against the U.S. figure: ${x.better} better, ${x.worse} worse, ${x.same} without a detected difference, ${x.missing} without a usable test. List measures`); }
    for (const [w, word] of [["better", "better than"], ["worse", "worse than"], ["same", "the same as"]]) n[w].setAttribute("aria-label", `${c[w]} of ${c.n} ${word} ${STICK[k].name}: list them`);
    const mini = turn && turn !== k; n.name.hidden = !!turn && room.phone; n.left.hidden = mini || !c.rows.length; n.right.hidden = mini && room.phone; n.slide.hidden = mini || !c.rows.length; n.name.classList.toggle("is-on", turn === k); n.right.classList.toggle("is-mini", !!mini); n.name.classList.toggle("is-mini", !!turn);
    const o = P.sticks[k]; Object.assign(n.slide.style, o.r ? { left: `${o.x - o.b}px`, top: `${o.y - o.z * o.u}px`, width: `${o.b}px`, height: `${o.n * o.u}px` } : { left: `${o.x - o.z * o.u}px`, top: `${o.y}px`, width: `${o.n * o.u}px`, height: `${o.b}px` });
    n.slide.setAttribute("aria-orientation", o.r ? "vertical" : "horizontal"); n.slide.setAttribute("aria-label", `Measures along ${STICK[k].name}`); n.slide.setAttribute("aria-valuemax", c.rows.length);
  }
  // What a bar's height means is said over the first ruler, where the low bars leave room for it.
  { const c = P.sticks.bot, z = phone || dock ? 13 : 16, w = wide("Taller: further ahead", z, 500), first = sticks.bot.rows.filter((r, i) => r.s.bot === 1 && (i - c.z) * c.u < w + 16), y = c.y - Math.max(0, ...first.map((r) => tall(r, "bot") * c.k)) - 10; tallG.style.display = turn || y < z || first.length * c.u < w ? "none" : ""; tallG.setAttribute("x", px(c.x + 8)); tallG.setAttribute("y", px(y)); tallG.style.fontSize = `${z}px`; }
  cur.zero ??= { x: P.zero[0], a: P.zero[1], b: P.zero[2] }; track(cur.zero, { x: P.zero[0], a: P.zero[1], b: P.zero[2] }); if (turn) writeRows(P, turn); track(cur, { rows: turn ? 1 : 0 });
  if (turn !== shown) { if (shown !== null && scrollY > stage.offsetTop) scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" }); shown = turn; }
  light(true); main.classList.toggle("is-arriving", arrive); stage.classList.toggle("is-moving", moves && !first && ms > 300 && !calm.matches && !document.hidden); go(first ? (arrive ? 760 : 0) : ms);
}
function writeRows(P, turn) {
  const c = sticks[turn], out = [], me = short(`va:${state.value.station}`), col = P.table === 2 ? [P.R - 292, P.R - 176, P.R - 160] : [P.R - 74, P.R], head = (x, y, ...lines) => out.push(s("text", { "text-anchor": "end", class: "s-colhead" }, lines.map((t, j) => s("tspan", { x, y: y - (lines.length - 1 - j) * 15 }, t))));
  if (P.table === 2) { head(col[0], P.top - 15, me); head(col[1], P.top - 15, STICK[turn].col); } else if (P.table) { head(col[0], P.top - 12, me.replace(/ VA$/, ""), "VA"); head(col[1], P.top - 12, ...STICK[turn].col.split(" ")); }
  c.rows.forEach((r, i) => {
    const y = P.top + (i + .5) * P.pitch, up = r.s[turn] === 1, lines = P.wrap(r.name, P.half), lh = 14, g = s("g", { class: "s-row", "data-row": r.id }), two = [fig(r.score, r), fig(r.y[turn], r)], n = lines.length + (room.phone ? 1 : 0), at = (j) => y + 4.6 + (j - (n - 1) / 2) * lh;
    const x = up ? P.x - P.body - 9 : P.x + 9; g.append(s("text", { "text-anchor": up ? "end" : "start", class: "s-rowname" }, lines.map((t, j) => s("tspan", { x, y: at(j) }, t)), room.phone ? [s("tspan", { x, y: at(n - 1), class: "s-mine" }, two[0]), s("tspan", { dx: 6 }, "against"), s("tspan", { dx: 6 }, two[1])] : []));
    if (P.table) g.append(s("text", { x: col[0], y: y + 4.6, "text-anchor": "end" }, two[0]), s("text", { x: col[1], y: y + 4.6, "text-anchor": "end" }, two[1]), r.unit === "%" || P.table < 2 ? "" : s("text", { x: col[2], y: y + 4.6 }, r.unit)); out.push(g);
  });
  rowsG.replaceChildren(...out);
}

/** Which marks are in full color, where the glass stands, and what the line says. */
function light(quick = false) {
  const v = state.value, id = hover ?? (byId.has(v.item) ? v.item : null), r = id ? byId.get(id) : null, spare = r ? null : all.find((x) => x.id === v.item);
  for (const k of IDS) {
    const S = cur.sticks[k]; for (const [i, e] of marks.get(k)) { const x = byId.get(i); e.setAttribute("class", `s-mark${x && isLit(x) ? "" : " is-dim"}${i === id ? " is-on" : id ? " is-back" : ""}${e.classList.contains("is-hollow") ? " is-hollow" : ""}`); }
    const at = id ? sticks[k].at.get(id) : undefined, big = !v.stick; if (!S) continue;
    if (at !== undefined && big) { const t = fig(r.y[k], r), gw = Math.max(26, wide(t, plan?.body < 16 ? 13 : 16) + 12); G[k].text.textContent = t; if (quick || !S.ca || calm.matches) Object.assign(S, { c: at, gw, ca: 1 }); else { S.ca = 1; slideGlass(S, at, gw); } } else { S.ca = 0; }
    const c = sticks[k], i = at ?? clamp(c.z, 0, Math.max(0, c.rows.length - 1)), x = c.rows[i]; G[k].slide.setAttribute("aria-valuenow", i + 1); if (x) G[k].slide.setAttribute("aria-valuetext", `${x.name}: ${fig(x.score, x)}, ${STICK[k].name} ${fig(x.y[k], x)}, ${WORD[x.s[k]]}`);
  }
  rowsG.querySelectorAll(".s-row").forEach((g) => { const x = byId.get(g.dataset.row); g.classList.toggle("is-on", g.dataset.row === id); g.classList.toggle("is-dim", !!x && !isLit(x)); });
  const T = v.stick && plan?.pitch && id ? sticks[v.stick].at.get(id) : undefined; if (T !== undefined) { for (const [a, b] of [["x", plan.L - 8], ["width", plan.R - plan.L + 16], ["y", plan.top + T * plan.pitch], ["height", plan.pitch]]) band.setAttribute(a, b); band.style.display = ""; } else band.style.display = "none";
  speak(r ?? spare); if (!frameBusy()) paint();
}
const frameBusy = () => tracks.length > 0;
let sliding = 0; const slides = new Map();
function slideGlass(S, c, gw) { slides.set(S, { a: S.c, b: c, wa: S.gw, wb: gw, t: performance.now() }); cancelAnimationFrame(sliding); const step = (now) => { for (const [o, m] of slides) { const p = clamp((now - m.t) / 160, 0, 1), e = 1 - (1 - p) ** 3; o.c = m.a + (m.b - m.a) * e; o.gw = m.wa + (m.wb - m.wa) * e; if (p === 1) slides.delete(o); } if (!frameBusy()) paint(); if (slides.size) sliding = requestAnimationFrame(step); }; sliding = requestAnimationFrame(step); }

/* ---------- the answer ---------- */
/** Opening, the rulers answer and this line is empty. For one measure it holds what no ruler can: its name, this hospital's own figure and the unit. */
const speak = (r) => { line.set(r ? sentence(r) : say``); $("#care").textContent = careOf(r); };
function sentence(r) {
  const unit = r.unit === "%" ? "" : `${r.unit}${r.rawUnit && r.rawUnit !== r.unit ? " (" + r.rawUnit + ")" : ""}, `, name = h("b", { class: "s-what" }, r.name), mine = h("b", { class: "s-what" }, r.score === null ? "no figure" : fig(r.score, r)), way = `${unit}${r.up ? "higher" : "lower"} is better`;
  if (byId.has(r.id)) return say`${name} ${mine} ${h("span", { class: "s-way" }, way)}`;
  const miss = IDS.filter((x) => r.y[x] === null).map((x) => STICK[x].than); return say`${name} ${mine} ${h("span", { class: "s-way" }, `Not on the yardsticks${miss.length ? `: no figure for ${miss.length === 5 ? "any of the five" : miss.join(" or ")}` : ""}`)}`;
}
/** With nothing to draw it is the care behind every figure the release gives for this hospital. */
function careOf(r, rows = used.length ? used.filter(isLit) : all.filter((x) => x.score !== null)) { const all = r ? [r.t].filter(Boolean) : rows.map((x) => x.t).filter(Boolean); return all.length ? `care ${month(Math.min(...all.map((d) => d[0])))} to ${month(Math.max(...all.map((d) => d[1])))}` : used.length ? "care dates not given" : ""; }

/** The sentence to cite, from what the page now shows. */
function cite() {
  const v = state.value, me = show(`va:${v.station}`), k = v.stick, r = all.find((x) => x.id === v.item), ks = k ? [k] : IDS, end = `U.S. Department of Veterans Affairs, ${releaseName()} comparison of VA and community hospitals.`, join = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
  const when = careOf(r).replace(/^care (?=[A-Z])/, "Care from ").replace(/^care/, "Care");
  if (r) return `${r.name}, ${me}: ${r.score === null ? "no figure" : fig(r.score, r)} (${r.unit === "%" ? "" : `${r.unit}; `}${r.up ? "higher" : "lower"} is better), against ${join(ks.map((x) => `${fig(r.y[x], r)} for ${STICK[x].than}${r.s[x] === null ? "" : ` (${r.s[x] ? `${off(r, x)} ${WORD[r.s[x]]}` : "the same"})`}`))}. ${tested(r) ? `Medicare’s own test finds it ${{ same: "no different from", better: "better than", worse: "worse than" }[r.verdict]} the U.S. figure. ` : r.verdict ? "Medicare had too few cases to test it. " : "The release gives no Medicare test of it. "}${when}. ${end}`;
  if (!used.length) return `${me}, ${releaseName()}: the VA does not give figures for all five yardsticks. ${end}`;
  const given = ks.filter((id) => sticks[id].rows.length), lacks = ks.filter((id) => !sticks[id].rows.length); if (!given.length) return `${me}, ${releaseName()}: the VA gives no figures for ${join(lacks.map((id) => STICK[id].than))}. ${end}`;
  const x = trial(used), has = (id) => used.some((y) => isLit(y) && y.id === id), n = used.filter(isLit).length, left = all.length - used.length, part = (id, i) => { const c = sticks[id]; return `${STICK[id].than} on ${c.better} of ${c.n}${i ? "" : " measures"} (${c.same} the same, ${c.worse} worse)`; };
  return `${v.kind ? `${kindName()}: ` : ""}${me} was better than ${join(given.map(part))}. ${lacks.length ? `The release gives no figures for ${join(lacks.map((id) => STICK[id].than))}. ` : ""}${v.every ? "Each yardstick is compared on every measure it has." : `Counted: the ${v.kind ? `${n} ${n === 1 ? "measure" : "measures"} of this kind` : `${n} quality measures`} with a figure for the hospital and all five yardsticks${v.only && v.kind ? "" : `; ${left} of ${all.length} listed are left out`}.`} Any gap counts. ${x.n ? `Medicare’s own test of ${x.n} of these against the U.S. figure: ${x.better} better, ${x.worse} worse, ${x.same} without a detected difference and ${x.missing} without a usable test.` : "The release gives no Medicare test of these."}${["line-rate", "line-ratio"].every(has) ? " Central line and urinary catheter infections each count twice, as a rate and a ratio." : ""} ${when}. ${end}`;
}
/** The tallest the answer gets for any measure at this width, so that pointing at one never moves the drawing. */
const rooms = new Map(), ghost = h("p", { class: "ev-answer s-ghost", "aria-hidden": "true" });
function tallest() {
  const v = state.value, key = [main.clientWidth, main.className, v.station, v.release, v.stick, v.every, v.only, v.kind].join("|"); if (rooms.has(key)) return rooms.get(key);
  $("#line").append(ghost); let top = 0; for (const r of used) { ghost.replaceChildren(...sentence(r).nodes); top = Math.max(top, ghost.offsetHeight); } ghost.remove(); rooms.set(key, top); return top;
}

/* ---------- touching a stick ---------- */
function point(id) { if (id === hover) return; hover = id; table.point(id); light(); }
function pin(id) { state.set({ item: state.value.item === id ? "" : id }); }
function under(e) {
  const b = art.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, t = state.value.stick; if (!plan) return null;
  if (t) { const c = sticks[t], i = Math.floor((y - plan.top) / plan.pitch); return x > plan.L - 12 && c.rows[i] ? { k: t, id: c.rows[i].id } : null; }
  let best = null; for (const k of IDS) { const c = plan.sticks[k], mid = c.y + c.b / 2, d = Math.abs(y - mid), side = x < c.x ? 1 : -1, reach = y > mid === side > 0 ? 80 : 30; if (d < reach && (!best || d < best.d)) best = { k, d }; } if (!best) return null;
  const c = plan.sticks[best.k], i = Math.floor((x - c.x) / c.u + c.z), j = clamp(i, 0, c.n - 1); return Math.abs(i - j) * c.u > 14 ? null : { k: best.k, id: sticks[best.k].rows[j].id };
}
let finger = null;
art.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" && !finger) return; const t = under(e); if (t) near = t.k; if (finger && t) finger.moved ||= Math.abs(e.clientX - finger.x) > 6; art.style.cursor = t ? "pointer" : ""; if (t || !finger) point(t?.id ?? null); });
art.addEventListener("pointerdown", (e) => { finger = { x: e.clientX, y: e.clientY, moved: false }; if (e.pointerType !== "mouse" && !state.value.stick) { const t = under(e); if (t) { near = t.k; point(t.id); } } });
art.addEventListener("pointerup", (e) => { const f = finger, id = under(e)?.id ?? (f?.moved ? hover : null); finger = null; if (!f) return; if (e.pointerType !== "mouse") hover = null; if (id) { if (f.moved) state.set({ item: id }); else pin(id); } else if (state.value.item && !f.moved) state.set({ item: "" }); });
art.addEventListener("pointercancel", () => { finger = null; point(null); }); art.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { finger = null; point(null); } });
function key(e, k) {
  const rows = sticks[k].rows, i = sticks[k].at.get(hover ?? state.value.item) ?? sticks[k].z, to = { ArrowRight: i + 1, ArrowDown: state.value.stick ? i + 1 : i - 1, ArrowLeft: i - 1, ArrowUp: state.value.stick ? i - 1 : i + 1, PageDown: i - 5, PageUp: i + 5, Home: 0, End: rows.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); near = k; point(rows[clamp(to, 0, rows.length - 1)].id); } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pin(hover ?? rows[clamp(i, 0, rows.length - 1)].id); }
}
addEventListener("keydown", (e) => { if (e.key !== "Escape" || e.defaultPrevented || document.querySelector(".ev-list")?.contains(document.activeElement)) return; if (state.value.item) { hover = null; state.set({ item: "" }); } else if (state.value.stick) state.set({ stick: "" }); });

/* ---------- the list ---------- */
const against = (k) => ({ id: k, head: STICK[k].brief, unit: "its figure", value: (r) => (r.score === null || r.y[k] === null ? gap("unreported", r.y[k] === null ? "not given" : fig(r.y[k], r)) : r.g[k] ?? r.s[k] * HOLLOW), show: (_, r) => `${r.s[k] ? `${WORD[r.s[k]]} than` : "same as"} ${fig(r.y[k], r)}`, order: ["furthest below first", "furthest above first"] });
const table = list({
  name: "Measures", things: ["measure", "measures"], needs: 860,
  columns: [{ id: "name", head: "Measure", value: (r) => r.name, width: 150 }, { id: "own", head: "This hospital", unit: "figure", value: (r) => r.score ?? gap("unreported"), show: (_, r) => fig(r.score, r) }, against("reg"), against("va"), { id: "beats", head: "Better than", unit: "of 5", value: (r) => (r.full ? r.beats : gap("na", "not all five")), order: ["fewest first", "most first"] }, against("nat"), against("five"), against("bot"), { id: "med", head: "Medicare’s test", unit: "against U.S.", value: (r) => (r.verdict ? { better: "better", worse: "worse", same: "no different", small: "too few cases" }[r.verdict] : gap("na", "none given")) }, { id: "kind", head: "Kind", value: (r) => KINDS.find((k) => k[1] === r.kind)?.[2] ?? r.kind, record: true }],
  sort: ["beats", "down"], search: (r) => `${r.label} ${r.unit}`,
  record: (r) => ({ ids: [["Record", r.record]], facts: [["VA unit as reported", r.rawUnit || "Not given"], ["Unit", `${r.unit}, ${r.up ? "higher" : "lower"} is better`], ["Care at this hospital", r.t ? care(r.t) : gap("unreported", "dates not given")], ...(r.dated ? [["Dates from", r.dated]] : []), ["Care elsewhere", r.ct ? care(r.ct) : gap("unreported", "dates not given")], ["Medicare’s words", r.verdict ? r.said.replace(/Disc$/, "Discharges") : gap("na", "none given")], ["The VA’s words", r.label], ["In the VA’s file", r.file.replace(":", ", cell ")]], links: [["VA release, all hospitals", r.zip], ["VA data page", srcOf()?.url]] }),
  where: (id) => (state.value.stick ? rowsG.querySelector(`[data-row="${CSS.escape(id)}"]`) : marks.get(near).get(id)), onchoose: (id) => { hover = null; state.set({ item: id ?? "" }); }, onpoint: (id) => { hover = id; light(); }, onorder: ([a, b]) => state.set({ sort: `${a}.${b}` }, { replace: true }), onroom: ({ mode, height }) => { open = mode === "foot" ? height : null; }, onsearch: (t) => state.set({ find: t }, { replace: true }),
});
const day = (d) => new Date(`${d}T12:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }), srcOf = () => sources.find((x) => x.id === `va-vac3-fy${state.value.release.split("-")[0]}`), releaseName = (r = state.value.release) => `fiscal ${r.split("-")[0]}, quarter ${r.split("-")[1]}`;
const cutRows = () => { const [k, w] = state.value.cut.split("."); return w === "out" || k === "out" ? all.filter((r) => !used.includes(r)) : w === "tested" ? sticks.nat.rows.filter((r) => isLit(r) && tested(r)) : STICK[k] ? sticks[k].rows.filter((r) => isLit(r) && WORD[r.s[k]] === w) : null; };
function fill() {
  const v = state.value, cut = cutRows(), [k, w] = v.cut.split("."), out = k === "out", left = all.length - used.length, says = out ? "measures left out of the count" : w === "tested" ? "tested by Medicare against the U.S. figure" : cut ? `${w === "same" ? "the same as" : `${w} than`} ${STICK[k].than}${v.kind ? `, ${kindName().toLowerCase()}` : ""}` : v.only && v.kind ? kindName().toLowerCase() : "";
  table.set({ rows: cut ?? used, total: cut || (v.only && v.kind) ? (out ? all.length : all.filter((r) => (v.every ? r.score !== null : r.full)).length) : null, only: says ? { says, clear: () => state.set(cut ? { cut: "" } : { kind: "", only: false }) } : null, lit: v.kind && !v.only && !cut ? { says: kindName(), has: isLit } : null, chosen: v.item || null, sort: v.sort.split("."), search: v.find, links: !out && left && !v.only ? [h("button", { type: "button", class: "ev-act", onclick: () => state.set({ cut: "out.all" }) }, `Show the ${left} left out`)] : [] });
}
table.onopen = (is) => state.set(is ? { list: true } : { list: false, cut: "" }, { replace: true });

/* ---------- the words ---------- */
const row = (on, act, ...kids) => h("button", { type: "button", class: "k-row s-pick", "aria-pressed": String(on), onclick: () => { closeSheet(true); act(); } }, ...kids), kid = (a, b) => [h("span", {}, a), h("span", { class: "s-of" }, b)];
$("#station").onclick = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "VA hospital" }, STATIONS.map((x) => row(state.value.station === x, () => { hover = null; state.set({ station: x, cut: "" }); }, show(`va:${x}`)))));
$("#against").onclick = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "Yardstick" }, row(!state.value.stick, () => state.set({ stick: "" }), kid("All five yardsticks", "")), STICKS.map((x) => row(state.value.stick === x.id, () => state.set({ stick: x.id }), kid(x.name, `better on ${sticks[x.id].better} of ${sticks[x.id].n}`)))));
$("#measures").onclick = (e) => { const v = state.value, full = all.filter((r) => r.full).length, n = IDS.map((k) => all.filter((r) => r.s[k] !== null).length).filter(Boolean);
  openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "Measures" }, row(!v.every, () => state.set({ every: false, cut: "" }), kid("The same measures for all five", `${full}`)), row(v.every, () => state.set({ every: true, cut: "" }), kid("Every measure each yardstick has", `${Math.min(...n)} to ${Math.max(...n)}`)))); };
$("#release").onclick = (e) => {
  const one = (r) => row(state.value.release === `${r.fy}-${r.fq}`, () => { hover = null; state.set({ release: `${r.fy}-${r.fq}`, cut: "" }); }, h("span", {}, `${r.fy}, quarter ${r.fq}`), ...(r.fair ? [h("span", { class: "s-of" }, `${r.reg} of ${r.fair}`), h("span", { class: "s-of" }, `${r.va} of ${r.fair}`)] : [h("span", { class: "s-of s-no" }, "not all five given")]));
  const lack = releases.filter((r) => !r.fair), at = lack.some((r) => `${r.fy}-${r.fq}` === state.value.release), old = h("div", { hidden: !at }, lack.map(one)), more = h("button", { type: "button", class: "k-row s-pick s-old", "aria-expanded": String(at), onclick: () => { old.hidden = !old.hidden; more.setAttribute("aria-expanded", String(!old.hidden)); } }, h("span", {}, `${lack.length} releases without all five yardsticks`));
  openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "VA release", class: "s-releases" }, h("p", { class: "s-head s-three" }, h("span", {}, "Fiscal year, quarter"), h("span", {}, "Better than region"), h("span", {}, "Better than VA")), releases.filter((r) => r.fair).map(one), lack.length ? [more, old] : null));
};
function words() {
  const v = state.value;
  $("#station").textContent = short(`va:${v.station}`); $("#against").textContent = v.stick ? STICK[v.stick].than : "five yardsticks"; document.title = `${short(`va:${v.station}`)} against ${v.stick ? STICK[v.stick].name : "five yardsticks"}`;
  const n = IDS.map((k) => sticks[k].rows.length).filter(Boolean), lo = Math.min(...n), hi = Math.max(...n); $("#measures").textContent = !used.length ? "Measures with all five figures: unavailable" : v.every ? `${lo === hi ? hi : `${lo} to ${hi}`} measures, all each yardstick has` : `${used.length} of ${v.only && v.kind ? all.filter((r) => r.full).length : all.length} quality measures`;
  $("#lit").replaceChildren(...(v.kind ? [h("span", { id: "says" }, v.only ? `Only ${kindName().toLowerCase()}` : `Highlighting ${used.filter(isLit).length} of ${used.length}`), v.only ? "" : h("button", { type: "button", class: "ev-act", id: "only", onclick: () => state.set({ only: true, cut: "" }) }, "Show only these"), h("button", { type: "button", class: "ev-act", id: "every", onclick: () => state.set({ kind: "", only: false, cut: "" }) }, v.only ? "Show every kind" : "Stop")] : []), ...(v.stick ? [h("button", { type: "button", class: "ev-act", id: "five", onclick: () => state.set({ stick: "" }) }, "Show all five")] : []));
  $("#release").textContent = `VA ${releaseName()}`; $("#care").textContent = careOf(all.find((x) => x.id === v.item));
}
const swatch = (cls, d) => s("svg", { width: 22, height: 22, viewBox: "0 0 22 22", "aria-hidden": "true", class: cls }, d);
function legend() {
  const stick = () => s("path", { class: "s-body", d: "M.5 .5h21v6h-21z" }), items = [
    [swatch("", [s("rect", { "data-s": 1, class: "s-mark", x: 3, y: 1, width: 6, height: 13 }), s("rect", { "data-s": 1, class: "s-mark", x: 12, y: 5, width: 6, height: 9 }), s("path", { class: "s-body", d: "M.5 14.500h21v6h-21z" })]), "Better by any amount, one bar a measure"],
    [swatch("", [stick(), s("rect", { "data-s": -1, class: "s-mark", x: 3, y: 7, width: 6, height: 13 }), s("rect", { "data-s": -1, class: "s-mark", x: 12, y: 7, width: 6, height: 9 })]), "Worse"],
    [swatch("", [s("path", { class: "s-body", d: "M.5 7.500h21v7h-21z" }), s("rect", { "data-s": 0, class: "s-mark", x: 8, y: 7, width: 6, height: 8 })]), "Same figure"]];
  if (used.some((r) => IDS.some((k) => r.s[k] && r.g[k] === null))) items.push([swatch("", [s("rect", { "data-s": 1, class: "s-mark is-hollow", x: 3, y: 4, width: 6, height: 10 }), s("path", { class: "s-body", d: "M.5 14.500h21v6h-21z" })]), "Size of gap unknown"]);
  const five = !state.value.stick, stair = (d, t) => h("p", {}, swatch("", [s("path", { class: "s-stair", d })]), h("span", {}, t));
  const x = five ? {} : trial(used), dot = (w) => swatch("", [s("path", { class: "s-body", d: "M.5 4.500h21v13h-21z" }), s("circle", { class: `s-dot is-${w}`, cx: 11, cy: 11, r: 3.4 })]);
  if (x.n) for (const [w, word] of [["better", "better than U.S. by Medicare’s test"], ["worse", "worse than U.S. by its test"], ["same", "no different from U.S."]]) if (x[w]) items.push([dot(w), `${x[w]} ${word}`]);
  $("#key").replaceChildren(...items.map(([m, t]) => h("p", {}, m, h("span", {}, t))), five ? (main.clientWidth < 640 ? stair("M1 20.500h20M4 20v-4M8.500 20v-7M13 20v-11M17.500 20v-16", "Taller: further ahead") : "") : stair("M3 1v20M3 5h5M3 11h10M3 17h16", "Longer: a larger gap"));
  const v = state.value, some = all.filter((r) => (v.every ? r.score !== null : r.full)), pick = (id, n, t) => h("button", { type: "button", class: "s-kind", "data-kind": id, "aria-pressed": String(v.kind === id), onclick: () => { hover = null; state.set({ kind: v.kind === id ? "" : id, only: v.kind !== id && v.only, cut: "" }); } }, h("b", {}, `${n}`), h("span", {}, t));
  const keep = document.activeElement?.dataset?.kind; $("#kinds").replaceChildren(...KINDS.map(([, id, t]) => { const n = some.filter((r) => r.kind === id).length; return n ? pick(id, n, t) : ""; })); if (keep) $(`#kinds [data-kind="${keep}"]`)?.focus({ preventScroll: true });
}

/* ---------- source and download ---------- */
const source = () => ({
  cite: cite(),
  from: [links(sources.filter((x) => x.id === srcOf()?.id).map((x) => [x.title.replace(/ {2,}/g, " "), x.url, "U.S. Department of Veterans Affairs"])), `File of ${releaseName()}. Commons data of ${day(srcOf()?.loaded)}.`],
  counted: [`Measures with a figure for ${show(`va:${state.value.station}`)}${state.value.station === "642" ? ", officially Corporal Michael J. Crescenz VA Medical Center" : ""}. Better follows the direction the VA prefers. Each measure counts once, also where two measure the same infections.`, "A bar is as long as the gap, counted in steps. One step is the distance between the U.S. figure and the bottom tenth for that measure. On each ruler the measures stand in order of gap.", "The VA gives one median or average for each group and does not list the hospitals in it, or in the region."],
  marks: [], credit: srcOf()?.attribution,
});
const save = () => { const v = state.value, D = (k) => [{ id: k, head: STICK[k].name, value: (r) => r.y[k], means: k === "bot" ? "the figure that marks off the bottom tenth, as given by the VA" : "median or average, as given by the VA" }, { id: `${k}s`, head: `Against ${STICK[k].name}`, value: (r) => (r.s[k] === null ? gap("na", "not compared") : WORD[r.s[k]]) }, { id: `${k}g`, head: `Gap in steps, ${STICK[k].name}`, value: (r) => (r.g[k] === null ? gap("na", "size unknown") : +r.g[k].toFixed(4)), means: "gap divided by the distance between the U.S. figure and the bottom tenth; above zero is better" }];
  download({ file: `va-yardsticks-${v.station}-${v.release}`, what: `${show(`va:${v.station}`)} against five yardsticks`, choices: { Measures: v.every ? "every measure each yardstick has" : "same measures for all five yardsticks", Highlight: v.kind ? `${kindName()}${v.only ? ", only these" : ""}` : "none", Yardstick: v.stick ? STICK[v.stick].name : "all five", "Rows chosen": v.cut ? table.says : "all counted measures" }, shown: table.says, dates: `VA release, ${releaseName()}; ${careOf(null, used)}`, definitions: ["Better follows the direction the VA prefers; any gap counts.", "One step is the distance between the U.S. figure and the bottom tenth for that measure."], source: [`U.S. Department of Veterans Affairs, ${srcOf()?.title}`, srcOf()?.url],
    columns: [{ id: "name", head: "Measure", value: (r) => r.name }, { id: "label", head: "Measure as the VA words it", value: (r) => r.label }, { id: "kind", head: "Kind", value: (r) => KINDS.find((k) => k[1] === r.kind)?.[2] }, { id: "unit", head: "Unit", value: (r) => (r.unit === "%" ? "percent" : r.unit) }, { id: "dir", head: "Preferred direction", value: (r) => (r.up ? "higher" : "lower") }, { id: "own", head: show(`va:${v.station}`), value: (r) => r.score ?? gap("unreported") }, ...IDS.flatMap(D), { id: "med", head: "Medicare's own test", value: (r) => (r.verdict ? r.said : gap("na", "none given")) }, { id: "t", head: "Care at this hospital", value: (r) => (r.t ? care(r.t) : gap("unreported", "dates not given")) }, { id: "dated", head: "Dates from", value: (r) => r.dated ?? gap("unreported") }, { id: "ct", head: "Care elsewhere", value: (r) => (r.ct ? care(r.ct) : gap("unreported", "dates not given")) }, { id: "rec", head: "Record", value: (r) => r.record }, { id: "file", head: "File and cell", value: (r) => r.file }, { id: "zip", head: "Address", value: (r) => r.zip }], rows: table.rows }); };
const acts = corner({ reset: () => { hover = null; state.reset(); }, source, download: save, list: table }); main.append(acts.el);

/* ---------- putting it together ---------- */
let ticket = 0, had = "";
async function render(changed) {
  const v = state.value, mine = ++ticket, key = `${v.station}`; let next, rel = releases; if (key !== had) [next, rel] = await Promise.all([load(v.station, v.release), q("releases", { station: v.station })]); else next = await load(v.station, v.release); if (mine !== ticket) return;
  had = key; releases = rel; all = next; used = all.filter((r) => (v.every ? r.score !== null && IDS.some((k) => r.y[k] !== null) : r.full) && (!v.only || !v.kind || r.kind === v.kind)); byId = new Map(used.map((r) => [r.id, r])); count(); if (hover && !byId.has(hover)) hover = null;
  words(); acts.changed(!state.isDefault()); const lone = used.length && v.stick && !sticks[v.stick].rows.length ? STICK[v.stick] : null, none = !used.length || !!lone; $("#none").hidden = !none; stage.classList.toggle("is-empty", none);
  if (lone) { // the release gives nothing for the one yardstick chosen: say so, with the nearest release that has it
    line.set(say``); const have = releases.filter((r) => r.fair).at(-1), id = have && `${have.fy}-${have.fq}`; $("#none").replaceChildren(unavailable({ what: lone.name, when: releaseName(), near: releaseName(id), go: () => state.set({ release: id }) })); measure(); stage.style.height = "300px"; if (v.list !== table.isOpen) v.list ? table.open(acts.list, { quiet: true }) : table.close(); fill(); return;
  }
  if (none) { line.set(say``); const have = releases.filter((r) => r.fair).at(-1), id = have && `${have.fy}-${have.fq}`; $("#none").replaceChildren(unavailable({ what: `Same measures for all five, ${short(`va:${v.station}`)}`, when: releaseName(), near: v.kind && releases.find((r) => `${r.fy}-${r.fq}` === v.release)?.fair ? "every kind" : releaseName(id), go: () => state.set(v.kind && releases.find((r) => `${r.fy}-${r.fq}` === v.release)?.fair ? { kind: "", only: false } : { release: id }) }), h("button", { type: "button", class: "ev-act", id: "loose", onclick: () => state.set({ every: true }) }, "Count every measure each yardstick has")); measure(); stage.style.height = "300px"; fill(); return; }
  legend(); const redraw = !changed || changed.some((k) => !["item", "list", "sort", "find", "cut"].includes(k)); if (redraw || !plan) arrange(620, !changed || state.value.only || changed.some((k) => k !== "kind" && !["item", "list", "sort", "find", "cut"].includes(k))); else light();
  if (changed?.some((k) => ["station", "release", "stick", "every", "kind", "only"].includes(k))) announce(`${document.title}. ${(v.stick ? [v.stick] : IDS).map((k) => `${STICK[k].name}: ${sticks[k].better} of ${sticks[k].n} better`).join(". ")}`);
  if (state.value.list !== table.isOpen) state.value.list ? table.open(acts.list, { quiet: true }) : table.close(); fill(); if (main.clientWidth !== room.W || (open !== null) !== room.dock) arrange(0);
}
try {
  await document.fonts.load('600 16px "IBM Plex Sans"'); await document.fonts.load('500 16px "IBM Plex Sans"');
  sources = await q("sources"); const v0 = state.value, st = STATIONS.includes(v0.station) ? v0.station : "642"; releases = await q("releases", { station: st }); had = st; const rel = releases.some((r) => `${r.fy}-${r.fq}` === v0.release) ? v0.release : "2026-1", first = await load(st, rel);
  mend(state, (v) => ({ sort: /^(name|own|beats|kind|med|bot|reg|nat|va|five)\.(up|down)$/.test(v.sort) ? v.sort : START.sort, station: st, release: rel, stick: Object.hasOwn(STICK, v.stick) ? v.stick : "", item: first.some((r) => r.id === v.item) ? v.item : "", kind: KINDS.some((k) => k[1] === v.kind) ? v.kind : "", only: v.only && KINDS.some((k) => k[1] === v.kind), cut: /^(out\.all|(bot|reg|nat|va|five)\.(better|same|worse)|nat\.tested)$/.test(v.cut) ? v.cut : "" }));
  state.subscribe((_, changed) => render(changed).catch(fail)); const there = new Promise((done) => { arrived = () => { arrived = null; done(); }; }); await render(null); const drawn = () => !stage.classList.contains("is-empty"); if (drawn()) await Promise.race([there, new Promise((done) => setTimeout(done, 2000))]); ready();
  const seen = () => `${main.clientWidth}|${innerHeight}|${open}`; let was = seen(); addEventListener("resize", () => { const now = seen(), part = (x) => x.split("|"); if (now === was || main.clientWidth < 200 || (room?.phone && part(now)[0] === part(was)[0] && part(now)[2] === part(was)[2])) return; was = now; if (drawn()) { arrange(260); } });
} catch (e) { fail(e); }
