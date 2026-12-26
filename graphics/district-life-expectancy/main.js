import { q, createState, h, s, fmt, announce, ready, fail, loadGeo, commons } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list, download, gap } from "../shared/evidence.js";
import { build, signed, age, near, least as yearsOf, PLACE, SEX } from "./data.js";
import { layout, modeOf } from "./layout.js";

const $ = (x) => document.querySelector(x), NONE = gap("unreported", "not published"), STEPS = [0, 1, 2, 3];
const DEFAULTS = { district: "north", vs: "central", from: 2019, to: 2024, view: "years", least: 1, list: "" };
const state = createState(DEFAULTS), still = matchMedia("(prefers-reduced-motion: reduce)");
const kind = (k) => (k === null ? "none" : k > 0 ? "up" : k < 0 ? "down" : "same"), lerp = (a, b, t) => a + (b - a) * t, ease = (p) => (p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2), f = (v) => v.toFixed(2);
const diamond = (r) => `M${f(-r)} 0L0 ${f(-r)}L${f(r)} 0L0 ${f(r)}Z`, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let moved = false, M, G, geo, source, wholeSource, peek = null, lit = null, held = null, scene = null, target = null, frame = 0, acts, districts, pairs, refused = "";

/* ---------- what is shown ---------- */
const V = () => state.value, pair = () => peek ?? [V().from, V().to], name = (id) => M.D.get(id).name, plane = () => V().view === "districts";
/** A change is colored by its size: a near tie is barely tinted, 4 years or more has the whole color. Under the smallest change counted it is gray. */
const FULL = 4, dyed = (el, c, more = "") => { const p = c === null ? 0 : Math.min(100, Math.round(Math.abs(c) / FULL * 100)); el.setAttribute("class", `${more}${kind(way(c))}${p < 64 ? " pale" : ""}`); el.style.setProperty("--p", `${p}%`); return el; };
const small = () => V().least, amount = () => (small() ? yearsOf(small()) : "0.1 years"), way = (c) => M.way(c, small());

/* ---------- parts that stay ---------- */
const art = $("#art"), back = s("g", { class: "plane" }), quilt = s("g", { class: "quilt" }), kite = s("g", { class: "kite" }), band = s("g", { class: "band" }), dots = s("g", { class: "dots" });
const cells = [], columns = new Map(), points = new Map(), tiles = new Map(), handles = {};
const whole = s("g", { class: "whole" }, s("path", { class: "under", d: "M-10 0H10M0 -10V10" }), s("path", { d: "M-10 0H10M0 -10V10" }));
const soon = s("text", { class: "soon" }), stay = s("path", { class: "stay" }), kiteHalo = s("path", { class: "halo" }), kiteLine = s("path", { class: "line" }), tops = SEX.map((x) => { const p = s("path"), t = s("text"); return { x, p, t, el: s("g", { class: "top", "data-top": x }, p, t) }; });
/* the two words that open choices are made once, so a press is never lost when the page draws itself again */
const choice = (id, open) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => open(e.currentTarget) }), versus = choice("vs", (b) => places(b, "vs")), cutoff = choice("least", (b) => amounts(b)), named = (b, text) => { if (b.textContent !== text) b.textContent = text; return b; };
const table = h("table", {}), head = h("table", {}), early = (y) => M.early.has(y), signs = () => [["up", "longer"], ["same", `change under ${amount()}`], ["down", "shorter"]].map(([k, t]) => h("th", { scope: "col" }, s("svg", { width: 13, height: 13, viewBox: "-6.5 -6.5 13 13", "aria-hidden": "true" }, s("path", { class: k, d: diamond(6.3) })), h("span", { class: "sr-only" }, t)));

function setUp() {
  for (const sex of SEX) M.years.forEach((a, i) => M.years.slice(i + 1).forEach((b, k) => {
    const j = i + 1 + k, p = s("path"), hole = early(b) ? s("path", { class: "hole" }) : null, el = s("g", { class: "cell", "data-cell": `${sex}-${a}-${b}` }, p, hole); quilt.append(el); cells.push({ sex, a, b, i, j, p, hole, el });
  }));
  if (M.early.size) quilt.append(soon);
  kite.append(stay, kiteHalo, kiteLine, ...tops.map((t) => t.el));
  for (const y of M.years) { const w = s("text", { class: "w" }), n = s("text", { class: "y" }), m = s("text", { class: "m" }); const el = s("g", { class: "col" }, w, n, m); band.append(el); columns.set(y, { w, n, m, el }); }
  for (const [id, label] of [["from", "Earlier year"], ["to", "Later year"]]) {
    const box = s("rect", { class: "box" }), hit = s("rect", { class: "hit" }), w = s("text", { class: "w" }), n = s("text", { class: "y" }), m = s("text", { class: "m" }), nub = s("path", { class: "nub" });
    const el = s("g", { class: "handle", id, role: "slider", tabindex: 0, "aria-label": label, "aria-valuemin": M.years[0], "aria-valuemax": M.years.at(-1) }, hit, box, w, n, m, nub);
    el.addEventListener("keydown", (e) => { const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -99, End: 99 }[e.key]; if (!step) return; e.preventDefault(); move(id, V()[id] + step, false); });
    band.append(el); handles[id] = { el, box, hit, w, n, m, nub };
  }
  band.prepend(s("rect", { class: "floor" }), s("text", { class: "side", "data-side": "women" }, "Women"), s("text", { class: "side", "data-side": "men" }, "Men"), s("text", { class: "unit" }, "years"));
  for (const d of M.all) {
    const u = s("path"), l = s("path"), ring = s("path", { class: "ring" }), t = s("text"), hit = s("circle", { r: 14, class: "hit" }), el = s("g", { class: "dot", "data-dot": d.id }, hit, ring, u, l); points.set(d.id, { u, l, ring, t, el }); dots.append(el);
    el.addEventListener("pointerenter", () => light(d.id)); el.addEventListener("pointerleave", () => light(null)); el.addEventListener("click", () => choose(d.id));
  }
  dots.append(...[...points.values()].map((p) => p.t), whole); art.append(back, quilt, kite, dots, band);
  for (const id of PLACE.filter((id) => M.D.has(id)).concat([...M.D.keys()].filter((id) => !PLACE.includes(id)))) {
    const d = M.D.get(id), label = h("span", { class: "nm" }), v = SEX.map(() => h("b", {})), halves = SEX.map(() => s("path")), svg = s("svg", { "aria-hidden": "true" }, halves);
    const el = d.has ? h("button", { type: "button", "data-district": id }, label, svg, h("span", { class: "both2" }, v)) : h("div", { class: "gone", "data-district": id }, label, h("span", { class: "never" }, "not published"));
    if (d.has) { el.onclick = () => choose(id); el.onpointerenter = (e) => { if (e.pointerType === "mouse") light(id); }; el.onpointerleave = () => light(null); el.onfocus = () => { if (el.matches(":focus-visible")) light(id); }; el.onblur = () => light(null); }
    tiles.set(id, { d, el, label, v, halves, svg }); $("#grid").append(el);
  }
  $("#grid").prepend(h("i", { id: "ring" }), h("i", { id: "ring2" })); $("#head").append(head); $("#tell").append(table);
  $("#views").append(...[["years", "Every pair of years"], ["districts", "Every district"]].map(([id, t]) => h("button", { type: "button", "data-view": id, onclick: () => state.set({ view: id }) }, s("svg", { width: 34, height: 34, viewBox: "-17 -17 34 34", "aria-hidden": "true" }), h("span", {}, t))));
  $("#district").onclick = () => places($("#district"), "district");
  /* the quilt is touched as one thing: the nearest square answers */
  quilt.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" || held) return; const p = under(e); if (String(p) !== String(peek)) { peek = p; quick(); } });
  quilt.addEventListener("pointerleave", () => { if (peek) { peek = null; quick(); } });
  quilt.addEventListener("click", (e) => { const p = under(e); peek = null; if (p) state.set({ from: p[0], to: p[1] }); });
  band.addEventListener("pointerdown", (e) => { const y = yearAt(e), v = V(); if (e.button) return; const own = e.target.closest(".handle")?.id; held = own ?? (Math.abs(y - v.from) <= Math.abs(y - v.to) ? "from" : "to"); band.setPointerCapture(e.pointerId); moved = false; handles[held].el.focus({ preventScroll: true, focusVisible: false }); move(held, y, true); e.preventDefault(); });
  band.addEventListener("pointermove", (e) => { if (held) move(held, yearAt(e), true); });
  for (const x of ["pointerup", "pointercancel"]) band.addEventListener(x, () => { if (held) { held = null; render(); } });
}
const spot = (e) => { const b = art.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }, X0 = () => G.cx - (M.years.length - 1) * G.h;
const yearAt = (e) => M.years[clamp(Math.round((spot(e)[0] - X0()) / (2 * G.h)), 0, M.years.length - 1)];
function under(e) {
  const [x, y] = spot(e), v = (Math.abs(y - G.cy) - G.band / 2) / G.h, m = (x - X0()) / G.h; if (v < 0) return null;
  const i = Math.round((m - v) / 2), j = Math.round((m + v) / 2), n = M.years.length; return i >= 0 && j < n && i < j ? [M.years[i], M.years[j]] : null;
}
function move(id, y, drag) {
  const v = V(), all = M.years, i = clamp(all.indexOf(clamp(y, all[0], all.at(-1))), id === "from" ? 0 : all.indexOf(v.from) + 1, id === "from" ? all.indexOf(v.to) - 1 : all.length - 1);
  if (all[i] !== v[id]) { state.set({ [id]: all[i] }, { replace: drag && moved }); moved = drag; }
}
function choose(id) { const v = V(); lit = null; if (id !== v.district) state.set({ district: id, vs: v.district }); }
function light(id) { if (lit === id) return; lit = id; for (const [k, t] of tiles) t.el.classList.toggle("lit", k === id); (V().list === "years" ? null : districts)?.point(id); if (plane()) drawPlane(); }
const quick = () => { tell(); aim(0); mini(); };

