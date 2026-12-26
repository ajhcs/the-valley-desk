// Past the nearest hospital: a map's scale bar with each hospital's figure hanging at its distance; the same marks swing out to their places on the map.
import { h, s, createState, ready, fail, announce, COUNTIES } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as finder, link, links, mend } from "../shared/corner.js";
import { list, answer, say, who, download, gap, range, UNREPORTED } from "../shared/evidence.js";
import { textWidth, fontsReady } from "../shared/reading.js";
import { matches, short } from "../shared/names.js";
import { fit, boxOf, inside } from "./geo.js";
import * as D from "./data.js";
const { M, FAR, hm } = D, $ = (x) => document.querySelector(x), still = matchMedia("(prefers-reduced-motion: reduce)"), MOVE = 620;
const state = createState({ from: "norristown", m: "OP_18b", miles: 10, to: "", view: "line", list: "", sort: "miles.up", find: "" });
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, t) => a + (b - a) * t, ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), mi = (n) => `${n === "0.0" ? "under 0.1" : n}\u00a0${n === 1 ? "mile" : "miles"}`, d1 = (x) => x.toFixed(1), tenth = (x) => (d1(x) === "0.0" ? "<0.1" : d1(x));
const blue = "var(--viz-1)", rust = "var(--viz-2)";
let now, line, box, table, acts, hot = null, anim = 0, shown = null, dragging = false;

/* ---------- words ---------- */
const wordTo = (id, text, open, color) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", style: color ? { color } : {}, onclick: (e) => open(e.currentTarget) }, text);
/** The difference between two figures, as shown. */
const apart = (a, b) => { const u = now.u, k = Math.round((b.v - a.v) * 10) / 10; return k === 0 ? "same" : `${u.gap(Math.abs(k))}\u00a0${k * u.way > 0 ? u.more : u.less}`; };
/** How far a hospital is, as shown: one figure, or the two ends of a range when its address is not on the map. */
const ends = (r) => [d1(r.lo), d1(r.hi)], far = (r) => { const [a, b] = ends(r); return a === b ? mi(b) : `${a}–${mi(b)}`; }, brief = (r) => { const [a, b] = ends(r); return a === b ? tenth(r.hi) : `${a}–${b}`; };
/** The miles between two hospitals, from the figures shown: the least and the most. */
const added = (a, b) => { const [a0, a1] = ends(a).map(Number), [b0, b1] = ends(b).map(Number); return [+(b0 - a1).toFixed(1), +(b1 - a0).toFixed(1)]; };
const extra = (a, b) => { const [p, q] = added(a, b), one = (k) => `${mi(d1(Math.abs(k)))} ${k < 0 ? "nearer" : "farther"}`; return p === q ? (p === 0 ? "the same distance away" : one(p)) : p >= 0 ? `${d1(p)} to ${one(q)}` : q <= 0 ? `${d1(-q)} to ${one(p)}` : `${one(p)} to ${one(q)}`; };
const moreMiles = (a, b) => { const [p, q] = added(a, b); return p === q ? signed(p, (k) => mi(d1(k))) : `${signed(p, d1)} to ${signed(q, (k) => mi(d1(k)))}`; };
/** A hospital by the campus the miles are measured to, when only that campus is without an address on the map. */
const named = (r) => (r.spread ? r.at.name : r.name), label = (r) => (r.spread ? r.at.short : r.short), both = (r) => (r.spread && !r.at.name.includes(r.name) ? `${r.at.name}, ${r.name}` : named(r));
/** The same two differences as signs, for the drawing and the list. */
const signed = (k, text) => (k === 0 ? "0" : `${k < 0 ? "−" : "+"}${text(Math.abs(k))}`), less = (a, b) => Math.round((b.v - a.v) * 10) / 10;
/** The difference as a sentence of its own, for the citation and for a reader who hears the page. */
const trade = (a, b) => { const g = apart(a, b), end = `, ${extra(a, b)}`; return g === "same" ? `the same figure${end}` : `${g}${end}`; };
const sure = () => now.unsure.filter((x) => x.row !== now.picked), cap = (t) => t[0].toUpperCase() + t.slice(1);
/** The nearest hospital, the one set against it and what is in doubt, in plain words. */
function answerText() {
  const { u, first, best, other, picked, ties } = now, near = mi(now.reach), of = (r) => `${named(r)}${r.spread ? at(r) : ""}, ${far(r)}${r.spread ? ", address not mapped" : at(r)}, ${r.v === null ? "no figure published" : u.say(r.v)}`, out = [];
  if (!first) return "No hospital has a figure.";
  out.push(`Nearest with a figure: ${of(first)}.`);
  if (picked) out.push(picked === first ? "" : `Compared: ${of(picked)}${picked.v === null ? "" : `: ${trade(first, picked)}`}.`);
  else if (!best) out.push(`None with a figure is within ${near}.`);
  else if (other && other !== first) out.push(`${u.best} within ${near}: ${of(other)}: ${trade(first, other)}.`);
  else out.push(now.inReach.length === 1 ? `It is the only one within ${near}.` : `None within ${near} is ${u.more}.`);
  if (!picked && ties.length) out.push(`Same figure at ${ties.map(named).join(", ")}.`);
  out.push(...now.unsure.map((x) => x.text));
  return out.filter(Boolean).join(" ");
}
/** The two hospitals as rows of figures. The second name is where another is chosen. */
function words(v) {
  const { u, first, best, other, picked, from, ties } = now, near = mi(v.miles), alone = best && best === first, tied = ties.length ? `, tied with ${ties.length === 1 ? label(ties[0]) : `${ties.length} others`}` : "";
  $("#title").replaceChildren("Past the nearest hospital, from ", wordTo("start", from.name, startSheet));
  document.title = `Past the nearest hospital, from ${from.name}: ${u.name.toLowerCase()}`;
  $("#axis").replaceChildren(wordTo("measure", u.name, measureSheet), `, ${u.on}`, h("span", { class: "m-start" }, `Straight-line miles from ${from.pin ? "your map point" : from.site ?? "the district center"}. ${v.m === "OP_18b" ? "Visit medians exclude travel time." : "One result per Medicare number."}`));
  const row = (cls, what, who, miles, figure) => h("div", { class: `m-row is-${cls}` }, h("span", { class: "m-what" }, what), h("span", { class: "m-who" }, who), h("span", { class: "m-num" }, miles), h("span", { class: "m-num" }, figure));
  const campus = (r) => (r.o.at.length + r.o.lost.length > 1 ? h("span", { class: "m-campus" }, ` ${at(r)} · shared Medicare result`) : at(r) ? h("span", { class: `m-campus${r.spread ? " is-parent" : ""}` }, at(r)) : null), fig = (r) => (r.v === null ? "no figure" : u.say(r.v)), same = other && other === first, mine = picked && now.unsure.find((x) => x.row === picked);
  const rows = [first ? row("first", `Nearest${now.unsure.some((x) => x.how === "Nearer") ? " with a figure" : ""}${picked || !alone ? "" : now.inReach.length === 1 ? `, the only one within ${near}` : `, ${u.best.toLowerCase()} within ${near}${tied}`}`, [h("b", {}, named(first)), campus(first)], far(first), fig(first)) : row("first", "Nearest", "No hospital with a figure", "", "")];
  const free = !other || same; rows.push(row("other", free ? (picked || !first || best ? "" : `None with a figure within ${near}`) : picked ? `Compared${mine ? `, ${mine.how.toLowerCase()}` : ""}` : `${u.best} within ${near}${tied}`, [wordTo("compare", free ? "Compare a hospital" : named(other), compareSheet, free ? "" : blue), free ? null : campus(other)], free ? "" : far(other), free ? "" : fig(other)));
  if (!free && other.v !== null) rows.push(row("apart", "", v.m === "OP_18b" ? "Median difference" : "Difference", moreMiles(first, other), signed(less(first, other), u.gap)));
  // A hospital that could change the answer stands with the two, under its own mark.
  const doubt = sure(); if (doubt.length) { const { row: r, q, how } = doubt[0], placed = how === "Nearer"; rows.push(row(placed ? "doubt is-placed" : "doubt", how, `${placed ? r.name : q.a.name}${doubt.length > 1 ? ` and ${doubt.length - 1} more` : ""}`, far(placed ? r : q), fig(r))); }
  $("#rows").replaceChildren(...rows); line.set(say`${answerText()}`);
}

