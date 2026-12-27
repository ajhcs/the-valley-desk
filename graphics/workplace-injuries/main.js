// Hospital staff hurt or made ill: ten years for two hospitals, one year opened to a mark for every case, or every hospital in one year.
import { q, createState, h, s, fmt, announce, ready, fail, COUNTIES } from "../shared/page.js";
import { corner, openSheet, closeSheet, sheetOpen, find as findLine, link, mend } from "../shared/corner.js";
import { list as things, key, answer, download, figure, gap, gapMark, UNREPORTED, nearest } from "../shared/evidence.js";
import { find, matches, entity } from "../shared/names.js";
import { build, limits, rateOf, YEARS, TYPES, PARTS, ROTHMAN, HUP } from "./model.js";
import { lay, cells } from "./layout.js";

const HOME = { hospital: "hospital-of-the-university-of-pennsylvania", with: "temple-university-hospital", year: 2020, view: "", kind: "general", part: "", list: "" };
const NOUN = { "": ["recorded injury or illness", "recorded injuries and illnesses"], injuries: ["recorded injury", "recorded injuries"], breathing: ["recorded breathing illness", "recorded breathing illnesses"], other: ["other recorded illness", "other recorded illnesses"] };
const NAMED = { injuries: "Injury", breathing: "Breathing illness", other: "Other illness" }, DOUBT = gap("withheld", "hours in doubt"), KINDS = { ...TYPES, every: "hospitals" };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), smooth = (u) => u * u * (3 - 2 * u), still = matchMedia("(prefers-reduced-motion: reduce)"), dark = matchMedia("(prefers-color-scheme: dark)");
const app = document.querySelector("#app"), state = createState(HOME);
let data, site, src, L, W = 0, H = 0, phone = false, snug = false, over = "", now = [], anim = 0, prog = 1, under = 0, st = {};

/* ---------- the figures ---------- */
const count = (r) => (st.part ? r[st.part] : r.cases), parts = (r) => PARTS.map((p) => (!st.part || st.part === p ? r[p] : 0)), rate = (r) => (r && !r.doubt ? rateOf(count(r), r.hours) : null);
const fits = (r) => st.kind === "every" || r.site.kind === st.kind;
/** All the hospitals of the kind chosen that filed usable hours that year, taken together. */
const group = (y) => { const l = data.reports.filter((r) => r.year === y && !r.doubt && fits(r)), n = l.reduce((t, r) => t + count(r), 0), hours = l.reduce((t, r) => t + r.hours, 0); return { n: l.length, cases: n, hours, rate: hours ? rateOf(n, hours) : null }; };
const chosen = (r) => r.site === st.a || r.site === st.b, drawn = (y) => data.reports.filter((r) => r.year === y && !r.doubt && (fits(r) || chosen(r))), doubtful = (y) => data.reports.filter((r) => r.year === y && r.doubt && fits(r));
const one = (v) => figure(v, "", 1), ink = (x) => (x === st.a ? "a" : x === st.b ? "b" : ""), noun = (n) => NOUN[st.part][n === 1 ? 0 : 1];
/** Hours that changed by a fifth, repeat the report before or do not fit the staff: one mark, a hatch. */
const shaky = (r) => !!(r.jump || r.same || r.unfit);

/* ---------- what is on the page ---------- */
const wordA = h("button", { id: "a", type: "button", class: "k-word", "data-ink": "a", "aria-haspopup": "dialog", "aria-expanded": "false" }), wordB = h("button", { id: "b", type: "button", class: "k-word", "data-ink": "b", "aria-haspopup": "dialog", "aria-expanded": "false" });
const line = answer(), pics = h("div", { id: "pics", role: "group", "aria-label": "Picture" }), head = h("header", {}, h("h1", {}, "Staff hurt or made ill at ", wordA, " and ", wordB), pics);
const canvas = h("canvas", { "aria-hidden": "true" }), pen = canvas.getContext("2d"), back = s("svg", { "aria-hidden": "true" }), art = s("svg", { "aria-hidden": "true" }), hits = h("div", { id: "hits", role: "group", "aria-label": "Reports" }), tell = h("div", { id: "tell", "aria-hidden": "true", hidden: true });
const slider = h("div", { id: "year", role: "slider", tabindex: 0, "aria-label": "Year", "aria-valuemin": YEARS[0], "aria-valuemax": YEARS.at(-1) }), all = h("button", { id: "all", type: "button", class: "k-word", "aria-haspopup": "listbox", "aria-expanded": "false" }), out = h("button", { id: "out", type: "button", class: "ev-act" });
const allRate = h("b", {}), allBox = h("div", { id: "allbox" }, h("i", { class: "rule" }), all, h("span", { class: "of" }, h("span", { class: "long" }, "in the "), "Philadelphia region"), allRate), fig = h("div", { id: "fig" }, back, canvas, art, hits, slider, allBox, out, line.el, tell), foot = h("footer", {});
app.append(head, fig, foot);

const css = (n) => getComputedStyle(app).getPropertyValue(n).trim();
/** Three inks for each hospital, from injury to breathing illness, and three greys for the rest. */
let inks = {};
const readInk = () => { const probe = h("i"); app.append(probe); const get = (v) => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; }; inks = Object.fromEntries(["a", "b", "r"].map((k) => [k === "r" ? "" : k, [`--${k}-1`, `--${k}-3`, `--${k}-2`, `--${k}-stroke`].map(get)])); probe.remove(); };