/* ---------- where each thing is going ---------- */
function apex(a, b, k) { const v = Math.max((b - a) * G.h, big() + 3); return [X0() + (a + b) * G.h, G.cy + k * (G.band / 2 + v)]; }
const loud = () => G.h >= 22, big = () => Math.max(G.h * 1.16, 24);
function field() { // the plane: every district measured from the same earlier year, one scale for both directions
  const [a] = pair(), ys = M.years.filter((y) => y >= a), get = (x) => [...M.all, M.city].flatMap((d) => ys.map((y) => (y === a ? 0 : M.change(d, x, a, y)))).filter((v) => v !== null), m = get("men"), w = get("women"), P = { x: G.plane.x + 26, y: G.plane.y, w: G.plane.w - 26, h: G.plane.h - 40 };
  const lo = Math.min(...m) - .3, hi = Math.max(...m, 2) + .4, bot = Math.min(...w) - .5, top = Math.max(...w, 2) + (G.mode === "wide" ? .6 : 1), k = Math.min(P.w / (hi - lo), P.h / (top - bot)); const x0 = P.x + (P.w - k * (hi - lo)) / 2, y0 = P.y + (P.h - k * (top - bot)) / 2;
  return { k, lo, hi, bot, top, x: (v) => x0 + (v - lo) * k, y: (v) => y0 + (top - v) * k };
}
function aim(ms) {
  const v = V(), [a, b] = pair(), i = M.years.indexOf(a), j = M.years.indexOf(b), F = field(), pos = {};
  for (const d of M.all) { const m = M.change(d, "men", a, b), w = M.change(d, "women", a, b); pos[d.id] = [F.x(m ?? 0), F.y(w ?? 0), m === null || w === null ? 0 : 1]; }
  target = { a: i, b: j, t: v.view === "districts" ? 1 : 0, band: G.bandY, pos }; cancelAnimationFrame(frame);
  if (!scene || !ms || still.matches) { scene = target; draw(scene); drawPlane(); return; }
  const from = scene, start = performance.now(); if (from.t !== target.t || plane()) drawPlane();
  const go = (now) => {
    const p = clamp((now - start) / ms, 0, 1), e = ease(p), n = { a: lerp(from.a, target.a, e), b: lerp(from.b, target.b, e), t: lerp(from.t, target.t, e), band: lerp(from.band, target.band, e), pos: {} };
    for (const k in target.pos) n.pos[k] = target.pos[k].map((x, i) => lerp(from.pos[k][i], x, e)); scene = n; draw(n); if (p < 1) frame = requestAnimationFrame(go); else { scene = target; draw(scene); drawPlane(); }
  }; frame = requestAnimationFrame(go);
}
const centers = new Map();
function draw(n) {
  const v = V(), { h: r, band: bh, cx, cy } = G, x0 = X0(), t = n.t, [a, b] = pair(), F = t > 0 ? field() : null, me = M.D.get(v.district);
  quilt.style.display = t >= 1 ? "none" : ""; quilt.classList.toggle("off", t > 0);
  if (t > 0 || quilt.dataset.t !== "0") for (const c of cells) {
    let x = x0 + (c.i + c.j) * r, y = cy + (c.sex === "women" ? -1 : 1) * (bh / 2 + (c.j - c.i) * r), o = 1, k = 1;
    if (t > 0) { const on = c.a === a && c.b <= b; if (on) { const m = M.change(me, "men", a, c.b), w = M.change(me, "women", a, c.b); if (m !== null && w !== null) { x = lerp(x, F.x(m), t); y = lerp(y, F.y(w), t); } k = lerp(1, .25, t); o = t < .75 ? 1 : (1 - t) * 4; } else o = Math.max(0, 1 - t * 2.4); }
    c.el.setAttribute("transform", `translate(${f(x)} ${f(y)})${k === 1 ? "" : ` scale(${f(k)})`}`); c.el.style.opacity = o === 1 ? "" : f(o);
  }
  quilt.dataset.t = t;
  /* the kite: the two years, and the square where they meet */
  const xa = x0 + (n.a * 2 - 1) * r, xb = x0 + (n.b * 2 + 1) * r, g = (xb - xa) / 2, mid = (xa + xb) / 2, up = cy - bh / 2, dn = cy + bh / 2, d = `M${f(xa)} ${f(up)}L${f(mid)} ${f(up - g)}L${f(xb)} ${f(up)}V${f(dn)}L${f(mid)} ${f(dn + g)}L${f(xa)} ${f(dn)}Z`;
  kiteHalo.setAttribute("d", d); kiteLine.setAttribute("d", d); stay.style.display = peek ? "" : "none"; if (peek) { const i = M.years.indexOf(v.from), j = M.years.indexOf(v.to), l = x0 + (i * 2 - 1) * r, q = x0 + (j * 2 + 1) * r, z = (q - l) / 2; stay.setAttribute("d", `M${f(l)} ${f(up)}L${f(l + z)} ${f(up - z)}L${f(q)} ${f(up)}M${f(l)} ${f(dn)}L${f(l + z)} ${f(dn + z)}L${f(q)} ${f(dn)}`); }
  kite.style.opacity = t ? f(Math.max(0, 1 - t * 3)) : ""; kite.style.display = t >= 1 ? "none" : "";
  tops.forEach((o, i) => { const [x, y] = apex(n.a, n.b, i ? 1 : -1); o.el.setAttribute("transform", `translate(${f(x)} ${f(y)})`); });
  /* the years */
  band.setAttribute("transform", `translate(0 ${f(n.band)})`);
  for (const [id, i] of [["from", n.a], ["to", n.b]]) handles[id].el.setAttribute("transform", `translate(${f(x0 + i * 2 * r)} 0)`);
  /* a district's two halves leave from its two squares, or from its place at the side, and meet */
  dots.style.display = t ? "" : "none"; whole.style.opacity = t < 1 ? 0 : 1; back.style.opacity = t < 1 ? f(t * t) : "";
  if (t) for (const [id, p] of points) {
    const [px, py, there] = n.pos[id], own = id === v.district, c = centers.get(id) ?? [cx, cy], w0 = own ? apex(n.a, n.b, -1) : c, m0 = own ? apex(n.a, n.b, 1) : c, size = own ? 14 : id === v.vs ? 12 : 9, z = own ? lerp(big() / size, 1, t) : 1;
    p.u.setAttribute("transform", `translate(${f(lerp(w0[0], px, t))} ${f(lerp(w0[1], py, t))}) scale(${f(z)})`); p.l.setAttribute("transform", `translate(${f(lerp(m0[0], px, t))} ${f(lerp(m0[1], py, t))}) scale(${f(z)})`);
    p.u.setAttribute("d", `M${-size} 0L0 ${-size}L${size} 0Z`); p.l.setAttribute("d", `M${-size} 0L0 ${size}L${size} 0Z`); p.ring.setAttribute("d", own || id === v.vs ? diamond(size + 3.5) : diamond(size + 1.8)); p.ring.setAttribute("class", `ring${own ? " own" : id === v.vs ? "" : " plain"}`);
    for (const x of [p.ring, p.el.firstChild]) x.setAttribute("transform", `translate(${f(px)} ${f(py)})`); p.ring.style.opacity = t < 1 ? 0 : 1; p.el.style.opacity = !there ? 0 : own || t >= 1 ? "" : f(clamp((t - .3) / .45, 0, 1)); p.t.style.opacity = t < 1 ? 0 : "";
  }
}

