import { createState, h, s, fmt, ready, fail, announce } from "../shared/page.js";
import { corner, openSheet, closeSheet, sheetOpen, find, mend, link } from "../shared/corner.js";
import { list, download, unavailable, gap } from "../shared/evidence.js";
import { matches, show as fullName } from "../shared/names.js";
import { load, systems, lists, drugs, posts, pair, tally, past, IN, KINDS, CUTS, FEW, usd, plansOf } from "./data.js";
import { capsule } from "./pack.js";
import { scene } from "./scene.js";

const HOME = { a: "penn-medicine", b: "temple-health", kind: "commercial", drug: "", only: "", cut: 1, view: "pair", list: "" };
const state = createState(HOME), V = () => state.value, S = (k) => systems.get(k), app = document.querySelector("#app"), n0 = (v) => fmt.n(v), own = (t) => `${t}${/s$/.test(t) ? "’" : "’s"}`;
const cutWord = (c) => (c <= 1 ? "any amount" : `${c}× or more`), tiny = (t) => t.replace(/ (Medicine|Health)$/, ""), FULL = () => pair("penn-medicine", "temple-health", "commercial").n || 382;
const word = (id, text, attrs = {}) => h("button", { type: "button", class: "k-word", "data-key": id, id: `w-${id}`, "aria-haspopup": "dialog", "aria-expanded": "false", ...attrs }, text);
const name = (k) => { const x = S(k); return x.key.endsWith("-all") ? `${x.name}, all ${x.hospitals}` : x.name; }, plain = (k) => S(k).name;
const kindGap = (k, kind) => !posts(k, kind).size, sites = (x, n = app.clientWidth < 1100 ? tiny(x.name) : x.name) => (x.hospitals < x.of ? `${x.hospitals} of ${x.of} ${n} hospitals` : x.hospitals > 1 ? `${x.hospitals} ${n} hospitals` : "1 hospital") + (x.lists.length > x.hospitals ? `, ${x.lists.length} lists` : "");
const single = (k) => S(k).lists.length === 1;

/* ---------- the frame ---------- */
const title = h("h1", { class: "d-title" }), line = h("div", { class: "d-line" }), canvas = h("canvas", { class: "d-beads", tabindex: "0", role: "slider", "aria-label": "Drugs, one bead each", "aria-valuemin": "1" }), tags = h("div", { class: "d-tags" }), stage = h("div", { class: "d-stage" }, canvas, tags), strip = h("section", { class: "d-strip", "aria-label": "One drug" }), foot = h("div", { class: "d-foot" });
let show, table, others, acts, rows = [], alone = [], order = [], point = null, held = null, mouse = null;

/* ---------- what is shown ---------- */
const kept = (r) => past(r, V().cut) && (!V().only || IN[V().only](r));
function chosen() { const v = V(); return rows.find((r) => r.id === v.drug) ?? (v.drug ? null : [...rows].sort((x, y) => x.drug.rank - y.drug.rank)[0]) ?? null; }
/** From the seam outward: the closest prices first, and past them the drugs on which every hospital agrees. */
const outward = (all, side) => all.filter((r) => r.side === side).sort((x, y) => x.every - y.every || x.times - y.times || x.drug.rank - y.drug.rank);
const beadsOf = (p, b, f) => f.beads.map(([r, u, v]) => ({ key: `${r.id}|${b}`, drug: r.id, u, v, side: r.side === "same" ? "same" : r.side, fill: r.every ? 1 : 0, show: kept(r) ? 1 : 0.2 }));

function draw(move = true) {
  const v = V(), all = v.view === "all"; document.body.classList.toggle("d-all", all); const p = pair(v.a, v.b, v.kind); rows = p.rows;
  const at = document.activeElement?.closest?.("#app") ? document.activeElement.id : ""; alone = []; heading(p, all); point = null; const cs = getComputedStyle(app), W = app.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  if (all) overview(W, move); else single1(p, W, move);
  acts.changed(!["a", "b", "kind", "drug", "only", "cut", "view"].every((k) => String(v[k]) === String(HOME[k]))); fill(); if (at && !document.activeElement?.id) document.getElementById(at)?.focus({ preventScroll: true });
}

function heading(p, all) {
  app.classList.toggle("d-tight", app.clientWidth > 699 && app.clientWidth < 900 && innerHeight < 720); app.classList.toggle("d-slim", app.clientWidth > 699 && app.clientWidth < 960); app.classList.toggle("d-mid2", app.clientWidth > 699 && app.clientWidth < 1100); const v = V(), a = word("a", name(v.a), { class: "k-word d-a", onclick: () => pickSystem("a") }), b = word("b", all ? "every other system" : name(v.b), { class: "k-word d-b", onclick: () => pickSystem("b") });
  title.replaceChildren("Drug prices, ", h("span", { class: "d-nb" }, a), all ? " and " : " and ", h("span", { class: "d-nb" }, b));
  const kind = word("kind", KINDS[v.kind].word, { onclick: pickKind }); line.replaceChildren(h("span", {}, "Posted ", kind, all ? " for shared drugs, Philadelphia area, " : `${p.n < FEW ? "" : ` for ${n0(p.n)} shared drugs`}, Philadelphia area, `, h("span", { class: "d-nb" }, years(all ? [...systems.keys()] : [v.a, v.b]))), h("div", { class: "d-ways" }, all ? "" : flip(), app.clientWidth < 700 ? "" : turn(all))); foot.replaceChildren(app.clientWidth < 700 ? turn(all) : "");
  if (!all && p.rows.length) {
    const set = p.rows.filter(kept);
    const group = (side, system) => {
      const range = values => {
        const low = Math.min(...values), high = Math.max(...values);
        return low === high ? low : low + "–" + high;
      };
      return `${plain(system)} · ${range(set.map(r => r[side].h))} of ${S(system).hospitals} reporting hospitals · ${range(set.map(r => r[side].at.length))} of ${S(system).lists.length} lists`;
    };
    if (set.length) line.append(h("p", { class: "d-scope" }, "Only hospitals posting the selected price for a drug count for that drug. A reporting hospital can cover several sites. ",
      h("br"), group("a", v.a), h("br"), group("b", v.b)));
  }
}
/** Two small pictures lead on from this one, each drawn as it will look: the other kind of price, and every other system. */
const way = (id, said, art, head, ...under) => h("button", { type: "button", class: "d-way", id, "aria-label": said }, art, h("span", {}, h("b", {}, head), h("span", {}, ...under)));
const lowers = (t, a, b) => [h("b", { class: "d-ca" }, n0(t.lowA)), ` lower at ${tiny(plain(a))}, `, h("b", { class: "d-cb" }, n0(t.lowB)), ` at ${tiny(plain(b))}`];
function flip() {
  const v = V(), k = v.kind === "list" ? "commercial" : "list", t = pair(v.a, v.b, k); if (t.n < FEW) return "";
  const el = way("flip", `By ${KINDS[k].word}: ${t.lowA} drugs lower at ${plain(v.a)}, ${t.lowB} at ${plain(v.b)}`, small([{ t, y: 15, r: 13 }], 104, 30), `By ${KINDS[k].word}`, ...lowers(t, v.a, v.b)); el.addEventListener("click", () => state.set({ kind: k, only: "" })); return el;
}
function turn(all) {
  const v = V(), a = tiny(plain(v.a)), b = tiny(plain(v.b)); let el;
  if (all) { const t = pair(v.a, v.b, v.kind); el = way("turn", `${plain(v.a)} and ${plain(v.b)}`, small([{ t, y: 15, r: 13 }], 104, 30), `${a} and ${b}`, ...(t.n < FEW ? ["one pair"] : lowers(t, v.a, v.b))); }
  else { const { good } = against(), step = 38 / Math.max(8, good.length); el = way("turn", "Every other system", small(good.map((o, i) => ({ t: o.p, y: 1 + step * (i + 0.5), r: step * 0.36 })), 64, 40), "Every other system", good.length ? `${new Set(good.map((o) => o.x.id)).size} against ${a}` : `none against ${a}`); }
  el.addEventListener("click", () => state.set({ view: all ? "pair" : "all", only: "" })); return el;
}
/** Capsules in little, one scale for all of them: as long on each side as the drugs lower there, solid at the ends where every hospital agrees. */
function small(rows, W, H) {
  const l = Math.max(1, ...rows.map((o) => o.t.lowA + o.t.same / 2)), r = Math.max(1, ...rows.map((o) => o.t.lowB + o.t.same / 2)), u = (W - 2) / (l + r), x0 = 1 + l * u, one = rows.length === 1;
  return s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true", class: "d-small" }, rows.map(({ t, y, r }) => {
    const half = (d, n, sure, c) => { const len = n * u, rx = Math.min(r, len), id = `c${Math.random().toString(36).slice(2, 9)}`, far = x0 + d * len, shape = `M${x0},${y - r}H${far - d * rx}A${rx},${r} 0 0 ${d > 0 ? 1 : 0} ${far - d * rx},${y + r}H${x0}Z`; return n ? [s("clipPath", { id }, s("path", { d: shape })), s("path", { d: shape, class: `${c} d-tint` }), s("rect", { x: d > 0 ? far - sure * u : far, y: y - r, width: sure * u, height: r * 2, class: c, "clip-path": `url(#${id})` }), one && s("path", { d: shape, class: `${c} d-edge` })] : []; };
    return [...half(-1, t.lowA + t.same / 2, t.A, "d-pa"), ...half(1, t.lowB + t.same / 2, t.B, "d-pb")]; }), s("line", { x1: x0, x2: x0, y1: rows.length ? rows[0].y - rows[0].r - 1 : 0, y2: rows.length ? rows.at(-1).y + rows.at(-1).r + 1 : H, class: "d-seam" }));
}
const datesOf = (keys) => keys.flatMap((k) => S(k).lists.map((l) => l.date)).filter(Boolean).sort();
function years(keys) { const d = datesOf(keys), m = (x) => fmt.date(x.slice(0, 7)); if (!d.length) return "undated"; const a = m(d[0]), z = m(d.at(-1)); return a === z ? a : a.slice(-4) === z.slice(-4) ? `${a.slice(0, -5)}–${z}` : `${a}–${z}`; }