/* ---------- the marks ---------- */
const idOf = (b) => b.id ?? b.key, mix = (p, n, u) => p.map((v, i) => v + (n[i] - v) * u);
/** A report keeps its place in the eye: a block starts from where the same report stood, or its place in the pair, or its hospital. */
function travel(next) {
  if (prog < 1) for (const b of now) { b.box = mix(b.from.box, b.box, prog); b.bands = b.bands.map((q, i) => mix(b.from.bands[i], q, prog)); b.shown = b.from.shown + ((b.kinds ? 1 : 0) - b.from.shown) * prog; }
  const by = (f) => new Map(now.filter((b) => f(b)).map((b) => [f(b), b])), same = by(idOf), role = by((b) => b.role && `${b.role}${b.year}${b.id ? "~" : ""}`), whose = by((b) => (b.up ? "" : b.r.site.id)), used = new Set();
  const take = (b) => { for (const o of [same.get(idOf(b)), role.get(b.role && `${b.role}${b.year}${b.id ? "~" : ""}`), !b.up && whose.get(b.r.site.id)]) if (o && !used.has(o)) { used.add(o); return o; } return null; };
  const flat = (b) => (b.up ? [b.box[0], b.box[1] + b.box[3], b.box[2], 0] : [b.box[0], b.box[1], 0, b.box[3]]), blocks = next.map((b) => ({ ...b, kinds: b.open && b.legible ? cells(parts(b.r)) : null }));
  for (const b of blocks) { const o = take(b); b.from = o ? { box: o.box, bands: o.bands, shown: o.shown ?? (o.kinds ? 1 : 0), kinds: o.kinds, cols: o.cols } : { box: flat(b), bands: b.bands.map(() => flat(b)), shown: b.kinds ? 1 : 0 }; if (!b.kinds && b.from.kinds) Object.assign(b, { old: b.from.kinds, oldCols: b.from.cols }); }
  const gone = now.filter((o) => !used.has(o)).map((o) => ({ ...o, from: { box: o.box, bands: o.bands, shown: o.kinds ? 1 : 0 }, box: flat(o), bands: o.bands.map(() => flat(o)) }));
  cancelAnimationFrame(anim); now = blocks; prog = 1; canvas.dataset.legible = now.every((b) => !b.open || b.legible) ? "yes" : "bands"; canvas.dataset.marks = blocks.reduce((t, b) => t + (b.kinds?.length ?? 0), 0);
  if (still.matches || !W) { fig.classList.remove("turning"); return paint(blocks, 1); }
  const time = parseFloat(css("--m-move")) * 1000 || 560, t0 = performance.now(), step = () => { const u = clamp((performance.now() - t0) / time, 0, 1); prog = smooth(u); paint([...gone, ...blocks], prog); fig.classList.toggle("moving", u < 1); fig.dataset.moving = u < 1 ? "1" : ""; if (u >= 1) fig.classList.remove("turning"); if (u < 1) anim = requestAnimationFrame(step); }; step();
}
/** A stroke for an injury, a disc for a breathing illness, an open diamond for another illness. */
function shape(p, x, y, c) {
  if (p === 0) { const r = c * .26; pen.moveTo(x - r, y + r); pen.lineTo(x + r, y - r); } else if (p === 1) { pen.moveTo(x + c * .43, y); pen.arc(x, y, c * .43, 0, 7); } else { const r = c * .4; pen.moveTo(x, y - r); pen.lineTo(x + r, y); pen.lineTo(x, y + r); pen.lineTo(x - r, y); pen.closePath(); }
}
function field(b, box, kinds, cols, col) {
  const n = kinds.length, cw = box[2] / cols, ch = n >= 3 * cols ? box[3] / (n / cols) : Math.min(b.row ?? cw, cw), c = Math.min(cw, ch), bottom = box[1] + box[3];
  for (const p of [0, 1, 2]) { pen.beginPath(); kinds.forEach((k, i) => { if (k === p) shape(p, box[0] + ((i % cols) + .5) * cw, bottom - (Math.floor(i / cols) + .5) * ch, c); }); if (p === 1) { pen.fillStyle = col[1]; pen.fill(); } else { pen.strokeStyle = p ? col[1] : col[3]; pen.lineWidth = p ? Math.max(1.2, c * .12) : Math.max(1.2, c * .24); pen.lineCap = p ? "butt" : "round"; pen.stroke(); } }
}
function paint(blocks, u) {
  const d = Math.max(1, devicePixelRatio); if (canvas.width !== Math.round(W * d) || canvas.height !== Math.round(H * d)) { canvas.width = Math.round(W * d); canvas.height = Math.round(H * d); }
  pen.setTransform(d, 0, 0, d, 0, 0); pen.clearRect(0, 0, W, H);
  for (const b of blocks) {
    const box = b.from ? mix(b.from.box, b.box, u) : b.box, shown = b.from ? b.from.shown + ((b.kinds ? 1 : 0) - b.from.shown) * u : b.kinds ? 1 : 0, col = inks[b.role], kinds = b.kinds ?? b.old;
    if (shown < 1) { pen.globalAlpha = 1 - shown; b.bands.forEach((q, p) => { const [x, y, w, t] = b.from ? mix(b.from.bands[p], q, u) : q; if (w < .05 || t < .05) return; pen.fillStyle = col[p]; const x0 = Math.round(x * d) / d, y0 = Math.round(y * d) / d; pen.fillRect(x0, y0, Math.max(1 / d, Math.round((x + w) * d) / d - x0), Math.max(1 / d, Math.round((y + t) * d) / d - y0)); }); }
    if (shown > 0 && kinds?.length) { pen.globalAlpha = shown; field(b, box, kinds, b.kinds ? b.cols : b.oldCols, col); }
  }
  pen.globalAlpha = 1;
}

