import { resourceBase } from "../shared/edition.js";
import { q, createState, h, s, fmt, ready, fail, announce } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list, key, figure, download, gapMark, isGap } from "../shared/evidence.js";
import { CELLS, CAUSES, INSIDE, said, cause, partsOf, book, WITHHELD, UNLISTED, NONE } from "./data.js";
import { plan, cells, around, stage, wide } from "./stage.js";

const app = document.querySelector("#app"), HOME = { year: 2024, cause: "overdose", from: 2012, place: "", list: "" }, state = createState(HOME);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let B, places, names, src, L, st, boxes = {}, pointed = null, drawn = false, moved = 0, geo;
const num = (n) => fmt.n(n), count = (y, id) => B.count(y, id, st.place), city = (y, id) => (st.place ? null : B.city(y, id));
/** The 18 districts added up. A remainder has no such sum, because the counts withheld would fall into it. The page sets that sum against the City's count only while the list of districts is open. */
const dist = (y, id) => (st.place || id in INSIDE ? count(y, id) : B.count(y, id, "sum")), split = () => !st.place && !(st.cause in INSIDE) && st.list === "districts";
/** What the bars stand for: the City's count of the whole city, or of one district; the districts added up while they are set against it. */
const main = (y, id) => (split() ? dist(y, id) : count(y, id)), soon = (y) => (st.place || split() ? B.early.has(y) : B.cityEarly(y));
const tight = (v) => (isGap(v) ? v.word : v.low !== undefined ? `≥${said1(v.low)}` : said1(v)), said1 = (n) => (Number.isInteger(n) ? num(n) : `${fmt.n(n, 1)}%`), deaths = (v) => (isGap(v) ? v.word : figure(v, ["death", "deaths"]));
/** The most deaths withheld counts can hold: each is under 10. */
const MOST = (x) => 9 * x.held;
const where = () => (st.place ? names.get(st.place) : "Philadelphia"), called = (c) => (st.place && c.says) || c.name, citySource = () => src["regional:philadelphia-vital-citywide"];
const share = (y, id) => { const x = count(y, id), all = count(y, "all").n; return isGap(x.v) ? x.v : x.v.low !== undefined ? { low: 100 * x.n / all, high: null } : 100 * x.n / all; };

/* ---------- the parts that stay ---------- */
const placeWord = h("button", { type: "button", class: "k-word", id: "place", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => placeSheet() });
const title = h("h1", {}, "Causes of death in ", placeWord), ask = h("div", { id: "answer" }), sub = h("p", { id: "sub" });
const defs = s("defs", {}, s("pattern", { id: "hatch", width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 1.3, height: 4, style: "fill:var(--c)" })), s("pattern", { id: "veil", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 1.8, height: 5, style: "fill:var(--paper)" })));
const svg = s("svg", { id: "draw", "aria-hidden": "true" }, defs), show = stage(svg), hands = h("div", { id: "hands" }), note = h("div", { id: "note" }), keys = h("div", { id: "key" }), legend = key({ items: [] });
keys.append(legend.el); const yearHands = new Map(), lowHands = new Map(), cellHands = new Map();

