import { createState, h, s, announce, commons, ready, fail } from "../shared/page.js";
import { corner, link, links, mend, openSheet, closeSheet, sheetOpen } from "../shared/corner.js";
import { list, key, gap, range, download } from "../shared/evidence.js";
import { textWidth, fontsReady } from "../shared/reading.js";
import { load, when, SERVICES, LABEL } from "./data.js";
import { BRIM, HALF, shade, light, picture, turn, corners, sign } from "./lamps.js";
import { fill, elsewhere, span, unit, days, sentence, quote } from "./detail.js";

/*
 * The drawing has two directions. "Across" is the row of hospitals and "along" is the days, one length for one day from the beam.
 * On a wide screen the beam is the ceiling and the days fall. With less room the whole drawing is turned: the beam is a post, and every hospital has a row.
 * A cord is as long as its days. So is the pull's chain, so a cord that crosses the line is still lit.
 * The line is a day the reader sets. Nothing else moves it.
 */
const $ = (x) => document.querySelector(x), MAX = 100, MOVE = 620, page = $("#page");
const state = createState({ site: "hahnemann", day: "30", from: "first", order: "days", end: "high", show: "", list: false, near: false });
const calm = matchMedia("(prefers-reduced-motion: reduce)"), room = $("#room"), detail = $("#detail"), place = $("#place"), h1 = $("main h1"), states = $("#states"), rail = $("#rail"), scale = $("#scale"), current = $("#now");
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), mix = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sum = (a) => a.reduce((x, y) => x + y, 0);
const put = (node, o) => { for (const k in o) node.setAttribute(k, o[k]); };
let H, G, sites, layer, day, dayTo, keys, table;

/* What the address asks for, read with care: an unknown word falls back to what the page opens with, and an unknown hospital chooses none. */
const solo = () => (SERVICES.includes(state.value.show) ? state.value.show : null), shown = () => (solo() ? [solo()] : SERVICES);
const mode = () => (state.value.from === "last" ? "last" : "first"), ORDERS = ["days", ...SERVICES, "year"];
const order = () => (ORDERS.includes(state.value.order) ? state.value.order : "days"), byYear = () => order() === "year", edge = () => (state.value.end === "low" ? "lo" : "hi");
/** The one service the row is in order of, if it is one. */
const by = () => (SERVICES.includes(order()) ? order() : byYear() ? null : solo());
const chosen = () => sites.find((v) => v.id === state.value.site) ?? null;
const wanted = () => clamp(Math.round(+state.value.day) || 0, 0, MAX);
/** On this day a service had ended, may have, or was still open. */
const stage = (l, d) => { const c = l.data[mode()]; return d >= c.hi ? "out" : d >= c.lo ? "may" : "open"; };

/* ---- the room: sizes that depend only on the space the page has ---- */
function measure() {
  const W = page.clientWidth, phone = W < 1180, small = W < 700, h0 = window.innerHeight, b = document.body;
  b.classList.toggle("phone", phone); b.classList.toggle("small", small); if (phone) { h1.classList.remove("slim"); b.classList.remove("low"); b.style.setProperty("--left", `${small ? 20 : 40}px`); } // the words are measured as they will stand: a list that opens turns the page
  if (phone) { // the words come first, then the whole drawing, then the table
    const beam = small ? 140 : 190, low = detail.hidden || !tale() ? 0 : tale().firstChild.offsetHeight + 10, tale0 = 56 + place.offsetHeight + (small ? 8 : 12), base = tale0 + low, keys = small ? (W < 420 ? 160 : 122) : 90, rows = small ? (W <= 400 ? 108 : 56) : 56, rail = base + keys + rows + 4;
    G = { W, phone, small, k: .62, beam, tale: tale0, place: 54, topY: base, states: base + keys, rail, chain: rail + 70, top: rail + 108, who: low && low - 10, x0: small ? 20 : 40, end: W - 20, px: (W - beam - (small ? 62 : 90)) / MAX, light: 20, glow: 54 };
  } else {
    const HH = Math.max(h0, 640), low = HH < 800, top = low ? 152 : 196, under = low ? 14 : 28, pitch = low ? 35 : 38, x0 = Math.round(Math.max(56, W * .055)), chain = W - (W < 1360 ? 222 : 246);
    G = { W, phone, small, k: 1, top, x0, x1: chain - 74, chain, HH, low, under, pitch, light: 46, glow: 80 };
  }
  b.classList.toggle("low", !!G.low);
  for (const [k, v] of Object.entries({ "--left": `${G.x0}px`, "--k-margin": `${G.x0}px`, "--wide": `${W - G.x0 * 2}px`, "--from": `${G.tale ?? 0}px`, "--who": `${G.who ?? 0}px` })) b.style.setProperty(k, v);
}
const tale = () => detail.querySelector(".tale"), facts = () => detail.querySelector(".facts");
/** A point in the drawing, from its place across and its days along. */
const at = (across, along) => (G.phone ? [G.beam + along, across] : [across, G.top + along]);