/* ---------- sheets ---------- */
function rowsSheet(word, label, placeholder, head, rows, filter, lead = null) {
  const f = finder({ placeholder, "aria-label": placeholder, oninput: () => draw() }), body = h("div", { class: "m-rows" }), draw = () => body.replaceChildren(...filter(f.input.value).map(rows));
  draw(); openSheet(word, h("div", { class: "m-sheet", role: "dialog", "aria-label": label }, f.el, lead, head, body), { focus: f.input });
}
const startSheet = (word) => rowsSheet(word, "Start from", "Town, or part of Philadelphia", h("p", { class: "m-heads" }, h("span", {}, "Start"), h("span", {}, "Miles to the nearest emergency department")), (p) => {
  const near = D.around(p)[0]; return h("button", { type: "button", class: "k-row", "data-from": p.id, "aria-pressed": String(p.id === now.from.id), onclick: () => { state.set({ from: p.id, to: state.value.to }); closeSheet(true); } }, h("span", {}, p.name, p.c === "42101" ? null : h("small", {}, ` ${COUNTIES[p.c]}`)), h("b", {}, tenth(near.hi) === "<0.1" ? "starts at the hospital" : brief(near)));
}, (t) => { const w = t.trim().toLowerCase(); if (!w) return D.places; const at = (p) => { const n = p.name.toLowerCase(); return n === w ? 0 : n.startsWith(w) ? 1 : n.includes(` ${w}`) ? 2 : COUNTIES[p.c].toLowerCase().startsWith(w) ? 3 : 9; }; return D.places.map((p) => [at(p), p]).filter(([k]) => k < 9).sort((a, b) => a[0] - b[0]).map(([, p]) => p); });
const compareSheet = (word) => { const by = new Map(now.rows.map((r) => [r.o.h, r])); rowsSheet(word, "Compare a hospital with the nearest", "Find a hospital", h("p", { class: "m-heads" }, h("span", {}, "Hospital"), h("span", {}, "Miles"), h("span", {}, "Figure")), ({ id, by: why }) => {
  const r = by.get(id); return h("button", { type: "button", class: "k-row", "data-to": r.id, "aria-pressed": String(r.id === state.value.to), onclick: () => { state.set({ to: r.id }); closeSheet(true); } }, h("span", {}, both(r), why ? h("small", {}, ` ${why}`) : null), h("b", {}, brief(r)), h("b", {}, r.v === null ? "no figure" : now.u.say(r.v)));
}, (t) => matches(t, now.rows.map((r) => r.o.h), { words: (id) => by.get(id).o.at.concat(by.get(id).o.lost).map((a) => a.name) }), now.picked && h("button", { type: "button", class: "k-row k-act", id: "follow", onclick: () => { state.set({ to: "" }); closeSheet(true); } }, h("span", {}, `${now.u.best} within ${mi(now.reach)}`))); };
const measureSheet = (word) => openSheet(word, h("div", { class: "m-sheet m-wide", role: "dialog", "aria-label": "What to compare" }, h("p", { class: "m-heads" }, h("span", {}, `From ${now.from.name}`), h("span", {}, "Nearest"), h("span", {}, `Within ${mi(now.reach)}`)),
  Object.entries(M).map(([k, u]) => { const x = D.model(now.from, k, now.reach, ""); return h("button", { type: "button", class: "k-row", "data-m": k, "aria-pressed": String(k === state.value.m), onclick: () => { state.set({ m: k }); closeSheet(true); } }, h("span", {}, u.name), h("b", {}, x.first ? u.say(x.first.v) : "no figure"), h("b", {}, x.best ? `${u.say(x.best.v)}` : "none", x.best ? h("small", {}, x.best === x.first ? "the nearest" : label(x.best)) : null)); })));