/* ---------- one pair ---------- */
/** The capsule whose beads are largest in the room: few drugs make large beads. */
function fit(left, same, right, room, W, up) {
  let best = null; for (const R of up ? [5, 7, 9, 11, 13] : [5, 7, 9, 11, 13]) { const f = capsule(left, same, right, R), long = f.to - f.from, pitch = up ? Math.min(W * 0.5 / (R + 0.5), 490 / long, 22) : Math.min((W - 4) / long, room / (R + 0.5), 40); if (!best || pitch > best.pitch + 0.01) best = { pitch, R, f }; } return best;
}
/** The four runs of beads. In each the gap between the two prices grows outward from its own start, so each has its own wedge and its own figures. */
const gapsay = (t) => (t >= 10 ? n0(Math.round(t)) : t < 1.1 ? String(+t.toFixed(2)) : String(+t.toFixed(1))) + "×";
function runs(f) {
  return [["a", true], ["a", false], ["b", false], ["b", true]].map(([side, every]) => { const us = f.beads.filter(([r]) => r.side === side && r.every === every); if (!us.length) return null; const at = us.map(([, u]) => u), t = us.map(([r]) => r.times), d = side === "a" ? -1 : 1; return { side, every, d, from: d * (Math.min(...at.map(Math.abs)) - 0.43), to: d * (Math.max(...at.map(Math.abs)) + 0.43), low: gapsay(Math.min(...t)), high: gapsay(Math.max(...t)), seam: !every || !f.beads.some(([r]) => r.side === side && !r.every) }; }).filter(Boolean);
}
function single1(p, W, move) {
  const v = V(), gone = [v.a, v.b].filter((k) => kindGap(k, v.kind)); strip.hidden = false; tags.replaceChildren(); const up = W < 620, tight = innerHeight < 720;
  const room = Math.max(140, innerHeight - app.offsetTop - stage.offsetTop - (tight ? 222 : 292) - (up ? 0 : 172) - (W < 860 ? 22 : 0));
  if (gone.length || p.n < FEW) return unmatched(p, W, move, gone, up, room);
  canvas.tabIndex = 0; const left = outward(rows, "a"), same = rows.filter((r) => r.side === "same"), right = outward(rows, "b"), live = tally(rows.filter((r) => past(r, v.cut))), top = topTags(live), base = baseTags(live);
  const { pitch, R, f } = fit(left, same, right, room, W, up), thick = (R + 0.5) * pitch, long = (f.to - f.from) * pitch;
  tags.replaceChildren(...top.map((t) => t.el), ...base.map((t) => t.el)); const M = (x) => x * pitch; let x0, y0, H;
  const ends = (side, every) => { const us = f.beads.filter(([r]) => r.side === side && r.every === every).map(([, u]) => Math.abs(u)); return us.length ? [Math.min(...us), Math.max(...us)] : null; }, eA = ends("a", true), eB = ends("b", true);
  const split = (e, side, len) => { if (!e) return f.g + len; const inner = ends(side, false); if (!inner) return f.g; return (e[0] + inner[1]) / 2; }, sA = -split(eA, "a", f.lenL), sB = split(eB, "b", f.lenR);
  const reach = { A: [f.from, sA], dep: [sA, sB], B: [sB, f.to] }, marks = [], scale = runs(f), wedge = (q, pts) => marks.push(Object.assign(pts, { side: q.side }));
  if (!up) {
    if (top.reduce((n, t) => n + t.el.offsetWidth + 24, -24) > W) for (const t of top) if (t.id !== "dep") t.el.classList.add("d-narrow");
    const topH = top.length ? Math.max(...top.map((t) => t.el.offsetHeight)) + 26 : 16; x0 = (W - long) / 2 - M(f.from); y0 = topH + thick / 2 + 6; H = topH + thick + 12;
    const spread = (items, lo, hi, gap = 24) => { let e = lo; for (const t of items) { t.w = t.el.offsetWidth; t.x = Math.max(e, t.at - t.w / 2); e = t.x + t.w + gap; } let z = hi; for (const t of [...items].reverse()) { t.x = Math.min(t.x, z - t.w); z = t.x - gap; } for (const t of items) t.el.style.left = `${Math.round(t.x)}px`; };
    for (const t of top) t.at = x0 + M((reach[t.id][0] + reach[t.id][1]) / 2); spread(top, 0, W - 2);
    for (const t of top) { const a = x0 + M(reach[t.id][0]) + 3, b = x0 + M(reach[t.id][1]) - 3, y = topH - 7, mid = (a + b) / 2, foot = Math.max(t.x + 6, Math.min(t.x + t.w - 6, mid)); t.el.style.top = `${topH - 26 - t.el.offsetHeight}px`; marks.push([[a, y + 6], [a, y], [b, y], [b, y + 6]], [[mid, y], [mid, y - 6], [foot, y - 12]]); }
    // under each run a wedge that widens as the gap between the prices does
    for (const q of scale) { const a = x0 + M(q.from) + q.d * 2, b = x0 + M(q.to) - q.d * 2, y = H + 2; wedge(q, [[a, y], [b, y], [b, y + 8], [a, y + 1.2]]); q.at = (a + b) / 2; q.el = h("span", { class: "d-rule", "data-run": `${q.side}${q.every ? "-every" : ""}` }, q.low === q.high ? `${q.high} apart` : q.seam ? `up to ${q.high} apart` : `${q.low} to ${q.high} apart`); tags.append(q.el); q.el.style.top = `${H + 14}px`; }
    if (scale.length) { spread(scale, 0, W - 2, 14); H += 34; }
    const drop = Math.max(base[0].el.offsetHeight, base[2].el.offsetHeight) + 8, need = 36 + base.reduce((a, t) => a + t.el.offsetWidth, 0), under = need > W, wide = Math.min(W, Math.max(long, need)), l = (W - wide) / 2; for (const t of base) { t.el.style.top = `${H + (t.id === "by" && !under ? 0 : 10) + (under && t.id === "by" ? drop : 0)}px`; if (t.id === "lowA") t.el.style.left = `${l}px`; else if (t.id === "lowB") t.el.style.right = `${l}px`; else { t.el.style.left = `${Math.round(under ? (W - t.el.offsetWidth) / 2 : Math.min(W - l - base[2].el.offsetWidth - t.el.offsetWidth - 20, Math.max(l + base[0].el.offsetWidth + 20, x0 - t.el.offsetWidth / 2)))}px`; } }
    H += 10 + Math.max(...base.map((t) => t.el.offsetHeight + (under && t.id === "by" ? drop : 0)));
    // A small capsule stands in the middle of the room a full one takes, so that what is under it keeps its place.
    const spare = Math.max(0, room + (tight ? 150 : 172) - H) / 2, most = Math.min(spare, 90); if (most > 0 && thick < room * 0.8) { y0 += most; H += most * 2; for (const k of marks) for (const q of k) q[1] += most; for (const t of tags.children) t.style.top = `${parseFloat(t.style.top) + most}px`; }
  } else {
    const [mA, mBy, mB] = base, edge = 36, topH = mA.el.offsetHeight + 16; x0 = edge + thick / 2; y0 = topH + 6 - M(f.from); const X = edge + thick + 28, items = [], at = { A: M(sA + f.from) / 2, by: 0, dep: M(sA + sB) / 2, B: M(sB + f.to) / 2 };
    mA.el.style.top = "0"; for (const t of [...top, mBy]) { t.el.style.left = `${X}px`; t.el.style.width = `${W - X}px`; t.h = t.el.offsetHeight; t.at = y0 + at[t.id] - t.h / 2; }
    const seq = ["A", ...(at.dep < 0 ? ["dep", "by"] : ["by", "dep"]), "B"]; for (const id of seq) { const t = [mBy, ...top].find((x) => x.id === id); if (t) items.push(t); }
    let e = topH; for (const t of items) { t.y = Math.max(e, t.at); e = t.y + t.h + 10; } H = Math.max(topH + long + 14, e); let z = H; for (const t of [...items].reverse()) { t.y = Math.min(t.y, z - t.h); z = t.y - 10; } for (const t of items) t.el.style.top = `${Math.round(t.y)}px`;
    for (const q of scale) { const a = y0 + M(q.from) + q.d * 2, b = y0 + M(q.to) - q.d * 2, x = edge - 6; wedge(q, [[x, a], [x, b], [x - 8, b], [x - 1.2, a]]); const say = (y, text, run) => tags.append(h("span", { class: "d-rule d-side", ...(run ? { "data-run": `${q.side}${q.every ? "-every" : ""}` } : {}), style: { right: `${W - edge + 18}px`, top: `${y}px` } }, text)); say(b - q.d * 8, q.high, true); if (Math.abs(b - a) > 44 && q.low !== q.high) say(a + q.d * 8, q.low); }
    mB.el.style.top = `${H + 14}px`;
    for (const t of top) { const a = y0 + M(reach[t.id][0]) + 3, b = y0 + M(reach[t.id][1]) - 3, x = edge + thick + 9; marks.push([[x - 4, a], [x, a], [x, b], [x - 4, b]], [[x, Math.min(b, Math.max(a, t.y + 12))], [x + 11, t.y + 12]]); } H += 14 + mB.el.offsetHeight;
  }
  const at = (u, w) => (up ? [x0 + w * pitch, y0 + u * pitch] : [x0 + u * pitch, y0 + w * pitch]), beads = beadsOf(p, v.b, f).map((b) => { const [x, y] = at(b.u, b.v), [sx, sy] = at(0, b.v * 0.6); return { ...b, x, y, r: pitch * 0.405, start: { x: sx, y: sy } }; });
  const [cx, cy] = at(0, 0); stage.style.height = `${H}px`; order = [...left].reverse().concat(same, right);
  show.set({ W, H, beads, marks, shells: [{ key: v.b, x: cx, y: cy, r: f.r * pitch, L: f.lenL * pitch, R: f.lenR * pitch, g: f.g * pitch, line: 1.6, up, dashA: !S(v.a).sure, dashB: !S(v.b).sure }] }, move);
  canvas.setAttribute("aria-valuemax", order.length); light(); one(chosen());
}
/** Nothing to compare: the half that is posted stays drawn beside an empty one. */
function unmatched(p, W, move, gone, up, room) {
  const v = V(), k = KINDS[v.kind], cap = k.word[0].toUpperCase() + k.word.slice(1); strip.hidden = true; order = []; canvas.tabIndex = -1;
  const near = Object.keys(KINDS).find((q) => q !== v.kind && pair(v.a, v.b, q).n >= FEW), said = (what, text) => unavailable({ what, word: text, near: near && KINDS[near].word, go: () => state.set({ kind: near, only: "" }) });
  const have = gone.length === 1 ? [v.a, v.b].find((x) => x !== gone[0]) : null, side = have === v.a ? "a" : "b"; let few = false;
  if (have && posts(have, v.kind).size >= FEW) alone = [...posts(have, v.kind)].map(([id, o]) => ({ id, drug: drugs.get(id), [side]: o, side, missing: side === "a" ? "b" : "a", every: false, times: 1 })).sort((x, y) => x.drug.rank - y.drug.rank); else few = true;
  const { pitch, R, f } = few ? { pitch: up ? 14 : 24, R: 9, f: { beads: [], g: 0, r: 4.6, lenL: 12, lenR: 12, from: -12, to: 12 } } : (() => { let b = null; for (const R of up ? [9, 11, 13] : [11, 13, 15, 17, 19]) { const c = capsule(side === "a" ? alone : [], [], side === "b" ? alone : [], R), len = Math.max(c.lenL, c.lenR), other = up ? 13 : Math.max(13, len * 0.6), q = up ? Math.min(W * 0.4 / (R + 0.5), 560 / (len + other)) : Math.min((W - 4) / (len + other), (room + 170) / (R + 0.5)); if (side === "a") { c.lenR = other; c.to = other; } else { c.lenL = other; c.from = -other; } if (!b || q > b.pitch) b = { pitch: q, R, f: c }; } return b; })();
  const M = (x) => x * pitch, thick = (R + 0.5) * pitch, long = M(f.to - f.from), y = few ? 20 : up ? 74 : 30, x0 = up ? thick / 2 + 4 : (W - long) / 2 - M(f.from), y0 = up ? y - M(f.from) : y + thick / 2; let H = y + (up ? long : thick) + 24;
  const note = h("div", { class: "d-gone" }, gone.length ? said(`${cap} at ${gone.map(plain).join(" and ")}`, "none posted") : said(`${plain(v.a)} and ${plain(v.b)}`, `${p.n} ${p.n === 1 ? "drug" : "drugs"} in common, too few to compare`)); tags.append(note);
  if (few) { note.style.left = up ? "0" : `${(W - note.offsetWidth) / 2}px`; note.style.top = `${H}px`; H += note.offsetHeight + 10; }
  else {
    const big = h("div", { class: `d-count d-m d-m${side}` }, h("button", { type: "button", id: "c-alone", "aria-label": `${alone.length} drugs. Open them`, onclick: () => state.set({ list: V().list ? "" : "drugs" }) }, n0(alone.length)), h("span", {}, `drugs with ${k.word} at`, h("br"), word("sites-alone", sites(S(have)), { onclick: () => pickSites(have, "sites-alone") }))); tags.append(big);
    const mid = side === "a" ? f.to / 2 : f.from / 2; if (up) { big.style.top = "0"; note.style.left = `${thick + 22}px`; note.style.width = `${W - thick - 22}px`; note.style.top = `${y0 + M(mid) - note.offsetHeight / 2}px`; H = Math.max(H, y0 + M(mid) + note.offsetHeight / 2 + 10); }
    else { note.style.left = `${x0 + M(mid) - note.offsetWidth / 2 + (side === "a" ? -10 : 10)}px`; note.style.top = `${y0 - note.offsetHeight / 2}px`; big.style.top = `${H - 6}px`; big.style[side === "a" ? "left" : "right"] = `${(W - long) / 2}px`; H += big.offsetHeight + 10; }
  }
  const at = (u, w) => (up ? [x0 + M(w), y0 + M(u)] : [x0 + M(u), y0 + M(w)]), beads = f.beads.map(([r, u, w]) => { const [bx, by] = at(u, w); return { key: `${r.id}|${v.b}`, drug: r.id, side, fill: 0.3, show: 1, x: bx, y: by, r: pitch * 0.405 }; }), [cx, cy] = at(0, 0);
  canvas.dataset.beads = beads.length; stage.style.height = `${H}px`; show.set({ W, H, beads, marks: [], shells: [{ key: v.b, x: cx, y: cy, r: f.r * pitch, L: M(f.lenL), R: M(f.lenR), g: 0, line: 1.6, up, dashA: few || side === "b", dashB: few || side === "a" }] }, move); show.light(null, null);
}
/** A count on the drawing. Pressing it lights those drugs and opens them in the list. */
const count = (id, big, words, cls = "") => h("div", { class: `d-count ${cls}` }, h("button", { type: "button", id: `c-${id}`, "data-count": id, "aria-pressed": String(V().only === id), disabled: !big, onclick: () => state.set(V().only === id ? { only: "" } : { only: id, list: "drugs" }), "aria-label": `${big} drugs. Open them` }, n0(big)), h("span", {}, words));
function topTags(t) {
  const v = V(), A = plain(v.a), B = plain(v.b); if (single(v.a) && single(v.b)) return [];
  const of = (k, x) => (single(k) ? x : `all ${tiny(x)} reports`), all = (k, o, x, y) => [`${of(k, x)} lower `, h("br"), `than ${of(o, y)}`];
  const out = []; if (t.A) out.push({ id: "A", el: count("A", t.A, all(v.a, v.b, A, B), "d-t d-ta") }); if (t.dep) out.push({ id: "dep", el: count("dep", t.dep, ["depend on ", h("br"), "the hospital"], "d-t") }); if (t.B) out.push({ id: "B", el: count("B", t.B, all(v.b, v.a, B, A), "d-t d-tb") }); return out;
}
function baseTags(t) {
  const v = V(), mk = (id, k, big, cls) => { const x = S(k), w = word(`sites-${id}`, sites(x), { onclick: () => pickSites(k, `sites-${id}`) }); return { id, el: count(id, big, [x.hospitals > 1 ? "lower median among" : `lower at ${x.name}`, h("br"), w, x.sure ? (x.hand ? h("b", { class: "d-unsure d-hand" }, "amount a price buys checked by hand") : null) : h("b", { class: "d-unsure" }, "amount a price buys not confirmed")], cls) }; };
  const by = h("div", { class: "d-by" }, single(v.a) && single(v.b) ? "prices apart " : "medians apart ", h("br"), "by ", h("span", { class: "d-nb" }, word("cut", cutWord(v.cut), { onclick: pickCut })), t.same ? h("button", { type: "button", class: "ev-act d-same", id: "c-same", "data-count": "same", "aria-pressed": String(v.only === "same"), onclick: () => state.set(v.only === "same" ? { only: "" } : { only: "same", list: "drugs" }) }, `${n0(t.same)} the same`) : null);
  const a = mk("lowA", v.a, t.lowA, "d-m d-ma"), b = mk("lowB", v.b, t.lowB, "d-m d-mb");
  for (const [me, k] of [[a, v.a], [b, v.b]]) { const w = S(k).whole; if (!w) continue; const o = k === v.a ? pair(w, v.b, v.kind) : pair(v.a, w, v.kind); if (o.n >= FEW) me.el.lastChild.append(h("button", { type: "button", class: "ev-act d-whole", id: `whole-${k}`, onclick: () => state.set(k === v.a ? { a: w, only: "" } : { b: w, only: "" }) }, `All ${S(w).hospitals}, amount a price buys not confirmed`, h("span", {}, h("b", { class: "d-ca" }, n0(o.lowA)), "\u2002", h("b", { class: "d-cb" }, n0(o.lowB))))); }
  return [a, { id: "by", el: by }, b];
}

