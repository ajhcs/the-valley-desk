// One hospital, one return a year. A closed return is two sheets folded together: the shorter in front, and what the taller shows above it is the surplus or the shortfall.
// Opened, the front sheet turns over its edge and the two lie side by side at one height.
import { get, mount, bleed, faces, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, link, mend, openSheet, closeSheet, wordSign } from "../shared/corner.js";
import { key } from "../shared/evidence.js";
import { VIEWS, sideOf, gather, brief, full, amount as fig, agree, ended, period, span as spanOf, lastDay, dated, flags, change, share, owed, dollars, more as moreBy, BORROWED } from "./returns.js";
import { returnList, saveReturns } from "./list.js";
import { put, sweep, clear, tidy } from "./marks.js";

const { host, app, near } = mount("finances"), FILERS = JSON.parse(host.dataset.filers), HOME = FILERS[0][0], still = matchMedia("(prefers-reduced-motion: reduce)"), coarse = matchMedia("(pointer: coarse)");
const state = createState("finances", { filer: HOME, view: "money", year: "", part: "", line: "", against: "", per: "", list: false });
const mix = (a, b, t) => a + (b - a) * t, seg = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a))), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), sum = (l) => l.reduce((n, x) => n + x, 0);
/** --m-ease */
const ease = (t) => { let a = 0, b = 1; for (let i = 0; i < 20; i++) { const m = (a + b) / 2; if (3 * (1 - m) ** 2 * m * .3 + 3 * (1 - m) * m * m * .1 + m ** 3 < t) a = m; else b = m; } const m = (a + b) / 2; return 3 * (1 - m) * m * m + m ** 3; };
const ruler = document.createElement("canvas").getContext("2d"), wide = (t, px, w = 400) => { ruler.font = `${w} ${px}px "Desk Plex"`; return ruler.measureText(t).width; };

let cur, S, M, G, raf = 0, held = null;
/** Who filed. Where a hospital has been on more than one filer's returns, the name is a word to change. */
const filerWord = FILERS.length > 1 ? h("button", { type: "button", class: "k-word", "data-act": "filer", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => filers_() }) : h("b");
const svg = s("svg", { class: "sheets", role: "group", "aria-label": "Returns" });
const back = s("g"), marks = s("g", { "aria-hidden": "true" }), resting = s("g"), moving = s("g"), floor = s("g"), words = s("g", { "aria-hidden": "true" }), years = s("g", { "aria-hidden": "true" }), touch = s("g"), grip = s("g");
svg.append(s("defs", {}, hatch("loss", "var(--viz-2)", 6, .8), hatch("undivided", "var(--field)", 7, 1), hatch("belowA", "var(--viz-1)", 5, .8, 90), hatch("belowB", "var(--viz-2)", 5, .8, 90)), back, marks, years, words, touch, grip);
function hatch(id, color, step, w, turn = 45) { return s("pattern", { id, width: step, height: step, patternUnits: "userSpaceOnUse", patternTransform: `rotate(${turn})` }, s("path", { d: `M0 0V${step}`, stroke: color, "stroke-width": w * 2 })); }
const doors = Object.fromEntries(Object.entries(VIEWS).map(([id, V]) => { const pic = s("svg", { class: "mini", "aria-hidden": "true" }); return [id, { pic, button: h("button", { type: "button", "data-subject": id, onclick: () => { if (cur.view !== id) state.set({ view: id, part: "", line: "", per: "" }); } }, h("span", { class: "says" }, h("span", { class: "name", "data-t": V.name }, V.name), h("span", { class: "when" }, V.when)), pic) }]; })), subjects = h("div", { class: "subjects", role: "group", "aria-label": "Sheets" }, Object.values(doors).map((d) => d.button));
const yearWord = h("button", { type: "button", class: "k-word", "data-act": "years", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => years_() }), filed = h("p", { class: "filed" }), covers = h("p", { class: "covers" });
const tally = h("div", { class: "tally" }), began_ = h("p", { class: "began", hidden: true }), compare = h("button", { type: "button", class: "ev-act", "data-act": "changes", onclick: () => state.set({ against: cur.on ? "" : "before" }) }), dollars_ = h("button", { type: "button", class: "ev-act", "data-act": "dollars", onclick: () => per() }, "Show dollars"), detail = h("span", { class: "detail" }), says = h("div", { class: "says-it" }, tally, began_, h("p", { class: "acts" }, compare, dollars_, detail));
says.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b?.dataset.act === "against") against(b); else if (b?.dataset.act === "first") pick(cur.hosp.first[cur.view]); else if (b?.dataset.act === "per") per(); });
const per = () => { state.set({ per: cur.per ? "" : "100", part: "", line: "" }); (cur.per ? dollars_ : says.querySelector("[data-act=per]"))?.focus({ preventScroll: true, focusVisible: false }); };
const head = h("header", { class: "head" }, h("div", { class: "id" }, filed, covers), says, subjects);
const mark = (d) => s("svg", { width: 16, height: 16, viewBox: "0 0 16 16" }, d.map(([c, p]) => s("path", { class: c, d: p }))), markOf = { up: () => mark([["up", "M1 2H15V14H1Z"]]), down: () => mark([["edge", "M1.5 2.5H14.5V13.5H1.5Z"], ["lack", "M2 7L6.5 2.5M2 12L11.5 2.5M5 13.5L14.5 4M10 13.5L14.5 9"]]), both: () => mark([["paper", "M1.5 2.5H14.5V13.5H1.5Z"]]), below: (s) => mark([[`in${s}`, "M1 2H15V14H1Z"], [`rule${s}`, "M1 4H15M1 8H15M1 12H15"]]), level: () => mark([["level", "M0 8H16"]]), reopen: () => mark([["reopen", "M6 1H10V15H6Z"]]) };
const legend = key({ items: [] });
const table = returnList({ onchoose: (id) => { const r = cur.hosp.list.find((n) => n.key === id); if (r && r !== cur.r) pick(r); }, onpoint: (id) => { over = id; if (!raf && !held) paint(S); }, where: (id) => svg.querySelector(`.year[data-year="${CSS.escape(String(id))}"]`), ref: (r) => refOf(r), onroom: () => {} });
const acts = corner({ at: "finances", reset: () => state.reset(), source: () => source(), download: () => saveReturns(cur, table), list: table });
table.onopen = (is) => state.set({ list: is }, { replace: true });

marks.append(resting, moving, floor);

/* ---------- where things stand ---------- */
function measure() {
  const { width: iw, left } = bleed(app), high = clamp(innerHeight, 560, 940), strip = iw < 960, tiny = iw < 700;
  app.style.setProperty("--left", `${left}px`); app.toggleAttribute("data-strip", strip); app.toggleAttribute("data-mid", !strip && iw - 2 * left < 1130); const short = !strip && high < 760; app.toggleAttribute("data-short", short); app.toggleAttribute("data-low", strip && iw >= 700 && high < 760); app.toggleAttribute("data-narrow", iw < 700);
  const foot = head.offsetTop + head.offsetHeight, fit = strip && !tiny && high < 900, strip_ = fit ? 64 : 92, gap_ = (fit ? 54 : 100) + 22 * (cur.on ? 1 : 0), /* with the list beside it the row of years stays in the window: the open pair gives up the height */ under_ = (strip ? 150 : short ? 106 : 116) + legend.el.offsetHeight + (cur.on ? 10 : 0), more = cur.on ? 1 : 0, beside = cur.r[cur.view], longest = Math.min(12, Math.max(...cur.hosp.list.flatMap((r) => [...r[cur.view].A, ...r[cur.view].B].map((p) => p.lines.length)))), names_ = beside[beside.a >= beside.b ? "B" : "A"].filter((p) => p.v).length, sunk = Math.max(0, ...[cur.r[cur.view]].flatMap((x) => [x.A, x.B].map((l) => -sum(l.map((p) => Math.min(0, p.v))) / Math.max(x.a, x.b)))), wants = fit ? foot + 34 + clamp(high - foot - 34 - gap_ - strip_ - 46, Math.max(228 + 80 * more, cur.part ? 50 + 17 * longest : 0), 306) + gap_ + strip_ + under_ : strip ? Math.max(high, foot + 34 + (tiny ? Math.max(340 + 152 * more, 70 + 31 * longest) : 340 + 132 * more) + 82 + 92 + under_) : Math.max(high, foot + under_ + Math.max((short ? 285 : 324) + more * (sunk ? 180 : 80), 196 + names_ * (more ? 58 : 28))), H = wants < high + 14 ? high : Math.ceil(wants), inset = strip || left > 90 ? 0 : 58, /* never a page that scrolls by a few pixels */ W = iw - left * 2 - inset; // the dollar marks hang in the margin where it is wide enough
  G = { iw, H, strip, tiny, edge: left, L: left + inset, W, foot, slim: tiny ? 14 : 38, pitch: coarse.matches ? 36 : tiny ? 32 : 25 };
  if (strip) { G.OW = Math.min(W, tiny ? 520 : 620); G.cw = Math.round(G.OW * .215); G.f = tiny ? 13 : 16; G.num = tiny ? 22 : 38; G.word = tiny ? 16 : 22; G.ground = H - under_; G.stripH = strip_; G.bottom = G.ground - strip_ - gap_; G.top = foot + (tiny || fit ? 34 : 50); G.fit = fit; G.pad = tiny ? 9 : 14; }
  else { G.OW = W > 940 ? 620 : 564; G.cw = W > 940 ? 132 : 102; G.f = 16; G.num = 38; G.word = 22; G.bottom = H - under_; G.top = foot + (short ? 40 : 50) + (cur.tell === 1 ? 44 : 0); G.pad = 14; }
  const y0 = app.getBoundingClientRect().top, x0 = app.getBoundingClientRect().left; G.heads = [...head.querySelectorAll(".tally, .began, .acts, .subjects button, .covers")].map((n) => n.getBoundingClientRect()).map((b) => ({ left: b.left - x0, right: b.right - x0, bottom: b.bottom - y0 })); // what the words over the row must keep clear of
  G.ox = strip ? left + (W - G.OW) / 2 : null; G.gutter = (G.OW - 4) / 2 - G.cw - G.pad;
  Object.assign(app.style, { height: `${H}px` }); svg.setAttribute("width", iw); svg.setAttribute("height", H); svg.setAttribute("viewBox", `0 0 ${iw} ${H}`);
}
const round = (v) => (v >= 1e9 ? `$${+(v / 1e9).toFixed(1)}B` : `$${+(v / 1e6).toFixed(0)}M`);
/** Dollar marks up to the top of the drawing, never more than a third of it without one. */
const ticksFor = (hi, N, says = round) => { const p = 10 ** Math.floor(Math.log10(hi / 2)), step = [1, 2, 5, 10].map((m) => m * p).find((x) => hi / x < 6.4), out = [{ id: "$0", at: 0, op: 1 }]; for (let v = step; v <= hi * 1.02; v += step) out.push({ id: says(v), at: v / N, op: 1 }); return out; };

/** With what is owed set against each $100 owned, every sheet of assets is $100 high. */
const per100 = (r) => (r.balance.a > 0 ? 100 / r.balance.a : 0);
/** One picture at rest: every return with how far it is open. Amounts are shares of the drawing's height, so one scale can pass into another and nothing leaves the drawing on the way. */
function scene(hosp, view, open, part, d = 1, on = cur.on, sub = cur.line) {
  const V = VIEWS[view], at = typeof open === "function" ? open : (r) => (r === open ? 1 : 0), amounts = (l) => [0, 1, 2, 3].map((i) => l[i]?.v ?? 0), on100 = view === "balance" && !part && cur.per, by = (r) => (on100 ? per100(r) : 1); let hi = 1, lo = 0;
  for (const r of hosp.list) { const x = r[view], k = by(r); hi = Math.max(hi, x.a * k, x.b * k); if (!on100) lo += at(r) * Math.max(...[x.A, x.B].map((l) => -sum(l.map((p) => Math.min(0, p.v))))); } // the ground stands higher only by what the open return has below it
  const N = hi + lo, items = new Map();
  for (const r of hosp.list) {
    const hole = hosp.missing.find((m) => m.before === r); if (hole) items.set(`none${hole.year}`, { w: hole.months / 12, o: 0, a: 0, b: 0, A: [0, 0, 0, 0], B: [0, 0, 0, 0], gap: hole });
    const x = r[view], K = N / by(r), of = (l) => l.map((v) => v / K); if (on100) { const n = x.wholeB ? x.b : clamp(sum(x.B.filter((p) => BORROWED.includes(p.id)).map((p) => p.v)), 0, Math.max(0, x.b)); items.set(r.key, { w: r.months / 12, o: at(r), a: x.a / K, b: x.b / K, A: [x.a / K, 0, 0, 0], B: [n / K, 0, (x.b - n) / K, 0], r }); continue; } // $100 in one piece, and what is owed in two
    items.set(r.key, { w: r.months / 12, o: at(r), a: x.a / K, b: x.b / K, A: x.wholeA ? [x.a / K, 0, 0, 0] : of(amounts(x.A)), B: x.wholeB ? [x.b / K, 0, 0, 0] : of(amounts(x.B)), r });
  }
  return { items, lo: lo / N, D: G.bottom - G.top, d, read: part ? { [part]: 1 } : {}, ticks: on100 ? ticksFor(hi, N, (v) => `$${v}`) : ticksFor(hi, N), on100, tint: on100 ? 1 : 0, dx: 0, view, ein: hosp.ein, V, N, vs: on ? 1 : 0, sub: part === cur.part ? sub : "", subbed: 1 };
}
const byYear = (a, b) => a.replace("none", "").localeCompare(b.replace("none", ""));
/** Which sheet becomes which. Within a hospital a year is a year; between two hospitals the open sheets are one pair, and the others meet by year. */
function pairs(X, Y) {
  const xs = [...X.items.keys()], ys = [...Y.items.keys()]; if (X.ein === Y.ein) return ys.map((k) => [k, k, k]);
  const ox = xs.findIndex((k) => X.items.get(k).o > .5), oy = ys.findIndex((k) => Y.items.get(k).o > .5), used = new Set(ys), out = [];
  const meet = (a, b) => { for (const k of [...new Set([...a, ...b])].sort(byYear)) out.push([b.includes(k) || !used.has(k) ? k : `${k}~`, a.includes(k) ? k : null, b.includes(k) ? k : null]); };
  if (ox < 0 || oy < 0) meet(xs, ys); else { meet(xs.slice(0, ox), ys.slice(0, oy)); out.push([ys[oy], xs[ox], ys[oy]]); meet(xs.slice(ox + 1), ys.slice(oy + 1)); }
  return out;
}
function between(X, Y, t) {
  const items = new Map(), same = X.view === Y.view && X.ein === Y.ein && X.on100 === Y.on100, late = t > .45, each = (p, q) => p.map((v, i) => mix(v, q[i], t)), nil = [0, 0, 0, 0];
  for (const [id, kx, ky] of pairs(X, Y)) {
    const x = X.items.get(kx), y = Y.items.get(ky), gone = (n) => ({ ...n, w: 0, o: 0, a: 0, b: 0, A: nil, B: nil }), p = x ?? gone(y), z = y ?? gone(x); // with no partner it sinks into the ground where it stands
    items.set(id, { w: mix(p.w, z.w, t), o: mix(p.o, z.o, t), a: mix(p.a, z.a, t), b: mix(p.b, z.b, t), A: each(p.A, z.A), B: each(p.B, z.B), r: (late ? z : p).r ?? p.r ?? z.r, gap: z.gap && (p.gap || late) ? z.gap : p.gap && !late ? p.gap : undefined });
  }
  const read = {}; for (const k of new Set([...Object.keys(X.read), ...Object.keys(Y.read)])) { const v = mix(X.read[k] ?? 0, Y.read[k] ?? 0, t); if (v > .001) read[k] = v; }
  const ticks = same ? Y.ticks : [...X.ticks.map((n) => ({ ...n, id: `${n.id}~`, op: n.op * (1 - seg(t, 0, .22)) })), ...Y.ticks.map((n) => ({ ...n, op: seg(t, .7, 1) }))], src = late ? Y : X;
  return { items, lo: mix(X.lo, Y.lo, t), D: mix(X.D, Y.D, t), d: same ? mix(X.d, Y.d, t) : late ? Y.d * seg(t, .62, 1) : X.d * (1 - seg(t, 0, .18)), read, ticks, dx: mix(X.dx, Y.dx, t), on100: src.on100, tint: mix(X.tint, Y.tint, t), view: src.view, ein: src.ein, V: src.V, N: mix(X.N, Y.N, t), vs: mix(X.vs, Y.vs, t), sub: src.sub, subbed: X.sub === Y.sub ? 1 : late ? seg(t, .55, 1) : 1 - seg(t, 0, .4), far: same && X.far !== false && apart(X, Y) > 1 };
}
const openAt = (sc) => { let n = 0, best = 0, at = 0; for (const i of sc.items.values()) { if (i.o > best) { best = i.o; at = n; } if (i.r) n++; } return at; }, apart = (X, Y) => Math.abs(openAt(X) - openAt(Y));