/* ---------- drawing ---------- */
let aside = [], detail = {};
function label(c, box, text) { // the longest form that fits, inside the block with air around it
  const big = box.h >= 52 && !L.phone, px = big ? 16 : 13, forms = [[c.name, text]], hot = partsOf(st.cause).includes(c.id);
  if (big) for (const [a, b] of forms) if (Math.max(wide(a, 16, hot), wide(b, 16, hot)) <= box.w - 22) return { px, rows: [a, b] };
  if (box.h >= 13) for (const [a, b] of forms) if (wide(`${a}  ${b}`, 13, hot) <= box.w - 14) return { px: 13, rows: [`${a}\u2002${b}`] };
  if (box.h >= 40) for (const [a, b] of forms) if (Math.max(wide(a, 13, hot), wide(b, 13, hot)) <= box.w - 16) return { px: 13, rows: [a, b] };
  const name = c.name; if (box.h >= 13 && wide(name, 13, hot) <= box.w - 10) return { px: 13, rows: [name], bare: true };
  if (box.w >= 18) for (const t of [`${name}\u2002${text}`, name]) if (wide(t, 13, hot) <= box.h - 9) return { px: 13, rows: [t], down: true, bare: t === name };
  return null;
}
function draw(move = true) {
  const { years } = B, open = st.year, sel = st.cause, chosen = cause(sel), parts = partsOf(sel), top = Math.max(...years.map((y) => count(y, "all").n));
  const given = { W: app.clientWidth, H: innerHeight, years, open, top, total: (y) => count(y, "all").n, split: split() }; L = plan(given); placeWord.textContent = where(); figures();
  title.classList.toggle("mid", L.phone && L.W >= 700); title.style.maxWidth = `${L.W - 2 * L.M}px`; ask.style.width = `${L.askW}px`; ask.classList.toggle("big", L.big); ask.classList.toggle("small", !L.phone && L.askW < 345); sub.textContent = `Resident deaths, ${years[0]}–${years.at(-1)} · 2025 preliminary`;
  if (L.phone) L = plan({ ...given, titleH: title.offsetHeight, askH: ask.offsetHeight });
  app.style.height = `${L.height}px`; svg.style.setProperty("--c", `var(--g${chosen.hue})`); app.style.setProperty("--k-margin", `${L.M}px`);
  Object.assign(title.style, { left: `${L.M}px`, top: `${L.title}px` }); Object.assign(sub.style, { left: `${L.M}px`, top: `${L.sub}px` }); Object.assign(ask.style, { left: `${L.M}px`, top: `${L.ask}px` });
  const most = Math.max(1, ...years.map((y) => Math.max(main(y, sel).n, split() ? city(y, sel) ?? 0 : 0))), was = boxes; boxes = {};
  for (const y of years) {
    const c = L.col[y], is = y === open, early = soon(y), v = main(y, sel), up = split() ? city(y, sel) : null, all = boxes[y] = cells(L, y, (yy, id) => B.count(yy, id, st.place), sel);
    for (const k of CELLS) { const b = all[k.id], g = b.w > 3 && b.h > 3 ? 1 : b.w > 1 && b.h > 1 ? .4 : 0; show.put(`c:${k.id}:${y}`, "cells", { ...b, w: b.w - g, h: b.h - g }, { cls: `cell${parts.includes(k.id) ? " hit" : pointed === k.id ? " at" : ""}`, hue: k.hue, from: {} }); }
    if (early) show.put(`v:${y}`, "veils", c, { cls: "veil", from: {} });
    // the chosen cause, set down on the lower floor
    const H = (n) => n / most * L.barMax, block = around(all, sel), start = was[y] ? around(was[y], sel) : block;
    const bar = (n) => (L.phone ? { x: L.bx, y: c.y + 5, w: H(n), h: 19 } : { x: L.low1[y], y: L.B - H(n), w: L.bw, h: H(n) }), solid = bar(v.n), hot = is || y === st.from;
    {
      show.put(`b:${sel}:${y}`, "bars", solid, { cls: hot ? "bar" : "bar rest", hue: chosen.hue, from: drawn ? start : {}, leave: () => around(boxes[y], sel) });
      if (up !== null) { const o = bar(up); show.put(`o:${sel}:${y}`, "bars", { x: o.x + .75, y: o.y + .75, w: o.w - 1.5, h: o.h - 1.5 }, { cls: `city${B.cityEarly(y, sel) ? " early" : ""}`, hue: chosen.hue }); }
      if (early && v.n) show.put(`w:${sel}:${y}`, "bars", solid, { cls: "veil" });
    }
    // words
    const mid = c.x + L.w / 2, mid2 = L.phone ? 0 : L.low1[y] + L.bw / 2;
    if (L.phone) {
      show.put(`y:${y}`, "words", { x: 20, y: c.y + 19 }, { text: String(y), cls: `y${is ? " big" : ""}`, from: {} }); show.put(`t:${y}`, "words", { x: c.x, y: c.y + c.h + 15 }, { text: num(count(y, "all").n) });
      const yy = c.y + 19; if (up !== null) show.put(`u:${y}`, "words", { x: L.cityX, y: yy }, { text: num(up), cls: "e" }); numeral(y, v, L.numX, yy, hot ? "e y" : "e");
    } else {
      show.put(`y:${y}`, "words", { x: mid, y: L.F + 20 }, { text: L.w < 31 ? "’" + String(y).slice(2) : String(y), cls: `y${is ? " m on" : " m"}`, from: {} });
      const t = num(count(y, "all").n); if (!is && (wide(t) <= L.w + L.gap - 4 || (y === years[0] && open !== years[1]) || count(y, "all").n === top)) show.put(`t:${y}`, "words", { x: Math.max(mid, L.M + wide(t) / 2), y: c.y - 7 }, { text: t, cls: "m" });
      if (up !== null) show.put(`u:${y}`, "words", { x: mid2, y: bar(up).y - 6 }, { text: num(up), cls: hot ? "m y" : "m" }); numeral(y, v, mid2, split() ? L.B + 36 : L.B - H(v.n) - 6, hot ? "m y" : "m");
      show.put(`k:${y}`, "words", { x: mid2, y: L.B + 19 }, { text: String(y), cls: hot ? "m y" : "m", from: {} });
      if (early && !is && L.w > 60) show.put(`p:${y}`, "words", { x: mid, y: L.F + 37 }, { text: "preliminary", cls: "m" });
    }
  }
  if (!L.phone) svg.dataset.steps = new Set(years.slice(1).map((y, i) => Math.round(L.low1[y] - L.low1[years[i]]))).size === 1 ? "same" : "different"; // the lower bars, for the checks
  if (!L.phone) { show.put("floor", "veils", { x: L.M, y: L.F, w: L.W - 2 * L.M, h: 1 }, { cls: "line" }); show.put("base", "veils", { x: L.M, y: L.B, w: L.W - 2 * L.M, h: 1 }, { cls: "line" }); }
  else { show.put("h1", "words", { x: L.x0, y: L.heads }, { text: "All deaths", cls: "y" }); if (split()) show.put("h2", "words", { x: L.cityX, y: L.heads }, { text: "Citywide", cls: "e y" }); show.put("h3", "words", { x: L.numX, y: L.heads }, { text: split() ? "Districts" : "Deaths", cls: "e y" }); }
  if (!L.phone && st.from !== open) { const x = L.col[st.from].x + L.w / 2; show.put("from", "words", { x: x - 16, y: L.F + 24, w: 32, h: 2 }, { cls: "line" }); if (![st.from, st.from + 1].some((y) => soon(y) && y !== open)) show.put("than", "words", { x, y: L.F + 38 }, { text: "compared", cls: "m" }); }
  detail = cells(L, open, (yy, id) => B.count(yy, id, st.place), sel, true);
  show.put("composition", "words", { x: L.detail.x, y: L.detail.y - 32 }, { text: `${open} · Shares of all deaths`, cls: "y" });
  for (const k of CELLS) {
    const box = detail[k.id];
    show.put("detail:" + k.id, "cells", { ...box, w: Math.max(0, box.w - 1), h: Math.max(0, box.h - 1) },
      { cls: "cell" + (parts.includes(k.id) ? " hit" : ""), hue: k.hue });
  }
  const out = []; // the causes whose block has no room for the name: they are named over the year, the chosen one first
  for (const k of CELLS) {
    const box = detail[k.id], t = label(k, box, tight(count(open, k.id).v)); if (isGap(count(open, k.id).v) || !count(open, k.id).n) continue; if (!t || (t.bare && k.id === sel)) out.push(k); if (!t) continue; const hot = parts.includes(k.id) ? " on" : "";
    if (t.down) { show.put(`l:${k.id}:${t.rows[0]}:${open}`, "words", { x: box.x + box.w / 2 - 4.5, y: box.y + 5 }, { node: () => s("text", { transform: "rotate(90)" }, t.rows[0]), cls: `down${hot}` }); continue; }
    t.rows.forEach((r, i) => show.put(`l:${k.id}:${i}:${open}`, "words", { x: box.x + (t.px === 16 ? 11 : 8), y: t.rows.length > 1 ? box.y + (t.px === 16 ? 23 : 17) + i * (t.px === 16 ? 21 : 17) : box.y + box.h / 2 + 4.5 }, { text: r, cls: `${t.px === 16 ? "b" : ""}${hot}` }));
  }
  aside = out.sort((a, b) => (b.id === sel) - (a.id === sel) || count(open, b.id).n - count(open, a.id).n).map((k) => ({ k, t: `${k.name} ${tight(count(open, k.id).v)}` })); head();
  if (move) moved = performance.now(); show.run(move && drawn && !calm.matches ? 560 : 0); drawn = true;
  reach(); tell(); explain();
}
function numeral(y, v, x, yy, cls) { // a figure, or the mark for why there is none
  if (isGap(v.v)) show.put(`g:${v.v.gap}:${y}`, "words", { x: cls[0] === "e" ? x - 14 : x - 7, y: yy - 12 }, { node: () => gapMark(v.v, 14) });
  else show.put(`n:${st.cause}:${y}`, "words", { x, y: yy }, { text: tight(v.v), cls });
}
/** Over the open year: its total, or the cause being pointed at. */
function head(now) {
  const c = L.detail, k = pointed && cause(pointed), x = count(st.year, pointed ?? "all").v, late = soon(st.year), px = L.phone ? 13 : 16, whole = L.phone ? L.W - 40 : c.w, room = whole - (aside[0]?.k.id === st.cause && !k ? wide(aside[0].t, 13, true) + 18 : 0),
    all = `${num(count(st.year, "all").n)} deaths`, forms = [`${all}, all causes${late ? ", preliminary" : ""}`, `${all}${late ? ", preliminary" : ""}`, all],
    part = k && tight(share(st.year, k.id)), says = !k ? forms : isGap(x) ? [`${k.name} ${x.word}`] : [`${k.name} ${tight(x)}, ${part} of deaths`, `${k.name} ${tight(x)}, ${part}`, `${k.name} ${tight(x)}`],
    t = says.find((f) => wide(f, px, true) <= room) ?? says.at(-1);
  if (now) { for (const a of aside) show.say(`side:${a.k.id}:${st.year}`, k ? "" : a.t); return show.say(`head:${st.year}`, t); }
  let right = L.phone ? L.W - 20 : c.x + c.w, left = (L.phone ? 20 : c.x) + wide(t, px, true) + 18;
  aside = aside.filter((a) => { const own = a.k.id === st.cause, w = wide(a.t, 13, own); if (right - w < left - 1) return false; show.put(`side:${a.k.id}:${st.year}`, "words", { x: right, y: c.y - 9 }, { text: k ? "" : a.t, cls: `e own${own ? " y" : ""}`, hue: a.k.hue }); right -= w + 14; return true; });
  show.put(`head:${st.year}`, "words", { x: c.x, y: c.y - 9 }, { text: t, cls: L.phone ? "y" : "b y" });
}
/** Buttons over the marks. A thin band gets a target of 24px, and the thinner one lies on top. */
function reach() {
  for (const y of B.years) {
    let b = yearHands.get(y); const is = y === st.year, c = L.col[y];
    if (!b) { b = h("button", { type: "button", "data-year": y, onclick: () => state.set({ year: y }), onkeydown: (e) => step(e, B.years, y, (n) => { state.set({ year: n }); yearHands.get(n).focus(); }) }); yearHands.set(y, b); hands.append(b); }
    b.setAttribute("aria-pressed", is); b.tabIndex = is ? 0 : -1; b.setAttribute("aria-label", `${y}: ${called(cause(st.cause))}, ${split() && city(y, st.cause) !== null ? `${figure(city(y, st.cause), ["death", "deaths"])} citywide, ${tight(dist(y, st.cause).v)} from districts` : `${deaths(count(y, st.cause).v)}${st.place ? "" : " citywide"}`}; all causes ${num(count(y, "all").n)}`);
    const r = L.phone ? [0, c.top, L.W, 40] : [c.x - L.gap / 2, c.y - 22, c.w + L.gap, L.F + 28 - c.y + 22]; set(b, r);
    let u = lowHands.get(y); if (!u) { u = h("div", { "aria-hidden": "true", "data-low": y, onclick: () => state.set({ year: y }) }); lowHands.set(y, u); hands.append(u); }
    u.hidden = L.phone; if (!L.phone) set(u, [L.low1[y] - (L.step - L.bw) / 2, L.B - L.barMax - 8, L.step, L.barMax + 32]);
  }
  for (const k of CELLS) {
    let b = cellHands.get(k.id); const box = detail[k.id], on = partsOf(st.cause).includes(k.id), x = count(st.year, k.id);
    if (!b) { b = h("button", { type: "button", "data-cause": k.id, onclick: () => state.set({ cause: k.id }), onpointermove: (e) => e.pointerType !== "touch" && performance.now() - moved > 640 && point(k.id), onpointerleave: () => point(null), onfocus: () => b.matches(":focus-visible") && point(k.id), onblur: () => point(null), onkeydown: (e) => step(e, CELLS.map((c) => c.id).filter((i) => count(st.year, i).n), k.id, (n) => cellHands.get(n).focus()) }); cellHands.set(k.id, b); hands.append(b); }
    const c = L.detail; b.dataset.at = `${Math.round(100 * box.w / c.w)}% wide, ${Math.round(c.y + c.h - box.y - box.h)}px up`; // where the block stands in its year, for the checks
    b.hidden = !x.n; b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", `${called(k)}, ${deaths(x.v)} in ${st.year}`); b.tabIndex = k.id === (count(st.year, partsOf(st.cause)[0]).n ? partsOf(st.cause)[0] : "heart") ? 0 : -1;
    const min = L.phone ? 32 : 24, w = Math.max(box.w, min), hh = Math.max(box.h, min); set(b, [box.x - (w - box.w) / 2, k.id === "covid" ? box.y + Math.max(box.h, 3) - hh : box.y - (hh - box.h) / 2, w, hh]); // the top band grows upward, off the causes under it
    b.style.zIndex = String(20 - Math.min(18, Math.round(Math.sqrt(box.w * box.h) / 12)));
  }
}
const set = (b, [x, y, w, hh]) => Object.assign(b.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
function step(e, all, now, go) { const i = all.indexOf(now), to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault(); if (all[to] !== undefined) go(all[to]); }
function point(id, quiet) { // colors and the line over the open year answer; nothing is laid out again
  if (id === "cancer") id = null; if (pointed === id) return; pointed = id;
  for (const y of B.years) for (const k of CELLS) show.light(`c:${k.id}:${y}`, k.id === id);
  for (const k of CELLS) show.light("detail:" + k.id, k.id === id);
  head(true); if (!quiet) lists.causes.point(id);
}

/* ---------- what it says ---------- */
const word = (id, text, open) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => open(e.currentTarget) }, text);
let was = 0;
/** The chosen cause in the two years, by each count there is: rows of figures under their years, in order of time. */
function figures() {
  document.title = `Causes of death in ${where()}, ${st.year}`;
  const c = cause(st.cause), both0 = split(), name = word("cause", c.name, causeSheet), from = word("from", String(st.from), fromSheet), two = [...new Set([st.from, st.year])].sort(), cols = two.length; name.style.color = `var(--g${c.hue})`;
  const none = (v) => h("span", { class: "none" }, gapMark(v, 14), h("span", {}, v.word)), early = (is) => (is ? h("small", {}, "preliminary") : null);
  const open = h("button", { type: "button", class: "ev-act", id: "parts", onclick: () => lists.districts.toggle(acts.list) }, st.place ? "Compare districts" : both0 ? "18 districts" : "By district");
  const row = (label, of, soon, main) => { const v = two.map(of), d = cols > 1 && v.every((x) => typeof x === "number") ? v[1] - v[0] : null; return h("tr", { class: main ? "main" : "", "data-row": main ? "first" : "second" }, h("th", { scope: "row" }, label), v.map((x, i) => h("td", { "data-in": two[i] }, isGap(x) ? none(x) : [main && two[i] === st.year ? h("button", { type: "button", class: "ev-act", id: "count", onclick: () => lists.years.toggle(acts.list) }, tight(x)) : tight(x), early(soon(two[i]))])), change ? h("td", { class: "change" }, d === null ? "" : d > 0 ? `+${num(d)}` : d < 0 ? `−${num(-d)}` : "0") : null); };
  const parts = (y) => dist(y, c.id).v, moved9 = (of) => cols > 1 && two.every((y) => typeof of(y) === "number"), whole = (y) => city(y, c.id) ?? UNLISTED, both = split(), change = (!st.place && moved9(whole)) || moved9(parts);
  ask.replaceChildren(h("table", {}, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, name), two.map((y) => h("th", { scope: "col" }, y === st.from ? from : String(y))), change ? h("th", { scope: "col" }, "Change") : null)),
    h("tbody", {}, st.place ? null : row("Citywide count", whole, (y) => B.cityEarly(y), true), both ? row(open, parts, (y) => B.early.has(y), false) : st.place ? row(c.id in INSIDE ? [where(), h("small", {}, "withheld counts included")] : where(), parts, (y) => B.early.has(y), true) : null,
      both ? null : h("tr", { class: "by" }, h("th", { scope: "row" }, open)))));
}
/** The sentence to cite: both years by each count, what is withheld or preliminary, and who published it. */
function cite() {
  const c = cause(st.cause), two = [...new Set([st.from, st.year])].sort(), a = src["regional:philadelphia-vital-mortality"], people = st.place ? `residents of ${where()}, a Philadelphia planning district` : "Philadelphia residents", tell9 = (v) => (isGap(v) ? v.word : figure(v)), late = (is) => (is ? " (preliminary)" : "");
  const run = (of, note9) => { const v = two.map(of), d = two.length > 1 && v.every((x) => typeof x === "number") ? v[1] - v[0] : null; return `${two.map((y, i) => `${tell9(v[i])} in ${y}${note9(y)}`).join(" and ")}${d === null ? "" : d ? `, ${num(Math.abs(d))} ${d > 0 ? "more" : "fewer"} in ${two[1]}` : ", the same"}`; };
  const held = (y) => { const x = dist(y, c.id), n = !x.of || st.place ? 0 : x.held; return [n ? `${n} of ${x.of} districts withheld, under 10` : "", B.early.has(y) ? "preliminary" : ""].filter(Boolean).join("; "); }, parts = run((y) => dist(y, c.id).v, (y) => (held(y) ? ` (${held(y)})` : ""));
  const cityPart = st.place ? "" : `${run((y) => city(y, c.id) ?? UNLISTED, (y) => late(B.cityEarly(y)))}, the City’s count for the whole city.`, less = split() && two.some((y) => city(y, c.id) !== null && city(y, c.id) > dist(y, c.id).n), b = citySource(), past = two.some((y) => city(y, c.id) !== null && city(y, c.id) - dist(y, c.id).n > MOST(dist(y, c.id)));
  return `${called(c)}, deaths of ${people}, calendar years: ${st.place ? `${parts}.` : cityPart}${split() ? ` Added up from the 18 planning districts: ${parts}.` : ""}${less ? ` The districts add up to less than the citywide count${past ? ", by more than withheld counts can explain; the files do not say why" : ", by no more than withheld counts can explain"}.` : ""} Not adjusted for age or population. Source: ${st.place ? "" : `${b.publisher}, ${b.title}, updated ${fmt.date(b.source_updated)}`}${split() ? "; " : ""}${st.place ? `${a.publisher}, ` : ""}${st.place || split() ? `${a.title}, updated ${fmt.date(a.source_updated)}` : ""}.`;
}
function tell() {
  const c = cause(st.cause), A = city(st.year, c.id);
  // while the districts are set against the City's count: the two marks of the open year, named under the bars
  const v = dist(st.year, c.id), rows = [], sw = (cls) => h("i", { class: cls, style: { "--c": `var(--g${c.hue})` } });
  if (split() && v.v !== UNLISTED) rows.push(h("p", {}, sw(`o${B.cityEarly(st.year) ? " early" : ""}`), h("span", {}, h("b", {}, num(A - v.n)), ` only citywide${v.held && v.v !== WITHHELD && A - v.n > MOST(v) ? `, up to ${MOST(v)} withheld` : ""}`)));
  if (split()) rows.push(h("p", {}, isGap(v.v) ? gapMark(v.v, 14) : sw(""), h("span", {}, h("b", {}, isGap(v.v) ? v.v.word : tight(v.v)), isGap(v.v) ? " in " : " from ", v.v === UNLISTED ? "18 districts" : `${v.v === WITHHELD ? v.held : v.of - v.held} of ${v.of} districts`, B.early.has(st.year) ? ", preliminary" : "")));
  if (rows.length && !L.phone) rows.unshift(h("b", {}, String(st.year)));
  note.replaceChildren(...rows); note.hidden = !rows.length; note.style.width = `${L.W - 2 * (L.phone ? 20 : L.M)}px`; note.classList.toggle("flat", !L.phone);
  const x0 = L.phone ? 20 : L.M, y0 = L.phone ? L.noteY : L.B + 48; note.style.transform = `translate(${x0}px, ${y0}px)`;
  if (was !== st.year) { if (was && !calm.matches) note.animate([{ opacity: 0 }, { opacity: 0, offset: .55 }, { opacity: 1 }], 640); was = st.year; }
}
function explain() {
  const vs = B.years.map((y) => main(y, st.cause).v), items = [], sq = (fill) => s("svg", { width: 16, height: 14, viewBox: "0 0 16 14" }, s("rect", { x: .5, y: .5, width: 15, height: 13, fill: `var(--g${cause(st.cause).hue})` }), fill);
  if (!L.phone) items.push({ id: "high", name: "Height is deaths, two scales", mark: s("svg", { width: 12, height: 16, viewBox: "0 0 12 16" }, s("path", { d: "M2 1h8M2 15h8M6 1v14", stroke: "currentColor", "stroke-width": 1.5, fill: "none" })) }, { id: "wide", name: "Width splits a layer", mark: s("svg", { width: 16, height: 12, viewBox: "0 0 16 12" }, s("path", { d: "M1 2v8M15 2v8M1 6h14", stroke: "currentColor", "stroke-width": 1.5, fill: "none" })) });
  const box = (early) => s("svg", { width: 16, height: 14, viewBox: "0 0 16 14" }, s("rect", { x: .75, y: .75, width: 14.5, height: 12.5, class: `city${early ? " early" : ""}`, style: `--c:var(--g${cause(st.cause).hue})` })), up = split() ? B.years.filter((y) => city(y, st.cause) !== null) : [];
  if (up.some((y) => B.cityEarly(y))) items.push({ id: "cityearly", name: L.phone ? "Citywide, preliminary" : "Preliminary", mark: box(true) });
  if (split() ? L.phone : B.years.some(soon)) items.push({ id: "early", name: split() ? "Districts, preliminary" : "Preliminary", mark: sq(s("path", { d: "M-2 8 8 -2M2 14 16 0M10 16 18 8", stroke: "var(--paper)", "stroke-width": 2, fill: "none" })) });
  if (vs.some((v) => v?.low !== undefined)) items.push({ id: "least", name: "At least: districts under 10 withheld", mark: h("span", {}, "≥") });
  if (vs.includes(WITHHELD)) items.push({ id: "held", name: "Withheld, under 10", mark: gapMark("withheld", 14) });
  if (vs.includes(UNLISTED)) items.push({ id: "none", name: "Not listed that year", mark: gapMark("na", 14) });
  legend.items(items); Object.assign(keys.style, { left: `${L.M}px`, top: `${L.keyY}px`, width: `${L.phone ? L.W - 40 : L.W - 2 * L.M - 220}px` });
  keys.classList.remove("close"); if (!L.phone && keys.offsetHeight > 40 + (L.low ? 32 : 0)) { keys.classList.add("close"); keys.style.top = `${L.keyY - 8}px`; }
  if (L.phone) app.style.height = `${L.keyY + keys.offsetHeight + 72}px`;
}