/* ---------- every other system ---------- */
const against = () => { const v = V(), part = S(v.a), out = [...systems.values()].filter((x) => x.id !== part.id).map((x) => ({ x, p: pair(v.a, x.key, v.kind) })); const good = out.filter((o) => o.p.n >= FEW).sort((m, n) => n.x.sure - m.x.sure || n.p.lowA / n.p.n - m.p.lowA / m.p.n || n.p.n - m.p.n), bad = out.filter((o) => o.p.n < FEW && !(o.x.part && out.some((q) => q.x.key === o.x.part && q.p.n < FEW))); return { good, bad }; };
function overview(W, move) {
  const v = V(), { good, bad } = against(), slim = W < 620; strip.hidden = true; tags.replaceChildren(); order = []; canvas.tabIndex = -1; const A = plain(v.a); let headH = slim ? 84 : 58;
  if (!good.length) { show.set({ W, H: 200, beads: [], shells: [], marks: [] }, move); stage.style.height = "200px"; tags.append(h("div", { class: "d-gone", style: { top: "60px" } }, unavailable({ what: `${KINDS[v.kind].word[0].toUpperCase()}${KINDS[v.kind].word.slice(1)} at ${A}`, word: "none posted", near: KINDS.commercial.word, go: () => state.set({ kind: "commercial" }) }))); return; }
  const left = slim ? 0 : Math.min(250, W * 0.25), numb = slim ? 42 : 46, gapped = slim ? 34 : 5, groups = F2(good) ? (slim ? 30 : 24) : 0;
  if (bad.length) tags.append(h("p", { class: "d-bad" }, h("b", {}, "Not compared: "), bad.map((o) => `${name(o.x.key)}, ${kindGap(o.x.key, v.kind) ? "none posted" : `${o.p.n} in common`}`).join("; "))); const note = tags.firstElementChild, noteH = note ? note.offsetHeight + 10 : 0;
  const room = innerHeight - app.offsetTop - stage.offsetTop - headH - groups - noteH - 64;
  // as many beads across each capsule as make them largest in the width and the height there is
  let best = null; for (const R of slim ? [9] : [3, 4, 5, 6]) {
    const F = good.map((o) => ({ ...o, f: capsule(outward(o.p.rows, "a"), o.p.rows.filter((r) => r.side === "same"), outward(o.p.rows, "b"), R) })), l = Math.max(...F.map((o) => -o.f.from)), r = Math.max(...F.map((o) => o.f.to)), pitch = Math.min((W - left - numb * 2) / (l + r), slim ? 9 : Math.max(3.6, (room / F.length - gapped) / (R + 0.5)), 13), fits = slim || (R + 0.5) * pitch + gapped <= room / F.length + 0.5; if (!best || (fits && pitch > best.pitch + 0.01)) best = { R, F, l, r, pitch }; }
  const { R, F, l, r, pitch } = best, thick = (R + 0.5) * pitch, step = thick + (slim ? gapped : Math.max(gapped, Math.min(16, room / F.length - thick))), seam = left + numb + l * pitch + Math.max(0, (W - left - numb * 2 - (l + r) * pitch) / 2), beads = [], shells = []; let y = headH, split = false;
  const head = (cls, st, ...kids) => tags.append(h("div", { class: `d-over ${cls}`, style: { ...st, bottom: `calc(100% - ${headH - 12}px)` } }, ...kids)); head("d-ha", { right: `${W - seam + 10}px`, maxWidth: `${seam - left - 10}px` }, `lower at ${slim ? tiny(A) : A},`, h("br"), "largest share first"); head("d-hb", { left: `${seam + 10}px`, maxWidth: `${W - seam - 10}px` }, "lower at", h("br"), "the other");
  if (slim) headH = Math.max(headH, 40 + Math.max(...[...tags.querySelectorAll(".d-over")].map((x) => x.offsetHeight))); for (const x of tags.querySelectorAll(".d-over")) x.style.bottom = `calc(100% - ${headH - 12}px)`; y = headH;
  tags.append(h("div", { class: "d-key", style: slim ? { top: "0" } : { top: `${headH - 54}px` } }, h("span", {}, dot("d-kt"), "all reporting lists"), h("span", {}, dot("d-ks"), "depends on the hospital")));
  for (const { x, p, f } of F) {
    if (!x.sure && !split) { split = true; if (groups) { tags.append(h("p", { class: "d-group", style: { top: `${y + 2}px` } }, "Amount a price buys not confirmed")); y += groups; } } const cy = y + (slim ? 24 : 0) + thick / 2;
    tags.append(h("button", { type: "button", class: "d-row", "data-row": x.key, style: { top: `${y - (slim ? 2 : (step - thick) / 2)}px`, height: `${step}px` }, onclick: () => state.set({ b: x.key, view: "pair", only: "" }), "aria-label": `${name(x.key)}: ${p.lowA} drugs lower at ${A}, ${p.lowB} lower at ${x.name}, ${p.n} shared` }, h("span", { class: "d-rn" }, name(x.key), x.hospitals < x.of ? h("small", {}, ` ${x.hospitals} of ${x.of} hospitals`) : x.hand ? h("small", {}, " amount checked by hand") : null)));
    const num = (c, n, st) => h("b", { class: `d-end ${c}`, style: { ...st, top: `${cy - 11}px` } }, n0(n)); tags.append(num("d-ea", p.lowA, { right: `${W - (seam + f.from * pitch) + 7}px` }), num("d-eb", p.lowB, { left: `${seam + f.to * pitch + 7}px` }));
    for (const b of beadsOf(p, x.key, f)) beads.push({ ...b, x: seam + b.u * pitch, y: cy + b.v * pitch, r: pitch * 0.42, start: { x: seam } }); shells.push({ key: x.key, x: seam, y: cy, r: f.r * pitch, L: f.lenL * pitch, R: f.lenR * pitch, g: f.g * pitch, line: 1.1, up: false, dashA: !S(v.a).sure, dashB: !x.sure }); y += step;
  }
  if (note) { note.style.top = `${y + 4}px`; y += noteH; }
  stage.style.height = `${y}px`; show.set({ W, H: y, beads, shells, marks: [] }, move); show.light(null, null);
}
const F2 = (good) => good.some((o) => !o.x.sure) && good.some((o) => o.x.sure);

