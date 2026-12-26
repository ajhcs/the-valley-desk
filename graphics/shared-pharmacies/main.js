import { createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, link, mend, openSheet, closeSheet } from "../shared/corner.js";
import { list, download, gap, answer, say } from "../shared/evidence.js";
import { textWidth, fontsReady } from "../shared/reading.js";
import { load, named, runs, history, num, iso, day, ASOF } from "./data.js";
import { stage } from "./motion.js";

/*
 * A capsule has two halves. Blue: the first hospital has a contract with this pharmacy. Rust: the second has.
 * Closed, the pharmacy is shared. Pulled apart, the flat edge of each half stands on the day that hospital's first contract began.
 * One pharmacy opened: the two halves stand at the start of their own rows, among every other hospital's contracts there.
 * The stem is pale while one hospital has a contract in force, ink while both have, and missing while neither has.
 */
const $ = (x) => document.querySelector(x), page = $("#page"), draw = $("#draw"), MOVE = 620, QUICK = 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), many = (n, a = "pharmacy", b = "pharmacies") => `${n} ${n === 1 ? a : b}`;
const PLACES = { all: "in all places", near: "in the nine counties", far: "outside the nine counties" };
const BLUE = "var(--viz-1)", RUST = "var(--viz-2)";
let END, data, state, shops, houses, acts, line, N, G, hot = null, first = true, dragging = false, pull = 0, wait = 0; const scene = stage(), L = {};

/* ---- what is counted ---- */
const A = () => data.H.get(state.value.hospital), B = () => data.H.get(state.value.with), dates = () => state.value.view === "dates", one = () => state.value.view === "one" && !!N?.shop, viewNow = () => (one() ? "one" : dates() ? "dates" : "today"), here = (p) => state.value.place === "all" || p.near === (state.value.place === "near");
function count() {
  const a = A(), b = B(), order = (x, y) => x.name.localeCompare(y.name, "en", { numeric: true }) || x.city.localeCompare(y.city) || (x.id < y.id ? -1 : 1), pick = (f) => [...data.P.values()].filter((p) => here(p) && f(p)).sort(order);
  const ia = (p) => a.now.has(p.id), ib = (p) => b.now.has(p.id); N = { a: pick((p) => ia(p) && !ib(p)), both: pick((p) => ia(p) && ib(p)), b: pick((p) => !ia(p) && ib(p)), all: pick(ia) };
  N.nb = N.both.length + N.b.length; N.all.sort(order);
  N.time = new Map(); for (const p of data.P.values()) { // every pharmacy that both have used at the same time, now or before
    if (!here(p) || !p.by.has(a.id) || !p.by.has(b.id)) continue; const ra = runs(p.by.get(a.id), END), rb = runs(p.by.get(b.id), END), when = history(ra, rb); if (!when.both.length) continue; const x = ra[0][0], y = rb[0][0];
    N.time.set(p.id, { p, a: x, b: y, lo: Math.min(x, y), hi: Math.max(x, y), z: Math.max(ra.at(-1)[1], rb.at(-1)[1]) - 1, when, from: when.both[0][0], again: when.both.at(-1)[0], to: when.both.at(-1)[1], now: ia(p) && ib(p), who: x < y ? "a" : y < x ? "b" : "same", ra, rb });
  }
  const line = [...N.time.values()].sort((x, y) => x.from - y.from || x.lo - y.lo || order(x.p, y.p)); N.line = line.filter((t) => t.now); N.past = line.filter((t) => !t.now); N.ever = [...N.line, ...N.past]; N.first = { past: N.past }; for (const k of ["a", "same", "b"]) N.first[k] = N.line.filter((t) => t.who === k);
  N.others = [...data.H.values()].filter((o) => o !== a).map((o) => { const its = [...o.now].filter((k) => here(data.P.get(k))), both = its.filter((k) => a.now.has(k)).length, either = its.length + N.all.length - both; return { id: o.id, o, both, its: its.length, either, alike: either ? both / either * 100 : 0 }; });
  N.others.sort((x, y) => (state.value.order === "alike" ? y.alike - x.alike : 0) || y.both - x.both || y.alike - x.alike || x.o.short.localeCompare(y.o.short));
  N.since = N.ever.length ? num(`${iso(Math.min(...N.ever.map((t) => t.lo))).slice(0, 4)}-01-01`) : END - 3650; if (state.value.date) N.since = Math.min(N.since, num(`${state.value.date.slice(0, 4)}-01-01`));
  N.shop = data.P.get(state.value.pharmacy); if (N.shop && !here(N.shop)) N.shop = null;
}
const cutoff = () => (state.value.date ? num(state.value.date) : END), partOf = (p) => (A().now.has(p.id) && B().now.has(p.id) ? "both" : A().now.has(p.id) ? "a" : B().now.has(p.id) ? "b" : "none"), group = () => (dates() ? N.first[state.value.part]?.map((t) => t.p) : { a: N.a, both: N.both, b: N.b }[state.value.part]) ?? null;

/* ---- the room ---- */
function measure() {
  const W = page.clientWidth, H = innerHeight, phone = W < 700, mid = W < 1120, low = !phone && H < 780, m = phone ? 20 : Math.round(clamp(W * .072, 40, 110));
  for (const [k, on] of [["phone", phone], ["mid", mid], ["low", low]]) page.classList.toggle(k, on);
  page.style.setProperty("--left", `${m}px`); page.style.setProperty("--right", `${m}px`); page.style.setProperty("--k-margin", `${m}px`);
  G = { W, H, phone, mid, low, m, x1: W - m };
}
const HEAD = () => (G.phone ? 46 : (G.low ? 62 : 88) + (G.mid && !dates() ? 20 : 0));
function room() { // once the words above are set, the drawing takes what is left
  G.y0 = $("#top").offsetHeight + (G.phone ? 24 : G.low ? 18 : 34); G.rack = G.phone || one() || (G.mid && dates()) ? 0 : G.mid ? 206 : 232; G.x0 = !G.rack ? G.m : G.m + G.rack + (G.mid ? 32 : dates() ? 76 : 48); G.w = G.x1 - G.x0; G.y1 = Math.max(G.H - (G.low ? 52 : 74), G.y0 + (G.low ? 376 : 400)); G.h = G.y1 - G.y0;
}
const headText = (id) => ({ a: `${A().short} only`, both: "both", b: `${B().short} only` })[id];
const across = (cols, p) => cols * p + (Math.ceil(cols / 5) - 1) * p * .5, five = (n) => (n < 5 ? n : Math.ceil(n / 5) * 5);
/** Capsules laid out on a counting tray, in fives: as large as the room allows. */
function tray() {
  const sets = ["a", "both", "b"].map((id) => ({ id, near: N[id].filter((p) => p.near), far: N[id].filter((p) => !p.near) })), at = new Map(), sect = []; let end = G.y1;
  if (G.phone) {
    const p = (G.w + 7.5) / 21.5, hh = 15, rh = 37; let y = G.y0; const heads = {};
    for (const g of [sets[1], sets[0], sets[2]]) { heads[g.id] = [G.x0, y]; y += HEAD(); for (const [k, l] of [["near", g.near], ["far", g.far]]) { if (!l.length) continue; if (state.value.place === "all") { sect.push({ id: `${g.id}${k}`, text: k === "near" ? "Nine Delaware Valley counties" : "Elsewhere", x: G.x0, y: y + 10, w: 0 }); y += 20; } l.forEach((q, i) => { const c = i % 20; at.set(q.id, [G.x0 + c * p * .93 + Math.floor(c / 5) * p * .465 + p * .31, y + hh + Math.floor(i / 20) * rh]); }); y += Math.ceil(l.length / 20) * rh + 6; } y += 14; }
    return { at, sect, heads, w: p * .62, hh, end: y };
  }
  const nn = Math.max(...sets.map((g) => g.near.length)), nf = Math.max(...sets.map((g) => g.far.length)), split = nn && nf, label = split ? 26 : 0, gapY = split ? 22 : 0, free = G.h - HEAD() - label * 2 - gapY, text = sets.map((g) => (g.id === "both" ? 70 : textWidth(G.mid ? headText(g.id).replace(/ only$/, "") : headText(g.id), 16, 600) + 4)); let best = null;
  for (let p = 27; p >= 5 && !best; p -= .5) {
    const hh = Math.min(27, p * 1.15), rh = 2 * hh + Math.max(6, p * .42), rows = Math.floor((free + p * .42) / rh);
    for (let rn = split ? 1 : nn ? rows : 0; rn <= (split ? rows - 1 : nn ? rows : 0); rn++) {
      const rf = rows - rn; if (rows < 1 || (nf && rf < 1)) continue; const cols = sets.map((g) => five(Math.max(rn ? Math.ceil(g.near.length / rn) : 0, rf ? Math.ceil(g.far.length / rf) : 0))), wide = cols.map((c, i) => Math.max(c ? across(c, p) : 0, text[i])), sum = wide.reduce((x, y) => x + y, 0);
      if (sum + 56 <= G.w && (!best || sum < best.sum)) best = { p, hh, rh, cols, wide, sum };
    }
  }
  best ??= { p: 5, hh: 5, rh: 12, cols: sets.map(() => 20), wide: sets.map(() => 110), sum: 330 };
  const { p, hh, rh, cols, wide, sum } = best, space = clamp((G.w - sum) / 2, 28, 84), heads = {}; let x = G.x0; const rowsOf = (k) => Math.max(0, ...sets.map((g, i) => (cols[i] ? Math.ceil(g[k].length / cols[i]) : 0))), top = { near: G.y0 + HEAD() + label }; top.far = split ? top.near + rowsOf("near") * rh + gapY + label : top.near;
  sets.forEach((g, i) => { heads[g.id] = [x, G.y0]; for (const k of ["near", "far"]) g[k].forEach((q, j) => { const c = j % cols[i]; at.set(q.id, [x + c * p + Math.floor(c / 5) * p * .5 + p * .31, top[k] + hh + Math.floor(j / cols[i]) * rh]); }); x += wide[i] + space; });
  if (split) for (const [k, t] of [["near", "Nine Delaware Valley counties"], ["far", "Elsewhere"]]) sect.push({ id: k, text: t, x: G.x0, y: top[k] - 11, w: x - space - G.x0 });
  end = top.far + rowsOf("far") * rh; return { at, sect, heads, w: p * .62, hh, end };
}
/** The same capsules on their dates, in the order in which they were first shared. Time runs up, or across on a phone. Those no longer shared stand apart. */
function calendar() {
  const n = N.line.length, k = N.past.length, phone = G.phone, at = new Map(), heads = {}, apart = n && k ? (phone ? 48 : 3) : 0; let y = G.y0;
  if (phone) {
    for (const id of ["b", "a", "same", "past"]) if (N.first[id].length && id !== "past") { heads[id] = [G.x0, y]; y += 32; } const key = [G.x0, y + 6]; y += 34;
    const pitch = 9, w = 7, hh = 9, x0 = G.x0 + hh + 2, x1 = G.x1 - 4, top = y + 66, X = (d) => x0 + (d - N.since) / (END - N.since) * (x1 - x0); N.ever.forEach((t, i) => at.set(t.p.id, top + (i + .5) * pitch + (t.now ? 0 : apart))); const hi = top + (n + k) * pitch + apart; if (k) heads.past = [G.x0, top + n * pitch + (n ? 8 : -30)];
    return { at, heads, key, w, hh, pitch, X, lo: top, hi, cut: top + n * pitch, end: hi + 20, x0, x1 };
  }
  const ax = G.x0 + (G.mid ? 116 : 60), room = G.x1 - ax - 8 - 36, pitch = Math.min(26, room / (n + k + apart)), w = Math.min(13, pitch * .74), hh = Math.min(15, w * 1.35), y1 = G.y1 - hh - (G.low ? 50 : 40), y0 = G.y0 + HEAD() + 22 + hh, Y = (d) => y1 - (d - N.since) / (END - N.since) * (y1 - y0);
  N.ever.forEach((t, i) => at.set(t.p.id, ax + 8 + (i + .5 + (t.now ? 0 : apart)) * pitch)); const hi = ax + 8 + (n + k + apart) * pitch, last = textWidth(firstText("past"), 16, 600) + 4; let x = G.x0;
  for (const id of ["a", "same", "b"]) { heads[id] = [x, G.y0]; x += Math.max(60, textWidth(firstText(id), 16, 600) + 4) + (G.mid ? 22 : 44); } heads.past = [Math.max(x, Math.min(ax + 8 + (n + apart) * pitch, G.x1 + 8 - last)), G.y0];
  return { at, heads, key: [G.mid ? G.x0 : ax, G.H > G.y1 + 80 ? G.y1 + 22 : G.y1 + (G.low ? 15 : 27)], w, hh, pitch, Y, lo: ax, hi, cut: ax + 8 + n * pitch, end: G.y1, y0, y1 };
}
const firstText = (id) => (id === "same" ? "same day" : id === "past" ? "no longer shared" : `${(id === "a" ? A() : B()).short} ${G.mid && !G.phone ? "first" : "began first"}`);

