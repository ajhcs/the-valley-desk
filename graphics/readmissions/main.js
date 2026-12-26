import { createState, h, s, fmt, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as findLine, link, mend } from "../shared/corner.js";
import { list, gap, download } from "../shared/evidence.js";
import { matches, former, find as named_, show as fullName, all as everyName } from "../shared/names.js";
import { load, tally } from "./data.js";

const app = document.querySelector("#app"), calm = matchMedia("(prefers-reduced-motion: reduce)"), TOP = 60, MOVE = 560, PT = 18; // PT: on a phone a name stands this far down its lane, close over its own bar
/* It opens on sepsis, which has the most stays, at Einstein Philadelphia and HUP: one above its range and one below. */
const HOME = { show: "all", condition: "sepsis", hospitals: ["facility:390142", "facility:390111"], order: "range", open: "", list: "", year: "2025" }, ALL = ["all"], state = createState(HOME), NR = gap("withheld", "not reported, under 5 stays");
const ORDER = { range: "Against its range", points: "Points from expected", rate: "Share who came back", name: "Name" }, WORD = { range: "against range", points: "points", rate: "share", name: "name" }, SIDE = { 1: "above", 0: "within", "-1": "below" };
const pts = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}`, pc = (v) => `${v.toFixed(1)}%`, n0 = (v) => fmt.n(v), and = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`), px = (v) => v.toFixed(1);
const COUNTIES = "Philadelphia, Bucks, Chester, Delaware and Montgomery counties";
let D, YEARS, v, S, acts, table, small = null;

const askLine = h("p", { id: "ask" }), scope = h("p", { id: "scope" }), said = h("div", { id: "said", "aria-live": "polite" }), keyBox = h("div", { id: "key", role: "group", "aria-label": "Results" });
const axis = h("div", { id: "axis" }), grid = h("div", { id: "grid" }), lanes = h("div", { id: "lanes", role: "group", "aria-label": "Results, one line each" }), field = h("div", { id: "field", role: "group", "aria-label": "Every hospital by every condition" }), plot = h("div", { id: "plot" }, axis, field, lanes);
app.append(h("div", { id: "head" }, h("h1", {}, "Back in hospital within 30 days"), askLine, scope, said, keyBox), plot); lanes.append(grid);

/* ---------- what is asked, and the lanes that answer it ---------- */
function clean(x) {
  const year = YEARS.has(String(x.year)) ? String(x.year) : HOME.year, D = YEARS.get(year);
  const hs = [...new Set(x.hospitals)].filter((id) => D.H.has(id)).slice(0, 2), condition = D.C.has(x.condition) ? x.condition : "all";
  return { show: ["more", "fewer"].includes(x.show) ? x.show : "all", condition, hospitals: hs.length ? hs : ALL, order: x.order in ORDER ? x.order : "range", open: x.open === "none" || D.of.has(x.open) ? x.open : "", list: x.list === "1" ? "1" : "", year };
}
const biggest = (a) => [...a].filter((x) => x.known).sort((p, r) => Math.abs(r.back - r.expected) - Math.abs(p.back - p.expected))[0];
/** How far toward the edge of its own range a result lies: 1 is the edge, more is past it. A result from a few stays has a wide range and so stays in the middle. */
const reach = (r) => (r.back - r.expected) / (r.back > r.expected ? r.high - r.expected : r.expected - r.low);
function scene() {
  const hs = v.hospitals.map((id) => D.H.get(id)).filter(Boolean), c = D.C.get(v.condition), by = { range: (a, b) => reach(b) - reach(a), points: (a, b) => b.gap - a.gap, rate: (a, b) => b.rate - a.rate, name: () => 0 }[v.order], last = (a, b) => b.known - a.known || (a.known ? by(a, b) : 0);
  const lane = (r, label, role, pin) => ({ id: r.id, r, label, role, pin }); let kind, blocks, rows;
  if (c) { kind = "condition"; rows = [...c.all].sort((a, b) => a.h.short.localeCompare(b.h.short)).sort(last); const pinned = hs.map((x) => rows.find((r) => r.h === x)).filter(Boolean), rest = rows.filter((r) => !pinned.includes(r)), some = (a, pin) => a.map((r) => lane(r, r.h.short, `h:${r.h.id}`, pin)); rows = [...pinned, ...rest]; // the chosen stand first, in the order they were chosen
    blocks = pinned.length ? [{ id: "pins", lanes: some(pinned, true) }, { id: "rest", name: `${rest.length} other hospitals`, note: true, lanes: some(rest) }] : [{ id: c.id, lanes: some(rows) }]; }
  else if (hs.length) {
    kind = hs.length > 1 ? "pair" : "hospital"; const [a, b] = hs, mine = [...a.all].sort((p, r) => p.c.short.localeCompare(r.c.short)).sort(last);
    if (b) { blocks = mine.map((r) => ({ id: r.c.id, name: r.c.short, c: r.c, lanes: [r, b.all.find((x) => x.c === r.c)].filter(Boolean).map((x) => lane(x, x.h.short, `p:${x.h.id}:${x.c.id}`)) })); rows = blocks.flatMap((x) => x.lanes.map((l) => l.r)); }
    else { rows = mine; blocks = [{ id: a.id, lanes: rows.map((r) => lane(r, r.c.short, `c:${r.c.id}`)) }]; }
  } else if (v.show === "all") { kind = "all"; rows = D.byH.flatMap((x) => D.byC.map((k) => x.all.find((r) => r.c === k)).filter(Boolean)); blocks = []; }
  else {
    kind = "past"; const m = v.show === "more" ? 1 : -1, all = D.R.filter((r) => r.mark === m), set = [...new Set(all.map((r) => r.h))].map((x) => ({ x, mine: all.filter((r) => r.h === x).sort((a, b) => m * (b.gap - a.gap)) }));
    set.sort((a, b) => b.mine.length - a.mine.length || biggest(b.mine).back - biggest(b.mine).expected - (biggest(a.mine).back - biggest(a.mine).expected)); if (m < 0) set.sort((a, b) => b.mine.length - a.mine.length || biggest(a.mine).gap - biggest(b.mine).gap);
    blocks = set.map(({ x, mine }) => ({ id: x.id, name: x.short, h: x, sub: `${mine.length} of ${x.known} ${x.none ? "reported" : "conditions"}`, lanes: mine.map((r) => lane(r, r.c.short, `x:${r.id}`)) })); rows = blocks.flatMap((b) => b.lanes.map((l) => l.r));
  }
  const all = blocks.flatMap((b) => b.lanes), has = all.some((l) => l.id === v.open), pins = all.filter((l) => l.pin).map((l) => l.id), open = new Set(has ? [v.open, ...pins] : pins.length ? pins : v.open === "none" || !all.length ? [] : [(kind === "condition" ? rows.find((r) => r.mark > 0) ?? rows[0] : biggest(blocks[0].lanes.map((l) => l.r)) ?? rows[0])?.id]);
  return { kind, blocks, rows, all, open, hs, c, tally: kind === "all" || kind === "past" ? D.whole : tally(rows) };
}