/* ---------- letters, lines and what can be touched ---------- */
const T = (x, y, text, o = {}) => s("text", { x, y, ...o }, text), R = (x, y, w, t, c) => s("rect", { x, y, width: Math.max(0, w), height: Math.max(0, t), class: c }), P = (c, d) => s("path", { class: c, d });
const hatch = (id, c) => s("pattern", { id, width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { class: c, d: "M0 0V5" }));
const sums = { count, kinds: parts, group, drawn }, cap = (t) => t[0].toUpperCase() + t.slice(1), yr = (y) => (phone ? `’${String(y).slice(2)}` : y);
/** The rate if the same cases had taken the hours of the report before. */
const before = (r) => one(rateOf(count(r), r.before.hours));
function letters() {
  const v = st, g = group(v.year), kids = [s("defs", {}, hatch("doubt", "h-paper"), hatch("doubt-a", "h-a"), hatch("doubt-b", "h-b"))];
  const name = `${cap(noun(2))} per 200,000 hours`;
  for (const y of YEARS) if (y !== v.year) kids.push(T(L.at(y), L.view === "years" ? L.foot + 21 : H - 17, yr(y), { "text-anchor": "middle", class: "yr" }));
  back.setAttribute("viewBox", `0 0 ${W} ${H}`); back.replaceChildren(...(L.view === "years" ? [phone ? P("opens", `M${L.at(v.year) - 16} ${L.foot + 36}h32L${W} ${L.over - 46}H0Z`) : null, ...L.ticks.map((t) => t.t ? P("grid", `M${L.L} ${t.at}H${W}`) : null)] : L.ticks.map((t) => t.t ? P("grid", `M${t.at} ${L.T - 6}V${L.foot}`) : null)).filter(Boolean));
  if (L.view === "years") {
    for (const t of L.ticks) kids.push(t.t ? null : P(t.t ? "grid" : "zero", `M${L.L} ${t.at}H${W}`), T(L.L - 8, t.at + 4, fmt.n(t.t, t.t % 1 ? 1 : 0), { class: "tick", "text-anchor": "end" }));
    kids.push(T(0, 14, name, { class: "axis-name" }));
    const lineAt = (y) => L.rate(group(y).rate ?? -99);
    for (const b of L.blocks) if (!b.open && shaky(b.r)) kids.push(R(...b.box, "doubtful"));
    // The same cases over the hours of the report before: the hours in question are hatched, beside the block or above it.
    for (const b of L.blocks) if (b.open) {
      const [x, y, w, t] = b.box, base = y + t, c = b.role;
      kids.push(P(`span ${c}`, `M${x} ${base + 6}v6M${x + w} ${base + 6}v6M${x} ${base + 9}H${x + w}`));
      if (b.was) { const o = b.was, less = o.w > w, rect = less ? [c === "a" ? o.x : x + w, base - o.h, o.w - w, o.h] : [o.x, base - o.h, o.w, o.h - t]; kids.push(R(...rect, `question ${c}`), P(`ghost ${c}`, `M${o.x} ${base}V${base - o.h}H${o.x + o.w}V${base}`));
        const side = less && rect[2] >= (phone ? 54 : 80), lone = less && !side && rect[2] >= 44, start = side || (c === "b") !== lone, tx = side ? rect[0] + 7 : lone ? (c === "a" ? o.x : o.x + o.w) : c === "a" ? o.x + o.w : o.x, top = side ? base - o.h + (phone ? 20 : 26) : base - o.h - (lone ? 40 : 24), how = { class: `was ${c}`, ...(start ? {} : { "text-anchor": "end" }) };
        if (side || lone || !less) kids.push(T(tx, top, before(b.r), { ...how, class: `was big ${c}` }), T(tx, top + 17, `at ${b.r.before.year}`, how), less ? T(tx, top + 33, "hours", how) : null); }
      else if (shaky(b.r)) kids.push(R(x, base + 4, w, 10, `question ${c}`));
    }
    // The group's rate, a step for each year, with paper round it so that it reads on top of the marks.
    let d = ""; YEARS.forEach((y) => { const r = group(y).rate; if (r !== null) d += `M${L.left(y) + 2} ${L.rate(r)}h${L.room(y) - 4}`; }); kids.push(P("halo", d), P("group", d));
    // The rates of the closed years. Two that stand side by side move apart; one that would touch the group's line stands over it.
    const peak = new Set(["a", "b"].flatMap((k) => { const l = L.blocks.filter((b) => b.role === k && !b.id).sort((p, q) => p.year - q.year), hi = [...l].sort((p, q) => rate(q.r) - rate(p.r))[0]; return [l[0], l.at(-1), hi]; })), roomy = L.slot >= 52;
    const slim = L.blocks.filter((b) => !b.open && (roomy || peak.has(b))).map((b) => ({ b, x: b.box[0] + b.box[2] / 2, y: b.box[1] - 6 }));
    for (const k of slim) { const at = lineAt(k.b.year); if (k.y > at - 4 && k.y - 12 < at + 4) k.y = at - 6; }
    for (const y of YEARS) { const two = slim.filter((k) => k.b.year === y); if (two.length === 2 && Math.abs(two[0].y - two[1].y) < 13) { const close = two[1].x - two[0].x, need = 25; if (close < need) { if (L.slot >= 52) { two[0].x -= (need - close) / 2; two[1].x += (need - close) / 2; } else { const up = two[0].y < two[1].y ? 0 : 1; two[up].y = two[1 - up].y - 13; } } } else if (two.length === 2) { const lo = two[0].y > two[1].y ? 0 : 1, o = two[1 - lo].b; if (two[lo].x > o.box[0] - 13 && two[lo].x < o.box[0] + o.box[2] + 13) two[lo].x = lo ? Math.max(two[lo].x, o.box[0] + o.box[2] + 13) : Math.min(two[lo].x, o.box[0] - 13); } }
    if (!phone) kids.push(...slim.map((k) => T(k.x, k.y, one(rate(k.b.r)), { "text-anchor": "middle", class: `rate ${k.b.role}` })));
    // The last year's other rate, on the page whether that year is open or not.
    const last = L.blocks.find((b) => !b.open && b.year === YEARS.at(-1) && b.was); if (last && !phone) { const [x, , w] = last.box, y = L.foot - last.was, top = Math.min(...slim.filter((k) => k.b.year === last.year).map((k) => k.y)) - 34, c = last.role; kids.push(P(`tickmark ${c}`, `M${x - 3} ${y}H${x + w + 3}`), T(x - 2, top, `${before(last.r)} at`, { class: `rate was ${c}` }), T(x - 2, top + 16, `${last.r.before.year} hours`, { class: `rate was ${c}` })); }
    // The rates of the open year, the largest figures in the drawing.
    for (const b of L.blocks) if (b.open) { const [x, y, w] = b.box, at = phone ? -99 : lineAt(b.year), up = b.was && b.was.w <= w, left = b.role === "a"; let ty = Math.min(y, b.top) - 11; if (ty > at - 6 && ty - 30 < at + 6) ty = at - 9; kids.push(T(!up ? x : left ? b.was.x - 7 : b.was.x + b.was.w + 7, ty, one(rate(b.r)), { class: `own ${b.role}${up && w - b.was.w < 84 ? " less" : ""}`, "text-anchor": up && left ? "end" : "start" })); b.head = ty - 34; }
    for (const n of L.none) if (!n.r || n.r.doubt) { const size = n.open ? 28 : 14, m = gapMark(n.r ? DOUBT : UNREPORTED, size); m.setAttribute("x", n.x - size / 2); m.setAttribute("y", n.y - size / 2); m.setAttribute("class", `none ${n.role}`); kids.push(m); }
    if (phone) { kids.push(P("zero", `M0 ${L.base}H${W}`)); }
    kids.push(...plume());
  } else {
    for (const t of L.ticks) kids.push(t.t ? null : P("zero", `M${t.at} ${L.T - 6}V${L.foot}`), T(t.at, L.T - 12, fmt.n(t.t, t.t % 1 ? 1 : 0), { class: "tick", "text-anchor": "middle" }));
    kids.push(T(0, 14, `${name}${phone ? "" : `, ${v.year}`}`, { class: "axis-name" }));
    for (const b of L.blocks) if (shaky(b.r)) kids.push(R(...b.box, "doubtful"));
    if (g.rate !== null) { const d = `M${L.rate(g.rate)} ${L.T - 6}V${L.foot + 6}`; kids.push(P("halo", d), P("group", d)); }
    // The other rate only for the two hospitals chosen and the one under the pointer, on a line from the end of its own bar.
    for (const b of L.blocks) if (b.was && (b.role || b.key === over)) { const [x, y, w, t] = b.box, m = y + t / 2, end = x + w, d = `M${end} ${m}H${b.was}M${b.was} ${m - Math.max(5, t / 2 + 2)}V${m + Math.max(5, t / 2 + 2)}`; kids.push(P("halo thin", d), P(`joined ${b.role || "any"}`, d), T(b.was > end ? b.was + 7 : Math.max(end, L.rate(g.rate ?? 0)) + 8, m + 4, phone ? before(b.r) : `${before(b.r)} at ${b.r.before.year} hours`, { class: `rate ${b.role}` })); }
    kids.push(...named());
  }
  art.setAttribute("viewBox", `0 0 ${W} ${H}`); art.replaceChildren(...kids.filter(Boolean));
}
/** The breathing illnesses of a year, counted in words beside their own band, wherever the paper beside it is free. */
function plume() {
  if (st.part) return []; const out = [];
  for (const b of L.blocks) if (b.r.breathing >= 10 && b.r.breathing / b.r.cases >= .1 && (!phone || b.open)) {
    const [bx, by, bw] = b.box, band = b.bands[1], y = band[1] + band[3] / 2, big = b.open, half = big ? 26 : 26, wide = big ? (phone ? 104 : 160) : 62;
    if (band[3] < (big ? 30 : 52)) continue; const lineY = phone ? -99 : L.rate(group(b.year).rate ?? -9);
    const clear = (x0, x1) => x0 >= (phone ? 0 : L.L) && x1 <= W && !L.blocks.some((o) => o !== b && !(phone && !o.open) && o.box[0] - 4 < x1 && o.box[0] + Math.max(o.own ?? 0, o.box[2], 26) > x0 && (o.head ?? o.box[1] - 22) < y + half) && !out.some((o) => o.x0 < x1 && o.x1 > x0 && Math.abs(o.y - y) < 60), left = bx - 12, right = bx + bw + 12;
    const x = clear(left - wide, left) ? left : clear(right, right + wide) ? right : null; if (x === null) continue; const end = x === left;
    const lines = big ? [[fmt.n(b.r.breathing), "count"], ["breathing illnesses", "what"]] : [[fmt.n(b.r.breathing), "n"], ["breathing", ""], ["illnesses", ""]]; let ty = y - (big ? 2 : 8);
    if (big && lineY > ty - 34 && lineY < ty + 30) ty = lineY - 34;
    out.push({ x0: end ? x - wide : x, x1: end ? x : x + wide, y, el: s("text", { class: `plume ${b.role}${big ? " open" : ""}`, "text-anchor": end ? "end" : "start" }, lines.map(([t, c], i) => s("tspan", { x, y: ty + (big ? (i ? (phone ? 18 : 24) : 0) : i * 16), class: c }, t))) });
  }
  return out.map((o) => o.el);
}
/** Names beside the rows they belong to: the two chosen, the one touched, both ends of the order, then a few of the largest. A name that has to move keeps a line to its row. */
function named() {
  const l = L.blocks, thick = (b) => b.box[3], mid = (b) => b.box[1] + thick(b) / 2, must = new Set([...l.filter((b) => b.role || b.key === over), ...l.slice(0, 1), ...l.slice(-1)]), size = (b) => (b.role || b.key === over ? 22 : 17);
  const put = [...must].map((b) => ({ b, y: mid(b), h: size(b) })); let more = 0;
  for (const b of [...l].sort((p, q) => q.r.hours - p.r.hours)) { if (more === 5) break; if (must.has(b) || thick(b) < 5 || put.some((p) => Math.abs(p.y - mid(b)) < (p.h + 17) / 2 + 8)) continue; put.push({ b, y: mid(b), h: 17 }); more += 1; }
  put.sort((p, q) => p.y - q.y || l.indexOf(p.b) - l.indexOf(q.b));
  for (let n = 0; n < 60; n++) for (let i = 1; i < put.length; i++) { const p = put[i - 1], o = put[i], need = (p.h + o.h) / 2 - (o.y - p.y); if (need > .01) { p.y -= need / 2; o.y += need / 2; } }
  const up = L.T + 4 - (put[0]?.y ?? 99); if (up > 0) { let floor = -99; for (const p of put) { p.y = Math.max(p.y + (floor < 0 ? up : 0), floor < 0 ? 0 : floor + p.h / 2); floor = p.y + p.h / 2; } }
  L.names = put.map((p) => p.y + p.h / 2);
  return put.flatMap(({ b, y, h: tall }) => { const big = tall === 22, text = s("text", { x: L.L - 22, y: y + (big && !phone ? 5 : 4), "text-anchor": "end", class: `name ${b.role}${big ? " mine" : ""}` }, b.r.site.short, phone ? null : s("tspan", { dx: 7, class: "n" }, one(rate(b.r)))); return [P(`lead ${b.role}`, `M${L.L - 18} ${y}h4L${L.L - 6} ${mid(b)}h4`), text]; });
}
/** Why the hours are in doubt, in a few words. */
const why = (r) => (r.jump ? `Hours ${r.change < 0 ? "down" : "up"} ${Math.round(Math.abs(r.change) * 100)}% on ${r.before.year}${count(r) ? `: ${before(r)} at the ${r.before.year} hours` : ""}` : r.unfit ? `${fmt.n(r.hours / r.staff)} hours each for ${fmt.n(r.staff)} staff` : r.same ? `Hours the same as ${r.before.year}, to the hour` : "");
/** What a closed year says when it is touched, over its own column. */
function point() {
  const b = over && L.view === "years" ? L.blocks.find((o) => o.key === over && !o.open) : null; tell.hidden = !b; if (!b) return;
  tell.replaceChildren(h("b", { class: b.role }, `${b.r.site.short}, ${b.year}`), h("span", {}, `${fmt.n(count(b.r))} ${noun(count(b.r)).replace("recorded ", "")}, ${one(rate(b.r))} per 200,000 hours`), shaky(b.r) ? h("span", { class: "why" }, s("svg", { width: 14, height: 14 }, R(1, 1, 12, 12, `question ${b.role}`)), why(b.r)) : null);
  const w = tell.offsetWidth, t = tell.offsetHeight, x = clamp(b.box[0] + b.box[2] / 2 - w / 2, 0, W - w), y = b.box[1] - 28 - t; tell.style.left = `${x}px`; tell.style.top = `${Math.max(-6, y)}px`; tell.style.translate = y < -6 && x > 0 ? `${b.box[0] - 12 - w - x}px 0` : "";
}
/** One button for each block, in the order of the drawing: arrows move, Enter chooses. The mouse and a finger take the nearest. */
function touch() {
  const held = hits.contains(document.activeElement) ? document.activeElement.dataset.key : null, l = L.blocks.filter((b) => !b.id).sort((p, q) => (L.view === "years" ? p.year - q.year || p.role.localeCompare(q.role) : 0)), first = l.find((b) => b.role === "a" && b.year === st.year) ?? l[0];
  hits.replaceChildren(...l.map((b) => h("button", { type: "button", tabindex: b === first ? 0 : -1, "data-key": b.key, "aria-label": `${b.r.site.name}, ${b.year}: ${fmt.n(count(b.r))} ${noun(count(b.r))}, ${one(rate(b.r))} per 200,000 hours${shaky(b.r) ? `. ${why(b.r)}` : ""}`, "aria-pressed": String(L.view === "years" ? b.year === st.year : !!b.role), style: { left: `${b.box[0]}px`, top: `${b.box[1]}px`, width: `${Math.max(6, b.box[2])}px`, height: `${Math.max(2, b.box[3])}px` }, onclick: () => choose(b), onfocus: (e) => { if (e.target.matches(":focus-visible")) light(b.key); }, onblur: () => light("") })));
  if (held) (hits.querySelector(`[data-key="${CSS.escape(held)}"]`) ?? hits.querySelector("[tabindex='0']"))?.focus({ preventScroll: true });
}
hits.addEventListener("keydown", (e) => { const l = [...hits.children], i = l.indexOf(document.activeElement), to = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (i < 0 || (!to && !["Home", "End"].includes(e.key))) return; e.preventDefault(); const n = l[e.key === "Home" ? 0 : e.key === "End" ? l.length - 1 : clamp(i + to, 0, l.length - 1)]; l[i].tabIndex = -1; n.tabIndex = 0; n.focus(); });
const across = (b, x) => Math.max(b.box[0] - x, x - b.box[0] - b.box[2], 0), gapTo = (b, y) => Math.max(b.box[1] - y, y - b.box[1] - b.box[3], 0);
function near(e) {
  const r = fig.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  if (L.view === "years") { if (phone && y > L.foot + 40) return y > L.over - 40 && y < L.base ? L.blocks.filter((b) => b.open).sort((p, q) => across(p, x) - across(q, x))[0] ?? null : null; if (y < L.T - 34 || y > L.foot + 2 || x < L.L || x > W) return null; const yr = YEARS.find((n) => x < L.left(n) + L.room(n)) ?? YEARS.at(-1), l = L.blocks.filter((b) => b.year === yr && (!phone || !b.open)); return l.sort((p, q) => across(p, x) - across(q, x))[0] ?? { year: yr }; }
  if (y < L.T - 6 || y > L.foot + 2) return null; return [...L.blocks].sort((p, q) => gapTo(p, y) - gapTo(q, y))[0] ?? null;
}
const light = (k) => { if (over === k) return; over = k; fig.querySelector("#hits .on")?.classList.remove("on"); if (k) hits.querySelector(`[data-key="${CSS.escape(k)}"]`)?.classList.add("on"); if (L.view === "all") { letters(); readout(); } point(); table.point(k || null); };
/** Pressing a closed year opens it; pressing the open one opens its report. Among every hospital, a press sets the second. */
function choose(b) { if (L.view === "years") { if (b.year !== st.year) state.set({ year: b.year }); else if (b.key) openRecord(b.key); } else if (b.role) openRecord(b.key); else state.set({ with: b.r.site.id }); }
fig.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" || dragging || e.target.closest("#year, #allbox, #out, .ev-answer")) return; const b = near(e); fig.style.cursor = b ? "pointer" : ""; light(b?.key ?? ""); });
fig.addEventListener("pointerleave", () => light(""));
fig.addEventListener("click", (e) => { if (e.target.closest("#hits button, #allbox, #out, .ev-answer") || dragging) return; const r = fig.getBoundingClientRect(), y = e.clientY - r.top, b = near(e); if (b) return choose(b); const row = L.view === "years" ? [L.foot, L.foot + 40] : [H - 46, H]; if (y >= row[0] && y <= row[1]) state.set({ year: yearAt(e) }); });