/* ---------- the plane behind the districts ---------- */
const wide = document.createElement("canvas").getContext("2d"), inked = (t, bold, px = 13) => { wide.font = `${bold ? 600 : 400} ${px}px "IBM Plex Sans"`; return wide.measureText(t).width; };
function drawPlane() {
  back.style.display = plane() ? "" : "none"; if (!plane()) return;
  const v = V(), [a, b] = pair(), F = field(), P = G.plane, x0 = F.x(0), y0 = F.y(0), L = F.x(F.lo), R = F.x(F.hi), T = F.y(F.top), B = F.y(F.bot), step = F.k < 20 ? 4 : 2, taken = [], fits = (r) => taken.every((q) => r[0] > q[2] || r[2] < q[0] || r[1] > q[3] || r[3] < q[1]), take = (x, y, w, tall) => taken.push([x, y, x + w, y + tall]);
  const inside = (r) => r[0] > L + 2 && r[2] < R - 2 && r[1] > T + 2 && r[3] < B - 2, grid = [], numbers = [];
  /* the numbers stand along the edges, clear of every mark */
  for (let n = Math.ceil(F.lo / step) * step; n <= F.hi; n += step) { grid.push(`M${f(F.x(n))} ${f(T)}V${f(B)}`); numbers.push(s("text", { x: f(F.x(n)), y: f(B + 17), "text-anchor": "middle" }, signed(n).replace(".0", ""))); }
  for (let n = Math.ceil(F.bot / step) * step; n <= F.top; n += step) { grid.push(`M${f(L)} ${f(F.y(n))}H${f(R)}`); numbers.push(s("text", { x: f(L - 7), y: f(F.y(n) + 4.5), "text-anchor": "end" }, signed(n).replace(".0", ""))); }
  const trail = (id, cls) => { const d = M.D.get(id), at = M.years.filter((y) => y >= a && y <= b).map((y) => [y, y === a ? 0 : M.change(d, "men", a, y), y === a ? 0 : M.change(d, "women", a, y)]).filter((p) => p[1] !== null && p[2] !== null).map((p) => [p[0], F.x(p[1]), F.y(p[2])]); return { at, el: s("path", { class: `trail ${cls}`, d: `M${at.map((p) => `${f(p[1])} ${f(p[2])}`).join("L")}` }) }; };
  const mine = trail(v.district, "own"), hot = lit && lit !== v.district ? trail(lit, "hot") : null, city = [F.x(M.change(M.city, "men", a, b)), F.y(M.change(M.city, "women", a, b))], there = [...M.all.map((d) => target.pos[d.id]), city], up = there.some(([x, y]) => x > x0 && y < y0), down = there.some(([x, y]) => x < x0 && y > y0);
  const men = `Men, years longer than in ${a} \u2192`;
  back.replaceChildren(s("rect", { class: "both", x: f(x0), y: f(T), width: f(R - x0), height: f(y0 - T) }), s("path", { class: "grid", d: grid.join("") }), s("path", { class: "axis", d: `M${f(L)} ${f(y0)}H${f(R)}M${f(x0)} ${f(T)}V${f(B)}` }), ...numbers, ...(hot ? [hot.el] : []), mine.el,
    s("text", { class: "way", x: f(L), y: f(T - 10) }, `\u2191 Women, years longer than in ${a}`), s("text", { class: "way", x: f(R), y: f(B + 37), "text-anchor": "end" }, men));
  const free = (q) => !there.some(([x, y]) => x > q[0] - 18 && x < q[2] + 18 && y > q[1] - 18 && y < q[3] + 18);
  if (up && free([R - 112, T + 5, R, T + 22])) { back.append(s("text", { class: "way", x: f(R - 8), y: f(T + 18), "text-anchor": "end" }, "Longer for both")); take(R - 112, T + 5, 112, 17); } if (down && free([L, B - 22, L + 116, B - 5])) { back.append(s("text", { class: "way", x: f(L + 8), y: f(B - 9) }, "Shorter for both")); take(L, B - 22, 116, 17); }
  for (const d of M.all) { const [x, y] = target.pos[d.id], r = d.id === v.district ? 18 : d.id === v.vs ? 15 : 9; take(x - r, y - r, 2 * r, 2 * r); } take(city[0] - 10, city[1] - 10, 20, 20); whole.setAttribute("transform", `translate(${f(city[0])} ${f(city[1])})`);
  mine.at.slice(1).forEach((p, i) => { const o = mine.at[i], n = Math.ceil(Math.hypot(p[1] - o[1], p[2] - o[2]) / 6); for (let k = 0; k <= n; k++) taken.push([lerp(o[1], p[1], k / n) - 1, lerp(o[2], p[2], k / n) - 1, lerp(o[1], p[1], k / n) + 1, lerp(o[2], p[2], k / n) + 1]); });
  const spots = (x, y, w, r, far) => [[r, 0], [-r - w, 0], [-w / 2, -r - 7], [-w / 2, r + 7], [r - 4, -r * .8], [r - 4, r * .8], [-r - w + 4, -r * .8], [-r - w + 4, r * .8], [-w * .8, -r - 7], [-w * .2, -r - 7], [-w * .8, r + 7], [-w * .2, r + 7], ...(far ? [[r, -22], [r, 22], [-r - w, -22], [-r - w, 22], [-w / 2, -r - 24], [-w / 2, r + 24], [-w / 2, -r - 42], [-w / 2, r + 42], [r, 44], [-r - w, 44], [r, -44]] : [])].map(([dx, dy]) => [x + dx, y + dy - 8, x + dx + w, y + dy + 8]);
  const hits = (p, q) => !(p[0] > q[2] || p[2] < q[0] || p[1] > q[3] || p[3] < q[1]), least = (all, cost) => all.map((q) => [q, cost(q)]).sort((p, q) => p[1] - q[1])[0]?.[0], round2 = (id) => { const [x, y] = target.pos[id], r = id === v.district ? 18 : 15; return [x - r, y - r, x + r, y + r]; };
  const marks = there.map(([x, y]) => [x - 8, y - 8, x + 8, y + 8]);
  const reach = (d) => (d.id === v.district ? 22 : d.id === v.vs ? 18 : 12), set = (d, text, box, cls) => { const t = points.get(d.id).t; t.textContent = box ? text : ""; t.setAttribute("class", cls); if (box) { t.setAttribute("x", f(box[0] + 3)); t.setAttribute("y", f(box[1] + 12.5)); } };
  /* names: the two in question first, then those outside the corner, then the rest where there is room */
  const rank = (d) => (d.id === v.district ? 0 : d.id === v.vs ? 1 : target.pos[d.id][0] < x0 || target.pos[d.id][1] > y0 ? 2 : 3), put = new Map();
  /* the years of the path: its first one before the other names, the rest after them */
  const year = ([y, x, yy]) => { const w = 32, all = [[-w - 7, 0], [7, 0], [-w / 2, -14], [-w / 2, 14], [6, 12], [-w - 6, 12], [6, -12], [-w - 6, -12]].map(([dx, dy]) => [x + dx, yy + dy - 7, x + dx + w, yy + dy + 7]), box = all.find((q) => inside(q) && fits(q)); if (box) { taken.push(box); back.append(s("text", { class: y === a ? "when way" : "when", x: f(box[0] + 1), y: f(box[1] + 11.5) }, y)); } back.append(s("circle", { class: "knot", cx: f(x), cy: f(yy), r: y === a ? 4 : 2.6 })); };
  for (const [i, d] of [...M.all].sort((p, q) => rank(p) - rank(q)).entries()) {
    if (i === 2) { const w = inked(M.city.name, true) + 6, q = spots(...city, w, 13, true).find((q) => inside(q) && fits(q)) ?? least(spots(...city, w, 13, true).filter(inside), (q) => taken.filter((o) => hits(q, o)).length + 8 * marks.filter((o) => hits(q, o)).length + 20 * [...put.values()].filter((o) => hits(q, o)).length); if (q) { taken.push(q); put.set("city", q); back.append(s("text", { class: "way city", x: f(q[0] + 3), y: f(q[1] + 12.5) }, M.city.name)); } year(mine.at[0]); }
    const [x, y] = target.pos[d.id], bold = rank(d) < 2, text = rank(d) ? d.name : `${d.name}, ${b}`, w = inked(text, bold) + 6, r = reach(d);
    const box = spots(x, y, w, r, bold).find((q) => inside(q) && fits(q)) ?? (bold ? least(spots(x, y, w, r, true).filter(inside), (q) => taken.filter((o) => hits(q, o)).length + 8 * marks.filter((o) => hits(q, o)).length + 20 * [...put.values()].filter((o) => hits(q, o)).length) : null); set(d, text, box, bold ? "strong" : ""); if (box) { taken.push(box); put.set(d.id, box); const dy = (box[1] + box[3]) / 2 - y; if (Math.abs(dy) > r + 14) back.append(s("path", { class: "tie", d: `M${f(x)} ${f(y + Math.sign(dy) * (r - 4))}L${f(clamp(x, box[0] + 6, box[2] - 6))} ${f(dy < 0 ? box[3] - 1 : box[1] + 1)}` })); }
  }
  mine.at.slice(1, -1).forEach(year);
  /* the one pointed at takes the room it needs; the others keep their places */
  if (lit && M.D.get(lit)?.has) { const d = M.D.get(lit), [x, y] = target.pos[lit], text = `${d.name}: women ${signed(M.change(d, "women", a, b))}, men ${signed(M.change(d, "men", a, b))}`, w = inked(text, true) + 6, all = spots(x, y, w, reach(d), true).filter((q) => q[0] > P.x - 4 && q[2] < P.x + P.w + 4 && q[1] > T - 4 && q[3] < B), keep = [v.district, v.vs].filter((id) => id !== lit).flatMap((id) => [round2(id), put.get(id)]).concat([put.get("city")]).filter(Boolean), box = least(all, (q) => 5 * keep.filter((o) => hits(q, o)).length + marks.filter((o) => hits(q, o)).length) ?? [clamp(x - w / 2, P.x, P.x + P.w - w), y - 30, 0, y - 14]; box[2] = box[0] + w; for (const [id, q] of put) if (id !== lit && id !== "city" && hits(box, q)) points.get(id).t.textContent = ""; set(d, text, box, "strong lit"); dots.append(points.get(lit).t); }
}