/* ---------- drawing ---------- */
const f1 = (v) => Math.round(v * 10) / 10;
/** A sheet standing on its edge xh and reaching to xo; k swings the outer edge toward the reader while it turns. */
function quad(xh, xo, y1, y2, mid, k) { const p = (y) => f1(mid + (y - mid) * (1 + k)); return `M${f1(xh)} ${f1(y1)}L${f1(xo)} ${p(y1)}V${p(y2)}L${f1(xh)} ${f1(y2)}Z`; }
/** The turned corner. */
function ear(to, id, x1, x2, y, show = 1, tall = 99) {
  const w = Math.abs(x2 - x1), k = Math.min(14, w * .32, tall * .8), r = Math.max(x1, x2); if (show < .02 || k < 2.5) return;
  put(to, `${id}:e`, "path", { class: "bg", d: `M${f1(r - k - .7)} ${f1(y - 1.5)}H${f1(r + 1.5)}V${f1(y + k + .7)}Z`, opacity: f1(show) });
  put(to, `${id}:f`, "path", { class: "flap", d: `M${f1(r - k)} ${f1(y)}V${f1(y + k)}H${f1(r)}Z`, opacity: f1(show) });
  // A corner lies over its own sheet, whatever part of the sheet was made after it, and under the ruled place that stands on it.
  const l = [...to.children].filter((n) => !/:[ef]$/.test(n.dataset.m)), turned = [...to.children].filter((n) => /:[ef]$/.test(n.dataset.m)); let above = null; for (const n of l.reverse()) { if (!/:[ho]$/.test(n.dataset.m)) break; above = n; }
  if (turned.at(-1).nextElementSibling !== above || turned[0].nextElementSibling !== turned[1]) for (const n of turned) to.insertBefore(n, above);
}
/** Money that never came in: an empty place at its true height, ruled in rust. The ruling belongs to the sheet and travels with it. */
function lack(to, id, x1, x2, yb, yt, mid, k, op) {
  const l = Math.min(x1, x2), w = Math.abs(x2 - x1), h = yb - yt, step = mix(4, 7, seg(w, 24, 100)); let d = "";
  if (w > 3 && h > 2) for (let c = step * .6; c < w + h; c += step) d += `M${f1(l + Math.max(0, c - h))} ${f1(yb - Math.min(c, h))}L${f1(l + Math.min(c, w))} ${f1(yb - Math.max(0, c - w))}`;
  const ruled = [put(to, `${id}:h`, "path", { class: "lack", d, opacity: op }), put(to, `${id}:o`, "path", { class: "edge", d: quad(x1, x2, yb, yt, mid, k), opacity: op })]; if (to.lastElementChild !== ruled[1]) to.append(...ruled); // over the corner it stands on
}
const weight = (sc, side) => sum(Object.entries(sc.read).filter(([k]) => sideOf(sc.view, k) === side).map(([, v]) => v));
function layout(sc) {
  const pq = sc.D, base = G.bottom - sc.lo * pq, items = [...sc.items], wA = weight(sc, "A"), wB = weight(sc, "B"), wG = weight(sc, "gap"); let x = G.L;
  const so = sum(items.map(([, i]) => i.o)), sw = sum(items.map(([, i]) => i.w * (1 - i.o))), u = G.strip ? G.W / sum(items.map(([, i]) => i.w)) : (G.W - G.OW * so) / sw, g = u > 30 ? 3 : u > 17 ? 2 : 1.4, off = G.OW / 2 - 2 - G.slim - (G.strip ? 0 : 16);
  // The gap opens on the side it is on: beside the revenue sheet when that is the shorter, beside the expenses when that is.
  const spread = (i, ox) => { const y = i.r?.[sc.view], up = !y || y.a >= y.b, a = clamp(wA + (up ? 0 : wG), 0, 1), b = clamp(wB + (up ? wG : 0), 0, 1); return { ox, ra: a, rb: b, seam: ox + G.OW / 2 + off * (a - b), wA: mix(G.cw, G.slim, b), wB: mix(G.cw, G.slim, a) }; };
  // Sheets that hand over to a neighbor fold and unfold over one place; in a long jump each keeps to its own.
  let shared = null; if (!G.strip && !sc.far && so > .5) { let z = x, m = 0; for (const [, i] of items) { const slot = i.w * (1 - i.o) * u + i.o * G.OW; m += i.o * (z + (slot - G.OW) / 2); z += slot; } shared = m / so; }
  const out = new Map(); for (const [k, i] of items) {
    const slot = G.strip ? i.w * u : i.w * (1 - i.o) * u + i.o * G.OW, wc = Math.max(.1, i.w * u - 2 * g), cq = G.strip ? G.stripH : pq, cb = G.strip ? G.ground - sc.lo * G.stripH : base;
    out.set(k, { ...i, k, x, slot, wc, cx: x + (slot - wc) / 2, q: cq, base: cb, cb, ...spread(i, G.strip ? G.ox : shared !== null && i.o > .001 ? shared : x + (slot - G.OW) / 2) }); x += slot;
  }
  const list = [...out.values()], top = list.filter((i) => i.r).reduce((p, n) => (n.o > p.o ? n : p)), n = so || 1, avg = (f) => sum(list.map((i) => i.o * f(i))) / n, five = (s) => [0, 1, 2, 3].map((j) => sum(list.map((i) => i.o * i[s][j]))), rA = avg((i) => i.ra), rB = avg((i) => i.rb);
  // The pages the words belong to. On a phone they stay on their line and change their heights; on a desktop they are the sheet that is most open.
  let page = top; if (G.strip) page = { ...top, k: "page", o: so, a: sum(list.map((i) => i.o * i.a)), b: sum(list.map((i) => i.o * i.b)), A: five("A"), B: five("B"), seam: avg((i) => i.seam), wA: avg((i) => i.wA), wB: avg((i) => i.wB), q: pq, base }; else if (held || glide) page = { ...top, o: 1, a: avg((i) => i.a), b: avg((i) => i.b), ox: avg((i) => i.ox), seam: avg((i) => i.seam) };
  return { out, list, top, page, base, pq, u, rA, rB, rr: clamp(wA + wB + wG, 0, 1), rp: clamp(wA + wB, 0, 1), ground: G.strip ? G.ground - sc.lo * G.stripH : base, slotAt: avg((i) => i.x + i.slot / 2), seamAt: avg((i) => i.seam + i.rb * (2 + i.wB / 2) - i.ra * (2 + i.wA / 2)) };
}
/** One return as a pile: the back sheet, then the front sheet, which turns over its edge as the return opens. */
function drawItem(sc, L, i) {
  const { k, q, base } = i, o = G.strip && k !== "page" ? 0 : i.o, a = i.a * q, b = i.b * q, lo = Math.min(a, b), hi = Math.max(a, b), up = i.a >= i.b, dir = up ? 1 : -1, id = `i${k}`, yl = base - lo, yh = Math.min(base - hi, yl - (hi > lo && hi > 1 ? 1.5 : 0)), mid = base - hi / 2;
  if (i.gap || i.w < .001 || (hi < .3 && lo > -.3)) return; const under = lo < -.3; // a total below zero hangs under the ground
  const pile = put(resting, id, "g", {}), gK = put(pile, `${id}1`, "g", {}), gF = put(pile, `${id}2`, "g", {}), home = o > .001 ? moving : resting; if (pile.parentNode !== home) home.append(pile);
  const shown = G.strip && k !== "page" ? 1 - clamp(i.o, 0, 1) : 1; if (shown < 1) { put(pile, `${id}:g`, "path", { class: "ghost", opacity: f1(1 - shown), d: `M${f1(i.cx)} ${f1(base)}V${f1(yh)}H${f1(i.cx + i.wc)}V${f1(base)}M${f1(i.cx)} ${f1(yl)}H${f1(i.cx + i.wc)}` }); put(pile, `${id}1`, "g", { opacity: f1(shown * 10) / 10 }); put(pile, `${id}2`, "g", { opacity: f1(shown * 10) / 10 }); } else for (const n of [gK, gF]) n.removeAttribute("opacity");
  // The hinge is the edge the front sheet turns over: on the right when expenses are in front, on the left when revenue is.
  const t = clamp(o, 0, 1), hinge = mix(up ? i.cx + i.wc : i.cx, i.seam - dir * 2, t), wK = mix(i.wc, up ? i.wA : i.wB, t), wF = mix(i.wc, up ? i.wB : i.wA, t), c = Math.cos(Math.PI * t), swing = Math.sin(Math.PI * t) * .07;
  const kx = hinge - dir * wK, fh = hinge + (c < 0 ? -dir * 4 * c : 0), fx = fh - dir * wF * c, K = up ? "A" : "B", F = up ? "B" : "A", yK = base - (up ? a : b), quiet = L.rp * (1 - t);
  if (t > .001) { face(gK, sc, i, K, `${id}K`, hinge, kx, base, mid, 0); ear(gK, `${id}K`, hinge, kx, yK, seg(t, .4, .7), base - yK); }
  if (c > 0) { if (!under) put(gF, `${id}F:p`, "path", { class: "paper", d: quad(fh, fx, base, yl, mid, swing) }); if (sc.tint > .01) borrowed(gF, sc, i, `${id}F`, fh, fx, base, mid, swing, sc.tint * (1 - seg(t, 0, .4))); if (quiet > .01) history(gF, sc, i, `${id}F`, fh, fx, base, mid, swing, 1 - seg(t, 0, .4)); } else face(gF, sc, i, F, `${id}F`, fh, fx, base, mid, swing);
  const some = f1((1 - quiet * .75) * 10) / 10, gapped = hi - lo > .02, corner = () => ear(gF, `${id}F`, fh, fx, up ? yh : yl, t < .001 ? 1 : c > 0 ? 1 - seg(t, 0, .12) : seg(t, .86, .97), base - (up ? yh : yl));
  if (gapped && up) put(gF, `${id}F:c`, "path", { class: "up", opacity: some, d: quad(fh, fx, yl, yh, mid, swing) }); corner(); if (gapped && !up && !(under && t > .5)) lack(gF, `${id}F`, fh, fx, yl, yh, mid, swing, some);
}
/** The touched part in every other year, standing on the ground in its own color. */
function history(to, sc, i, id, xh, xo, base, mid, k, show) {
  for (const [part, r] of Object.entries(sc.read)) {
    const side = sideOf(sc.view, part); if (side !== "A" && side !== "B") continue; const x = i.r?.[sc.view], j = sc.V[side].parts.findIndex((p) => p.id === part), sub = part === cur.part && within(sc, i.r), v = i[side][j] * i.q * r * (sub ? sub[1] - sub[0] : 1);
    if (x?.[`whole${side}`] || x?.[side][j]?.unknown) put(to, `${id}:s${part}`, "path", { fill: "url(#undivided)", opacity: f1(r * show * 5) / 10, d: quad(xh, xo, base, base - i[side === "A" ? "a" : "b"] * i.q, mid, k) });
    else if (Math.abs(v) > .05) put(to, `${id}:s${part}`, "path", { class: v < 0 ? null : `on${side}`, fill: v < 0 ? `url(#below${side})` : null, opacity: f1(show), d: quad(xh, xo, base, base - v, mid, k) });
  }
}
/** What is owed in every other year in the colors of the open sheet, bonds and loans at the foot; a return without its lines is ruled in full. */
function borrowed(to, sc, i, id, xh, xo, base, mid, k, show) {
  const x = i.r?.balance, all = Math.min(i.a, i.b), v = x?.wholeB ? all : Math.min(all, i.B[0] + i.B[1]); if (show > .02 && !x?.wholeB && all * i.q > .05) put(to, `${id}:all`, "path", { class: "inB", opacity: f1(show * 10) / 10, d: quad(xh, xo, base, base - all * i.q, mid, k) }); if (show > .02 && v * i.q > .05) put(to, `${id}:owe`, "path", { class: x.wholeB ? null : "onB", fill: x.wholeB ? "url(#undivided)" : null, opacity: f1(show * 10) / 10, d: quad(xh, xo, base, base - v * i.q, mid, k) });
}
/** A stretch without a return: the outline of a sheet that is not there, as high as the sheets beside it, for it has no amount of its own. */
function drawHoles(sc, L) {
  L.list.forEach((i, j) => {
    if (!i.gap || i.w < .02 || i.k.endsWith("~")) return; const near = [L.list[j - 1], L.list[j + 1]].filter((n) => n?.r), y = Math.min(...near.map((n) => i.base - Math.max(n.a, n.b, .04) * i.q)), cx = i.cx + i.wc / 2;
    if (i.wc > 3) put(resting, `hole${i.k}`, "path", { class: "hole", d: `M${f1(i.cx)} ${f1(i.base)}V${f1(y)}H${f1(i.cx + i.wc)}V${f1(i.base)}Z` });
    if (held || sc.moving || L.list.some((n) => n.o > .02 && n.o < .98)) return; const half = wide("No return", 13) / 2, x = clamp(cx, G.L + half - 8, G.L + G.W - half + 8), top = Math.min(y, ...L.list.filter((n) => n.r && (G.strip || n.o < .02) && n.cx < x + half + 2 && n.cx + n.wc > x - half - 2).map((n) => n.base - Math.max(n.a, n.b) * n.q)) - 8, o = over && L.out.get(over); if (o && Math.abs(o.x + o.slot / 2 - x) < half + 34) return;
    put(years, `gone${i.k}`, "text", { x: f1(x), y: f1(top), "text-anchor": "middle", class: "halo", "data-gone": i.gap.year }, "No return"); names_.push({ a: x - half, w: 2 * half, y: top, tall: 15, lx: -99, top });
  });
}
let names_ = [];
/** Where a return opens at another amount than the last one closed with, a bar between the two sheets, from the one to the other. Null when it would be too short to see. */
function reopening(sc, L, r) {
  const t = r.reopens, i = L.out.get(r.key); if (!t || !i || sc.view !== "balance") return null; const s = Math.abs(t.a) >= 1000 ? "a" : "b", from = t.from.balance[s], y1 = i.cb - from / sc.N * i.q, y2 = i.cb - r.opened[s] / sc.N * i.q; if (Math.abs(y1 - y2) < (G.strip ? 2 : 4)) return null;
  return { r, s, v: t[s], both: Math.abs(t.a - t.b) < Math.abs(t[s]) * .005, x: i.x, y1: Math.max(y1, y2), y2: Math.min(y1, y2) };
}
function drawReopened(sc, L) {
  if (sc.tint > .98 || held || sc.moving) return; for (const r of cur.hosp.list) { const b = reopening(sc, L, r); if (!b) continue; const w = G.strip ? 2.5 : 4; put(floor, `reopen${r.key}`, "path", { class: "reopen", "data-reopens": r.key, d: `M${f1(b.x - w / 2)} ${f1(b.y1)}V${f1(b.y2)}h${w}V${f1(b.y1)}Z` }); }
}
/** With line 24 open, the share of its part it takes, from the top down; nothing else of the part stays lit. */
function within(sc, r) {
  if (!sc.sub || !r) return null; const p = r.money.B.find((n) => n.id === "other-expenses"), l = p?.lines ?? [], k = l.findIndex((n) => n.n === "24"), all = sum(l.map((n) => n.v)); if (!l.length || !all) return null;
  const a = k < 0 ? 0 : sum(l.slice(0, k).map((n) => n.v)) / all, b = k < 0 ? 0 : a + l[k].v / all, t = sc.subbed ?? 1; return [mix(0, a, t), mix(1, b, t)];
}
/** The printed side of a sheet: its parts from the ground up. Money lost sinks the sheet below the ground by as much. */
function face(to, sc, i, side, id, xh, xo, base, mid, k) {
  const v = i[side], sub = within(sc, i.r), below = -sum(v.map((n) => Math.min(0, n))) * i.q, above = sum(v.map((n) => Math.max(0, n))) * i.q, sunk = Math.min(below, sc.lo * sc.D + .5), fits = above ? clamp((above - below + sunk) / above, 0, 1) : 1, /* it sinks as fast as the ground makes room for it */ x = i.r?.[sc.view], whole = x?.[`whole${side}`], P = sc.V[side].parts; let y = base + sunk, cuts = "";
  const on = {}; for (const [j, n] of v.entries()) {
    if (n <= 0) continue; const y2 = y - n * i.q * fits, id2 = P[j]?.id, r = Math.max(sc.read[id2] ?? 0, warm === id2 && !held && i.o > .98 ? 1 : 0, side === "B" && !whole && sc.view === "balance" && BORROWED.includes(id2) ? sc.tint : 0), d = quad(xh, xo, y, y2, mid, k), lit = sub && id2 === cur.part ? quad(xh, xo, y2 + (y - y2) * sub[1], y2 + (y - y2) * sub[0], mid, k) : d;
    put(to, `${id}:${j}`, "path", { class: `in${side}`, d });
    if (whole || x?.[side][j]?.unknown) put(to, `${id}:u${j}`, "path", { fill: "url(#undivided)", opacity: .5, d });
    if (r > .01) { put(to, `${id}:${j}r`, "path", { class: `on${side}`, opacity: f1(r * 10) / 10, d: lit }); if (sc.read[id2] > .01) on[j] = { y, y2, r: sc.read[id2] }; }
    if (y2 < base - .5 && n < sum(v.map((m) => Math.max(0, m))) - 1e-6) cuts += `M${f1(xh)} ${f1(y2)}L${f1(xo)} ${f1(mid + (y2 - mid) * (1 + k))}`; y = y2;
  }
  if (sunk > .4) { const n = put(to, `${id}:n`, "path", { fill: `url(#below${side})`, d: quad(xh, xo, base + sunk, base, mid, k) }), lit = [...to.children].findLast((c) => c.dataset.m.endsWith("r")); if (lit && n.compareDocumentPosition(lit) & Node.DOCUMENT_POSITION_FOLLOWING) lit.after(n); } // what was lost shows through a touched part
  if (cuts) put(to, `${id}:x`, "path", { class: "cut", d: cuts });
  for (const [j, m] of Object.entries(on)) { const ls = x?.[side][j]?.lines ?? []; if (ls.length > 1 && ls.every((l) => l.v > 0)) { let t = m.y2, d = ""; for (const l of ls.slice(0, -1)) { t += l.v / Math.max(1, x[side][j].v) * (m.y - m.y2); if (m.y - t < 2.5) break; d += `M${f1(xh)} ${f1(t)}H${f1(xo)}`; } put(to, `${id}:${j}l`, "path", { class: "cut", opacity: f1(m.r), d }); } }
}
/** Labels keep to their marks and never touch: each has a height, and gives way to its neighbors. */
function settle(l, top, bottom) {
  l.sort((p, q) => p.at - q.at); for (const n of l) n.y = n.at;
  for (let r = 0; r < 60; r++) { for (let i = 1; i < l.length; i++) { const d = l[i - 1].y + (l[i - 1].h + l[i].h) / 2 - l[i].y; if (d > 0) { const f = l[i - 1].fixed; l[i - 1].y -= f ? 0 : d / 2; l[i].y += f ? d : d / 2; } } }
  let m = bottom; for (let i = l.length - 1; i >= 0; i--) { if (l[i].fixed) break; l[i].y = Math.min(l[i].y, m - l[i].h / 2); m = l[i].y - l[i].h / 2; }
  m = top; for (const n of l) { if (n.fixed) break; n.y = Math.max(n.y, m + n.h / 2); m = n.y + n.h / 2; }
  return l;
}
/** Lines from the names to their slices. Slices too thin to tell apart share one bracket and one line. */
function tie(id, l, xe, xt, thin, op) {
  if (op < .01) return; l = [...l].sort((p, q) => p.y - q.y); const sg = Math.sign(xt - xe), runs = []; for (const n of l) { const last = runs.at(-1); if (last && n.y2 - n.y1 < thin && last.every((m) => m.y2 - m.y1 < thin) && !n.alone && n.y - last.at(-1).y < 60) last.push(n); else runs.push([n]); }
  let d = ""; for (const r of runs) {
    const m = (Math.min(...r.map((n) => n.y1)) + Math.max(...r.map((n) => n.y2))) / 2; if (r.length === 1) { d += `M${f1(xt)} ${f1(r[0].y)}L${f1(xe)} ${f1(m)}`; continue; }
    const p = r[0].y - 6, z = r.at(-1).y + 6; d += `M${f1(xt)} ${f1(p)}H${f1(xt - sg * 4)}V${f1(z)}H${f1(xt)}M${f1(xt - sg * 4)} ${f1(clamp(m, p, z))}L${f1(xe)} ${f1(m)}`;
  }
  put(words, id, "path", { class: "lead", opacity: f1(op * 10) / 10, d });
}
const wrap = (t, room, px, bold) => { if (wide(t, px, bold ? 600 : undefined) <= room || !/[ /]/.test(t)) return [t]; let best = [t], n = Infinity; for (let i = 1; i < t.length; i++) { if (!/[ /]/.test(t[i - 1])) continue; const p = [t.slice(0, i).trimEnd(), t.slice(i)], m = Math.max(...p.map((x) => wide(x, px))); if (m < n) { n = m; best = p; } } return best; };
let said = []; // where the words of the open pair stand
const sizeOf = (c) => (/t4/.test(c) ? 38 : /t3/.test(c) ? 22 : /t2/.test(c) ? 16 : 13), long = (t, c) => (typeof t === "string" ? wide(t, sizeOf(c), /\bs\b/.test(c) ? 600 : 400) : sum(t.map(([n, k]) => wide(n, sizeOf(c), k || /\bs\b/.test(c) ? 600 : 400))));
const T = (id, x, y, text, cls = "", a = "start", op = 1, extra = {}) => op > .01 && (said.push({ y, tall: sizeOf(cls), w: long(text, cls), x, a }), 1) && put(words, id, "text", { x: f1(x), y: f1(y), class: cls, "text-anchor": a, opacity: f1(op * 10) / 10, ...extra }, text);