/* ---------- one drug ---------- */
/** Dollars from zero, so a length is an amount. */
const ticks = (hi, most) => { const raw = hi / most, e = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((m) => m * e).find((s) => s >= raw - 1e-12), n = Math.floor(hi / step + 1e-9), d = step >= 1 && Number.isInteger(step) ? 0 : Math.max(2, Math.ceil(-Math.log10(step) - 1e-9) + (Number.isInteger(+(step / 10 ** Math.floor(Math.log10(step))).toFixed(6)) ? 0 : 1)); return Array.from({ length: n + 1 }, (_, i) => ({ v: i * step, text: i ? fmt.usd(i * step, d) : "$0" })); };
const more = (r) => { const v = V(); if (r.side === "same") return "the same median price"; const t = r.times, d = t >= 10 ? 0 : t < 1.1 ? 3 : 2; return h("span", {}, h("b", {}, `${fmt.n(t, d)}×`), ` as much at ${plain(r.side === "a" ? v.b : v.a)}`); };
/** Rings that would cover each other step above and below the line. */
const swarm = (at, x, r, room) => { const put = [], steps = [0, -1, 1].map((k) => k * Math.min(r * 1.9, room)); return at.map((q) => { const cx = x(q.v), free = steps.find((s) => !put.some((o) => Math.hypot(o.cx - cx, o.s - s) < r * 1.85)); const s = free ?? 0; put.push({ cx, s }); return { q, cx, s }; }); };
const wide = (() => { const c = document.createElement("canvas").getContext("2d"); return (t, size = 13, weight = 400) => { c.font = `${weight} ${size}px "IBM Plex Sans", sans-serif`; return c.measureText(t).width; }; })();
function one(r) {
  if (!r) { strip.replaceChildren(V().drug && drugs.get(V().drug) ? h("div", { class: "d-shead" }, word("drug", drugs.get(V().drug).label, { onclick: pickDrug }), h("span", {}, "not posted by both")) : h("span")); return; }
  const v = V(), d = r.drug, W = strip.clientWidth, slim = W < 620, top = 26, step = slim ? 78 : innerHeight < 720 ? 32 : 42, H = top + step * 2 + (slim ? 6 : 2), ring = slim ? 4.6 : 5;
  const sides = [[r.a, v.a, "a"], [r.b, v.b, "b"]].map(([o, k, c]) => {
    const all = S(k).lists.length, part = o.at.length < all ? `, ${o.at.length} of ${all} lists` : "", who = (v0) => { const s = o.at.filter((q) => q.v === v0); return s.length > 1 ? `${s.length} lists` : s[0].l.name; }, money = usd(o.mid, d.id), flat = o.low === o.high;
    return { o, k, c, money, low: flat ? "" : `${who(o.low)} ${usd(o.low, d.id)}`, part: part.slice(2), high: all === 1 ? "" : flat ? (o.at.length > 1 ? `${o.at.length}${part ? ` of ${all}` : ""} lists, one price` : `${o.at[0].l.name}${slim ? "" : part}`) : `${who(o.high)} ${usd(o.high, d.id)}${slim ? "" : part}` };
  });
  const hi = Math.max(r.a.high, r.b.high, d.medicare ?? 0), names = Math.max(...sides.map((s) => wide(plain(s.k), 16, 600))) + 18, X1 = slim ? W - 8 : W - Math.max(20, ...sides.map((s) => (s.high ? wide(s.high) + 16 - (1 - s.o.high / hi) * 200 : 0)));
  let X0 = slim ? 8 : names + Math.max(...sides.map((s) => wide(s.money, 16, 600))) + 34; if (!slim) for (const s of sides) if (s.low) { const L = names + wide(s.money, 16, 600) + 18 + wide(s.low) + 14, q = s.o.low / hi; X0 = Math.max(X0, (L - q * X1) / (1 - q)); }
  const x = (c) => X0 + (X1 - X0) * c / hi, g = s("svg", { width: W, height: H + 16, viewBox: `0 0 ${W} ${H + 16}`, role: "img", "aria-label": `${d.label}, for ${d.unit}: ${sides.map((q) => `${plain(q.k)} ${usd(q.o.low, d.id)} to ${usd(q.o.high, d.id)}`).join(", ")}` });
  const lx = d.medicare ? x(d.medicare) : null, lt = d.medicare ? `Medicare’s limit ${usd(d.medicare, d.id)}` : "", lw = wide(lt), la = lx === null ? 0 : Math.max(slim ? 0 : X0 - 8, Math.min(W - lw, lx - lw / 2)); let used = -99;
  for (const t of ticks(hi, slim ? 4 : 6)) { const tx = x(t.v), w = wide(t.text); g.append(s("line", { x1: tx, x2: tx, y1: 18, y2: H - 4, class: t.v ? "d-grid" : "d-zero" })); const a = Math.max(0, Math.min(W - w, tx - w / 2)); if (a - used < 12) continue; used = a + w; g.append(s("text", { x: a, y: 12, class: "d-tick" }, t.text)); }
  if (lx !== null) g.append(s("line", { x1: lx, x2: lx, y1: 18, y2: H, class: "d-limit" }), s("text", { x: la, y: H + 12, class: "d-tick" }, lt));
  // a line stops for a word, so words stand on paper
  const text = (G, tx, y, t, cls, size = 13, weight = 400) => G.append(s("rect", { x: tx - 4, y: y - size, width: wide(t, size, weight) + 8, height: size + 5, class: "d-paper" }), s("text", { x: tx, y, class: cls }, t));
  sides.forEach(({ o, k, c, money, low, high, part }, i) => {
    const y = top + step * i + (slim ? 34 : step / 2), a = x(o.low), z = x(o.high), G = s("g", { class: `d-${c}` }), dots = swarm(o.at, x, ring, slim ? 9 : (step - ring * 2 - 2) / 2);
    if (o.at.length > 1) G.append(s("line", { x1: a, x2: z, y1: y, y2: y, class: "d-span" }));
    if (slim) { text(G, 0, y - 19, `${plain(k)} ${money}`, "d-sname", 16, 600); if (part) text(G, wide(`${plain(k)} ${money}`, 16, 600) + 12, y - 19, part, "d-who"); const wl = low ? wide(low) : 0, wh = high ? wide(high) : 0; let l = Math.max(0, Math.min(W - wl, a - wl / 2)), e = Math.max(0, Math.min(W - wh, z - wh / 2)); if (low && high && l + wl + 14 > e) { const gap = Math.max(8, Math.min(14, W - wl - wh)), all = wl + gap + wh, m = Math.max(0, Math.min(W - all, (a + z) / 2 - all / 2)); l = m; e = m + wl + gap; } if (low) text(G, l, y + 27, low, "d-who"); if (high) text(G, e, y + 27, high, "d-who"); }
    else { text(G, 0, y + 6, plain(k), "d-sname", 16, 600); text(G, names, y + 6, money, "d-sname", 16, 600); if (low) text(G, a - 12 - wide(low), y + 5, low, "d-who"); if (high) text(G, z + 12, y + 5, high, "d-who"); }
    for (const q of dots) G.append(s("circle", { cx: q.cx, cy: y + q.s, r: ring, class: "d-dot", "data-usd": q.q.v }, s("title", {}, `${q.q.l.name} ${usd(q.q.v, d.id)}`)));
    G.append(s("line", { x1: x(o.mid), x2: x(o.mid), y1: y - (slim ? 13 : step / 2 - 3), y2: y + (slim ? 13 : step / 2 - 3), class: "d-mid" })); g.append(G);
  });
  strip.replaceChildren(h("div", { class: "d-shead" }, h("span", { class: "d-nb" }, s("svg", { width: 26, height: 26, viewBox: "0 0 26 26", "aria-hidden": "true", class: `d-mark d-is-${r.side}${r.every ? "" : " d-open"}` }, s("circle", { cx: 13, cy: 13, r: 11.6 }), s("circle", { cx: 13, cy: 13, r: 8 })), word("drug", d.label, { onclick: pickDrug })), h("span", { class: "d-unit" }, `${d.generic ? `${d.generic}, ` : ""}$ for ${d.unit}`), h("span", { class: "d-more" }, more(r))),
    h("p", { class: "d-scope" }, sides.map(({ k, o }) => h("span", {}, `${plain(k)} · ${scopeOf(o, k)}`))), g);
}
function light() { const v = V(), c = chosen(); if (v.view !== "pair") return; show.light(c && `${c.id}|${v.b}`, point && `${point}|${v.b}`); const i = order.findIndex((r) => r.id === (point ?? c?.id)); if (i >= 0) { const r = order[i]; canvas.setAttribute("aria-valuenow", i + 1); canvas.setAttribute("aria-valuetext", `${r.drug.label}, ${plain(v.a)} ${usd(r.a.mid, r.id)}, ${plain(v.b)} ${usd(r.b.mid, r.id)}, for ${r.drug.unit}${r.side === "same" ? ", the same" : r.every ? ", at every hospital" : ", depends on the hospital"}`); } }
/** After a choice a mouse that has not moved says nothing: a list that scrolls under it must not change the drug. */
function aim(id, tell = true) { if (point === id || (held && id)) return; point = id; light(); const r = id ? rows.find((x) => x.id === id) : chosen(); one(r ?? chosen()); if (tell) table.point(id); }
canvas.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" || !order.length || show.moving) return; if (held) return; const b = show.near(e.offsetX, e.offsetY, 26); canvas.style.cursor = b ? "pointer" : ""; aim(b?.drug ?? null); });
canvas.addEventListener("pointerleave", () => aim(null));
canvas.addEventListener("click", (e) => { if (!order.length) return; const b = show.near(e.offsetX, e.offsetY, 30); if (!b) return; point = null; state.set({ drug: b.drug }); if (app.clientWidth < 700) strip.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); });
canvas.addEventListener("keydown", (e) => { const to = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -1e9, End: 1e9 }[e.key]; if (!to || !order.length) return; e.preventDefault(); const live = order.filter(kept), i = live.findIndex((r) => r.id === chosen()?.id), n = live[Math.max(0, Math.min(live.length - 1, i + to))]; if (n) state.set({ drug: n.id }, { replace: true }); });