/* ---- drawing ---- */
const halfPath = (w, l) => { const r = w / 2, g = Math.min(.8, w * .08); return `M${-r} ${-g}V${-Math.max(g, l - r)}A${r} ${r} 0 0 1 ${r} ${-Math.max(g, l - r)}V${-g}Z`; };
const half = (q, e) => { e.setAttribute("transform", `translate(${q.x.toFixed(2)} ${q.y.toFixed(2)}) rotate(${q.r.toFixed(1)})`); e.setAttribute("d", halfPath(q.w, q.l)); e.style.opacity = q.o; };
const place = (q, e) => { e.setAttribute("transform", `translate(${q.x.toFixed(2)} ${q.y.toFixed(2)})`); e.style.opacity = (q.o ?? 1) ** 4; }; // what leaves is gone before the capsules pass over it, and what comes waits for them
function render(ms = MOVE) {
  if (dragging && dates() && G.C && N.ever.length) { scene.begin(0); years(); handle(); tell(); return; } // while the date is held, only the date changes
  if (first) ms = 0; count(); measure(); words(); room(); const v = state.value, D = dates(), O = one(), T = O ? null : tray(), C = D ? calendar() : null; G.T = T; G.C = C;
  if (O) G.O = opened(); G.end = O ? G.O.end : D ? C.end : T.end; const tall = Math.max(G.H, G.end + (G.phone ? 70 : 60)); page.style.height = `${tall}px`; draw.setAttribute("viewBox", `0 0 ${G.W} ${tall}`); draw.style.height = `${tall}px`;
  scene.begin(ms); const marked = group() && new Set(group().map((p) => p.id)); L.caps.classList.toggle("dim", !!marked); G.spot = new Map();
  if (O) drawOpened(); else for (const id of ["a", "both", "b", "past"]) for (const p of id === "past" ? (D ? N.past.map((t) => t.p).filter((p) => !T.at.has(p.id)) : []) : N[id]) {
    const t = N.time.get(p.id), out = D && !t, on = D && !!t, [tx, ty] = T.at.get(p.id) ?? [C.at.get(p.id), C.Y ? C.Y(t.hi) : C.at.get(p.id)], w = on ? C.w : T.w, l = on ? C.hh : T.hh, full = id === "both" || on;
    const g = scene.put(`g:${p.id}`, { make: () => L.caps.appendChild(s("g", { id: `p-${p.id}`, role: "option", "data-id": p.id })), from: { o: 0 }, to: { o: out ? 0 : 1 }, leave: { o: 0 }, draw: (q, e) => { e.style.opacity = q.o < 1 ? q.o ** 4 : ""; } });
    g.setAttribute("class", `cap ${marked?.has(p.id) ? "on" : ""}`); g.setAttribute("role", "option"); g.setAttribute("aria-label", aloud(p)); g.setAttribute("aria-hidden", String(out)); g.setAttribute("aria-selected", String(v.pharmacy === p.id));
    const spot = (side) => { // the flat edge of each half
      if (!on) return { x: tx, y: ty + (side === "a" ? -1 : 1) * (id === "both" ? pull : 0), r: side === "a" ? 0 : 180 };
      const c = C.at.get(p.id), d = side === "a" ? t.a : t.b, up = side === "a" ? t.a >= t.b : t.b > t.a; return G.phone ? { x: C.X(d), y: c, r: up ? 90 : side === "a" ? -90 : 270 } : { x: c, y: C.Y(d), r: up ? 0 : side === "a" ? -180 : 180 };
    };
    if (t && (on || id === "both")) { // the stem: x, y is the first day, u, v the last
      const lo = G.phone && on ? [C.X(t.lo), C.at.get(p.id)] : on ? [C.at.get(p.id), C.Y(t.lo)] : [tx, ty], hi = G.phone && on ? [C.X(t.z), lo[1]] : on ? [lo[0], C.Y(t.z)] : lo, span = Math.max(1, t.z - t.lo);
      scene.put(`s:${p.id}`, { make: () => g.insertBefore(s("g", {}, s("path", { class: "stem sa" }), s("path", { class: "stem sb" }), s("path", { class: "stem ss" })), g.firstChild), to: { x: lo[0], y: lo[1], u: hi[0], v: hi[1], w: on ? w * .62 : 0 }, leave: { w: 0 }, draw: (q, e) => ["a", "b", "both"].forEach((k, i) => { const el = e.children[i]; el.setAttribute("d", t.when[k].map(([a, b]) => { const f = (a - t.lo) / span, z = Math.min(1, (b - t.lo) / span); return `M${(q.x + (q.u - q.x) * f).toFixed(2)} ${(q.y + (q.v - q.y) * f).toFixed(2)}L${(q.x + (q.u - q.x) * z).toFixed(2)} ${(q.y + (q.v - q.y) * z).toFixed(2)}`; }).join("")); el.style.strokeWidth = i === 2 ? Math.min(q.w, Math.max(1.4, w * .26)) : q.w; }) });
    }
    if (!full) scene.put(`x:${p.id}`, { make: () => g.insertBefore(s("path", { class: "gone" }), g.firstChild), from: { ...spot(id === "a" ? "b" : "a"), w: w - 1, l: l - .5, o: 0 }, to: { ...spot(id === "a" ? "b" : "a"), w: w - 1, l: l - .5, o: 1 }, leave: { o: 0 }, draw: half });
    for (const side of ["a", "b"]) if (full || id === side) scene.put(`${side}:${p.id}`, { make: () => g.appendChild(s("path", { class: side })), from: { ...spot(side), w, l, o: 0 }, to: { ...spot(side), w, l, o: 1 }, leave: { o: 0 }, draw: half }).setAttribute("class", side);
    if (!out) G.spot.set(p.id, on ? (G.phone ? { x: (C.X(t.lo) + C.X(t.z)) / 2, y: C.at.get(p.id), t: C.at.get(p.id) } : { x: C.at.get(p.id), y: (C.Y(t.lo) + C.Y(t.z)) / 2, t: C.at.get(p.id) }) : { x: tx, y: id === "both" ? ty : ty + (id === "a" ? -1 : 1) * T.hh / 2 });
  }
  if (!D && !O) for (const q of T.sect) { const el = scene.put(`t:${q.id}`, { make: () => L.frame.appendChild(s("g", { class: "sect" }, s("line", {}), s("text", {}, q.text))), from: { x: q.x, y: q.y, o: 0 }, to: { x: q.x, y: q.y, o: 1 }, leave: { o: 0 }, draw: place }); const w = textWidth(q.text, 13, 600) + 12; el.firstChild.setAttribute("x1", w); el.firstChild.setAttribute("x2", Math.max(w, q.w)); el.firstChild.setAttribute("y1", -4); el.firstChild.setAttribute("y2", -4); }
  if (D && N.ever.length) { years(); steps(); handle(); }
  L.caps.setAttribute("tabindex", O ? -1 : 0); L.field.style.display = O ? "none" : ""; L.field.setAttribute("x", G.x0 - 8); L.field.setAttribute("y", G.y0 + (G.phone ? 0 : HEAD())); L.field.setAttribute("width", G.w + 16); L.field.setAttribute("height", Math.max(0, G.end - G.y0 - (G.phone ? 0 : HEAD()) + 8));
  scene.end(); heads(ms); rack(); empty(); light(); feed(); acts?.changed(!state.isDefault());
  clearTimeout(wait); if (!first) wait = setTimeout(() => announce(told()), 700); first = false;
}
/* ---- one pharmacy opened: every hospital's contracts with it, on one time line ---- */
const KIND = { DSH: "disproportionate share hospital", PED: "children’s hospital", RRC: "rural referral center" };
/** One row for each registration that has had a contract with the pharmacy. Two contracts that overlap take two rows. */
function registrations(p) {
  const rows = new Map(); for (const [e, o] of p.by) if (named(e)) for (const c of [...o.all].sort((x, y) => (x.b < y.b ? -1 : 1))) { let k = `${e}|${c.i}`; while (rows.get(k)?.l.some((d) => c.b < (d.x ?? "9") && d.b < (c.x ?? "9"))) k += "+"; if (!rows.has(k)) rows.set(k, { k, e, i: c.i, l: [] }); rows.get(k).l.push(c); }
  for (const q of rows.values()) q.now = q.l.some((c) => c.u === "active"); return [...rows.values()].sort((x, y) => y.now - x.now || (x.l[0].b < y.l[0].b ? -1 : x.l[0].b > y.l[0].b ? 1 : named(x.e).short.localeCompare(named(y.e).short)));
}
const ranNot = (c) => c.u === "ended" && c.x <= c.b;
const spell = (c) => (ranNot(c) ? `canceled before ${day(c.b)}` : c.u === "future" ? `begins ${day(c.b)}` : c.u === "active" ? `since ${day(c.b)}${c.x ? `, ends ${day(c.x)}` : ""}` : `${day(c.b)} to ${day(c.x)}`);
/** The same in less room: by month, then by year. */
const brief = (c) => [(d) => day(d).replace(/ \d+,/, ""), (d) => d.slice(0, 4)].map((f) => (c.u === "active" ? `since ${f(c.b)}` : `${f(c.b)}–${f(c.x)}`));
function opened() {
  const rows = registrations(N.shop), ph = G.phone, since = num(`${rows.flatMap((q) => q.l.map((c) => c.b)).sort()[0].slice(0, 4)}-01-01`), full = !G.mid, reg = (q) => (full ? `${q.i}, ${KIND[q.i.slice(0, 3)] ?? "hospital"}` : q.i);
  const names = ph ? 0 : Math.max(...rows.map((q) => textWidth(named(q.e).short, 16, 600))) + 24, regs = ph ? 0 : Math.max(...rows.map((q) => textWidth(reg(q), 13, 400))) + 40, x0 = G.x0 + names + regs + (ph ? 9 : 0), x1 = G.x1 - 1, top = G.y0 + (ph ? 74 : HEAD() + 34), pitch = ph ? 50 : clamp((G.y1 - top) / rows.length, 26, 44), h_ = ph ? 18 : Math.min(20, pitch - 7), X = (d) => x0 + (d - since) / (END - since) * (x1 - x0);
  return { rows, reg, names, since, x0, x1, top, pitch, h: h_, X, mid: (i) => top + i * pitch + (ph ? 32 : pitch / 2), end: top + rows.length * pitch + 6 };
}
function drawOpened() {
  const O = G.O, p = N.shop, ph = G.phone, v = state.value, side = (e) => (e === v.hospital ? "a" : e === v.with ? "b" : ""), first_ = Object.fromEntries(["hospital", "with"].map((k) => [side(v[k]), null]));
  for (let y = +iso(O.since).slice(0, 4), n = +ASOF.slice(0, 4), every = (O.x1 - O.x0) / (n - y + 1) < 44 ? 2 : 1, y0 = y; y <= n; y++) { if ((n - y) % every) continue; const x = O.X(num(`${y}-01-01`)), el = scene.put(`oy:${y}`, { make: () => L.frame.appendChild(s("g", { class: "year" }, s("line", {}), s("text", { "text-anchor": "middle", y: -9 }, String(y)))), from: { x, y: O.top, o: 0 }, to: { x, y: O.top, o: 1 }, leave: { o: 0 }, draw: place }); el.firstChild.setAttribute("y2", O.end - O.top - 6); el.lastChild.style.display = O.x1 - x < 96 ? "none" : ""; }
  const now = scene.put("onow", { make: () => L.frame.appendChild(s("g", { class: "today" }, s("line", {}), s("text", { "text-anchor": "end", y: -9 }, day(ASOF)))), from: { x: O.x1, y: O.top, o: 0 }, to: { x: O.x1, y: O.top, o: 1 }, leave: { o: 0 }, draw: place }); now.firstChild.setAttribute("y2", O.end - O.top - 6);
  O.rows.forEach((q, i) => {
    const o = named(q.e), c_ = side(q.e), y = O.mid(i), can = !c_ && !!data.H.get(q.e)?.now.size, go = () => { if (can) state.set({ with: q.e }); };
    const g = scene.put(`o:${q.k}`, { make: () => { const g = L.rows.appendChild(s("g", { class: "row" })); return g; }, from: { x: 0, y, o: 0 }, to: { x: 0, y, o: 1 }, leave: { o: 0 }, draw: place });
    g.setAttribute("class", `row ${c_}`); g.onclick = go; g.onkeydown = (e) => { if (["Enter", " "].includes(e.key)) { e.preventDefault(); go(); } }; if (!can) { g.removeAttribute("tabindex"); g.setAttribute("role", "img"); } else { g.setAttribute("tabindex", 0); g.setAttribute("role", "button"); }
    g.setAttribute("aria-label", `${o.short}, registration ${q.i}, ${KIND[q.i.slice(0, 3)] ?? "hospital"}: contract ${q.l.map(spell).join("; ")}${can ? `. Compare with ${A().short}` : ""}`);
    const bits = [s("rect", { class: "hit", x: G.x0 - 8, y: ph ? -30 : -O.pitch / 2, width: G.w + 16, height: O.pitch }), s("text", { class: "nm", x: G.x0, y: ph ? -15 : 5.5 }, o.short), s("text", { x: ph ? O.x1 - 7 : G.x0 + O.names, y: ph ? -15 : 4.5, "text-anchor": ph ? "end" : "start" }, O.reg(q))]; let from = ph ? G.x0 : G.x0 + O.names + textWidth(O.reg(q), 13, 400) + 14;
    q.l.forEach((c, j) => {
      const ran = !ranNot(c) && c.u !== "future", x = O.X(Math.min(END, num(c.b))), z = ran ? O.X(c.x ? Math.min(END, num(c.x)) : END) : x, state_ = c.u === "active" ? "on" : ran ? "off" : "not", next = q.l[j + 1] ? O.X(Math.min(END, num(q.l[j + 1].b))) - O.h * .7 - 6 : O.x1, words_ = [spell(c), ...(ran ? brief(c) : [])], width = (t) => textWidth(t, 13, 600) + 2, w = width(words_[0]);
      if (c_ && !first_[c_] && ran) { first_[c_] = { x, y, on: c.u === "active" }; } else bits.push(s("path", { class: `cap1 ${state_}`, d: halfPath(O.h, O.h * .7), transform: `translate(${x.toFixed(1)} 0) rotate(-90)` }));
      if (ran) bits.push(s("rect", { class: state_, x, y: -O.h / 2, width: Math.max(1.5, z - x), height: O.h }));
      const at = ran && z - x > w + 10 ? [x + 6, state_, words_[0]] : z + w + 7 < next ? [z + 7, "", words_[0]] : x - O.h * .7 - w - 6 > from ? [x - O.h * .7 - w - 4, "", words_[0]] : [words_.find((t) => ran && z - x > width(t) + 10)].filter(Boolean).map((t) => [x + 6, state_, t])[0]; if (at) bits.push(s("text", { class: { on: "in", off: "in over" }[at[1]] ?? "", x: at[0], y: 4.5 }, at[2])); from = Math.max(z, at ? at[0] + w : 0) + 8;
    }); g.replaceChildren(...bits);
  });
  const g = scene.put(`g:${p.id}`, { make: () => L.caps.appendChild(s("g", { id: `p-${p.id}`, "data-id": p.id })), from: { o: 0 }, to: { o: 1 }, leave: { o: 0 }, draw: (q, e) => { e.style.opacity = q.o < 1 ? q.o ** 4 : ""; } }); g.setAttribute("class", "cap"); g.setAttribute("role", "presentation");
  for (const k of ["a", "b"]) { const f = first_[k]; if (!f) continue; const to = { x: f.x, y: f.y, r: k === "a" ? -90 : 270, w: O.h, l: O.h * .7, o: 1 }; scene.put(`${k}:${p.id}`, { make: () => g.appendChild(s("path", { class: k })), from: { ...to, o: 0 }, to, leave: { o: 0 }, draw: half }).setAttribute("class", `${k}${f.on ? "" : " past"}`); }
}
/** One line for each January 1, with the number shared on that day at its end. */
function years() {
  const C = G.C, y0 = +iso(N.since).slice(0, 4), one = Math.abs((G.phone ? C.x1 - C.x0 : C.y1 - C.y0) / (END - N.since) * 365), every = one > (G.phone ? 40 : 20) ? 1 : one > (G.phone ? 20 : 10) ? 2 : 4, now = cutoff();
  for (let y = y0; y <= +ASOF.slice(0, 4); y++) {
    const d = num(`${y}-01-01`), near = !G.phone && Math.abs(C.Y(d) - C.Y(now)) < 22; if ((y - y0) % every) continue; const to = G.phone ? { x: C.X(d), y: C.lo } : { x: C.lo, y: C.Y(d) };
    const el = scene.put(`y:${y}`, { make: () => L.frame.appendChild(s("g", { class: "year" }, s("line", {}), s("text", {}, String(y)), s("text", { class: "sum" }))), from: { ...to, o: 0 }, to: { ...to, o: 1 }, leave: { o: 0 }, draw: place }), [l, t, sum] = el.children; t.style.display = near ? "none" : ""; sum.style.display = near || G.phone ? "none" : ""; el.classList.toggle("after", d > now);
    l.setAttribute("x2", G.phone ? 0 : C.hi - C.lo); l.setAttribute("y1", G.phone ? -8 : 0); l.setAttribute("y2", G.phone ? C.hi - C.lo : 0); t.setAttribute("x", G.phone ? (y === y0 ? -10 : 0) : -10); t.setAttribute("y", G.phone ? -13 : 4); t.setAttribute("text-anchor", G.phone ? (y === y0 ? "start" : "middle") : "end"); sum.textContent = sharedOn(d); sum.setAttribute("x", C.hi - C.lo + 13); sum.setAttribute("y", 4);
  }
}
/** The days on which the most were first shared at once: a bracket under their stems, with the count and the day. */
function steps() {
  if (G.phone) return; const C = G.C, taken = [], far = N.past.length && N.line.length && Math.abs(C.heads.past[0] - C.at.get(N.past[0].p.id)) > 30 ? [{ d: "past", l: N.past }] : [];
  for (const q of [...far, ...days().slice(0, 6)]) {
    const old = q.d === "past", text = old ? ["no longer", "shared"] : [`${q.l.length} first shared`, day(iso(q.d))], w = Math.max(...text.map((x) => textWidth(x, 13, 600))), x = C.at.get(q.l[0].p.id) - C.w / 2, x2 = C.at.get(q.l.at(-1).p.id) + C.w / 2, y = C.y1 + C.hh + 9; if (x + w > (old ? G.x1 + 40 : N.past.length ? C.hi : G.x1) || taken.some(([a, b]) => x < b + 10 && x + w + 10 > a)) continue; taken.push([x, x + w]);
    const el = scene.put(`n:${q.d}`, { make: () => L.names.appendChild(s("g", { class: "step" }, s("path", {}), s("text", { y: 17 }), s("text", { y: 32 }))), from: { x, y, o: 0 }, to: { x, y, o: 1 }, leave: { o: 0 }, draw: place }); el.children[0].setAttribute("d", `M0 -4V0H${(x2 - x).toFixed(1)}V-4`); text.forEach((t, i) => { el.children[i + 1].textContent = t; });
  }
}
const days = () => { const by = new Map(); for (const t of N.line) by.set(t.from, [...(by.get(t.from) ?? []), t]); return [...by].map(([d, l]) => ({ d, l })).filter((q) => q.l.length >= 4).sort((a, b) => b.l.length - a.l.length || a.d - b.d); };
/* ---- the day on which the drawing is read ---- */
const events = () => [...new Set([...N.ever.flatMap((t) => t.when.both.flat()).filter((d) => d <= END), END])].sort((a, b) => a - b), sharedOn = (d) => N.ever.filter((t) => t.when.both.some(([a, b]) => a <= d && d < b)).length;
function setDate(d, live) { d = clamp(Math.round(d), N.since, END); const text = d >= END ? "" : iso(d); hot = null; if (text !== state.value.date) state.set({ date: text }, { replace: live }); }
const tagY = () => clamp(-draw.getBoundingClientRect().top + 14, G.C.lo - 50, G.C.hi - 60); // on a phone the date stays in sight while the rows pass under it
function handle() {
  const C = G.C, d = cutoff(), ph = G.phone, n = sharedOn(d), to = ph ? { x: C.X(d), y: tagY() } : { x: C.lo, y: C.Y(d) };
  const shade = scene.put("later", { make: () => L.hand.insertBefore(s("rect", { class: "later" }), L.hand.firstChild), to: ph ? { a: C.X(d) } : { a: C.Y(d) }, draw: (q, e) => { const C = G.C; if (!C) return; const at = G.phone ? { x: q.a, y: C.lo, width: Math.max(0, G.x1 + 4 - q.a), height: C.hi - C.lo } : { x: C.lo, y: C.y0 - C.hh - 8, width: C.hi - C.lo + 2, height: Math.max(0, q.a - C.y0 + C.hh + 8) }; for (const k in at) e.setAttribute(k, at[k]); } }); shade.style.display = d >= END ? "none" : "";
  const el = scene.put("date", { make: () => {
    const g = L.hand.appendChild(s("g", { id: "date", role: "slider", tabindex: 0, "aria-label": "Day on which shared pharmacies are counted" }, s("rect", { class: "hit" }), s("line", {}), s("path", { class: "tab" }), s("path", { class: "grip" }), s("text", {}), s("path", { class: "sum" }), s("text", { class: "then" })));
    g.addEventListener("keydown", (e) => { const all = events(), now = cutoff(), up = all.find((x) => x > now), down = all.findLast((x) => x < now) ?? N.since, next = { ArrowUp: up, ArrowRight: up, ArrowDown: down, ArrowLeft: down, Home: N.since, End: END, PageUp: now + 365, PageDown: now - 365 }[e.key]; if (next !== undefined || /^Arrow/.test(e.key)) { e.preventDefault(); if (next !== undefined) setDate(next, true); } });
    g.addEventListener("pointerdown", (e) => {
      if (e.button) return; e.preventDefault(); g.focus({ focusVisible: false, preventScroll: true }); g.setPointerCapture(e.pointerId); const p0 = G.phone ? e.clientX : e.clientY, d0 = cutoff(), C = G.C, all = events(), per = (END - N.since) / (G.phone ? C.x1 - C.x0 : C.y1 - C.y0); let next = 0, last = e; dragging = true; page.classList.add("held");
      const act = () => { next = 0; const to = d0 + (G.phone ? last.clientX - p0 : p0 - last.clientY) * per; let snap = to, best = per * 4; for (const x of all) if (Math.abs(x - to) < best) { best = Math.abs(x - to); snap = x; } setDate(snap, true); }, go = (ev) => { last = ev; next ||= requestAnimationFrame(act); };
      const stop = () => { if (next) { cancelAnimationFrame(next); act(); } dragging = false; page.classList.remove("held"); g.removeEventListener("pointermove", go); for (const n of ["pointerup", "pointercancel"]) g.removeEventListener(n, stop); render(QUICK); }; g.addEventListener("pointermove", go); for (const n of ["pointerup", "pointercancel"]) g.addEventListener(n, stop);
    }); return g;
  }, from: { ...to, o: 0 }, to: { ...to, o: 1 }, leave: { o: 0 }, draw: place }), [hit, l, tab, grip, text, sum, then] = el.children, set = (e, o) => { for (const k in o) e.setAttribute(k, o[k]); };
  set(el, { "aria-valuemin": N.since, "aria-valuemax": END, "aria-valuenow": d, "aria-valuetext": `${day(iso(d), "long")}, ${n} shared that day` });
  if (ph) { // one tag: the day and the count
    text.textContent = `${day(iso(d))}: ${n} shared`; then.textContent = ""; sum.setAttribute("d", ""); const w = Math.ceil(textWidth(text.textContent, 13, 600)) + 36, left = clamp(w / 2, to.x + w / 2 > G.x1 + 8 ? w - (G.x1 + 8 - to.x) : 0, to.x - G.m + 8);
    set(tab, { d: `M${-left} -14H${w - left}V14H${Math.min(w - left, 7)}L0 21L${Math.max(-left, -7)} 14H${-left}Z` }); set(text, { x: -left + 26, y: 4.5, "text-anchor": "start" }); set(grip, { d: `M${-left + 11} -4l-4 4l4 4M${-left + 16} -4l4 4l-4 4` }); set(l, { x2: 0, y1: 14, y2: C.hi - to.y }); set(hit, { x: -left - 6, y: -22, width: w + 12, height: 46 });
  } else {
    const w = 110; text.textContent = day(iso(d)); then.textContent = `${n} shared`; const r = C.hi - C.lo, tw = Math.ceil(textWidth(then.textContent, 13, 600));
    set(tab, { d: `M${-w - 6} -13H-8L0 0L-8 13H${-w - 6}Z` }); set(text, { x: -14, y: 4.5, "text-anchor": "end" }); set(grip, { d: `M${-w} -2l4 -4l4 4M${-w} 2l4 4l4 -4` }); set(l, { x2: r, y1: 0, y2: 0 }); set(sum, { d: `M${r} 0L${r + 8} -13H${r + tw + 22}V13H${r + 8}Z` }); set(then, { x: r + 14, y: 4.5, "text-anchor": "start" }); set(hit, { x: -w - 10, y: -20, width: w + 14, height: 40 });
  }
}