/* ---------- room ---------- */
function room() {
  const W = app.clientWidth, phone = W < 820, narrow = !phone && W < 1100, M = margin(W), side = S.kind === "pair" || S.kind === "past", name = narrow ? 180 : 196, label = phone || !side ? M : M + name, wall = phone ? 30 : label + (narrow ? 166 : 184), right = W - M, two = !phone && !(narrow && side), x1 = phone ? right - 8 : right - (narrow ? (two ? 334 : 274) : 368); // where there is no room for the other year it is in the record
  const top = S.all.length ? Math.max(30, Math.ceil(Math.max(...S.rows.map((r) => (r.known ? Math.max(r.hi, r.rate) : 0))) / 10 - .02) * 10) : TOP, G = { W, two, phone, narrow, M, wall, right, x1, side, top, k: (x1 - wall) / top, label, of: right, late: right - (narrow ? 96 : 104), early: right - (narrow ? 162 : 176), rate: right - (narrow ? (two ? 250 : 188) : 270) }; const last = v.year === HOME.year; G.gap = last || !two ? G.late : G.early; G.was = last ? G.early : G.late; G.X = (p) => wall + p * G.k;
  const n = S.all.length, free = innerHeight - 64 - (plot.getBoundingClientRect().top + scrollY + 46) - S.open.size * 106 - S.blocks.length * 7;
  G.compact = W <= 430;
  // In comparisons by condition both navigation buttons are present.
  G.actionsBelow = G.compact && side;
  G.row = G.compact ? 82 : phone ? 60 : Math.max(19, Math.min(26, Math.floor(free / Math.max(1, n)))); G.big = G.actionsBelow ? 248 : G.compact ? 212 : phone ? 160 : 126; G.gapY = phone ? 14 : S.blocks.length > 1 ? 7 : 0; return G;
}
const margin = (W) => (W < 820 ? 20 : W >= 1200 ? Math.round(W * .08) : W < 1000 ? 28 : 40);
let G;
const probe = h("div", { class: "block", "aria-hidden": "true", style: { visibility: "hidden" } }), subOf = (b) => (b.sub && (b.lanes.length > 1 || S.open.has(b.lanes[0].id)) ? b.sub : "");
/** How tall a name beside its lanes is, once it has wrapped. */
function headTall(b) { probe.style.maxWidth = `${G.label - G.M - 14}px`; probe.replaceChildren(h("b", {}, b.name), subOf(b) ? h("small", {}, subOf(b)) : ""); lanes.append(probe); const t = probe.offsetHeight; probe.remove(); return t; }
function layout() {
  let y = 4; const at = new Map(), heads = [];
  for (const b of S.blocks) { const top = y; if (b.name) { heads.push({ b, y: top + (b.note ? 8 : 0) }); if (b.note) y += G.phone ? 20 : 32; else if (G.phone) y += 26; } for (const l of b.lanes) { const hgt = S.open.has(l.id) ? G.big : G.row; at.set(l, { y, h: hgt }); y += hgt; } if (!G.phone && b.name && !b.note) y = Math.max(y, top + headTall(b)); y += G.gapY; }
  return { at, heads, tall: y + 6 };
}