/** The return a year is held against: the one chosen, or else the one before it. */
const refOf = (r) => { const l = cur.hosp.list, f = cur.against && cur.against !== "before" ? l.find((n) => n.key === cur.against) : null; return f && f !== r ? f : l[l.indexOf(r) - 1] ?? null; };
const notes_ = new WeakMap(), once = (r, k, f) => { let m = notes_.get(r); if (!m) notes_.set(r, m = new Map()); if (!m.has(k)) m.set(k, f()); return m.get(k); };
/** How many decimals the figures of one return need: its totals to make the gap, and the parts of each sheet to make its total. */
const places = (r, view) => once(r, `${view}${G.cw < 120}`, () => { const x = r[view], side = (s, total) => (x[`whole${s}`] ? 1 : agree([[x[s].map((p) => p.v), total]], G.cw < 120 ? 3 : 4)); return { gap: agree([[[x.a, -x.b], x.a - x.b]]), A: side("A", x.a), B: side("B", x.b) }; });
/** What changed, on every part, in both totals and in the gap, with the fewest decimals at which each change follows from the figures it is shown with. */
function deltas(r, view) {
  const f = refOf(r); return f && once(r, `${view}<${f.key}`, () => {
    const x = r[view], y = f[view], V = VIEWS[view], out = { ref: f, A: {}, B: {} }, da = x.a - y.a, db = x.b - y.b, now = x.a - x.b, was = y.a - y.b;
    const d = out.d = agree([[[da, -db], now - was], [[x.a, -x.b], now]]), same = out.same = now >= 0 === was >= 0 || !!V.gap.signed; out.gap = change(!V.gap.signed && same && now < 0 ? was - now : now - was, d);
    for (const s of ["A", "B"]) { const known = !x[`whole${s}`] && !y[`whole${s}`], each = x[s].map((p, j) => (known && !p.unknown && !y[s][j].unknown ? p.v - y[s][j].v : null)), dd = each.includes(null) ? 1 : agree([[each, s === "A" ? da : db]]); out[s] = { total: change(s === "A" ? da : db, d), parts: Object.fromEntries(x[s].map((p, j) => [p.id, change(each[j], dd)])) }; }
    return out;
  });
}
const plain = (t) => (typeof t === "string" ? t : t.map((x) => x[0]).join(""));
/** As few lines as the room allows. */
const fold = (t, room, px, w = 600) => { const out = []; for (const x of t.split(" ")) if (out.length && wide(`${out.at(-1)} ${x}`, px, w) <= room) out[out.length - 1] += ` ${x}`; else out.push(x); return out; };