/* ---- where everything hangs ---- */
const GROUP = { inpatient: ["", "Beds ended before the notice", "Beds not in the record"], emergency: ["", "Emergency ended before the notice", "Emergency not in the record"], maternity: ["", "Births ended before the notice", "Births not in the record"] };
function plan() {
  measure(); const on = shown(), m = mode(), one = by(), e = edge(), other = e === "hi" ? "lo" : "hi"; for (const v of sites) for (const l of v.slots) l.on = on.includes(l.s);
  const pick = chosen(), now = sites.filter((v) => v.slots.some((l) => l.on) || v === pick), far = (v, f) => Math.max(-1, ...v.slots.filter((l) => l.on && l.data).map((l) => l.data[m][f]));
  const span = (a, b) => far(a, e) - far(b, e) || far(a, other) - far(b, other) || a.i - b.i, ends = now.filter((v) => far(v, "hi") >= 0).sort((a, b) => far(a, "hi") - far(b, "hi") || far(a, "lo") - far(b, "lo") || a.i - b.i); H.ends = [ends[0]?.id, ends.at(-1)?.id];
  for (const v of sites) { const l = one && v.slots.find((x) => x.s === one); v.group = !one ? 0 : l.data ? 0 : l.none ? 2 : 1; v.rank = l?.data?.[m]; }
  const single = (a, b) => a.group - b.group || (a.rank && b.rank ? a.rank[e] - b.rank[e] || a.rank[other] - b.rank[other] : b.closed.localeCompare(a.closed)) || a.i - b.i;
  now.sort(byYear() ? (a, b) => b.closed.localeCompare(a.closed) || span(a, b) : one ? single : span); H.order = now.map((v) => v.id); H.groups = [];
  for (const v of sites) { v.open = v === pick; v.to = { ...(v.at ?? { x: 0, up: 0, name: 0 }), open: 0, vis: 0 }; for (const l of v.slots) l.to = { ...(l.at ?? { x: 0, k: G.k, lo: 0, hi: 0 }), vis: 0, knot: 0, open: 0 }; }
  const hang = (v, l, x, k) => { const d = l.data?.[m]; l.to = { x, k, lo: d?.lo ?? 0, hi: d?.hi ?? 0, vis: 1, open: v.open ? 1 : 0, knot: m === "first" && l.data?.again ? l.data.again : 0 }; };
  (G.phone ? stack : string)(now, hang);
  room.setAttribute("viewBox", `0 0 ${G.W} ${G.tall}`); room.style.height = `${G.tall}px`; document.body.style.setProperty("--tall", `${G.tall}px`);
}
/** Marks that stand before the notice share the middle of their hospital, clear of its cords. */
const early = (v, hang, mid, k, hung) => { const ls = v.slots.filter((l) => l.on && l.rest), gap = (hung % 2 && ls.length > 1 ? 32 : 26) * k; ls.forEach((l, i) => hang(v, l, mid + (i - (ls.length - 1) / 2) * gap, k)); };
/** Turned: a row for each hospital, the chosen one opened to a line for its name and one for each service. */
function stack(now, hang) {
  const k = now.length < 9 || solo() ? .8 : G.k, line = 34, live = (v) => v.slots.filter((l) => l.on && l.data), wide = (l) => HALF[l.s] * 2 * k + 2, fit = (v) => sum(live(v).map(wide)), least = 40;
  const size = now.map((v) => (v.open ? 32 + v.slots.filter((l) => l.on).length * line + 10 : Math.max(least, fit(v) + 5))); let y = G.top, was = 0;
  now.forEach((v, i) => {
    if (v.group !== was) { was = v.group; H.groups.push({ text: GROUP[by()][was], x: G.x0, y: y + 28 }); y += 36; }
    const h = size[i]; v.row = [y, h]; v.to = { x: y + h / 2, open: v.open ? 1 : 0, vis: 1, up: 0, name: 0 };
    if (v.open) v.slots.filter((l) => l.on).forEach((l, j) => hang(v, l, y + 32 + line * (j + .5), .84));
    else { let p = y + h / 2 - fit(v) / 2; for (const l of live(v)) { const w = wide(l); hang(v, l, p + w / 2, k); p += w; } early(v, hang, y + h / 2, k, live(v).length); }
    y += h;
  });
  G.foot = y + 6; const below = detail.hidden ? 0 : facts().offsetHeight + 34; G.tall = Math.max(window.innerHeight, y + below + 76);
}
/** Wide: hospitals side by side. Names stand on one row where they fit, and on two where they do not. */
function string(now, hang) {
  const few = now.length < 9 || solo(), m = mode(), live = (v) => v.slots.filter((l) => l.on && l.data), alone = !!solo();
  // One length for a day in every order, so that the picture can be compared with itself.
  G.px = clamp((G.HH - G.top - G.under - (G.low ? 226 : 258)) / 73, 3, (G.HH - G.top - BRIM - 58) / MAX);
  // How wide each lamp's words are, once its hospital is open.
  const said = (l) => Math.max(textWidth(LABEL[l.s], 13, 600), l.data ? textWidth(span(l.data[m]), 22, 600) + 5 + textWidth(unit(l.data[m]), 13, 400) : textWidth(l.none ? "not in the record" : `ended ${l.gone}`, 13, 500)) + 10, gapOf = (l) => HALF[l.s] * 2 + 2;
  const air = 9, bigOf = (k) => (few ? 1.22 : Math.max(k, 1.08)), slot = (l, open, k) => (open ? said(l) : gapOf(l) * k);
  const halfOf = (v, k) => { const ls = v.open || alone ? v.slots.filter((l) => l.on) : live(v), rests = v.open || alone ? 0 : v.slots.filter((l) => l.on && l.rest).length; return Math.max(alone && ls[0]?.gone && !v.open ? textWidth(ls[0].gone, 13, 500) / 2 + 2 : 0, H.ends.includes(v.id) && !v.open && ls.length === 1 ? 27 : 10, rests > 1 ? 30 * k : rests * 13 * k, sum(ls.map((l) => slot(l, v.open, k))) / 2); };
  const part = (i) => (i && now[i - 1].group !== now[i].group ? 30 : 0), total = (k) => sum(now.map((v, i) => halfOf(v, k) * 2 + (i ? air : 0) + part(i)));
  let k = few ? 1.22 : 1; while (k > .66 && total(k) > G.x1 - G.x0) k -= .02; const bigK = bigOf(k); G.k = k; // smaller lamps before any that touch
  const cols = now.map((v) => { const ls = v.open || alone ? v.slots.filter((l) => l.on) : live(v); v.big = textWidth(v.title, 16, 600) <= 244 ? [v.title] : wrap(v.title, 160); return { v, ls, half: halfOf(v, k), name: Math.max(...(v.open ? v.big.map((t) => textWidth(t, 16, 600)) : v.tall.map((t) => textWidth(t, 13, 500)))) }; });
  // Hospitals stand closer or further apart, whichever leaves the words room at the foot of the page.
  const ways = alone ? [[40], [14], [27], [40, true], [62, true], [90, true]] : [[40]]; let best = null; for (const c of ways) { const cost = lay(...c); if (!best || cost < best.cost - 1) best = { c, cost }; } if (ways.length > 1) lay(...best.c);
  function lay(cap, tail) { // tail: what has no cord stands close, so that the long cords move out of the way
  H.groups = [];
  // Lamps come first: each group keeps clear of the next. The room left goes to the names that need it, then to everyone alike, but never so much that a few lamps drift apart.
  const bare = (i) => (tail && cols[i].v.group ? 0 : 1), wide = Math.max(1, sum(cols.map((_, i) => (i ? bare(i) : 0)))), x = []; cols.forEach((c, i) => x.push(i ? x[i - 1] + cols[i - 1].half + c.half + air + part(i) : G.x0 + c.half));
  const spare = G.x1 - (x.at(-1) ?? 0) - (cols.at(-1)?.half ?? 0), pairs = cols.slice(1).map((c, i) => { const p = cols[i], have = x[i + 1] - x[i]; return { have, want: Math.max(0, ((p.name + c.name) / 2 + 12) * (alone ? .55 : 1) - have) }; });
  const need = sum(pairs.map((p) => p.want)), give = Math.min(1, Math.max(0, spare) / (need || 1)), rest = clamp((spare - need * give) / wide, Math.min(0, spare / wide), cap);
  let here = x[0] ?? 0; const at0 = cols.map((c, i) => { if (i) here += pairs[i - 1].have + pairs[i - 1].want * give + (rest < 0 ? spare / (cols.length - 1) : rest * bare(i)); return here; });
  // A name stands over its lamps, or as near as its neighbors allow.
  const seat = (row) => { const o = []; row.forEach((c, i) => o.push(i ? o[i - 1] + (row[i - 1].name + c.name) / 2 + 12 : 0)); const pools = []; row.forEach((c, i) => { pools.push({ n: 1, w: c.v.open ? 4 : 1, y: at0[cols.indexOf(c)] - o[i] }); while (pools.length > 1 && pools.at(-2).y > pools.at(-1).y) { const b = pools.pop(), a = pools.pop(); pools.push({ n: a.n + b.n, w: a.w + b.w, y: (a.y * a.w + b.y * b.w) / (a.w + b.w) }); } }); const y = pools.flatMap((p) => Array(p.n).fill(p.y)), near = G.x0 - 8 + (row[0]?.name ?? 0) / 2, high = G.x1 + 16 - (o.at(-1) ?? 0) - (row.at(-1)?.name ?? 0) / 2; return row.map((c, i) => clamp(y[i], Math.min(near, high), Math.max(near, high)) + o[i] - at0[cols.indexOf(c)]); };
  H.raise = G.low ? 24 : 28; let nudge = seat(cols), up = cols.map(() => 0);
  if (nudge.some((d, i) => Math.abs(d) > cols[i].half * .6 + 12)) { let u = 0; up = cols.map((c) => (c.v.open ? (u = 0, 0) : u++ % 2 ? 0 : 1)); const rows = [0, 1].map((n) => { const row = cols.filter((c, i) => up[i] === n); return [row, seat(row)]; }); nudge = cols.map((c, i) => { const [row, d] = rows[up[i]]; return d[row.indexOf(c)]; }); }
  cols.forEach((c, i) => {
    c.v.to = { x: at0[i], name: nudge[i], open: c.v.open ? 1 : 0, vis: 1, up: up[i] }; let p = at0[i] - sum(c.ls.map((l) => slot(l, c.v.open, k))) / 2; for (const l of c.ls) { const w = slot(l, c.v.open, k); hang(c.v, l, Math.round(p + w / 2) + .5, c.v.open ? bigK : k); p += w; }
    if (!c.v.open && !alone) early(c.v, hang, at0[i], k, c.ls.length);
    if (c.v.group) { const a = at0[i] - c.half - 10, b = at0[i] + c.half + 10, g = H.groups.at(-1); if (c.v.group === cols[i - 1]?.v.group && g) { g.x = Math.min(g.x, a); g.end = Math.max(g.end, b); } else H.groups.push({ text: GROUP[by()][c.v.group], x: a, end: b, y: G.top - (G.low ? 93 : 105) }); }
  });
  // Its words begin where the group does, unless the group before or the edge needs the room.
  let free = 0; for (const [i, g] of H.groups.entries()) { const w = textWidth(g.text, 13, 600), next = H.groups[i + 1]; if (next) g.end = Math.min(g.end, next.x - 14); g.tx = Math.max(free, Math.min(g.x, G.x1 + 40 - w)); free = g.tx + w + 16; }
  return words2(cols, k, bigK);
  }
}
/** The words hang nowhere: they stand at the foot of the page wherever no lamp comes down, the answer first and the table to its right. */
function words2(cols, k, bigK) {
  const m = mode(), low = [], right = cols.map((c) => c.v.to.x + c.half); // how far down each lamp reaches, with its figure or its light
  for (const c of cols) for (const l of c.ls) if (l.data) { const K = c.v.open ? bigK : k, half = c.v.open ? Math.max(38, HALF[l.s] * K) : H.ends.includes(c.v.id) && c.ls.length === 1 ? 30 : HALF[l.s] * K + 4; low.push([l.to.x - half, l.to.x + half, G.top + l.data[m].hi * G.px + BRIM * K + (c.v.open ? (l.data[m].lo !== l.data[m].hi ? 66 : 50) : H.ends.includes(c.v.id) ? 32 : G.low ? 16 : 26)]); }
  const over = (a, b) => Math.max(G.top + 40, ...low.filter((r) => r[1] + 6 > a && r[0] - 10 < b).map((r) => r[2])), floor = G.HH - G.under, starts = [G.x0, ...right.map((a) => Math.round(a + 10))];
  const open = !!chosen(), forms = [["", G.low ? 400 : 420], ["slim", 300], ["slim", 280]]; let best = null;
  for (const [i, [name, w]] of forms.entries()) {
    detail.classList.toggle("slim", name === "slim"); h1.classList.toggle("slim", name === "slim"); detail.style.setProperty("--tale", `${w}px`); const head = h1.offsetHeight + place.offsetHeight + (G.low ? 12 : 22), hA = open ? tale().offsetHeight + head : head, W = open ? w : Math.max(h1.offsetWidth, place.offsetWidth), wB = open ? facts().offsetWidth : 0, hB = open ? facts().offsetHeight : 0;
    for (const a of starts) { if (a + W > G.x1 + 8) continue; const ya = over(a, a + W) + 8, y = Math.max(ya, floor - hA), late = Math.max(0, y + hA - floor), cost = late * 60 + i * 90 + (a - G.x0) * .35;
      if (!open) { if (!best || cost < best.cost) best = { cost, name, w, a, y, tall: y + hA }; continue; }
      for (const b of [a + W + 24, a + W + 48, ...starts]) { if (b < a + W + 24 || b + wB > G.x1 + 30) continue; const yb = over(b, b + wB) + 8, y2 = yb <= y + head && y + head + hB <= floor ? y + head : Math.max(yb, floor - hB), c2 = cost + Math.max(0, y2 + hB - floor) * 30 + (b - a - W) * .12; if (!best || c2 < best.cost) best = { cost: c2, name, w, a, y, b, y2, head, tall: Math.max(y + hA, y2 + hB) }; }
      { const Wt = Math.max(W, wB), yt = over(a, a + Wt) + 8, y2 = Math.max(yt + hA + 16, floor - hB), c2 = i * 90 + 420 + (a - G.x0) * .35 + Math.max(0, y2 + hB - floor) * 30; if (a + Wt <= G.x1 + 30 && (!best || c2 < best.cost)) best = { cost: c2, name, w, a, y: y2 - 16 - hA, b: a, y2, head, tall: y2 + hB }; } // one above the other, where there is no room side by side
    }
  }
  detail.classList.toggle("slim", best.name === "slim"); h1.classList.toggle("slim", best.name === "slim"); detail.style.setProperty("--tale", `${best.w}px`); G.box = best; G.tall = Math.max(G.HH, best.tall + G.under); return best.cost;
}
const wrap = (name, max) => name.split(" ").reduce((a, w) => { const t = a.length ? `${a.at(-1)} ${w}` : w; if (a.length && textWidth(t, 16, 600) <= max) a[a.length - 1] = t; else a.push(w); return a; }, []);

