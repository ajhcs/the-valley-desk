import { unavailableSelection } from "../pricing/selection.js";
import { createState, h, s, fmt, announce, commons, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list as table, key as legend, figure, gap, download as save, UNREPORTED } from "../shared/evidence.js";
import { HUP, KINDS, GROUPS, FEW, SAME, H, D, N, OUT, INS, at, load, need, plansOf, drugOf, NONE, basket, against, side, times, usd, cents, gapOf, told as asTold } from "./data.js";

/* One weighted line hangs from the hospital in the title: 1×. Every drug is a tick, set where another hospital's price falls against that
   line. Each hospital has its own string, pulled from the line to its middle drug, and nothing joins one hospital to another. Touch a
   tick and every string goes to that drug. Pull the weight and the line hangs from another hospital. Touch a hospital and its row opens
   on what its middle is made of. */

const OPEN = "negotiated_other";   // the same broad group at every hospital
const R = 4, PILE = R + .1;   // sixteen times either way, and where drugs further out pile up as arrows
const state = createState({ hospital: HUP, kind: OPEN, drug: "", with: "", was: "", show: "", same: true, list: "" });   // same: every hospital in a part of the page is judged on the same drugs
const still = matchMedia("(prefers-reduced-motion: reduce)"), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), f1 = (n) => n.toFixed(1), many = (n, one, more = `${one}s`) => `${fmt.n(n)} ${n === 1 ? one : more}`;

/* ---------- what is chosen ---------- */
const baseNow = () => at.get(state.value.hospital) ?? at.get(HUP), mateNow = () => at.get(state.value.with) ?? null, wasNow = () => at.get(state.value.was) ?? null, pinned = () => drugOf(state.value.drug);
/** An old or mistyped address is put right. A hospital, drug or kind that is real but has no price stays, and the page says so. */
function right(v) {
  const fix = {}, real = (id) => at.has(id); if (!real(v.hospital)) fix.hospital = HUP; if (!Object.hasOwn(KINDS, v.kind)) fix.kind = OPEN; if (v.drug && drugOf(v.drug) < 0) fix.drug = "";
  const b = fix.hospital ?? v.hospital; for (const k of ["with", "was"]) if (v[k] && (!real(v[k]) || v[k] === b)) fix[k] = ""; if (v.show && !SHOWS().some((x) => x.id === v.show)) fix.show = ""; if (!["", "hospitals", "drugs", "out"].includes(v.list) || (v.list === "drugs" && !(fix.with ?? v.with))) fix.list = "";
  return fix;
}
const SYSTEMS = () => [...new Set(H.map((o) => o.system))].map((n) => ({ id: n, n: H.filter((o) => o.system === n).length })).filter((x) => x.n > 1).sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
const SHOWS = () => [{ id: "", text: "All hospitals", n: H.length }, { id: "general", text: "General hospitals", n: H.filter((o) => !o.special).length }, { id: "special", text: "Children’s and cancer hospitals", n: H.filter((o) => o.special).length }, ...SYSTEMS().map((x) => ({ id: x.id, text: x.id, n: x.n }))];
const wanted = (o, v = state.value.show) => !v || (v === "general" ? !o.special : v === "special" ? o.special : o.system === v);
/** The hospitals drawn: those asked for, and always the reference and the pair being compared. */
const drawn = () => H.filter((o) => wanted(o) || o === baseNow() || o === mateNow() || o === wasNow());
/** The same drugs for all: each part of the page has its own set, general hospitals, and children's and cancer hospitals. */
const common = (special, b = baseNow(), kind = state.value.kind) => basket(drawn().filter((x) => x.special === special), b, kind);
/** What stands in the way of the same drugs: the smaller set, where a part of the page has too few for a median. Then each row keeps its own drugs. */
function scant(b = baseNow(), kind = state.value.kind) {
  const n = [false, true].filter((x) => drawn().some((o) => o !== b && o.special === x && against(o, b, kind).n >= FEW)).map((x) => common(x, b, kind).size); return n.length ? (Math.min(...n) < FEW ? Math.min(...n) : null) : 0;
}
const alike = () => state.value.same && scant() === null, setFor = (o, kind = state.value.kind) => (alike() ? common(o.special, baseNow(), kind) : null);
/** A hospital's median on the other set of drugs: the same ones while each row has its own, and each row's own while they are the same. */
const fair = (o, b = baseNow(), kind = state.value.kind) => against(o, b, kind, alike() ? null : common(o === b ? (drawn().find((x) => x !== b && x.special === b.special) ?? o).special : o.special, b, kind));
const versus = (o, b = baseNow(), kind = state.value.kind) => against(o, b, kind, b === baseNow() && (o === b || against(o, b, kind).n >= FEW) ? setFor(o === b ? drawn().find((x) => x !== b && x.special === b.special) ?? o : o, kind) : null);

/* ---------- the page ---------- */
const app = document.querySelector("#app"), inkOf = (n) => { probe.style.color = `var(${n})`; return getComputedStyle(probe).color; }, probe = h("i", { class: "probe" });
const canvas = h("canvas", { "aria-hidden": "true" }), g = canvas.getContext("2d"), word = (c, o = {}) => h("button", { type: "button", class: `k-word ${c}`, "aria-haspopup": "listbox", "aria-expanded": "false", ...o });
const dw = word("drug"), hw = word("from", { "aria-haspopup": null, "aria-expanded": null, "aria-pressed": "false" }), kw = word("kind"), fw = word("which"), pick = h("div", { class: "pick", role: "group", "aria-label": "Drugs compared" }, [[true, "The same drugs"], [false, "Every shared drug"]].map(([is, t]) => h("button", { type: "button", "data-same": is ? "1" : "0", onclick: () => { if (state.value.same !== is) state.set({ same: is }); } }, t)));
const unit = h("span", { class: "unit" }), lead = h("span", { class: "lead" }, dw, " ", h("span", { class: "tail" }, unit, " ", h("span", { class: "vs" }, "against"))), title = h("h1", {}, lead, " ", hw);
const sub = h("span", { class: "sub" }), one = h("span", { class: "one" }), note = h("p", { class: "note" }), facts = h("table", { class: "facts" }), acts2 = h("div", { class: "acts" }), told = h("div", { class: "told" }, facts, acts2);
const headSvg = s("svg", { "aria-hidden": "true" }), head = h("header", { class: "head" }, headSvg, title, kw, sub, one, note, fw, pick);
const P = (a) => s("path", a), rope = P({ class: "rope" }), knot = s("ellipse", { class: "knot" }), strings = s("g"), under = s("g"), cursor = s("rect", { class: "cursor", rx: 2, hidden: true }), money = s("g", { class: "money" }), aside = s("text"), oneName = s("text"), midName = s("g", {}, P({ class: "lead-in" }), s("text")), ends = s("g", { class: "ends" }, aside, oneName, midName);
const floor = s("svg", { "aria-hidden": "true" }, under), svg = s("svg", { "aria-hidden": "true" }, rope, strings, knot, cursor, ends, money);
const list = h("ol", { class: "rows" }), plot = h("div", { class: "plot", role: "slider", tabindex: 0, "aria-label": "Drugs along a hospital’s row", "aria-valuemin": 0, "aria-valuemax": 0, "aria-valuenow": 0 });
const bob = h("button", { type: "button", class: "weight", role: "slider", "aria-label": "Hospital the line hangs from", "aria-valuemin": 1 }, s("svg", { viewBox: "0 0 72 58", width: 72, height: 58, "aria-hidden": "true" }, P({ class: "bob", d: "M33 0H39V7H33ZM31 9H41C47 12 48.500 17.500 47.500 23C46 33 39.500 43 36 54C32.500 43 26 33 24.500 23C23.500 17.500 25 12 31 9Z" }), P({ class: "ways", d: "M12.500 15.500V26.500L6.500 21ZM59.500 15.500V26.500L65.500 21Z" })), h("span", { class: "does" }, "Change reference"));
const heads = [false, true].map((special) => ({ special, y: 0, at: 0, name: h("span"), col: h("span", { class: "col" }), alike: h("span", { class: "col alike" }), tags: [s("text"), s("text")] }));
for (const x of heads) ends.append(...x.tags);
for (const x of heads) x.el = h("h2", { class: "part" }, x.name, " ", x.col, " ", x.alike);
const setRef = h("button", { type: "button", class: "ev-act setref", onclick: () => hangFrom(mateNow()) }, "Set as reference"), outs = h("button", { type: "button", class: "ev-act outs", onclick: () => openTable("out", outs) });
const absent = h("ul", { class: "absent", "aria-label": "Sites not compared, and why" }), foot = h("div", { class: "foot" }, outs), body = h("div", { class: "body" }, floor, canvas, svg, heads.map((x) => x.el), list, plot, bob, foot, absent), stage = h("div", { class: "stage" });

let G, rows = [], lit = -1, hush = null, INK = {};
/** snug: a short window with the list beside the drawing. The title is smaller there and the rows stand a little closer, so that every hospital is above the foot. */
function measure() {
  const w = stage.clientWidth, phone = w < 700, tall = innerHeight, brief = !phone && tall < 860, tight = !phone && tall < 760, snug = tight && w < 960, m = phone ? 20 : w >= 1280 ? Math.round(w * .1) : Math.round(w * .055), names = phone ? 0 : 200, vals = phone ? 0 : 188;
  const x0 = phone ? w / 2 : (m + names + w - m - vals) / 2, half = phone ? w / 2 - m : (w - 2 * m - names - vals) / 2, up = phone ? 92 : 88, pad = phone ? 10 : brief ? 10 : clamp(Math.round((tall - 830) * .4), 16, 56);
  G = { w, phone, brief, tight, snug, m, x0, p: G?.p, o: (half - 14) / R, half, pad, up, head: 0, part: phone ? 34 : brief ? 22 : 26, lane: phone ? 24 : brief ? 18 : 20, foot: 88 };
  stage.classList.toggle("phone", phone); stage.classList.toggle("brief", brief); stage.classList.toggle("tight", tight); stage.classList.toggle("snug", snug); stage.style.setProperty("--m", `${m}px`); stage.style.setProperty("--left", `${Math.round(x0 - m - 40)}px`); stage.style.setProperty("--pad", `${pad}px`); INK = { lo: inkOf("--viz-1"), hi: inkOf("--viz-2"), eq: inkOf("--text") };
  stage.classList.toggle("near", !phone && w < 1100); if (phone) { body.prepend(pick, fw, note); stage.append(told); } else head.append(note, fw, pick, told);
  for (const v of [headSvg, svg, floor]) v.setAttribute("width", w); axis();
}
/** The title's real height sets where the line begins, and the rows share what is left of the screen. */
function fit() {
  const bottom = title.offsetTop + title.offsetHeight, H_ = Math.ceil(bottom + (G.phone || (G.snug && !title.classList.contains("inline")) ? 8 : 16) + G.up); if (H_ === G.head) return;
  Object.assign(G, { head: H_, peg: bottom + (G.phone ? 4 : 7), top: G.phone ? 104 : 4, ty: G.phone ? 22 : 5 }); const p = pitchFor(), old = G.p; pitch(old || p);
  G.max = G.top + H.length * Math.max(p, old || 0, 30) + 104 + 2 * G.part + 3 * G.lane + 10; const dpr = Math.min(2, devicePixelRatio || 1), L = Math.floor(G.x0 - G.half) - 8, cw = Math.ceil(2 * G.half) + 16;
  G.cx = L; G.cw = cw; canvas.width = cw * dpr; canvas.height = G.max * dpr; canvas.style.cssText = `left:${L}px;width:${cw}px;height:${G.max}px;opacity:${canvas.style.opacity || 1}`; g.setTransform(dpr, 0, 0, dpr, 0, 0); dirty = true;
  stage.style.setProperty("--head", `${H_}px`); stage.style.setProperty("--lane", `${G.lane}px`); headSvg.setAttribute("height", H_); for (const v of [svg, floor]) v.setAttribute("height", G.max + 30);
  plot.style.left = `${G.x0 - G.half}px`; plot.style.width = `${2 * G.half}px`;
  for (const t of nums.children) t.setAttribute("y", H_ - 7); G.tag = bottom + (G.phone ? 26 : 34); for (const t of ways.children) t.setAttribute("y", G.tag); kw.style.top = `${G.tag}px`; sub.style.top = `${G.tag + (G.phone ? 17 : 21)}px`; one.style.top = `${H_ - (G.phone ? 41 : 22)}px`;
}
const pitchFor = () => (G.phone ? 42 : clamp((innerHeight - G.head - 18 - 2 * G.part - G.foot - (opens() ? laneTall() : 0)) / Math.max(8, drawn().length), G.snug ? 17.5 : G.tight ? 19 : 19.5, system() && outOf(system()) ? 44 : 60));
const pitch = (p) => { G.p = p; G.mid = G.phone ? 30 : p / 2; G.th = G.phone ? 16 : clamp(p - 9, 12, 28); if (!G.phone) G.ty = (p - G.th) / 2; stage.style.setProperty("--p", `${p.toFixed(2)}px`); };
const X = (l) => G.x0 + l * G.o;
const hang = P({ class: "rope" }), ways = s("g", { class: "sides" }), nums = s("g"), sides = [s("text", { class: "way lo", "text-anchor": "end" }, "less"), s("text", { class: "way hi" }, "more")]; ways.append(...sides); headSvg.append(nums, ways, hang);
function axis() { nums.replaceChildren(...[[-3, "⅛×"], [-2, "¼×"], [-1, "½×"], [1, "2×"], [2, "4×"], [3, "8×"]].map(([l, t]) => s("text", { class: "num", x: X(l), "text-anchor": "middle" }, t))); }