function drawWords(sc, L, i) {
  const r = i.r, V = sc.V, x = r[sc.view], { base, q } = i, open = seg(L.top.o, .88, 1), lit = sc.d * (held ? 1 : open) * (1 - seg(L.rr, 0, .3)), up = x.a >= x.b, gap = x.a - x.b, yl = base - Math.min(i.a, i.b) * q, yh = base - Math.max(i.a, i.b) * q;
  const xA = i.seam - 2, xB = i.seam + 2, cls = G.tiny ? "" : "t2", tone = sc.on100 ? "" : up ? "up" : "down", sinks = { A: 0, B: 0 }, hits = [], spare = G.tiny ? 2 : Math.max(2, G.edge - 90), ds = sc.vs > .02 && !held ? deltas(r, sc.view) : null, small = G.tiny ? 13 : 16, at = places(r, sc.view), dec = ds?.d ?? at.gap, levels = {}, cuts = {}, owe = sc.on100 ? owed(r) : null;
  // Each sheet has its name over it, both at one height.
  const named = held || glide ? 1 : open, named_ = G.tiny ? 13 : 16;
  if (ds) for (const s of ["A", "B"]) levels[s] = base - (ds.ref[sc.view][s === "A" ? "a" : "b"] / sc.N) * q;
  let nameY = yh - (G.tiny ? 9 : 13); for (const y of Object.values(levels).sort((a, b) => b - a)) if (y > nameY - named_ && y < nameY + 5) nameY = y - 7; // the names stand clear of last year's totals
  for (const s of ["A", "B"]) { const w = s === "A" ? i.wA : i.wB, gone = G.tiny ? 1 - seg(s === "A" ? L.rB : L.rA, 0, .4) : 1; T(`head${s}`, s === "A" ? xA - w / 2 : xB + w / 2, nameY, V[s].name, `${cls} s halo`, "middle", named * gone); }
  // The answer: what is over or short, beside the block that measures it.
  let num; const capSide = up ? "B" : "A", worth_ = V.gap.signed ? gap : Math.abs(gap), amount = owe ? dollars(owe.all) : dec > 3 && wide(fig(worth_, dec), G.word, 600) > G.gutter + 4 ? fig(worth_, 3) : fig(worth_, dec), fits = wide(amount, G.num, 600) * .97 <= G.gutter + 1, word = fits ? G.word : small, size = { 38: "t4", 22: "t3", 16: "t2", 13: "" }, name = owe ? "Owed per $100\u00a0owned" : up ? V.gap.up : V.gap.down;
  num = fits ? G.num : G.word; const title = fold(name, G.gutter, word), lh = Math.round(word * 1.16), part_ = x.a > 0 ? share(Math.abs(gap), x.a) : "", turned_ = ds && (ds.same ? "change" : "net change"), since = !ds ? [] : /change/.test(ds.gap) ? [[[ds.gap, ""]]] : wide(`${turned_} `, small) + wide(ds.gap, small, 600) <= G.gutter + 2 ? [[[`${turned_} `, ""], [ds.gap, "s"]]] : [[[turned_, ""]], [[ds.gap, "s"]]], more = [...since, ...(V.gap.signed || !part_ ? [] : wide(`${part_} of revenue`, small, 500) <= G.gutter + 2 ? [[[`${part_} `, "s"], ["of revenue", ""]]] : [[[part_, "s"]], [["of revenue", ""]]])]; let ch = title.length * lh + 5 + num + more.length * (small + 5), over = G.foot + (G.tiny ? 24 : 34) + ch / 2; let cy = Math.max(over, yl - yh >= ch ? (yl + yh) / 2 : yl - ch / 2);
  const capInk = (held || glide ? 1 : open * (sc.moving ? sc.d : 1)) * (1 - seg(L.rr, 0, .3)), cx = up ? xB + i.wB + G.pad : xA - i.wA - G.pad, anchor = up ? "start" : "end";
  for (const side of ["A", "B"]) {
    const sgn = side === "A" ? -1 : 1, edge = side === "A" ? xA - i.wA : xB + i.wB, inner = side === "A" ? edge : xB, tx = edge + sgn * G.pad, list = [], parts = x[side], neg = -sum(i[side].map((n) => Math.min(0, n))) * q; let y = base + neg; sinks[side] = neg; const floor_ = neg > 1 && neg < G.pitch + 6 ? -3 : Math.max(neg, -4); // a sheet that sinks by less than a line of words is named above the ground, not across it
   
    const add = (p, y1, y2) => {
      const h = Math.abs(y1 - y2), lines = wrap(p.name, G.gutter, G.f), inside = h > G.f + 8 && p.v > 0, last = lines.at(-1), worth = p.worth ?? fig(p.v, at[side]);
      if (!inside) { if (wide(`${last} `, G.f) + wide(worth, G.f, 600) <= G.gutter) lines[lines.length - 1] = [[`${last} `, ""], [worth, "s"]]; else lines.push([[worth, "s"]]); }
      const d = p.id && ds?.[side].parts[p.id]; if (d) { if (/change/.test(d)) lines.push([[d, ""]]); else if (wide("change ", G.f) + wide(d, G.f, 600) <= G.gutter + 4) lines.push([["change ", ""], [d, "s"]]); else { if (!inside) lines.push("change"); lines.push([[d, "s"]]); } } // beside its own amount a change always says it is one
      list.push({ p, at: (p.v > 0 && y1 > base && y2 < base - G.f ? base + y2 : y1 + y2) / 2, y1: p.v > 0 && y2 < base - G.f ? Math.min(y1, base) : y1, y2, inside, text: lines, h: Math.max(inside ? 0 : G.pitch, lines.length * (G.f + 4) + 4) });
    };
    if (owe) { // what is owed in two: bonds and loans, at the foot of the sheet, and the rest
      if (side === "B") { const n = Math.max(0, i.B[0] + i.B[1]) * q, m = Math.max(0, i.b * q - n); if (owe.borrowed === null) add({ id: null, name: "Lines not in our collection", v: x.b, worth: dollars(owe.all) }, base, base - i.b * q); else { if (owe.borrowed) add({ id: "borrowed", name: "Bonds and loans", v: x.b, worth: dollars(owe.borrowed) }, base, base - n); if (owe.rest) add({ id: "rest", name: "Everything else owed", v: x.b, worth: dollars(owe.rest) }, base - n, base - n - m); } }
    } else if (x[`whole${side}`]) add({ id: null, name: "Parts not in our collection", v: side === "A" ? x.a : x.b }, base, base - (side === "A" ? i.a : i.b) * q);
    else for (const [j, p] of parts.entries()) { const n = Math.max(0, i[side][j]) * q; if (p.v > 0) { add(p, y, y - n); y -= n; } else if (p.v < 0) add(p, base + neg, base); }
    // Where the parts under it need the room, the answer moves up.
    if (side === capSide && ds) while (more.length > since.length && over + ch / 2 + 6 + sum(list.map((n) => n.h)) > base + floor_) { more.pop(); ch -= small + 5; over -= (small + 5) / 2; } // the share of revenue is one touch away, in the opened gap
    if (side === capSide && ds && num > G.word && over + ch / 2 + 6 + sum(list.map((n) => n.h)) > base + floor_) { ch -= num - G.word; over -= (num - G.word) / 2; num = G.word; }
    if (side === capSide) { cy = Math.max(over, Math.min(cy, base + floor_ - sum(list.map((n) => n.h)) - ch / 2 - 6)); for (const n of list) n.at = Math.max(n.at, cy + .5); list.push({ fixed: true, at: cy, h: ch + 12 }); }
    if (side === capSide && Math.max(i.a, i.b) * q < .3 && Math.min(i.a, i.b) * q < -.3) cy = Math.min(cy, base - ch / 2 - (G.tiny ? 4 : 10)); // all of it below the ground: the answer stands above the line, not across it
    // What hangs below the ground is named below it, clear of the line.
    let deep_ = floor_; if (neg >= G.pitch + 6) for (const n of list) if (!n.fixed && n.p.v < 0) { n.at = Math.max(n.at, base + n.h / 2 + 4); deep_ = Math.max(deep_, n.h + 4); }
    const ties = []; for (const n of settle(list, G.foot + (G.tiny ? 2 : 10), base + deep_)) {
      if (n.fixed) continue; const id = `${side}${n.p.id}`, top = n.y - (n.text.length - 1) * (G.f + 4) / 2 + G.f * .36;
      n.text.forEach((t, j) => T(`${id}:t${j}`, tx, top + j * (G.f + 4), t, cls, side === "A" ? "end" : "start", lit));
      if (n.inside) {
        const lo = n.y2 + G.f * .75, hi = n.y1 - G.f * .75, off = G.f * .95, lv = levels[side], worth = n.p.worth ?? fig(n.p.v, at[side]), ink = inner + clamp(((side === "A" ? i.wA : i.wB) - wide(worth, G.f, 600)) / 2, 1, G.tiny ? 8 : 12); let y = clamp(n.y, lo, hi);
        if (Math.abs(lv - y) < off) { const free = [lv - off, lv + off].filter((v) => v >= lo && v <= hi).sort((a, b) => Math.abs(a - y) - Math.abs(b - y)); if (free.length) y = free[0]; else cuts[side] = [ink - 5, ink + wide(worth, G.f, 600) + 5]; }
        T(`${id}:v`, ink, y + G.f * .36, worth, `${cls} s`, "start", lit); if (n.y < n.y2 || n.y > n.y1) ties.push({ y: n.y, y1: n.y2, y2: n.y1, alone: true });
      }
      else ties.push({ y: n.y, y1: Math.min(n.y1, n.y2), y2: Math.max(n.y1, n.y2), alone: n.p.v < 0 });
      if (n.p.id && !owe) hits.push({ id: n.p.id, name: n.p.name, v: n.p.v, band: [n.y1, n.y2], side, ly: n.y, lh: n.h, lw: Math.max(...n.text.map((t) => wide(plain(t), G.f, 500))) });
    }
    if (ties.length) tie(`${side}:l`, ties, edge, edge + sgn * (G.pad - 4), G.tiny ? 11 : 4, lit);
  }
  // Held against another return, its two totals stand as lines across the sheets, and stop short of a figure in their way.
  for (const s of Object.keys(levels)) { const y = f1(levels[s]), x1 = s === "A" ? xA - i.wA - 7 : xB, x2 = s === "A" ? xA : xB + i.wB + 7, c = cuts[s]; put(words, `lev${s}`, "path", { class: "level", opacity: f1(sc.vs * open * 10) / 10, d: c ? `M${f1(x1)} ${y}H${f1(c[0])}${c[1] < x2 - 4 ? `M${f1(c[1])} ${y}H${f1(x2)}` : ""}` : `M${f1(x1)} ${y}H${f1(x2)}` }); }
  let ty = cy - ch / 2; const paper = held ? "halo " : "";
  title.forEach((t, j) => { T(`cap:w${j || ""}`, cx, ty + word * .82, t, `${size[word]} s ${paper}${tone}`, anchor, capInk); ty += lh; });
  T("cap:n", cx, ty + 5 + num * .8, amount, `${size[num]} s ${paper}${tone}`, anchor, capInk); ty += 5 + num;
  more.forEach((t, j) => T(`cap:m${j}`, cx, ty + (small + 5) * (j + 1) - 3, t, `${cls} ${paper}`, anchor, capInk * (held ? sc.d : 1)));
  if (!owe) hits.push({ id: V.gap.id, name, v: V.gap.signed ? gap : Math.abs(gap), band: [yl, yh], side: capSide, ly: cy, lh: ch, lw: Math.max(...title.map((t) => wide(t, word, 600)), wide(amount, num, 600) * .97), tone });
  const sunk = Math.min(Math.max(sinks.A, sinks.B) * seg(i.o, .5, 1), sc.lo * sc.D + .5);
  drawRead(sc, L, i, hits, sunk);
  return { hits, hy: G.strip ? G.ground + 12 : base + sunk + 12, sunk };
}
/** What a touched part opens into: its lines on the form with their share, or the sums behind the gap. */
function opened(r, view, id, sub, vs) {
  const x = r[view], V = VIEWS[view], f = vs ? refOf(r) : null, y = f?.[view], side = sideOf(view, id);
  if (side === "gap") {
    const up = x.a >= x.b, gap = x.a - x.b, name = up ? V.gap.up : V.gap.down;
    if (view === "balance") return { name, v: gap, col: "dollars", rows: r.walk.length ? r.walk.map((w, j) => ({ ...w, key: `w${j}`, name: w.end ? `Net assets ${G.tiny ? dated(j ? r.e : r.s).replace(/^(\w{3})\w*/, "$1") : dated(j ? r.e : r.s)}` : w.name })) : [{ key: "w0", n: "", name: `Net assets ${dated(r.s)}`, text: r.id.startsWith("pdf") ? "not in our collection" : "left blank" }] };
    let d = 1; const big_ = (v) => v >= 1e9, near = (v) => (big_(v) ? +(v / 1e9).toFixed(d + 1) * 1e9 : +(v / 1e6).toFixed(d) * 1e6), at = (v) => (big_(v) ? `$${(v / 1e9).toFixed(d + 1)}B` : `$${(v / 1e6).toFixed(d)}M`), off = () => share(near(Math.abs(gap)), near(x.a)) !== share(Math.abs(gap), x.a); while (d < 3 && off()) d++;
    return { name, v: Math.abs(gap), col: "dollars", rows: [{ key: "g0", n: "12", name: "Revenue", v: x.a, d: y && x.a - y.a }, { key: "g1", n: "18", name: "Expenses", v: -x.b, d: y && y.b - x.b }, { key: "g2", n: "19", name: G.tiny || y ? "Form 990 result" : "Total Form 990 result", v: gap, d: y && gap - (y.a - y.b), end: true }, { key: "g3", n: "", name: G.tiny ? "Share" : "Of revenue", text: x.a > 0 ? `${at(Math.abs(gap))} ÷ ${at(x.a)} = ${share(Math.abs(gap), x.a)}` : "revenue is not above zero" }, { key: "g4", n: "", name: "Operating result", text: "not on Form 990" }, { key: "g5", n: "", name: "Cash flow", text: "not on Form 990" }] };
  }
  const p = x[side].find((n) => n.id === id), of = side === "A" ? x.a : x.b; if (!p) return { name: "", v: 0, rows: [] };
  if (p.unknown) return { name: p.name, v: p.v, words: "lines not in our collection", rows: [] };
  const l24 = p.lines.find((l) => l.subs?.length); if (sub === "24" && l24) return { sub: true, name: "Line 24, all other", v: l24.v, of, col: `of ${V[side].name.toLowerCase()}`, line: l24, rows: l24.subs.map((l, j) => ({ ...l, key: `s${j}` })) };
  const q = y?.[side].find((n) => n.id === id), known = q && !q.unknown && !y[`whole${side}`], lines = p.line ? [{ n: p.line, name: p.name, v: p.v }] : p.lines, was = !known ? [] : q.line ? [{ n: q.line, name: q.name, v: q.v }] : q.lines;
  const rows = lines.map((l) => ({ ...l, d: known ? l.v - (was.find((w) => w.n === l.n)?.v ?? 0) : null })); if (known && rows.length) for (const w of was) if (!lines.some((l) => l.n === w.n)) rows.push({ n: w.n, name: w.name, v: 0, d: -w.v });
  return { name: p.name, v: p.v, of, col: `of ${V[side].name.toLowerCase()}`, form: V[side].of, vs: !!y, rows: rows.map((l) => ({ ...l, key: `l${l.n}` })) };
}
/** The opened part beside its sheet, each line tied to its slice. */
function drawRead(sc, L, i, hits, sunk) {
  for (const [id, r] of Object.entries(sc.read)) {
    const raw = sideOf(sc.view, id), yr = i.r[sc.view], isGap = raw === "gap", side = isGap ? (yr.a >= yr.b ? "B" : "A") : raw, hit = hits.find((n) => n.id === id), lit = (held || glide ? 1 : sc.moving ? sc.d : 1) * seg(r, .72, 1) * (held || glide ? 1 : seg(L.top.o, .88, 1)); if (lit < .01) continue;
    const O = opened(i.r, sc.view, id, sc.sub, cur.on), op = sc.d * lit * (sc.subbed ?? 1), ref = O.vs || (isGap && cur.on && sc.view === "money") ? refOf(i.r) : null, v = O.v, rows = O.rows, room = G.tiny ? 22 : 46, edge = i.x + i.slot > G.L + G.W - 1, x1 = side === "A" ? i.ox + (G.tiny ? 0 : 26) : i.seam + 2 + i.wB + room, x2 = side === "A" ? i.seam - 2 - i.wA - room : i.ox + G.OW - (G.tiny || edge ? 0 : 26);
    // Where a sheet has sunk, the ground runs behind the list: the lines stand all below it or all above it, never on it.
    const dry = (y) => { const h = headH + rows.length * rh; if (sunk < 1 || y + h < i.base || y > i.base + 4) return y; const under = i.base - headH + 12, above = i.base - 6 - h; return v < 0 && h - headH <= sunk + 1 ? under : above >= top ? above : y; };
    const span = G.OW - 4 - G.slim - G.cw - room - (G.tiny ? 0 : 16) - (G.tiny || (side === "B" && edge) ? 0 : 26); // the width it has at rest, so nothing is set again on the way
    const [y1, y2] = !hit ? [i.base, i.base] : [Math.min(...hit.band), Math.max(...hit.band)], amount = O.words ?? full(v), name = O.name, under = wide(name, 16, 600) + wide(amount, 16, 600) + 10 > span ? 20 : 0, top = G.top - (G.tiny ? 6 : 0) + under, low = i.base + sunk - 4, headH = rows.length ? (G.tiny ? 46 : 60) : G.tiny ? 34 : 46;
    // Columns: the line of the form, its name, its share or change, and dollars.
    let cells = rows.map((l) => (l.text ? [l.text] : ref ? [G.tiny ? null : full(l.v), l.d === null || l.d === undefined ? "unknown" : change(l.d)] : [O.of ? share(l.v, O.of) : null, full(l.v)])), f0 = G.f, colW = (k, f) => Math.max(0, ...cells.map((c, j) => (c.length > 1 && c[k] ? wide(c[k], f, rows[j].end ? 600 : 400) : 0)));
    const heads = ref ? [G.tiny ? "" : ended(i.r), `change from ${ended(ref)}`] : [O.of ? O.col : "", ""], fit = (f) => { const last = Math.max(colW(1, f), ref && !G.tiny ? wide(heads[1], 13) : 0), mid = colW(0, f) ? Math.max(colW(0, f), wide(heads[0], 13)) : 0, nW = Math.max(0, ...rows.map((l) => wide(l.n, f))) + (rows.some((l) => l.n) ? (G.tiny ? 7 : 12) : 0); return { last, mid, nW, names: rows.map((l, j) => wrap(l.name, span - nW - (l.text ? wide(l.text, f) + 10 : last + (mid ? mid + (G.tiny ? 10 : 14) : 0) + 12), f, l.end)) }; };
    let f = f0, C = fit(f), tall = C.names.some((n) => n.length > 1), roomFor = (low - top - headH) / Math.max(1, rows.length); if (!G.tiny && roomFor < (tall ? 34 : 21)) { f = 13; C = fit(f); tall = C.names.some((n) => n.length > 1); }
    // Every name clears its figures: first in smaller type, then, on a phone, with the figure in millions; the list and the file keep the dollar.
    const snug = () => rows.every((l, j) => Math.max(...C.names[j].map((n) => wide(n, f, l.end ? 600 : 400))) <= span - C.nW - (l.text ? wide(l.text, f) + 8 : C.last + (C.mid ? colW(0, f) + (G.tiny ? 10 : 14) : 0) + (G.tiny ? 3 : 6))) && !(G.tiny && heads[0] && O.form && wide(`${O.form}  ${heads[0]}`, 13) > span - C.last - 10), again_ = () => { C = fit(f); tall = C.names.some((n) => n.length > 1); };
    if (!snug() && f > 13) { f = 13; again_(); } if (!snug() && ref) { const k = agree([[rows.filter((l) => !l.end && !l.text).map((l) => l.v), isGap ? yr.a - yr.b : v], [rows.filter((l) => !l.end && !l.text).map((l) => l.d ?? 0), sum(rows.filter((l) => !l.end && !l.text).map((l) => l.d ?? 0))]], 3); cells = cells.map((c, j) => (c.length > 1 ? [c[0] && fig(rows[j].v, k), rows[j].d === null || rows[j].d === undefined ? c[1] : change(rows[j].d, k)] : c)); again_(); }
    if ((!snug() || (tall && roomFor < 30)) && G.tiny && !ref) { cells = cells.map((c, j) => (c.length > 1 ? [c[0], brief(rows[j].v)] : c)); again_(); }
    const rh = Math.min(G.tiny ? (tall ? 34 : 27) : tall ? 40 : 31, roomFor, v < 0 && sunk > rows.length * 22 ? (sunk - 4) / Math.max(1, rows.length) : Infinity), H = headH + rows.length * rh, rest = dry(clamp((y1 + y2) / 2 - H / 2, top, Math.max(top, low - H))), y0 = held ? clamp(held.y0 ?? (held.y0 = rest), top, Math.max(top, low - H)) : perch === null ? rest : mix(perch, rest, sc.t ?? 1), c = f === 16 ? "t2" : "";
    const big = !G.tiny && wide(name, 22, 600) + wide(amount, 22, 600) + 16 < span, hc = `${big ? "t3" : "t2"} s${held || glide ? " halo" : ""}`, hy = y0 + (G.tiny ? 16 : 22), tone = isGap && !VIEWS[sc.view].gap.signed ? (yr.a >= yr.b ? " up" : " down") : "";
    // While the tab is held the name stands over the amount, on the side away from the folding sheets.
    const tuck = sc.moving || under ? 0 : 1 - sc.d, lift = (G.tiny ? 20 : 28) * tuck, rise = Math.min(lift, Math.max(0, hy - G.top + 2)), far = side === "A" && !G.strip, len = (s) => wide(s, big ? 22 : 16, 600) - (big ? .22 * s.length : 0);
    T("r:h", under ? (side === "A" ? x2 : x1) : far ? x1 : mix(x1, x2 - len(name), tuck), hy - under - rise, name, hc, under && side === "A" ? "end" : "start", lit); T("r:v", under && side === "B" ? x1 : far ? mix(x2, x1 + len(amount), tuck) : x2, hy + lift - rise, amount, `${hc}${tone}`, under && side === "B" ? "start" : "end", lit);
    const settled = !held && !glide && lit > .95 && sc.d > .95; if (O.sub && settled) { T("r:sign", 0, 0, ""); put(words, "r:open", "path", { class: "k-sign", d: wordSign(x1, len(name), hy - under, big ? 22 : 16, 1) }); w24 = { x: x1, y: hy - under - 26, w: x2 - x1, h: 44, v: O.v }; }
    if (!rows.length) continue; const ly = y0 + headH - (G.tiny ? 4 : 5), xm = x2 - C.last - (G.tiny ? 10 : 14);
    if (rows.some((l) => l.n)) T("r:c0", x1, ly, isGap ? (sc.view === "money" ? "Part I line" : "Part XI line") : `${VIEWS[sc.view][side].of}${G.tiny ? "" : " line"}`, "", "start", op); if (heads[0]) T("r:c1", xm, ly, heads[0], "", "end", op); if (ref) T("r:c2", x2, ly, heads[1], "", "end", op);
    const split = !O.sub && !isGap && rows.length > 1 && rows.every((l) => l.v > 0), e = side === "A" ? i.seam - 2 - i.wA : i.seam + 2 + i.wB, sg = side === "A" ? -1 : 1, reach = G.tiny ? 16 : 36, ties = []; let at = y1;
    rows.forEach((l, j) => {
      const y = y0 + headH + rh * (j + .5), t = y + f * .36, nl = G.tiny && l.text && C.nW + wide(l.name, f) + wide(l.text, f) + 6 > span ? [""] : C.names[j], h = l.v / Math.max(1, v) * (y2 - y1), w = l.end ? " s" : "", nx = x1 + C.nW, cell = cells[j], id2 = `${O.sub ? "z" : ""}${j}`;
      if (l.n) T(`r:n${id2}`, x1, t, l.n, c, "start", op); nl.forEach((n, z) => T(`r:l${id2}${z || ""}`, nx, t + (z - (nl.length - 1) / 2) * (f + 1), n, c + w, "start", op));
      if (l.text) T(`r:d${id2}`, x2, t, l.text, c, "end", op * (held || glide ? 1 : seg(r, .93, 1)), { "data-row": l.name }); else { if (cell[0]) T(`r:s${id2}`, xm, t, cell[0], `${c}${ref ? w : ""}`, "end", op, { "data-share": l.n }); T(`r:d${id2}`, x2, t, cell[1], `${c}${w}${!ref && l.v < 0 && (!isGap || l.end || sc.view === "balance") ? " down" : ""}`, "end", op, { "data-line": l.name, "data-n": l.n || null }); }
      if (l.subs?.length && settled) { put(words, "r:open", "path", { class: "k-sign", d: wordSign(nx, wide(nl.at(-1), f), t + (nl.length - 1) / 2 * (f + 1), f, 0) }); w24 = { x: x1, y: y - Math.max(rh, coarse.matches ? 40 : 24) / 2, w: x2 - x1, h: Math.max(rh, coarse.matches ? 40 : 24), v: l.v }; }
      if (split) { ties.push({ y, y1: at, y2: at + h }); at += h; }
    });
    if (split) tie("r:p", ties, e, e + sg * reach, G.tiny ? 14 : 6, op * seg(r, .8, 1)); else { let a = y1, b = y2; if (O.sub) { const all = yr[side].find((p) => p.id === id).lines, k = all.findIndex((l) => l.subs), s0 = sum(all.slice(0, k).map((l) => l.v)); if (all.every((l) => l.v > 0)) { a = y1 + s0 / v0(all) * (y2 - y1); b = a + O.v / v0(all) * (y2 - y1); } } put(words, "r:p", "path", { class: "lead", opacity: f1(op * 10) / 10, d: `M${f1(e + sg * reach)} ${f1(y0 + headH + 5)}h${-sg * 4}V${f1(y0 + H - 5)}h${sg * 4}M${f1(e + sg * (reach - 4))} ${f1(clamp((a + b) / 2, y0 + headH + 5, y0 + H - 5))}L${f1(e)} ${f1((a + b) / 2)}` }); }
  }
}
const v0 = (l) => Math.max(1, sum(l.map((x) => x.v)));
/** The tab says when it is on the latest return, or on the last of a filer that has stopped. */
const LAST_ = () => (cur.hosp.ended ? "Last" : "Latest");
const tabLabel = (r) => (held || glide || r !== cur.hosp.list.at(-1) ? gripLabel(r) : `${LAST_()}, ${gripLabel(r)}`);
const gripLabel = (r) => (r.months < 11 ? `${r.months} mo. to ${ended(r)}` : ended(r)), gripWidth = (r) => Math.max(G.strip ? 112 : 116, wide(tabLabel(r), 16, 600) + 44);
function drawGrip(sc, L, i, hy, hx, turned) {
  const r = i.r, V = sc.V, x = r[sc.view], label = tabLabel(r), w = gripWidth(r), H = 32, c = held ? 13 : 9, at = hx;
  if (G.strip) { put(floor, "stem", "path", { class: "stem", d: `M${f1(hx)} ${f1(L.ground)}V${f1(hy + 1)}` }); hx = clamp(hx, G.L + w / 2, G.L + G.W - w / 2); }
  const g = put(grip, "handle", "g", { class: "handle", role: "slider", tabindex: 0, "aria-label": "Return", "aria-valuemin": 1, "aria-valuemax": cur.hosp.list.length, "aria-valuenow": Math.max(1, cur.hosp.list.indexOf(r) + 1), "aria-valuetext": `${period(r)}. ${sc.on100 && owed(r) ? `Owed per $100 owned ${dollars(owed(r).all)}` : `${V.gap[x.a >= x.b ? "up" : "down"]} ${full(V.gap.signed ? x.a - x.b : Math.abs(x.a - x.b))}`}`, "data-held": held ? "" : null, transform: `translate(${f1(hx)} ${f1(hy)})${turned < 1 ? ` scale(${Math.max(.001, f1(turned * 100) / 100)} 1)` : ""}` });
  put(g, "h:hit", "rect", { class: "hit", x: f1(-w / 2 - 8), y: -8, width: f1(w + 16), height: H + 16 }); put(g, "h:ring", "rect", { class: "ring", x: f1(-w / 2 - 4), y: -4, width: f1(w + 8), height: H + 8 });
  put(g, "h:b", "path", { class: "block", d: `M${f1(-w / 2)} 0H${f1(w / 2)}V${H - c}L${f1(w / 2 - c)} ${H}H${f1(-w / 2)}Z` }); put(g, "h:c", "path", { class: "turn", d: `M${f1(w / 2 - c)} ${H}V${H - c}H${f1(w / 2)}Z` });
  put(g, "h:g", "path", { class: "groove", d: `M${f1(-w / 2 + 9)} 10V22M${f1(-w / 2 + 13)} 10V22` }); put(g, "h:t", "text", { x: 5, y: 21.5, "text-anchor": "middle" }, label);
  const dec = (sc.vs > .5 && deltas(r, sc.view)?.d) || places(r, sc.view).gap, plain_ = sc.vs > .5 && !G.strip && ["A", "B"].some((s) => { const t = deltas(r, sc.view); return t && wide(`${V[s].name} `, 16) + wide(fig(s === "A" ? x.a : x.b, dec), 16, 600) + w / 2 + 16 > (s === "A" ? at - i.x + 8 : G.L + G.W - at - 4); }) || G.tiny && ["A", "B"].some((s) => wide(`${V[s].name} `, 13) + wide(fig(s === "A" ? x.a : x.b, dec), 13, 600) > G.W / 2 - 6); // with no room for the name, the heading above has it
  // The two totals stand at the feet of their sheets, and what changed about them beside them.
  const ink = sc.d * (held ? 1 : seg(L.top.o, .88, 1)); if (ink < .01) return; const middle = G.strip ? i.seam : at, tf = G.tiny ? "" : "t2", ds = sc.vs > .5 ? deltas(r, sc.view) : null;
  for (const s of ["A", "B"]) {
    const sg = s === "A" ? -1 : 1, shown = ink * (1 - seg(s === "A" ? L.rB : L.rA, 0, .4)), px = middle + sg * (G.strip ? 8 : w / 2 + 16), y = G.strip ? i.base + (i.sunk ?? 0) + 24 : hy + 21.5, v = sc.on100 && owed(r) ? (s === "A" ? "$100" : dollars(owed(r).all)) : fig(s === "A" ? x.a : x.b, dec);
    if (shown > .01) put(words, `tot${s}`, "text", { x: f1(px), y: f1(y), class: tf, "text-anchor": s === "A" ? "end" : "start", opacity: f1(shown * 10) / 10 }, [[plain_ ? "" : `${V[s].name} `, ""], [v, "s"]]);
    if (ds && shown > .01) put(words, `dif${s}`, "text", { x: f1(px), y: f1(y + (G.tiny ? 18 : 21)), class: tf, "text-anchor": s === "A" ? "end" : "start", opacity: f1(shown * sc.vs * 10) / 10 }, /change/.test(ds[s].total) ? ds[s].total : [["change ", ""], [ds[s].total, "s"]]);
  }
}
function drawHits(sc, L, i, hits) {
  if (i.o < .5) return; const xs = G.gutter + G.pad, box = (x, y, w, h) => `M${f1(x)} ${f1(y)}h${f1(w)}v${f1(h)}h${f1(-w)}Z`;
  put(touch, "open", "rect", { class: "hit", "data-shut": "", x: f1(i.ox), y: f1(G.top - 20), width: G.OW, height: f1(Math.max(1, i.base + 4 - G.top + 20)) });
  for (const n of hits) {
    const open = cur.part === n.id, x0 = n.side === "A" ? i.seam - 2 - i.wA : i.seam + 2, w = n.side === "A" ? i.wA : i.wB, y = Math.min(...n.band), bh = Math.abs(n.band[0] - n.band[1]), rd = L.rr > .5, out = n.side === "A" ? x0 : x0 + w, sg = n.side === "A" ? -1 : 1, rh = Math.max(bh, 8), ry = y + bh / 2 - rh / 2;
    const g = put(touch, `hit${n.id}`, "g", { class: "part", role: "button", tabindex: 0, "data-part": n.id, "aria-expanded": String(open), "aria-label": `${n.name} ${full(n.v)}` });
    put(g, `hit${n.id}b`, "rect", { class: "hit", x: f1(x0), y: f1(y), width: f1(w), height: f1(bh) });
    let ring = box(x0 - 1, ry - 1, w + 2, rh + 2);
    if (rd) clear(`hit${n.id}l`); else { put(g, `hit${n.id}l`, "rect", { class: "hit", x: f1(sg < 0 ? out - xs : out), y: f1(n.ly - n.lh / 2), width: f1(xs), height: f1(n.lh) }); ring += box(sg < 0 ? out - G.pad - n.lw - 5 : out + G.pad - 5, n.ly - Math.min(n.lh, 60) / 2 + 1, n.lw + 10, Math.min(n.lh, 60) - 2); }
    put(g, `hit${n.id}r`, "path", { class: "ring", d: ring });
  }
  if (w24 && L.rr > .5) { const open = !!cur.line, g = put(touch, "line24", "g", { class: "part", role: "button", tabindex: 0, "data-line-open": "24", "aria-expanded": String(open), "aria-label": open ? "Line 24, back to all lines" : `Line 24, all other ${full(w24.v)}, open its amounts` }); put(g, "line24b", "rect", { class: "hit", x: f1(w24.x), y: f1(w24.y), width: f1(w24.w), height: f1(w24.h) }); put(g, "line24r", "path", { class: "ring", d: box(w24.x - 4, w24.y + 1, w24.w + 8, w24.h - 2) }); }
  // Tab goes down the left sheet, then the right.
  const want = [...hits].sort((p, q) => p.side.localeCompare(q.side) || Math.min(...p.band) - Math.min(...q.band)).map((n) => n.id), now = [...touch.children].filter((n) => n.dataset.part); if (now.length === want.length && now.some((n, j) => n.dataset.part !== want[j])) { const f = document.activeElement; touch.append(...want.map((id) => now.find((n) => n.dataset.part === id))); if (f !== document.activeElement && touch.contains(f)) f.focus({ preventScroll: true }); }
}
/** Two years are named on the row of returns: the first with the gap, in full, and the latest. The one that is open is named by the tab. */
function drawPoints(sc, L, slim = false) {
  if (held || sc.moving || L.rp > .5) return; const h = cur.hosp, first = h.first[sc.view], latest = h.list.at(-1), px = G.tiny ? 13 : 16, lh = px + 5, placed = [...names_], pair = L.top, closed = L.list.filter((i) => i.r && !i.k.endsWith("~")), topOf = (i) => i.base - Math.max(i.a, i.b) * i.q;
  const torn = sc.on100 ? [] : h.list.map((r) => reopening(sc, L, r)).filter(Boolean).sort((p, q) => Math.abs(q.v) - Math.abs(p.v)).slice(0, 2);
  let named = !torn.length || cur.bar;
  for (const b of [...[...new Set([latest, first !== h.list[0] && first].filter(Boolean))].map((r) => ({ r })), ...torn]) {
    const { r } = b, i = L.out.get(r.key); if (!i || (!b.v && i.o > .02) || (sc.on100 && !owed(r))) continue; const x = r[sc.view], gap = x.a - x.b, amount = sc.on100 ? [dollars(owed(r).all), "s"] : [fig(sc.V.gap.signed ? gap : Math.abs(gap)), `s ${gap >= 0 ? "up" : "down"}`], when = [[`${gripLabel(r)}${r === latest ? `, the ${LAST_().toLowerCase()}` : ""} `, ""], amount], lines = b.v ? [[[[b.both ? "Next return opens" : `Next return’s ${b.s === "a" ? "assets" : "debts"} open`, ""]], [[`${fig(Math.abs(b.v))} ${b.v > 0 ? "higher" : "lower"}`, "s"]]], [[[b.both ? "Next return opens " : `Next return’s ${b.s === "a" ? "assets" : "debts"} open `, ""], [`${fig(Math.abs(b.v))} ${b.v > 0 ? "higher" : "lower"}`, "s"]]]] : r === first ? [[[[FIRST_[sc.view], ""]], when], [...fold(FIRST_[sc.view], px * 10, px, 400).map((t) => [[t, ""]]), when]] : [[[[`${LAST_()}, ${gripLabel(r)} `, ""], amount]], [[[`${LAST_()}, ${gripLabel(r)}`, ""]], [amount]]].slice(slim ? 1 : 0);
    const blocks = [...placed.map((p) => ({ left: p.a, right: p.a + p.w, top: p.y - p.tall + 4, bottom: p.y + 2 })), ...(G.strip || pair.o < .5 ? [] : [{ left: pair.seam - 2 - pair.wA, right: pair.seam + 2 + pair.wB, top: topOf(pair) - 28, bottom: pair.base }, ...said.map((n) => { const left = n.a === "end" ? n.x - n.w : n.a === "middle" ? n.x - n.w / 2 : n.x; return { left, right: left + n.w, top: n.y - n.tall * .8, bottom: n.y + n.tall * .25 }; })])];
    let t = null, rows = lines[0], w = 0, tall = 0; const cx = b.v ? b.x : i.cx + i.wc / 2, top = b.v ? b.y2 : topOf(i);
    // Over its own sheet, where the sheets around it are lowest, clear of the open pair, of the other name and of its line.
    if (b.v) for (rows of lines) { // beside the bar, over the sheets that stand there
      w = Math.max(...rows.map((l) => sum(l.map(([t, c]) => wide(t, px, c ? 600 : 400))))); tall = lh * rows.length;
      for (const a of [b.x - 8 - w, b.x + 8]) { if (t || a < G.L + 4 || a + w > G.L + G.W) continue; const y = Math.min(b.y1, ...closed.filter((c) => (G.strip || c.o < .02) && c.cx < a + w + 3 && c.cx + c.wc > a - 3).map(topOf)) - 9; if (y - tall > b.y1 || y < b.y2 - 4 || (G.strip && y - tall < G.bottom + (sc.vs > .5 ? 50 : 29)) || blocks.some((q) => a < q.right + 6 && a + w > q.left - 6 && y > q.top - 5 && y - tall < q.bottom + 2) || (!G.strip && G.heads.some((q) => a < q.right + 10 && a + w > q.left - 10 && y - tall < q.bottom + 2))) continue; t = { a, y, lx: -99, top: y, w, tall, side: a < b.x ? "end" : "start" }; }
      if (t) break;
    }
    if (!t) for (rows of lines) {
      w = Math.max(...rows.map((l) => sum(l.map(([t, c]) => wide(t, px, c ? 600 : 400))))); tall = lh * rows.length; const tries = [];
      for (let n = 0; n <= 10; n++) {
        const a = clamp(cx - w + 6 + n / 10 * (w - 12), G.L + (G.strip ? 0 : 8), G.L + G.W - w); let y = Math.min(top, ...closed.filter((c) => (G.strip || c.o < .02) && c.cx < a + w + 3 && c.cx + c.wc > a - 3).map(topOf)) - 12;
        for (let k = 0; k < 16; k++) { const b = blocks.find((b) => a < b.right + 10 && a + w > b.left - 10 && y > b.top - 7 && y - tall < b.bottom + 2); if (!b) break; y = b.top - 8; }
        const lx = clamp(cx, a + 2, a + w - 2), cross = placed.some((p) => (lx > p.a - 4 && lx < p.a + p.w + 4 && p.y > y && p.y - p.tall < top) || (p.lx > a - 4 && p.lx < a + w + 4 && y > p.y && y - tall < p.top)); tries.push({ a, y, lx, top, w, tall, cost: top - y + (cross ? 900 : 0) + (G.strip && y - tall < G.bottom + (sc.vs > .5 ? 50 : 29) ? 900 : 0) + (!G.strip && G.heads.some((b) => a < b.right + 10 && a + w > b.left - 10 && y - tall < b.bottom + 2) ? 900 : 0) + Math.abs(a + w / 2 - cx) * .02 });
      }
      t = tries.sort((p, z) => p.cost - z.cost)[0]; if (t?.cost < 899) break; t = null;
    }
    if (!t && !b.v && r === first && placed.length > names_.length && !slim) { for (const n of ["", 0, 1, 2]) clear(`ptL${n}`); clear(`ptl${latest.key}`); return drawPoints(sc, L, true); } // the latest gives way
    if (!t) { if (!b.v && r === first && !raf && !cur.tell) { const c = cur; cur.tell = G.strip ? 2 : 1; queueMicrotask(() => { if (cur === c && !held) again(); }); } else if (!b.v && r === first && !raf && cur.tell === 1) { const c = cur; cur.tell = 2; queueMicrotask(() => { if (cur === c && !held) again(); }); } continue; } placed.push(t); if (b.v) named = true; // with no room for its words here, the line above says it
    const o = over && L.out.get(over); if (o && o.r && o.x + o.slot / 2 > t.a - 34 && o.x + o.slot / 2 < t.a + w + 34 && topOf(o) - 10 > t.y - tall - 6 && topOf(o) - 24 < t.y + 6) continue; // the touched year's own figure takes the place
    const right = t.side ? t.side === "end" : cx > t.a + w / 2, id = b.v ? `R${r.key}` : r === first ? "F" : "L", g = put(years, `pt${id}`, "g", { "data-point": b.v ? "reopens" : r === first ? "first" : "latest" });
    rows.forEach((l, j) => put(g, `pt${id}${j}`, "text", { x: f1(right ? t.a + w : t.a), y: f1(t.y - (rows.length - 1 - j) * lh), "text-anchor": right ? "end" : "start", class: `${G.tiny ? "" : "t2"} halo` }, l));
    if (top - t.y > 9) put(years, `ptl${b.v ? "R" : ""}${r.key}`, "path", { class: "lead", d: `M${f1(t.lx)} ${f1(t.y + 5)}V${f1(top - 2)}` });
  }
  if (!named && !raf) { const c = cur; cur.bar = true; queueMicrotask(() => { if (cur === c && !held) { keys(); again(); } }); }
}
const low_ = { money: "expenses above revenue", balance: "debts above assets" }, FIRST_ = { money: "First year expenses exceeded revenue", balance: "First year debts exceeded assets" };
/** When the hospital joined what is now its parent, marked on the years: a point for a day, a bar when only the year is known. */
function drawJoined(sc, L, clear, named) {
  const p = cur.hosp.who.parent; if (!p?.from || held || sc.moving) return; const l = L.list.filter((i) => i.r && !i.k.endsWith("~")), day = (t) => Date.parse(t), full_ = /^\d{4}$/.test(p.from), a = day(full_ ? `${p.from}-01-01` : p.from), b = full_ ? day(`${p.from}-12-31`) : a; if (a < day(l[0].r.s) || a > day(l.at(-1).r.e) + 2 * 864e5) return;
  const at = (t) => { const i = l.find((n) => t <= day(n.r.e)) ?? l.at(-1), f = clamp((t - day(i.r.s)) / (day(i.r.e) - day(i.r.s)), 0, 1); return i.x + f * i.slot; }, x1 = at(a), x2 = at(b), x = (x1 + x2) / 2, y0 = L.ground + sc.lo * (G.strip ? G.stripH : L.pq), beside = x > L.top.ox && x < L.top.ox + G.OW && !G.strip, px = G.tiny ? 13 : 16, text = `Joined ${p.short}, ${dated(p.from)}`, w = wide(text, px), tx = clamp(x - w / 2, G.L, G.L + G.W - w), deep = G.strip || (tx + w > L.top.ox && tx < L.top.ox + G.OW) ? y0 : L.ground, g = beside ? y0 : L.ground, vs = G.strip ? 0 : sc.vs, y = deep + 66 + 8 * vs;
  // The line down to its words starts under whatever stands between: the tab and its totals, or the name of a year.
  const under = Math.abs(x - clear.x) < clear.half + 4 ? y0 + 46 + 12 * vs : named.some((n) => Math.abs(n.x - x) < n.half + 4) ? L.ground + 33 : g + 11;
  put(years, "join", "path", { class: "joined", d: full_ ? `M${f1(x1)} ${f1(g + 3)}H${f1(x2)}v4H${f1(x1)}Z` : `M${f1(x)} ${f1(g + 2)}l5 8h-10Z` }); if (y - px > under + 2) put(years, "joinL", "path", { class: "lead", d: `M${f1(x)} ${f1(under)}V${f1(y - px + 1)}` }); put(years, "joinT", "text", { x: f1(tx), y: f1(y + 2), class: `${G.tiny ? "" : "t2"} halo` }, text);
}
/** Names under the sheets: the touched year in full, a short return by its months, then every other year where there is room. */
function drawYears(sc, L, clear) {
  const gy = L.ground + (G.strip ? 27 : 28), ends = L.list.filter((i) => i.r), placed = [], want = [];
  for (const i of L.list) {
    const year = i.r?.year ?? i.gap?.year; if (i.w < .02 || i.k.endsWith("~")) continue; const part = i.r?.months < 11, n = Number(year), first = i === ends[0] || i === ends.at(-1), even = !G.strip || L.u > 40, rank = over === i.k ? 0 : i.r && part ? 1 : i.gap && i.gap.months > 11 ? 2 : i.gap ? 9 : !even ? (first ? 2 : n % 5 === 0 ? 3 : 9) : n % 2 === 0 ? 3 : 9;
    if (rank < 9) want.push({ i, rank, t: rank === 0 ? (part ? gripLabel(i.r) : year) : rank === 1 ? `${i.r.months} mo.` : i.gap?.months > 18 ? i.gap.label.split(" to ").map((y) => `’${y.slice(2)}`).join("–") : `’${year.slice(2)}`, x: i.x + i.slot / 2, op: (1 - seg(i.o, 0, .4)) * seg(i.w, .3, .45) });
  }
  for (const n of want.sort((p, q) => p.rank - q.rank)) {
    const half = wide(n.t, 13, n.rank ? 400 : 600) / 2, x = clamp(n.x, G.L + half - 8, G.L + G.W - half + 8), op = n.op * (1 - seg(clear.half + half + 4 - Math.abs(x - clear.x), 0, 8)); if (n.op < .5 && !G.strip || op < .6 && !held && !sc.moving || placed.some((p) => Math.abs(p.x - x) < p.half + half + 5)) continue;
    placed.push({ x, half }); if (op > .01) put(years, `y${n.i.k}`, "text", { x: f1(x), y: f1(gy), "text-anchor": "middle", opacity: f1(op * 10) / 10, class: `${n.rank ? "" : "s"}${sc.lo ? " halo" : ""}` }, n.t);
  }
  return placed;
}
let w24 = null, overAt = 0, over = null, warm = null, perch = null, glide = false; // after the tab is let go: glide until it rests, and perch, where the list's name stood
function paint(sc) {
  S = sc; const L = layout(sc), top = L.top, page = L.page, busy = L.list.some((i) => i.o > 0 && i.o < 1);
  if (!G.strip) for (const n of sc.ticks) if (n.op > .02) { const y = L.base - n.at * L.pq, x = G.L - 9; if (n.id.startsWith("$0") && n.id.endsWith("~")) continue; put(back, `t${n.id}`, "path", { class: "tick", opacity: f1(n.op * 10) / 10, d: `M${f1(x)} ${f1(y)}h7` }); put(back, `t${n.id}t`, "text", { x: f1(x - 5), y: f1(y + 4.5), "text-anchor": "end", opacity: f1(n.op * 10) / 10 }, n.id.replace("~", "")); }
  // The ground is missing under a stretch with no return.
  let ground = "", from = G.L; for (const i of L.list) if (i.gap && i.w > .02) { ground += `M${f1(from)} ${f1(L.ground)}H${f1(i.x + 2)}`; from = i.x + i.slot - 2; } ground += `M${f1(from)} ${f1(L.ground)}H${f1(G.L + G.W)}`; if (G.strip) ground += `M${f1(G.L)} ${f1(L.base)}h${f1(G.W)}`;
  for (const i of [...L.list].sort((p, n) => p.o - n.o)) drawItem(sc, L, i); if (G.strip) drawItem(sc, L, page);
  put(floor, "ground", "path", { class: "ground", d: ground }); names_ = []; drawHoles(sc, L); drawReopened(sc, L);
  // The tab belongs to the open sheet: it stays under it, and in a long jump folds shut and opens with it.
  const far = sc.far && !G.strip, hx = (G.strip ? L.slotAt : far ? top.seam + top.rb * (2 + top.wB / 2) - top.ra * (2 + top.wA / 2) : L.seamAt) + sc.dx, half = gripWidth(top.r) / 2;
  const feet = G.strip || top.o < .88 || L.rr > .5 ? 0 : 24 + Math.max(...["A", "B"].map((s) => wide(`${sc.V[s].name} `, 16) + wide(brief(top.r[sc.view][s.toLowerCase()]), 16, 600) ));
  const taken = { x: clamp(hx, G.L + half, G.L + G.W - half), half: half + feet }; drawJoined(sc, L, taken, drawYears(sc, L, taken));
  for (const i of L.list) {
    if (over === i.k && i.o < .02 && i.r && !held) { const x = i.r[sc.view], up = x.a >= x.b, side = sideOf(sc.view, cur.part), p = side === "A" || side === "B" ? x[side].find((n) => n.id === cur.part) : null, v = p ? (sc.sub ? p.lines.find((n) => n.n === "24")?.v ?? 0 : p.v) : sc.V.gap.signed ? x.a - x.b : Math.abs(x.a - x.b); overAt = f1(clamp(i.x + i.slot / 2, G.L + 24, G.L + G.W - 24)); if (!p?.unknown) put(years, "over", "text", { x: f1(clamp(i.x + i.slot / 2, G.L + 24, G.L + G.W - 24)), y: f1(i.base - Math.max(i.a, i.b) * i.q - 10), "text-anchor": "middle", class: `t2 s halo ${p || sc.on100 ? "" : up ? "up" : "down"}` }, sc.on100 ? (owed(i.r) ? dollars(owed(i.r).all) : "nothing owned") : brief(v)); }
    if (i.r && !i.k.endsWith("~")) put(years, `hit${i.k}`, "rect", { class: "hit year", "data-year": i.k, x: f1(i.x), y: f1(G.strip ? G.ground - G.stripH - 6 : G.top - 10), width: f1(i.slot), height: f1(G.strip ? G.stripH + 50 : L.base + 40 - G.top + 10) });
  }
  said = []; const w = drawWords(sc, L, page); page.sunk = w.sunk; drawPoints(sc, L);
  drawHits(sc, L, page, w.hits); drawGrip(sc, L, page, w.hy, hx, far ? seg(top.o, .5, .92) : 1);
  sweep(); if (!busy) { tidy(years); tidy(words); }
}