/* ---------- the year ---------- */
let dragging = false;
const yearAt = (e) => { const x = e.clientX - fig.getBoundingClientRect().left; return YEARS.find((n) => x < L.left(n) + L.room(n)) ?? YEARS.at(-1); };
slider.addEventListener("pointerdown", (e) => { e.preventDefault(); slider.focus({ preventScroll: true }); slider.setPointerCapture(e.pointerId); let first = true; dragging = true; fig.classList.add("held");
  const move = (m) => { const y = yearAt(m), x = m.clientX - fig.getBoundingClientRect().left; if (y !== st.year) { state.set({ year: y }, { replace: !first }); first = false; } slider.style.left = `${clamp(x, L.left(st.year) + 16, L.left(st.year) + L.room(st.year) - 16)}px`; }, end = () => { slider.removeEventListener("pointermove", move); slider.removeEventListener("pointerup", end); slider.removeEventListener("pointercancel", end); fig.classList.remove("held"); slider.style.left = `${L.at(st.year)}px`; setTimeout(() => { dragging = false; }); }; slider.addEventListener("pointermove", move); slider.addEventListener("pointerup", end); slider.addEventListener("pointercancel", end); });
slider.addEventListener("keydown", (e) => { const to = { ArrowLeft: st.year - 1, ArrowDown: st.year - 1, ArrowRight: st.year + 1, ArrowUp: st.year + 1, Home: YEARS[0], End: YEARS.at(-1) }[e.key]; if (to === undefined) return; e.preventDefault(); if (YEARS.includes(to) && to !== st.year) state.set({ year: to }); });