/* ---------- what stands where ---------- */
/** Where everything belongs: the ticks, the end of each string, the drugs priced the same, and the order. */
function plan(d = pinned()) {
  const b = baseNow(), kind = state.value.kind, seen = new Set(drawn());
  return H.map((o) => { const a = versus(o, b, kind), node = d < 0 ? a.mid : straight(o, b, kind, d), n = a.n || 1; return { o, a, in: seen.has(o), node, same: o === b ? 0 : a.same / n, less: o === b ? 0 : a.less / n, more: o === b ? 0 : a.more / n, price: d < 0 ? NaN : o.p[kind]?.[d] ?? NaN }; });
}
/** One drug, whether or not it is in the set of drugs all share. */
const straight = (o, b, kind, d) => { const l = against(o, b, kind).l[d]; return Number.isNaN(l) ? null : l; };
const ordered = (p) => { const b = baseNow(), k = (e) => e.node ?? -99; return p.filter((e) => e.in).sort((x, y) => x.o.special - y.o.special || k(y) - k(x) || (y.o === b) - (x.o === b) || (x.node === null && y.node === null ? (y.price || 0) - (x.price || 0) : 0) || y.same - x.same || (y.a.mid ?? -99) - (x.a.mid ?? -99) || y.a.n - x.a.n || x.o.name.localeCompare(y.o.name)); };
/** What an opened row shows: the three kinds of plan a negotiated rate is the middle of. */
const opens = () => state.value.kind === "negotiated" && mateNow() !== null;
function lanes(d) { const o = mateNow(), b = baseNow(); if (!o) return []; return GROUPS.map((k) => { const a = versus(o, b, k), v = d < 0 ? NaN : o.p[k]?.[d] ?? NaN; return { k, node: d < 0 ? a.mid : straight(o, b, k, d), n: a.n, usd: v }; }); }

/* ---------- motion: one clock for everything ---------- */
const bez = (x1, y1, x2, y2) => (x) => { let a = 0, b = 1, t = x; for (let i = 0; i < 18; i++) { t = (a + b) / 2; if (3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 < x) a = t; else b = t; } return 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3; };
const ease = bez(.3, 0, .1, 1), mix = (a, b, t) => a + (b - a) * t;
const now = { off: 0, bob: 0, v: 0, fade: 0, tick: 1, low: 0 }, jobs = new Map(); let clock = 0, last = 0, dirty = false;
function run(key, ms, step, done) { if (still.matches || !ms) { jobs.delete(key); step(1); done?.(); dirty = true; return paint(); } jobs.set(key, { t0: performance.now(), ms, step, done }); wake(); }
function wake() { if (!clock) { last = performance.now(); clock = requestAnimationFrame(frame); } }
function frame(t) {
  clock = 0; t = Math.max(t, last);
  for (const [k, j] of jobs) { const p = Math.min(1, Math.max(0, t - j.t0) / j.ms); j.step(ease(p)); if (p === 1 && jobs.get(k) === j) { jobs.delete(k); j.done?.(); } }
  // The weight lags behind the line and settles, as a weight on a string does.
  if (still.matches) { now.bob = now.off; now.v = 0; } else for (let left = Math.min(.05, (t - last) / 1000); left > 0; left -= .004) { const dt = Math.min(.004, left); now.v += (-150 * (now.bob - now.off) - 11 * now.v) * dt; now.bob = clamp(now.bob + now.v * dt, now.off - 26, now.off + 26); }
  last = t; const swinging = Math.abs(now.bob - now.off) > .15 || Math.abs(now.v) > 3; if (!swinging) { now.bob = now.off; now.v = 0; } dirty = true;
  paint(); if (jobs.size || swinging || drag) clock = requestAnimationFrame(frame); else settled();
}
let onSettled = null; function settled() { const f = onSettled; onSettled = null; f?.(); }

/* ---------- drawing ---------- */
function ticks() {
  g.clearRect(0, 0, G.cw, G.max); const fine = G.phone ? 1 : 1.3, t = now.tick;
  for (const r of rows) {
    if (r.vis < .01) continue; const y = r.y + G.ty, a = r.from, b = r.to, line = (lean(r.y + G.mid) - G.x0) / G.o, piled = [false, false], few = r.few, w = few ? (G.phone ? 2.4 : 3) : G.phone ? 1.1 : 1.5, ink = few ? .62 : .3;
    for (const c of ["lo", "hi"]) {
      g.fillStyle = INK[c];
      for (let d = 0; d < N; d++) {
        const p = a[d], z = b[d], isP = p === p, isZ = z === z; if (!isP && !isZ) continue; const alpha = (isP && isZ ? 1 : isZ ? t : 1 - t) * r.vis; if (alpha < .01) continue;
        const l = isP && isZ ? p + (z - p) * t : isZ ? z : p; if ((l < line ? "lo" : "hi") !== c || (Math.abs(l) < SAME && Math.abs(isZ ? z : p) < SAME)) continue;
        // Past the end of the scale a drug has no place to stand, so it is an arrow and not a tick.
        if (Math.abs(l) > R) { const q = Math.sign(l), x = G.x0 + q * PILE * G.o - G.cx, m = y + G.th / 2, a = G.phone ? 4 : 5.5; if (piled[q > 0 ? 1 : 0]) continue; piled[q > 0 ? 1 : 0] = true; g.globalAlpha = .8 * alpha; g.beginPath(); g.moveTo(x - q * a / 2, m - a); g.lineTo(x + q * a, m); g.lineTo(x - q * a / 2, m + a); g.fill(); continue; }
        g.globalAlpha = ink * alpha; g.fillRect(G.x0 + l * G.o - G.cx - w / 2, y, w, G.th);
      }
    }
    // Drugs at the same price would hide behind one another, so they stand side by side: a stroke for each seventh of the drugs, black and full
    // height where the price is exactly the same, half height and in its side's color where it is within half a percent.
    const n = (v) => (v > .001 ? Math.max(1, Math.round(v * 7)) : 0), eq = n(r.same), lo = n(r.less), hi = n(r.more), all = lo + eq + hi; g.globalAlpha = .9 * r.vis;
    for (let i = 0; i < all; i++) { const c = i < lo ? "lo" : i < lo + eq ? "eq" : "hi"; g.fillStyle = INK[c === "eq" && Math.abs(line) * G.o >= 1 ? (line > 0 ? "lo" : "hi") : c]; g.fillRect(G.x0 - G.cx + (i - lo - (eq - 1) / 2) * fine * 2.2 - fine / 2, c === "eq" ? y : y + G.th * .5, fine, c === "eq" ? G.th : G.th * .5); }
  }
}
/** The plumb line's place at a height: straight at rest, leaning while the weight catches up. */
const lean = (y) => { const f = clamp(y / (now.low || 1), 0, 1.2); return G.x0 + now.off + (now.bob - now.off) * f ** 1.25; };
/** A string from the line to where its drug stands, with the cloth behind it, and an arrow where the drug is off the scale. */
function pull(m, node, y, high, vis, c) {
  const from = lean(y), x = X(clamp(node, -R - .05, R + .05)), past = Math.abs(node) > R ? Math.sign(node) : 0, tip = high / 2.2; for (const e of [m.cloth, m.under, m.string, m.bead]) e.setAttribute("opacity", vis); high += high > 12 ? 4 : 0;
  const a = Math.min(from, x), w = Math.abs(x - from); m.cloth.setAttribute("x", f1(a)); m.cloth.setAttribute("width", f1(w)); m.cloth.setAttribute("y", f1(y - high / 2)); m.cloth.setAttribute("height", f1(high)); const line = `M${f1(from)},${f1(y)}H${f1(x)}`; m.string.setAttribute("d", line); m.under.setAttribute("d", w > 9 || / few/.test(c) ? `${/ few/.test(c) ? "" : line}M${f1(x)},${f1(y - high / 2)}V${f1(y + high / 2)}` : "");
  m.g.setAttribute("class", c); m.bead.setAttribute("class", `bead${past ? " past" : ""}`); const h2 = node !== 0 && Math.abs(node) < SAME && high > 14 ? 0 : high / 2; m.bead.setAttribute("d", past ? `M${f1(x)},${f1(y - tip)}L${f1(x + past * tip)},${f1(y)}L${f1(x)},${f1(y + tip)}Z` : `M${f1(x)},${f1(y - h2)}V${f1(y + high / 2)}`); return x;
}
const wing = () => { const m = { cloth: s("rect", { class: "cloth" }), under: P({ class: "cased" }), string: P({ class: "string" }), bead: P({}) }; m.g = s("g", {}, m.under, m.string, m.bead); under.append(m.cloth); strings.append(m.g); return m; };
function paint() {
  if (!G || !rows.length) return; if (dirty) { ticks(); dirty = false; }
  const px = G.x0 + now.off, b = baseNow(), mate = mateNow(), was = wasNow(), shown = (v) => (v ? "visible" : "hidden");
  for (const x of heads) { x.el.style.transform = `translateY(${f1(x.y)}px)`; x.el.style.opacity = x.on; }
  for (const r of rows) {
    r.li.style.transform = `translateY(${f1(r.y)}px)`; r.li.style.opacity = (r.dim ?? 1) * r.vis; r.li.style.zIndex = r.top ? 2 : 0; r.li.style.visibility = shown(r.vis > .01); const y = r.y + G.mid;
    r.usd.classList.toggle("onband", r.o === mate || r.o === was); const band = r.o === mate || r.o === was || (drag && r.o === drag.to); r.band.setAttribute("visibility", shown(band && r.vis > .01)); if (band) { r.band.setAttribute("y", f1(r.y + 1)); r.band.setAttribute("height", f1(G.p - 2 + r.open * laneTall())); r.band.setAttribute("x", G.phone ? 0 : G.m - 12); r.band.setAttribute("width", G.phone ? G.w : G.w - 2 * G.m + 24); }
    const has = r.node !== null && r.vis > .01, me = r.o === (drag?.to ?? b); r.wing.g.setAttribute("visibility", shown(has && !me)); r.wing.cloth.setAttribute("visibility", shown(has && !me)); r.usd.setAttribute("visibility", shown(has));
    if (has) {
      const v = r.node, c = Math.abs(now.off) < .5 ? side(Math.abs(v) < 1e-6 ? 0 : v) : X(v) < px - .8 ? "lo" : X(v) > px + .8 ? "hi" : "eq"; r.wing.cloth.setAttribute("class", `cloth ${c}`); const x = me ? X(v) : pull(r.wing, v, y, G.th, r.vis * (r.dim ?? 1), `${c}${r.o.hand ? " hand" : ""}${r.few ? " few" : ""}`);
      // the price stands on the far side of its bead from the plumb line, or the near side at the edge
      let far = x >= G.x0 - .8; const wide = 14 + r.usd.textContent.length * (G.phone ? 7.8 : 9.6); if (far && x + wide > G.x0 + G.half + (G.phone ? 10 : 0)) far = false; else if (!far && x - wide < G.x0 - G.half - (G.phone ? 10 : 0)) far = true;
      r.usd.setAttribute("x", f1(x + (far ? 12 : -12))); r.usd.setAttribute("y", f1(y + (G.phone ? 4.5 : 5.5))); r.usd.setAttribute("text-anchor", far ? "start" : "end"); r.usd.setAttribute("opacity", r.dim ?? 1);
    }
    r.box.style.height = `${f1(r.open * laneTall())}px`; r.box.style.opacity = r.open ** 3;
    r.lanes.forEach((l, i) => { const on = r.open > .02 && l.node !== null; for (const e of [l.wing.g, l.wing.cloth]) e.setAttribute("visibility", shown(on)); if (on) { const c = Math.abs(now.off) < .5 ? side(Math.abs(l.node) < 1e-6 ? 0 : l.node) : X(l.node) < px - .8 ? "lo" : "hi"; l.wing.cloth.setAttribute("class", `cloth ${c}`); pull(l.wing, l.node, r.y + G.p + (i + .5) * G.lane * r.open, 12 * r.open, r.open ** 3, `${c} thin`); } });
  }
  rope.setAttribute("d", `M${f1(lean(-2))},-2${Math.abs(now.bob - now.off) < .1 ? `V${f1(now.low + 2)}` : [.2, .4, .6, .8, 1].map((k) => `L${f1(lean(k * now.low))},${f1(k * now.low)}`).join("")}`);
  const me = rows[(drag?.to ?? b).i], ky = me.y + G.mid; for (const [k, v] of Object.entries({ cx: f1(lean(ky)), cy: f1(ky), rx: G.phone ? 5 : 6, ry: G.phone ? 7 : 8.5 })) knot.setAttribute(k, v);
  const a = G.x0 + now.off, gapTop = G.tag - (G.phone ? 13 : 17), gapEnd = G.head - (G.phone ? 20 : 1); hang.setAttribute("d", `M${f1(a)},${G.peg}V${gapTop}M${f1(a)},${gapEnd}V${G.head}`);
  const bx = lean(now.low), tilt = Math.atan((now.bob - now.off) / (now.low + G.head - G.peg)) * -90; swing = [bx - 36, tilt]; settle();
  canvas.style.opacity = mix(1, .15, now.fade); for (const t of ends.children) if (t.row) t === midName ? t.setAttribute("transform", `translate(0,${f1(t.row.y + G.mid - G.th / 2)})`) : t.setAttribute("y", f1(t.row.y + G.mid + 4.5)); carry();
}
const laneTall = () => 3 * G.lane + 4;
let swing = [0, 0];
/** Who is not compared, and the names of the marks, stay in view when the rows run past the window. */
function settle() {
  const seen = innerHeight + scrollY - G.head - (stage.offsetTop || 0) - G.foot, held = !G.phone && seen < now.low - 1, y = held ? seen : now.low; foot.classList.toggle("held", held); foot.style.transform = `translateY(${f1(y)}px)`; bob.style.transform = `translate(${f1(swing[0])}px,${f1(y)}px) rotate(${swing[1].toFixed(2)}deg)`;
}
addEventListener("scroll", () => { if (G && rows.length) settle(); }, { passive: true });