/* ---------- the small drawing of the other pair ---------- */
const small = (hosp, view) => { const V = VIEWS[view], hi = Math.max(...hosp.list.map((r) => Math.max(r.v[V.A.total], r.v[V.B.total]))); return new Map(hosp.list.map((r) => [r.key, { w: r.months / 12, a: r.v[V.A.total] / hi, b: r.v[V.B.total] / hi }])); };
const smalls = (hosp) => Object.fromEntries(Object.keys(VIEWS).map((v) => [v, small(hosp, v)]));
function mini(node, m, W, H, spots) {
  const l = [...m.entries()].sort((p, q) => p[0].localeCompare(q[0])), u = W / sum(l.map(([, i]) => i.w)); let x = 0, sheets = "", up = "", down = "";
  for (const [n, [, i]] of l.entries()) { if (spots) x = spots[n][0]; const w = spots ? spots[n][1] - spots[n][0] : i.w * u, air = 1.6, lo = Math.min(i.a, i.b) * H, hi = Math.max(i.a, i.b) * H, r = `h${f1(Math.max(.3, w - air))}`; if (w > .4) { sheets += `M${f1(x + .8)} ${H}V${f1(H - lo)}${r}V${H}`; const c = `M${f1(x + .8)} ${f1(H - lo)}V${f1(H - Math.max(hi, lo + .8))}${r}V${f1(H - lo)}Z`; if (i.a >= i.b) up += c; else down += c; } x += w; }
  if (!node.firstChild) node.append(s("path", { class: "sheet" }), s("path", { class: "up" }), s("path", { class: "down" }), s("path", { class: "ground" }));
  node.setAttribute("viewBox", `0 0 ${W} ${H}`); node.setAttribute("width", W); node.setAttribute("height", H); [sheets, up, down, `M0 ${H}H${W}`].forEach((d, j) => node.children[j].setAttribute("d", d));
}
const miniBetween = (X, Y, t) => { const l = new Map(); for (const k of new Set([...X.keys(), ...Y.keys()])) { const p = X.get(k), z = Y.get(k), nil = { w: 0, a: 0, b: 0 }, a = p ?? nil, b = z ?? nil; l.set(k, { w: mix(a.w, b.w, t), a: mix(a.a, b.a, t), b: mix(a.b, b.b, t) }); } return l; };
const paintMini = (m) => { M = m; if (!app.hasAttribute("data-narrow")) for (const v in doors) mini(doors[v].pic, m[v], 84, 26); };