/* ---------- one lane ---------- */
const P = (c) => s("path", { class: c });
function make(l) {
  const e = { p: Object.fromEntries(["wall", "leaf", "swing", "out", "back", "under", "over", "short", "tip", "nil"].map((c) => [c, P(c)])), rect: s("rect", { class: "range" }), post: P("post"), exp: P("ex-line"), label: h("span", { class: "label" }), fig: h("span", { class: "fig" }), note: h("span", { class: "nr" }), rate: h("span", { class: "rate" }), gap: h("span", { class: "gap" }), was: h("span", { class: "was" }), of: h("span", { class: "of" }), big: h("div", { class: "big" }) };
  e.hit = h("button", { type: "button", class: "hit", onclick: () => press(e.l), onpointerenter: (x) => x.pointerType !== "touch" && point(e.l.id), onpointerleave: () => point(null), onfocus: () => { roving(e.l.id); if (e.hit.matches(":focus-visible")) point(e.l.id); }, onblur: () => point(null), onkeydown: keys });
  e.el = h("div", { class: "lane" }, e.hit, s("svg", { "aria-hidden": "true" }, e.rect, e.post, e.exp, e.p.swing, e.p.wall, e.p.leaf, e.p.out, e.p.back, e.p.tip, e.p.short, e.p.under, e.p.over, e.p.nil), e.label, e.note, e.rate, e.gap, e.was, e.of, e.fig, e.big); e.l = l; return e;
}
const tell = (r) => (r.known ? `${r.h.short}, ${r.c.full}: ${pc(r.rate)} came back, ${pc(r.erate)} expected, ${pts(r.gap)} points, ${SIDE[r.mark]} the expected range. ${n0(r.back)} of ${n0(r.n)} stays.` : `${r.h.short}, ${r.c.full}: not reported, ${r.n} ${r.n === 1 ? "stay" : "stays"}.`);
const capOf = (from, t, q, rad, a, b) => `M${px(from)} ${a}H${px(t - q)}A${px(q)} ${px(rad)} 0 0 1 ${px(t - q)} ${b}H${px(from)}`;
/** Draws a lane from its present numbers: w is the wall, k the pixels for a point, len how far the line has come out, o how far the lane is open. */
function draw(e) {
  const { cur: c, l } = e, r = l.r, w = c.w, cy = G.phone ? c.h - 11 - 55 * c.o : (c.h / 2) * (1 - c.o) + 54 * c.o, rad = (G.phone ? 6 : Math.min(6.5, c.h * .28)) * (1 - c.o) + 14 * c.o, p = e.p;
  e.el.style.transform = `translateY(${px(c.y)}px)`; e.el.style.height = `${px(c.h)}px`;
  const d = (n, t) => n.setAttribute("d", t), top = G.phone ? cy - rad - 5 - 6 * c.o : 0, foot = G.phone ? cy + rad + 5 + 6 * c.o : c.h, door = c.o * (rad + 4), wx = w - 2;
  d(p.wall, door > .5 ? `M${px(wx)} ${px(top)}V${px(cy - door)}M${px(wx)} ${px(cy + door)}V${px(foot)}` : `M${px(wx)} ${px(top)}V${px(foot)}`);
  const turn = c.o * (G.phone ? .5 : 1.05), leaf = 2 * door, lx = wx - Math.sin(turn) * leaf, ly = cy - door + Math.cos(turn) * leaf;
  d(p.leaf, door > .5 ? `M${px(wx)} ${px(cy - door)}L${px(lx)} ${px(ly)}` : ""); d(p.swing, door > .5 ? `M${px(lx)} ${px(ly)}A${px(leaf)} ${px(leaf)} 0 0 0 ${px(wx)} ${px(cy + door)}` : "");
  const show = r.known; for (const n of [e.rect, e.post, e.exp, p.out, p.back, p.tip, p.under, p.over, p.short]) n.style.display = show ? "" : "none"; p.nil.style.display = show ? "none" : "";
  if (!show) { d(p.nil, `M${px(w + 8)} ${px(cy - 5)}h10v10h-10z`); e.note.style.transform = `translate(${px(w + 26)}px, ${px(cy - 9)}px)`; return; }
  const X = (q) => w + q * c.k, t = Math.max(w + 1.5, X(c.rate * c.len)), q = Math.min(rad, t - w), half = G.phone ? rad + 4 : (c.h / 2 - 1.5) * (1 - c.o) + 21 * c.o, lo = X(c.lo), hi = X(c.hi), ex = X(c.erate), a = px(cy - rad), b = px(cy + rad);
  e.rect.setAttribute("x", px(lo)); e.rect.setAttribute("y", px(cy - half)); e.rect.setAttribute("width", px(Math.max(1, hi - lo))); e.rect.setAttribute("height", px(2 * half)); d(e.post, `M${px(lo)} ${px(cy - half)}v${px(2 * half)}M${px(hi)} ${px(cy - half)}v${px(2 * half)}`); d(e.exp, `M${px(ex)} ${px(cy - half)}v${px(2 * half)}`);
  d(p.out, `M${px(w)} ${a}H${px(t - q)}A${px(q)} ${px(rad)} 0 0 1 ${px(t)} ${px(cy)}`); d(p.back, `M${px(t)} ${px(cy)}A${px(q)} ${px(rad)} 0 0 1 ${px(t - q)} ${b}H${px(w)}`); const g = 3.5 + 2.5 * c.o; d(p.tip, `M${px(w + 2 + g * 1.4)} ${px(cy + rad - g)}L${px(w + 1)} ${b}L${px(w + 2 + g * 1.4)} ${px(cy + rad + g)}`);
  d(p.over, r.mark > 0 && t > hi ? capOf(Math.min(hi, t - q), t, q, rad, a, b) : ""); d(p.under, r.mark < 0 ? capOf(t - q, t, q, rad, a, b) : ""); d(p.short, r.mark < 0 && c.len > .98 ? `M${px(t + 3)} ${px(cy)}H${px(lo)}` : "");
  e.fig.style.transform = !S.open.has(l.id) ? "" : `translate(${px(Math.max(w + 6, Math.min(G.right - e.figW, t - e.figW / 2)))}px, ${px(cy - (G.phone ? 50 : 53))}px)`;
}
/** Writes a lane's words. It is in the page by now, so what it measures is true. */
function write(e, l) {
  const r = l.r, on = S.open.has(l.id), p = G.phone; e.l = l; e.el.dataset.lane = l.id; e.hit.dataset.open = l.id; e.el.className = `lane${on ? " on" : ""}${l.pin ? " pin" : ""}${r.mark > 0 ? " up" : r.mark < 0 ? " down" : ""}`;
  e.label.textContent = l.label; Object.assign(e.label.style, p ? { left: `${G.M}px`, top: `${on ? 2 : PT}px`, width: "" } : { left: `${G.label}px`, top: on ? "8px" : `${(G.row - 18) / 2}px`, width: on ? `${G.wall - 46 - G.label}px` : "" });
  e.big.replaceChildren(); const side = (n, x, t) => { n.style.right = `${G.W - x}px`; n.style.top = `${t}px`; }, t = on ? 8 : (G.row - 18) / 2;
  e.hit.setAttribute("aria-label", tell(r)); if (l.pin) { e.hit.removeAttribute("aria-expanded"); e.hit.setAttribute("aria-disabled", "true"); } else { e.hit.setAttribute("aria-expanded", String(on)); e.hit.removeAttribute("aria-disabled"); }
  const count = () => h("button", { type: "button", class: "ev-act", "data-record": r.id, "aria-label": `${n0(r.back)} of ${n0(r.n)} stays, open the PHC4 record`, onclick: () => record(r) }, `${n0(r.back)} of ${n0(r.n)}${p ? " stays" : ""}`);
  e.note.textContent = r.known ? "" : `Not reported, ${r.n} ${r.n === 1 ? "stay" : "stays"}`; e.rate.textContent = r.known && !on ? pc(r.rate) : ""; e.gap.textContent = r.known ? (p ? `${pts(r.gap)} points` : pts(r.gap)) : ""; e.of.replaceChildren(r.known && !p ? (on ? count() : `${n0(r.back)} of ${n0(r.n)}`) : "");
  // Give the two years their own line. The record and condition controls
  // stay together below the hospital name.
  if (G.compact) {
    Object.assign(e.rate.style, { left: `${G.M}px`, right: "", top: `${PT + 21}px` });
    side(e.gap, G.right, on ? 58 : PT + 21);
    side(e.was, G.right - 110, 60);
    e.was.style.left = `${G.M}px`;
    e.was.style.textAlign = "left";
  } else {
    e.rate.style.left = "";
    side(e.rate, p ? G.right - 92 : G.rate, p ? PT : t);
    side(e.gap, p ? G.right : G.gap, p ? (on ? 2 : PT) : t);
    side(e.was, p ? G.right - 98 : G.was, p ? 22 : t);
    e.was.style.left = e.was.style.textAlign = "";
  }
  side(e.of, G.of, t);
  const o = r.other; e.was.textContent = !o || (p ? !l.pin : !G.two) ? "" : `${p ? `${YEARS.get(String(o.period)).brief}: ` : ""}${o.known ? pts(o.gap) : "under 5"}`; e.was.className = `was${o?.mark ? ` c${o.mark}` : ""}`; e.fig.textContent = on && r.known ? pc(r.rate) : ""; e.figW = on ? e.fig.offsetWidth : 0;
  if (!on) return; const add = (c, text, x, y, how = 0, from = G.wall + 6) => { const n = h("span", { class: c }, text); e.big.append(n); const w = n.offsetWidth, a = Math.max(from, Math.min(G.right - w, x - w * how)); n.style.left = `${px(a)}px`; n.style.top = `${y}px`; n._ = [a, a + w]; return n; };
  if (r.known) { // the first wording that leaves room is used
    const extra = G.compact ? G.big - 160 : 0, y0 = p ? 50 + extra : 8, y1 = p ? 114 + extra : 77, y2 = p ? 131 + extra : 93, edge = G.wall + 6, ex = G.X(r.erate), turn = Math.max(edge, G.X(r.rate) - e.figW / 2);
    for (const text of [`${n0(r.n)} stays ended`, `${n0(r.n)} out`]) { const n = add("out-says", text, edge, y0); if (n._[1] + 8 <= turn) break; n.remove(); }
    let from = edge; for (const text of [`${n0(r.back)} came back`, `${n0(r.back)} back`]) { const n = add("back-says", text, edge, y1); if (n._[1] + 10 <= ex - 2) { from = n._[1] + 10; break; } n.remove(); }
    add("ex", `Expected ${pc(r.erate)}`, ex, y1, .5, from); add("rg", `Expected range ${r.lo.toFixed(1)}–${pc(r.hi)}`, (G.X(r.lo) + G.X(r.hi)) / 2, y2, .5);
    if (p) { const n = count(); n.classList.add("sum"); e.big.append(n); Object.assign(n.style, { left: `${G.M}px`, top: G.compact ? "30px" : "22px" }); }
  }
  const go = []; if (S.kind !== "condition") go.push(h("button", { type: "button", class: "ev-act", "data-go": "condition", onclick: () => ask({ condition: r.c.id, hospitals: S.kind === "past" ? [r.h.id] : v.hospitals, open: "" }) }, p ? `${r.c.all.length} hospitals` : `This condition, ${r.c.all.length} hospitals`)); if (S.kind !== "hospital") go.push(h("button", { type: "button", class: "ev-act", "data-go": "hospital", onclick: () => ask({ condition: "all", hospitals: [r.h.id], open: r.id }) }, p ? `${r.h.all.length} conditions` : `This hospital, ${r.h.all.length} conditions`));
  const box = h("div", { class: "acts" }, go); e.big.append(box); Object.assign(box.style, { right: `${G.M}px`, top: G.actionsBelow ? "92px" : G.compact ? "30px" : p ? "22px" : "44px" });
}