/* ---- the counts over each group ---- */
function heads(ms) {
  const box = $("#heads"), only = $("#count"), O = one(); box.style.display = O ? "none" : ""; only.hidden = !O;
  if (O) { const now = new Set(G.O.rows.filter((q) => q.now).map((q) => q.e)), all = new Set(G.O.rows.map((q) => q.e)), gone = all.size - now.size; only.style.left = `${G.x0}px`; only.style.top = `${G.y0}px`; only.replaceChildren(...[[now.size, `${now.size === 1 ? "hospital" : "hospitals"} under contract`, "big"], gone ? [gone, "no longer"] : null].filter(Boolean).map(([n, x, c = ""]) => h("p", { class: `head m ${c}` }, h("b", {}, String(n)), h("span", {}, x)))); return; }
  const D = dates(), pos = D ? G.C.heads : G.T.heads, ids = D ? ["a", "same", "b", "past"] : ["a", "both", "b"], slot = { a: "a", both: "m", same: "m", b: "b", past: "p" };
  let key = box.querySelector(".key"); if (!key) box.append(key = h("p", { class: "key" }, [["first contract", "M4 1V9", ""], ["one hospital", "", ""], ["both", "", ""], ["neither", "", ""]].map(([t], i) => h("span", { "data-k": i }, i === 0 ? s("svg", { width: 9, height: 20, viewBox: "-4.5 -10 9 20" }, s("path", { class: "fa", d: halfPath(8, 8) }), s("path", { class: "fb", d: halfPath(8, 8), transform: "scale(1 -1)" })) : i === 1 ? s("svg", { width: 13, height: 18 }, s("path", { class: "ta", d: "M3 0V18", "stroke-width": 5 }), s("path", { class: "tb", d: "M10 0V18", "stroke-width": 5 })) : i === 2 ? s("svg", { width: 3, height: 18 }, s("path", { class: "ts", d: "M1.5 0V18", "stroke-width": 2 })) : s("svg", { width: 6, height: 20 }, s("path", { class: "tb", d: "M3 0V6M3 14V20", "stroke-width": 5 })), t))));
  key.hidden = !D || !N.ever.length; if (!key.hidden) { key.style.left = `${G.C.key[0]}px`; key.style.top = `${G.C.key[1]}px`; key.lastChild.hidden = !N.ever.some((t) => { const all = [...t.when.a, ...t.when.b, ...t.when.both].sort((x, y) => x[0] - y[0]); return all.some((x, i) => i && x[0] > all[i - 1][1]); }); }
  const gone = box.querySelector('[data-slot="p"]'); if (gone && !D) gone.style.display = "none";
  for (const id of ids) {
    let el = box.querySelector(`[data-slot="${slot[id]}"]`); if (!el) { el = h("button", { type: "button", "data-slot": slot[id], onclick: () => choosePart(el.dataset.part) }); box.append(el); }
    const n = D ? N.first[id].length : N[id].length; el.dataset.part = id; el.className = `head ${id === "a" || id === "b" ? id : "m"}${!D && id === "both" ? " big" : ""}`; if (D && !pos[id]) { el.style.display = "none"; continue; } el.style.display = D && (!N.ever.length || (id === "past" && !n)) ? "none" : "";
    el.replaceChildren(h("b", {}, String(n)), h("span", {}, D ? firstText(id) : G.mid && !G.phone && id !== "both" ? [headText(id).replace(/ only$/, ""), h("br"), "only"] : headText(id)));
    el.disabled = !n; el.setAttribute("aria-pressed", String(state.value.part === id)); el.setAttribute("aria-label", `${many(n)}, ${D ? firstText(id) : id === "both" ? `under contract with both ${A().short} and ${B().short}` : headText(id)}. ${state.value.part === id ? "Clear" : "Highlight and list"}`);
    el.style.transition = ms ? `left ${ms}ms var(--m-ease), top ${ms}ms var(--m-ease)` : "none"; el.style.left = `${pos[id][0]}px`; el.style.top = `${pos[id][1]}px`; el.style.height = `${G.phone ? 34 : HEAD() - 12}px`;
  }
}
function choosePart(id) { const on = state.value.part !== id; state.set({ part: on ? id : "" }); if (on && !shops.isOpen && !G.phone) shops.open(acts.list); }