/* ---------- moving ---------- */
let over_ = null; const halt = () => { cancelAnimationFrame(raf); raf = 0; over_?.(); over_ = null; };
function go(to, ms = 560) {
  halt(); const from = S, m = smalls(cur.hosp), m0 = M, mine = from && from.ein === to.ein;
  if (still.matches || !from || !ms) { perch = null; glide = false; paint(to); paintMini(m); return Promise.resolve(); }
  const t0 = performance.now();
  return new Promise((done) => { over_ = done; (function step(now) {
    const t = clamp((now - t0) / ms, 0, 1); if (t < 1) { const e = ease(t), sc = between(from, to, e); sc.moving = !(from.view === to.view && from.on100 === to.on100 && mine); sc.t = e; paint(sc); if (!mine || !m0) paintMini(m0 ? { money: miniBetween(m0.money, m.money, e), balance: miniBetween(m0.balance, m.balance, e) } : m); raf = requestAnimationFrame(step); } else { raf = 0; perch = null; glide = false; paint(to); paintMini(m); over_ = null; done(); }
  })(t0); });
}
/** Holding the tab: it stays with the hand, and the nearest return opens over it. Fine words leave while it moves and come back when it rests. */
const centers = () => cur.hosp.list.map((r) => { const L = layout({ ...scene(cur.hosp, cur.view, r, ""), read: {} }), i = L.out.get(r.key); return G.strip ? i.x + i.slot / 2 : i.ox + G.OW / 2; });
const place = (c, p) => { const j = clamp(Math.floor(p), 0, Math.max(0, c.length - 2)); return c.length < 2 ? c[0] : mix(c[j], c[j + 1], p - j); };
function scrub(now) {
  const c = held.c; let j = 0; while (j < c.length - 2 && held.x > c[j + 1]) j++;
  const p = c.length < 2 ? 0 : clamp(j + (held.x - c[j]) / (c[j + 1] - c[j]), 0, c.length - 1), to = Math.round(p), dt = Math.min(40, now - held.t); held.t = now;
  if (to !== held.told) { held.told = to; const r = cur.hosp.list[to]; identity(r); respond(r); }
  held.q = still.matches ? to : Math.abs(to - held.q) < .004 ? to : held.q + (to - held.q) * (1 - Math.exp(-dt / 42)); held.to = to;
  held.rest = held.q === to && held.x === held.drawn ? held.rest + dt : 0; held.fade = clamp(held.fade + (held.rest > 140 ? 1 : -1) * dt / 110, 0, 1); held.drawn = held.x;
  const l = cur.hosp.list, sc = scene(cur.hosp, cur.view, (r) => Math.max(0, 1 - Math.abs(l.indexOf(r) - held.q)), cur.part, held.fade); sc.dx = place(c, p) - place(c, held.q); paint(sc);
  return held.rest > 400;
}
function hold(e, x) {
  if (e.type === "pointerdown" && e.button) return; halt(); const c = centers(), n = cur.hosp.list.indexOf(cur.r), now = c[n];
  held = { id: e.pointerId, c, off: G.strip ? 0 : e.clientX - now, x: x ?? now, q: n, fade: 1, rest: 0, t: performance.now(), moved: false }; if (G.strip && x === undefined) { held.off = e.clientX - now; } svg.setPointerCapture(e.pointerId);
  const tick = (t) => { if (!held) return; if (held.moved && !(held.rest > 400 && held.x === held.drawn)) scrub(t); raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick);
}
svg.addEventListener("pointerdown", (e) => { dragged = false; if (e.target.closest(".handle")) { e.preventDefault(); grip.firstChild.focus({ preventScroll: true, focusVisible: false }); hold(e); paint(S); } else if (G.strip && e.target.closest(".year")) { held = null; press = { x: e.clientX, y: e.clientY, e }; } });
let press = null;
svg.addEventListener("pointermove", (e) => {
  if (held?.id === e.pointerId && e.pointerType === "mouse" && !e.buttons) { drop(e); dragged = false; return; } // let go outside the window
  if (press && !held && Math.abs(e.clientX - press.x) > 6 && Math.abs(e.clientX - press.x) > Math.abs(e.clientY - press.y)) { hold(e, e.clientX); held.moved = true; press = null; }
  if (held?.id === e.pointerId) { const x = e.clientX - held.off; if (held.moved || Math.abs(x - held.x) > 2) { held.moved = true; held.x = x; } }
  else if (e.pointerType === "mouse") { const k = e.target.closest(".year")?.dataset.year ?? null, w = e.target.closest(".part")?.dataset.part ?? null; if (k !== over || w !== warm) { if (k !== over) table.point(k); over = k; warm = w; if (!raf) paint(S); } }
});
svg.addEventListener("pointerleave", () => { if (over || warm) { over = warm = null; table.point(null); if (!raf) paint(S); } });
let dragged = false, quick = false;
function drop(e) {
  press = null; if (held?.id !== e.pointerId) return; if (held.moved && held.drawn !== held.x) scrub(performance.now()); const { moved, to } = held; perch = moved ? held.y0 ?? null : null; glide = moved; held = null; cancelAnimationFrame(raf); raf = 0; if (!moved) { paint(S); return; }
  dragged = true; const r = cur.hosp.list[to ?? cur.hosp.list.indexOf(cur.r)]; S.far = false;
  if (r === cur.r) { identity(); respond(); } if (r === cur.r) go(scene(cur.hosp, cur.view, cur.r, cur.part), 220); else { quick = true; pick(r); }
}
svg.addEventListener("pointerup", drop); svg.addEventListener("pointercancel", drop);
svg.addEventListener("touchmove", (e) => { if (held) e.preventDefault(); }, { passive: false });
svg.addEventListener("click", (e) => {
  if (dragged) { dragged = false; return; } const p = e.target.closest(".part"), y = e.target.closest(".year");
  if (p?.dataset.lineOpen) line24(); else if (p) part(p.dataset.part); else if ("shut" in e.target.dataset) { if (cur.line) line24(); else if (cur.part) state.set({ part: "" }); } else if (y) { const r = cur.hosp.list.find((n) => n.key === y.dataset.year); if (r && r !== cur.r) pick(r); }
});
const pick = (r) => { over = warm = null; table.point(null); state.set({ year: r === cur.hosp.list.at(-1) ? "" : r.key }); };
const line24 = () => state.set({ line: cur.line ? "" : "24" });
const part = (id) => state.set({ part: cur.part === id ? "" : id, line: "", per: "" });
svg.addEventListener("keydown", (e) => {
  const l = cur.hosp.list, n = l.indexOf(cur.r);
  if (e.target.closest(".handle")) { const to = { ArrowLeft: n - 1, ArrowDown: n - 1, ArrowRight: n + 1, ArrowUp: n + 1, Home: 0, End: l.length - 1, PageDown: n - 5, PageUp: n + 5 }[e.key]; if (to === undefined) return; e.preventDefault(); const r = l[clamp(to, 0, l.length - 1)]; if (r !== cur.r) pick(r); }
  else if (e.target.closest(".part") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); const p = e.target.closest(".part"); if (p.dataset.lineOpen) line24(); else part(p.dataset.part); }
});
addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (cur?.line) line24(); else if (cur?.part) state.set({ part: "" }); });