/* ---------- drawing ---------- */
const svg = s("svg", { id: "draw", role: "group", "aria-label": "Hospitals by distance and figure" }), room = $("#room"); room.append(svg);
const G = Object.fromEntries(["land", "reach", "grid", "stairs", "bar", "marks", "say", "hand", "home"].map((k) => [k, svg.appendChild(s("g", { class: `g-${k}` }))])), dots = new Map(); let handle, homeMark, lineAt = null, homeStem, homeFoot, homeUp, landAt = { top: 0 }, clear = "";
G.land.setAttribute("aria-hidden", "true");
function size() {
  const W = Math.max(280, $("#page").clientWidth), small = W < 700, v = state.value, map = v.view === "map", H0 = innerHeight; $("#page").classList.toggle("is-small", small); $("#page").classList.toggle("is-map", map); $("#page").classList.toggle("is-tight", !small && W < 1100); $("#page").classList.toggle("is-short", !small && H0 < 720); $("#page").style.setProperty("--col", `${clamp(W * .28, 250, 400)}px`);
  const m = small ? 20 : clamp(W * .05, 32, 72), top = small || !map ? $("#words").offsetTop + $("#words").offsetHeight + (small ? 14 : 18) : 0, foot = $("#key").offsetHeight + 24;
  const H = small ? (map ? W * .9 + 34 : Math.max(420, H0 - 380)) : Math.max(map ? 540 : 250, H0 - top - foot); room.style.top = `${top}px`; room.style.height = `${H}px`; $("#page").style.minHeight = `${top + H + foot + (small ? 48 : 0)}px`;
  svg.setAttribute("width", W); svg.setAttribute("height", H);
  const x0 = m + (small ? 34 : 46), bar0 = small ? 50 : 54, sx = (W - m - x0 - (small ? 4 : 8)) / FAR;
  const col = clamp(W * .28, 250, 400), left = small ? 8 : W < 1100 ? m + col + 8 : Math.max(W * .3, 330), f = fit(boxOf(D.geo.features), W - left - (small ? 8 : m * .5), H - (small ? 32 : 40), 0), oy = small ? 24 : 20;
  // Both pictures share one place for the scale bar on the page, so that a change of picture starts and ends where the other stood.
  if (!map || !lineAt || lineAt.W !== W) lineAt = { W, y: map ? $("#words").offsetTop + (small ? $("#words").offsetHeight + 14 : 176) + bar0 : top + bar0, end: map ? H0 - foot - 40 : top + H - (small ? 34 : 40) };
  const barY = lineAt.y - top; box = { W, H, m, small, map, top, x0, barY, sx, depth: Math.max(120, lineAt.end - lineAt.y), f, left, oy, mile: f.mile };
}
const homeAt = (from) => [box.left + box.f.x(from.lon), box.oy + box.f.y(from.lat)];
/** What the drawing should be for the present choices: one record a hospital, and the frame. */
function target() {
  const [mx, my] = homeAt(now.from), t = box.map ? 0 : 1, by = {};
  for (const r of now.rows) by[r.id] = { d: r.d, w: [r.d - r.lo, r.hi - r.d], a: r.ang, v: r.v === null ? 0 : r.v / now.top, none: r.v === null };
  // The house stands above its point, or below it where a hospital in question would be under it.
  const near = [now.first, now.other, ...now.rows.filter((r) => r.v === null)].some((r) => r && Math.abs(r.d * box.mile * Math.cos(r.ang)) < 20 && r.d * box.mile * Math.sin(r.ang) < -6 && r.d * box.mile * Math.sin(r.ang) > -50);
  return { side: near ? -1 : 1, t, mx, my, top: box.top, mile: box.mile, reach: now.reach, by, base: now.first ? now.first.v / now.top : 0 };
}
const between = (a, b, k) => { const turn = (p, q) => { let e = q - p; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI; return p + e * k; }; return { side: b.t ? a.side : b.side, top: b.top, mile: mix(a.mile, b.mile, k), t: mix(a.t, b.t, k), mx: mix(a.mx, b.mx, k), my: mix(a.my, b.my, k), reach: mix(a.reach, b.reach, k), base: mix(a.base, b.base, k), by: Object.fromEntries(Object.entries(b.by).map(([id, q]) => { const p = a.by[id] ?? q; return [id, { d: mix(p.d, q.d, k), w: q.w.map((x, i) => mix(p.w[i], x, k)), a: b.t === 0 || a.t === 0 ? turn(p.a, q.a) : q.a, v: mix(p.v, q.v, k), none: q.none }]; })) }; };
/** The end of a cord: a dot, or as long as the miles its hospital may lie at. */
const capsule = (x, y, left, right, r) => `M${x - left},${y - r}H${x + right}a${r},${r} 0 0 1 0,${2 * r}H${x - left}a${r},${r} 0 0 1 0,${-2 * r}Z`;
const role = (r) => (r === now.first ? "first" : r === now.other ? "other" : r.step ? "step" : "rest");
function frame(z, done) {
  shown = z; const { W, x0, barY, sx, depth } = box, mile = z.mile;
  // Two steps: the figures draw back into the scale bar, then the bar swings out to the map. The other way round, the same in reverse.
  const T = clamp(z.t / .62, 0, 1), L = clamp((z.t - .5) / .5, 0, 1), k = mix(mile, sx, T), hx = mix(z.mx, x0, T), hy = mix(z.my, barY, T), X = (d) => hx + d * k, Y = (v) => hy + v * depth * L, roof = 27 * z.side * (1 - T);
  const wide = (p) => p.w.map((w) => w * k * T), foot = (p) => [hx + p.d * k * Math.cos(p.a * (1 - T)), hy + p.d * k * Math.sin(p.a * (1 - T))], end = (p) => { const [x, y] = foot(p); return [x, y + (p.none ? 24 : p.v * depth) * L]; };
  z.foot = foot; z.end = end; z.wide = wide; z.X = X; z.Y = Y; z.hx = hx; z.hy = hy;
  // the land grows about the start as it goes
  G.land.style.opacity = clamp(1 - T * 1.8, 0, 1); G.land.style.display = T > .6 ? "none" : ""; const zoom = k / mile; G.land.setAttribute("transform", `translate(${hx - z.mx * zoom},${hy - (z.my + z.top - landAt.top) * zoom}) scale(${zoom})`);
  const out = z.reach * k;
  ground.setAttribute("x", hx); ground.setAttribute("y", hy); ground.setAttribute("width", out); ground.setAttribute("height", Math.max(0, (depth + 6) * L)); ground.style.opacity = L;
  ring.setAttribute("cx", hx); ring.setAttribute("cy", hy); ring.setAttribute("r", out); ring.style.opacity = clamp(1 - T * 2, 0, 1);
  // the scale bar of the map is the ground the hospitals stand on: one block a mile
  const len = mix(z.reach, FAR, T); bar.replaceChildren(s("rect", { x: hx, y: hy - 4, width: len * k, height: 8, class: "m-bar" })); for (let i = 1; i < len; i += 2) bar.append(s("rect", { x: X(i), y: hy - 3, width: Math.max(0, Math.min(1, len - i)) * k, height: 6, class: "m-gapbar" }));
  for (const r of now.rows) {
    const g = dots.get(r.id), p = z.by[r.id], [fx, fy] = foot(p), [ex, ey] = end(p), kind = role(r), cord = kind !== "rest" && r.v !== null, far = r.hi > now.reach, off = z.t > .5 && p.d > FAR;
    g.setAttribute("class", `m-spot is-${kind}${far ? " is-far" : ""}${r.v === null ? " is-none" : ""}${r.spread ? ` is-spread${T < .5 ? " is-lost" : ""}` : ""}`); g.style.display = off ? "none" : "";
    const [band, c, dot] = g.children, [e0, e1] = wide(p); for (const [a, q] of [["x1", fx], ["y1", fy], ["x2", ex], ["y2", ey]]) c.setAttribute(a, q); c.style.display = cord && L > 0 && !r.spread ? "" : "none";
    // An address that is not on the map: the cord is as wide as the miles it may lie at, and its end as wide.
    band.style.display = cord && L > 0 && r.spread ? "" : "none"; if (r.spread) band.setAttribute("d", `M${fx - e0},${fy}V${ey}M${fx + e1},${fy}V${ey}M${fx - e0},${fy}H${fx + e1}V${ey}H${fx - e0}Z`);
    const rad = kind === "rest" ? (box.small ? 3.5 : 4.5) : kind === "step" ? 6 : 8; dot.setAttribute("d", r.v === null ? `M${ex - 5},${ey - 5}h10v10h-10Z` : capsule(ex, ey, e0, e1, rad));
  }
  for (const [ln, r] of [[toFirst, now.first], [toOther, now.other === now.first ? null : now.other]]) { const p = r && z.by[r.id]; ln.style.display = p && T < 1 ? "" : "none"; if (p) { const [x, y] = foot(p); ln.setAttribute("d", `M${hx},${hy}L${x},${y}`); ln.style.opacity = 1 - T; ln.classList.toggle("is-spread", r.spread); } }
  handle.setAttribute("transform", `translate(${X(z.reach) + 9 * (1 - T)},${hy})`); homeMark.setAttribute("transform", `translate(${hx},${hy})`); homeUp.setAttribute("transform", `translate(0,${-roof})`); homeStem.setAttribute("d", `M0,0V${z.side > 0 ? 7 - roof : -10 - roof}`); homeStem.style.opacity = homeFoot.style.opacity = 1 - T;
  svg.classList.toggle("is-moving", !done); svg.style.clipPath = done ? "" : clear; if (done) settle(z); else { G.stairs.style.opacity = G.grid.style.opacity = z.t === 1 ? .35 : 0; follow(z); }
}
const ground = G.reach.appendChild(s("rect", { class: "m-ground" })), ring = G.reach.appendChild(s("circle", { class: "m-ring" })), bar = G.bar, toFirst = G.stairs.parentNode.insertBefore(s("path", { class: "m-line is-first" }), G.bar), toOther = G.stairs.parentNode.insertBefore(s("path", { class: "m-line is-other" }), G.bar);
/** While things travel only the two names in question go with them. */
function follow(z) { G.say.replaceChildren(...[now.first, now.other].filter((r, i, l) => r && l.indexOf(r) === i).map((r) => { const [x, y] = z.end(z.by[r.id]), [e0, e1] = z.wide(z.by[r.id]), left = x > box.W - 170; return s("text", { x: x + (left ? -14 - e0 : 14 + e1), y: y + 5, "text-anchor": left ? "end" : "start", class: `m-name is-${role(r)}` }, label(r)); })); }
/** Where a county's name fits wholly inside that county, nearest its middle first. Worked out once for each layout. */
let spotsFor = "", spotsAt = [];
function countySpots() {
  const key = [box.W, box.H, box.left, box.oy].join(); if (key === spotsFor) return spotsAt; spotsFor = key; const S = 6;
  spotsAt = D.geo.features.map((f) => {
    const id = f.properties.county, bb = boxOf([f]), x0 = box.left + box.f.x(bb[0]), y0 = box.oy + box.f.y(bb[3]), nx = Math.ceil((box.left + box.f.x(bb[2]) - x0) / S), ny = Math.ceil((box.oy + box.f.y(bb[1]) - y0) / S), n = Math.ceil(textWidth(COUNTIES[id], 13) / S) + 2, cell = []; let cx = 0, cy = 0, k = 0;
    for (let j = 0; j < ny; j++) { cell.push([]); for (let i = 0; i < nx; i++) { const is = inside(box.f.invert(x0 + (i + .5) * S - box.left, y0 + (j + .5) * S - box.oy), f.geometry); cell[j].push(is); if (is) { cx += i; cy += j; k++; } } } cx /= k; cy /= k; const spots = [];
    for (let j = 0; j + 3 <= ny; j++) for (let i = 0; i + n <= nx; i++) { let ok = true; for (let b = 0; b < 3 && ok; b++) for (let a = 0; a < n && ok; a++) ok = cell[j + b][i + a]; if (ok) spots.push([x0 + (i + n / 2) * S, y0 + j * S + 13, Math.hypot(i + n / 2 - cx, j + 1.5 - cy)]); }
    return [id, spots.sort((a, b) => a[2] - b[2])];
  }); return spotsAt;
}
/** At rest: the scale, the stair and every name that has room. */
function settle(z) {
  const { W, H, small, x0, barY, sx, depth, map, m } = box, u = now.u, { X, Y } = z; G.stairs.style.opacity = G.grid.style.opacity = 1; G.grid.replaceChildren(); G.stairs.replaceChildren(); G.say.replaceChildren();
  const used = [], hard = (q) => Object.assign(q, { hard: true }), hit = (b, soft) => used.some((q) => !(soft && q.soft) && !(soft === 2 && !q.hard) && q[0] < b[2] && q[2] > b[0] && q[1] < b[3] && q[3] > b[1]), text = (x, y, words, cls = "", a = "start") => G.say.appendChild(s("text", { x, y, "text-anchor": a, class: cls }, words));
  if (!map) {
    const w = handle.querySelector("text"); w.setAttribute("x", 0); w.setAttribute("y", -16); w.setAttribute("text-anchor", "middle");
    for (let t = u.step; t <= now.top + 1e-9; t += u.step) { const y = Y(t / now.top); G.grid.append(s("line", { x1: x0, x2: X(FAR), y1: y, y2: y, class: "m-grid" }), s("text", { x: x0 - 10, y: y + 4, "text-anchor": "end" }, u.tick(t))); }
    for (let t = 0; t <= FAR; t += small ? 10 : 5) if (!(small && t === 20) && (t !== 25 || 5 * sx > 170)) text(X(t), barY - 14, t === FAR ? (small ? "30 mi, straight line" : "30 miles, straight line") : t, "m-mile", t === FAR ? "end" : "middle").style.opacity = Math.abs(t - now.reach) * sx < (t === FAR ? 180 : 50) * (small ? .8 : 1) ? 0 : 1;
    if (now.edge < FAR) G.stairs.append(s("rect", { x: X(now.edge), y: barY + 6, width: X(FAR) - X(now.edge), height: 6, fill: "url(#m-hatch)" }));
    const st = now.steps.filter((r) => r.d <= FAR); if (st.length) { const cut = now.other && now.other !== now.first && st[1], end = (r) => { const p = z.by[r.id], [x, y] = z.end(p); return [x + z.wide(p)[1], y]; }, [sx0, sy0] = end(st[0]); let px = sx0, py = sy0, d = ""; const block = (x1, y1, x2, y2) => used.push([Math.min(x1, x2) - 1, Math.min(y1, y2) - 4, Math.max(x1, x2) + 1, Math.max(y1, y2) + 4]);
      for (const r of st.slice(1)) { const [x, y] = end(r); d += r === st[1] && cut ? `M${x},${y}` : `${d ? "" : `M${px},${py}`}H${x}V${y}`; block(px, py, x, py); block(x, py, x, y); px = x; py = y; } block(px, py, X(FAR), py); G.stairs.append(s("path", { d: `${d || `M${px},${py}`}H${X(FAR)}`, class: "m-stair" })); }
  }
  for (const r of now.rows) { const [x, y] = z.end(z.by[r.id]), [e0, e1] = z.wide(z.by[r.id]), k = role(r) === "rest" ? 5 : 9; if (map || r.d <= FAR) used.push(Object.assign([x - k - e0, y - k, x + k + e1, y + k], { soft: role(r) === "rest", mark: role(r) === "rest" ? null : r.id, hard: r === now.first || r === now.other })); if (!map && role(r) !== "rest" && r.d <= FAR) used.push([x - 3 - e0, barY, x + 3 + e1, y]); }
  if (map) for (const r of [now.first, now.other]) if (r) { const [x, y] = z.end(z.by[r.id]), n = Math.floor(Math.hypot(x - z.hx, y - z.hy) / 6); for (let i = 1; i < n; i++) { const p = mix(z.hx, x, i / n), q = mix(z.hy, y, i / n); used.push([p - 3, q - 3, p + 3, q + 3]); } }
  used.push(hard(map ? [z.hx - 13, z.hy + (z.side > 0 ? -41 : -5), z.hx + 13, z.hy + (z.side > 0 ? 5 : 38)] : [0, 0, W, barY + (now.edge < FAR ? 14 : 8)])); if (map) { // the reach is written where it covers the fewest hospitals: over its handle, beside it or under it
    const hx = X(now.reach) + 9, tw = textWidth(mi(now.reach), 16, 600), spots = [[0, -16, "middle", -tw / 2], [15, 5, "start", 15], [0, 27, "middle", -tw / 2], [9, -16, "end", 9 - tw], [-9, -16, "start", -9]].map(([x, y, a, l]) => { const q = [hx + l - 2, z.hy + y - 14, hx + l + tw + 2, z.hy + y + 4]; return { x, y, a, q, n: q[2] > W - 6 ? 99 : used.filter((b) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]).reduce((n, b) => n + (b.hard ? 5 : 1), 0) }; }), best = spots.reduce((a, b) => (b.n < a.n ? b : a));
    const t = handle.querySelector("text"); t.setAttribute("x", best.x); t.setAttribute("y", best.y); t.setAttribute("text-anchor", best.a); used.push(hard(best.q), hard([hx - 10, z.hy - 10, hx + 10, z.hy + 10])); const w = $("#words"); if (!small) used.push(hard([0, 0, w.offsetLeft + w.offsetWidth + 10, w.offsetTop + w.offsetHeight + 10])); }
  // the two sides of the trade: miles along the nearest hospital's level, then the change in the figure
  const a = now.first, b = now.other; let trade = null;
  if (!map && a && b && b !== a && b.v !== null && b.d <= FAR) {
    const [am, ay] = z.end(z.by[a.id]), [bx, by] = z.end(z.by[b.id]), ax = am + z.wide(z.by[a.id])[bx < am ? 0 : 1] * (bx < am ? -1 : 1); G.stairs.append(s("path", { d: `M${ax},${ay}H${bx}`, class: "m-across" })); used.push([Math.min(ax, bx), ay - 1, Math.max(ax, bx), ay + 1]);
    if (Math.abs(ay - by) > 3) { G.stairs.append(s("path", { d: `M${bx},${ay}V${by + (ay > by ? 9 : -9)}`, class: "m-gain" })); used.push([bx - 2, Math.min(ay, by), bx + 2, Math.max(ay, by)]); }
    trade = { ax, ay, bx, by };
  }
  const put = (r, big) => {
    const [x, y] = z.end(z.by[r.id]), [e0, e1] = z.wide(z.by[r.id]), sub = r.v === null ? "no figure" : u.say(r.v), sz = big ? (small ? 13 : 16) : 13, w = Math.max(textWidth(label(r), sz, 600), textWidth(sub, sz, 400)) + 4, hh = sz * 1.25, g = big ? 14 : 11;
    const at = [[g, -hh * .15, 0], [-g - w, -hh * .15, 1], [g, -hh * 1.7, 0], [-g - w, -hh * 1.7, 1], [g, hh * 1.05, 0], [-g - w, hh * 1.05, 1], [-w / 2, hh + 9, 2], [-w / 2, -hh - 9, 2], [g, hh * 2, 0], [-g - w, hh * 2, 1], [g, -hh * 2.6, 0], [-g - w, -hh * 2.6, 1], [g, hh * 3, 0], [-g - w, hh * 3, 1], [-w / 2, hh * 2, 2]]; if (big && map) for (const f of [4, -3.6, 5, -4.6, 6.2, -5.8]) at.push([g, hh * f, 0], [-g - w, hh * f, 1], [g + 40, hh * f, 0], [-g - w - 40, hh * f, 1]); if (big && !map) for (const f of [4, 5, 6]) at.push([g, hh * f, 0], [-g - w, hh * f, 1]); const above = [at[2], at[3], ...at];
    const round = []; if (map || r.step || big) for (const f of big ? [28, 40, 54, 70, 88, 108, 130, 155] : small ? [28] : [28, 40, 54, 70]) for (let i = 0; i < 24; i++) { const c = Math.cos(i * Math.PI / 12), n = Math.sin(i * Math.PI / 12), al = c > .3 ? 0 : c < -.3 ? 1 : 2; round.push([al === 0 ? c * f : al === 1 ? c * f - w : -w / 2, n * f + (n > 0 ? sz * .85 : n < -.1 ? -hh - 2 : 0), al, 1]); }
    for (const soft of big ? [0, 1, 2, 3] : [0]) for (const [dx, dy, al, far] of soft === 3 ? round : soft === 2 ? above : soft === 0 ? [...(!map && r === b ? above : at), ...round] : at) { const l = x + dx + (al === 0 ? e1 : al === 1 ? -e0 : (e1 - e0) / 2), t = y + dy - sz * .85, q = [l, t, l + w, t + hh * 2]; if (q[0] < (map && !small ? 8 : map ? 4 : x0 + 2) || q[2] > (map ? W - 6 : X(FAR) + 6) || q[1] < 4 || q[3] > H - 2 || hit(q, soft === 3 ? 1 : soft)) continue; const long = far || Math.abs(dy) > hh * 1.9, tip = [al === 0 ? l - (far ? 1 : -8) : al === 1 ? l + w + (far ? 1 : -8) : x, far && al !== 2 ? t + hh : dy > 0 ? t - 1 : t + hh * 2]; if (long && soft < 3 && [.2, .4, .6, .8, .95].some((f) => used.some((b) => (b.name || (b.mark && b.mark !== r.id)) && b[0] < mix(x, tip[0], f) && b[2] > mix(x, tip[0], f) && b[1] < mix(y, tip[1], f) && b[3] > mix(y, tip[1], f)))) continue; used.push(Object.assign(hard(q), { name: true }));
      if (long) { const g = Math.hypot(tip[0] - x, tip[1] - y) || 1, o = 9 / g; G.stairs.append(s("path", { d: `M${mix(x, tip[0], o)},${mix(y, tip[1], o)}L${tip[0]},${tip[1]}`, class: "m-lead" })); for (let i = 1; i < g / 6; i++) { const p = mix(x, tip[0], i * 6 / g), n = mix(y, tip[1], i * 6 / g); used.push([p - 2, n - 2, p + 2, n + 2]); } }
      const tx = al === 0 ? l : al === 1 ? l + w : l + w / 2, an = ["start", "end", "middle"][al]; text(tx, y + dy, label(r), `m-name is-${role(r)}${big ? " is-big" : ""}`, an).dataset.id = r.id; text(tx, y + dy + hh, sub, `m-fig${big ? " is-big" : ""}`, an).dataset.id = r.id; return true; }
    return false;
  };
  // a campus that may be nearer: an open mark where it may lie
  for (const { row: r, q } of sure()) if (q && (map || q.lo < FAR)) { const [x, y] = map ? homeAt(q.a) : [X(q.lo), Y(r.v === null ? 0 : r.v / now.top)], w = map ? 0 : Math.min(q.hi, FAR) * sx - q.lo * sx; G.stairs.append(s("path", { d: capsule(x, y, 0, w, map ? 5 : 8), class: map ? "m-maybe is-zip" : "m-maybe" })); used.push([x - 9, y - 9, x + w + 9, y + 9]); }
  const seen = (r) => r && (map || r.d <= FAR), hotRow = hot && now.rows.find((r) => r.id === hot);
  for (const r of [a, b]) if (seen(r) && !(b === a && r === b && r !== a)) if (r !== b || b !== a) put(r, true); if (a && a === b) {}
  if (hotRow && hotRow !== a && hotRow !== b && seen(hotRow)) put(hotRow, true);
  if (trade) { const { ax, ay, bx, by } = trade, w1 = moreMiles(a, b), w2 = signed(less(a, b), u.gap), wa = textWidth(w1, 13), wb = textWidth(w2, 13, 600), cx = (ax + bx) / 2;
    for (const y of [ay + 18, ay - 8, ay + 34]) { const q = [cx - wa / 2 - 2, y - 12, cx + wa / 2 + 2, y + 4]; if (Math.abs(bx - ax) > wa * .6 && q[0] > x0 && !hit(q)) { used.push(q); text(cx, y, w1, "m-trade", "middle"); break; } }
    if (Math.abs(ay - by) > 26 && w2 !== "0") for (const [x, an] of [[bx + 10, "start"], [bx - 10, "end"]]) { let done = 0; for (const f of [.5, .65, .35, .8, .25]) { const y = mix(ay, by, f) + 4, q = an === "start" ? [x, y - 12, x + wb, y + 4] : [x - wb, y - 12, x, y + 4]; if (q[0] > x0 && q[2] < W - 6 && !hit(q)) { used.push(q); text(x, y, w2, "m-trade is-gain", an); done = 1; break; } } if (done) break; } }
  for (const r of now.steps) if (r !== a && r !== b && r !== hotRow && seen(r)) put(r, false);
  if (map && !small) for (const [id, spots] of countySpots()) { const w = textWidth(COUNTIES[id], 13) / 2, at = spots.find(([x, y]) => !hit([x - w - 2, y - 13, x + w + 2, y + 5])); if (at) { used.push([at[0] - w, at[1] - 12, at[0] + w, at[1] + 4]); text(at[0], at[1], COUNTIES[id], "m-county", "middle"); } }
}
/** The counties, drawn again only when the map's own room changes. */
function land() {
  const key = [box.W, box.H, box.left, box.oy].join(); if (!box.map) return; landAt.top = box.top; if (landAt.key === key) return; landAt.key = key;
  G.land.replaceChildren(...D.geo.features.map((f) => s("path", { d: box.f.path(f.geometry), transform: `translate(${box.left},${box.oy})`, class: "m-land" })));
}
function draw(move = true) {
  land();
  cancelAnimationFrame(anim); const to = target();
  if (shown && shown.top !== to.top) shown = { ...shown, my: shown.my + shown.top - to.top, top: to.top };
  if (shown && to.t !== shown.t) { const from = to.t ? shown : to, at = to.t ? to : shown; for (const k of ["mx", "my", "mile"]) if (to.t || shown.t === 1) at[k] = from[k]; }
  const keep = new Set(now.rows.map((r) => r.id)); for (const [id, g] of dots) if (!keep.has(id)) { g.remove(); dots.delete(id); }
  now.rows.forEach((r) => { if (!dots.has(r.id)) dots.set(r.id, s("g", { role: "button", tabindex: -1, "data-id": r.id, onkeydown: walk, onclick: (e) => { if (!e.detail) pick(r.id); }, onfocus: () => { if (dots.get(r.id)?.matches(":focus-visible")) point(r.id); }, onblur: () => point(null) }, s("path", { class: "m-band" }), s("line", { class: "m-cord" }), s("path", { class: "m-dot" }))); });
  const order = { rest: 0, step: 1, first: 2, other: 3 }, held = document.activeElement?.closest?.(".m-spot")?.dataset.id, rows = [...now.rows].sort((a, b) => order[role(a)] - order[role(b)]); if (!held) G.marks.replaceChildren(...rows.map((r) => dots.get(r.id))); else for (const r of rows) if (!dots.get(r.id).isConnected) G.marks.prepend(dots.get(r.id));
  for (const r of now.rows) { const g = dots.get(r.id); g.setAttribute("aria-label", `${both(r)}, ${far(r)}${r.spread ? ", address not mapped" : ""}, ${r.v === null ? "no figure" : now.u.say(r.v)}`); g.setAttribute("aria-pressed", String(r.id === state.value.to)); g.setAttribute("tabindex", r.id === (held ?? now.other?.id ?? now.first?.id) ? 0 : -1); }
  handle.setAttribute("aria-valuenow", now.reach); handle.setAttribute("aria-valuetext", `${mi(now.reach)}, ${now.inReach.length} hospitals with a figure`); handle.querySelector("text").textContent = mi(now.reach); homeMark.setAttribute("aria-label", `Start: ${now.from.name}. Arrow keys move it half a mile.`);
  if (box.map) homeMark.setAttribute("tabindex", 0); else homeMark.removeAttribute("tabindex");
  if (!move || still.matches || !shown) return frame(to, true);
  // Marks in motion pass behind the words, never through them.
  const page = svg.getBoundingClientRect(); clear = `path(evenodd,"M-4000,-4000H8000V8000H-4000Z${["#words", "#views", "#axis", "#key"].map((id) => $(id).getBoundingClientRect()).map((r) => `M${r.left - page.left - 6},${r.top - page.top - 6}H${r.right - page.left + 6}V${r.bottom - page.top + 6}H${r.left - page.left - 6}Z`).join("")}")`;
  const from = shown, span = from.t === to.t ? MOVE : 860, t0 = performance.now(), step = (t) => { const k = clamp((t - t0) / span, 0, 1); if (k < 1) { frame(between(from, to, ease(k)), false); anim = requestAnimationFrame(step); } else frame(to, true); }; anim = requestAnimationFrame(step);
}
function walk(e) {
  const id = e.currentTarget.dataset.id, l = now.rows.filter((r) => box.map || r.d <= FAR), i = l.findIndex((r) => r.id === id), j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: l.length - 1 }[e.key];
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return pick(id); } if (j === undefined || !l[j]) return; e.preventDefault(); const g = dots.get(l[j].id); e.currentTarget.setAttribute("tabindex", -1); g.setAttribute("tabindex", 0); g.focus({ focusVisible: true });
}
const pick = (id) => state.set({ to: id === state.value.to ? "" : id });
function point(id, fromList) { if (hot === id) return; hot = id; if (!svg.classList.contains("is-moving") && shown) settle(shown); if (!fromList) table?.point(id); svg.style.cursor = id ? "pointer" : ""; }
function nearestMark(e, most) { const b = svg.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, bd = most; for (const r of now.rows) { if (!box.map && r.d > FAR) continue; const [px, py] = shown.end(shown.by[r.id]), [e0, e1] = shown.wide(shown.by[r.id]), d = Math.hypot(Math.max(px - e0 - x, 0, x - px - e1), py - y); if (d < bd) { bd = d; best = r.id; } } return best; }
function pointers() {
  svg.addEventListener("pointermove", (e) => { if (dragging || e.pointerType === "touch" || svg.classList.contains("is-moving")) return; point(e.target.closest(".m-hand, .m-home") ? null : nearestMark(e, 26)); }); svg.addEventListener("pointerleave", () => point(null));
  svg.addEventListener("click", (e) => { if (dragging || e.target.closest(".m-hand, .m-home") || !e.detail) return; const label = e.target.closest("[data-id]")?.dataset.id, id = nearestMark(e, e.pointerType === "touch" ? 34 : 26) ?? label; if (id) pick(id); });
  const drag = (el, start, move, stop) => el.addEventListener("pointerdown", (e) => { e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId); dragging = true; point(null); start?.(e); const mv = (q) => { const b = svg.getBoundingClientRect(); move(q.clientX - b.left, q.clientY - b.top); }, up = () => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); stop?.(); setTimeout(() => (dragging = false)); }; el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up); });
  let begun; const reach = (n, replace) => { n = clamp(Math.round(n), 1, FAR); if (n !== state.value.miles) { state.set({ miles: n }, { replace }); begun = true; } };
  let off; drag(handle, (e) => { begun = false; off = e.clientX - svg.getBoundingClientRect().left - shown.X(now.reach); }, (x, y) => { x -= off; reach((box.map ? Math.hypot(x - shown.hx, y - shown.hy) : x - shown.hx) / (box.map ? box.mile : box.sx), begun); });
  handle.addEventListener("keydown", (e) => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5, Home: -99, End: 99 }[e.key]; if (d) { e.preventDefault(); reach(now.reach + d, false); } });
  const go = (p, replace) => { if (D.countyAt(p)) state.set({ from: `${p.lat.toFixed(4)},${p.lon.toFixed(4)}` }, { replace }); else announce("That is outside the nine counties."); };
  let last, held; drag(homeMark, (e) => { last = null; const b = svg.getBoundingClientRect(); held = [e.clientX - b.left - shown.hx, e.clientY - b.top - shown.hy]; }, (x, y) => { if (!box.map) return; x -= held[0]; y -= held[1]; last = box.f.invert(x - box.left, y - box.oy); homeMark.setAttribute("transform", `translate(${x},${y})`); }, () => { if (last) { const ok = D.countyAt(last); go(last, false); if (!ok) homeMark.setAttribute("transform", `translate(${shown.hx},${shown.hy})`); } });
  homeMark.addEventListener("keydown", (e) => { const d = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }[e.key]; if (!d || !box.map) return; e.preventDefault(); go({ lat: now.from.lat + d[0] * .5 / 69.09, lon: now.from.lon + d[1] * .5 / 69.09 / Math.cos(now.from.lat * Math.PI / 180) }, false); });
}