/* ---------- the words ---------- */
let wide = [0, 0, 0, 0, 0];
function carry() {
  const c = G.x0 + now.off, gutter = G.phone ? 12 : G.m / 3, put = (n, w) => { const x = clamp(c, gutter + w / 2, G.w - gutter - w / 2); n.style.transform = `translateX(${f1(x - w / 2)}px)`; };
  if (title.classList.contains("inline")) { const all = wide[0] + wide[1] + 12, x = clamp(c, gutter + all / 2, G.w - gutter - all / 2) - all / 2; lead.style.transform = `translateX(${f1(x)}px)`; hw.style.transform = `translateX(${f1(x + wide[0] + 12)}px)`; } else { put(lead, wide[0]); put(hw, wide[1]); } put(kw, wide[2]); put(sub, wide[3]); put(one, wide[4]); sides[0].setAttribute("x", f1(c - wide[2] / 2 - (G.phone ? 14 : 24))); sides[1].setAttribute("x", f1(c + wide[2] / 2 + (G.phone ? 14 : 24)));
}
/** How many hospitals stand on each side, on the side's own word where it has the room. */
function flank(c) {
  if (alike() && lit < 0) c = null;
  if (c && c.few && !(c.hi + c.lo + c.eq + c.near)) { sides[0].textContent = sides[1].textContent = ""; return; } // no one shares enough drugs: not "0 hospitals less"
  const f = (n, w) => (c && !G.phone ? `${many(n, "hospital")} ${w}` : w); sides[0].textContent = f(c?.lo, "less"); sides[1].textContent = f(c?.hi, "more");
  if (!c || G.phone) return; const gut = G.x0 - wide[2] / 2 - 24, need_ = Math.max(...sides.map((x) => x.getComputedTextLength())), free = Math.min(gut - G.m, G.w - G.m - (G.x0 + wide[2] / 2 + 24));
  if (need_ > free || G.snug) { sides[0].textContent = `${c.lo} less`; sides[1].textContent = `${c.hi} more`; }
}
function words(d, b = baseNow()) {
  const every = "Drug prices", k = KINDS[state.value.kind], price = d < 0 ? NaN : b.p[state.value.kind]?.[d];
  dw.textContent = d < 0 ? every : D[d].name; dw.setAttribute("aria-label", d < 0 ? "Drug prices, choose one drug" : D[d].name); sub.textContent = `${below(d)}${G.phone || /not an insurer/.test(below(d)) ? "" : ", not patients’ bills"}`; unit.textContent = d < 0 ? "" : D[d].unit; hw.textContent = b.name; hw.setAttribute("aria-label", `${b.full}, choose another hospital`); hw.title = b.full; kw.textContent = k.word; one.textContent = none(d, b) ? `${b.name}: no price` : `1× = ${b.name}${price > 0 ? `, ${usd(price, d, state.value.kind)}` : ""}`;
  if (b !== baseNow()) flank(null); title.className = ""; const free = G.phone ? G.w - 24 : 2 * (G.x0 - G.m - 240); if (G.tight && lead.offsetWidth + hw.offsetWidth + 12 < (G.snug ? 300 : free + 60)) title.classList.add("inline"); if (hw.offsetWidth > free) title.classList.add("small");
  for (const c of ["", "long", "longer"]) { title.classList.remove("long", "longer"); if (c) title.classList.add(c); if (lead.scrollWidth <= free) break; }
  if (!G.phone && one.textContent.startsWith("1× = ") && d < 0 && one.offsetWidth / 2 + 26 > 2 * G.o) one.textContent = "1×"; wide = [lead, hw, kw, sub, one].map((n) => n.offsetWidth); fit(); if (!G.phone) { const top = title.classList.contains("inline") ? wide[0] + wide[1] + 12 : Math.max(wide[0], wide[1]); told.style.width = `${Math.min(400, G.x0 - G.m - top / 2 - 28, G.x0 - G.m - wide[2] / 2 - 88)}px`; } [...nums.children].forEach((t, i) => { const far = Math.abs(i < 3 ? i - 3 : i - 2) * G.o; t.style.visibility = !G.phone && (wide[4] / 2 + 26 > far || (i < 3 && G.x0 - far - 14 < G.m + note.offsetWidth + 10)) ? "hidden" : ""; }); carry();
}
/** What the price is the middle of, true for the drug or the set of drugs on the page. */
function below(d) {
  const k = state.value.kind; if (k !== "negotiated" || d < 0) return KINDS[k].sub; const has = drawn().filter((o) => o.p[k]?.[d] > 0), n = has.filter((o) => o.g.has(d)).length;
  return n === 0 && has.length ? "posted, median of reported rate rows" : n === has.length ? "posted, median of available plan group medians" : KINDS[k].sub;
}
const gone = (o, d) => (d < 0 ? null : o.p.gross?.[d] > 0 || o.p.cash?.[d] > 0 || o.p.negotiated?.[d] > 0);
function figures(p, d, b = baseNow()) {
  const kind = state.value.kind;
  for (const e of p) {
    const other = d < 0 && !alike() && common(e.o.special, b).size >= FEW ? fair(e.o, b).mid : null; const r = rows[e.o.i], me = e.o === b, few = e.node === null && d < 0 && e.a.n, y = d < 0 ? NaN : b.p[kind]?.[d]; r.li.classList.toggle("base", me); r.li.classList.toggle("on", e.o === mateNow() || e.o === wasNow()); r.btn.setAttribute("aria-pressed", String(e.o === mateNow()));
    r.v.textContent = e.node === null ? (few ? `${e.a.n} shared` : e.price > 0 ? usd(e.price, d, kind) : d < 0 && e.a.listed ? "none shared" : "no price") : times(d < 0 ? e.node : asTold(e.node, e.price, y, d, kind)); r.v.className = `v ${e.node === null ? "none" : side(e.node)}`;
    r.n.classList.toggle("told-once", d < 0 && (alike() || !!few)); if (d < 0) r.n.replaceChildren(...(e.a.n ? [fmt.n(e.a.n), h("i", {}, e.a.n === 1 ? " drug" : " drugs")] : [])); else r.n.textContent = me || e.node === null ? "" : e.node === 0 ? "same price" : `${e.price > y ? "+" : "−"}${apart(e.price, y, d)}`;
    r.alike.textContent = other === null ? "" : times(other); r.alike.className = `alike ${other === null ? "" : side(other)}`; r.price.textContent = e.price > 0 && e.node !== null ? usd(e.price, d, kind) : ""; r.usd.textContent = e.price > 0 ? usd(e.price, d, kind) : ""; r.li.classList.toggle("off", e.node === null);
    r.btn.setAttribute("aria-label", me ? `${e.o.full}, the reference` : `${e.o.full}, compare with ${b.name}`);
  }
  if (mateNow()) { const r = rows[mateNow().i]; lanes(d).forEach((l, i) => { const x = r.lanes[i]; x.v.textContent = l.node === null ? (l.usd > 0 ? usd(l.usd, d, l.k) : l.n ? `under ${FEW}` : "no price") : times(d < 0 ? l.node : asTold(l.node, l.usd, b.p[l.k][d], d, l.k)); x.v.className = `v ${l.node === null ? "none" : side(l.node)}`; if (d < 0) x.n.replaceChildren(...(l.n ? [fmt.n(l.n), h("i", {}, " drugs")] : [])); else x.n.textContent = l.usd > 0 ? usd(l.usd, d, l.k) : ""; }); }
  const grouped = d < 0 && alike();
  const summaries = [];
  for (const x of heads) {
    const mine = p.filter(e => e.in && e.o.special === x.special);
    const n = common(x.special, b).size;
    const label = x.special ? "Children’s and cancer hospitals" : "General hospitals";
    const details = grouped && mine.length ? groupSummary(mine, b, n) : "";
    if (details) summaries.push(label + " · " + details);
    x.name.replaceChildren(h("b", {}, label), " ", h("span", {}, details));
    x.col.textContent = d < 0 && !grouped && !(x.special && p.some(e => e.in && !e.o.special)) ? "drugs shared" : "";
    x.alike.textContent = d < 0 && !grouped && n >= FEW ? `the same ${fmt.n(n)}` : "";
  }
  const c = tally(p, b);
  list.setAttribute("aria-label", grouped ? summaries.join(". ") : `Hospitals, most first. ${c.hi} more than ${b.name}, ${c.eq} exactly the same, ${c.near} within half a percent, ${c.lo} less`);
}
function groupSummary(mine, b, n) {
  const c = tally(mine, b);
  return [many(n, "drug"), `${c.lo} lower`, c.eq && `${c.eq} same`, c.near && `${c.near} close`, `${c.hi} higher`,
    c.few + c.none && `${c.few + c.none} unranked`].filter(Boolean).join(" · ");
}
const tally = (p, b) => { const c = { hi: 0, lo: 0, eq: 0, near: 0, none: 0, few: 0 }; for (const e of p) if (e.in && e.o !== b) c[e.node === null ? (e.a.n && lit < 0 ? "few" : "none") : e.node === 0 ? "eq" : Math.abs(e.node) < SAME ? "near" : e.node > 0 ? "hi" : "lo"]++; return c; };
const day = (o) => (o.date ? figure(o.date, "date").replaceAll(" ", "\u00a0") : "no date"), apartDays = (a, b) => Math.round(Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 864e5);
const made = (o, d) => { const k = state.value.kind, n = o.n[k]?.[d]; return k === "gross" || k === "cash" ? "" : k === "negotiated" && o.g.has(d) ? "the median of its available plan group medians" : o.g.has(d) ? "the one median the data holds for these plans" : `the median of ${many(n, "rate row")}`; };
/** What a new reference did to the set of shared drugs: how many it shared with the one before, and how many are in both sets. */
function moved(o, b, was, kind) { const x = against(o, b, kind).l, y = against(o, was, kind); let both = 0; for (let d = 0; d < N; d++) if (x[d] === x[d] && y.l[d] === y.l[d]) both++; return [y.n, both]; }
const none = (d, b = baseNow()) => (d < 0 ? !b.p[state.value.kind] : !(b.p[state.value.kind]?.[d] > 0));
/** What a hospital's price is the median of, in one word and a number. */
const basis = (o, d) => { const k = state.value.kind, n = o.n[k]?.[d]; return k === "gross" || k === "cash" ? "" : o.g.has(d) ? many(k === "negotiated" ? n : 1, "plan type") : many(n, "rate row"); };
/** The pair as figures: what the row has no column for. Nothing stands here until something is chosen. */
function tell(p, d) {
  const b = baseNow(), o = mateNow(), was = wasNow(), kind = state.value.kind, e = o && p[o.i], bare = none(d);
  const act = (t, run) => h("button", { type: "button", class: "ev-act", onclick: run }, t), acts = []; flank(bare ? null : tally(p, b));
  if (bare) { if (d >= 0) acts.push(act("View every drug", () => state.set({ drug: "" }))); if (kind !== "negotiated" && (d < 0 ? b.p.negotiated : b.p.negotiated?.[d] > 0)) acts.push(act("View negotiated rates", () => state.set({ kind: "negotiated" }))); }
  if (o) { acts.unshift(setRef); if (d < 0 && e.a.n) acts.push(act(`See the ${many(e.a.n, "drug")}`, (x) => openTable("drugs", x.currentTarget))); }
  if (d >= 0 && !bare) acts.push(act(kind === "gross" || kind === "cash" ? "See the file" : "See the rates", (x) => { if (!mateNow()) state.set({ with: baseNow() === H[0] ? H[1].id : ordered(plan())[0].o.id }); openTable("hospitals", x.currentTarget); }));
  if (d === pinned()) acts2.replaceChildren(...acts);
  const pair = [o, b].filter(Boolean), cost = (x) => (x.p[kind]?.[d] > 0 ? usd(x.p[kind][d], d, kind) : gone(x, d) ? "other kinds only" : "none in the data"), any = pair.some((x) => x.p[kind]?.[d] > 0);
  const cols = d < 0 ? [{ head: "File dated", of: day }] : [{ head: "Price", of: cost, strong: true }, ...(any && kind !== "gross" && kind !== "cash" ? [{ head: "Median of", of: (x) => (x.p[kind]?.[d] > 0 ? basis(x, d) : ""), spare: 1 }] : []), { head: "File dated", of: day, spare: 3 }];
  const more = []; if (o && o.date && b.date && o.date !== b.date) more.push(["Files apart", many(apartDays(o, b), "day"), 2]);
  if (o && was && was !== o && !alike() && d < 0) { const [n, both] = moved(o, b, was, kind); more.push([`Shared with ${was.name}`, many(n, "drug"), 4], [`Also with ${b.name}`, many(both, "drug"), 4]); }
  const lay = (cut) => { const c = cols.filter((x) => !(x.spare && cut >= x.spare)), m = more.filter((x) => !(x[2] && cut >= x[2])); facts.replaceChildren(h("thead", {}, h("tr", {}, d < 0 ? h("td", {}) : h("th", { scope: "col" }, `Code ${D[d].id}`), c.map((x) => h("th", { scope: "col" }, x.head)))), h("tbody", {}, pair.map((x) => h("tr", {}, h("th", { scope: "row" }, x.name), c.map((y) => h("td", { class: y.strong ? "big" : null }, y.of(x))))), m.map((x) => h("tr", { class: "more" }, h("th", { scope: "row" }, x[0]), h("td", { colspan: c.length }, x[1]))))); };
  facts.hidden = d < 0 && !o; if (!facts.hidden) { const room = Math.min(G.tag + 14, G.head - 62) - G.pad; const across = told.clientWidth - (G.phone ? 40 : 0); for (const cut of [0, 1, 2, 3, 4]) { lay(cut); if (facts.offsetWidth <= across && (G.phone || told.offsetHeight <= room)) break; } } else facts.replaceChildren();
  told.hidden = facts.hidden && !acts2.childElementCount;
  const sys = system(); outs.textContent = sys && outOf(sys) ? `${sys}: ${many(outOf(sys), "more site", "more sites")} not compared` : `${many(OUT.length, "hospital site")} not compared`;
  const lost = sys ? OUT.filter((x) => x.system === sys).sort((x, y) => x.name.localeCompare(y.name)) : []; absent.replaceChildren(...lost.map((x) => h("li", {}, h("span", {}, x.name), " ", h("span", {}, WHY[x.why][0].replace(/^./, (y) => y.toLowerCase())))));
  if (G.phone) stage.style.setProperty("--told", `${told.hidden ? 0 : told.offsetHeight}px`);
}
/** The one health system the page is set to, if it is, and how many of its sites are not compared. */
const system = () => (["", "general", "special"].includes(state.value.show) ? "" : state.value.show), outOf = (s) => OUT.filter((r) => r.system === s).length;
/** The names of the marks, once, under the drawing. */
const mk = (...x) => s("svg", { width: 18, height: 16, viewBox: "0 0 18 16" }, ...x), bar = (x, w, y = 1, hh = 14, c = "lo") => s("rect", { x, width: w, y, height: hh, class: `ink ${c}` });
function marks() {
  const d = pinned(), pct = (n, one) => ({ id: n, name: n, mark: one });
  const items = [!oneName.row && pct(d < 0 ? "one drug" : "every other drug", mk(s("g", { opacity: .4 }, bar(4, 1.5), bar(8, 1.5), bar(13, 1.5)))), !midName.row && pct(d < 0 ? "median drug" : "this drug", mk(s("g", { opacity: .13 }, bar(0, 14)), bar(0, 14, 7, 2), bar(12, 4))), pct("same price", mk(bar(5, 1.5, 1, 14, "eq"), bar(8, 1.5, 1, 14, "eq"), bar(11, 1.5, 1, 14, "eq"))), pct("within 0.5%", mk(bar(4, 4, 7, 8, "lo"), bar(10, 4, 7, 8, "hi"))), ...(!aside.row && drawn().some((o) => o.hand && o !== baseNow()) ? [pct(UNSAID, mk(s("g", { class: "lo hand" }, P({ class: "string", d: "M0,8H13" }), P({ class: "bead", d: "M14,1V15" }))))] : []), pct("past 16×", mk(P({ class: "ink hi", d: "M5,2L14,8L5,14Z" })))].filter(Boolean);
  foot.replaceChildren(outs, legend({ items }).el);
}