/* ---------- the field: every result at once, each in its own small copy of the drawing ---------- */
let cells = new Map(), fieldKey = "", fieldOn = false;
function drawField() {
  const p = G.phone, W = G.W, names = p ? 104 : 142, cw = p ? 74 : (W - 2 * G.M - names) / D.byC.length, wide = cw >= 62, hd = wide ? 62 : 104, y0 = hd + 6, free = innerHeight - 64 - (plot.getBoundingClientRect().top + scrollY) - y0 - 6, row = p ? 40 : Math.max(18, Math.min(24, Math.floor(free / D.byH.length))), L = p ? 0 : G.M, k = (cw - 11) / TOP, wall = (i) => L + names + i * cw + 3, tall = y0 + row * D.byH.length + 8;
  const key = [W, row, cw, v.year].join(); lanes.style.height = p ? "0" : `${tall}px`; if (key === fieldKey) return; fieldKey = key; cells = new Map();
  const d = { range: "", walls: "", ex: "", quiet: "", back: "", over: "", under: "", nil: "" }, rad = p ? 7 : Math.min(5, row * .26), hits = [];
  D.byC.forEach((c, i) => { d.walls += `M${px(wall(i) - 1)} ${y0 - 4}V${y0 + row * D.byH.length}`; });
  D.byH.forEach((x, j) => D.byC.forEach((c, i) => {
    const r = x.all.find((z) => z.c === c); if (!r) return; const w = wall(i), y = y0 + j * row, cy = y + row / 2, a = px(cy - rad), b = px(cy + rad), hf = row / 2 - 1.5; cells.set(r.id, { w, k, y, h: row, i, j, r });
    hits.push(h("button", { type: "button", class: "cell", tabindex: "-1", "data-cell": r.id, "aria-label": tell(r), style: { left: `${px(w - 3)}px`, top: `${px(y)}px`, width: `${px(cw)}px`, height: `${row}px` } }));
    if (!r.known) { d.nil += `M${px(w + 5)} ${px(cy - 4)}h8v8h-8z`; return; }
    const X = (v) => w + v * k, t = Math.max(w + 1.5, X(r.rate)), q = Math.min(rad, t - w), lo = X(r.lo), hi = X(r.hi); d.range += `M${px(lo)} ${px(cy - hf)}H${px(hi)}V${px(cy + hf)}H${px(lo)}Z`; d.ex += `M${px(X(r.erate))} ${px(cy - hf)}V${px(cy + hf)}`;
    d[r.mark ? "back" : "quiet"] += capOf(w, t, q, rad, a, b); if (r.mark > 0) d.over += capOf(Math.min(hi, t - q), t, q, rad, a, b); if (r.mark < 0) d.under += capOf(t - q, t, q, rad, a, b);
  }));
  const inner = h("div", { class: "inner", style: { width: `${p ? names + cw * D.byC.length + 8 : W}px`, height: `${tall}px` } });
  inner.append(s("svg", { "aria-hidden": "true" }, ...["range", "ex", "quiet", "back", "over", "under", "nil", "walls"].map((c) => s("path", { class: c, d: d[c] }))), ...hits,
    h("div", { class: `tops${wide ? "" : " up"}`, style: { height: `${hd}px` } }, h("span", { class: "says", style: { left: `${p ? 20 : L}px`, width: `${names - (p ? 24 : 12)}px` } }, p ? "Of stays, 0 to 60% in each" : "Share of stays, 0 to 60% in each column"), D.byC.map((c, i) => h("button", { type: "button", "data-top": c.id, style: { left: `${px(wall(i) - 2)}px`, width: `${px(cw - (wide ? 5 : 1))}px` }, onclick: () => ask({ condition: c.id, hospitals: ALL, open: "" }) }, h("span", {}, c.short)))),
    h("div", { class: "names", style: { width: `${L + names - (p ? 1 : 6)}px` } }, D.byH.map((x) => h("button", { type: "button", "data-name": x.id, style: { height: `${row}px`, "padding-left": `${p ? 20 : L}px` }, onclick: () => ask({ condition: "all", hospitals: [x.id], open: "" }) }, h("span", {}, x.short)))));
  field.replaceChildren(inner); mark(v.open); const first = field.querySelector(`[data-cell="${v.open}"]`) ?? field.querySelector(".cell"); if (first) first.tabIndex = 0;
}
const cellAt = (e) => e.target.closest?.("[data-cell]");
field.addEventListener("click", (e) => { const b = cellAt(e), r = b && D.of.get(b.dataset.cell); if (r) ask({ condition: r.c.id, hospitals: [r.h.id], open: "" }); });
field.addEventListener("pointerover", (e) => { if (e.pointerType !== "touch") look(cellAt(e)?.dataset.cell); }); field.addEventListener("pointerleave", () => look());
field.addEventListener("focusin", (e) => { const b = cellAt(e); if (!b) return look(); for (const n of field.querySelectorAll('.cell[tabindex="0"]')) n.tabIndex = -1; b.tabIndex = 0; if (b.matches(":focus-visible")) look(b.dataset.cell); }); field.addEventListener("focusout", () => look());
field.addEventListener("keydown", (e) => {
  const b = cellAt(e), c = b && cells.get(b.dataset.cell), to = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[e.key]; if (!c || (!to && e.key !== "Home" && e.key !== "End")) return; e.preventDefault();
  const i = to ? c.i + to[0] : e.key === "Home" ? 0 : D.byC.length - 1, j = c.j + (to?.[1] ?? 0), n = [...cells].find(([, x]) => x.i === i && x.j === j); if (n) { const el = field.querySelector(`[data-cell="${n[0]}"]`); el.focus({ focusVisible: true, preventScroll: true }); el.scrollIntoView({ block: "nearest", inline: "nearest" }); }
});
/** The result under the hand: its hospital, its condition and its figures are said where the second line stands. */
let seen = "";
function mark(id) { const r = D.of.get(id); for (const n of field.querySelectorAll(".lit")) n.classList.remove("lit"); if (r) for (const q of [`[data-cell="${id}"]`, `[data-top="${r.c.id}"]`, `[data-name="${r.h.id}"]`]) field.querySelector(q)?.classList.add("lit"); }
function look(id = "", quiet) { if (S?.kind !== "all" || seen === id) return; seen = id; const r = D.of.get(id || v.open); mark(id || v.open); talk(app.classList.contains("phone") ? D.of.get(v.open) : r); if (!quiet) table?.point(id || null); }