/* ---------- around the drawing ---------- */
function around(v) {
  const u = now.u, pic = (id, name, art) => h("button", { type: "button", id: `see-${id}`, "aria-pressed": String(v.view === id), onclick: () => state.set({ view: id }) }, art, name);
  if (!$("#see-line")) $("#views").replaceChildren(pic("line", "By distance", s("svg", { width: 26, height: 20 }, s("path", { d: "M1 3H25M5 3V18M13 3V12M21 3V8", class: "m-ico" }))), pic("map", "On the map", s("svg", { width: 26, height: 20 }, s("circle", { cx: 13, cy: 10, r: 8.5, class: "m-ico" }), s("path", { d: "M13 10H21", class: "m-ico" }), s("circle", { cx: 13, cy: 10, r: 2.4, fill: "currentColor" }))));
  for (const k of ["line", "map"]) $(`#see-${k}`).setAttribute("aria-pressed", String(v.view === k));
  const mk = (cls, art) => s("svg", { width: 22, height: 14, class: cls, "aria-hidden": "true" }, art), dot = (r) => s("circle", { cx: 11, cy: 7, r, class: "m-dot" }), it = (id, art, text) => h("li", { "data-key": id }, art, h("span", {}, text));
  const map = v.view === "map", most = u.way < 0 ? `${u.more[0].toUpperCase()}${u.more.slice(1)} than at every nearer hospital` : `${u.more === "more" ? "More" : "Higher"} than at every nearer hospital`;
  const count = h("button", { type: "button", class: "m-act", id: "count", onclick: () => { state.set({ list: "reach" }); openList(); } }, `${now.inReach.length} of ${now.has.length}`), drawn = (r) => map || r.d <= FAR, lost = now.rows.some((r) => r.spread && drawn(r)) || (map && sure().some((x) => x.q));
  $("#key").replaceChildren(...[it("start", mk("m-kh", s("path", { d: "M5 13V6L11 1L17 6V13Z", class: "m-house" })), `Start: ${now.from.pin ? "the point you chose" : now.from.site ?? "middle of the planning district"}`), h("li", { "data-key": "reach" }, mk("m-kr", s("rect", { x: 3, y: 0, width: 16, height: 14, class: "m-reach" })), h("span", {}, count, ` general hospitals with a figure within ${mi(now.reach)}`)),
    now.steps.some((r) => r !== now.first && r !== now.other && (map || r.d <= FAR)) && it("step", mk("is-step", [!map && s("path", { d: "M1 11H11V5H21", class: "m-stair" }), s("circle", { cx: 11, cy: map ? 7 : 5, r: 4, class: "m-dot" })].filter(Boolean)), most), it("rest", mk("is-rest", dot(4.5)), "Another hospital"),
    now.rows.some((r) => r.v === null && drawn(r)) && it("none", mk("is-none", s("path", { d: "M6 2h10v10h-10Z", class: "m-dot" })), "No figure published"), lost && it("lost", mk(map ? "is-lost" : "is-rest", map ? dot(5) : s("path", { d: capsule(6, 7, 0, 10, 4), class: "m-dot" })), map ? "Address not mapped, drawn in its ZIP code" : "Address not mapped, as wide as its possible miles"), !map && now.edge < FAR && it("edge", mk("", s("rect", { x: 0, y: 4, width: 22, height: 6, fill: "url(#m-hatch)" })), "Past the nine counties, not counted")].filter(Boolean));
}
/** The sentence to cite: the start, both hospitals, how far apart, what is in doubt or left out, and who published. */
function cite() {
  const u = now.u, none = now.rows.filter((r) => r.v === null).length, start = now.from.pin ? "a point chosen on the map" : now.from.site ?? "the middle of its planning district", of = u.of.replace(/^Medicare, [^:]*: /, "");
  return [`${u.name} by straight-line distance from ${now.from.name} (${start}).`, answerText(), `${now.inReach.length} of ${now.has.length} general hospitals with a figure are within ${mi(now.reach)}${none ? `; ${none} more ${none === 1 ? "has" : "have"} no figure` : ""}.`,
    `${cap(of)}.`, "Counted: open general hospitals with an emergency department in nine counties, five in Pennsylvania and four in New Jersey. Hospitals outside them, and children’s, veterans’, specialty and psychiatric hospitals, are left out.", now.u.n ? "No margin of error is given." : "", `Source: Centers for Medicare & Medicaid Services, ${u.file}, ${u.dates}${/release/.test(u.dates) ? "" : ", released November 12, 2026"}.`].filter(Boolean).join(" ");
}
const source = () => ({ cite: cite(), from: [links([[`Medicare, ${now.u.file}`, `https://data.cms.gov/provider-data/dataset/${now.u.set}`, `${now.u.dates}; released November 12, 2026`]]), `Addresses: Pennsylvania Department of Health, New Jersey Department of Health, HRSA${now.from.food ? "; food sites: USDA Food and Nutrition Service" : ""}`],
  counted: [`${D.hospitals.length} open general hospitals with an emergency department, one for each Medicare number. A figure covers all of a hospital’s campuses; miles are to its nearest campus with an emergency department.`, `${D.hospitals.reduce((n, o) => n + o.lost.length, 0)} campuses have no position on the map. Their miles are a range, the least and the most to other listed addresses in the same ZIP code. A campus is called the nearest when its whole range is.`, "Children’s, veterans’, specialty and psychiatric hospitals, and hospitals outside the nine counties, are not counted.", now.from.pin ? "The start is the point you chose." : now.from.site ? `${now.from.name} starts at ${now.from.site}, the most central of its ${now.from.n === 1 ? "one listed address" : `${now.from.n} listed ${now.from.food ? "health care and food site" : "health care"} addresses`}.` : `${now.from.name} starts at the middle of its planning district.`, now.m === "OP_18b" || now.u.n !== "" ? "Medicare gives no margin of error for this figure here, so a small difference may be chance." : "Medicare’s own summary of many measures."],
  marks: [{ mark: s("svg", { width: 22, height: 14 }, s("rect", { x: 0, y: 3, width: 22, height: 8, class: "m-bar" }), s("rect", { x: 7, y: 4, width: 7, height: 6, class: "m-gapbar" })), text: "Each block is one mile in a straight line. Road trips are longer." }] });