/* ---- the drawing, made once ---- */
function build() {
  layer = Object.fromEntries(["lights", "cords", "before", "marks", "names", "scale", "groups"].map((n) => [n, s("g", { class: n })]));
  const grab = s("g", { id: "grab", role: "slider", tabindex: 0, "aria-label": "Day after the notice", "aria-valuemin": 0, "aria-valuemax": MAX }, s("rect", { id: "band" }), s("rect", { id: "hold" }), s("g", { id: "pull" }, s("circle", { class: "halo", r: 14 }), s("path", { class: "ring", d: "M-7,0a7,7 0 1 0 14,0a7,7 0 1 0 -14,0Z" }), s("path", { class: "acorn", d: "M-2,7H2V11C7,13 8.5,18 7.5,24C6.6,29 3.4,32 0,32C-3.4,32 -6.6,29 -7.5,24C-8.5,18 -7,13 -2,11Z" })), s("text", { id: "unit" }, "Day"), s("text", { id: "count" }));
  room.append(s("defs", {}, s("linearGradient", { id: "light", x1: 0, x2: 0, y1: 0, y2: 1 }, s("stop", { offset: 0, class: "g0" }), s("stop", { offset: 1, class: "g1" })), s("clipPath", { id: "below" }, s("rect", { id: "floor" }))),
    s("g", { "clip-path": "url(#below)" }, layer.lights, s("line", { id: "line" })), s("line", { id: "ceiling" }), s("g", { "clip-path": "url(#below)" }, layer.cords), layer.before, layer.groups, layer.names, layer.marks);
  scale.append(s("line", { id: "post" }), s("line", { id: "drop" }), layer.scale, s("path", { id: "beads" }), s("path", { id: "tens" }), grab);
  layer.scale.append(H.ticks = s("path", { id: "ticks" }), ...(H.figures = [20, 40, 60, 80, 100].map((n) => s("text", { class: "tick", "data-n": n }, n))));
  for (const v of sites) {
    v.g = s("g", { class: "site", role: "button", "data-site": v.id }, v.hit = s("rect", { class: "hit" }), v.shut = s("text", { class: "nm" }), v.wide = s("text", { class: "nm big" }), v.words = s("g", { class: "words" }));
    v.marks = s("g", { class: "mark", "data-mark": v.id }); v.lone = s("text", { class: "num lone" }); v.marks.append(v.lone);
    const press = () => choose(v.open ? "none" : v.id); v.g.addEventListener("click", press);
    const over = (on) => { near(v, on); table?.point(on ? v.rows[0] : null); };
    v.g.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") over(true); }); v.g.addEventListener("pointerleave", () => over(false)); v.g.addEventListener("focus", () => over(v.g.matches(":focus-visible"))); v.g.addEventListener("blur", () => over(false));
    v.g.addEventListener("keydown", (e) => { const o = H.order, i = o.indexOf(v.id), to = { ArrowRight: o[i + 1], ArrowDown: o[i + 1], ArrowLeft: o[i - 1], ArrowUp: o[i - 1], Home: o[0], End: o.at(-1) }[e.key]; if (/^(Arrow|Home|End)/.test(e.key)) e.preventDefault(); if (to) { const t = sites.find((q) => q.id === to); for (const q of sites) q.g.setAttribute("tabindex", q === t ? 0 : -1); t.g.focus(); } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(); } });
    for (const l of v.slots) {
      l.tag = s("g", { class: "tag", "data-service": l.s }, l.name = s("text", { class: "service" }, LABEL[l.s]), l.num = s("text", { class: "num" }), l.date = s("text", { class: "date" }), l.doubt = s("text", { class: "doubt" })); v.marks.append(l.tag);
      if (l.rest) { layer.before.append(l.el = s("g", { class: l.none ? "lost" : "gone", "data-rest": l.s }, l.none ? corners(l.s) : shade(l.s))); continue; } // it had ended before the notice, or is not in the record, so it stands on the far side of the beam
      l.glow = s("path", { class: "beam", fill: "url(#light)" }); layer.lights.append(l.glow);
      l.el = s("g", { class: "hang" }, l.cord = s("line", { class: "cord" }), l.dots = s("path", { class: "dots" }), l.gonedots = s("path", { class: "dots past" }), l.knot = s("path", { class: "knot", d: "M-3.5,-3.5H3.5V3.5H-3.5Z" }), l.late = shade(l.s), l.shade = shade(l.s)); l.late.classList.add("late"); layer.cords.append(l.el);
      l.peek = s("text", { class: "peek" }); l.early = s("text", { class: "peek early" }); l.lo = s("text", { class: "end" }, "earliest"); l.hi = s("text", { class: "end" }, "latest"); v.marks.append(l.early, l.peek, l.lo, l.hi);
    }
    layer.names.append(v.g); layer.marks.append(v.marks);
  }
}
function near(v, on) { for (const n of [v.g, v.marks, ...v.slots.map((l) => l.el)]) n.classList.toggle("near", on); }
const lines = (node, list, x, y, lead) => node.replaceChildren(...list.map((t, i) => s("tspan", { x, y: y + i * lead }, t)));
const amount = (c) => [span(c), s("tspan", { class: "of", dx: 4 }, unit(c))];