/* ---------- the header: who filed, for which year, and the answer ---------- */
function identity(r = cur.r) {
  const w = cur.hosp.who; yearWord.textContent = spanOf(r); yearWord.setAttribute("aria-label", `${spanOf(r)}, change year`); const f = flags(r).filter((x) => !/months/.test(x));
  filerWord.textContent = w.filer; if (FILERS.length > 1) filerWord.setAttribute("aria-label", `${w.filer}, change filer`);
  filed.replaceChildren(h("span", { class: "by" }, "Form 990 filed by ", filerWord), h("span", { class: "nb" }, `EIN ${w.ein},`), " ", yearWord, f.length ? `, ${f.join(", ")}` : ""); covers.textContent = w.scoped;
}
/** Among the returns there are, the first year of the gap: as words, the return and its amount. */
function beginning() {
  const { hosp, view } = cur, first = hosp.first[view], l = hosp.list, V = VIEWS[view];
  if (!first) return view === "money" ? { none: true, words: `No return with expenses above revenue, ${l[0].year}–${l.at(-1).year}` } : null;
  return first === l[0] ? { first, words: `${V.gap.below ?? V.gap.down} in the earliest, ${gripLabel(first)}` } : { first, words: FIRST_[view], amount: cur.per && owed(first) ? dollars(owed(first).all) : fig(Math.abs(first[view].a - first[view].b)) };
}
/** The year shown, the year it is held against and the change, at the decimals where every row and every column follows from the figures shown. */
function figures(r) {
  const { view, part: id } = cur, V = VIEWS[view], x = r[view], f = refOf(r), was = f?.[view], side = sideOf(view, id), of = V[side]?.name?.toLowerCase(), p = of ? x[side].find((n) => n.id === id) : null, whole = side === "A" ? x.a : x.b;
  if (p && cur.line && p.lines.some((n) => n.subs)) { const l = p.lines.find((n) => n.subs), use = (k) => sum(l.subs.map((s) => s[k] ?? 0)); return { p, line: l, rows: [["Line 24, all other", brief(l.v)], [`Share of ${of}`, share(l.v, x.b)], ["For program services", share(use("program"), l.v)], ["For management", share(use("management"), l.v)]] }; }
  if (p) {
    const q = was && !was[`whole${side}`] ? was[side].find((n) => n.id === id) : null, known = q && !q.unknown && !p.unknown, k = known ? agree([[[p.v, -q.v], p.v - q.v]], app.clientWidth < 960 && Math.max(p.v, q.v) >= 999.95e6 ? 3 : 4) : 1;
    return { p, f, long: k > 3, unknown: f && !known, rows: [[p.name, fig(p.v, k), known && fig(q.v, k), known && change(p.v - q.v, k)], [`Share of ${of}`, share(p.v, whole), known && share(q.v, side === "A" ? was.a : was.b), known && ""]] };
  }
  const each = view === "balance" ? owed(r) : null, held_ = each && f ? owed(f) : null, against_ = (n, k) => [n, dollars(each[k]), f && (held_?.[k] ?? null) !== null && dollars(held_[k]), f && ((held_?.[k] ?? null) !== null ? moreBy(each[k] - held_[k]) : held_ ? "not held" : "nothing owned")].map((c) => (c === false ? "" : c));
  if (cur.per && each) return { f, per: true, gap: x.a - x.b, up: true, rows: [...(each.borrowed === null ? [] : [against_("Bonds and loans", "borrowed"), against_("Everything else owed", "rest")]), against_("Owed per $100 owned", "all")] };
  const gap = x.a - x.b, then = was && was.a - was.b, up = gap >= 0, both = !f || V.gap.signed || up === then >= 0, sgn = V.gap.signed || !both ? (v) => v : Math.abs, lows = ["A", "B"].map((s) => (x[`whole${s}`] ? 0 : sum(x[s].map((q) => Math.min(0, q.v))))), tot = [x.a, x.b];
  const most = app.clientWidth < 960 && Math.max(x.a, x.b, was?.a ?? 0, was?.b ?? 0) >= 999.95e6 ? 3 : 4, now = [[[x.a, -x.b], gap], ...tot.map((t, n) => [[t - lows[n], lows[n]], t])], across = (a, b) => [[a, -b], a - b], pairs_ = f ? [[x.a, was.a], [x.b, was.b], [sgn(gap), sgn(then)]].map((n) => across(...n)) : [];
  // One number of decimals for the table when one will do; if not, dollars in full only on the row that needs them.
  const all_ = agree([...now, ...(f ? [[[was.a, -was.b], then]] : []), ...pairs_], most), k = all_ < 4 ? all_ : agree(now, most), row = (n, a, b) => { const d = f && all_ > 3 ? Math.max(k, agree([across(a, b)], most)) : k; long_ ||= d > 3; return [n, fig(a, d), f && fig(b, d), f && change(a - b, d)]; }; let long_ = false; const few = app.clientWidth < 960 && k > 3 ? 1 : k;
  // A sheet with a part below zero stands taller than its total: the row says by how much.
  const rows = [...["A", "B"].map((s, n) => row([V[s].name, lows[n] < 0 ? `${fig(tot[n] - lows[n], few)} less ${fig(-lows[n], few)} below zero` : ""], tot[n], was?.[s.toLowerCase()])), row(both ? (up ? V.gap.up : V.gap.down) : V.gap.net, sgn(gap), f && sgn(then)), ...(each ? [against_("Owed per $100 owned", "all")] : [])]; return { f, long: long_, gap, up, rows };
}
function respond(r = cur.r) {
  const F = figures(r), { f } = F, now = gripLabel(r), b = beginning(), thenName = f && cur.view === "money" && r.months < 11 && f.months >= 11 ? `${f.months} mo. to ${ended(f)}` : f && gripLabel(f), hue = F.p ? null : F.up ? "up" : "down";
  const then = f && h("button", { type: "button", class: "k-word", "data-act": "against", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `${gripLabel(f)}, choose another year to compare` }, thenName);
  tally.replaceChildren(h("table", { class: F.long ? "long" : null }, h("thead", {}, h("tr", {}, h("td"), h("th", { scope: "col", class: r.months < 11 ? "short" : null }, f || F.line ? now : `${now}, the earliest`), f && h("th", { scope: "col" }, then), f && h("th", { scope: "col" }, "Change"))),
    h("tbody", {}, F.rows.map(([name, a, was, d], n) => h("tr", { class: F.per ? (n === F.rows.length - 1 ? "gap" : null) : !F.p && n === 2 ? `gap ${hue}` : F.p && !n ? "gap" : null }, h("th", { scope: "row" }, !F.per && n === 3 ? h("button", { type: "button", class: "ev-act", "data-act": "per" }, name) : Array.isArray(name) ? [name[0], name[1] && h("small", {}, name[1])] : name === "Net assets" ? h("span", { class: "nb" }, name) : name), h("td", {}, a), !f ? null : F.unknown ? !n && h("td", { colspan: 2, rowspan: 2, class: "unknown" }, "not in our collection") : [h("td", {}, was), h("td", {}, d)])))));
  // On a wide page the first year is marked on the row of returns, so it stands here only where the row is below the fold or has no room for it.
  const tell = b && !F.p && (b.none || !b.amount || b.first === r || app.clientWidth < 960 || cur.tell === 2); began_.hidden = !tell;
  if (tell) began_.replaceChildren(b.amount && b.first !== r ? `First ${low_[cur.view]}` : b.words, ...(b.amount && b.first !== r ? [" ", h("span", { class: "nb" }, h("button", { type: "button", class: "at-year", "data-act": "first" }, gripLabel(b.first)), " ", h("b", {}, b.amount))] : []));
  detail.replaceChildren(...(F.line ? [link(/\.zip$/.test(r.url) ? `The return, file ${r.id} in this IRS archive` : "The return, IRS data file", r.url)] : []));
  compare.hidden = !f || !!cur.line || cur.per; dollars_.hidden = !cur.per; compare.textContent = cur.on ? "Hide the changes" : "Show every change"; compare.setAttribute("aria-pressed", String(cur.on));
}
/** What the page shows, in words to quote. */
function cite() {
  const { r, hosp, view } = cur, w = hosp.who, V = VIEWS[view], l = hosp.list, F = figures(r), { f, rows, p } = F, b = beginning(), low = (t) => t[0].toLowerCase() + t.slice(1), name = (n) => (Array.isArray(n) ? n[0] : n), when = spanOf(r), who = w.filer === hosp.name ? `${hosp.name} (EIN ${w.ein})` : `${hosp.name}, on the return filed by ${w.filer} (EIN ${w.ein})`, against_ = f && (r.months < 11 && f.months >= 11 ? `the ${f.months} months ended ${ended(f)}` : gripLabel(f)), out = [];
  if (F.line) out.push(`${who}, ${when}: Part IX line 24, all other expenses, ${rows[0][1]}, ${rows[1][1]} of expenses, in ${F.line.subs.length} ${F.line.subs.length === 1 ? "amount" : "amounts"}; ${rows[2][1]} for program services and ${rows[3][1]} for management.`);
  else if (F.per) { const [all] = rows.slice(-1), k = rows.length > 1; out.push(`${who}, ${when}: ${all[1]} owed per $100 owned${k ? `, ${rows[0][1]} of it bonds and loans and ${rows[1][1]} everything else` : ""}.`, f && all[2] ? `${against_}: ${all[2]}${k && rows[0][2] ? `, ${rows[0][2]} of it bonds and loans` : ""}; change ${all[3].replace(/^no change$/, "none")}.` : ""); }
  else if (p) out.push(`${who}, ${when}: ${low(p.name)} ${rows[0][1]}, ${rows[1][1]} of ${V[sideOf(view, cur.part)].name.toLowerCase()}.`, f && (F.unknown ? `${against_} is not divided this way in our collection.` : `${against_}: ${rows[0][2]}, ${rows[1][2]}; change ${rows[0][3].replace(/^no change$/, "none")}.`));
  else {
    const [A, B, G_] = rows, pct = view === "money" && r.money.a > 0 ? share(Math.abs(F.gap), r.money.a) : "", both = name(G_[0]) !== V.gap.net || V.gap.signed;
    out.push(`${who}, ${when}: ${low(name(A[0]))} ${A[1]}${A[0][1] ? ` (${A[0][1]})` : ""}, ${low(name(B[0]))} ${B[1]}${B[0][1] ? ` (${B[0][1]})` : ""}, ${low(G_[0])} ${G_[1]}${pct && both ? `, ${pct} of revenue` : ""}.`, f ? `Change from ${against_}: ${low(name(A[0]))} ${A[3]}, ${low(name(B[0]))} ${B[3]}, ${low(G_[0])} ${G_[3]}.` : "It is the earliest return here.");
  }
  if (!p && b) out.push(b.none ? `None of the ${l.length} returns here, ${ended(l[0])} to ${ended(l.at(-1))}, has expenses above revenue.` : b.amount ? `First year ${low(FIRST_[view]).slice(11)} among the ${l.length} returns here, ${ended(l[0])} to ${ended(l.at(-1))}: ${gripLabel(b.first)}, ${b.amount}.` : `${V.gap.below ?? V.gap.down} already in the earliest of the ${l.length} returns here, ${gripLabel(b.first)}.`);
  if (hosp.missing.length) out.push(`No return here for ${hosp.missing.map((m) => m.span).join(", ")}.`);
  if (view === "balance" && !p && !F.line && r.reopens) { const { a, b, from } = r.reopens; out.push(`This return opens with ${[["assets", a], ["debts", b]].filter(([, v]) => Math.abs(v) >= 1000).map(([n, v]) => `${n} ${full(Math.abs(v))} ${v > 0 ? "above" : "below"}`).join(" and ")} what the return for ${gripLabel(from)} closed with.`); }
  const mark = flags(r).filter((x) => !/months/.test(x)); if (mark.length) out.push(`This return was ${mark.join(" and ")}.`);
  out.push(`${w.scope}.`, view === "money" ? "The total result on Form 990, not operating result or cash flow, in dollars of each year." : "Debts are all liabilities, on the last day of the year, in dollars of that year.", `Internal Revenue Service, Form 990, file ${r.id}.`); return out.filter(Boolean).join(" ");
}
/** One list of the returns, for the year shown and for the year it is held against. */
function yearRows(now, pickOne, not) {
  const rows = [], V = VIEWS[cur.view], first = cur.hosp.first[cur.view], last = cur.hosp.list.at(-1);
  for (const r of cur.hosp.list) {
    for (const m of cur.hosp.missing.filter((n) => n.before === r)) rows.push(h("button", { type: "button", class: "k-row", disabled: true, "data-missing": m.year }, h("span", { class: "yr" }, m.label), h("span", { class: "tag" }, `no return for ${m.months} months`)));
    if (r === not) continue; const x = r[cur.view], gap = x.a - x.b, notes = [r === last && (cur.hosp.ended ? "last here" : "latest"), r === cur.hosp.list[0] && "earliest here", r === first && r !== cur.hosp.list[0] && FIRST_[cur.view].replace("First", "first"), ...flags(r)].filter(Boolean);
    rows.push(h("button", { type: "button", class: "k-row", "aria-pressed": String(r === now), "data-key": r.key, onclick: () => { closeSheet(true); pickOne(r); } }, h("span", { class: "yr" }, ended(r)), h("span", { class: "tag" }, notes.join(", ")), h("span", { class: `amt ${gap < 0 ? "down" : "up"}` }, brief(gap))));
  }
  return h("div", { class: "years", role: "dialog", "aria-label": "Years" }, h("p", { class: "k-heads" }, h("span", { class: "yr" }, "Year ended"), h("span", { class: "tag" }), h("span", { class: "amt" }, V.gap.net)), rows.reverse());
}
const years_ = () => openSheet(yearWord, yearRows(cur.r, (r) => { if (r !== cur.r) pick(r); }));
const against = (by) => openSheet(by, yearRows(refOf(cur.r), (r) => { state.set({ against: r === cur.hosp.list[cur.hosp.list.indexOf(cur.r) - 1] ? "before" : r.key }); says.querySelector("[data-act=against]")?.focus({ preventScroll: true, focusVisible: false }); }, cur.r));