/* ---- every other hospital, with how much of the first one's list it shares ---- */
function rack() {
  const box = $("#rack"); box.style.display = G.rack ? "" : "none"; if (!G.rack) return; const v = state.value, a = A(), seen = N.others.filter((o) => o.both || o.id === v.with), none = N.others.length - seen.length, w = G.rack, alike = v.order === "alike";
  box.style.top = `${G.y0 - (G.low ? 2 : 0)}px`; box.style.width = `${w}px`;
  if (!box.firstChild) box.append(h("h2", {}), h("p", { class: "sub" }), h("div", { class: "rows", role: "group", "aria-label": "Second hospital" }), h("p", { id: "more" }));
  const [title, sub, rows, more] = box.children; title.replaceChildren(G.mid ? "With " : "Shared with ", h("span", {}, a.short));
  let by = sub.querySelector("button"); if (!by) { by = h("button", { type: "button", id: "order", class: "k-word", onclick: () => state.set({ order: state.value.order === "alike" ? "count" : "alike" }) }); sub.append(h("span", {}), by); }
  sub.firstChild.textContent = alike ? "" : G.mid ? `Of its ${N.all.length}` : `Of its ${many(N.all.length)}`; by.textContent = alike ? "% of all that either uses" : "Shared"; by.setAttribute("aria-label", alike ? "Ordered by shared pharmacies as a percentage of all that either hospital uses. Order by number shared" : "Ordered by number of pharmacies shared. Order by percentage of all that either hospital uses"); by.setAttribute("aria-pressed", String(alike));
  const top = title.offsetHeight + sub.offsetHeight + 12, step = clamp((G.y1 - G.y0 - top - 24) / Math.max(11, seen.length), 30, 46), sh = step > 40 ? 7 : 5; rows.style.position = "absolute"; rows.style.top = `${top}px`; rows.style.left = 0; rows.style.right = 0;
  const old = new Map([...rows.children].map((e) => [e.dataset.id, e])); seen.forEach((o, i) => {
    let el = old.get(o.id); old.delete(o.id); if (!el) { el = h("button", { type: "button", class: "shelf", "data-id": o.id, onclick: () => state.set({ with: o.id, part: "" }) }); rows.append(el); }
    const part = alike ? o.alike / 100 : N.all.length ? o.both / N.all.length : 0, figure = alike ? `${Math.round(o.alike)}%` : String(o.both);
    el.replaceChildren(h("span", { class: "nm" }, o.o.short), h("b", {}, figure), s("svg", { width: w, height: sh, "aria-hidden": "true" }, s("rect", { class: "off", width: w, height: sh }), s("rect", { class: "in", width: (w * part).toFixed(1), height: sh })));
    el.style.top = `${i * step}px`; el.style.height = `${step - 2}px`; el.setAttribute("aria-pressed", String(o.id === v.with)); el.setAttribute("aria-label", `${o.o.name}: ${o.both} shared, ${Math.round(o.alike)}% of the ${o.either} either uses`);
  }); for (const e of old.values()) e.remove();
  // the reading order follows the order on the page
  seen.forEach((o, i) => { const e = rows.querySelector(`[data-id="${o.id}"]`); if (rows.children[i] !== e) { const f = document.activeElement === e; rows.insertBefore(e, rows.children[i]); if (f) e.focus({ preventScroll: true }); } });
  more.style.top = `${top + seen.length * step + 6}px`; const off = N.others.filter((o) => !o.both && o.id !== v.with && !o.o.now.size).length; more.textContent = [none - off ? `${none - off} ${G.mid ? "" : "more "}share none` : "", off ? `${off} ${G.mid ? "" : "have "}no contracts` : ""].filter(Boolean).join(", "); more.style.display = none ? "" : "none";
}
function hospitals(by, key) {
  const a = A(), firstOne = key === "hospital", rows = firstOne ? [...data.H.values()].filter((o) => o.now.size).sort((x, y) => y.now.size - x.now.size || x.short.localeCompare(y.short)).map((o) => ({ id: o.id, o, its: [...o.now].filter((k) => here(data.P.get(k))).length })) : N.others;
  const pick = (id) => { closeSheet(true); const v = state.value, other = firstOne ? v.with : v.hospital; state.set(id === other ? { hospital: v.with, with: v.hospital, part: "" } : { [key]: id, part: "" }); };
  openSheet(by, h("div", { class: "pick", style: { "--k-on": firstOne ? BLUE : RUST } }, h("p", { class: "cols" }, firstOne ? null : h("span", {}, "Shared"), h("span", {}, "Pharmacies")), rows.map((r) => h("button", { type: "button", class: "k-row", "data-id": r.id, "aria-pressed": String(r.id === state.value[key]), disabled: !r.o.now.size, onclick: () => pick(r.id) }, h("span", { class: "nm" }, r.o.short), firstOne || !r.o.now.size ? null : h("b", {}, String(r.both)), h("em", { class: r.o.now.size ? "" : "nil" }, r.o.now.size ? String(r.its) : "no contract")))));
}