/* ---- words that change with the choice, set once per change ---- */
const NOTICE = { last: "Last notice", first: "First public notice" };
function orderWord() {
  if (byYear()) return "Latest closing first"; const one = by() ? LABEL[by()].toLowerCase() : "last service to end"; return `Shortest warning first: ${one}, by ${edge() === "hi" ? "latest" : "earliest"} day`;
}
function letter() {
  const m = mode(), pick = chosen(), P = G.phone;
  for (const v of sites) {
    const ls = v.slots.filter((l) => l.on && l.data); v.same = new Set(ls.map((l) => l.data[m].word.lo)).size <= 1;
    v.g.setAttribute("aria-pressed", String(v.open)); for (const l of v.slots) l.el.classList.toggle("open", v.open); v.marks.classList.toggle("open", v.open); v.g.toggleAttribute("hidden", !v.to.vis); v.g.setAttribute("tabindex", (pick ? v.open : v.id === H.order[0]) ? 0 : -1);
    v.g.setAttribute("aria-label", `${v.title}. ${v.slots.filter((l) => l.on).map((l) => (l.none ? `${LABEL[l.s]} not in the record` : l.gone ? `${LABEL[l.s]} ended before the notice, ${l.gone}` : `${LABEL[l.s]} ${days(l.data[m])}, ${when(l.data[m].word, true)} to ${when(l.data.day, true)}`)).join(". ")}`);
    if (P) { lines(v.shut, G.small ? v.short : [v.title], G.x0, 5 - (G.small ? v.short.length - 1 : 0) * 8, 16); lines(v.wide, textWidth(v.title, 16, 600) > G.beam - G.x0 - 6 ? [`${v.name} ’${v.year.slice(2)}`] : [v.title], G.x0, 0, 20); if (!G.small && textWidth(v.title, 13, 500) > G.beam - G.x0 - 24) lines(v.shut, v.short, G.x0, 5 - (v.short.length - 1) * 8, 16); } else { lines(v.shut, v.tall, 0, -(v.tall.length - 1) * 16, 16); const big = v.big ?? [v.title]; lines(v.wide, big, 0, -(big.length - 1) * 20, 20); }
    v.words.replaceChildren(...(P ? v.slots.filter((l) => l.on).map((l) => s("text", { class: "service", "data-of": l.s }, LABEL[l.s])) : []));
    for (const l of v.slots) {
      if (l.rest) { l.num.textContent = ""; l.date.textContent = l.none ? "not in the record" : v.open ? `ended ${l.gone}` : l.gone; continue; }
      l.num.replaceChildren(...amount(l.data[m]));
      const { lo, hi } = l.data[m], split = !P && (hi - lo) * G.px > BRIM * G.k * 1.22 + 22; l.early.textContent = split ? lo : ""; l.peek.textContent = split ? hi : span(l.data[m]); l.split = split; // a figure for each end, where each end has its own lamp
    }
    // Lamps that hang level share one figure, beside them and not under any one of them.
    v.level = ls.length > 1 && new Set(ls.map((l) => days(l.data[m]))).size === 1; const most = ls.slice().sort((a, b) => b.data[m].hi - a.data[m].hi)[0]; v.lone.replaceChildren(...(H.ends.includes(v.id) && ls.length ? amount(most.data[m]) : [])); v.marks.classList.toggle("level", v.level); v.marks.classList.toggle("end", !!v.lone.textContent);
    if (v.open) for (const q of sites) if (q !== v) { layer.names.insertBefore(q.g, v.g); layer.marks.insertBefore(q.marks, v.marks); for (const l of v.slots) if (!l.rest) layer.cords.append(l.el); }
  }
  const f = $("#from"); f.textContent = NOTICE[m]; f.setAttribute("aria-label", `Days counted from the ${m === "last" ? "last notice" : "first public notice"} at all ${sites.length} hospitals. Count from the ${m === "last" ? "first public notice" : "last notice"}`); $("#since span").textContent = `at all ${sites.length} hospitals`;
  const o = $("#order"); o.textContent = orderWord(); o.setAttribute("aria-label", `Order: ${orderWord()}. Change it`);
  layer.groups.replaceChildren(...H.groups.flatMap((g) => [s("text", { class: "group", x: g.tx ?? g.x, y: g.y }, g.text), P ? null : s("path", { class: "brace", d: `M${g.x.toFixed(1)},${g.y + 11}v-5H${g.end.toFixed(1)}v5` })].filter(Boolean)));
  turn(room, P); $("#grab").setAttribute("aria-orientation", P ? "horizontal" : "vertical"); frameOnce(); tally(true); acts.changed(!state.isDefault());
}
/** The still parts of the room. Turned, the handle, its counts and its scale stand on a rail that stays in sight while the rows go by. */
function frameOnce() {
  const P = G.phone, { px, chain } = G; put($("#floor"), P ? { x: G.beam, y: 0, width: Math.max(0, G.W - G.beam), height: G.tall } : { x: 0, y: G.top, width: G.W, height: G.tall });
  put($("#ceiling"), P ? { x1: G.beam - 1.5, x2: G.beam - 1.5, y1: chain - 14, y2: G.foot } : { x1: 0, x2: G.W, y1: G.top - 1.5, y2: G.top - 1.5 });
  let d = ""; for (let i = 10; i <= MAX; i += 10) { const n = i % 20 ? 4 : 8; d += P ? `M${(G.beam + i * px).toFixed(1)},${chain + 6}v${n}` : `M${chain - 6},${(G.top + i * px).toFixed(1)}h-${n}`; } H.ticks.setAttribute("d", d);
  for (const t of H.figures) { const i = +t.dataset.n; put(t, P ? { x: G.beam + i * px, y: chain + 27 } : { x: chain - 19, y: G.top + i * px + 4.5 }); }
  put(scale, { viewBox: P ? `0 ${G.rail} ${G.W} ${G.top - G.rail}` : `0 0 ${G.W} ${G.tall}` }); scale.style.height = P ? "100%" : `${G.tall}px`; Object.assign(rail.style, P ? { top: `${Math.round(G.rail)}px`, height: `${Math.round(G.foot - G.rail)}px` } : { top: "", height: "" });
  if (P) put($("#post"), { x1: G.beam - 1.5, x2: G.beam - 1.5, y1: chain - 14, y2: G.top + 1 });
  const move = (n, x, y) => { n.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; };
  const tops = { "#top": G.topY, "#states": G.states, "#place": G.place }; for (const n in tops) $(n).style.top = P ? `${Math.round(tops[n])}px` : "";
  const [a, b] = [tale(), facts()]; if (P) { for (const n of [h1, $("#since"), place, a, b]) if (n) n.style.transform = ""; h1.classList.remove("slim"); detail.classList.remove("slim"); if (b) b.style.top = `${Math.round(G.foot + 22 - G.tale)}px`; }
  else { const { a: x, y, b: x2, y2, head } = G.box; move(h1, x, y); if (a) { b.style.top = ""; move(a, x, y + head); move(b, x2, y2); } move($("#since"), chain + 18, G.top - 62); move(place, x, y + h1.offsetHeight + (G.low ? 2 : 6)); }
}
/** How many services had ended by the day of the line, may have, or were still open. The five kinds add up to every service drawn. */
function warningRows() {
  const v = chosen(), m = mode(), select = $("#hospital");
  if (!select.options.length) {
    select.append(h("option", { value: "none" }, "Choose a hospital"),
      ...sites.map(x => h("option", { value: x.id }, x.full)));
    select.onchange = () => choose(select.value);
  }
  select.value = v?.id ?? "none";
  const warning = $("#warning");
  if (!v) return warning.replaceChildren();
  const header = ["Service", "First notice", "Last notice", "Last day"];
  const row = l => {
    const cell = k => h("td", { class: k === m ? "active" : "" },
      when(l.data[k].word, true), h("span", {}, days(l.data[k])));
    return h("tr", {}, h("th", { scope: "row" }, l.s === "inpatient" ? "Inpatient" : LABEL[l.s]),
      l.data ? [cell("first"), cell("last"), h("td", {}, when(l.data.day, true))] :
        h("td", { colspan: 3 }, l.none ? "No record" : `Ended before notice · ${l.gone}`));
  };
  warning.replaceChildren(h("table", { "aria-label": "Notice dates and days until service ended" },
    h("thead", {}, h("tr", {}, header.map(t => h("th", { scope: "col" }, t)))),
    h("tbody", {}, v.slots.filter(l => l.on).map(row))));
}