/* ---------- what can be chosen ---------- */
const row = (on, run, ...kids) => h("button", { type: "button", class: "k-row", "aria-pressed": String(on), onclick: () => { closeSheet(true); run(); } }, ...kids);
/** Two counts as one capsule: solid where every hospital agrees. */
function pill(t, max = t.n) {
  const W = 120, w = Math.max(10, W * t.n / max), u = w / Math.max(1, t.n), id = `p${Math.random().toString(36).slice(2, 8)}`, seg = [["d-pa", t.A], ["d-pa d-pale", t.lowA - t.A], ["d-ps", t.same], ["d-pb d-pale", t.lowB - t.B], ["d-pb", t.B]]; let x = 0;
  return s("svg", { width: W, height: 14, viewBox: `0 0 ${W} 14`, "aria-hidden": "true", class: "d-pill" }, s("clipPath", { id }, s("rect", { width: w, height: 14, rx: 7 })), s("g", { "clip-path": `url(#${id})` }, seg.map(([c, n]) => { const r = s("rect", { x, width: n * u, height: 14, class: c }); x += n * u; return r; })));
}
const pairNums = (t) => h("span", { class: "d-nums" }, h("b", { class: "d-ca" }, n0(t.lowA)), h("b", { class: "d-cb" }, n0(t.lowB)));
/** The names over two columns of numbers, in the colors of their systems. */
const heads = (text, a, b, cls = "") => h("p", { class: "d-cap d-heads" }, h("span", { class: "d-sys" }, text), a && h("span", { class: `d-nums ${cls}` }, h("b", { class: "d-ca" }, a), h("b", { class: "d-cb" }, b)));
function pickSystem(end) {
  const v = V(), other = end === "a" ? v.b : v.a, all = v.view === "all", body = h("div", {}), f = find({ placeholder: "System or hospital", "aria-label": "Find a system or hospital", oninput: () => fillRows() });
  const make = (x, by = "") => { const me = x.key === v[end] && !(end === "b" && all), swap = x.id === S(other).id && !(end === "a" && all), t = end === "a" ? pair(x.key, all ? x.key : other, v.kind) : pair(v.a, x.key, v.kind), low = !swap && t.n < FEW && !(all && end === "a"); return row(me, () => state.set(end === "a" ? { a: x.key, only: "", ...(x.id === S(v.b).id ? { b: S(v.a).id === x.id ? "temple-health" : v.a } : {}) } : { b: x.key, view: "pair", only: "", ...(x.id === S(v.a).id ? { a: v.b } : {}) }), h("span", { class: "d-sys" }, x.key.endsWith("-all") ? name(x.key) : x.full, by || x.hospitals < x.of ? h("small", {}, by || `${x.hospitals} of ${x.of} hospitals`) : null), swap ? h("span", { class: "d-why" }, "trade places") : all && end === "a" ? null : low ? h("span", { class: "d-why" }, kindGap(x.key, v.kind) ? "none posted" : `${t.n} in common`) : [pill(t, FULL()), pairNums(t)]); };
  const keys = [...systems.values()].sort((x, y) => y.sure - x.sure || y.of - x.of || x.full.localeCompare(y.full));
  function fillRows() {
    const t = f.input.value.trim(); let some = keys, why = new Map(); if (t) { const ids = new Map(); for (const x of keys) { ids.set(x.id, x.id); for (const l of x.lists) ids.set(`facility:${l.ccn}`, x.id); } const hit = matches(t.replace(/,?\s+all(\s+\d*)?$/i, ""), [...ids.keys()]); for (const m of hit) { const x = ids.get(m.id); if (!why.has(x)) why.set(x, m.id === x || S(x)?.name === fullName(m.id) ? m.by : m.by || fullName(m.id)); } some = [...why.keys()].flatMap((id) => keys.filter((k) => k.id === id)); }
    const sure = some.filter((x) => x.sure), not = some.filter((x) => !x.sure); body.replaceChildren(...(end === "b" && !t ? [row(all, () => state.set({ view: "all", only: "" }), h("span", { class: "d-sys" }, "Every other system"))] : []), ...(t ? some.map((x) => make(x, why.get(x.id))) : [...(some.length ? [heads("Most hospitals first", !all && `lower at ${end === "a" ? "this one" : tiny(plain(v.a))}`, `lower at ${end === "a" ? tiny(plain(v.b)) : "this one"}`)] : []), ...sure.map((x) => make(x)), h("p", { class: "d-cap" }, "Amount a price buys not confirmed"), ...not.map((x) => make(x))]), ...(some.length ? [] : [h("p", { class: "d-cap" }, "No system here by that name")]));
  }
  fillRows(); openSheet(document.getElementById(`w-${end}`), h("div", { class: "d-pick", role: "dialog", "aria-label": "Choose a system" }, f.el, body), { focus: f.input });
}
function pickKind() { const v = V(), all = v.view === "all"; openSheet(document.getElementById("w-kind"), h("div", { class: "d-pick", role: "dialog", "aria-label": "Kind of price" }, Object.entries(KINDS).map(([k, x]) => { const t = pair(v.a, v.b, k), none = [v.a, v.b].find((z) => kindGap(z, k)); return row(k === v.kind, () => state.set({ kind: k, only: "" }), h("span", { class: "d-sys" }, x.word[0].toUpperCase() + x.word.slice(1)), all ? null : none ? h("span", { class: "d-why" }, `none at ${plain(none)}`) : t.n < FEW ? h("span", { class: "d-why" }, `${t.n} in common`) : [pill(t, FULL()), pairNums(t)]); }))); }
function pickCut() { const v = V(); openSheet(document.getElementById("w-cut"), h("div", { class: "d-pick d-cuts", role: "dialog", "aria-label": "How far apart" }, CUTS.map((c) => { const t = tally(rows.filter((r) => past(r, c))); return row(c === v.cut, () => state.set({ cut: c }), h("span", { class: "d-sys" }, c <= 1 ? "Any amount" : `${c}× or more`), pill(t, rows.length), pairNums(t)); })), { align: "middle" }); }
function pickSites(k, at) {
  const v = V(), x = S(k), P = posts(k, v.kind), two = [...P.values()].filter((o) => o.at.length > 1), one1 = two.filter((o) => o.low === o.high).length;
  openSheet(document.getElementById(`w-${at}`), h("div", { class: "d-pick d-sites", role: "dialog", "aria-label": `Price lists of ${x.name}` }, two.length ? h("p", { class: "d-fact" }, h("b", {}, `${n0(one1)} of ${n0(two.length)}`), ` drugs have one ${KINDS[v.kind].one} at every ${x.name} hospital`) : null, h("ul", {}, [...Map.groupBy(x.lists, (l) => l.ccn)].map(([ccn, all]) => { const li = (l) => h("li", {}, l.url ? link(l.full, l.url) : h("span", {}, l.full), h("span", {}, `${n0(l.p[v.kind]?.size ?? 0)} drugs`), h("span", {}, l.date ? fmt.date(l.date) : "undated")); return all.length === 1 ? li(all[0]) : h("li", { class: "d-under" }, h("b", {}, `${curl(fullName(`facility:${ccn}`))}, ${all.length} lists`), h("ul", {}, all.map(li))); }))), { align: at.endsWith("B") ? "end" : "start", keys: false });
}
function pickDrug() {
  const v = V(), pool = [...rows].sort((x, y) => x.drug.rank - y.drug.rank), body = h("div", {}), f = find({ placeholder: "Brand, generic or billing code", "aria-label": "Find a drug", oninput: () => fillRows() });
  function fillRows() { const t = f.input.value.trim().toLowerCase(), hay = (r) => [r.drug.label, r.drug.generic, r.drug.brand, r.drug.label, r.id].join(" ").toLowerCase(), hit = t ? pool.filter((r) => hay(r).includes(t)).sort((x, y) => y.drug.label.toLowerCase().startsWith(t) - x.drug.label.toLowerCase().startsWith(t)) : pool; body.replaceChildren(...(hit.length ? [heads("Most Medicare Part B spending first, 2024", plain(v.a), plain(v.b), "d-money")] : []), ...hit.slice(0, 60).map((r) => row(r.id === chosen()?.id, () => state.set({ drug: r.id }), h("span", { class: "d-sys" }, r.drug.label, h("small", {}, [r.drug.generic, r.id].filter(Boolean).join(", "))), h("span", { class: "d-nums d-money" }, h("b", { class: "d-ca" }, usd(r.a.mid, r.id)), h("b", { class: "d-cb" }, usd(r.b.mid, r.id))))), ...(hit.length ? [] : [h("p", { class: "d-cap" }, "No drug listed by both matches")])); }
  fillRows(); openSheet(document.getElementById("w-drug"), h("div", { class: "d-pick", role: "dialog", "aria-label": "Choose a drug" }, f.el, body), { focus: f.input });
}