const NOFIG = gap("unreported", "no figure");
const columns = (file) => { const u = now.u, min = u.unit === "minutes"; return [
  { id: "name", head: "Hospital", value: both },
  { id: "miles", head: "Miles", unit: "straight line", decimals: 1, always: true, value: (r) => range(r.lo, r.hi), show: (v, r) => brief(r), means: "straight-line miles from the start to the nearest campus with an emergency department; a range where that campus has no position on the map, by other listed addresses in its ZIP code" },
  { id: "figure", head: min ? "Median visit" : u.name, unit: min && !file ? "to leaving" : u.unit, decimals: now.m === "Hybrid_HWM" ? 1 : 0, always: true, value: (r) => (r.v === null ? NOFIG : r.v), ...(min && !file && { show: (v) => (v === NOFIG ? undefined : hm(v)) }), means: `${u.name}. ${u.of}` },
  { id: "gap", head: "Difference from nearest", unit: min && !file ? "" : min ? "minutes" : u.unit === "%" ? "points" : u.unit === "stars" ? "stars" : "points", decimals: now.m === "Hybrid_HWM" ? 1 : 0, value: (r) => (r.v === null || !now.first ? NOFIG : less(now.first, r)), ...(!file && { show: (v) => signed(v, min ? hm : (x) => (now.m === "Hybrid_HWM" ? d1(x) : String(x))) }), means: "figure minus the figure of the nearest hospital" },
  { id: "campus", head: "Measured to", record: true, value: (r) => (r.spread ? `${r.at.name}, address not mapped, by other addresses in ZIP code ${r.at.zip}` : r.at.name) }]; };