/* ---------- words and figures ---------- */
function tell() {
  const v = V(), [a, b] = pair(), two = [v.district, v.vs];
  const rule = small(), west = M.change(M.D.get("west-park"), "women", a, b);
  const rows = SEX.map(sex => {
    const values = M.all.map(d => M.change(d, sex, a, b));
    const [up, same, down, total] = M.three(values, rule);
    return h("tr", {}, h("th", { scope: "row" }, sex === "women" ? "Women" : "Men"),
      ...[up, same, down, total].map(n => h("td", {}, n)));
  });
  const reading = $("#reading");
  const held = document.activeElement?.id === "minimum-years";
  const select = h("select", { id: "minimum-years", "aria-label": "Smallest change counted" },
    STEPS.map(n => h("option", { value: String(n) }, n ? "At least " + yearsOf(n) : "Any change")));
  select.value = String(rule);
  select.onchange = () => state.set({ least: Number(select.value) });
  reading.replaceChildren(h("b", {}, `Life expectancy at birth · ${a} to ${b}${early(b) ? " (preliminary)" : ""} `), select,
    h("table", {}, h("thead", {}, h("tr", {}, ["Districts", "Rise", rule ? "Below cutoff" : "Same", "Fall", "Total"].map(name => h("th", { scope: "col" }, name)))), h("tbody", {}, rows)),
    h("p", {}, `West Park women, ${signed(west)} years. ${west === null ? "No comparison available." : M.way(west, rule) ? "Included in the " + (west > 0 ? "rise" : "fall") + " count." : west ? "Below the selected cutoff." : "No change at one decimal."} The cutoff uses displayed years, without a significance test.`));
  if (held) select.focus({ preventScroll: true });
  const called = (id) => near(name(id), G.mode === "middle" && $("#app").clientWidth < 960), word = (id, i, span) => h("th", { scope: span ? "colgroup" : "rowgroup", colspan: span ?? 4 }, i ? named(versus, called(id)) : called(id));
  const focus = document.activeElement?.id === "vs";
  const fig = (id, x) => { const d = id === "city" ? M.city : M.D.get(id), c = M.change(d, x, a, b); return [h("td", {}, age(M.at(d, x, a))), h("td", {}, age(M.at(d, x, b))), h("td", { class: "c" }, signed(c))]; }, sexOf = (x) => h("th", { scope: "row" }, x === "women" ? "Women" : "Men"), when = () => [...[a, b].map((y) => h("th", { scope: "col" }, y, early(y) ? h("small", {}, "preliminary") : "")), h("th", { scope: "col" }, "Change")], cap = h("caption", { class: "sr-only" }, "Life expectancy at birth, in years");
  if (!$("#vs[aria-expanded=true]")) {
    if (G.mode === "middle") table.replaceChildren(cap, h("thead", {}, h("tr", { class: "of" }, h("td", {}), ...two.map((id, i) => word(id, i, 3)), h("th", { class: "city", scope: "colgroup", colspan: 2 }, M.city.name)), h("tr", {}, h("td", {}, "Years"), ...when(), ...when(), ...[a, b].map((y) => h("th", { scope: "col" }, y)))), h("tbody", {}, SEX.map((x) => h("tr", { "data-row": x }, sexOf(x), ...two.flatMap((id) => fig(id, x)), ...[a, b].map((y) => h("td", { class: "city" }, age(M.at(M.city, x, y))))))));
    else table.replaceChildren(cap, h("thead", {}, h("tr", {}, h("td", {}, "Years"), ...when())), ...two.map((id, i) => h("tbody", { class: i ? "vs" : "own", "data-of": id }, h("tr", { class: "of" }, word(id, i)), SEX.map((x) => h("tr", { "data-row": x }, sexOf(x), ...fig(id, x))))), h("tbody", { class: "city", "data-of": "city" }, h("tr", { class: "of" }, h("th", { scope: "rowgroup", colspan: 4 }, M.city.name)), SEX.map((x) => h("tr", { "data-row": x }, sexOf(x), ...fig("city", x)))));
  }
  if (focus) $("#vs")?.focus({ preventScroll: true });
  head.replaceChildren(h("caption", { class: "sr-only" }, "Districts by change, women the upper and men the lower of each pair"), h("thead", {}, h("tr", {}, h("th", { scope: "col" }, h("b", {}, `${a} to ${b}`)), ...signs(), h("td", {}, early(b) ? "preliminary" : ""))), h("tbody", {}, SEX.map((x) => { const n = M.three(M.all.map((d) => M.change(d, x, a, b)), small()); return h("tr", { id: `${x}-count` }, h("th", { scope: "row" }, x === "women" ? "Women, upper" : "Men, lower"), n.slice(0, 3).map((k) => h("td", { class: "n" }, k)), h("td", { class: "all" }, `of ${n[3]} districts`)); })));
  /* the enlarged squares, and the two years */
  const d = M.D.get(v.district), R = big();
  for (const o of tops) { const c = M.change(d, o.x, a, b); o.p.setAttribute("d", diamond(R)); dyed(o.p, c); o.t.textContent = c === null ? "" : signed(c); dyed(o.t, c); o.el.classList.toggle("early", early(b)); }
  const tight = G.h < 17, next = M.years.indexOf(b) - M.years.indexOf(a) === 1 && tight;
  for (const [id, y] of [["from", a], ["to", b]]) {
    const H = handles[id], half = G.h + (tight ? 1 : 0), off = next ? (id === "from" ? -1.5 : 1.5) : 0; H.w.textContent = age(M.at(d, "women", y)); H.m.textContent = age(M.at(d, "men", y)); H.n.textContent = tight ? `’${String(y).slice(2)}` : y; for (const t of [H.w, H.n, H.m]) t.setAttribute("x", off);
    for (const [k, v2] of Object.entries({ x: off - half, y: -G.band / 2, width: 2 * half, height: G.band })) H.box.setAttribute(k, v2); for (const [k, v2] of Object.entries({ x: -22, y: -G.band / 2 - 4, width: 44, height: G.band + 8 })) H.hit.setAttribute(k, v2);
    H.nub.setAttribute("d", !loud() ? "" : `M${f(3 - G.h)} 0l4 -4v8ZM${f(G.h - 3)} 0l-4 -4v8Z`); H.el.classList.toggle("early", early(y)); H.el.setAttribute("aria-valuenow", y); H.el.setAttribute("aria-valuetext", `${y}${M.early.has(y) ? ", preliminary" : ""}. ${name(v.district)}: women ${age(M.at(d, "women", y))} years, men ${age(M.at(d, "men", y))} years. ${a} to ${b}: women ${signed(M.change(d, "women", a, b))}, men ${signed(M.change(d, "men", a, b))}`);
  }
  for (const [y, c] of columns) { c.el.style.visibility = y === a || y === b ? "hidden" : ""; c.w.textContent = tight ? "" : age(M.at(d, "women", y)); c.m.textContent = tight ? "" : age(M.at(d, "men", y)); c.n.textContent = tight ? `’${String(y).slice(2)}` : y; }
}
function mini() { // the chosen pair in every district: one square, women its upper half and men its lower, each beside its change
  const [a, b] = pair();
  for (const t of tiles.values()) {
    if (t.d.has) { const c = SEX.map((s) => M.change(t.d, s, a, b)); t.v.forEach((e, k) => { e.textContent = signed(c[k]); }); t.halves.forEach((p, k) => dyed(p, c[k])); t.el.setAttribute("aria-label", `${t.d.name}, ${a} to ${b}: women ${signed(c[0])} years, men ${signed(c[1])} years`); }
  }
}