/* ---------- movement: every lane goes from what it shows to what it should ---------- */
const alive = new Map(), heads = new Map(); let frame = 0, began = 0, rest = null, ghosts = [];
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
function place(jump) {
  const still = jump || calm.matches, before = fieldOn; for (const e of ghosts) e.el.remove(); ghosts = []; fieldOn = S.kind === "all"; app.classList.toggle("whole", fieldOn); app.classList.toggle("side", ["pair", "past"].includes(S.kind));
  G = room(); app.style.setProperty("--m", `${G.M}px`); if (fieldOn) return placeField(still);
  field.style.opacity = ""; const L = layout(); lanes.style.height = `${L.tall}px`; drawAxis();
  const old = new Map(alive), next = new Map(), claim = (l) => { let e = old.get(l.id); if (!e) for (const x of old.values()) if (x.l.role === l.role) { e = x; break; } if (e) old.delete(e.key); return e; };
  const first = S.all.map((l) => [l, old.get(l.id)]).filter(([, e]) => e); for (const [, e] of first) old.delete(e.key); const taken = new Map(first);
  for (const l of S.all) {
    const e = taken.get(l) ?? claim(l) ?? make(l), { y, h: hgt } = L.at.get(l), r = l.r.known ? l.r : null, cell = before && !G.phone && cells.get(l.id), to = { y, h: hgt, w: G.wall, k: G.k, len: 1, o: S.open.has(l.id) ? 1 : 0, rate: r?.rate ?? 0, erate: r?.erate ?? 0, lo: r?.lo ?? 0, hi: r?.hi ?? 0 };
    if (!e.cur) e.cur = cell ? { ...to, y: cell.y, h: cell.h, w: cell.w, k: cell.k, o: 0 } : { ...to, len: 0 }; else if (!e.l.r.known) Object.assign(e.cur, { rate: to.rate, erate: to.erate, lo: to.lo, hi: to.hi, len: 0 });
    e.from = { ...e.cur }; e.to = to; e.key = l.id; next.set(l.id, e); if (e.el.parentNode !== lanes) lanes.append(e.el); write(e, l);
  }
  for (const e of old.values()) e.el.remove(); alive.clear(); for (const [k, e] of next) alive.set(k, e);
  const at = document.activeElement; S.all.forEach((l, i) => { const el = alive.get(l.id).el; if (lanes.children[i + 1] !== el) lanes.insertBefore(el, lanes.children[i + 1]); }); if (at && lanes.contains(at) && document.activeElement !== at) at.focus({ preventScroll: true });
  const seen = new Set(); for (const { b, y } of L.heads) {
    let e = heads.get(b.id); if (!e) { e = { el: h("button", { type: "button", class: "block" }), y }; heads.set(b.id, e); lanes.append(e.el); } seen.add(b.id); e.from = e.y; e.to = y; e.el.className = `block${b.note ? " note" : ""}`; e.el.tabIndex = -1; e.el.dataset.block = b.id; e.el.disabled = !!b.note; e.el.onclick = b.note ? null : () => ask(b.h ? { hospitals: [b.h.id], condition: "all", open: "" } : { condition: b.c.id, open: "" });
    e.el.style.maxWidth = b.note || G.phone ? `${G.W - 2 * G.M}px` : `${G.label - G.M - 14}px`; e.el.replaceChildren(h("b", {}, b.name), b.sub ? (G.phone ? h("span", { class: "sub" }, `  ${b.sub}`) : h("small", {}, subOf(b))) : "");
  }
  for (const [k, e] of heads) if (!seen.has(k)) { e.el.remove(); heads.delete(k); }
  app.classList.toggle("fly", before && !still); go(still);
  if (!alive.has(small)) small = S.all[0]?.id; roving(small);
}
/** Back to the whole field: the lanes that are open shrink to their own places in it. */
function placeField(still) {
  axis.replaceChildren(); grid.replaceChildren(); for (const e of heads.values()) e.el.remove(); heads.clear(); drawField();
  for (const e of alive.values()) { const c = cells.get(e.key); if (still || G.phone || !c || !e.cur) { e.el.remove(); continue; } e.from = { ...e.cur }; e.to = { ...e.cur, y: c.y, h: c.h, w: c.w, k: c.k, o: 0, len: 1 }; e.el.className = "lane"; e.big.replaceChildren(); ghosts.push(e); }
  alive.clear(); app.classList.toggle("fly", !still); go(still);
}
function go(still) { cancelAnimationFrame(frame); clearTimeout(rest); began = performance.now(); if (still) step(1); else { step(0); frame = requestAnimationFrame(tick); rest = setTimeout(() => { cancelAnimationFrame(frame); step(1); }, MOVE + 160); } }
function step(t) {
  const k = t >= 1 ? 1 : ease(t); for (const e of [...alive.values(), ...ghosts]) { for (const f in e.to) e.cur[f] = e.from[f] + (e.to[f] - e.from[f]) * k; draw(e); } for (const e of heads.values()) { e.y = e.from + (e.to - e.from) * k; e.el.style.transform = `translateY(${px(e.y)}px)`; }
  if (fieldOn) field.style.opacity = ghosts.length ? k : 1; if (t >= 1) { for (const e of ghosts) e.el.remove(); ghosts = []; app.classList.remove("fly"); } app.classList.toggle("moving", t < 1);
}
function tick(now) { const t = Math.max(0, now - began) / MOVE; step(t); if (t < 1) frame = requestAnimationFrame(tick); else clearTimeout(rest); }

function drawAxis() {
  const w = G.wall, ticks = Array.from({ length: G.top / 10 + 1 }, (_, i) => i * 10).filter((t) => !G.phone || G.top < 50 || t % 20 === 0); grid.replaceChildren(...ticks.slice(1).map((t) => h("i", { style: { left: `${px(G.X(t))}px` } })));
  const order = h("button", { type: "button", class: "k-word", id: "order", "data-key": "order", "aria-haspopup": "dialog", "aria-label": `Order: ${ORDER[v.order]}`, onclick: () => openSheet(order, h("div", { role: "dialog", "aria-label": "Order" }, Object.entries(ORDER).map(([k, t]) => h("button", { type: "button", class: "k-row", "data-order": k, "aria-pressed": String(v.order === k), onclick: () => { closeSheet(true); state.set({ order: k }); } }, t))), { align: G.phone ? "end" : "start" }) }, `Order: ${WORD[v.order]}`);
  axis.replaceChildren(h("span", { class: "n", style: { left: `${w}px` } }, "Share of stays followed by a return"), ...ticks.map((t) => h("span", { class: "t", style: { left: `${px(G.X(t))}px` } }, t ? `${t}%` : "0")));
  if (!G.phone) for (const [x, text, wide] of [[G.rate, "Came back", 50], [G.right, "Returns of stays", 60]]) axis.append(h("span", { class: "r two", style: { right: `${G.W - x}px`, width: `${wide}px` } }, text));
  if (!G.phone && !G.two) axis.append(h("span", { class: "r two", style: { right: `${G.W - G.late}px`, width: "76px" } }, "Points from expected")); if (G.two) { axis.append(h("span", { class: "r", style: { right: `${G.W - G.late}px`, bottom: "22px" } }, "Points from expected")); for (const [y, x] of [["2025", G.late], ["2024", G.early]]) if (YEARS.has(y)) axis.append(h("span", { class: `r y${y === v.year ? " now" : ""}`, style: { right: `${G.W - x}px` } }, YEARS.get(y).brief)); }
  if (S.kind !== "past") { if (G.phone) { order.style.right = `${G.M}px`; order.style.bottom = "24px"; } else { order.style.left = `${G.label}px`; order.style.bottom = "6px"; } axis.append(order); }
}

/* ---------- words ---------- */
/** A press inside the drawing that asks for something else: the reader stays on the same result, or on the word that changed. */
function ask(x) {
  const ring = !!document.activeElement?.matches(":focus-visible"), kind = S.kind; closeSheet(); state.set(x); if (S.kind !== kind) scrollTo({ top: 0 });
  const id = S.all.find((l) => l.id === x.open || (l.pin && S.open.has(l.id)))?.id, to = alive.get(id)?.hit ?? document.querySelector(x.condition !== "all" ? "#w-condition" : "#w-first");
  if (!document.activeElement || document.activeElement === document.body || !document.activeElement.offsetWidth) to.focus({ preventScroll: true, focusVisible: ring }); setTimeout(() => (alive.get(id)?.el ?? to).scrollIntoView({ block: "nearest" }), calm.matches ? 0 : MOVE + 40);
}
function press(l) { if (l.pin) return; small = l.id; state.set({ open: S.open.has(l.id) ? "none" : l.id }); setTimeout(() => alive.get(l.id)?.el.scrollIntoView({ block: "nearest", behavior: calm.matches ? "auto" : "smooth" }), calm.matches ? 0 : MOVE + 40); }
/** From a count to the row of the table it was taken from. */
function record(r) { if (v.open !== r.id) state.set({ open: r.id }, { replace: true }); if (!table.isOpen) table.open(acts.list); table.choose(r.id); }
let hot = null;
function point(id, quiet) { if (S.kind === "all") return look(id ?? "", quiet); if (hot && alive.get(hot)) alive.get(hot).el.classList.remove("at"); hot = id; const e = id && alive.get(id); if (e) e.el.classList.add("at"); if (!quiet) table?.point(id); }
function roving(id) { small = id; for (const [k, e] of alive) e.hit.tabIndex = k === id ? 0 : -1; }
function keys(e) { const all = S.all.map((l) => l.id), i = all.indexOf(small), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (to === undefined || !all[to]) return; e.preventDefault(); const n = alive.get(all[to]); n.hit.focus({ focusVisible: true, preventScroll: true }); n.el.scrollIntoView({ block: "nearest" }); }