function tally(all) {
  const ls = sites.flatMap((v) => v.slots.filter((l) => l.on && v.to.vis)), n = { open: 0, may: 0, out: 0 }; for (const l of ls) if (l.data) n[stage(l, dayTo)]++;
  const gone = ls.filter((l) => l.rest && !l.none).length, lost = ls.filter((l) => l.none).length, one = solo(); H.n = { ...n, gone, lost, all: ls.length }; const rows = [["open", n.open, "still open that day"], ["may", n.may, "may have ended"], ["out", n.out, "ended"], ...(gone ? [["gone", gone, "ended before notice"]] : []), ...(lost ? [["lost", lost, "not in the record"]] : [])];
  if (all) { const shown = rows.map(([k, , t]) => h("li", { "data-state": k }, sign(k, one ?? (k === "lost" ? null : "inpatient")), h("b", {}), h("span", {}, G.small && k === "open" ? "still open" : t))), apart = G.phone ? 3 : 0; current.replaceChildren(...shown.slice(0, apart)); states.replaceChildren(h("li", { class: "unit" }, one ? `${LABEL[one]} at ${ls.length} hospitals` : `${ls.length} possible pairs`), ...shown.slice(apart), ...(mode() === "first" ? [h("li", { "data-state": "knot" }, sign("knot"), h("b", {}), h("span", {}, "last notice"))] : [])); } for (const [k, c] of rows) page.querySelector(`[data-state=${k}] b`).textContent = c;
  if (all) warningRows();
  $("#combinations").textContent = `Day ${dayTo} after the ${mode() === "first" ? "first public" : "last"} notice · ${ls.length} possible hospital-service combinations across ${sites.length} hospitals. ${n.open} still open, ${n.may} uncertain, ${n.out} ended, ${gone} ended before notice and ${lost} without a record.`;
  put($("#grab"), { "aria-valuenow": dayTo, "aria-valuetext": `Day ${dayTo}: ${tell()}` });
}
const tell = () => `${H.n.out} services ended, ${H.n.may} may have ended, ${H.n.open} still open`;