/* ---- words ---- */
function words() {
  const a = A(), b = B(), v = state.value; for (const [id, o] of [["#first", a], ["#second", b]]) { $(id).textContent = o.short; $(id).setAttribute("aria-label", `${o.name}, change the ${id === "#first" ? "first" : "second"} hospital`); }
  $("#place").textContent = PLACES[v.place];
  const box = $("#view"); if (!box.firstChild) { const pill = (d) => s("svg", { width: 12, height: 30, viewBox: "-6 -15 12 30", "aria-hidden": "true" }, d ? s("path", { class: "tb", d: "M0 -5V5", "stroke-width": 5 }) : null, s("g", { transform: `translate(0 ${d ? -5 : 0})` }, s("path", { class: "fa pull up", d: halfPath(9, 9) })), s("g", { transform: `translate(0 ${d ? 5 : 0}) scale(1 -1)` }, s("path", { class: "fb pull down", d: halfPath(9, 9) }))); box.append(...[["today", "By hospital"], ["dates", "By start date"]].map(([id, t]) => h("button", { type: "button", "data-view": id, onclick: () => state.value.view !== id && state.set({ view: id, part: "" }) }, pill(id === "dates"), t)), h("button", { type: "button", "data-view": "one", onclick: open1 }, s("svg", { width: 26, height: 22, viewBox: "0 0 26 22", "aria-hidden": "true" }, ["fa", "fb"].map((c, i) => s("g", { transform: `translate(${i ? 12 : 6} ${i ? 16 : 6})` }, s("path", { class: c, d: halfPath(8, 6), transform: "rotate(-90)" }), s("rect", { class: c, y: -4, width: i ? 14 : 20, height: 8 })))), "One pharmacy")); }
  for (const e of box.children) e.setAttribute("aria-pressed", String(e.dataset.view === viewNow())); box.lastChild.hidden = !N.shop; page.classList.toggle("three", !!N.shop); tell();
}
const open1 = () => { if (N.shop && !one()) { hot = null; state.set({ view: "one", part: "" }); document.querySelector("#open")?.focus({ preventScroll: true }); } };
/** The unbroken stretches of one hospital's contracts, in words. */
const times = (o, p) => { const l = runs(p.by.get(o.id), END); return l.length ? l.map(([x, z]) => (z > END ? `since ${day(iso(x))}` : `${day(iso(x))} to ${day(iso(z))}`)).join(" and ") : "no contract"; };
const where = (p) => `${p.name}, ${p.twin ? `${p.street}, ` : ""}${p.city}, ${p.state}`, together = (p) => { const t = N.time.get(p.id); return t?.now ? `shared since ${day(iso(t.again))}` : t ? `shared until ${day(iso(t.to))}` : "not shared"; };
const held = (o, p) => { const t = times(o, p); return t === "no contract" ? t : `contract ${t}`; };
/** One line under the title: what is counted and when, or the pharmacy that is touched. Its two contracts then stand beside the two hospitals. */
function tell() {
  const p = hot && !one() ? data.P.get(hot) : N.shop; line.el.classList.add("ev-small");
  for (const [id, o, n] of [["#na", A(), N.all.length], ["#nb", B(), N.nb]]) $(id).textContent = p ? held(o, p) : `${o.name === o.short ? "" : `${o.name}, `}${many(n).replace(" ", "\u00a0")}`;
  if (p) { line.set(say`${h("b", {}, where(p))}, ${together(p)} ${N.shop === p ? one() ? h("button", { type: "button", class: "ev-act", id: "open", onclick: () => { if (!shops.isOpen) shops.open(acts.list); shops.choose(p.id); } }, "Its record") : h("button", { type: "button", class: "ev-act", id: "open", onclick: open1 }, (([n]) => `Its ${many(n, "contract", "contracts")}`)([registrations(p).reduce((k, q) => k + q.l.length, 0)])) : ""}`); return; }
  const inside = N.both.filter(shop => shop.near), sample = inside[0] ?? N.both[0];
  const totals = state.value.place === "all" ? `${inside.length} shared in the nine counties and ${N.both.length - inside.length} outside` : `${N.both.length} shared ${PLACES[state.value.place]}`;
  line.set(say`${dates() ? "Contract history through" : "Contracts on"} ${day(ASOF, "long")} · ${totals}${sample ? " · " + where(sample) : ""}`);
}
/** The answer in sentences: read aloud after a choice, and the first part of the citation. */
function told() {
  const a = A(), b = B(), v = state.value, at = v.place === "all" ? "" : ` ${PLACES[v.place]}`, spots = (n) => many(n, "pharmacy location", "pharmacy locations"), n = N.both.length, full = (o) => (o.short === o.name ? o.name : `${o.name} (${o.short})`), today = day(ASOF, "long");
  const out = [`${n ? spots(n) : "No pharmacy location"}${at} ${n > 1 ? "have" : "has"} contracts with both ${full(a)} and ${full(b)} to dispense 340B discount drugs, ${today}; ${N.a.length} ${N.a.length === 1 ? "has" : "have"} one with ${a.short} only and ${N.b.length} with ${b.short} only.`];
  if (v.order === "alike" && n) out.push(`The shared ones are ${Math.round(N.others.find((o) => o.id === b.id).alike)}% of all that either hospital uses.`);
  if (dates() && n) {
    const F = N.first, some = [["b", b.short], ["a", a.short]].filter(([k]) => F[k].length).sort((x, y) => F[y[0]].length - F[x[0]].length), top = days().slice(0, 2).sort((x, y) => x.d - y.d), on = (q) => day(iso(q.d), "long");
    if (top.length) out.push(`Of them, ${top[0].l.length} were first shared on ${on(top[0])}${top[1] ? ` and ${top[1].l.length} on ${on(top[1])}` : ""}.`);
    out.push(!some.length ? "All began with both hospitals on the same day." : `${some[0][1]} began first with ${n > 1 && F[some[0][0]].length === n ? "all " : ""}${F[some[0][0]].length}${some[1] ? `${F.same.length ? "," : " and"} ${some[1][1]} with ${F[some[1][0]].length}` : ""}${F.same.length ? `, and ${F.same.length} began with both on the same day` : ""}.`);
  }
  if (dates() && N.past.length) out.push(`${N.past.length} more ${N.past.length === 1 ? "was" : "were"} shared before and ${N.past.length === 1 ? "is" : "are"} no longer.`);
  if (dates() && v.date && N.ever.length) { const d = cutoff(), k = sharedOn(d), still = N.line.filter((t) => t.when.both.some(([x, y]) => x <= d && d < y)).length; out.push(`On ${day(v.date, "long")}, the two hospitals shared ${spots(k)}${at}.${k ? ` ${still === k ? (k === 1 ? "It is" : "All are") : !still ? (k === 1 ? "It is not" : "None is") : `${still} of them ${still === 1 ? "is" : "are"}`} among the ${N.line.length} shared on ${today}.` : ""}`); }
  if (N.shop) out.push(`${where(N.shop)}: ${a.short} ${times(a, N.shop)}; ${b.short} ${times(b, N.shop)}; ${together(N.shop)}.`);
  if (one()) { out.shift(); out.push(`Every hospital in the nine counties with a contract there, now or before: ${registrations(N.shop).map((q) => `${named(q.e).short} (${q.i}) ${q.l.map(spell).join(", ")}`).join("; ")}.`); }
  return out.join(" ");
}
const cite = () => `${one() ? "Contracts to dispense 340B discount drugs at one pharmacy. " : ""}${told()} Pharmacies are counted by HRSA pharmacy number. Clinics with contracts are left out, and a contract does not show prescriptions or dollars. Health Resources and Services Administration, 340B contract pharmacies, daily export of ${day(ASOF, "long")}.`;
const aloud = (p) => { const f = (o) => (p.by.get(o.id)?.now ? `${o.short}, first contract ${day(p.by.get(o.id).from)}` : `not ${o.short} now`), t = N.time.get(p.id); return `${p.name}, ${p.twin ? `${p.street}, ` : ""}${p.city}, ${p.state}, ${f(A())}, ${f(B())}${t ? `, first shared ${day(iso(t.from))}${t.now ? "" : `, no longer shared from ${day(iso(t.to))}`}` : ""}`; };
function empty() { const el = $("#none"), is = dates() && !N.ever.length; el.hidden = !is; if (is) { el.style.left = `${G.x0}px`; el.style.top = `${G.y0 + 30}px`; el.replaceChildren(h("div", { class: "ev-gone" }, h("p", {}, h("b", {}, "No shared pharmacy"), h("span", {}, "0 start dates to compare")), h("button", { type: "button", class: "ev-act", onclick: () => state.set({ view: "today" }) }, `View ${A().short}’s ${N.all.length}`))); } }