const UNSAID = "file does not say what amount a price buys, checked by hand";
/** What a broken string means is written once, on the first row that has one, past its last tick. With no room there it goes to the key. */
function unsaid(p) {
  aside.row = null; aside.textContent = ""; if (G.phone || pinned() >= 0) return; const e = p.filter((x) => x.in && x.o.hand && x.o !== baseNow() && x.a.mid !== null).sort((x, y) => rows[x.o.i].goal - rows[y.o.i].goal)[0]; if (!e) return;
  let end = Math.max(0, e.a.mid); for (let d = 0; d < N; d++) if (e.a.l[d] > end) end = e.a.l[d]; const x = X(end) + 12;
  if (end > R || ![UNSAID, "amount a price buys not in file, checked by hand", "amount a price buys checked by hand", "amount checked by hand"].some((t) => { aside.textContent = t; return x + aside.getComputedTextLength() <= G.x0 + G.half; })) { aside.textContent = ""; return; } aside.row = rows[e.o.i]; aside.setAttribute("x", f1(x));
}

/** A tick and a bead are named on the first rows, where the reader meets them. With no room they are named in the key. */
function met(p) {
  oneName.row = midName.row = null; oneName.textContent = ""; midName.lastChild.textContent = ""; midName.firstChild.setAttribute("d", ""); if (pinned() >= 0) return;
  const seq = p.filter((e) => e.in && e.o !== baseNow() && e.a.n && e.a.mid !== null).sort((x, y) => rows[x.o.i].goal - rows[y.o.i].goal), first = seq[0]; if (!first) return;
  const m = first.a.mid, text = midName.lastChild; if (first.o !== mateNow() && (!G.phone || alike()) && Math.abs(m) <= R && Math.abs(m) > SAME) {
    text.textContent = "median drug"; const w = text.getComputedTextLength(), x = X(m), q = m > 0 ? 1 : -1, a = q > 0 ? Math.max(G.x0 + 8, x - w / 2) : Math.min(G.x0 - 8, x + w / 2) - w, name = rows[first.o.i].btn;
    if (a >= G.x0 - G.half && a + w <= G.x0 + G.half && (!G.phone || a > name.offsetLeft + name.offsetWidth + 8)) { text.setAttribute("x", f1(a)); text.setAttribute("y", "-9"); midName.firstChild.setAttribute("d", `M${f1(x)},-5V1`); midName.setAttribute("class", q > 0 ? "hi" : "lo"); midName.row = rows[first.o.i]; } else text.textContent = "";
  }
  for (const e of seq.slice(0, 3)) for (const q of e.a.mid > 0 ? [1, -1] : [-1, 1]) {
    const r = rows[e.o.i], on = [...e.a.l].filter((l) => l * q > SAME); if (oneName.row || !on.length || r === aside.row || heads.some((x) => x.tags.some((t) => t.row === r))) continue; const l = Math.max(...on.map(Math.abs)); if (l > R) continue;
    oneName.textContent = "one drug"; if (l * G.o + 9 + oneName.getComputedTextLength() > G.half) { oneName.textContent = ""; continue; } oneName.row = r; oneName.setAttribute("class", q > 0 ? "hi" : "lo"); oneName.setAttribute("text-anchor", q > 0 ? "start" : "end"); oneName.setAttribute("x", f1(X(l * q) + q * 8));
  }
}

/** On the same drugs, the one furthest out on each side of a part of the page is named beside its tick, if it stands on the scale and there is room. */
function name_(p) {
  const on = alike() && pinned() < 0;
  for (const x of heads) x.tags.forEach((t, i) => {
    const q = i ? 1 : -1; let best = null; if (on) for (const e of p) if (e.in && e.o !== baseNow() && e.a.n) for (let d = 0; d < N; d++) { const l = e.a.l[d]; if (l * q > SAME && e.o.special === x.special && Math.abs(l) <= R && (!best || l * q > best.l * q)) best = { l, d, r: rows[e.o.i], e }; }
    t.row = best?.r ?? null; if (!best) { t.textContent = ""; return; } const { e, d, l } = best, k = state.value.kind; t.textContent = `${D[d].name} ${times(asTold(l, e.o.p[k][d], baseNow().p[k][d], d, k))}`; t.setAttribute("class", q > 0 ? "hi" : "lo"); t.setAttribute("text-anchor", i ? "start" : "end"); t.setAttribute("x", f1(X(l) + q * 9));
    if (Math.abs(l) * G.o + 9 + t.getComputedTextLength() > G.half - (e.a.l.some((v) => v * q > R) ? 22 : 0)) { t.row = null; t.textContent = ""; }
  });
}

/** Where too few drugs are priced by all, the choice says how many there are and cannot be pressed. */
function few_() { const n = scant(), b = pick.firstChild; b.disabled = n !== null; b.textContent = n === null ? "The same drugs" : n ? `Only ${many(n, "drug")} all price` : "No drug all price"; }