/* ---------- the answer ---------- */
const span = (r) => limits(count(r)).map((v) => rateOf(v, r.hours)), between = (r) => { const [lo, hi] = span(r); return one(hi) === "<0.1" ? "<0.1" : `${one(lo)}–${one(hi)}`; }, big = (n) => (n >= 999500 ? `${one(n / 1e6)} million` : fmt.n(n));
const doorOf = (r) => r.street.replace(/\b[A-Z]{2,}\b/g, (w) => (/^([NS][EW]|US)$/.test(w) ? w : w[0] + w.slice(1).toLowerCase()));
/** One hospital's figures for the open year, under its own block: the cases, the hours that make its width, and what is wrong with them. */
function row(x) {
  const r = x.by[st.year], name = h("b", { class: "who" }, x.short), box = (...k) => h("div", { class: `who1 ${ink(x) || "any"}` }, name, ...k);
  if (!r) { const near = nearest(Object.keys(x.by).map(Number), st.year); return box(h("span", {}, `No report in ${st.year}`), near ? h("button", { type: "button", class: "ev-act", "data-near": near, onclick: () => state.set({ year: near }) }, `View ${near}`) : null); }
  const n = count(r), seen = h("button", { type: "button", class: "ev-act", "data-open": r.key, onclick: () => openRecord(r.key) }, fmt.n(n)), all = L.view === "all", many = all && !st.part && r.breathing >= 10 && r.breathing / r.cases >= .1;
  const wide = s("svg", { width: 15, height: 10, "aria-hidden": "true", class: "wide" }, P("", all ? "M3 0H12M7.5 0V10M3 10H12" : "M.75 1V9M14.25 1V9M.75 5H14.25"));
  return box(!r.doubt ? h("span", { class: "rate" }, h("b", {}, one(rate(r))), " per 200,000 hours") : null, h("span", {}, seen, ` ${noun(n).replace("recorded ", "")}`, many ? `, ${fmt.n(r.breathing)} breathing` : ""), h("span", { class: "hours" }, wide, `${big(r.hours)} hours${phone ? "" : " worked"}`), r.doubt || shaky(r) ? h("span", { class: "why" }, s("svg", { width: 12, height: 12, "aria-hidden": "true" }, R(1, 1, 10, 10, `question ${ink(x) || "a"}`)), r.doubt ? `Hours in doubt: ${r.doubt}` : why(r)) : null, r.doubt ? null : h("span", { class: "range" }, `95% range ${between(r)}`));
}
/** What has to be known about the hours before the rate is cited, in words: for the citation and for a reader who hears the page. */
function caution(x) {
  const r = x.by[st.year]; if (!r) return ""; const name = `${x.short}’s`;
  if (r.doubt) return `${name} reported hours are ${r.doubt}, so it has no rate.`;
  if (r.jump) return `${name} reported hours ${r.change < 0 ? "fell" : "rose"} ${Math.round(Math.abs(r.change) * 100)}%, from ${big(r.before.hours)} in ${r.before.year}.${count(r) ? ` At the ${r.before.year} hours, its rate would be ${before(r)}.` : ""}`;
  if (r.unfit) return `${name} report gives ${fmt.n(r.staff)} staff, ${fmt.n(r.hours / r.staff)} hours each. Full time is 2,000.`;
  if (r.same) return `${name} reported hours repeat its ${r.before.year} report exactly.`;
  return !st.part && r.breathing >= 10 && r.breathing / r.cases >= .1 ? `${fmt.n(r.breathing)} of ${name} ${fmt.n(r.cases)} cases were breathing illnesses.` : "";
}
const pair = h("span", { class: "figures" }); line.set({ nodes: [pair], text: "" });
function readout() {
  const b = over && L.view === "all" ? L.blocks.find((o) => o.key === over && !o.role) : null, x = b ? b.r.site : st.b;
  pair.replaceChildren(row(st.a), row(x));
  if (L.view === "years") { const at = (role) => (L.blocks.find((k) => k.open && k.role === role) ?? L.none.find((k) => k.open && k.role === role))?.left ?? 0, [a, b] = pair.children, half = (W - 14) / 2;
    for (const c of [a, b]) { c.style.width = phone ? `${half}px` : "max-content"; c.style.maxWidth = phone ? "" : `${half}px`; }
    const bx = phone ? W - half : Math.min(Math.max(at("b"), a.offsetWidth + 28), W - b.offsetWidth), ax = phone ? 0 : clamp(at("a"), 0, bx - a.offsetWidth - 28); a.style.left = `${ax}px`; b.style.left = `${bx}px`; line.el.style.top = `${(L.base ?? L.foot) + (phone ? 20 : 42)}px`; } else line.el.style.top = "";
  if (!b) say([st.a, x].map((o) => { const r = o.by[st.year]; return `${o.short}, ${st.year}: ${!r ? "no report" : `${fmt.n(count(r))} ${noun(count(r))}, ${r.doubt ? "hours in doubt" : `${one(rate(r))} per 200,000 hours`}`}. ${caution(o)}`; }).join(" "));
}
let said, sayAt; const say = (t) => { if (t === said) return; const first = said === undefined; said = t; clearTimeout(sayAt); if (!first) sayAt = setTimeout(() => announce(t), 500); };