function listing(v) {
  const reach = v.list === "reach", rows = reach ? now.inReach : now.rows; table.set({ columns: columns(), rows, total: now.rows.length, chosen: v.to || null, only: reach ? { says: `within ${mi(now.reach)} with a figure`, clear: () => state.set({ list: "1" }) } : null });
}
const openList = () => { if (!table.isOpen) table.open(acts.list, { quiet: true }); };
const save = () => download({ file: `past-the-nearest-hospital-from-${D.slug(now.from.name)}`, what: `${now.u.name} by distance from ${now.from.name}`, choices: { Start: `${now.from.name}${now.from.site ? ", " + now.from.site : ""} (${now.from.lat}, ${now.from.lon})`, Within: mi(now.reach), Nearest: now.first ? `${both(now.first)}, ${far(now.first)}` : "none", Compared: now.other ? `${both(now.other)}, ${far(now.other)}` : "none" }, shown: table.says, dates: now.u.dates, definitions: ["Straight-line miles exclude travel routes. For unmapped campuses the range uses other addresses in the same ZIP code and may miss the actual distance.", "One row for each Medicare number; the figure covers all its campuses."], source: [`Medicare, ${now.u.file}, released November 12, 2026`, `https://data.cms.gov/provider-data/dataset/${now.u.set}`], columns: [...columns(true), { head: "Medicare number", value: (r) => r.id }, { head: "Cases", value: (r) => (r.rec?.n && /\d/.test(r.rec.n) ? +r.rec.n : UNREPORTED) }], rows: table.rows });