/* ---------- the list behind it ---------- */
const everyOf = (k, w, it) => (single(k) ? plain(k) : `${w} ${plain(k)} hospital posting ${it}`);
const whereSays = (r) => { const v = V(); return r.missing ? "Not compared" : r.side === "same" ? "The same" : r.every ? everyOf(r.side === "a" ? v.a : v.b, "Every", "it") : "Depends on the hospital"; };
const none = () => gap("unreported", "none posted"), curl = (t) => String(t).replaceAll("'", "’");
const scopeOf = (o, key) => `${o?.h ?? 0} of ${S(key).hospitals} hospitals · ${o?.at.length ?? 0} of ${S(key).lists.length} lists`;
function columns() {
  const v = V(), A = plain(v.a), B = plain(v.b); return [
    { id: "name", head: "Drug", value: (r) => r.drug.label, search: (r) => `${r.id} ${r.drug.generic} ${r.drug.brand}` }, { id: "a", head: A, unit: "$", value: (r) => r.a?.mid ?? none(), always: true, show: (x, r) => usd(x, r.id), means: `${KINDS[v.kind].says}; median across its reporting hospitals` }, { id: "b", head: B, unit: "$", value: (r) => r.b?.mid ?? none(), always: true, show: (x, r) => usd(x, r.id), means: `${KINDS[v.kind].says}; median across its reporting hospitals` },
    ...[["a", A], ["b", B]].map(([side, label]) => ({ id: side + "scope", head: label + " reporting", value: r => scopeOf(r[side], v[side]) })),
    { id: "ratio", head: `${tiny(A)} ÷ ${tiny(B)}`, unit: "×", decimals: 3, value: (r) => r.ratio ?? gap("na", "not compared"), means: "one price divided by the other, both as shown" }, { id: "where", head: "Lower at", value: whereSays }, { id: "unit", head: "Price is for", value: (r) => r.drug.unit },
  ];
}
const full = () => { const v = V(), A = plain(v.a), B = plain(v.b), d = columns(); return [d[0], { id: "code", head: "Billing code", value: (r) => r.id }, { id: "gen", head: "Generic name", value: (r) => r.drug.generic || r.drug.name }, ...d.slice(1), ...[["a", A], ["b", B]].flatMap(([k, n]) => [{ id: `${k}l`, head: `${n}, lowest hospital`, unit: "$", value: (r) => r[k]?.low ?? none() }, { id: `${k}h`, head: `${n}, highest hospital`, unit: "$", value: (r) => r[k]?.high ?? none() }, { id: `${k}n`, head: `${n}, price lists with this drug`, value: (r) => r[k]?.at.length ?? 0 }])]; };
const GROUP = { A: () => `lower at ${everyOf(V().a, "every", "them")}`, B: () => `lower at ${everyOf(V().b, "every", "them")}`, dep: () => "that depend on the hospital", lowA: (a) => `lower at ${a}`, lowB: (a, b) => `lower at ${b}`, same: () => "the same at both" };
const filterSays = () => { const v = V(); return [v.only && GROUP[v.only](plain(v.a), plain(v.b)), v.cut > 1 && `${v.cut}× or more apart`].filter(Boolean).join(", "); };
function record(r) {
  const v = V(), k = KINDS[v.kind], fact = (o) => (o?.at ?? []).map((q) => [q.l.name, k.mid ? `${usd(q.v, r.id)}, ${q.n} ${q.n === 1 ? "plan" : "plans"}` : usd(q.v, r.id)]), files = [...(r.a?.at ?? []), ...(r.b?.at ?? [])].map((q) => q.l), out = h("div", { class: "d-plans" });
  if (k.mid) out.append(h("button", { type: "button", class: "ev-act", onclick: async (e) => { e.target.disabled = true; let got;
    try { got = await plansOf(r.id, v.kind, files.map((l) => l.file)); }
    catch {
      e.target.disabled = false;
      e.target.textContent = "Plan details unavailable. Try again";
      return;
    }
    out.replaceChildren(h("table", {}, h("caption", {}, `${n0(got.length)} plan rates, $ for ${r.drug.unit}`), h("tbody", {}, got.map((p) => h("tr", {}, h("th", { scope: "row" }, p.plan && p.plan !== p.payer ? `${p.payer}, ${p.plan}` : p.payer ?? "Plan not named"), h("td", {}, lists.get(p.file).name), h("td", {}, usd(p.usd * r.drug.k, r.id))))))); table.fit(); } }, "Every plan’s rate"));
  return { ids: [["Billing code", r.id]], facts: [...fact(r.a), ...fact(r.b), ...(r.drug.medicare ? [["Medicare’s limit, Oct 2026", usd(r.drug.medicare, r.id)]] : [])], links: files.filter((l) => l.url).map((l) => [`${l.name} price list`, l.url]), more: out };
}
function fill() {
  const v = V(), some = alone.length ? alone : rows.filter(kept), only = alone.length ? "" : filterSays(); table.set({ columns: columns(), rows: some, total: only ? rows.length : null, only: only ? { says: only, clear: () => state.set({ only: "", cut: 1 }) } : null, chosen: v.drug || null });
  const g = against(), all = [...g.good, ...g.bad]; others.set({ columns: sysCols(), rows: all.map((o) => ({ id: o.x.key, ...o })) });
}
const few = (o, f) => (kindGap(o.x.key, V().kind) ? gap("unreported", "none posted") : o.p.n < FEW ? gap("na", "too few") : f(o.p)), sysCols = () => { const A = plain(V().a); return [{ id: "name", head: "System", value: (o) => name(o.id) }, { id: "la", head: `Lower at ${A}`, unit: ["drug", "drugs"], value: (o) => few(o, (p) => p.lowA) }, { id: "lb", head: "Lower at the other", unit: ["drug", "drugs"], value: (o) => few(o, (p) => p.lowB) }, { id: "n", head: "Both list", unit: ["drug", "drugs"], value: (o) => o.p.n }, { id: "ea", head: `At every ${A} hospital`, unit: ["drug", "drugs"], value: (o) => few(o, (p) => p.A) }, { id: "eb", head: "At every hospital of the other", unit: ["drug", "drugs"], value: (o) => few(o, (p) => p.B) }, { id: "s", head: "The same", unit: ["drug", "drugs"], value: (o) => few(o, (p) => p.same) }, { id: "h", head: "Hospitals", value: (o) => (o.x.hospitals < o.x.of ? `${o.x.hospitals} of ${o.x.of}` : String(o.x.hospitals)) }, { id: "u", head: "Amount a price buys", value: (o) => (o.x.hand ? "checked by hand" : o.x.sure ? "confirmed" : "not confirmed") }]; };