/* ---------- words ---------- */
function chooser(word, me, other) {
  const rows = h("div", {}), ids = [...data.sites].sort((p, q) => p.name.localeCompare(q.name)).map((x) => x.id), fill = (t = "") => rows.replaceChildren(...matches(t, ids, { words: (id) => [site.get(id).name, site.get(id).short, `${COUNTIES[site.get(id).county]} County`] }).map((m) => { const x = site.get(m.id), r = x.by[st.year], v = rate(r); return h("button", { type: "button", class: "k-row", "data-id": x.id, "aria-pressed": String(x === st[me]), onclick: () => { closeSheet(true); if (x === st[me]) return; state.set(x === st[other] ? { hospital: st.b.id, with: st.a.id } : { [me === "a" ? "hospital" : "with"]: x.id }); } }, h("span", { class: "who" }, x.name, m.by && m.by !== x.name && m.by !== x.short ? h("small", {}, m.by) : null), h("span", { class: "n" }, v !== null ? one(v) : r ? "in doubt" : "no report")); }));
  const line = findLine({ placeholder: "Hospital", "aria-label": "Find a hospital", oninput: (e) => fill(e.target.value) }); fill();
  openSheet(word, h("div", { class: "pick", role: "dialog", "aria-label": "Hospitals" }, line.el, h("p", { class: "pickhead" }, h("span", {}, `${data.sites.length} hospitals`), h("span", {}, `Per 200,000 hours, ${st.year}`)), rows), { focus: line.input });
}
wordA.onclick = () => chooser(wordA, "a", "b"); wordB.onclick = () => chooser(wordB, "b", "a");
all.onclick = () => openSheet(all, h("div", {}, Object.entries(KINDS).map(([k, t]) => { const n = data.reports.filter((r) => r.year === st.year && !r.doubt && (k === "every" || r.site.kind === k)).length; return h("button", { type: "button", class: "k-row", "data-kind": k, "aria-pressed": String(st.kind === k), onclick: () => { closeSheet(true); state.set({ kind: k }); } }, h("span", { class: "who" }, cap(t)), h("span", { class: "n" }, String(n))); })));

/* ---------- the two pictures, drawn small from the same reports ---------- */
const PIC = { "": "Ten years", all: "Every hospital" };
const picks = Object.entries(PIC).map(([k, name]) => { const c = h("canvas", { "aria-hidden": "true" }), t = h("span", {}, name), b = h("button", { type: "button", class: "pic", "data-view": k || "years", onclick: () => state.set({ view: k }) }, c, t); pics.append(b); return { k, c, b, t }; });
function small() {
  for (const p of picks) {
    p.b.setAttribute("aria-pressed", String(st.view === (p.k || "years"))); p.t.textContent = p.k ? `Every hospital, ${st.year}` : `${YEARS[0]} to ${YEARS.at(-1)}`;
    const w = 72, t = 40, d = 2, c = p.c.getContext("2d"), l = lay({ ...st, view: p.k || "years" }, sums, { W: 1100, H: 640, phone: false }), box = [l.L, l.T, 1100 - l.L - l.R, l.foot - l.T]; p.c.width = w * d; p.c.height = t * d; c.scale((w * d) / box[2], (t * d) / box[3]); c.translate(-box[0], -box[1]);
    for (const b of l.blocks) b.bands.forEach((q, i) => { c.fillStyle = inks[b.role][i]; c.fillRect(...q); });
  }
}

/* ---------- key ---------- */
const swatch = (p) => () => s("svg", { viewBox: "0 0 16 16", width: 16, height: 16, class: `sw ${p}` }, p === "injuries" ? s("path", { d: "M4 12L12 4" }) : p === "breathing" ? s("circle", { cx: 8, cy: 8, r: 5.5 }) : s("path", { d: "M8 2.5L13.5 8L8 13.5L2.5 8Z" }));
const marksKey = key({ act: "filter", items: PARTS.map((p) => ({ id: p, mark: swatch(p), name: NAMED[p], says: { injuries: "injuries", breathing: "breathing illnesses", other: "other illnesses" }[p] })), onchange: (id) => state.set({ part: id ?? "" }) });
const missing = h("span", { class: "still", id: "missing" }), unsure = h("span", { class: "still", id: "unsure" }, s("svg", { width: 14, height: 14 }, R(1, 1, 12, 12, "question any")), "Hours in doubt"); foot.append(h("span", { class: "still", id: "each" }, h("b", {}, "One mark, one case")), marksKey.el, unsure, missing);
function keys() {
  marksKey.set(st.part || null, "filter"); foot.querySelector("#each").hidden = L.view === "all";
  missing.replaceChildren(...(L.none.some((o) => !o.r) ? [gapMark(UNREPORTED, 14), "No report"] : [])); missing.hidden = !missing.childNodes.length;
  unsure.hidden = !L.blocks.some((o) => shaky(o.r)) && !L.none.some((o) => o.r);
}