/* ---- one pharmacy ---- */
function light() {
  const id = one() ? null : hot ?? N.shop?.id; for (const e of L.caps.querySelectorAll(".hot")) if (e.dataset.id !== id) e.classList.remove("hot"); const el = id && document.getElementById(`p-${id}`); el?.classList.add("hot"); if (el && !dragging) L.caps.append(el);
  const p = id && data.P.get(id); page.classList.toggle("asked", !!p); L.caps.classList.toggle("one", !hot && !!p);
  for (const e of document.querySelectorAll(".shelf")) { const uses = !!p && data.H.get(e.dataset.id).now.has(p.id); e.classList.toggle("uses", uses); }
}
const point = (id, from) => { if (dragging || one() || hot === id) return; hot = id; tell(); light(); if (from !== "list") shops.point(id); };
const choose = (id) => { hot = null; state.set({ pharmacy: id && id !== state.value.pharmacy ? id : "" }); shops.choose(state.value.pharmacy || null); };
function near(e) {
  const r = draw.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, reach = e.pointerType === "touch" ? 30 : 22; let best = null, d = reach;
  for (const [id, q] of G.spot) { let m; if (dates()) { const t = N.time.get(id), [a, b] = G.phone ? [G.C.X(t.lo), G.C.X(t.z)] : [G.C.Y(t.z), G.C.Y(t.lo)], along = G.phone ? x : y; m = Math.abs((G.phone ? y : x) - q.t) + Math.max(0, a - 20 - along, along - b - 20) * .5; } else m = Math.hypot(q.x - x, (q.y - y) * .55); if (m < d) { d = m; best = id; } } return best;
}
function touch() {
  const g = L.caps; for (const [k, v] of [["id", "caps"], ["role", "listbox"], ["tabindex", 0], ["aria-label", "Pharmacies"]]) g.setAttribute(k, v);
  L.field.addEventListener("click", (e) => tap(e)); g.addEventListener("click", (e) => tap(e)); let pulled = false; const tap = (e) => { if (pulled) { pulled = false; return; } const id = near(e); if (id || state.value.pharmacy) choose(id); };
  let still = ""; const rest = (e) => { still = `${e.clientX} ${e.clientY}`; }; addEventListener("pointerdown", rest, true); addEventListener("pointermove", rest); // the page moving under a mouse at rest is not the reader pointing
  for (const el of [L.field, g]) { el.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch" && still !== `${e.clientX} ${e.clientY}`) { const id = near(e); L.field.style.cursor = id ? "pointer" : ""; point(id); } }); el.addEventListener("pointerleave", (e) => { if (e.relatedTarget !== g && !g.contains(e.relatedTarget) && e.relatedTarget !== L.field) point(null); });
    // a closed capsule can be pulled apart by hand, and every other one comes apart with it
    el.addEventListener("pointerdown", (e) => { pulled = false; if (e.button || e.pointerType === "touch" || dates() || !N.both.some((p) => p.id === near(e))) return; const y0 = e.clientY; let next = 0;
      const go = (ev) => { const far = Math.abs(ev.clientY - y0); if (!pulled && far < 5) return; pulled = dragging = true; pull = Math.min(G.T.hh * .6, far * .3); next ||= requestAnimationFrame(() => { next = 0; if (pulled) render(0); }); };
      const stop = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", stop); removeEventListener("pointercancel", stop); if (!pulled) return; cancelAnimationFrame(next); const done = pull > 6; pull = 0; dragging = false; if (done) { hot = null; shops.point(null); state.set({ view: "dates", part: "" }); } else render(QUICK); setTimeout(() => { pulled = false; }, 50); };
      addEventListener("pointermove", go); addEventListener("pointerup", stop); addEventListener("pointercancel", stop); }); }
  g.addEventListener("keydown", (e) => {
    const all = dates() ? N.ever.map((t) => t.p.id) : [...N.a, ...N.both, ...N.b].map((p) => p.id), now = hot ?? state.value.pharmacy, i = all.indexOf(now), step = { ArrowRight: i + 1, ArrowLeft: i < 0 ? all.length - 1 : i - 1, Home: 0, End: all.length - 1 }[e.key]; let to;
    if (step !== undefined) to = all[clamp(step, 0, all.length - 1)];
    else if (/^Arrow(Up|Down)$/.test(e.key)) { const q = G.spot.get(now), way = e.key === "ArrowUp" ? -1 : 1; if (dates()) to = all[clamp(i + (G.phone ? way : -way), 0, all.length - 1)]; else if (!q) to = all[0]; else { let d = 1e9; for (const [id, r] of G.spot) { const dy = (r.y - q.y) * way; if (dy < G.T.hh * 1.2) continue; const m = dy + Math.abs(r.x - q.x) * 3; if (m < d) { d = m; to = id; } } to ??= now; } }
    if (to) { e.preventDefault(); point(to); g.setAttribute("aria-activedescendant", `p-${to}`); } else if (["Enter", " "].includes(e.key) && hot) { e.preventDefault(); choose(hot); } else if (e.key === "Escape" && (hot || state.value.pharmacy)) { if (state.value.pharmacy) choose(""); else point(null); }
  }); g.addEventListener("blur", () => point(null));
}