const counts = (o) => `${o.more} above, ${o.fewer} below`;
const ALSO = { urinary: "UTI", "heart-attack": "AMI myocardial infarction", "lung-clot": "pulmonary embolism", heartbeat: "arrhythmia", copd: "emphysema", "kidney-failure": "sudden renal", bleeding: "GI gastrointestinal" };
function pickCondition(by) {
  const go = (id) => { closeSheet(true); state.set({ condition: id, open: "" }); }, body = h("div"), all = [...D.C.values()].sort((a, b) => a.full.localeCompare(b.full)), line = findLine({ placeholder: "Find a condition", "aria-label": "Find a condition", oninput: () => fill() });
  const row = (id, name, o) => h("button", { type: "button", class: "k-row", "data-c": id, "aria-pressed": String(v.condition === id), onclick: () => go(id) }, h("span", {}, name), h("span", {}, counts(o)));
  const fill = () => { const typed = line.input.value.toLowerCase().split(/\s+/).filter(Boolean), at = (c) => c.full.toLowerCase().indexOf(typed[0]), hit = all.filter((c) => { const t = `${c.full} ${c.short} ${ALSO[c.id] ?? ""}`.toLowerCase(); return typed.every((w) => t.split(/[^a-z]+/).some((x) => x.startsWith(w))); }); if (typed.length) hit.sort((a, b) => (at(a) < 0) - (at(b) < 0) || at(a) - at(b)); body.replaceChildren(...(typed.length ? [] : [row("all", `All ${D.C.size} conditions`, D.whole)]), ...hit.map((c) => row(c.id, c.full, c)), hit.length ? "" : h("p", { class: "none" }, `No condition here by that name. PHC4 reports ${D.C.size}.`)); };
  fill(); openSheet(by, h("div", { class: "pick", role: "dialog", "aria-label": "Condition" }, line.el, body), { focus: matchMedia("(pointer: fine)").matches ? line.input : undefined });
}
/** A hospital that exists but is not in this report, by any name people use for it. */
const elsewhere = (text) => { const id = named_(text) ?? named_(text.trim().toUpperCase()); return id && ![...D.H.values()].some((x) => x.name === id) && everyName.find((e) => e.id === id)?.kind === "hospital" ? id : null; };
function pickHospital(by, i) {
  const body = h("div"), mine = S.hs.map((x) => x.id), now = mine[i], other = mine[1 - i], all = [...D.H.values()].sort((a, b) => a.full.localeCompare(b.full)), take = (id) => { const a = [...mine]; if (id === null) a.splice(i, 1); else a[i] = id; closeSheet(true); state.set({ hospitals: a.length ? a : ALL, open: "" }); };
  const line = findLine({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => fill() });
  const fill = () => { const text = line.input.value, out = text.trim().length < 3 ? null : matches(text, everyName.filter((e) => e.kind === "hospital").map((e) => e.id))[0], apart = out && !all.some((x) => x.name === out.id) ? out : null, exact = elsewhere(text), found = exact ? [] : matches(text, all.map((x) => x.name ?? x.id), { words: (id) => [all.find((x) => x.name === id)?.county, all.find((x) => x.name === id)?.reported] }).map((m) => ({ ...m, x: all.find((x) => x.name === m.id) })).filter((m) => m.x && m.x.id !== other), away = exact ?? (apart && (!found.length || (found[0].by && found[0].by !== found[0].x.county && !apart.by)) ? apart.id : null), hit = away ? [] : found; body.replaceChildren(...(hit.length ? hit.map(({ x, by: why }) => h("button", { type: "button", class: "k-row", "data-h": x.id, "aria-pressed": String(x.id === now), onclick: () => take(x.id) }, h("span", {}, x.full, why ? h("small", {}, why) : ""), h("span", {}, x.county, h("br"), counts(x)))) : [h("p", { class: "none" }, `${away ? `${fullName(away)} is not in this report.` : "No hospital here by that name."} It covers ${D.H.size} general hospitals in ${COUNTIES}.`)])); };
  fill(); openSheet(by, h("div", { class: "pick", role: "dialog", "aria-label": now ? `Change ${D.H.get(now).short}` : "Choose a hospital" }, line.el, now ? h("button", { type: "button", class: "k-row k-act", "data-out": "", onclick: () => take(null) }, h("span", {}, other ? `Take out ${D.H.get(now).short}` : `All ${D.H.size} hospitals`), h("span")) : "", body), { focus: matchMedia("(pointer: fine)").matches ? line.input : undefined });
}
function words() {
  const w = (id, text, open) => { const b = h("button", { type: "button", class: "k-word", id, "data-key": id, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => open(b) }, text); return b; }, [a, b] = S.hs;
  askLine.replaceChildren("After ", w("w-condition", S.c ? lower(S.c) : `any of ${D.C.size} conditions`, pickCondition), " at ", w("w-first", a ? a.short : `${D.H.size} hospitals`, (x) => pickHospital(x, 0)), ...(a ? [b ? " and " : ", ", w("w-second", b ? b.short : "add another", (x) => pickHospital(x, 1))] : []));
  scope.replaceChildren("Unplanned returns in Pennsylvania’s PHC4 report, adult stays ended ", w("w-year", D.period, pickYear), ", five Philadelphia-area counties. ", h("span", { class: "years" }, COVID()));
}
const pickYear = (by) => openSheet(by, h("div", { role: "dialog", "aria-label": "Stays ended" }, [...YEARS].map(([y, E]) => h("button", { type: "button", class: "k-row", "data-year": y, "aria-pressed": String(y === v.year), onclick: () => { closeSheet(true); state.set({ year: y }); } }, E.period))));
const lower = (c) => (c.short === "COPD" ? "COPD" : c.short.toLowerCase());
/** Figures under their own names, only where the drawing does not add them up: a hospital over all its conditions, or the result under the hand among all of them. */
const row = (name, cells) => h("div", { class: "fr" }, h("b", { class: "fn" }, name), cells.map(([k, text, tone]) => h("span", { class: tone ? `c${tone}` : "" }, h("b", {}, k), " ", text)));
function talk(r) {
  const { kind, hs } = S; said.className = kind; if (kind === "hospital" || kind === "pair") return said.replaceChildren(...hs.map((x) => row(x.short, [[`${x.more} of ${x.known}`, x.none ? "reported conditions above range" : "conditions above range", x.more && 1], [`${x.fewer} of ${x.known}`, "below", x.fewer && -1], [n0(x.back), "returns"], [fmt.n(x.expected, 1), "expected"]])));
  said.replaceChildren(...(kind !== "all" || !r ? [] : [row(`${r.h.short}, ${lower(r.c)}`, r.known ? [[pc(r.rate), "came back", r.mark], [pc(r.erate), "expected"], [pts(r.gap), "points"]] : [["Not reported,", `${r.n} ${r.n === 1 ? "stay" : "stays"}`]])]));
}
const luck = () => Math.round(D.whole.known * .025);
/** The two reports differ in one rule of counting, by the technical notes of the 2025 report. */
const COVID = () => "The 2023–24 figures exclude patients admitted with COVID-19. The 2024–25 figures include them.";
/** The sentence to cite, from what is chosen. */
function cite() {
  const { kind, hs, c, tally: t } = S, all = [...D.H.values()], open = D.of.get(v.open), side = (r) => (r.gap ? `${Math.abs(r.gap).toFixed(1)} points ${r.gap > 0 ? "above" : "below"} the ${pc(r.erate)} expected for its own patients` : `as expected for its own patients`);
  const at = (x) => `${x.full} (${x.county} County)`;
  const one = (r, first) => (r.known ? `${at(r.h)}${first ? ", after" : ":"} ${first ? `${lower(r.c)}: ` : ""}${pc(r.rate)} came back (${n0(r.back)} of ${n0(r.n)} stays), ${side(r)} and ${r.mark ? "outside" : "within"} the expected range, ${r.lo.toFixed(1)}% to ${pc(r.hi)}.${r.other?.known ? ` Stays ended ${YEARS.get(String(r.other.period)).period}: ${pc(r.other.rate)}, against ${pc(r.other.erate)} expected, ${SIDE[r.other.mark]} its range.` : ""}` : `${at(r.h)}${first ? `, after ${lower(r.c)}` : ""}: not reported, ${r.n} ${r.n === 1 ? "stay" : "stays"}, under 5.`);
  const lead = `Unplanned returns to any Pennsylvania hospital within 30 days, ${c ? `after ${lower(c)}` : `any of ${D.C.size} conditions`}, adult stays ended ${D.period}${hs.length ? "" : `, ${D.H.size} general hospitals in ${COUNTIES}`}.`;
  const sums = (x) => `${n0(x.back)} returns from ${n0(x.n)} stays, against ${fmt.n(x.expected, 1)} expected`, parts = [lead];
  if (kind === "condition") { const some = hs.map((x) => c.all.find((r) => r.h === x)).filter(Boolean); parts.push(...some.map((r) => one(r))); if (!some.length) parts.push(`Above the expected range at ${t.more} of ${t.known} hospitals, below at ${t.fewer}; together ${sums(t)}.`); if (open?.c === c && !some.includes(open)) parts.push(one(open)); }
  else if (hs.length) { parts.push(...hs.map((x) => `${at(x)}: above its expected range for ${x.more} of ${x.known} ${x.none ? "reported conditions" : "conditions"}, below for ${x.fewer}; ${sums(x)}${x.none ? `; ${x.none} not reported, under 5 stays` : ""}.`)); if (open && hs.includes(open.h)) parts.push(one(open, true)); }
  else {
    for (const f of v.show === "all" ? ["more", "fewer"] : [v.show]) { const most = Math.max(...all.map((x) => x[f])), top = all.filter((x) => x[f] === most).map((x) => x.full).sort(), where = f === "more" ? "above" : "below"; parts.push(`${D.whole[f]} of ${D.whole.known} results are ${where} the expected range, where chance alone could put about ${luck()}; the most at one hospital is ${most}, at ${and(top)}.`); }
    if (open && S.rows.includes(open)) parts.push(one(open, true));
  }
  return [...parts, `Planned returns and residents of other states are left out${kind === "all" || (t.none && !hs.length) ? `, and ${t.none} results from under 5 stays are not reported` : ""}. ${COVID()} Expected figures and ranges (5% test) are PHC4’s${hs.length || c ? "" : "; the number by chance is The Valley Desk’s estimate"}. Pennsylvania Health Care Cost Containment Council, ${D.source.title}${D.released ? `, ${D.released}` : ""}.`];
}
function icon(m) {
  const wide = m > 0 ? 46 : 36, g = s("svg", { width: wide, height: 18, viewBox: `0 0 ${wide} 18`, "aria-hidden": "true" }), t = m > 0 ? 44 : m < 0 ? 14 : 28, cap = `M${t - 6} 4a5 5 0 0 1 0 10`; g.append(s("rect", { class: "range", x: 18, y: 1, width: 16, height: 16 }), s("path", { class: "post", d: "M18 1v16M34 1v16" }), s("path", { class: "back", d: `M1 4H${t - 6}a5 5 0 0 1 0 10H1` }));
  if (m > 0) g.append(s("path", { class: "over", d: "M34 4H38a5 5 0 0 1 0 10H34" })); if (m < 0) g.append(s("path", { class: "under", d: cap }), s("path", { class: "short", d: "M15 9H18" })); return g;
}
function drawKey() {
  const t = S.tally, over = S.kind === "all" || S.kind === "past", at = document.activeElement?.dataset?.show, still = (mark, text) => h("div", { class: "still" }, mark, h("span", {}, text)), none = () => s("svg", { width: 14, height: 14, "aria-hidden": "true" }, s("path", { class: "nil", d: "M2 2h10v10h-10z" }));
  const act = (id, mark, text) => h("button", { type: "button", "data-show": id, "aria-pressed": String(v.show === id), onclick: () => state.set({ show: id, open: "" }) }, mark, h("span", {}, text));
  keyBox.replaceChildren(...(over ? [act("all", null, "All results"), act("more", icon(1), `${t.more} above expected range, about ${luck()} by chance`), act("fewer", icon(-1), `${t.fewer} below, about ${luck()} by chance`)] : [still(icon(1), `${t.more} above the expected range`), still(icon(-1), `${t.fewer} below`)]), S.kind === "past" ? "" : still(icon(0), `${t.within} within`), t.none && S.kind !== "past" ? still(none(), `${t.none} not reported, under 5 stays`) : "");
  if (at) keyBox.querySelector(`[data-show="${at}"]`)?.focus({ preventScroll: true });
}