/** The filers whose returns have covered this hospital, with the years each did. */
const filers_ = () => openSheet(filerWord, h("div", { role: "dialog", "aria-label": "Filers" }, FILERS.map(([ein, name, years_]) => h("button", { type: "button", class: "k-row filer", "aria-pressed": String(ein === cur.hosp.ein), onclick: () => { closeSheet(true); if (ein !== cur.hosp.ein) state.set({ filer: ein, part: "", line: "", year: "", against: "" }); } }, h("span", {}, name), h("span", { class: "amt" }, years_)))));

/* ---------- source ---------- */
function source() {
  const r = cur.r, w = cur.hosp.who, links = [w.parent && w.parent.url && w.parent.from && [`Joined ${w.parent.name}, ${dated(w.parent.from)}`, w.parent.url], ...w.names.filter((n) => n.url).map((n) => [`Formerly ${n.name}${n.until ? `, until ${dated(n.until.split("/").at(-1))}` : ""}`, n.url])].filter(Boolean);
  return {
    cite: cite(), from: [`IRS Form 990, filed by ${w.filer}, EIN ${w.ein}.`, [link(`Return, ${spanOf(r)}${r.first ? ", filed again" : ""}`, r.url)], r.first && [link(`Return, ${spanOf(r)}, first filed`, r.first.url), r.differs ? `, with revenue ${full(r.first.v.revenue)}, expenses ${full(r.first.v.expenses)} and net assets ${full(r.first.v.net)}` : ""], ["IRS Tax Exempt Organization Search and public mirrors of IRS returns. ", link("Form 990 at the IRS", "https://www.irs.gov/charities-non-profits/form-990-series-downloads")], ...links.map(([t, u]) => [link(t, u)])],
    counted: [cur.view === "money" ? "Part I lines 8 to 19, with Parts VIII and IX, in dollars of that year." : "Part I lines 20 to 22, with Parts X and XI. Debts are all liabilities.", cur.per && "Owed per $100 owned is Part X line 26 divided by line 16. Bonds and loans are lines 20 and 22 to 24.", "Names on Part IX lines 24a to 24e, and the amended mark, are read from each return’s own file, December 24, 2026.", w.sites.length > 1 && `Sites are those whose price files carry this EIN today: ${w.sites.join(", ")}.`, r.marked === null && !r.first && "This return is a scanned copy; whether it was amended is not recorded here.", (r[cur.view].wholeA || r[cur.view].B.some((p) => p.unknown)) && "This return’s lines are not in our collection."] };
}

/* ---------- the page follows the address ---------- */
/** Everything set again where it stands, for a new size of window or a line that must say more. */
let fitted = ""; const again = () => { halt(); held = perch = null; glide = false; respond(); measure(); raf = 0; paint(scene(cur.hosp, cur.view, cur.r, cur.part)); paintMini(smalls(cur.hosp)); };
/** The key to what is drawn. A bar where a return reopens is named beside it, and here only where there was no room. */
function keys() {
  const { view, r } = cur, x = r[view], V = VIEWS[view]; legend.items([{ id: "up", mark: markOf.up(), name: view === "money" ? V.gap.up : "Net assets" }, { id: "down", mark: markOf.down(), name: view === "money" ? V.gap.down : V.gap.below }, ...(cur.per ? [] : [{ id: "both", mark: markOf.both(), name: view === "money" ? "Revenue matched by expenses" : "Assets matched by debts" }]), ...["A", "B"].filter((s) => !cur.per && !x[`whole${s}`] && x[s].some((n) => n.v < 0)).map((s) => ({ id: `below${s}`, mark: markOf.below(s), name: `${V[s].name} below zero` })), ...(cur.bar ? [{ id: "reopen", mark: markOf.reopen(), name: "Next return opens higher or lower" }] : []), ...(cur.on && refOf(r) ? [{ id: "level", mark: markOf.level(), name: `Totals, ${ended(refOf(r))}` }] : [])]);
}
const kept = new Map(), returnsOf = (ein) => { if (!kept.has(ein)) { const job = get(`${host.dataset.from}/${ein}`).then(gather); kept.set(ein, job); job.catch(() => kept.delete(ein)); } return kept.get(ein); };
let turn = 0, shownRows = "";
async function render(v) {
  const me = ++turn, hosp = await returnsOf(FILERS.some(([ein]) => ein === v.filer) ? v.filer : HOME); if (me !== turn) return;
  const view = Object.hasOwn(VIEWS, v.view) ? v.view : "money", l = hosp.list, want = /^\d{4}/.test(v.year) ? String(v.year) : "", r = !want ? l.at(-1) : l.find((n) => n.key === want) ?? l.reduce((p, n) => (Math.abs(n.year - want.slice(0, 4)) < Math.abs(p.year - want.slice(0, 4)) ? n : p));
  closeSheet();
  const side = sideOf(view, v.part), x = r[view], p = side && side !== "gap" && !x[`whole${side}`] ? x[side].find((n) => n.id === v.part && n.v) : null, was = cur, ref = v.against === "before" || l.some((n) => n.key === v.against) ? v.against : "";
  cur = { hosp, view, r, part: side === "gap" || p ? v.part : "", line: v.line === "24" && p?.lines.some((n) => n.subs?.length) ? "24" : "", against: ref, on: !!ref && (ref !== "before" || r !== l[0]) }; cur.per = view === "balance" && !cur.part && String(v.per) === "100" && !!owed(r); if (cur.per) cur.on = false;
  for (const id in doors) { const b = doors[id].button; b.classList.toggle("other", id !== view); b.setAttribute("aria-pressed", String(id === view)); } if (was && !(was.hosp === hosp && was.view === view && was.part === cur.part && was.line === cur.line && was.against === cur.against && was.per === cur.per)) queueMicrotask(() => { if (me === turn) announce(cite().match(/^.*?\d\. |^.*/)[0]); }); acts.changed(hosp.ein !== HOME || view !== "money" || r !== l.at(-1) || !!cur.part || !!cur.against || cur.per); app.dataset.view = view;
  keys();
  identity(); respond(); const foot = G?.foot, wide_ = G?.H; measure();
  const sig = `${hosp.ein}|${cur.against}|${cur.on ? r.key : ""}`; if (sig !== shownRows) { shownRows = sig; table.set({ rows: table.rowsFor(hosp), chosen: r.key }); } else table.choose(r.key);
  const to = scene(hosp, view, r, cur.part);
  if (!was) { if (!still.matches) { S = scene(hosp, view, null, "", 0); } go(to).catch((e) => fail(app, e)); ready(app, state); return; } // not waited for: a reader may choose while it draws itself
  if (S && foot !== G.foot) S = { ...S, D: S.D }; const ms = quick ? 220 : 560; quick = false; go(to, ms);
}
async function begin() {
  app.append(head, svg, h("div", { class: "legend" }, legend.el), acts.el);
  await near(state); await Promise.all([returnsOf(FILERS.some(([ein]) => ein === state.value.filer) ? state.value.filer : HOME), faces(400, 600)]); host.append(app); await render(state.value); mend(state, () => ({ filer: cur.hosp.ein, view: cur.view, year: cur.r === cur.hosp.list.at(-1) ? "" : cur.r.key, part: cur.part, line: cur.line, against: cur.against, per: cur.per ? "100" : "" })); state.subscribe((v, changed) => { if (changed?.length === 1 && changed[0] === "list") return; if (changed === null && v.list !== table.isOpen) v.list ? table.open(acts.list, { quiet: true }) : table.close(); render(v).catch((e) => fail(app, e)); });
  let size; addEventListener("resize", () => { cancelAnimationFrame(size); size = requestAnimationFrame(() => { const now = `${document.body.clientWidth}|${coarse.matches ? "" : innerHeight}`; /* the bars of a phone come and go as it scrolls */ if (document.body.clientWidth < 120 || now === fitted) return; fitted = now; again(); }); });
  if (state.value.list) { table.open(acts.list, { quiet: true }); again(); ready(app, state); }
}
begin().catch((e) => fail(app, e));