/* ---------- the whole page ---------- */
function put(el, o) { // each value is set once, so a block that moves can travel
  const px = (v) => `${Math.round(v)}px`; if (o.w) el.style.width = px(o.w); const right = o.right === true ? o.x : o.right; if (typeof right === "number") { el.style.left = ""; el.style.right = px(G.W - right); } else { el.style.right = ""; el.style.left = px(o.x); }
  el.style.top = px(o.bottom !== undefined ? o.bottom - el.offsetHeight : o.y);
}
function place() {
  const main = $("#app"), W = main.clientWidth, n = M.years.length, v = V(); main.dataset.mode = modeOf(W); main.dataset.picture = v.view; $("#district").textContent = name(v.district); if (main.dataset.mode === "middle") $("#tell").style.width = "";
  G = layout(W, innerHeight, n, v.view, $("#tell").offsetHeight, $("#top").offsetHeight); G.seen = innerHeight; $("#top").style.left = `${G.m}px`;
  { const own = name(v.district), slim = G.mode === "middle" && inked(own, true, 22) + inked(" district, Philadelphia", false, 22) > W - 2 * G.m - $("#tell").offsetWidth - 16; $("#top").classList.toggle("slim", slim); $("#top").classList.toggle("close", G.mode === "middle" && W < 960); $("#district").textContent = slim ? near(own, true) : own; } main.style.setProperty("--k-margin", `${G.m}px`);
  keyOf(); $("#tell").style.width = G.tell.w ? `${G.tell.w}px` : ""; put($("#tell"), G.tell); put($("#key"), G.key);
  if (G.mode === "phone") { const y = G.key.y + $("#key").offsetHeight + 16; put($("#views"), { x: G.m, y }); G.all.y = y + $("#views").offsetHeight + 26; } else put($("#views"), G.views);
  const all = $("#all"); all.style.left = `${G.all.x}px`; all.style.top = `${G.all.y}px`; all.style.width = `${G.all.w}px`; const top = $("#head").offsetHeight + 12, sw = G.all.w / 3, sh = Math.min(104, G.all.sh ?? (G.all.H - top) / 6), tight = sw < 136, nameHigh = 19, r = Math.min(25, (sh - nameHigh - 14) / 2), sz = 2 * r + 2, tall = Math.min(sh - 2, nameHigh + sz + 14);
  $("#grid").style.height = `${sh * 6}px`; $("#grid").classList.toggle("low", r < 17); let k = 0;
  for (const t of tiles.values()) {
    const x = (k % 3) * sw, y = Math.floor(k / 3) * sh; k++; Object.assign(t.el.style, { left: `${x}px`, top: `${y}px`, width: `${sw - 2}px`, height: `${tall}px` }); t.x = x; t.y = y;
    t.label.textContent = near(t.d.name, tight); Object.entries({ width: sz, height: sz, viewBox: `${-sz / 2} ${-sz / 2} ${sz} ${sz}` }).forEach(([a, b]) => t.svg.setAttribute(a, b)); centers.set(t.d.id, [G.all.x + x + 7 + sz / 2, G.all.y + top + y + nameHigh + 5 + sz / 2]);
    t.halves.forEach((p, z) => { const q = z ? 1 : -1; p.setAttribute("d", `M${f(-r)} ${q * .8}L0 ${f(q * (r + .8))}L${f(r)} ${q * .8}Z`); });
  }
  const end = G.all.y + top + sh * 6; G.H ??= end + 84; main.style.height = `${G.H}px`; art.setAttribute("width", W); art.setAttribute("height", G.H);
  for (const [id, el] of [[v.district, $("#ring")], [v.vs, $("#ring2")]]) { const t = tiles.get(id); Object.assign(el.style, { width: `${sw - 2}px`, height: `${tall}px`, transform: `translate(${t.x}px,${t.y}px)` }); }
  /* the years and the squares at this size */
  const X = (i) => X0() + i * 2 * G.h, tiny = G.h < 17; M.years.forEach((y, i) => { const c = columns.get(y); for (const [t, dy] of [[c.w, -15.5], [c.n, 4.5], [c.m, 24.5]]) { t.setAttribute("x", f(X(i))); t.setAttribute("y", dy); } });
  for (const H of Object.values(handles)) { H.w.setAttribute("y", -14.5); H.n.setAttribute("y", 4.5); H.m.setAttribute("y", 22); }
  const fl = band.querySelector(".floor"); for (const [a, b] of Object.entries({ x: X(0) - G.h, y: -G.band / 2, width: 2 * n * G.h, height: G.band })) fl.setAttribute(a, b);
  const left = X(0) - G.h - 12, near2 = G.mode === "wide" || plane() && G.mode === "wide";
  for (const [i, t] of [...band.querySelectorAll(".side")].entries()) { t.setAttribute("x", near2 ? left : X(0) - G.h); t.setAttribute("y", near2 ? (i ? 24.5 : -14) : i ? G.band / 2 + (G.mode === "phone" ? 76 : 92) : -G.band / 2 - (G.mode === "phone" ? 62 : 78)); t.setAttribute("text-anchor", near2 ? "end" : "start"); t.style.display = !near2 && plane() ? "none" : ""; }
  const u = band.querySelector(".unit"); u.setAttribute("x", left); u.setAttribute("y", 4.5); u.style.display = near2 ? "" : "none";
  const g = Math.max(.6, G.h * .035); for (const c of cells) { c.p.setAttribute("d", diamond(G.h - g) + (c.hole ? diamond(G.h * .66) : "")); c.hole?.setAttribute("d", diamond(G.h * .7)); } quilt.dataset.t = "";
  /* the year that is not final is hollow, and says so along its own edge */
  const e = M.years.findIndex(early), i = Math.min(G.mode === "phone" ? 4 : 5, e - 1); if (e > 0) { soon.setAttribute("x", f(X0() + (i + e + 1) * G.h + 9)); soon.setAttribute("y", f(G.cy - G.band / 2 - (e - i) * G.h + 1)); soon.textContent = `${[...M.early].join(", ")}, preliminary`; }
}
function keyOf() {
  const n = small(), sign = (c) => s("svg", { width: 18, height: 18, viewBox: "-9 -9 18 18", "aria-hidden": "true" }, s("path", { class: c, d: diamond(8.5) })), at = [-4, -3, -2, -1, 0, 1, 2, 3, 4];
  const e = G.mode === "middle" ? 16.5 : 21, w = 8 * e + 20, ramp = s("svg", { class: "ramp", width: w, height: 58, viewBox: `0 0 ${w} 58`, role: "img", "aria-label": `Shorter to longer in the later year, ${FULL} years or more at each end` }, s("text", { x: 0, y: 12 }, "Shorter"), s("text", { x: w, y: 12, "text-anchor": "end" }, "Longer"), at.flatMap((c, i) => [dyed(s("path", { transform: `translate(${10 + i * e} 29)`, d: diamond(e * .457) }), c), i % 2 ? "" : s("text", { x: 10 + i * e, y: 55, "text-anchor": "middle" }, Math.abs(c) === FULL ? `${FULL}+` : Math.abs(c))]));
  const pick = named(cutoff, n ? yearsOf(n) : "0.1 years"), row = (m, ...t) => h("p", {}, m, h("span", {}, ...t));
  if ($("#least[aria-expanded=true]")) return; const was = document.activeElement?.id === "least";
  $("#key").replaceChildren(h("h2", {}, "Change in years,", h("br"), "no margin of error given"), ramp, row(sign("same"), "Change under ", pick), plane() ? row(s("svg", { width: 18, height: 18, viewBox: "-9 -9 18 18", "aria-hidden": "true" }, s("path", { class: "trail own", d: "M-7 4L0 -4L7 2" }), ...[[-7, 4], [0, -4], [7, 2]].map(([cx, cy]) => s("circle", { class: "knot", cx, cy, r: 2 }))), `${near(name(V().district), true)}: every year`) : "");
  if (was) $("#least").focus({ preventScroll: true });
}
function render(changed) {
  const v = V(); if (changed?.length === 1 && changed[0] === "list") { page(); return; }
  if (changed) refused = ""; $("#note").textContent = refused; G = { ...G, mode: modeOf($("#app").clientWidth) }; tell(); place(); tell();
  clearTimeout(render.turn); const turning = [];
  for (const c of cells) { const k = M.change(M.D.get(v.district), c.sex, c.a, c.b), w = way(k); if (c.k && w && c.k === -w && !still.matches) { turning.push([c, k]); dyed(c.el, 0, "cell "); } else dyed(c.el, k, "cell "); c.k = w; } // from blue to rust by way of gray, never through purple
  if (turning.length) render.turn = setTimeout(() => turning.forEach(([c, k]) => dyed(c.el, k, "cell ")), 240);
  const a = v.from, b = v.to; for (const [id, p] of points) { const d = M.D.get(id); p.el.classList.toggle("early", early(b)); dyed(p.u, M.change(d, "women", a, b)); dyed(p.l, M.change(d, "men", a, b)); }
  mini(); for (const [id, t] of tiles) if (t.d.has) { t.el.setAttribute("aria-pressed", String(id === v.district)); t.el.classList.toggle("versus", id === v.vs); }
  for (const x of document.querySelectorAll("#views button")) { x.setAttribute("aria-pressed", String(x.dataset.view === v.view)); }
  dots.prepend(points.get(v.district).el, points.get(v.vs).el); // the chosen two lie under the others, larger, so none is hidden
  if (changed?.includes("view") && !still.matches) { const m = $("#app"); m.classList.add("moving"); clearTimeout(render.m); render.m = setTimeout(() => m.classList.remove("moving"), 470); }
  icons(); aim(held || changed === undefined ? 0 : 560); rows(); page();
  document.title = `Life expectancy, ${name(v.district)} district, ${a} to ${b}`;
  if (changed && !held) { clearTimeout(render.t); render.t = setTimeout(() => announce(`${name(v.district)}, ${a} to ${b}: women ${signed(M.change(M.D.get(v.district), "women", a, b))} years, men ${signed(M.change(M.D.get(v.district), "men", a, b))} years. ${SEX.map((x) => { const n = M.against(M.D.get(v.district), x, b, small()); return `${b} against ${n[3]} earlier years, ${x}: ${n[0]} longer, ${n[1]} under ${amount()}, ${n[2]} shorter.`; }).join(" ")}`), 500); }
}
/* the switch is drawn from what is on the page now */
function icons() {
  const [one, all] = document.querySelectorAll("#views svg"), v = V(), d = M.D.get(v.district), g = 5, ys = [0, 1, 2, 3, 4].map((i) => M.years[Math.round(i * (M.years.length - 1) / 4)]), r = 3.3;
  one.replaceChildren(...SEX.flatMap((x, z) => ys.flatMap((a, i) => ys.slice(i + 1).map((b, k) => { const j = i + 1 + k; return dyed(s("path", { transform: `translate(${(i + j - 4) * r} ${(z ? 1 : -1) * ((j - i) * r + .8)})`, d: diamond(r - .3) }), M.change(d, x, a, b)); }))));
  const p = M.all.map((e) => [M.change(e, "men", v.from, v.to), M.change(e, "women", v.from, v.to), e.id]).filter((e) => e[0] !== null && e[1] !== null), m = Math.max(...p.flatMap((e) => [Math.abs(e[0]), Math.abs(e[1])]), 1);
  all.replaceChildren(s("path", { class: "axis", d: "M-16 0H16M0 -16V16" }), ...p.map((e) => dyed(s("path", { transform: `translate(${f(e[0] / m * 14)} ${f(-e[1] / m * 14)})`, d: diamond(2.3) }), e[1])));
}
function page() { acts.changed(!Object.keys(DEFAULTS).every((k) => k === "list" || String(V()[k]) === String(DEFAULTS[k]))); }