/* ---------- list, source, download ---------- */
const COLS = [
  { id: "name", head: "Result", value: (r) => (S.c ? r.h.short : S.kind === "hospital" ? r.c.short : `${r.h.short}, ${r.c.short}`), search: 1 },
  { id: "rate", head: "Came back", unit: "%", of: "of stays", decimals: 1, value: (r) => (r.known ? r.rate : NR), always: true, means: "share of stays followed by an unplanned return to any Pennsylvania general hospital within 30 days" },
  { id: "erate", head: "Expected", unit: "%", of: "of stays", decimals: 1, value: (r) => (r.known ? r.erate : NR), always: true, means: "share PHC4 expected for that hospital's own patients" },
  { id: "gap", head: "Difference", unit: "points", decimals: 1, value: (r) => (r.known ? r.gap : NR), show: (x) => (typeof x === "number" ? pts(x) : "not reported"), means: "came back minus expected, percentage points" },
  { id: "side", head: "Range", value: (r) => (r.known ? reach(r) : NR), show: (x, r) => (r.known ? SIDE[r.mark] : "not reported"), order: ["furthest below first", "furthest above first"], means: "above, below or within PHC4's expected range" },
  { id: "n", head: "Stays", value: (r) => r.n, means: "stays counted, after exclusions" },
];
const FULL = [{ id: "hospital", head: "Hospital", value: (r) => r.h.full }, { id: "as", head: "Hospital name in the report", value: (r) => r.h.reported }, { id: "ccn", head: "Medicare number", value: (r) => r.h.ccn ?? gap("na", "shared with Thomas Jefferson University Hospital") }, { id: "county", head: "County", value: (r) => r.county }, { id: "condition", head: "Condition", value: (r) => r.c.full }, { id: "period", head: "Stays ended", value: () => D.period }, ...COLS.slice(1, 4), { ...COLS[4], show: undefined, value: (r) => (r.known ? SIDE[r.mark] : NR) }, { id: "back", head: "Returns", value: (r) => (r.known ? r.back : NR) }, { id: "expected", head: "Returns expected", value: (r) => (r.known ? r.expected : NR) }, { id: "low", head: "Expected range, low", value: (r) => (r.known ? r.low : NR) }, { id: "high", head: "Expected range, high", value: (r) => (r.known ? r.high : NR) }, COLS[5], { id: "p", head: "p-value", value: (r) => (r.known ? String(r.p) : NR) }, { id: "otherperiod", head: "Other year, stays ended", value: (r) => (r.other ? YEARS.get(String(r.other.period)).period : NR) }, { id: "othergap", head: "Other year, difference", unit: "points", decimals: 1, value: (r) => (r.other?.known ? r.other.gap : NR) }, { id: "otherside", head: "Other year, range", value: (r) => (r.other?.known ? SIDE[r.other.mark] : NR) }, { id: "record", head: "Record", value: (r) => r.record }, { id: "url", head: "File", value: (r) => r.url }, { id: "place", head: "Row in the file", value: (r) => r.place }];
function lists() {
  table = list({ name: "Results", things: ["result", "results"], columns: COLS.map(({ search, ...c }) => c), sort: ["side", "down"], needs: 860, width: 500,
    search: (r) => [r.h.full, r.h.reported, r.c.full, r.county, r.h.ccn ?? "", ...(r.h.name ? former(r.h.name).map((f) => f.name) : [])].join(" "),
    record: (r) => ({ ids: [["PHC4 table", r.place]], facts: [["Hospital", r.h.full], ["Name in the report", r.h.reported], ["Condition", r.c.full], ["Stays ended", D.period], ...(r.known ? [["Difference", `${pts(r.gap)} points`], ["Returns", r.back], ["Returns expected", r.expected, "", 1], ["Expected range", `${r.low} to ${r.high} returns`], ["p-value", String(r.p).replace("<.", "<0.")]] : []), ...(r.other ? [[YEARS.get(String(r.other.period)).period, r.other.known ? `${pc(r.other.rate)} came back, ${pc(r.other.erate)} expected, ${pts(r.other.gap)} points, ${SIDE[r.other.mark]} its range, ${n0(r.other.back)} of ${n0(r.other.n)} stays` : `not reported, ${r.other.n} ${r.other.n === 1 ? "stay" : "stays"}`]] : [])], links: [["PHC4 table", r.url], ["PHC4 table notes", r.notes]] }),
    where: (id) => alive.get(id)?.el ?? field.querySelector(`[data-cell="${id}"]`), onchoose: (id) => state.set({ open: id ?? "none" }), onpoint: (id) => point(id, true), onroom: () => requestAnimationFrame(() => place(true)) });
  table.onopen = (is) => state.set({ list: is ? "1" : "" }, { replace: true });
}
const says = () => (S.kind === "condition" ? `${S.c.full}, ${D.H.size} hospitals` : S.kind === "hospital" ? `${S.hs[0].full}, all conditions` : S.kind === "pair" ? `${S.hs[0].full} and ${S.hs[1].full}, all conditions` : v.show === "all" ? "Every hospital and condition" : `Results ${{ more: "above", fewer: "below" }[v.show]} the expected range`);
const source = () => ({
  cite: cite(),
  from: [...YEARS.values()].map((E) => [link(E.source.title, E.source.url), `, Pennsylvania Health Care Cost Containment Council (PHC4)${E.released ? `, ${E.released}` : ""}, stays ended ${E.period}`]),
  counted: ["A return counts for the hospital first left, whichever Pennsylvania hospital the patient came back to. Stays, not people: a patient admitted twice is counted twice. Planned returns and residents of other states are left out.", COVID(), "PHC4 sets the expected number from each hospital’s own patients: age, illness, laboratory results, socioeconomic status and more. Hospitals that closed, merged, are new or had under 5 stays for every condition are not in its report. New Jersey hospitals are not covered.", `About ${Math.round(D.whole.known * .025)} by chance: 2.5% of ${D.whole.known}, our estimate from PHC4’s 5% test.`, "Order against its range: how far the returns lie from expected toward, or past, the edge of the expected range.", "Each year has its own expected number and range. Commons data of December 24, 2026."],
  credit: D.source.attribution,
});
const save = () => download({ file: `readmissions-${D.brief.replace("–", "-")}-${S.kind === "condition" ? S.c.id : S.kind === "hospital" || S.kind === "pair" ? S.hs.map((x) => x.name).join("-and-") : { all: "all", more: "above-expected", fewer: "below-expected" }[v.show]}`, what: "Unplanned returns to hospital within 30 days, by hospital and condition", choices: { Results: says(), ...(S.hs.length && S.kind === "condition" ? { "Hospitals chosen": and(S.hs.map((x) => x.full)) } : {}), ...(table.isOpen && table.search ? { Search: table.search } : {}) }, shown: table.isOpen ? table.says : `${S.rows.length} results`, dates: `Stays ended ${D.period}`, definitions: ["A return is an unplanned admission to any Pennsylvania general or specialty general acute care hospital within 30 days of the first discharge, counted for the hospital first left.", "Counts are stays, not people. Adults 18 and older. Residents of other states are left out.", "Each year has its own expected number and range.", "Above and below mean the number of returns is outside PHC4's expected range for that hospital's own patients.", "Not reported: fewer than 5 stays.", COVID()], source: [`${D.source.publisher}, ${D.source.title}`, D.source.url], columns: FULL, rows: table.isOpen ? table.rows : S.rows });