/* ---------- choices ---------- */
const pick = (patch) => { closeSheet(true); state.set(patch); };
function causeSheet(by) {
  openSheet(by, h("div", { class: "causes", role: "dialog", "aria-label": `Causes, ${st.year}` }, h("p", { class: "heads" }, h("span", {}, "Cause"), h("span", {}, `Deaths, ${st.year}`)), CAUSES.map((c) => h("button", { type: "button", class: `k-row${c.id !== "cancer" && ["cancer-other", "lung", "colorectal"].includes(c.id) ? " part" : ""}`, "aria-pressed": String(c.id === st.cause), onclick: () => pick({ cause: c.id }) }, h("span", {}, h("i", { style: { "--c": `var(--g${c.hue})` } }), c.name), h("span", {}, isGap(count(st.year, c.id).v) ? count(st.year, c.id).v.word : figure(count(st.year, c.id).v))))));
}
function fromSheet(by) { openSheet(by, h("div", { class: "froms", role: "dialog", "aria-label": "Year to compare with" }, B.years.map((y) => h("button", { type: "button", class: "k-row", "aria-pressed": String(y === st.from), onclick: () => pick({ from: y }) }, h("span", {}, String(y)), h("span", {}, deaths(count(y, st.cause).v)))))); }
async function placeSheet() {
  geo ??= await (await fetch(resourceBase + "map/planning-districts.geojson")).json();
  const pts = geo.features.flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat(2)), X = pts.map((p) => p[0]), Y = pts.map((p) => p[1]), x0 = Math.min(...X), y1 = Math.max(...Y), k = 430 / (Math.max(...X) - x0), kk = k / Math.cos(40 * Math.PI / 180), H = (y1 - Math.min(...Y)) * kk;
  const ps = new Map(), rows = new Map(), lit = (id, on) => { ps.get(id)?.classList.toggle("at", on); rows.get(id)?.classList.toggle("k-at", on); };
  const map = s("svg", { viewBox: `-2 -2 434 ${H + 4}`, "aria-hidden": "true" }, geo.features.map((f) => { const id = f.properties.id.split(":42101-")[1], p = s("path", { d: (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat().map((r) => `M${r.map(([a, b]) => `${((a - x0) * k).toFixed(1)} ${((y1 - b) * kk).toFixed(1)}`).join("L")}Z`).join(""), class: id === st.place ? "on" : "", onclick: () => pick({ place: id }), onpointerenter: () => lit(id, true), onpointerleave: () => lit(id, false) }); ps.set(id, p); return p; }));
  const row = (id, name) => { const b = h("button", { type: "button", class: "k-row", "data-place": id, "aria-pressed": String(id === st.place), onclick: () => pick({ place: id }), onpointerenter: () => lit(id, true), onpointerleave: () => lit(id, false), onfocus: () => lit(id, true), onblur: () => lit(id, false) }, h("span", {}, name), h("span", {}, num(B.count(st.year, "all", id).n))); rows.set(id, b); return b; };
  openSheet(placeWord, h("div", { class: "places", role: "dialog", "aria-label": "Place" }, map, h("div", {}, h("p", { class: "heads" }, h("span", {}, "Planning district"), h("span", {}, `Deaths, ${st.year}`)), row("", "Philadelphia, whole city"), places.map((p) => row(p.id, p.name)))));
}