/* ---------- the movements ---------- */
let rest = 0, last_ = null;
addEventListener("pointermove", (e) => { const p = local(e); if (hush && Math.hypot(p[0] - hush[0], p[1] - hush[1]) >= 4) stage.classList.remove("held"); last_ = e.pointerType === "mouse" ? p : null; }, true);
const quiet = () => { clearTimeout(rest); money.classList.remove("on"); ends.classList.remove("on"); }, speak = (ms) => { clearTimeout(rest); rest = setTimeout(() => money.classList.add("on"), ms); };
/** Send every string to one drug, or back to the middle one. Rows and ticks stay where they are. */
function look(d, ms = 260) {
  if (d === lit) return; lit = d; const p = plan(d), from = rows.map((r) => r.node), f0 = now.fade, to = d < 0 ? 0 : 1, m = mateNow() && rows[mateNow().i], L = lanes(d), l0 = m?.lanes.map((x) => x.node); quiet(); words(d); figures(p, d); tell(p, d);
  run("look", ms, (t) => { p.forEach((e, i) => { rows[i].node = e.node === null ? null : mix(from[i] ?? 0, e.node, t); }); L.forEach((x, i) => { m.lanes[i].node = x.node === null ? null : mix(l0[i] ?? 0, x.node, t); }); now.fade = mix(f0, to, t); }, () => { if (d >= 0) speak(40); else ends.classList.add("on"); });
}
/** A choice: the ticks travel, the rows take their new places, the line comes home. */
function go(ms = 620) {
  if (last_) hush = last_; stage.classList.add("held"); const d = pinned(), p = plan(d); lit = d; const seq = ordered(p), from = rows.map((r) => ({ y: r.y, node: r.node, same: r.same, less: r.less, more: r.more, vis: r.vis, open: r.open })), f0 = now.fade, o0 = now.off, to = d < 0 ? 0 : 1, mate = opens() ? mateNow() : null; quiet(); words(d); figures(p, d); tell(p, d); pick.hidden = pinned() >= 0; for (const b of pick.children) b.setAttribute("aria-pressed", String(b.dataset.same === (alike() ? "1" : "0"))); few_(); stage.classList.toggle("each", d < 0 && !alike()); rows.forEach((r, i) => { r.few = p[i].a.n > 0 && p[i].a.n <= 60; }); rows.forEach((r, i) => { from[i].y = r.y; });
  const moved = rows.some((r, i) => r.to !== p[i].a.l);
  rows.forEach((r) => { r.btn.textContent = r.o === baseNow() ? r.o.full : r.o.name; });
  if (moved) for (const r of rows) { const a = new Float64Array(N); for (let i = 0; i < N; i++) { const x = r.from[i], z = r.to[i]; a[i] = z === z ? (x === x ? mix(x, z, now.tick) : z) : NaN; } r.from = a; r.to = p[r.o.i].a.l; }
  const pz = pitchFor(), pa = G.p; let y = G.top; const parted = heads.map((x) => seq.some((e) => e.o.special === x.special)), low0 = now.low || 0, h0 = heads.map((x) => [x.y, x.on ?? 0]);
  heads.forEach((x, i) => { if (i && parted[0]) y += G.phone ? 4 : 8; x.goal = y; if (!parted[i]) return; y += G.part + (G.phone && alike() && d < 0 ? 22 : 0); for (const e of seq) if (e.o.special === x.special) { const r = rows[e.o.i]; r.goal = y; y += pz + (e.o === mate ? laneTall() : 0); } }); unsaid(p); name_(p); met(p); marks();
  for (const [i, e] of p.entries()) if (!e.in) rows[i].goal = rows[i].y; G.h = y; const low = y + 4; const tall = (v) => { const y = v + (G.phone ? 190 : G.foot + 4); absent.style.top = `${y}px`; body.style.height = `${absent.childElementCount ? y + absent.offsetHeight + (G.phone ? 70 : 40) : v + (G.phone ? 240 : G.foot)}px`; }; tall(Math.max(low, now.low || 0)); plot.style.height = `${y}px`; fw.firstChild && (fw.textContent = ""); fw.textContent = whichSays(); outs.style.top = "";
  jobs.delete("look"); jobs.delete("home"); if (moved) now.tick = 0; const t0 = now.tick;
  for (const [i, r] of rows.entries()) if (from[i].vis < .01 && p[i].in) { r.y = from[i].y = r.goal; }
  const m = mate && rows[mate.i], L = mate ? lanes(d) : [], l0 = m?.lanes.map((x) => (from[mate.i].open > .02 ? x.node : 0));
  // The chosen row and the three that go furthest pass in front, in full ink. A row that would cross them puts its name away until it lands.
  const far = rows.map((r) => Math.abs(r.goal - r.y)), swap = (a, b) => (rows[a].y - rows[b].y) * (rows[a].goal - rows[b].goal) < 0, front = [];
  for (const i of [baseNow().i, ...far.map((v, i) => [v, i]).sort((x, y) => y[0] - x[0]).slice(0, 4).map((x) => x[1])]) if (far[i] > 1 && !front.some((j) => j === i || swap(i, j))) front.push(i); rows.forEach((r, i) => { r.top = front.includes(i); });
  const crossing = far.map((v, i) => v > 1 && rows.some((_, j) => j !== i && swap(i, j)));
  run("go", ms, (t) => {
    if (pa !== pz) pitch(mix(pa, pz, t)); now.tick = mix(t0, 1, t); now.off = mix(o0, 0, t); now.fade = mix(f0, to, t); now.low = low0 ? mix(low0, low, t) : low; dirty = true; heads.forEach((x, i) => { x.y = h0[i][1] ? mix(h0[i][0], x.goal, t) : x.goal; x.on = mix(h0[i][1], parted[i] ? 1 : 0, t); });
    p.forEach((e, i) => { const r = rows[i]; r.y = mix(from[i].y, r.goal, t); r.node = e.node === null ? null : mix(from[i].node ?? 0, e.node, t); r.same = mix(from[i].same, e.same, t); r.less = mix(from[i].less, e.less, t); r.more = mix(from[i].more, e.more, t); r.vis = mix(from[i].vis, e.in ? 1 : 0, e.in ? t : Math.min(1, t * 3)); r.open = mix(from[i].open, e.o === mate ? 1 : 0, t); const covered = far[i] <= 1 ? rows.some((k) => k !== r && k.top && Math.abs(k.y - r.y) < G.p * .8) : crossing[i] && !r.top; r.dim = far[i] <= 1 ? (covered ? 0 : 1) : covered ? clamp(1 - Math.min(Math.abs(r.y - from[i].y) / 7, Math.abs(r.y - r.goal) / 5), 0, 1) : 1; });
    L.forEach((x, i) => { m.lanes[i].node = x.node === null ? null : mix(l0[i] ?? 0, x.node, t); });
  }, () => { tall(low); for (const r of rows) { r.dim = 1; r.top = false; r.from = r.to; } sortDom(seq); if (d >= 0) speak(20); else { name_(p); paint(); ends.classList.add("on"); } });
  const up = [...seq].filter((e) => e.node !== null).sort((x, y) => x.node - y.node); bob.setAttribute("aria-valuemax", Math.max(1, up.length)); bob.setAttribute("aria-valuenow", Math.max(1, up.findIndex((e) => e.o === baseNow()) + 1)); bob.setAttribute("aria-valuetext", baseNow().full);
  cited(p); acts.changed(!state.isDefault()); document.title = `${dw.textContent} against ${baseNow().name}`; feed(p);
}
const whichSays = () => { const v = state.value.show, x = SHOWS().find((k) => k.id === v); return v === "" ? `${H.length} hospitals` : `${x.text}, ${x.n}`; };
function sortDom(seq) { const want = [...seq.map((e) => rows[e.o.i].li), ...rows.filter((r) => !seq.some((e) => e.o === r.o)).map((r) => r.li)]; if (want.every((n, i) => list.children[i] === n)) return; const f = document.activeElement; list.append(...want); if (list.contains(f)) f.focus({ preventScroll: true }); }

/* ---------- pointing ---------- */
const local = (e) => { const b = body.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }, rowAt = (y) => rows.find((r) => r.vis > .5 && y >= r.y && y < r.y + G.p);
function nearest(r, x, reach) {
  const a = r.to; let best = -1, m = reach; const l = (x - G.x0) / G.o;
  if (Math.abs(l) > R + .04) { let far = 0; for (let d = 0; d < N; d++) if (a[d] * Math.sign(l) > R && Math.abs(a[d]) > far) { far = Math.abs(a[d]); best = d; } return best; }
  for (let d = 0; d < N; d++) { const z = a[d]; if (z !== z || Math.abs(z) > R) continue; const k = Math.abs(X(z) - x); if (k < m || (k === m && d === lit)) { m = k; best = d; } } return best;
}
const choose = (d) => { const id = d < 0 || d === pinned() ? "" : D[d].id; if (id !== state.value.drug) state.set({ drug: id }); else look(pinned()); };
let press = null, drag = null, key = null;
plot.addEventListener("pointermove", (e) => {
  if (drag) return; const [x, y] = local(e);
  if (e.pointerType === "mouse") { const r = rowAt(y), b = r && r.o === baseNow(); plot.classList.toggle("grab", !!b); if (hush && Math.hypot(x - hush[0], y - hush[1]) < 5) return; hush = null; if (jobs.has("go")) return; const d = r && !b ? nearest(r, x, r.few ? 40 : 12) : -1; look(d < 0 ? pinned() : d); return; }
  if (press) { if (Math.abs(x - press.x) > 5) press.moved = true; if (press.moved) { const d = nearest(press.r, x, 60); if (d >= 0) look(d, 140); } }
});
plot.addEventListener("pointerdown", (e) => { if (e.button) return; key = null; cursor.setAttribute("hidden", ""); const [x, y] = local(e), r = rowAt(y); if (!r) return; if (r.o === baseNow() && Math.abs(x - G.x0) < 60) return grab(e, plot); press = { r, x, y, moved: false }; if (e.pointerType !== "mouse") plot.setPointerCapture(e.pointerId); });
plot.addEventListener("pointerup", (e) => {
  const p = press; press = null; if (!p || drag) return; const [x, y] = local(e);
  if (e.pointerType === "mouse") { hush = [x, y]; const d = nearest(p.r, x, p.r.few ? 40 : 12); return d < 0 && p.r.o !== baseNow() && pinned() < 0 ? compare(p.r.o) : choose(d); }
  if (p.moved) { if (lit !== pinned()) choose(lit); return; }
  // On a phone the hospital's name lies over its own row.
  if (G.phone && y - p.r.y < G.ty) return compare(p.r.o); choose(nearest(p.r, x, 22));
});
plot.addEventListener("pointercancel", () => { press = null; look(pinned()); });
plot.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !press) { hush = null; look(pinned()); } });

/** Touch a hospital to set it beside the reference; touch it again to let it go. */
function compare(o) { if (o === baseNow()) return; const on = mateNow() === o; state.set({ with: on ? "" : o.id, was: on ? "" : state.value.was, ...(on && state.value.list === "drugs" ? { list: "" } : {}) }); }
/** Hang the line from another hospital. The drug, the kind of price and the pair stay: the old reference is kept marked. */
function hangFrom(o) {
  const b = baseNow(), r = rows[o.i]; if (o === b) return home(); if (!drag && r.node) now.v += clamp(r.node * 330, -420, 420) || 200; const m = mateNow();
  state.set({ hospital: o.id, ...(!m || m === o ? { with: b.id, was: state.value.was && state.value.was !== o.id ? state.value.was : b.id } : { was: b.id }) });
}
const home = () => { const o = now.off; run("home", 320, (t) => { now.off = mix(o, 0, t); dirty = true; }); };
/** Pull the line sideways: it catches on each hospital's place, and hangs from the one it is let go at. */
function grab(e, el) {
  e.preventDefault(); const b = baseNow(), x0 = local(e)[0], at0 = plan(pinned()).filter((x) => x.in && x.node !== null).sort((x, y) => x.node - y.node || (x.o === b) - (y.o === b)); if (at0.length < 2) return; el.setPointerCapture(e.pointerId); el.focus({ preventScroll: true }); look(pinned(), 0); closeSheet(); jobs.delete("home");
  drag = { to: b, x: x0 }; stage.classList.add("pulling"); const start = now.off;
  // Each hospital holds the line for a stretch of the hand's travel, so two at the same place can both be reached.
  const reach = G.phone ? 8 : 11, spots = at0.map((x) => ({ o: x.o, x: clamp(x.node, -R, R) * G.o })), me = spots.findIndex((c) => c.o === b); spots.forEach((c) => { c.at = c.x; });
  for (let i = me + 1; i < spots.length; i++) spots[i].at = Math.max(spots[i].x, spots[i - 1].at + reach); for (let i = me - 1; i >= 0; i--) spots[i].at = Math.min(spots[i].x, spots[i + 1].at - reach);
  const follow = (v) => { const n = spots.length, hold = reach / 2 - 1; let i = 0; while (i < n - 1 && v > (spots[i].at + spots[i + 1].at) / 2) i++; const c = spots[i], q = v - c.at, k = spots[i + Math.sign(q)]; if (Math.abs(q) <= hold || !k) return [c.o, c.x + (k ? 0 : clamp(q * .1, -8, 8))]; return [c.o, mix(c.x, k.x, (Math.abs(q) - hold) / (Math.abs(k.at - c.at) - 2 * hold))]; };
  const move = (ev) => {
    if (Math.abs(local(ev)[0] - x0) > 4) drag.moved = true; const [best, off] = follow(start + local(ev)[0] - x0); now.off = off; dirty = true;
    if (best !== drag.to) { rows[drag.to.i].li.classList.remove("aim"); drag.to = best; words(lit, best); } rows[best.i].li.classList.toggle("aim", best !== b); wake();
  };
  const end = (ev) => { for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) el.removeEventListener(t, end); el.removeEventListener("pointermove", move); removeEventListener("keydown", esc, true); const o = drag.to; rows.forEach((r) => r.li.classList.remove("aim")); stage.classList.remove("pulling"); if (ev?.type === "pointerup" && o !== b) hangFrom(o); else { words(lit); home(); if (ev?.type === "pointerup" && el === bob && !drag.moved) choosing(true); } drag = null; hush = ev ? local(ev) : null; };
  const esc = (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); end(); } };
  el.addEventListener("pointermove", move); for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(t, end); drag.end = end; addEventListener("keydown", esc, true); wake();
}
bob.addEventListener("pointerdown", (e) => { if (!e.button) grab(e, bob); });
bob.addEventListener("keydown", (e) => {
  const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return choosing(true); } if (!step && e.key !== "Home" && e.key !== "End") return; e.preventDefault();
  const line = plan().filter((x) => x.in && x.node !== null).sort((x, y) => x.node - y.node), i = line.findIndex((x) => x.o === baseNow()), n = step ? i + step : e.key === "Home" ? 0 : line.length - 1; if (line[n] && n !== i) hangFrom(line[n].o);
});