/* ---------- source, download ---------- */
const long = (d) => new Date(`${d}T00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" }), span = (keys) => { const d = datesOf(keys); return !d.length ? "undated" : d[0] === d.at(-1) ? long(d[0]) : `${long(d[0])} to ${long(d.at(-1))}`; };
const unsure = (k) => (S(k).hand ? ` The amount a price buys in ${own(plain(k))} lists was checked by hand${S(k).byHand < S(k).hospitals ? ` at ${S(k).byHand} of ${S(k).hospitals} hospitals` : ""}.` : S(k).sure ? "" : ` The amount a price buys in ${own(plain(k))} lists is not confirmed.`), partial = (k) => (S(k).hospitals < S(k).of ? ` ${plain(k)} is ${S(k).hospitals} of its ${S(k).of} hospitals with a price list; the amount a price buys is not confirmed at the others${whole(k)}.` : "");
const whole = (k) => { const v = V(), w = S(k).whole, o = w && pair(k === v.a ? w : v.a, k === v.b ? w : v.b, v.kind); return o && o.n >= FEW ? `, and with all ${S(w).hospitals} counted the figures would be ${o.lowA} and ${o.lowB} of ${o.n}` : ""; };
/** The other kind of price in one sentence, so that one citation answers both. */
function besides() { const v = V(), k = v.kind === "list" ? "commercial" : "list", t = pair(v.a, v.b, k); return v.cut > 1 || t.n < FEW ? "" : ` By ${KINDS[k].word}, ${plain(v.a)} was lower for ${t.lowA} and ${plain(v.b)} for ${t.lowB} of ${t.n}.`; }
function cite() {
  const v = V(), k = KINDS[v.kind], end = `Posted prices, not amounts paid. Source: hospitals’ price transparency files, collected by The Valley Desk, December 24, 2026.`;
  if (v.view === "all") { const { good } = against(); return `${k.word[0].toUpperCase()}${k.word.slice(1)} for the same drugs, ${S(v.a).full} against other systems in the Philadelphia area: ${good.map((o) => `${name(o.x.key)}, lower at ${plain(v.a)} for ${o.p.lowA} and at the other for ${o.p.lowB} of ${o.p.n}${o.x.sure ? "" : " (amount a price buys not confirmed)"}`).join("; ")}. Lists dated ${span([v.a, ...good.map((o) => o.x.key)])}. ${end}`; }
  const p = pair(v.a, v.b, v.kind), t = tally(rows.filter((r) => past(r, v.cut))), A = plain(v.a), B = plain(v.b), m = (x) => (S(x).hospitals > 1 ? `the median among ${plain(x)} hospitals reporting that drug` : plain(x)); if (p.n < FEW) return `${k.word[0].toUpperCase()}${k.word.slice(1)} at ${A} and ${B} cannot be compared: ${p.n} drugs in common.`;
  return `Of ${p.n} drugs with ${k.word} posted by both ${S(v.a).full} and ${S(v.b).full} in the Philadelphia area, ${v.cut > 1 ? `the price at ${m(v.b)} was at least ${v.cut} times that at ${m(v.a)} for ${t.lowA}, and the reverse for ${t.lowB}` : `the price was lower at ${m(v.a)} for ${t.lowA} and at ${m(v.b)} for ${t.lowB}`}${t.same ? `, and the same for ${t.same}` : ""}.${single(v.a) && single(v.b) ? "" : ` ${v.cut > 1 ? "Of these, it" : "It"} was lower at ${everyOf(v.a, "every", "the drug")} than at ${single(v.b) ? B : `any ${B} hospital`} for ${t.A}, the reverse for ${t.B}, and depended on the hospital for ${t.dep}.`}${besides()}${k.mid ? " A hospital’s price is the median across its plans." : ""}${partial(v.a)}${partial(v.b)}${unsure(v.a)}${unsure(v.b)} Lists dated ${span([v.a, v.b])}. ${end}`;
}
const dot = (c) => s("svg", { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" }, s("circle", { cx: 7, cy: 7, r: 5.4, class: c }));
const source = () => { const v = V(), k = KINDS[v.kind]; return { cite: cite(), from: [["Hospitals’ own price files, linked by name under each count of hospitals and in each drug’s record."], [link("Medicare Part B drug limits", "https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files"), ", October 2026"]],
  counted: [`A hospital’s price is ${k.says}. A system’s is the median of its hospitals; campuses under one Medicare number are one hospital there.`, `${k.mid ? "Hospitals list different plans, so a median can differ where each plan pays the same. " : ""}Prices are dollars for one billing amount. Values under 0.25 or over 40 times Medicare’s limit were left out as likely errors in the amount.`, "Not confirmed: the file does not settle whether a price is for a billing unit, a vial or a package. Checked by hand: the file does not say, and a check of a few of its drugs read per billing unit. Lists with under 20 drugs are left out. Penn Princeton stands outside the nine counties."],
  marks: [{ mark: dot("d-kf"), text: "One drug, lower at every hospital of the system in that color that posts it" }, { mark: dot("d-kh"), text: "One drug, lower at that system’s median, but not at every hospital" }, { mark: dot("d-ks"), text: "One drug, the same median price" }] }; };
function save() {
  const v = V(), k = KINDS[v.kind], common = { snapshot: "December 24, 2026", source: ["Hospital price transparency files, collected by The Valley Desk", location.href], definitions: [`Price: ${k.says}; a system’s is the median among hospitals reporting that drug`, "Posted prices, not amounts paid", cite()] };
  if (v.view === "all") return download({ ...common, file: `drug-prices-${v.a}-every-system-${v.kind}`, what: `Drugs with the lower price, ${S(v.a).full} against each other system`, choices: { Price: k.word }, shown: others.says, dates: span([...systems.keys()]), columns: sysCols(), rows: others.rows });
  download({ ...common, file: `drug-prices-${v.a}-${v.b}-${v.kind}`, what: `${k.word} for the same drugs at ${S(v.a).full} and ${S(v.b).full}`, choices: { Price: k.word, "How far apart": cutWord(v.cut), ...(v.only ? { Showing: filterSays() } : {}), Hospitals: [...S(v.a).lists, ...S(v.b).lists].map((l) => `${l.full} (${l.date ?? "undated"})`).join("; ") }, shown: table.says, dates: span([v.a, v.b]), columns: full(), rows: table.rows });
}

/* ---------- start ---------- */
try {
  await load(); show = scene(canvas);
  mend(state, (v) => { const a = S(v.a) ? v.a : HOME.a; let b = S(v.b) ? v.b : HOME.b; if (S(b).id === S(a).id) b = a === HOME.b ? HOME.a : HOME.b; return { a, b, kind: KINDS[v.kind] ? v.kind : HOME.kind, cut: CUTS.includes(v.cut) ? v.cut : 1, only: IN[v.only] ? v.only : "", view: v.view === "all" ? "all" : "pair", drug: drugs.has(v.drug) ? v.drug : "", list: ["drugs", "systems"].includes(v.list) ? v.list : "" }; });
  table = list({ name: "Drugs", things: ["drug", "drugs"], columns: columns(), sort: ["ratio", "up"], needs: 860, width: 560, search: (r) => `${r.id} ${r.drug.generic} ${r.drug.brand}`, record, where: (id) => { const b = show.bead(`${id}|${V().b}`); if (!b || V().view !== "pair") return null; const c = canvas.getBoundingClientRect(); return { top: c.top + b.y - 12, bottom: c.top + b.y + 12 }; }, onchoose: (id) => state.set({ drug: id ?? "" }), onpoint: (id) => { if (V().view === "pair") aim(id, false); } });
  others = list({ name: "Systems", things: ["system", "systems"], columns: sysCols(), sort: ["la", "down"], needs: 860, onchoose: (id) => { if (id) state.set({ b: id, view: "pair", only: "" }); }, record: (o) => ({ links: o.x.lists.filter((l) => l.url).map((l) => [`${l.name} price list`, l.url]) }) });
  acts = corner({ reset: () => state.reset(), source, download: save, list: [table, others] }); app.append(title, line, stage, strip, foot, acts.el);
  table.onopen = (is) => { if (is ? V().list !== "drugs" : V().list === "drugs") state.set({ list: is ? "drugs" : "" }, { replace: true }); }; others.onopen = (is) => { if (is ? V().list !== "systems" : V().list === "systems") state.set({ list: is ? "systems" : "" }, { replace: true }); };
  const sync = () => { const l = V().list; if (l === "drugs" && !table.isOpen) table.open(acts.list, { quiet: true }); else if (l === "systems" && !others.isOpen) others.open(acts.list, { quiet: true }); else if (!l) { if (table.isOpen) table.close(); if (others.isOpen) others.close(); } };
  let wide = app.clientWidth, tall = innerHeight; addEventListener("resize", () => { if (app.clientWidth === wide && innerHeight === tall) return; wide = app.clientWidth; tall = innerHeight; draw(true); });
  const moved = (e) => { if (e.pointerType !== "mouse") return; mouse = { x: e.clientX, y: e.clientY }; if (held && Math.hypot(held.x - mouse.x, held.y - mouse.y) > 4) { held = null; const on = e.target.closest?.(".ev-row")?.row?.id; if (on !== undefined && V().view === "pair" && order.length) aim(on, false); } }; for (const k of ["pointerover", "pointermove", "pointerdown"]) addEventListener(k, moved, true); addEventListener("keydown", () => (held = null), true);
  state.subscribe((v, changed) => { point = null; if (changed?.includes("drug")) held = mouse; const small = changed && changed.every((k) => k === "drug" || k === "list"); if (changed?.length === 1 && changed[0] === "list") return sync(); sync(); if (small && v.view === "pair") { one(chosen()); light(); table.choose(v.drug || null); acts.changed(true); if (v.drug) announce(canvas.getAttribute("aria-valuetext")); } else draw(true); });
  await document.fonts.ready; fill(); draw(true); sync(); setTimeout(ready, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 640);
} catch (e) { fail(e); }