/* ---------- lists: the same things as the drawing ---------- */
const NEED = 860, D = ["death", "deaths"], lists = {}, cols = {};
const facts = (y, id, d) => { const both = !d && !(id in INSIDE), x = B.count(y, id, both ? "sum" : d), a = src["regional:philadelphia-vital-mortality"], b = citySource(), up = d ? null : B.city(y, id), state9 = (is) => (is ? "preliminary" : "final"); return { ids: [], facts: [...(d ? [["District count", state9(B.early.has(y))]] : [["Citywide count", up === null ? UNLISTED : `${num(up)}, ${state9(B.cityEarly(y))}`]]), ...(both && up !== null ? [["Added up from districts", x.v], ["Not in district counts", num(up - x.n)], ["Districts withheld", `${x.held} of ${x.of || 18}`]] : []), ["Period", `January 1 to December 31, ${y}`], ["Source updated", fmt.date((d ? a : b).source_updated)]], links: [...(d ? [] : [["City’s citywide file", b.source_url]]), ...(d || both ? [["City’s district file", a.source_url]] : [])] }; };
function makeLists() {
  cols.causes = [{ id: "name", head: "Cause", value: (r) => called(r) }, { id: "now", head: "", unit: "deaths", value: (r) => r.x.v, always: true }, { id: "then", head: "", unit: "deaths", value: (r) => r.z.v }, { id: "share", head: "Share", unit: "%", decimals: 1, of: "of all deaths", value: (r) => r.share }];
  lists.causes = list({ name: "Causes", things: ["cause", "causes"], columns: cols.causes, sort: ["now", "down"], needs: NEED, search: (r) => [r.file, r.city0, ...(INSIDE[r.id] ?? [])].join(" "),
    record: (r) => { const f = facts(st.year, r.id, st.place); if (r.id in INSIDE) f.facts.unshift(...INSIDE[r.id].filter((c) => B.file(st.year, c, st.place).of).map((c) => [said[c] ?? c, deaths(B.file(st.year, c, st.place).v)])); return f; }, where: (id) => cellHands.get(partsOf(id)[0]), onchoose: (id) => id && state.set({ cause: id }), onpoint: (id) => point(id, true) });
  cols.years = [{ id: "year", head: "Year", value: (r) => String(r.id), order: ["oldest first", "newest first"] }, { id: "city", head: "", unit: "deaths", value: (r) => r.x.v, always: true }, { id: "share", head: "Share", unit: "%", decimals: 1, of: "of all deaths", value: (r) => r.share }, { id: "all", head: "All causes", unit: "deaths", value: (r) => r.all }];
  lists.years = list({ name: "Years", things: ["year", "years"], columns: cols.years, sort: ["year", "up"], needs: NEED, record: (r) => facts(r.id, st.cause, st.place), where: (id) => yearHands.get(id), onchoose: (id) => id && state.set({ year: id }) });
  cols.districts = [{ id: "name", head: "District", value: (r) => r.name }, { id: "now", head: "", unit: "deaths", value: (r) => r.x.v, always: true }, { id: "then", head: "", unit: "deaths", value: (r) => r.z.v, always: true }, { id: "share", head: "Share", unit: "%", decimals: 1, of: "of its deaths", value: (r) => r.share }, { id: "all", head: "All causes", unit: "deaths", value: (r) => r.all }];
  lists.districts = list({ name: "Districts", things: ["district", "districts"], columns: cols.districts, sort: ["now", "down"], needs: NEED, record: (r) => facts(st.year, st.cause, r.id), onchoose: (id) => state.set({ place: id ?? "" }) });
  for (const [k, t] of Object.entries(lists)) t.onopen = (is) => { if (is) { if (state.value.list !== k) state.set({ list: k }); } else queueMicrotask(() => { if (state.value.list === k && !t.isOpen) state.set({ list: "" }); }); }; // a step in Back, both ways
}
function fill() {
  const y = st.year, c = cause(st.cause); cols.years[1].head = where() === "Philadelphia" ? "Citywide" : where(); for (const k of ["causes", "districts"]) { cols[k][1].head = String(y); cols[k][2].head = String(st.from) + (st.from === y ? " " : ""); }
  const part = (yy, id, d) => { const x = B.count(yy, id, d), all = B.count(yy, "all", d).n; return isGap(x.v) ? x.v : x.v.low !== undefined ? { low: 100 * x.n / all, high: null } : 100 * x.n / all; };
  lists.causes.set({ rows: CAUSES.map((k) => ({ ...k, city0: k.city, x: count(y, k.id), z: count(st.from, k.id), city: city(y, k.id), share: share(y, k.id) })), chosen: st.cause, links: [h("span", {}, `${where()}, ${y}. All cancers includes the three cancer rows.`)] });
  lists.years.set({ rows: B.years.map((v) => ({ id: v, x: count(v, c.id), share: share(v, c.id), all: count(v, "all").n })), chosen: y, links: [h("span", {}, `${called(c)}, ${where()}`)] });
  lists.districts.set({ rows: places.map((p) => ({ ...p, x: B.count(y, c.id, p.id), z: B.count(st.from, c.id, p.id), share: part(y, c.id, p.id), all: B.count(y, "all", p.id).n })), chosen: st.place || null, links: [h("span", {}, `${called(c)}, ${y}`)] });
}
function save() {
  const rows = B.years.flatMap((y) => CAUSES.map((c) => ({ y, c, x: st.place ? count(y, c.id) : B.count(y, c.id, "sum") }))), a = src["regional:philadelphia-vital-mortality"], b = citySource(), round = (v) => (isGap(v) ? v : v.low !== undefined ? { ...v, low: +v.low.toFixed(1) } : +v.toFixed(1));
  download({ file: `causes-of-death-${where().toLowerCase().replaceAll(" ", "-")}-2012-2025`, what: `Deaths by cause, ${where()}, each year`, choices: { Place: where(), Cause: called(cause(st.cause)), Year: st.year, "Compared with": st.from, Answer: cite() }, dates: `January 1, ${B.years[0]} to December 31, ${B.years.at(-1)}`, shown: `${rows.length} rows: every cause in every year. All cancers includes the three cancer rows after it, so do not add them together.`,
    definitions: ["Deaths are of Philadelphia residents, one cause each. Accidental overdose is the City’s “Drug overdose (unintentional)”.", "Citywide count: the City’s own count for the whole city. It withholds nothing.", "District deaths: deaths the City reports for its planning districts, for the whole city added up here from all 18. They come to less than the citywide counts. Other cancers and Everything else are remainders and hold any withheld count.", "At least: one or more districts are withheld because the count is under 10. A withheld count is at most 9 deaths, so withheld counts explain only part of most differences from the citywide count; the files do not explain the rest."], source: [`${a.title}, ${a.publisher}, updated ${a.source_updated}: ${a.source_url}`, `${b.title}, updated ${b.source_updated}: ${b.source_url}`, b.notice],
    columns: [{ id: "on", head: "Chosen on the page", value: (r) => (r.c.id === st.cause && (r.y === st.year || r.y === st.from) ? "yes" : "no") }, { id: "place", head: "Place", value: where }, { id: "y", head: "Year", value: (r) => String(r.y) }, { id: "c", head: "Cause", value: (r) => called(r.c) }, { id: "f", head: "Name in the City’s file", value: (r) => r.c.file ?? "worked out as the remainder" }, { id: "w", head: "Citywide count", unit: "deaths", value: (r) => (st.place ? NONE : city(r.y, r.c.id) ?? UNLISTED) }, { id: "we", head: "Citywide status", value: (r) => (st.place ? NONE : city(r.y, r.c.id) === null ? UNLISTED : B.cityEarly(r.y) ? "preliminary" : "final") }, { id: "n", head: "District deaths", unit: "deaths", value: (r) => r.x.v }, { id: "h", head: "Districts withheld", value: (r) => (r.c.id in INSIDE ? "in other causes" : r.x.held) }, { id: "s", head: st.place ? "Share of district deaths" : "Share of citywide deaths", unit: "%", value: (r) => round(share(r.y, r.c.id)) }, { id: "all", head: "All district deaths", unit: "deaths", value: (r) => B.count(r.y, "all", st.place || "sum").n }, { id: "allcity", head: "All deaths, citywide", unit: "deaths", value: (r) => city(r.y, "all") ?? NONE }, { id: "e", head: "District status", value: (r) => (B.early.has(r.y) ? "preliminary" : "final") }], rows });
}
const source = () => { const a = src["regional:philadelphia-vital-mortality"], b = citySource(); return { cite: cite(),
  from: [["Citywide: ", link(b.title, b.source_url), `, updated ${fmt.date(b.source_updated)}.`], ["Districts: ", link(a.title, a.source_url), `, updated ${fmt.date(a.source_updated)}.`]],
  counted: ["Deaths of residents, one cause each, by calendar year. Overdoses are accidental ones in both files. Counts are not adjusted for age or population.", "For every cause the districts add up to less than the City’s citywide count. Withheld counts, up to 9 deaths each, are part of it; the files do not explain the rest."],
  marks: ["Height is deaths; every year is on one scale, and the chosen cause is the lowest layer. Causes that share a layer divide its width. Commons data of December 24, 2026. The lower bars have a scale of their own for each cause."], credit: b.notice }; };