/* Arrow keys walk the ticks: along a row, and up and down to the same drug in the next one. */
plot.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (state.value.drug) state.set({ drug: "" }); else look(-1); key = null; cursor.setAttribute("hidden", ""); return; }
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (key?.d >= 0) choose(key.d); return; }
  if (!/^(Arrow|Home|End)/.test(e.key)) return; e.preventDefault(); if (jobs.has("go")) return;
  const line = [...rows].sort((a, b) => a.y - b.y).filter((r) => r.vis > .5 && r.o !== baseNow() && versus(r.o).n); if (!line.length) return;
  let r = key && line.includes(key.r) ? key.r : line[0], i = line.indexOf(r); if (key && (e.key === "ArrowUp" || e.key === "ArrowDown")) r = line[clamp(i + (e.key === "ArrowUp" ? -1 : 1), 0, line.length - 1)];
  const a = r.to, seq = []; for (let d = 0; d < N; d++) if (a[d] === a[d]) seq.push(d); seq.sort((x, y) => a[x] - a[y] || x - y);
  let d = key?.d ?? lit, n = seq.indexOf(d); if (n < 0) { const want = r.node ?? 0; n = seq.reduce((b, x, j) => (Math.abs(a[x] - want) < Math.abs(a[seq[b]] - want) ? j : b), 0); } else n = clamp(n + (e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0), 0, seq.length - 1);
  if (e.key === "Home") n = 0; if (e.key === "End") n = seq.length - 1; d = seq[n]; key = { r, d }; look(d, 140); point();
  const b = baseNow(), x = r.o.p[state.value.kind][d], y = b.p[state.value.kind][d]; plot.setAttribute("aria-valuemax", seq.length - 1); plot.setAttribute("aria-valuenow", n); plot.setAttribute("aria-valuetext", `${D[d].name}, ${D[d].unit}, ${r.o.name}: ${usd(x, d, state.value.kind)}, ${a[d] === 0 ? `exactly the same as ${b.name}` : `${times(asTold(a[d], x, y, d, state.value.kind))} ${b.name}, ${usd(y, d, state.value.kind)}${Math.abs(a[d]) < SAME ? ", within half a percent" : ""}`}`);
});
function point() { if (!key) return; const x = X(clamp(key.r.to[key.d], -R - .05, R + .05)); for (const [k, v] of Object.entries({ x: x - 7, y: key.r.y + G.mid - G.th / 2 - 4, width: 14, height: G.th + 8 })) cursor.setAttribute(k, v); cursor.removeAttribute("hidden"); }
plot.addEventListener("blur", () => { if (key) { key = null; cursor.setAttribute("hidden", ""); look(pinned()); } });

/* ---------- choosing ---------- */
addEventListener("pointerdown", (e) => { stage.classList.remove("keys"); if (!hw.contains(e.target) && !e.target.closest?.(".name")) choosing(false); }, true);
addEventListener("keydown", (e) => { stage.classList.add("keys"); if (e.key === "Escape") choosing(false, true); }, true);
/** Drugs by brand, generic name, the words of the price file, or billing code. */
dw.onclick = () => {
  const b = baseNow(), kind = state.value.kind, p = b.p[kind];
  const items = [{ id: "", text: "All drugs", more: `priced by ${b.name} and another hospital` }, ...D.filter((d, i) => p?.[i] > 0 || i === pinned()).map((d) => ({ id: d.id, text: d.name, more: [d.twin ? d.unit : d.generic, d.id].filter(Boolean).join(", "), also: `${d.brand} ${d.label} ${d.generic}` }))];
  const ul = h("div", { class: "list", role: "listbox", id: "list", "aria-label": "Drug" }), bar = find({ role: "combobox", "aria-expanded": "true", "aria-controls": "list", "aria-label": "Brand, generic name or billing code", placeholder: "Brand, generic or code" }), box = h("div", { class: "drugs" }, bar.el, ul), chosen = state.value.drug; let seen = [], on = 0;
  const mark = () => { [...ul.children].forEach((n, i) => n.classList.toggle("k-at", i === on)); const n = ul.children[on]; if (n?.id) { bar.input.setAttribute("aria-activedescendant", n.id); n.scrollIntoView({ block: "nearest" }); } };
  const take = (it) => { if (it.off) return; closeSheet(true); if (it.id !== chosen) state.set({ drug: it.id }); };
  const fill = (t) => { const k = t.trim().toLowerCase(), rank = (it) => (it.text.toLowerCase().startsWith(k) || it.id.toLowerCase() === k ? 0 : it.text.toLowerCase().includes(k) ? 1 : 2); seen = items.filter((it) => `${it.text} ${it.more ?? ""} ${it.also ?? ""}`.toLowerCase().includes(k)); if (k) seen.sort((a, b) => rank(a) - rank(b)); on = k ? 0 : Math.max(0, seen.findIndex((it) => it.id === chosen)); ul.replaceChildren(...(seen.length ? seen.map((it, i) => h("div", { role: "option", id: `o${i}`, class: "k-row", "data-id": it.id, "aria-selected": String(it.id === chosen), "aria-disabled": it.off ? "true" : null, onclick: () => take(it) }, h("b", {}, it.text), it.more ? h("span", {}, it.more) : null)) : [h("div", { class: "k-row none", "aria-disabled": "true" }, "No drug by that name or code")])); mark(); };
  bar.input.addEventListener("keydown", (e) => { const m = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (m) { e.preventDefault(); on = clamp(on + m, 0, seen.length - 1); mark(); } else if (e.key === "Enter") { e.preventDefault(); if (seen[on]) take(seen[on]); } }); bar.input.addEventListener("input", () => fill(bar.input.value)); fill(""); if (openSheet(dw, box, { align: "middle", focus: bar.input, keys: false })) mark();
};
/** The reference is chosen from the names already standing beside the rows. */
function choosing(on, back) {
  if (on === stage.classList.contains("choosing")) return; stage.classList.toggle("choosing", on); hw.setAttribute("aria-pressed", String(on));
  if (on) { closeSheet(); rows[baseNow().i].btn.focus({ preventScroll: true }); announce("Choose the reference hospital"); } else if (back) hw.focus({ preventScroll: true });
}
hw.onclick = () => choosing(!stage.classList.contains("choosing"), true);
list.addEventListener("keydown", (e) => { const m = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!m || !e.target.closest(".name")) return; e.preventDefault(); const c = [...list.querySelectorAll(".name")].filter((n) => rows.find((r) => r.btn === n).vis > .5); c[clamp(c.indexOf(document.activeElement) + m, 0, c.length - 1)]?.focus(); });
/** Which hospitals are drawn. */
fw.onclick = () => openSheet(fw, h("div", { role: "listbox", "aria-label": "Hospitals shown" }, SHOWS().map((x) => h("button", { type: "button", class: "k-row two", role: "option", "data-show": x.id, "aria-selected": String(x.id === state.value.show), onclick: () => { closeSheet(true); if (x.id !== state.value.show) state.set({ show: x.id }); } }, h("b", {}, x.text), h("span", {}, ["", "general", "special"].includes(x.id) ? String(x.n) : `${x.n} of ${x.n + outOf(x.id)} sites`))), h("button", { type: "button", class: "k-row two", onclick: () => { closeSheet(); openTable("out", fw); } }, h("b", {}, "Not compared, and why"), h("span", {}, String(OUT.length)))));
/** The kinds of price, each as the strings it would draw, then one insurer at every hospital that posts it. */
kw.onclick = () => {
  const b = baseNow(), take = async (k) => { closeSheet(true); if (k === state.value.kind) return; await need(k); state.set({ kind: k }); };
  const box = h("div", { class: "kinds", role: "listbox", "aria-label": "Kind of price" }), across = h("div", { class: "k-across", role: "presentation" }); box.append(across);
  for (const k of [...GROUPS, "negotiated", "gross", "cash"]) {
    const v = drawn().filter((o) => o !== b).map((o) => against(o, b, k).mid).filter((x) => x !== null).sort((x, y) => y - x), y = (i) => 3 + i * (82 / Math.max(1, H.length - 2));
    across.append(h("button", { type: "button", class: "k-item", role: "option", "data-kind": k, "aria-selected": String(k === state.value.kind), onclick: () => take(k) }, s("svg", { viewBox: "0 0 96 88", width: 96, height: 88, "aria-hidden": "true" }, v.map((l, i) => P({ class: `mini ${side(l)}`, d: `M48,${f1(y(i))}h${f1(clamp(l, -2.4, 2.4) * 18 || .01)}` })), P({ class: "mini eq", d: "M48,0V88" })), k === "negotiated_other" ? "commercial and other" : KINDS[k].lane ? `${KINDS[k].lane} plans` : k === "negotiated" ? "pooled rates" : KINDS[k].word));
  }
  const mine = INS.filter((x) => (x.has.get(b.id) ?? 0) >= (pinned() < 0 ? FEW : 1)); if (mine.length) box.append(h("p", { class: "same" }, "One insurer"), h("div", { class: "ins", role: "presentation" }, mine.map((x) => h("button", { type: "button", class: "k-row two", role: "option", "data-kind": x.key, "aria-selected": String(x.key === state.value.kind), onclick: () => take(x.key) }, h("b", {}, `${x.name}, ${x.line}`), h("span", {}, many(x.has.size, "hospital"))))));
  openSheet(kw, box, { align: "middle" });
};