/** The campus the miles are measured to, or the hospital a campus reports with, where the name alone would not say. */
const at = (r) => (r.spread ? (r.at.name.includes(r.name) ? "" : ` of ${r.name}`) : r.at.name !== r.name ? ` to ${r.at.short}` : "");
let laid = "";
function render(changed) {
  const v = state.value; now = { ...D.model(D.placeOf(v.from), v.m, v.miles, v.to), m: v.m }; words(v); around(v); size(); listing(v); acts.changed(!state.isDefault());
  const key = `${v.view}|${v.from}|${v.m}|${v.to}|${now.other?.id}`, move = laid !== "" && laid !== key; laid = key; const list = !changed || changed.some((c) => !["list", "sort", "find"].includes(c)); if (list) draw(move && !dragging); else draw(false);
}
try {
  await Promise.all([D.load(), fontsReady()]);
  svg.prepend(s("defs", {}, ["", "-first", "-other"].map((k) => s("pattern", { id: `m-hatch${k}`, width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 4, height: 4, class: "m-under" }), s("rect", { width: k ? 1.8 : 1.3, height: 4, class: `m-ink${k && ` is${k}`}` })))));
  handle = G.hand.appendChild(s("g", { class: "m-hand", id: "reach", role: "slider", tabindex: 0, "aria-label": "Within, miles in a straight line", "aria-valuemin": 1, "aria-valuemax": FAR }, s("rect", { x: -22, y: -40, width: 44, height: 62, class: "m-hit" }), s("rect", { x: -9, y: -9, width: 18, height: 18, class: "m-block" }), s("path", { d: "M-2.5 -4.5V4.5M2.5 -4.5V4.5", class: "m-groove" }), s("text", { y: -16, "text-anchor": "middle" })));
  homeMark = G.home.appendChild(s("g", { class: "m-home", id: "home", role: "button" }, s("path", { class: "m-stem" }), s("circle", { r: 2.5, class: "m-foot" }), s("g", {}, s("rect", { x: -20, y: -28, width: 40, height: 40, class: "m-hit" }), s("path", { d: "M-9 8V-3L0 -11L9 -3V8Z", class: "m-house" }), s("path", { d: "M-2.5 8V1H2.5V8", class: "m-door" })))); [homeStem, homeFoot, homeUp] = homeMark.children;
  line = answer(); line.el.classList.add("sr-only"); $("#say").append(h("div", { id: "rows" }), line.el);
  table = list({ name: "Hospitals", things: ["hospital", "hospitals"], columns: [{ id: "name", head: "Hospital", value: (r) => r.name }], sort: ["miles", "up"], needs: 720, search: (r) => r.o.at.concat(r.o.lost).map((a) => `${a.name} ${a.city} ${a.zip}`).join(" ") + ` ${short(r.o.h)}`,
    record: (r) => { const rec = r.rec, notes = JSON.parse(rec?.f ?? "null") ?? []; return { ids: [["Medicare number", r.id]], facts: [["Address", `${r.at.street ?? ""}, ${r.at.city}`], ["Period", now.u.dates], ...(now.u.n ? [["Based on", rec?.n && /\d/.test(rec.n) ? +rec.n : UNREPORTED, now.u.n]] : []), ...(r.o.at.length + r.o.lost.length > 1 ? [["One figure for", r.o.at.concat(r.o.lost).map((a) => a.name).join("; ")]] : []), ...notes.filter((n) => D.NOTE[n]).map((n) => ["Medicare’s note", D.NOTE[n]])], links: [["Medicare’s file", rec?.u ?? `https://data.cms.gov/provider-data/dataset/${now.u.set}`], ["Medicare Care Compare", `https://www.medicare.gov/care-compare/details/hospital/${r.id}`]] }; },
    where: (id) => { const p = shown?.by[id]; if (!p) return null; const b = svg.getBoundingClientRect(), y = b.top + shown.end(p)[1]; return { top: y - 10, bottom: y + 10 }; },
    onchoose: (id) => state.set({ to: id ?? "" }), onpoint: (id) => point(id, true), onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (w) => state.set({ find: w }, { replace: true }) });
  table.onopen = (is) => state.set({ list: is ? state.value.list || "1" : "" }, { replace: true });
  acts = corner({ reset: () => { table.close?.(); state.reset(); }, source, download: save, list: table }); $("#page").append(acts.el);
  mend(state, (v) => ({ from: D.placeOf(v.from) ? v.from : "norristown", m: Object.hasOwn(M, v.m) ? v.m : "OP_18b", miles: clamp(Math.round(v.miles) || 10, 1, FAR), to: D.hospitals.some((o) => o.id === v.to) ? v.to : "", view: v.view === "map" ? "map" : "line", list: ["1", "reach"].includes(v.list) ? v.list : "" }));
  const start = state.value; render(); let hh = innerHeight; addEventListener("resize", () => { if (Math.max(280, $("#page").clientWidth) === box.W && innerHeight === hh) return; hh = innerHeight; size(); draw(false); }); { const [id, way] = start.sort.split("."); table.set({ sort: [id, way === "down" ? "down" : "up"], ...(start.find && { search: start.find }) }); } if (start.list) openList();
  pointers(); state.subscribe((v, changed) => { render(changed); if (!changed) { if (v.list && !table.isOpen) openList(); else if (!v.list && table.isOpen) table.close(); } });
  ready();
} catch (e) { fail(e); }