/* ---------- opening ---------- */
let acts;
try {
  const [deathsRows, cityRows, ds, sources] = await Promise.all([q("deaths"), q("city"), q("districts"), q("sources"), ...["400", "600"].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`))]);
  B = book(deathsRows, cityRows); const used = new Set(deathsRows.map((r) => r.d)); places = ds.filter((d) => used.has(d.id)); names = new Map(places.map((p) => [p.id, p.name])); src = Object.fromEntries(sources.map((r) => [r.id, r]));
  makeLists(); acts = corner({ reset: () => { for (const t of Object.values(lists)) if (t.isOpen) t.close(); state.reset(); }, source, download: save, list: [lists.causes, lists.years, lists.districts] });
  app.append(title, sub, ask, svg, hands, note, keys, acts.el);
  mend(state, (v) => ({ year: B.years.includes(v.year) ? v.year : HOME.year, from: B.years.includes(v.from) ? v.from : HOME.from, cause: cause(v.cause) ? v.cause : HOME.cause, place: names.has(v.place) ? v.place : "", list: v.list in lists ? v.list : "" }));
  const all = (move) => { st = state.value; draw(move); fill(); acts.changed(!state.isDefault()); };
  st = state.value; all(false);
  state.subscribe((v, changed) => { if (changed?.length === 1 && changed[0] === "list") { const had = split(); st = v; if (split() !== had) { pointed = null; draw(true); } return acts.changed(!state.isDefault()); } pointed = null; all(true); announce([...ask.querySelectorAll("tr")].map((r) => [...r.children].map((n) => n.innerText).join(" ")).join(". ")); const l = v.list; if (!changed) for (const [k, t] of Object.entries(lists)) if (t.isOpen && k !== l) t.close(); if (!changed && l && !lists[l].isOpen) lists[l].open(acts.list, { quiet: true }); });
  let size = `${app.clientWidth}x${innerHeight}`; const fit = () => { const now = `${app.clientWidth}x${innerHeight}`; if (now !== size) { size = now; draw(false); } }; addEventListener("resize", fit); new ResizeObserver(fit).observe(app); // the list can take its room a moment after it says so
  if (st.list) lists[st.list].open(acts.list, { quiet: true });
  ready();
} catch (e) { fail(e); }