/* ---- one frame ---- */
let words = 1; // names and figures step aside in the middle of a journey, so none is read through another
function paint() {
  const { px, phone: P } = G, reach = day * px, alone = !!solo();
  for (const v of sites) {
    const a = v.at, o = clamp(a.open * 2 - 1, 0, 1), f = clamp(1 - a.open * 2, 0, 1), still = v.open ? o * Math.max(words, .0) : words, xs = []; let deep = 0;
    for (const l of v.slots) {
      const c = l.at, k = c.k, hide = c.vis < .004; l.el.style.display = l.tag.style.display = hide ? "none" : ""; if (l.data) for (const n of [l.glow, l.early, l.peek, l.lo, l.hi]) n.style.display = hide ? "none" : ""; if (hide) continue;
      if (l.to.vis) xs.push(c.x - HALF[l.s] * k, c.x + HALF[l.s] * k);
      if (l.rest) {
        const g = Math.min(k, P ? .62 : 1) * .74, [x, y] = at(c.x, -BRIM * g - 3); l.el.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) ${P ? "rotate(-90) " : ""}scale(${g.toFixed(3)})`); l.el.style.opacity = c.vis * (P && v.open ? 1 - o : 1);
        const year = alone && !l.none && !v.open ? words : o * words; if (P) { put(l.date, { x: G.beam + 9, y: c.x + 5 }); l.name.style.opacity = 0; } else { put(l.name, { x: c.x, y: G.top + 20 }); put(l.date, { x: c.x, y: G.top + (v.open ? 38 : 20) }); l.name.style.opacity = o * c.vis * words; } l.date.style.opacity = year * c.vis; continue;
      }
      const len = c.hi * px, a0 = c.lo * px, sway = Math.atan(clamp((l.lag - c.x) / Math.max(90, len + BRIM * k), -.24, .24)) * (P ? .5 : 1), wound = (1 - c.vis) * (len + (BRIM + 4) * k), [ox, oy] = at(c.x, -wound);
      const tf = `translate(${ox.toFixed(2)} ${oy.toFixed(2)}) rotate(${((P ? -90 : 0) - sway * 57.2958).toFixed(3)})`; l.el.setAttribute("transform", tf);
      const wide = c.hi - c.lo > .02, out = day >= c.hi - .001, may = !out && wide && day >= c.lo - .001, gap = len - a0;
      l.cord.setAttribute("y2", a0.toFixed(2)); l.shade.setAttribute("transform", `translate(0 ${a0.toFixed(2)}) scale(${k.toFixed(3)})`); l.late.style.display = wide ? "" : "none";
      if (wide) { // the first day it may have been, the last, and a bead for each between
        l.late.setAttribute("transform", `translate(0 ${len.toFixed(2)}) scale(${k.toFixed(3)})`); l.late.classList.toggle("lip", gap < BRIM * k * .9);
        let d = "", e = ""; const r = P ? .8 : 1.15, n = Math.round(l.to.hi - l.to.lo), y0 = a0 + (BRIM + 3) * k; for (let i = 1; i < n; i++) { const y = a0 + gap * i / n; if (y < y0 || y > len - 2) continue; const dot = `M${-r},${y.toFixed(1)}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`; if (y <= reach) e += dot; else d += dot; } l.dots.setAttribute("d", d); l.gonedots.setAttribute("d", e);
      } else if (l.dots.hasAttribute("d")) { l.dots.removeAttribute("d"); l.gonedots.removeAttribute("d"); }
      l.knot.style.display = c.knot > .3 && c.knot < c.lo + .5 ? "" : "none"; l.knot.setAttribute("transform", `translate(0 ${(c.knot * px).toFixed(2)}) rotate(45) scale(${P ? .8 : 1})`);
      const long = mix(G.light, G.glow, c.open); l.glow.setAttribute("d", light(l.s, long)); l.glow.setAttribute("transform", `${tf} translate(0 ${len.toFixed(2)}) scale(${k.toFixed(3)})`); l.glow.style.opacity = c.vis * (out ? 0 : wide ? .55 : 1);
      l.early.classList.toggle("out", out || may); for (const e of [l.el, l.tag, l.peek]) { e.classList.toggle("out", out); e.classList.toggle("may", may); } l.el.classList.toggle("wide", wide); l.doubt.textContent = may ? `uncertain at day ${Math.round(day)}` : "";
      deep = Math.max(deep, len + BRIM * k + (P ? 0 : 26));
      const end = len + BRIM * k, swung = Math.sin(sway) * end, show = c.vis * o * words, full = P && show > 0 && G.beam + end + 15 + textWidth(span(l.data[mode()]), G.small ? 16 : 22, 600) + textWidth(unit(l.data[mode()]), 13, 400) > G.W, tight = P && may && G.beam + end + 134 > G.W;
      if (P) { const x = full ? G.beam + a0 - 10 : G.beam + end + 9; l.num.classList.toggle("back", full); l.doubt.classList.toggle("back", tight); put(l.num, { x, y: c.x + (may && !tight ? -2 : 6) }); put(l.doubt, tight ? { x: G.W - 6, y: c.x - 16 } : { x, y: c.x + 13 }); /* beside the figure, or over the lamps where the page ends */ l.name.style.opacity = 0; put(l.peek, { x: G.beam + end + 6, y: c.x + 5 }); }
      else { const x = (c.x + swung).toFixed(2), y = G.top + end; put(l.name, { x, y: (y + 17).toFixed(2) }); put(l.num, { x, y: (y + 40).toFixed(2) }); put(l.doubt, { x, y: (y + 58).toFixed(2) }); put(l.peek, { x, y: (y + 18).toFixed(2) }); put(l.early, { x, y: (G.top + a0 + BRIM * k + 18).toFixed(2) }); l.name.style.opacity = show; const side = c.x + HALF[l.s] * k + 5; put(l.lo, { x: side, y: (G.top + a0 + BRIM * k * .72).toFixed(2) }); put(l.hi, { x: side, y: (G.top + len + BRIM * k * .72).toFixed(2) }); }
      l.num.style.opacity = l.doubt.style.opacity = show; l.lo.style.opacity = l.hi.style.opacity = !P && l.split ? show : 0; for (const n of [l.peek, l.early]) n.style.setProperty("--w", c.vis * f * words);
    }
    const vis = a.vis > .5 ? "" : "none"; v.g.style.display = vis; v.marks.style.display = vis; if (vis) continue;
    v.shut.style.opacity = f * still; v.wide.style.opacity = o * (v.open ? 1 : words); v.words.style.opacity = o * words;
    const live = v.slots.filter((l) => l.on && l.data), flat = v.level, seat = (t) => v.slots.find((l) => l.s === t.dataset.of).at.x;
    if (P) {
      const first = v.slots.filter((l) => l.on)[0], top = v.open && first ? first.at.x - 32 : a.x; v.shut.setAttribute("transform", `translate(0 ${a.x.toFixed(2)})`); v.wide.setAttribute("transform", `translate(0 ${(top + 8).toFixed(2)})`);
      [...v.words.children].forEach((t) => put(t, { x: G.beam - 12, y: seat(t) + 5 }));
      put(v.hit, { x: 0, y: mix(a.x - 20, v.row?.[0] ?? 0, a.open), width: G.W, height: Math.max(40, v.row?.[1] ?? 40) }); if (live.length && v.lone.textContent) { const e = live.reduce((p, q) => (q.at.hi > p.at.hi ? q : p)); const lx = G.beam + e.at.hi * px + BRIM * e.at.k + 6, full = lx + 62 > G.W; v.lone.classList.toggle("back", full); put(v.lone, { x: full ? G.beam + e.at.lo * px - 8 : lx, y: full ? a.x - 6 : (flat ? a.x : e.at.x) + 6 }); }
    } else {
      const base = G.top - H.raise; v.shut.setAttribute("transform", `translate(${(a.x + a.name).toFixed(2)} ${(base - a.up * G.pitch).toFixed(2)})`); v.wide.setAttribute("transform", `translate(${(a.x + a.name).toFixed(2)} ${base})`);
      const l0 = Math.min(a.x - 12, ...xs) - 3, l1 = Math.max(a.x + 12, ...xs) + 3; put(v.hit, { x: l0, y: G.top - 40, width: l1 - l0, height: deep + 40 });
      if (live.length && v.lone.textContent) { const e = live.reduce((p, q) => (q.at.hi > p.at.hi ? q : p)), y = G.top + e.at.hi * px + BRIM * e.at.k; put(v.lone, { x: flat ? a.x : e.at.x, y: y + 24 }); }
    }
    v.lone.style.opacity = f * words; v.lone.classList.toggle("out", !live.some((l) => day < l.at.hi - .001));
  }
  layer.groups.style.opacity = words; drawPull(reach);
}
/** The chain is the scale: a bead for every day, a larger one for every ten, a figure for every twenty. */
function drawPull(reach) {
  const { px, phone: P, chain } = G, [hx, hy] = P ? [G.beam + reach, chain] : [chain, G.top + reach], r = P ? .7 : 1.4, big = P ? 1.9 : 2.7;
  const dot = (i, q) => { const [x, y] = P ? [G.beam + i * px, chain] : [chain, G.top + i * px]; return `M${(x - q).toFixed(2)},${y.toFixed(2)}a${q},${q} 0 1 0 ${2 * q},0a${q},${q} 0 1 0 ${-2 * q},0Z`; };
  let b = "", t = ""; for (let i = 1; i * px < reach - 8; i++) { if (i % 10) b += dot(i, r); else t += dot(i, big); }
  $("#beads").setAttribute("d", b); const stem = Math.max(0, reach - 7).toFixed(2); $("#tens").setAttribute("d", `${t}${P ? `M${G.beam},${chain - .4}h${stem}v.8h-${stem}Z` : `M${chain - .4},${G.top}h.8v${stem}h-.8Z`}`);
  $("#pull").setAttribute("transform", `translate(${hx.toFixed(2)} ${hy.toFixed(2)})${P ? " rotate(-90) scale(.9)" : ""}`);
  for (const f of H.figures) f.style.opacity = !P && Math.abs(+f.dataset.n - day) * px < 12 ? 0 : 1;
  if (P) { put($("#line"), { x1: hx, x2: hx, y1: G.top, y2: G.foot }); put($("#drop"), { x1: hx, x2: hx, y1: chain + 7, y2: G.top + 1 }); $("#line").style.display = ""; } else { $("#line").style.display = reach < 2 ? "none" : ""; put($("#line"), { x1: 0, x2: chain - 7, y1: hy, y2: hy }); }
  const c = $("#count"), u = $("#unit"), n = Math.round(day), w0 = textWidth("Day", 22, 600) + 3; c.textContent = n;
  if (P) { const all = w0 + textWidth(String(n), 22, 600), x = clamp(hx - all / 2, G.beam + 4, G.W - 16 - all); put(u, { x, y: chain - 18 }); put(c, { x: x + w0, y: chain - 18 }); put($("#hold"), { x: hx - 22, y: chain - 42, width: 60, height: 62 }); put($("#band"), { x: G.beam, y: chain - 24, width: Math.max(0, G.W - G.beam), height: 44 }); states.style.transform = ""; }
  else { const y = clamp(hy, G.top + 16, G.HH - (G.low ? 262 : 300)); put(u, { x: chain + 18, y: y + 8 }); put(c, { x: chain + 18 + w0, y: y + 8 }); states.style.transform = `translate(${chain + 18}px, ${Math.round(y + 14)}px)`; put($("#hold"), { x: chain - 22, y: hy - 22, width: G.W - chain + 18, height: 58 }); put($("#band"), { x: 0, y: hy - 7, width: chain, height: 14 }); }
}

/* ---- motion: everything travels together, and a lamp swings a little behind its cord ---- */
let run = null, frame = 0, before = 0;
const every = () => sites.flatMap((v) => [v, ...v.slots]);
function go(ms, cross) {
  if (calm.matches) ms = 0;
  for (const n of every()) { n.at ??= { ...n.to }; if (n.at.vis < .004 && n.to.vis) { n.at.x = n.to.x; if (n.slot) { n.at.k = n.to.k; n.at.lo = n.to.lo; n.at.hi = n.to.hi; n.lag = n.to.x; } } n.was = { ...n.at }; if (n.slot) { n.lag ??= n.at.x; n.v ??= 0; } }
  run = { t0: performance.now(), ms, day: day ?? dayTo, cross, from: words }; if (!ms) { settle(); return; } wake();
}
function settle() { run = null; words = 1; day = dayTo; for (const n of every()) { n.at = { ...n.to }; if (n.slot) { n.lag = n.at.x; n.v = 0; } } paint(); }
function wake() { if (!frame) { before = performance.now(); frame = requestAnimationFrame(tick); } }
function tick(now) {
  frame = 0; H.busy = false; const dt = Math.min(.034, Math.max(0, (now - before) / 1000)); before = now;
  if (run) {
    const p = clamp((now - run.t0) / run.ms, 0, 1), e = ease(p); for (const n of every()) for (const f in n.to) n.at[f] = mix(n.was[f] ?? n.to[f], n.to[f], e);
    if (!drag) day = mix(run.day, dayTo, e); words = run.cross ? Math.max(run.from * clamp(1 - p / .22, 0, 1), clamp((p - .78) / .22, 0, 1)) : 1; if (p === 1) { run = null; words = 1; day = dayTo; } else H.busy = true;
  }
  for (const v of sites) for (const l of v.slots) for (let i = 0; i < 2; i++) { const d = l.lag - l.at.x, w = 20 - Math.min(5, l.at.hi / 20); l.v -= (w * w * d + w * .95 * l.v) * dt / 2; l.lag += l.v * dt / 2; if (Math.abs(d) < .15 && Math.abs(l.v) < 3) { l.lag = l.at.x; l.v = 0; } else H.busy = true; }
  paint(); if (H.busy) wake2();
}
const wake2 = () => { if (!frame) frame = requestAnimationFrame(tick); };

/* ---- choices ---- */
let last = null, told = null;
const tellDetail = () => { const v = chosen(), k = v?.id ?? ""; if (k !== told) { told = k; if (sheetOpen()) closeSheet(); if (v) fill(detail, v, () => state.set({ near: !state.value.near })); else detail.replaceChildren(); detail.hidden = !v; } };
function render() {
  const now = structuredClone(state.value), changed = last && Object.keys(now).filter((k) => String(now[k]) !== String(last[k])); last = now; if (changed && !changed.length) return;
  const quiet = changed?.every((k) => k === "list" || k === "near"), only = changed?.length === 1 && changed[0] === "day", was = H.order.join(); dayTo = wanted(); tellDetail();
  if (!only && !quiet) { plan(); letter(); } else { tally(); acts.changed(!state.isDefault()); }
  if (keys.value !== solo()) keys.set(solo()); if (!quiet && !drag) rows(changed); if (table.isOpen !== state.value.list) state.value.list ? table.open(acts.list, { quiet: true }) : table.close(); beside(); if (quiet) return;
  if (drag) { day = dayTo; wake(); return; }
  go(only ? 260 : MOVE, !only && (was !== H.order.join() || (changed ?? []).some((c) => c !== "site") || G.phone));
}
/** Births elsewhere: a sheet that the address can open. */
function beside() {
  const b = $("#near"), open = b && sheetOpen(b); if (!b) { if (state.value.near) state.set({ near: false }, { replace: true }); return; }
  if (state.value.near && !open) openSheet(b, elsewhere(chosen()), { keys: false, focus: undefined, onclose: () => { if (state.value.near) state.set({ near: false }, { replace: true }); } }); else if (!state.value.near && open) closeSheet(true);
}
function choose(id) { if (id === state.value.site) return; state.set({ site: id, near: false }); announce(sites.find((q) => q.id === id) ? sentence(chosen()).text : "No hospital chosen"); }
let drag = null, keyed = 0;
function handle() {
  const g = $("#grab"), along = (e) => { const r = room.getBoundingClientRect(); return G.phone ? e.clientX - r.left - G.beam : e.clientY - r.top - G.top; }, move = (e) => { const d = clamp(Math.round((along(e) - drag.off) / G.px), 0, MAX); if (d === wanted()) return; state.set({ day: String(d) }, { replace: drag.pushed }); drag.pushed = true; };
  g.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); g.focus({ preventScroll: true }); g.setPointerCapture(e.pointerId); const off = along(e) - day * G.px; g.classList.add("held"); drag = { off, pushed: false }; if (G.phone && (off < -24 || off > 44)) { drag.off = 0; move(e); } });
  g.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false }); // the page must not scroll away from the hand
  g.addEventListener("pointermove", (e) => { if (drag) move(e); });
  const end = () => { if (!drag) return; const moved = drag.pushed; drag = null; g.classList.remove("held"); if (moved) rows(), announce(`Day ${wanted()}: ${tell()}`); };
  for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) g.addEventListener(n, end);
  g.addEventListener("keydown", (e) => { const n = { ArrowDown: G.phone ? -1 : 1, ArrowRight: 1, ArrowUp: G.phone ? 1 : -1, ArrowLeft: -1, PageDown: G.phone ? -10 : 10, PageUp: G.phone ? 10 : -10, Home: -MAX, End: MAX }[e.key]; if (!n) return; e.preventDefault(); const d = clamp(wanted() + n, 0, MAX); if (d === wanted()) return; const again = performance.now() - keyed < 900; keyed = performance.now(); state.set({ day: String(d) }, { replace: again }); });
}
/** What the row is in order of, and which end of a range counts. */
function orders() {
  const row = (text, on, run) => h("button", { type: "button", class: "k-row", "aria-pressed": String(on), onclick: () => { closeSheet(true); run(); announce(orderWord()); } }, text), one = order();
  return h("div", { role: "dialog", "aria-label": "Order", class: "orders" }, h("h3", {}, "Shortest warning first"), row("Last service to end", one === "days", () => state.set({ order: "days" })), ...["maternity", "emergency", "inpatient"].map((k) => row(LABEL[k], one === k, () => state.set({ order: k }))),
    h("h3", {}, "A range counts as its"), row("Latest possible day", edge() === "hi", () => state.set({ end: "high" })), row("Earliest possible day", edge() === "lo", () => state.set({ end: "low" })), h("h3", {}, "By date"), row("Latest closing first", byYear(), () => state.set({ order: "year" })));
}

/* ---- the list: the same lamps, and the closings the drawing cannot place ---- */
const BEFORE = gap("na", "earlier"), LOST = gap("unreported", "no record"), NODATE = gap("unreported", "undated");
const dates = (w) => (w ? (w.lo === w.hi ? w.lo : { low: w.lo, high: w.hi }) : null), pair = (c) => range(c.lo, c.hi);
const at30 = (r) => (r.l?.data ? { open: "still open", may: "may have ended", out: "ended" }[stage(r.l, dayTo)] : r.gap);
const columns = () => [
  { id: "name", head: "Service and hospital", value: (r) => r.name },
  { id: "drawn", head: "As drawn", value: (r) => (r.v ? H.order.indexOf(r.v.id) + 1 : NODATE), order: [orderWord().replace(/^./, (c) => c.toLowerCase()), "last hospital first"], first: "up", record: true, means: "the hospital’s place in the drawing, counted from the left or the top, in the order named above" },
  // The notice the drawing counts from comes first, so it is the one a narrow list shows.
  ...((a, b) => (mode() === "last" ? [b, a] : [a, b]))(
    { id: "first", head: "From first notice", unit: "days", value: (r) => (r.l?.data ? pair(r.l.data.first) : r.gap), order: ["shortest first", "longest first"], first: "up", means: "days from the first public notice on record that named the service or the whole hospital to the service’s last day" },
    { id: "last", head: "From last notice", unit: "days", value: (r) => (r.l?.data ? pair(r.l.data.last) : r.gap), order: ["shortest first", "longest first"], first: "up", means: "days from the last public notice that named the service or the whole hospital to the service’s last day; two figures where a date is uncertain" }),
  { id: "day", head: "Last day", unit: "date", value: (r) => (r.day ? dates(r.day) : LOST), show: (_, r) => r.dayText, means: "the service’s last day, or the earliest and latest day it can have been" },
  { id: "at", head: "On the line’s day", value: at30, record: true, means: `whether the service had ended on day ${dayTo}, counted from the ${mode() === "last" ? "last" : "first public"} notice` }, { id: "lastOn", head: "Last notice", unit: "date", value: (r) => dates(r.l?.data?.last.word) ?? r.gap, show: (_, r) => when(r.l.data.last.word, true), record: true }, { id: "firstOn", head: "First public notice", unit: "date", value: (r) => dates(r.l?.data?.first.word) ?? r.gap, show: (_, r) => when(r.l.data.first.word, true), record: true }];
const extra = [{ id: "hospital", head: "Hospital", value: (r) => r.hospital }, { id: "service", head: "Service", value: (r) => r.service }, { id: "why", head: "Why the day is uncertain", value: (r) => r.why || gap("na", "not uncertain") }, { id: "owner", head: "Owner or operator then", value: (r) => r.v?.ran.name ?? LOST }, { id: "url", head: "Sources", value: (r) => r.links.map((x) => x.url).join(" ") || LOST }];
function records(undated) {
  const all = sites.flatMap((v) => v.slots.map((l) => ({ id: `${v.id}/${l.s}`, v, l, s: l.s, name: `${v.name} ${LABEL[l.s].toLowerCase()}, ${v.year}`, hospital: v.full, service: LABEL[l.s], gap: l.none ? LOST : BEFORE, day: l.data ? l.data.day : l.none ? null : l, dayText: l.data ? when(l.data.day, true) : l.gone, why: l.data?.why?.map((x) => (typeof x === "string" ? x : x.textContent)).join("") ?? "", links: [...new Map((l.data ? [...l.data.first.from, ...l.data.last.from, ...l.data.end] : l.end ?? []).map((x) => [x.url, x])).values()] })));
  for (const v of sites) v.rows = all.filter((r) => r.v === v).map((r) => r.id);
  return [...all, ...undated.map((x) => ({ id: x.id, name: `${x.name}, ${x.year}`, hospital: x.name, service: "Whole hospital", gap: NODATE, day: x, dayText: x.text, why: "", links: x.end }))];
}
const mark = (r) => (r.l?.none || !r.l ? s("svg", { width: 16, height: 16, viewBox: "-13 0 26 26" }, corners(r.s)) : s("svg", { width: 16, height: 16, viewBox: "-17 -1 34 27", class: "tiny" }, s("g", { class: r.l.rest ? "gone" : stage(r.l, dayTo) === "out" ? "out" : r.l.data[mode()].lo !== r.l.data[mode()].hi ? "wide" : "" }, shade(r.s))));
let picked = null;
function rows(changed) {
  const one = solo(), all = H.records, v = chosen(), mine = v?.rows.filter((id) => !one || id.endsWith(one)) ?? [], open = mine.includes(picked) ? picked : mine.find((id) => id.endsWith("maternity") && !v.slots.find((l) => id.endsWith(l.s)).none) ?? mine[0], ids = [...mine.filter((x) => x !== open), open].filter(Boolean);
  if (changed?.length === 1 && changed[0] === "site") table.choose(ids); else { const col0 = [H.order, order(), edge(), mode(), one].join(), moved = col0 !== H.listed; H.listed = col0; table.set({ ...(moved ? { columns: columns(), sort: ["drawn", "up"] } : {}), rows: one ? all.filter((r) => r.s === one) : all, total: all.length, only: one ? { says: LABEL[one].toLowerCase(), clear: () => state.set({ show: "" }) } : null, chosen: ids }); }
}
const save = () => download({ file: "days-of-warning", what: "Days between the notice that a hospital would close and the last day of each service, Philadelphia region and Trenton", rows: table.rows, columns: [...columns(), ...extra], shown: table.says,
  choices: { Hospital: chosen()?.title ?? "none chosen", "Counted from": mode() === "last" ? "last notice" : "first public notice", "Day of the line": dayTo, Services: solo() ? LABEL[solo()] : "beds, emergency and births", Order: orderWord() }, dates: "Closings 1988 to 2025; each date is in its row", definitions: ["Lowest and highest are the earliest and latest the days can have been", "Earlier: the service had stopped before the closing was announced, on the day under Last day", "No record: the record does not say whether the hospital offered the service or when it ended", "Undated: the closing is on record without a dated notice"], source: ["The Valley Desk, hospital history, reviewed through December 13, 2026", commons("?view=history")] });

/* ---- the corner ---- */
let acts;
/** To cite: what the chosen hospital's table says, then what the line says of all of them. */
function cite() {
  const v = chosen(), one = solo(), c = H.n, all = one ? `${LABEL[one].toLowerCase()} at ${c.all} hospitals` : `${c.all} possible hospital-service combinations (beds, emergency and births) at ${sites.length} hospitals`;
  return [v && quote(v), `Of ${all} with dated closing notices, Philadelphia region and Trenton, ${H.years}, on day ${dayTo} after the ${mode() === "last" ? "last" : "first public"} notice ${c.out} had ended, ${c.may} may have ended and ${c.open} ${c.open === 1 ? "was" : "were"} still open; ${c.gone} had ended before the notice and ${c.lost} ${c.lost === 1 ? "is" : "are"} not in the record.`, `${H.undated.length} closings without a dated notice are left out. The Valley Desk, hospital history, reviewed through December 13, 2026.`];
}
const source = () => { const v = chosen(); return { cite: cite(),
  from: [link("The Valley Desk’s hospital history", commons("?view=history")), "Reviewed through December 13, 2026", v && h("b", {}, v.title), v && links(v.sources.map((x) => [x.title, x.url, x.publisher.replace(/ \(.*\)$/, "")]))],
  counted: ["Days from a dated public notice, naming the service or the whole hospital, to the service’s last day", "Births by hospital and year are from the Pennsylvania and New Jersey health departments, Commons data of December 24, 2026. Fewer than 10 in a year is not counted as a maternity service.", h("b", {}, "Closed, no dated notice"), h("ul", { id: "undated" }, H.undated.map((x) => h("li", {}, x.name, h("span", {}, x.year))))] }; };

try {
  // Rings and underlines for the keyboard only: a hand on the pull needs neither.
  addEventListener("keydown", () => { document.documentElement.dataset.by = "keys"; }, true); addEventListener("pointerdown", () => { document.documentElement.dataset.by = "hand"; }, true);
  const d = await load(); await fontsReady(); H = { undated: d.undated, ends: [], order: [], groups: [] };
  sites = d.closings.map((c, i) => ({ ...c, i, title: `${c.name}, ${c.year}`, short: c.lines.map((t, j) => (j === c.lines.length - 1 ? `${t} ’${c.year.slice(2)}` : t)), tall: c.lines.length > 1 ? [...c.lines.slice(0, -1), `${c.lines.at(-1)} ${c.year}`] : [c.name, c.year], slots: SERVICES.map((k) => { const g = c.gone.find((x) => x.s === k); return c.lamps[k] ? { s: k, slot: true, on: true, data: c.lamps[k] } : { s: k, slot: true, on: true, rest: true, none: !g, gone: g?.text, lo: g?.lo, hi: g?.hi, end: g?.end ?? [] }; }) }));
  H.records = records(d.undated); const years = sites.map((v) => v.year).sort(); H.years = `${years[0]}–${years.at(-1)}`; place.replaceChildren(`${sites.length} hospital closings with dated notices, Philadelphia region and Trenton, `, h("span", { class: "whole" }, H.years));
  mend(state, (x) => ({ site: sites.some((v) => v.id === x.site) ? x.site : "none", day: x.day !== "" && Number.isFinite(+x.day) ? String(clamp(Math.round(+x.day), 0, MAX)) : "30", from: mode(), order: order(), end: edge() === "lo" ? "low" : "high", show: solo() ?? "" }));
  dayTo = wanted();
  keys = key({ act: "filter", value: solo(), items: SERVICES.map((k) => ({ id: k, mark: picture(k), name: LABEL[k], says: LABEL[k].toLowerCase() })), onchange: (id) => state.set({ show: id ?? "" }) }); $("#key").append(keys.el);
  table = list({ name: "Services at closing hospitals", things: ["record", "records"], columns: columns(), sort: ["drawn", "up"], mark, distinct: { of: (r) => r.hospital, things: ["hospital", "hospitals"] }, search: (r) => [r.v?.full ?? "", r.v?.ran.name ?? ""],
    record: (r) => ({ facts: [...(r.why ? [["Why uncertain", r.why]] : []), ...(r.v ? [[r.v.ran.word, r.v.ran.name]] : [])], links: r.links.map((x) => [x.title.length > 70 ? x.publisher.replace(/ \(.*\)$/, "") : x.title, x.url]) }),
    where: (id) => { const b = sites.find((v) => v.rows.includes(id))?.hit.getBoundingClientRect(), over = G.phone ? G.who + G.top - G.rail : 0; return b && { top: b.top - over, bottom: b.bottom, left: b.left, right: b.right }; }, // clear of the name and the rail that stay above the rows
    onchoose: (id) => { const r = H.records.find((x) => x.id === id); picked = id; if (r && !r.v) return; const next = r?.v.id ?? "none"; if (next !== state.value.site) state.set({ site: next, near: false }); }, onpoint: (id) => { for (const v of sites) near(v, !!id && v.rows.includes(id)); } });
  acts = corner({ list: table, reset: () => { state.reset(); announce("Reset"); }, source, download: save }); table.onopen = (is) => { if (is !== state.value.list) state.set({ list: is }, { replace: true }); };
  $("#from").onclick = () => { state.set({ from: mode() === "last" ? "first" : "last" }); announce(`${NOTICE[mode()]} at all ${sites.length} hospitals`); };
  $("#order").onclick = () => openSheet($("#order"), orders());
  page.append(acts.el); build(); if (state.value.list) table.open(acts.list, { quiet: true }); measure(); handle();
  const arrive = state.isDefault() && !calm.matches; tellDetail(); plan(); day = arrive ? 0 : dayTo;
  if (arrive) for (const n of every()) n.at = { ...n.to, ...(n.data ? { lo: 0, hi: 0 } : {}) };
  render(); if (arrive) { run.ms = 800; run.cross = false; } else if (run) settle();
  state.subscribe(render);
  const refit = () => { w = page.clientWidth; t = innerHeight; measure(); plan(); letter(); settle(); };
  let w = page.clientWidth, t = innerHeight; addEventListener("resize", () => { if (w === page.clientWidth && (t === innerHeight || G.phone && Math.abs(t - innerHeight) < 120)) return; refit(); });
  requestAnimationFrame(() => document.body.classList.add("ready")); setTimeout(ready, arrive ? 900 : 60);
} catch (e) { fail(e); }