/* ---------- choosing ---------- */
async function places(by, which) {
  const v = V(), out = h("p", { class: "here" }, name(v[which])), pickOne = (id) => { closeSheet(true); if (which === "district") choose(id); else if (id === v.district) state.set({ district: v.vs, vs: id }); else state.set({ vs: id }); setTimeout(() => $(which === "vs" ? "#vs" : "#district")?.focus({ preventScroll: true }), 0); };
  geo ??= await loadGeo("planning-districts"); const shapes = geo.features.map((x) => ({ id: x.properties.id.split("42101-")[1], rings: x.geometry.type === "Polygon" ? x.geometry.coordinates : x.geometry.coordinates.flat() })), pts = shapes.flatMap((x) => x.rings.flat()), W = 300, c = Math.cos(40 * Math.PI / 180);
  const x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1])), k = (W - 8) / ((x1 - x0) * c), H = (y1 - y0) * k + 8;
  const areas = new Map(), show = (id) => { out.textContent = M.D.has(id) ? `${name(id)}${M.D.get(id).has ? "" : ", not published"}` : ""; for (const [q, p] of areas) p.classList.toggle("on", q === id); };
  const map = s("svg", { width: W, height: f(H), viewBox: `0 0 ${W} ${f(H)}`, "aria-hidden": "true", onpointerleave: () => show(v[which]) }, shapes.map((x) => { const p = s("path", { class: M.D.get(x.id)?.has ? "" : "gone", "data-area": x.id, d: x.rings.map((r) => `M${r.map((q) => `${f((q[0] - x0) * c * k + 4)} ${f((y1 - q[1]) * k + 4)}`).join("L")}Z`).join("") }); areas.set(x.id, p); p.onpointerenter = () => show(x.id); p.onclick = () => { if (M.D.get(x.id)?.has) pickOne(x.id); }; return p; }));
  const rowsOf = h("div", { class: "names" }, [...M.all].sort((a, b) => a.name.localeCompare(b.name)).map((d) => h("button", { type: "button", class: "k-row", "data-pick": d.id, "aria-pressed": String(d.id === v[which]), onpointerenter: () => show(d.id), onfocus: () => show(d.id), onclick: () => pickOne(d.id) }, d.name)), [...M.D.values()].filter((d) => !d.has).map((d) => h("p", { class: "k-none" }, `${d.name}, not published`)));
  openSheet(by, h("div", { class: "places", role: "dialog", "aria-label": which === "vs" ? "District to compare" : "District" }, h("div", { class: "map" }, out, map), rowsOf)); show(v[which]);
}
function amounts(by) { openSheet(by, h("div", { role: "dialog", "aria-label": "Smallest change to count" }, STEPS.map((n) => h("button", { type: "button", class: "k-row", "data-least": n, "aria-pressed": String(n === small()), onclick: () => { closeSheet(true); state.set({ least: n }); $("#least").focus({ preventScroll: true }); } }, n ? `Under ${yearsOf(n)}` : "Under 0.1 years: count every change")))); }