/* ---- the same pharmacies as a list ---- */
const NOT = gap("na", "no contract"), PART = () => ({ a: `${A().short} only`, both: "both", b: `${B().short} only`, none: "neither now" });
const since = (o, p) => (p.by.get(o().id)?.now || (dates() && N.time.has(p.id)) ? p.by.get(o().id).from : NOT), startMeans = "first day of the hospital’s earliest contract with the pharmacy that took effect; a later break is in the contract periods";
const stretch = (l) => (l.length ? l.map(([a, b]) => `${iso(a)} to ${b > END ? ASOF + " (active)" : iso(b)}`).join("; ") : "none");
const columns = () => [
  { id: "name", head: "Pharmacy, town", width: 140, value: (p) => `${p.name}, ${p.city}, ${p.state}` }, { id: "a", head: A().short, of: "first contract", unit: "date", always: true, value: (p) => since(A, p), means: startMeans }, { id: "b", head: B().short, of: "first contract", unit: "date", always: true, value: (p) => since(B, p), means: startMeans },
  { id: "shared", head: "First shared", unit: "date", value: (p) => { const t = N.time.get(p.id); return t ? iso(t.from) : gap("na", "never shared"); }, means: "first day on which both hospitals had a contract in force" },
  { id: "until", head: "Shared now", value: (p) => { const t = N.time.get(p.id); return t?.now ? `since ${day(iso(t.again))}` : t ? `ended ${day(iso(t.to))}` : "no"; }, means: `both hospitals have a contract in force on ${day(ASOF, "long")}, and since when without a break` },
  { id: "users", head: "Used by", unit: ["hospital", "hospitals"], value: (p) => p.users.length, means: "hospitals in the nine counties with a contract in force" }, { id: "part", head: "Contract now with", value: (p) => PART()[partOf(p)] },
  { id: "street", head: "Address", record: true, value: (p) => `${p.street}, ${p.city}, ${p.state} ${p.zip}` }, { id: "raw", head: "Name in the register", record: true, value: (p) => [p.raw, p.trade].filter(Boolean).join("; "), means: "the license holder, then the second line of the entry, as printed; some are cut short in the register" }, { id: "no", head: "Pharmacy number", record: true, value: (p) => p.id, means: "HRSA’s number for the pharmacy" },
];
const more = () => [ // in the download only: the periods themselves, and the day the drawing is read
  { id: "ta", head: `${A().short} contract periods`, value: (p) => stretch(runs(p.by.get(A().id), END)), means: "each unbroken stretch with a contract in force" }, { id: "tb", head: `${B().short} contract periods`, value: (p) => stretch(runs(p.by.get(B().id), END)), means: "each unbroken stretch with a contract in force" }, { id: "ts", head: "Shared periods", value: (p) => stretch(N.time.get(p.id)?.when.both ?? []), means: "each unbroken stretch with both contracts in force; the end day itself is not counted" },
  ...(dates() && state.value.date ? [{ id: "on", head: `Shared on ${day(state.value.date)}`, value: (p) => (N.time.get(p.id)?.when.both.some(([x, y]) => x <= cutoff() && cutoff() < y) ? "yes" : "no") }] : []),
];
const STATUS = { active: "in force", ended: "ended", future: "not yet begun" };
const record = (p) => ({ ids: [["HRSA pharmacy", p.id]], links: [["HRSA register", data.source.url]], more: h("div", { class: "trail" }, h("h3", {}, "Contracts"), h("ul", {}, [...p.by].filter(([e]) => named(e)).flatMap(([e, o]) => o.all.map((r) => ({ e, r }))).sort((x, y) => (y.e === A().id) - (x.e === A().id) || (y.e === B().id) - (x.e === B().id) || (x.r.b < y.r.b ? -1 : 1)).map(({ e, r }) => h("li", {}, h("span", {}, named(e).short), h("span", {}, r.u === "ended" && r.x <= r.b ? `cancelled before ${day(r.b)}` : `${day(r.b)} to ${r.x ? day(r.x) : day(ASOF)}${r.u === "future" ? `, ${STATUS.future}` : ""}`), link(`Contract ${r.c}, ${r.i}`, "/api/data/v1/records?id=" + encodeURIComponent(r.rid))))))});
const sideBySide = [
  { id: "name", head: "Hospital", value: (o) => o.o.name }, { id: "both", head: "Shared", unit: ["pharmacy", "pharmacies"], value: (o) => o.both }, { id: "its", head: "Its own", unit: ["pharmacy", "pharmacies"], value: (o) => o.its, means: "pharmacies with a contract in force" },
  { id: "alike", head: "Overlap", of: "of all either uses", unit: "%", decimals: 0, value: (o) => (o.its ? o.alike : NOT), means: "shared pharmacies divided by all pharmacies that either hospital uses" }, { id: "either", head: "Either uses", unit: ["pharmacy", "pharmacies"], record: true, value: (o) => o.either },
];
let headed = "";
function feed() {
  if (!shops) return; const v = state.value, all = dates() ? N.ever.map((t) => t.p) : [...N.both, ...N.a, ...N.b], part = group(), rows = part ?? all, says = part ? (dates() ? firstText(v.part) : v.part === "both" ? "under contract with both" : headText(v.part)) : "";
  const cols = `${v.hospital}${v.with}${v.view}`; if (headed !== cols) { headed = cols; shops.set({ columns: columns() }); }
  shops.set({ rows, total: all.length, chosen: rows.some((p) => p.id === v.pharmacy) ? v.pharmacy : null, only: part ? { says, clear: () => state.set({ part: "" }) } : null }); houses.set({ rows: N.others, chosen: v.with });
}
const choices = () => ({ "First hospital": A().name, "Second hospital": B().name, Places: PLACES[state.value.place], "Arranged by": dates() ? "start date" : "hospital", ...(group() ? { "Only these": dates() ? firstText(state.value.part) : headText(state.value.part) } : {}), ...(dates() && state.value.date ? { "Counted on": day(state.value.date, "long") } : {}) });
const RULES = ["340B is the federal program that sells outpatient drugs to some hospitals and clinics at a discount. A contract lets a pharmacy dispense them for the hospital.", "A pharmacy is one HRSA pharmacy number. Contracts canceled before they began are left out of start dates.", "The register does not give prescriptions or dollars. A contract may carry many or none."];
const save = () => { const pair = houses.isOpen; if (one() && !pair) { const p = N.shop, rows = registrations(p).flatMap((q) => q.l.map((c) => ({ ...c, id: c.c, e: q.e }))); return download({ file: `340b-pharmacy-${p.id}-contracts`, what: `Hospital contracts to dispense 340B drugs at ${where(p)}`, choices: { Pharmacy: `${where(p)}, HRSA pharmacy ${p.id}`, "First hospital": A().name, "Second hospital": B().name }, dates: `Contracts from ${day(iso(G.O.since), "long")} to ${day(ASOF, "long")}`, definitions: RULES, source: [data.source.title, data.source.url], columns: [{ id: "e", head: "Hospital", value: (c) => named(c.e).name }, { id: "i", head: "340B registration", value: (c) => c.i }, { id: "k", head: "Registered as", value: (c) => KIND[c.i.slice(0, 3)] ?? "hospital" }, { id: "c", head: "Contract", value: (c) => c.c }, { id: "b", head: "Began", unit: "date", value: (c) => c.b }, { id: "x", head: "Ended", unit: "date", value: (c) => c.x ?? gap("na", "none given") }, { id: "u", head: "Status", value: (c) => (ranNot(c) ? "canceled before it began" : STATUS[c.u]) }], rows }); } download(pair ? { file: "340b-pharmacies-shared-by-hospital", what: `Pharmacies each hospital shares with ${A().name}`, choices: choices(), shown: houses.says, dates: day(ASOF, "long"), definitions: RULES, source: [data.source.title, data.source.url], columns: sideBySide, rows: houses.rows } : { file: "shared-340b-pharmacies", what: dates() ? "Pharmacies both hospitals have had contracts with at the same time to dispense 340B drugs" : "Pharmacies with a contract in force to dispense 340B drugs", choices: choices(), shown: shops.says, dates: dates() ? `Contracts from ${day(iso(N.since), "long")} to ${day(ASOF, "long")}` : `Contracts in force ${day(ASOF, "long")}`, definitions: RULES, source: [data.source.title, data.source.url], columns: [...columns().map((c) => (c.of ? { ...c, head: `${c.head}, ${c.of}`, of: undefined } : c)), ...more()], rows: shops.rows }); };
const source = () => ({ cite: cite(), from: [[link("340B contract pharmacies", data.source.url), `, Health Resources and Services Administration, daily export of ${day(ASOF, "long")}`]], counted: ["Pharmacies by HRSA number, for hospitals in the nine counties. A contract includes its start date and excludes its end date. Clinics with contracts are left out.", "The register does not give prescriptions or dollars, and can still list a store that has closed."], marks: ["The flat edge of a half is the first day of that hospital’s first contract. The figure at the end of each year’s line is the number shared on January 1."], credit: data.source.attribution });