/* ---------- the same things as a list ---------- */
const TYPE = { acute: "General", childrens: "Children’s", cancer: "Cancer" }, WHY = { untested: ["Amount unclear", "The file does not say what amount a price buys, and too few of its drugs could be checked, by rule or by hand, to tell."], mixed: ["Amounts mixed", "Some prices in the file buy one billing unit and others a whole package, with nothing to tell them apart."], same: ["Shares a Medicare number", "A hospital that is shown files under the same Medicare number. Only that hospital’s file is used; this one’s rates can differ."], rehab: ["Rehabilitation hospital", "Only general, children’s and cancer hospitals are compared."], undated: ["File not dated", "Without a date its prices cannot be set to a quarter."], none: ["No drug prices", "The data holds no drug prices from its price file."], nofile: ["No price file", "The data holds no price file for it."] };
const lacks = (d, k) => gap("unreported", d < 0 ? "no price" : `no ${KINDS[k].one}`);
const kindSays = () => `${KINDS[state.value.kind].word}, ${below(pinned())}`;
function hospitalColumns() {
  const d = pinned(), b = baseNow(), kind = state.value.kind, y = d < 0 ? NaN : b.p[kind]?.[d];
  const col = [{ id: "name", head: "Hospital", value: (r) => r.o.full }];
  if (d >= 0) col.push({ id: "price", head: "Price", unit: "$", of: D[d].unit, decimals: cents(d, kind), value: (r) => (r.price > 0 ? +r.price.toFixed(cents(d, kind)) : lacks(d, kind)), means: `dollars for ${D[d].unit}, ${below(d)}` });
  col.push({ id: "ratio", head: `Against ${b.name}`, unit: "×", show: (v) => times(v === 1 ? 0 : Math.log2(v)), value: (r) => (r.node === null ? (r.a.n && d < 0 ? gap("na", `under ${FEW} drugs`) : lacks(d, kind)) : r.node === 0 ? 1 : 2 ** (d < 0 ? r.node : asTold(r.node, r.price, y, d, kind))), means: d < 0 ? `each drug’s price over the reference’s, then the median of those ratios, each drug counted once; ${alike() ? "on the same drugs for every hospital in its part of the page" : "on every drug the two share"}` : "the price over the reference’s price, both as shown" });
  if (d < 0) col.push({ id: "other", head: alike() ? "On every shared drug" : "On the same drugs", unit: "×", show: (v) => times(v === 1 ? 0 : Math.log2(v)), value: (r) => { const f = fair(r.o); return f.mid === null ? gap("na", f.n ? `under ${FEW} drugs` : "none shared") : f.mid === 0 ? 1 : 2 ** f.mid; }, means: alike() ? "the same ratio, for every drug the hospital and the reference both price; those drugs differ from row to row" : "the same ratio, for the drugs every hospital in its part of the page prices" }, { id: "n", head: alike() ? "Drugs compared" : "Shared drugs", unit: ["drug", "drugs"], value: (r) => r.a.n, means: "drugs priced by both hospitals" }, { id: "same", head: "Exactly the same", unit: ["drug", "drugs"], value: (r) => r.a.same, means: "the same figure to the cent, or to a tenth of a cent for a drug any hospital prices under a dollar" }, { id: "near", head: "Within 0.5%", unit: ["drug", "drugs"], record: true, value: (r) => r.a.near, means: "not the same figure, and no more than half a percent apart" });
  else col.push({ id: "diff", head: "Difference", unit: "$", decimals: 2, show: (v) => (v === 0 ? "same price" : `${v > 0 ? "+" : "−"}${fmt.usd(Math.abs(v), cents(d, kind))}`), value: (r) => (r.node === null || !(y > 0) ? lacks(d, kind) : gapOf(r.price, y, d, kind)), means: "the difference of the two prices as shown" }, { id: "plans", head: "Medians or rate rows", value: (r) => (!(r.price > 0) ? lacks(d, kind) : kind === "gross" || kind === "cash" ? gap("na", "one price") : r.o.g.has(d) ? `${many(r.o.n[kind][d], "plan-type median")}` : many(r.o.n[kind][d], "rate row")), record: true, means: "what the price is the median of" });
  return [...col, { id: "date", head: "File date", unit: "date", value: (r) => r.o.date }, { id: "type", head: "Type", value: (r) => TYPE[r.o.type] ?? "General", means: "as Medicare lists it; Penn Medicine Princeton Medical Center by its Medicare number, which is in the range for general hospitals" }, { id: "system", head: "Price file from", value: (r) => r.o.system }, { id: "filed", head: "Filed as", record: true, value: (r) => r.o.filed }, { id: "amount", head: "Amount a price buys", record: true, value: (r) => SOLD[r.o.unit], means: "how it is known that a price is for one billing unit and not a package" }];
}
const SOLD = { stated: "Stated in the file", per_unit: "Tested on the file’s prices", hand: "Checked by hand, December 23, 2026" };
const drugColumns = () => { const o = mateNow(), b = baseNow(); return [{ id: "name", head: "Drug", value: (r) => D[r.d].name }, { id: "x", head: o?.name ?? "", unit: "$", decimals: 2, show: (v, r) => usd(v, r.d, state.value.kind), value: (r) => +r.x.toFixed(cents(r.d, state.value.kind)) }, { id: "y", head: b.name, unit: "$", decimals: 2, show: (v, r) => usd(v, r.d, state.value.kind), value: (r) => +r.y.toFixed(cents(r.d, state.value.kind)) }, { id: "ratio", head: "Ratio", unit: "×", show: (v) => times(v === 1 ? 0 : Math.log2(v)), value: (r) => (r.l === 0 ? 1 : 2 ** asTold(r.l, r.x, r.y, r.d, state.value.kind)), means: "the first price over the second, both as shown" }, { id: "unit", head: "Amount", value: (r) => D[r.d].unit }, { id: "generic", head: "Generic name", record: true, value: (r) => D[r.d].generic || D[r.d].name }, { id: "code", head: "Billing code", record: true, value: (r) => D[r.d].id }, { id: "made", head: "Price is", record: true, value: (r) => made(o, r.d) || "one posted price" }]; };
const OUTC = [{ id: "name", head: "Hospital or site", value: (r) => r.name }, { id: "why", head: "Why not", value: (r) => WHY[r.why][0], width: 150 }, { id: "drugs", head: "Drugs in the data", unit: ["drug", "drugs"], value: (r) => r.drugs }, { id: "system", head: "Price file from", record: true, value: (r) => r.system || UNREPORTED }, { id: "reason", head: "Reason", record: true, value: (r) => WHY[r.why][1] }, { id: "date", head: "File date", unit: "date", record: true, value: (r) => r.date }];
/** Each rate row behind a price, beside the reference's rate where the plan is filed under the same name. */
function rates(r) {
  const d = pinned(), b = baseNow(), box = h("div", { class: "rates" }); if (d < 0) return null; const kind = state.value.kind, k = D[d].k;
  if (kind === "gross" || kind === "cash" || KINDS[kind].insurer) return null;
  plansOf(D[d].id).then((all) => {
    const mine0 = all.filter((x) => `facility:${x.ccn}` === r.o.id && (kind === "negotiated" || kind === x.line || (GROUPS.includes(kind) && x.line === { negotiated_other: "commercial_other", negotiated_medicare: "medicare", negotiated_medicaid: "medicaid" }[kind]))), theirs = new Map(all.filter((x) => `facility:${x.ccn}` === b.id).map((x) => [`${x.payer}|${x.plan}`, x.usd * k])), grouped = r.o.g.has(d), met_ = (x) => r.o !== b && theirs.has(`${x.payer}|${x.plan}`), mine = [...mine0.filter(met_), ...mine0.filter((x) => !met_(x))]; if (!mine.length) return;
    const met = r.o === b ? 0 : mine.filter((x) => theirs.has(`${x.payer}|${x.plan}`)).length;
    box.append(h("table", {}, h("caption", {}, grouped ? "Medians by type of plan" : `${many(mine.length, "rate row")}${met ? `, ${met} under the same name at ${b.name}` : ""}`), h("thead", {}, h("tr", {}, h("th", { scope: "col" }, grouped ? "Plans" : "Plan, as filed"), h("th", { scope: "col" }, r.o.name), r.o === b ? null : h("th", { scope: "col" }, b.name))), h("tbody", {}, mine.map((x) => { const t = theirs.get(`${x.payer}|${x.plan}`), name = grouped ? `${x.plan}, ${many(x.amounts, "posted amount")}` : x.payer === x.plan || x.plan.startsWith(x.payer) ? x.plan : `${x.payer}, ${x.plan}`; return h("tr", {}, h("th", { scope: "row" }, name), h("td", {}, usd(x.usd * k, d, kind)), r.o === b ? null : h("td", {}, t ? usd(t, d, kind) : "")); })))); dispatchEvent(new Event("resize"));
  }).catch(() => box.replaceChildren(h("p", {}, "Plan details could not be loaded. Reopen this record to try again."))); return box;
}
const apart = (x, y, d) => fmt.usd(Math.abs(gapOf(x, y, d, state.value.kind)), cents(d, state.value.kind));
const T = {}, name = { hospitals: "Hospitals", drugs: "Shared drugs", out: "Not compared" };
let acts;
function makeTable(id, options) {
  const t = T[id] = table({ name: name[id], needs: 860, ...options });
  t.attachDownload(download);
  t.onopen = is => {
    if (is !== (state.value.list === id)) state.set({ list: is ? id : "" }, { replace: true });
  };
}
function tables() {
  makeTable("out", { things: ["hospital site", "hospital sites"], columns: OUTC, sort: ["why", "up"], search: (r) => [r.system, r.ccn], record: (r) => ({ ids: r.ccn ? [["Medicare number", r.ccn]] : [] }) }); sites();
}
let every = false;
/** The sites not compared: those of the health system on the page, or all of them. */
function sites() { const s = every ? "" : system(); T.out.set({ rows: s ? OUT.filter((r) => r.system === s) : OUT, total: OUT.length, only: s ? { says: s, clear: () => { every = true; sites(); } } : null }); }
let shape = "";
/** The columns follow the question, so a list is made again when the question changes, and keeps its place on the page. */
function feed(p = plan()) {
  const d = pinned(), b = baseNow(), o = mateNow(), next = `${d}|${b.id}|${o?.id}|${state.value.kind}|${alike()}|${alike() ? state.value.show : ""}`;
  if (next !== shape) {
    shape = next; const open = state.value.list; for (const id of ["hospitals", "drugs"]) { if (T[id]) { T[id].onopen = null; T[id].close(); T[id].el.remove(); } }
    makeTable("hospitals", { things: ["hospital", "hospitals"], columns: hospitalColumns(), sort: ["ratio", "down"], search: (r) => [r.o.name, r.o.ccn, r.o.system], where: (id) => rows[at.get(id).i].btn, onchoose: (id) => { if (id === b.id) return; state.set({ with: id ?? "", was: id ? state.value.was : "" }); }, onpoint: (id) => rows.forEach((r) => r.li.classList.toggle("at", r.o.id === id)),
      record: (r) => ({ ids: [["Medicare number", r.o.ccn], ...(d >= 0 ? [["Billing code", D[d].id]] : [])], facts: d >= 0 ? [["Setting", gap("unreported", "not in the data")]] : [], more: rates(r), links: [r.o.url && ["Price file", r.o.url], r.o.page && ["Hospital’s price page", r.o.page], ["Drug prices in the Data Commons", commons("?view=drug-prices")]].filter(Boolean) }) });
    if (o) { makeTable("drugs", { things: ["shared drug", "shared drugs"], columns: drugColumns(), sort: ["ratio", "down"], search: (r) => [D[r.d].id, D[r.d].brand, D[r.d].label, D[r.d].generic], onchoose: (id) => { state.set({ drug: id ?? "" }); }, onpoint: (id) => look(id ? drugOf(id) : pinned()) }); T.drugs.set({ rows: [...versus(o).l].map((l, i) => ({ l, d: i })).filter((x) => x.l === x.l).map((x) => ({ ...x, id: D[x.d].id, x: o.p[state.value.kind][x.d], y: b.p[state.value.kind][x.d] })), chosen: state.value.drug || null }); } else delete T.drugs;
    listProxy.now = null; if (open && T[open]) T[open].open(open === "out" ? outs : acts.list, { quiet: true });
  }
  const mine = p.filter((e) => e.in).map((e) => ({ id: e.o.id, ...e })); T.hospitals.set({ rows: mine, total: H.length, only: state.value.show ? { says: whichSays().replace(/, \d+$/, ""), clear: () => state.set({ show: "" }) } : null, chosen: o?.id ?? null }); every = false; sites();
}
/** The corner's List icon opens whichever list is there now. */
const listProxy = { get isOpen() { return !!T[state.value.list]?.isOpen; }, opener: null, toggle(by) { const x = T[state.value.list]; if (x?.isOpen) x.close(true); else openTable("hospitals", by); } };
function openTable(id, by) { const x = T[id]; if (!x) return; if (x.isOpen) return; x.open(by); }