/* ---------- lists, source, download ---------- */
/** The sentence to cite: both districts in both years, the later year against every one before it, then the districts, what is missing and who published it. */
function cite() {
  const v = V(), a = v.from, b = v.to, soon = (y) => (early(y) ? " (preliminary)" : ""), two = [v.district, v.vs].map((id) => M.D.get(id)), says = (n) => `${n[0]} longer, ${n[1]} under ${amount()}, ${n[2]} shorter`, past = M.years.indexOf(b), gone = [...M.D.values()].filter((d) => !d.has).map((d) => d.name).join(", ");
  return [`Life expectancy at birth in Philadelphia planning districts, ${a} and ${b}${soon(b)}.`,
    ...two.map((d) => `${d.name}: ${SEX.map((x) => { const c = M.change(d, x, a, b); return c === null ? `${x} not published` : `${x} ${age(M.at(d, x, a))} and ${age(M.at(d, x, b))} years, ${signed(c)}`; }).join("; ")}.`),
    `Philadelphia as a whole: ${SEX.map((x) => `${x} ${age(M.at(M.city, x, a))} and ${age(M.at(M.city, x, b))} years, ${signed(M.change(M.city, x, a, b))}`).join("; ")}.`,
    `${b} against ${past} earlier ${past === 1 ? "year" : "years"}: ${two.flatMap((d) => SEX.map((x) => `${d.name} ${x}: ${says(M.against(d, x, b, small()))}`)).join("; ")}.`,
    `${M.all.length} districts, ${a} to ${b}: ${SEX.map((x) => `${x}: ${says(M.three(M.all.map((d) => M.change(d, x, a, b)), small()))}`).join("; ")}.`,
    `Single-year figures for residents; the City gives no margin of error.${gone ? ` ${gone} is not published.` : ""} Source: ${source.publisher}, ${source.title}, and ${wholeSource.title}, updated ${fmt.date(source.updated)}.`].join(" ");
}
const val = (v) => v ?? NONE;
function rows() {
  const v = V(), a = v.from, b = v.to, years = [[a, b]];
  districts.set({ chosen: v.district, rows: [...M.D.values(), M.city].map((d) => ({ id: d.id, d, a, b, name: d === M.city ? "Philadelphia, whole city" : d.name, w: M.change(d, "women", a, b), m: M.change(d, "men", a, b), wa: M.at(d, "women", a), wb: M.at(d, "women", b), ma: M.at(d, "men", a), mb: M.at(d, "men", b) })) });
  const d = M.D.get(v.district); pairs.set({ chosen: `${a}-${b}`, rows: M.years.flatMap((p, i) => M.years.slice(i + 1).map((z) => ({ id: `${p}-${z}`, d, a: p, b: z, name: `${p} to ${z}${early(z) ? ", preliminary" : ""}`, w: M.change(d, "women", p, z), m: M.change(d, "men", p, z), wa: M.at(d, "women", p), wb: M.at(d, "women", z), ma: M.at(d, "men", p), mb: M.at(d, "men", z) }))) });
}
const cols = (first) => [{ id: "name", head: first, value: (r) => r.name, width: 150 }, ...[["w", "Women, change"], ["m", "Men, change"]].map(([id, t]) => ({ id, head: t, unit: "years", decimals: 1, always: true, value: (r) => val(r[id]), show: (x) => signed(x), order: ["largest loss first", "largest gain first"] })), ...[["wb", "Women, later year"], ["mb", "Men, later year"]].map(([id, t]) => ({ id, head: t, unit: "years", decimals: 1, value: (r) => val(r[id]) }))];
const past = (r) => h("table", { class: "past" }, h("caption", { class: "sr-only" }, `${r.d.name}, every year`), h("thead", {}, h("tr", {}, ["Year", "Women", "Men"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, M.years.map((y) => h("tr", { class: y === r.a || y === r.b ? "on" : "" }, h("th", { scope: "row" }, `${y}${M.early.has(y) ? ", preliminary" : ""}`), SEX.map((x) => h("td", {}, age(M.at(r.d, x, y))))))));
const record = (r) => ({ ids: [r.d === M.city ? ["County FIPS", "42101"] : ["District ID", `42101-${r.d.id}`]], facts: [["Status", r.d.has ? `${r.a} final, ${r.b} ${M.early.has(r.b) ? "preliminary" : "final"}` : "No life expectancy published"], ["Range around the figures", r.d.y[r.b]?.women_low ? `women ${age(r.d.y[r.b].women_low)} to ${age(r.d.y[r.b].women_high)}` : "none given by the City"]], links: [["City of Philadelphia data", (r.d === M.city ? wholeSource : source).url], ["Data Commons", commons("?view=measures")]], more: r.d.has ? past(r) : undefined });
function save() {
  const v = V(), both = [v.district, v.vs].map((id) => M.D.get(id)), byYears = pairs.isOpen || (!districts.isOpen && !plane()), T = byYears ? pairs : districts, raw = (x, w) => (r) => val(M.raw(r.d, x, r[w])), apart = (x) => (r) => { const p = M.raw(r.d, x, r.a), q = M.raw(r.d, x, r.b); return p === null || q === null ? NONE : q - p; };
  download({ file: byYears ? `life-expectancy-${v.district}-and-${v.vs}-every-pair-of-years` : `life-expectancy-districts-${v.from}-${v.to}`, what: byYears ? `Life expectancy at birth, ${name(v.district)} and ${name(v.vs)} planning districts, Philadelphia, change between every pair of years` : `Life expectancy at birth by Philadelphia planning district, ${v.from} to ${v.to}`,
    choices: { District: name(v.district), "Compared with": name(v.vs), Years: `${v.from} to ${v.to}`, "Smallest change counted": amount(), Answer: cite() }, shown: byYears ? `${name(v.district)}, ${name(v.vs)} and Philadelphia as a whole, each: ${T.says}` : T.says, dates: `Calendar years ${M.years[0]} to ${M.years.at(-1)}; ${[...M.early].join(", ") || "none"} preliminary`, source: [`${source.publisher}, ${source.title}`, source.url, `${wholeSource.publisher}, ${wholeSource.title}`, wholeSource.url],
    definitions: ["Life expectancy at birth: years a newborn would live if the death rates of that year and district lasted a lifetime", "Change: later year less earlier year; the page subtracts the figures as shown, to one decimal, and this file gives both that change and the unrounded one", "Philadelphia, whole city: the City’s own citywide figure, not an average of the districts", "The City gives no margin of error with these figures; changes of 1 year or more between neighboring years are common", "The City’s Health of the City tables give other figures for 2020 and 2021, which are not used here"],
    columns: [{ head: "Place", value: (r) => (r.d === M.city ? "Philadelphia, whole city" : r.d.name) }, { head: "Earlier year", value: (r) => String(r.a) }, { head: "Later year", value: (r) => String(r.b) }, { head: "Later year status", value: (r) => (M.early.has(r.b) ? "preliminary" : "final") }, ...SEX.flatMap((x) => { const X = x === "women" ? "Women" : "Men"; return [{ head: `${X}, earlier year`, unit: "years", value: raw(x, "a") }, { head: `${X}, later year`, unit: "years", value: raw(x, "b") }, { head: `${X}, change as shown`, unit: "years", value: (r) => val(M.change(r.d, x, r.a, r.b)) }, { head: `${X}, change unrounded`, unit: "years", value: apart(x) }, { head: `${X}, counted as`, value: (r) => { const w = way(M.change(r.d, x, r.a, r.b)); return w === null ? NONE : w > 0 ? "longer" : w < 0 ? "shorter" : `change under ${amount()}`; } }]; })], rows: byYears ? [...both, M.city].flatMap((d) => T.rows.map((r) => ({ ...r, d }))) : T.rows });
}

try {
  const [life, names, [src, all], whole] = await Promise.all([q("life"), q("names"), q("source"), q("city"), document.fonts.load('600 13px "IBM Plex Sans"'), document.fonts.load('400 13px "IBM Plex Sans"')]);
  M = build(life, names, whole); source = src; wholeSource = all; G = layout($("#app").clientWidth, innerHeight, M.years.length, V().view, 0);
  districts = list({ name: "Districts", things: ["place", "places"], columns: cols("Place"), sort: ["w", "down"], needs: 860, keep: true, record, search: (r) => r.d.id.replaceAll("-", " "), where: (id) => tiles.get(id)?.el, onchoose: (id) => { if (id && M.D.get(id)?.has) choose(id); }, onpoint: (id) => light(id && M.D.get(id)?.has ? id : null) });
  pairs = list({ name: "Pairs of years", things: ["pair of years", "pairs of years"], columns: cols("Years"), sort: ["w", "down"], needs: 860, keep: true, record, where: () => handles.from.el, onchoose: (id) => { if (id) { const [from, to] = id.split("-").map(Number); state.set({ from, to }); } }, onpoint: (id) => { peek = id ? id.split("-").map(Number) : null; quick(); } });
  acts = corner({ list: [pairs, districts], reset: () => { peek = null; const open = V().list; state.reset(); if (open) state.set({ list: open }, { replace: true }); }, download: save, source: () => ({ cite: cite(), from: [[link(source.title, source.url), `, ${source.publisher}, updated ${fmt.date(source.updated)}`], [link(wholeSource.title, wholeSource.url), `, ${wholeSource.publisher}, updated ${fmt.date(wholeSource.updated)}`]], counted: [`Life expectancy at birth for ${M.all.length} of ${M.D.size} planning districts, women and men, each calendar year from ${M.years[0]} to ${M.years.at(-1)}. ${[...M.D.values()].filter((d) => !d.has).map((d) => d.name).join(", ")} has no published figure.`, "Philadelphia is the City’s own citywide figure, not an average of the districts. It counts every resident’s death, also those in no district.", "It is the years a newborn would live if that year’s death rates lasted a lifetime.", (() => { const c = M.all.flatMap((d) => SEX.flatMap((x) => M.years.slice(1).map((y, i) => M.change(d, x, M.years[i], y)))).filter((v) => v !== null); return `The City gives no margin of error. From one year to the next, ${c.filter((v) => Math.abs(v) >= 1).length} of ${c.length} changes are 1 year or more.`; })(), "The City’s Health of the City tables give other figures for 2020 and 2021. They are not used here."], marks: ["The small districts stand roughly as on the map."], credit: wholeSource.notice }) });
  $("#app").append(acts.el); setUp();
  { const d = M.D.get(V().district); if (d && !d.has) refused = `${d.name}: not published`; }
  mend(state, (v) => { const known = (id, d) => (M.D.get(id)?.has ? id : d), y = (n, d) => (M.years.includes(n) ? n : d); let from = y(v.from, 2019), to = y(v.to, 2024); if (from >= to) [from, to] = from > to ? [to, from] : [2019, 2024]; const district = known(v.district, "north"); let vs = known(v.vs, "central"); if (vs === district) vs = district === "central" ? "north" : "central"; return { district, vs, from, to, view: v.view === "districts" ? "districts" : "years", least: STEPS.includes(v.least) ? v.least : 1, list: ["years", "districts"].includes(v.list) ? v.list : "" }; });
  for (const [l, id] of [[pairs, "years"], [districts, "districts"]]) l.onopen = (is) => { if (is) state.set({ list: id }, { replace: true }); else if (V().list === id) state.set({ list: "" }, { replace: true }); };
  state.subscribe((_, changed) => { peek = null; render(changed ?? null); }); render(); if (V().list) (V().list === "years" ? pairs : districts).open(acts.list, { quiet: true });
  let t; const again = () => { clearTimeout(t); t = setTimeout(() => { if (G.W !== $("#app").clientWidth || G.seen !== innerHeight) render(); }, 60); }; addEventListener("resize", again); new ResizeObserver(again).observe($("#app"));
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("live"))); ready();
} catch (e) { fail(e); }