try {
  data = await load(); END = num(ASOF); await fontsReady();
  state = createState({ hospital: "facility:390027", with: "facility:390174", view: "today", place: "all", order: "count", part: "", date: "", pharmacy: "", list: "" });
  mend(state, (v) => { const ok = (id) => data.H.get(id)?.now.size, a = ok(v.hospital) ? v.hospital : "facility:390027"; let b = ok(v.with) ? v.with : "facility:390174"; if (a === b) b = a === "facility:390174" ? "facility:390027" : "facility:390174"; const view = v.view === "dates" ? "dates" : v.view === "one" && data.P.has(v.pharmacy) ? "one" : "today"; return { hospital: a, with: b, view, place: PLACES[v.place] ? v.place : "all", order: v.order === "alike" ? "alike" : "count", part: (view === "dates" ? ["a", "same", "b", "past"] : ["a", "both", "b"]).includes(v.part) ? v.part : "", date: /^20\d\d-\d\d-\d\d$/.test(v.date) && Number.isFinite(num(v.date)) && iso(num(v.date)) === v.date && v.date >= "2010-01-01" && v.date < ASOF ? v.date : "", pharmacy: data.P.has(v.pharmacy) ? v.pharmacy : "", list: ["pharmacies", "hospitals"].includes(v.list) ? v.list : "" }; });
  line = answer({ quiet: true }); $("#say").append(line.el); L.field = draw.appendChild(s("rect", { class: "hit" })); for (const k of ["frame", "rows", "caps", "names", "hand"]) draw.append(L[k] = s("g", { class: k })); touch();
  shops = list({ name: "Pharmacies", things: ["pharmacy", "pharmacies"], columns: columns(), sort: ["name", "up"], record, needs: 800, search: (p) => [p.raw, p.trade, p.id, p.street, p.zip, ...p.users.map((e) => data.H.get(e).name)], where: (id) => document.getElementById(`p-${id}`), onchoose: (id) => { hot = null; state.set({ pharmacy: id ?? "" }); }, onpoint: (id) => point(id, "list") });
  houses = list({ name: "Hospitals", things: ["hospital", "hospitals"], columns: sideBySide, sort: ["both", "down"], keep: true, needs: 800, search: (o) => [o.o.short, ...o.o.former], where: (id) => document.querySelector(`.shelf[data-id="${id}"]`), onchoose: (id) => { if (id && data.H.get(id).now.size) state.set({ with: id, part: "" }); } });
  acts = corner({ reset: () => { hot = null; state.reset(); }, source, download: save, list: [shops, houses] }); page.append(acts.el);
  shops.onopen = (is) => { if (is || state.value.list === "pharmacies") state.set({ list: is ? "pharmacies" : "" }, { replace: true }); }; houses.onopen = (is) => { if (is || state.value.list === "hospitals") state.set({ list: is ? "hospitals" : "" }, { replace: true }); };
  $("#first").onclick = () => hospitals($("#first"), "hospital"); $("#second").onclick = () => hospitals($("#second"), "with");
  $("#place").onclick = () => openSheet($("#place"), h("div", {}, Object.entries(PLACES).map(([id, t]) => h("button", { type: "button", class: "k-row", "data-id": id, "aria-pressed": String(state.value.place === id), onclick: () => { closeSheet(true); state.set({ place: id }); } }, t))));
  render(); state.subscribe((v, changed) => render(dragging ? 0 : changed?.every((k) => ["pharmacy", "list", "part", "date"].includes(k)) ? QUICK : MOVE));
  const open = { pharmacies: shops, hospitals: houses }[state.value.list]; if (open) open.open(acts.list, { quiet: true });
  let w = page.clientWidth, t = innerHeight; const fit = (ms) => { if (page.clientWidth < 240 || page.clientWidth === w && (innerHeight === t || page.clientWidth < 700)) return; w = page.clientWidth; t = innerHeight; render(ms); }; addEventListener("scroll", () => { if (G.phone && dates() && N.ever.length && !dragging) { scene.begin(0); handle(); } }, { passive: true }); new ResizeObserver(() => fit(260)).observe(page); addEventListener("resize", () => fit(0));
  document.documentElement.classList.add("ready"); ready();
} catch (e) { fail(e); }