/* ---------- source, download ---------- */
const DEFS = ["“Commercial +” includes commercial plans and other plans filed alongside them, including workers’ compensation, auto and embassy arrangements. We exclude rates for military, Veterans Affairs and other federal programs, self-pay, charity and Medigap. Pooled negotiated rates combine Commercial +, Medicare, Medicaid and rows with no confirmed plan type. For drugs with named plans, we take the median of the rate rows. Each row holds one payer and plan’s median. For grouped filings, we take the median of the available group medians. The commercial and other group then includes plans whose type is unstated. An insurer filter requires a supported product, an unambiguous mapping or a known product without a public enrollment group, and at least 20 drugs at each of three hospitals. Penn Princeton is outside the nine counties.", "Exactly the same: the same figure as shown, to the cent, or to a tenth of a cent for a drug any hospital prices under a dollar. Within 0.5%: nearly the same.", `For each group we compare only drugs priced by the reference and by every hospital in that part of the page that shares ${FEW} or more drugs with it. Every shared drug: all that a hospital and the reference both price, a different set for each hospital, so those medians do not rank prices.`, `A median is given for ${FEW} or more shared drugs.`];
const month = (t) => new Date(`${t}T00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
/** The first and last month of the price files. */
const span = (of = H) => { const all = of.map((o) => o.date).filter(Boolean).sort(); return `${month(all[0])} to ${month(all.at(-1))}`; };
/** The answer in full, for the choice on the page: what it is, of what, where, when, what is left out and who published it. */
function cite(p = plan()) {
  const d = pinned(), b = baseNow(), o = mateNow(), kind = state.value.kind, k = KINDS[kind], c = tally(p, b), n = p.filter((x) => x.in).length - 1, same = alike() && d < 0, one = `posted ${k.one}`, y = d < 0 ? NaN : b.p[kind]?.[d], drug = d < 0 ? "" : `${D[d].name}, ${D[d].unit} (billing code ${D[d].id})`, plain = kind === "gross" || kind === "cash";
  const x = (e) => (d < 0 ? times(e.node) : times(asTold(e.node, e.price, y, d, kind))).replace("×", " times"), files = (...v) => (v.length === 1 ? `Its price file is dated ${day(v[0])}.` : v[0].date === v[1].date ? `Both price files are dated ${day(v[0])}.` : `The price files are dated ${day(v[0])} and ${day(v[1])}.`), out = [];
  const lead = (v) => v.replace(/^./, (z) => z.toUpperCase()), spread = () => [[c.hi, "higher"], [c.eq, "the same"], [c.near, "within 0.5%"], [c.lo, "lower"], [c.few, `with under ${FEW} shared drugs`], [c.none, "with no price"]].filter((z) => z[0]).map((z) => z.join(" ")).join(", "), among = `${many(n, "other Philadelphia-area hospital")}${state.value.show ? ` shown (${whichSays().replace(/, \d+$/, "")})` : ""} compared`;
  const the = (h_) => h_.full.replace(/^Hospital of/, "the Hospital of"), e = o && p[o.i];
  if (none(d)) out.push(lead(`${the(b)} has no ${one}${d < 0 ? "" : ` for ${drug}`} in the data.`));
  else if (o && e.node === null) out.push(lead(d < 0 ? `${the(o)} and ${the(b)} share ${e.a.n ? many(e.a.n, "drug") : "no drugs"} with a ${one}, ${e.a.n ? `under the ${FEW} a median needs` : "so they cannot be compared"}.` : `${the(o)} has no ${one} for ${drug} in the data; ${the(b)} posts ${usd(y, d, kind)}.`), files(o, b));
  else if (o && d < 0) { const three = kind === "negotiated" ? lanes(-1).filter((v) => v.node !== null).map((v) => `${KINDS[v.k].lane.replace("Comm", "comm")} ${times(v.node).replace("×", " times")}`) : []; out.push(`For the median of ${many(e.a.n, "drug")} ${same ? "that the reporting hospitals in this group and the reference all price" : "both price"}, the ${one} at ${the(o)} was ${e.node === 0 ? "the same as" : x(e)} that at ${the(b)}${three.length > 1 ? ` (by type of plan: ${three.join(", ")})` : ""}.`, files(o, b)); }
  else if (o) { const how = plain ? "" : basis(o, d) === basis(b, d) ? `, each the median of ${basis(o, d)}` : `, medians of ${basis(o, d)} and ${basis(b, d)}`; out.push(`The ${one} for ${drug} was ${usd(e.price, d, kind)} at ${the(o)} and ${usd(y, d, kind)} at ${the(b)}${how}: ${e.node === 0 ? "the same price" : `${apart(e.price, y, d)} ${e.node > 0 ? "more" : "less"}, or ${x(e)}`}.`, files(o, b)); }
  else if (same) {
    out.push(`Against ${the(b)}, by median ${one} ratio on each group’s shared drugs.`);
    for (const special of [false, true]) {
      const mine = p.filter(z => z.in && z.o.special === special);
      if (mine.some(z => z.o !== b)) out.push(`${special ? "Children’s and cancer hospitals" : "General hospitals"} · ${groupSummary(mine, b, common(special, b).size)}.`);
    }
    out.push(`A median requires ${FEW} shared drugs. Price files are dated ${span(p.filter(z => z.in).map(z => z.o))}.`);
  }
  else if (d < 0) out.push(`Of ${among} with ${the(b)}, by the ${one} for the median drug each shares with it, a different set for each hospital: ${spread()}.`, `Price files are dated ${span(p.filter((z) => z.in).map((z) => z.o))}.`);
  else out.push(`The ${one} for ${drug} was ${usd(y, d, kind)} at ${the(b)}${plain ? "" : `, the median of ${basis(b, d)}`}. Of ${among} with it: ${spread()}.`, `Price files are dated ${span(p.filter((z) => z.in).map((z) => z.o))}.`);
  if (!plain && !/insurer/.test(k.sub) && !none(d)) out.push(d < 0 ? `Each price is the ${k.sub.replace("posted, ", "")}.` : ""); const hand = [...new Set(o ? [o, b] : p.filter((z) => z.in).map((z) => z.o))].filter((z) => z.hand); if (hand.length) out.push(`${hand.length > 2 ? `${hand.length} of the files do` : `The price file${hand.length > 1 ? "s" : ""} of ${hand.map(the).join(" and ")} do${hand.length > 1 ? "" : "es"}`} not state what amount a price buys; it was checked by hand.`); out.push(`These are posted prices, not patients’ bills; ${many(OUT.length, "hospital site")} ${OUT.length === 1 ? "is" : "are"} not compared.`, "Source: hospitals’ standard-charge files, from the Valley Desk Data Commons, December 24, 2026.");
  return out.filter(Boolean).join(" ");
}
let heard = null, later = 0; /** What a choice changed, spoken: the first sentence to cite. */
function cited(p) { const t = cite(p).split(/(?<=\.) (?=[A-Z])/)[0]; if (heard !== null && t !== heard) { clearTimeout(later); later = setTimeout(() => announce(t), 500); } heard = t; }
const source = () => ({ cite: cite(),
  from: [`Hospitals’ own standard-charge files, dated ${span()}.`, [link("Drug prices in the Data Commons", commons("?view=drug-prices"))], [link("Medicare drug price files", "https://www.cms.gov/medicare/payment/part-b-drugs/asp-pricing-files"), ", also the source of drug names"]],
  counted: ["Prices the hospitals post, not a patient’s bill and not amounts paid.", DEFS[0], DEFS[1], DEFS[2]] });
function download() {
  const id = T[state.value.list]?.isOpen ? state.value.list : "hospitals", d = pinned(), b = baseNow(), o = mateNow(), all = H.map((x) => x.date).filter(Boolean).sort(), t = T[id], src = ["Hospitals’ standard-charge files, as held in the Valley Desk Data Commons", commons("?view=drug-prices")];
  const base = { shown: t.says, dates: `Price files dated ${figure(all[0], "date")} to ${figure(all.at(-1), "date")}`, source: src, choices: { Reference: `${b.full}, file dated ${day(b)}`, "Kind of price": kindSays(), Drug: d < 0 ? (alike() ? "The same drugs for every hospital in its part of the page" : "Every drug each hospital shares with the reference") : `${D[d].name}, ${D[d].unit}, billing code ${D[d].id}`, Hospitals: whichSays(), ...(o ? { "Compared with the reference": o.full } : {}), Address: location.href } };
  if (id === "out") return save({ ...base, file: "drug-prices-not-compared", what: "Hospital sites not compared, and why", columns: [...OUTC, { id: "ccn", head: "Medicare number", value: (r) => r.ccn }], rows: t.rows });
  if (id === "drugs") return save({ ...base, file: `drug-prices-${o.ccn}-against-${b.ccn}`, what: `Drugs priced by both ${o.full} and ${b.full}`, definitions: DEFS, columns: drugColumns(), rows: t.rows });
  save({ ...base, file: `drug-prices-against-${b.ccn}`, what: `${dw.textContent} against ${b.full}`, definitions: DEFS, columns: [...hospitalColumns(), { id: "ccn", head: "Medicare number", value: (r) => r.o.ccn }, { id: "url", head: "Price file", value: (r) => r.o.url }], rows: t.rows });
}

/* ---------- start ---------- */
const missing = v => v.kind.startsWith("plan-") && !Object.hasOwn(KINDS, v.kind);
async function start() {
  await load();
  if (missing(state.value)) return unavailableSelection(
    "An insurer comparison requires a clear coverage type and at least 20 drugs at each of three hospitals. The requested group is unavailable in this review.",
    "See pooled negotiated rates for this selection", { kind: "negotiated" },
  );
  mend(state, right); await need(state.value.kind); acts = corner({ reset: () => state.reset(), source, download, list: listProxy }); stage.append(head, body, acts.el); app.append(stage, probe); tables();
  rows = H.map((o) => {
    const btn = h("button", { type: "button", class: "name", onclick: () => (stage.classList.contains("choosing") ? (choosing(false), hangFrom(o)) : compare(o)) }, o.name), v = h("span", { class: "v" }), alike = h("span", { class: "alike" }), n = h("span", { class: "n" }), price = h("span", { class: "sr-only" });
    const parts = GROUPS.map((k) => ({ k, node: null, v: h("span", { class: "v" }), n: h("span", { class: "n" }) })), box = h("div", { class: "lanes" }, parts.map((x) => h("p", {}, h("span", { class: "of" }, KINDS[x.k].lane), " ", x.n, " ", x.v))), li = h("li", { "data-ccn": o.ccn }, h("div", { class: "main" }, btn, " ", price, " ", n, " ", v, " ", alike), box), band = s("rect", { class: "band" }); under.prepend(band); list.append(li); const usd_ = s("text", { "data-usd": o.ccn }); money.append(usd_);
    return { o, li, btn, v, alike, n, price, box, band, wing: wing(), lanes: parts.map((x) => ({ ...x, wing: wing() })), usd: usd_, y: 0, vis: 0, open: 0, node: 0, same: 1, less: 0, more: 0, from: NONE(), to: NONE() };
  });
  note.append(`Philadelphia area, ${span()}`); await Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`))); /* every weight, or a title measured too early has the widths of another face */ measure(); G.p = 0; words(-1);
  const snap = () => { drag?.end(); measure(); jobs.clear(); now.off = now.bob = now.v = 0; go(0); };
  // The one arrival: every price starts on the line, then falls to its own side.
  const p = plan(); rows.forEach((r, i) => { r.to = p[i].a.l; r.from = p[i].a.l.map((x) => (x === x ? 0 : NaN)); r.node = p[i].node === null ? null : 0; }); now.tick = 0; onSettled = null;
  let begun = false; const begin = () => { if (!begun) { begun = true; ready(); } }; onSettled = begin; setTimeout(begin, 1500); go(document.hidden ? 0 : 760); rows.forEach((r, i) => { r.vis = p[i].in ? 1 : 0; }); if (still.matches || document.hidden) begin(); if (stage.clientWidth !== G.w) snap();
  state.subscribe(async (v, changed) => { if (!changed && missing(v)) return location.reload(); if (changed?.length === 1 && changed[0] === "list") { acts.changed(!state.isDefault()); return; } closeSheet(); choosing(false); key = null; cursor.setAttribute("hidden", ""); if (!changed) { await need(state.value.kind); for (const [id, t] of Object.entries(T)) if (t.isOpen && state.value.list !== id) t.close(); } go(); if (!changed && state.value.list && !T[state.value.list]?.isOpen) T[state.value.list]?.open(acts.list, { quiet: true }); });
  let w0 = stage.clientWidth, h0 = innerHeight; const size = () => { if (stage.clientWidth !== w0 || (innerHeight !== h0 && !G.phone)) { w0 = stage.clientWidth; h0 = innerHeight; closeSheet(); snap(); } }; new ResizeObserver(size).observe(stage); addEventListener("resize", size);
  const recolor = () => { INK = { lo: inkOf("--viz-1"), hi: inkOf("--viz-2"), eq: inkOf("--text") }; dirty = true; paint(); }; matchMedia("(prefers-color-scheme: dark)").addEventListener("change", recolor); new MutationObserver(recolor).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
try { await start(); } catch (e) { fail(e); }