/* ---------- together ---------- */
function render(changed) {
  v = { ...state.value, ...clean(state.value) }; D = YEARS.get(v.year); S = scene(); const wide = app.clientWidth; app.classList.toggle("phone", wide < 820); app.classList.toggle("narrow", wide >= 820 && wide < 1100); app.style.setProperty("--m", `${margin(wide)}px`); seen = "";
  words(); talk(); drawKey(); place(changed === "jump"); acts?.changed(!state.isDefault());
  if (S.kind === "all") { mark(v.open); talk(D.of.get(v.open)); }
  const chosen = [v.open, ...S.open].filter((id) => S.rows.some((r) => r.id === id)); table?.set({ rows: S.rows, chosen: v.open && chosen.includes(v.open) ? v.open : null });
}
try {
  YEARS = await load(); D = YEARS.get(HOME.year); lists(); acts = corner({ reset: () => { if (table.isOpen) table.close(); state.reset(); }, source, download: save, held: true, list: table }); app.append(acts.el);
  mend(state, clean); render("jump"); state.subscribe((_, changed) => { if (changed?.length === 1 && changed[0] === "list") { v = { ...v, list: state.value.list }; acts.changed(!state.isDefault()); return; } render(); });
  if (v.list) table.open(acts.list, { quiet: true });
  let was = G.W, tall = innerHeight; new ResizeObserver(() => { if (app.clientWidth !== was) { was = app.clientWidth; render("jump"); } }).observe(app); addEventListener("resize", () => { if (innerHeight !== tall) { tall = innerHeight; render("jump"); } }); document.fonts?.ready.then(() => place(false));
  setTimeout(() => { if (v.open && alive.get(v.open)) alive.get(v.open).el.scrollIntoView({ block: "nearest" }); ready(); }, calm.matches ? 0 : MOVE + 60);
} catch (e) { fail(e); }