/* ---------- the list ---------- */
const COUNTS = ["case", "cases"], NONE = (r, v) => (r.missing ? UNREPORTED : v);
const columns = [
  { id: "name", head: "Hospital", value: (r) => r.site.name },
  { id: "rate", head: "Rate", unit: "per 200,000 hours", decimals: 1, value: (r) => (r.missing ? UNREPORTED : r.doubt ? DOUBT : rate(r)), means: "recorded cases × 200,000 ÷ hours worked, which is cases per 200,000 hours in a year" },
  { id: "cases", get head() { return st.part ? cap({ injuries: "injuries", breathing: "breathing illnesses", other: "other illnesses" }[st.part]) : "Cases"; }, unit: COUNTS, value: (r) => NONE(r, r.missing || count(r)), means: "recorded injuries and illnesses, or the kind named in the heading; one person can have several" },
  { id: "year", head: "Year", width: 60, value: (r) => String(r.year), order: ["latest first", "earliest first"] },
  { id: "hours", head: "Hours worked", unit: "hours", decimals: 0, record: true, value: (r) => NONE(r, r.hours) },
  { id: "change", head: "Hours against the report before", unit: "%", decimals: 0, record: true, value: (r) => (r.missing ? UNREPORTED : r.change === undefined ? gap("na", "none to compare") : r.change * 100), means: "change in hours worked since the hospital’s last report with usable hours" },
  { id: "check", head: "Hours marked", record: true, value: (r) => (r.missing ? UNREPORTED : r.doubt ? `in doubt: ${r.doubt}` : [r.jump ? "changed by a fifth or more" : "", r.same ? `repeat the ${r.before.year} report` : "", r.unfit ? "do not fit the staff count" : ""].filter(Boolean).join("; ") || gap("na", "nothing marked")), means: "a change of a fifth or more since the last report, the same hours as the last report, or hours that do not fit the staff count" },
  { id: "low", head: "95% range, low", unit: "per 200,000 hours", decimals: 1, record: true, value: (r) => (r.missing ? UNREPORTED : r.doubt ? DOUBT : span(r)[0]), means: "exact Poisson limits for the count, over the same hours; worked out here" }, { id: "high", head: "95% range, high", unit: "per 200,000 hours", decimals: 1, record: true, value: (r) => (r.missing ? UNREPORTED : r.doubt ? DOUBT : span(r)[1]), means: "the upper of the same limits" },
  { id: "injuries", head: "Injuries", unit: COUNTS, record: true, value: (r) => NONE(r, r.injuries) }, { id: "breathing", head: "Breathing illnesses", unit: COUNTS, record: true, value: (r) => NONE(r, r.breathing) }, { id: "other", head: "Other illnesses", unit: COUNTS, record: true, value: (r) => NONE(r, r.other) },
  { id: "away", head: "With days off work", unit: COUNTS, record: true, value: (r) => NONE(r, r.away) }, { id: "duty", head: "With changed duties", unit: COUNTS, record: true, value: (r) => NONE(r, r.restricted) }, { id: "deaths", head: "Deaths", unit: ["death", "deaths"], record: true, value: (r) => NONE(r, r.deaths) },
  { id: "staff", head: "Staff, as filed", unit: "people", decimals: 0, record: true, value: (r) => NONE(r, r.staff) }, { id: "filed", head: "Filed as", record: true, value: (r) => NONE(r, r.filed) }, { id: "kind", head: "Kind", record: true, value: (r) => TYPES[r.site.kind].replace(/s$/, "") }, { id: "county", head: "County", record: true, value: (r) => COUNTIES[r.site.county] }, { id: "summary", head: "OSHA summary ID", record: true, value: (r) => NONE(r, r.summary) },
];
function record(r) {
  if (r.missing) return { facts: [["Report", UNREPORTED]] };
  const facts = []; if (r.doubt) facts.push(["Why no rate", r.doubt]); else facts.push(["95% range of the rate, worked out here", between(r)]);
  if (r.jump && count(r)) facts.push([`Rate at the ${r.before.year} hours`, `${one(rateOf(count(r), r.before.hours))} per 200,000 hours`]);
  if (r.unfit) facts.push(["Staff count", `does not fit the hours: ${fmt.n(r.hours / r.staff)} each`]);
  if (r.also) facts.push(["Other reports from this address, not drawn", r.also, "", 0]);
  facts.push(["Address", `${r.street}, ${r.city}`]);
  const more = r.site !== st.a && r.site !== st.b ? h("button", { type: "button", class: "ev-act", onclick: () => state.set({ with: r.site.id }) }, `Compare with ${st.a.short}`) : null;
  return { ids: [["OSHA summary", r.summary], ["Establishment", String(r.est)]], facts, links: [[`OSHA file, ${r.year}`, r.url]], more };
}
const where = (id) => { const b = L.blocks.find((o) => o.key === id); if (!b) return null; const t = fig.getBoundingClientRect().top; return { top: t + b.box[1], bottom: t + b.box[1] + b.box[3] }; };
let onlyDoubt = false;
const table = things({ name: "Reports", things: ["row", "rows"], columns, sort: ["rate", "down"], needs: 720, record, where, search: (r) => [r.filed, r.site.short, ...(entity(r.site.who)?.former ?? []).map((f) => f.name)].filter(Boolean).join(" "),
  onpoint: (id) => { const k = id ?? ""; if (over !== k) { over = k; letters(); point(); } }, onchoose: (id) => { const r = rows().find((o) => o.key === id); if (r && L.view === "years" && r.year !== st.year) state.set({ year: r.year }); } });
const ghost = (x, y) => ({ id: `${x.id}.${y}`, key: `${x.id}.${y}`, site: x, year: y, missing: true });
function rows() { const l = st.view === "years" ? [st.a, st.b].flatMap((x) => YEARS.map((y) => x.by[y] ?? ghost(x, y))) : onlyDoubt ? doubtful(st.year) : [...data.reports.filter((r) => r.year === st.year && (fits(r) || chosen(r))), ...[st.a, st.b].filter((x) => !x.by[st.year]).map((x) => ghost(x, st.year))]; return l; }
function fillList() { if (st.view === "years") onlyDoubt = false; table.set({ rows: rows(), columns: columnsFor().filter((c) => !["summary", "low", "high", "check"].includes(c.id)), only: onlyDoubt ? { says: "reports with hours in doubt", clear: () => { onlyDoubt = false; fillList(); table.set({ sort: ["rate", "down"] }); } } : null }); }
const columnsFor = () => (st.view === "years" ? [columns[0], columns[3], columns[1], columns[2], ...columns.slice(4)] : columns).map((c) => ({ ...c, record: c.record ?? (c.id === "year" && st.view === "all" ? true : undefined) }));
function openRecord(k) { onlyDoubt = false; fillList(); table.open(acts.list, { quiet: true }); table.choose(k); }
out.onclick = () => { onlyDoubt = true; fillList(); table.set({ sort: ["cases", "down"] }); table.open(acts.list); };

/* ---------- corner ---------- */
/** The sentence to cite: both hospitals in the chosen year, the group they are set against, what is left out, who counted and who published. */
function cite() {
  const y = st.year, g = group(y), lost = doubtful(y), what = noun(2);
  const each = (x) => { const r = x.by[y]; if (!r) return `${x.name}: no report in the file for ${y}.`; return `${x.name}, ${doorOf(r)}: ${fmt.n(count(r))} ${noun(count(r))} in ${big(r.hours)} hours worked${r.doubt ? "" : `, ${one(rate(r))} per 200,000 hours (95% range ${between(r)})`}. ${caution(x)}`.trim(); };
  return [`${cap(what)} of hospital staff, January 1 to December 31, ${y}.`, each(st.a), each(st.b), g.n ? `${g.n} ${KINDS[st.kind]} in the Philadelphia region together: ${one(g.rate)}${lost.length ? `; ${lost.length} more left out, hours in doubt` : ""}.` : `No ${KINDS[st.kind]} in the Philadelphia region with usable hours.`, "Counted by the employers themselves; the ranges are worked out here.", `Source: ${src.title}, ${src.publisher}.`].join(" ");
}
/** The two reports read another way than the data marks them, with the figures that say why. */
const otherwise = () => { const at = (id) => data.reports.find((r) => r.summary === id), r = at(ROTHMAN), p = at(HUP), before = (x) => x.site.by[x.year - 1]; return [
  `Two reports are read otherwise. ${r.site.short}, ${r.year}: ${big(r.hours)} hours after ${big(before(r).hours)} in ${r.year - 1}, so no rate. ${p.site.short}, ${p.year}: the staff count does not fit (${fmt.n(p.staff)} after ${fmt.n(before(p).staff)}), but the hours do (${big(p.hours)} after ${big(before(p).hours)}), so it keeps its rate.`]; };
const source = () => ({
  cite: cite(),
  from: [[link(src.title, src.url), ". January 1 to December 31 of each year."]],
  counted: [`Employers count and file these themselves; a case is not a person, and a high rate can also mean fuller recording. Rate: cases × 200,000 ÷ hours worked.`, `${data.reports.length} yearly reports for ${data.sites.length} hospitals, joined by street address. ${data.elsewhere} more, for offices, clinics and places not matched to a hospital, are not drawn. For each site and year, we prefer a filing without a repeat flag, then the most hours. The higher filing number breaks a tie.`, "Nine counties. Hours are in doubt where a report gives under 200 or over 4,000 for each person, as the data marks it.", ...otherwise(), "A hatch marks hours that changed by a fifth or more, repeat the report before or do not fit the staff."],
  marks: [{ mark: gapMark(UNREPORTED, 14), text: "No report in the file for that year" }, { mark: gapMark(DOUBT, 14), text: "Cases reported, hours in doubt" }], credit: src.attribution,
});
const save = () => download({ file: `hospital-staff-injuries-and-illnesses-${st.view === "years" ? `${YEARS[0]}-${YEARS.at(-1)}` : st.year}`, what: `${cap(noun(2))} of hospital staff`, choices: { Hospitals: `${st.a.name} and ${st.b.name}`, Picture: st.view === "years" ? "Ten years" : `Every hospital, ${st.year}`, "Compared with": KINDS[st.kind], Counted: noun(2) }, shown: table.says, dates: st.view === "years" ? `January 1, ${YEARS[0]} to December 31, ${YEARS.at(-1)}` : `January 1 to December 31, ${st.year}`, definitions: ["A case is one recorded injury or illness, not one person", "Hours in doubt: under 200 or over 4,000 hours for each person, as the data marks it", ...otherwise()], source: [src.title, src.url], columns: columnsFor(), rows: table.rows });
const acts = corner({ reset: () => { onlyDoubt = false; state.reset(); }, source, download: save, list: table }); app.append(acts.el);
table.onopen = (is) => { if ((state.value.list === "1") !== !!is) state.set({ list: is ? "1" : "" }, { replace: true }); if (!is && onlyDoubt) { onlyDoubt = false; fillList(); table.set({ sort: ["rate", "down"] }); } };

/* ---------- drawing it all ---------- */
const known = (v, d) => (site.has(v) ? v : site.has(find(v)) ? find(v) : d);
const clean = (v) => { const a = known(v.hospital, HOME.hospital); let b = known(v.with, HOME.with); if (a === b) b = a === HOME.with ? HOME.hospital : HOME.with; return { hospital: a, with: b, year: YEARS.includes(v.year) ? v.year : HOME.year, view: v.view === "all" ? "all" : "", kind: KINDS[v.kind] ? v.kind : "general", part: PARTS.includes(v.part) ? v.part : "", list: v.list === "1" ? "1" : "" }; };
/** The group's name and rate stand on its own line where the open year leaves room over a block; otherwise at the top, beside a piece of the line. */
function place(g) {
  allBox.className = ""; allBox.style.left = allBox.style.top = ""; if (phone) return;
  if (st.view === "all") { allBox.style.left = `${clamp(L.rate(g.rate ?? 0) + 8, 0, W - L.R + 200 - allBox.offsetWidth)}px`; allBox.style.top = `${Math.min(H - 60, Math.max(L.foot, ...(L.names ?? [0])) + 9)}px`; allBox.classList.add("under"); return; }
  const y = L.rate(g.rate ?? 0), open = L.blocks.filter((b) => b.open), [a, b] = ["a", "b"].map((k) => open.find((o) => o.role === k)), wide = 250, x0 = L.left(st.year) + 14, x1 = L.left(st.year) + L.room(st.year) - 14;
  allBox.classList.add("on"); const spot = [[a, a?.left ?? x0, b ? b.left - 14 : x1], [b, b?.left ?? x0, x1]].find(([o, p, q]) => o && q - p >= wide && (o.head ?? o.box[1]) > y + 6);
  if (spot && !L.blocks.some((o) => o.open && o.r.breathing >= 10 && o !== spot[0] && o.bands[1][1] < y + 4 && o.bands[1][1] + o.bands[1][3] > y - 46 && spot[2] - spot[1] < wide + 190)) { allBox.style.left = `${spot[1]}px`; allBox.style.top = `${y - 48}px`; } else { allBox.className = "above"; }
}
function draw(jump) {
  const v = clean(state.value); st = { a: site.get(v.hospital), b: site.get(v.with), year: v.year, view: v.view || "years", kind: v.kind, part: v.part };
  wordA.textContent = st.a.short; wordB.textContent = st.b.short; wordA.setAttribute("aria-label", st.a.name); wordB.setAttribute("aria-label", st.b.name);
  app.dataset.view = st.view; const g = group(st.year); const filed = g.n + doubtful(st.year).length; all.replaceChildren(`${g.n} of ${filed} ${KINDS[st.kind]}`); allRate.textContent = g.rate === null ? "" : one(g.rate);
  const lost = st.view === "all" ? doubtful(st.year) : [], mine = lost.filter(chosen).map((r) => r.site.short), rest = lost.length - mine.length; out.hidden = !lost.length; out.textContent = `${[...mine, ...(rest ? [`${rest} ${mine.length ? "more" : "not drawn"}`] : [])].join(" and ")}, hours in doubt`;
  fig.classList.toggle("turning", !!L && L.view !== st.view && !jump); over = ""; L = L ?? { blocks: [], none: [] }; fig.classList.toggle("held", dragging || !!jump); phone = app.clientWidth < 640; app.classList.toggle("phone", phone); snug = !phone && app.clientWidth < 1060; app.classList.toggle("tight", snug);
  W = fig.clientWidth; H = fig.clientHeight; L = lay(st, sums, { W: Math.max(280, W), H: Math.max(320, H), phone, snug, under }); keys(); readout();
  // On a phone the figures under the block may need three lines or six: the drawing grows by as much, and the block keeps its height.
  if (phone && st.view === "years") { const tall = Math.max(...[...pair.children].map((c) => c.offsetHeight)); if (tall !== under) { under = tall; fig.style.setProperty("--need", `${tall + 560}px`); H = fig.clientHeight; L = lay(st, sums, { W, H, phone, snug, under }); readout(); } }
  if (!dragging) slider.style.left = `${L.at(st.year)}px`; slider.style.top = L.view === "years" ? `${L.foot + (phone ? 8 : 5)}px` : ""; slider.textContent = yr(st.year); slider.setAttribute("aria-valuenow", st.year); slider.setAttribute("aria-valuetext", String(st.year));
  letters(); tell.hidden = true; place(g);
  small(); touch(); if (jump) { now = L.blocks.map((b) => ({ ...b, kinds: b.open && b.legible ? cells(parts(b.r)) : null })); canvas.dataset.legible = now.every((b) => !b.open || b.legible) ? "yes" : "bands"; canvas.dataset.marks = now.reduce((t, b) => t + (b.kinds?.length ?? 0), 0); cancelAnimationFrame(anim); fig.dataset.moving = ""; prog = 1; fig.classList.remove("moving", "turning"); paint(now, 1); } else travel(L.blocks);
  acts.changed(!state.isDefault()); fillList(); document.title = `Staff hurt or made ill: ${st.a.short} and ${st.b.short}`;
}
try {
  const [list, [from]] = await Promise.all([q("reports"), q("source")]); src = from; data = build(list); site = new Map(data.sites.map((x) => [x.id, x]));
  mend(state, clean); await document.fonts.ready; readInk(); draw(true);
  if (state.value.list) table.open(acts.list, { quiet: true });
  state.subscribe((v, changed) => { if (changed && changed.every((k) => k === "list")) { acts.changed(!state.isDefault()); return; } draw(); if (!changed) { if (v.list && !table.isOpen) table.open(acts.list, { quiet: true }); } });
  let last = ""; new ResizeObserver(() => requestAnimationFrame(() => { const n = `${fig.clientWidth}x${fig.clientHeight}`; if (n !== last) { last = n; if (fig.clientWidth !== W || fig.clientHeight !== H) draw(true); } })).observe(fig);
  dark.addEventListener("change", () => { readInk(); draw(true); }); new MutationObserver(() => { readInk(); draw(true); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  ready();
} catch (e) { fail(e); }
