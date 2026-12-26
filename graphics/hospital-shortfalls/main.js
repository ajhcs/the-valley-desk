import { filingNote } from "../shared/filing-order.js";
// Hospital shortfalls. One line is breaking even; every loss is a block dug below it, one block to a return.
// Together the blocks of a year make one hole. Apart, each goes to its own hospital's line.
import { q, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { matches } from "../shared/names.js";
import { corner, link, mend, openSheet, closeSheet, find as finder } from "../shared/corner.js";
import { answer, say, key, gapMark } from "../shared/evidence.js";
import { YEARS, UNIVERSITY, gather, outside, record, yearly, part, lost, share, result, base, money, pct, dated, month } from "./data.js";
import { stage } from "./stage.js";
import { lossList, save } from "./list.js";

const app = document.querySelector("#app"), LAST = 2025, ROW = 22;
const state = createState({ filer: "231352181", with: "231352152", year: "", income: "in", view: "all", unit: "usd", sort: "sum", pick: "", rows: "", list: false });
const pen = document.createElement("canvas").getContext("2d"), wide = (t, px = 13, b = 600) => { pen.font = `${b} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const low = (t) => t.replace(/^./, (c) => c.toLowerCase()), f1 = (n) => n.toFixed(1), coarse = matchMedia("(pointer: coarse)");
let D, G = {}, hover = null, table, acts, shownView = null;
const { put, move, drop } = stage();

/* ---------- the parts that stay ---------- */
const h1 = h("h1", {}, "Hospital shortfalls"), views = h("div", { class: "views", role: "group", "aria-label": "Arrange" });
const axis = h("p", { class: "axisname" }), incomeWord = h("button", { type: "button", class: "k-word", id: "income", "data-key": "income", "aria-haspopup": "dialog", "aria-expanded": "false" }), unitWord = h("button", { type: "button", class: "k-word", id: "unit", "data-key": "unit", "aria-haspopup": "dialog", "aria-expanded": "false" });
const svg = s("svg", { class: "ground", role: "group", "aria-label": "Losses, one block to a return" }), back = s("g"), blocks = s("g", { class: "blocks" }), lanes = s("g"), over = s("g", { class: "over", "aria-hidden": "true" });
svg.append(back, lanes, blocks, over);
const years = h("div", { class: "years", role: "group", "aria-label": "Fiscal years ended in" }), names = h("div", { class: "names" });
const region = h("div", { class: "region" }), regionLine = answer(), more = h("p", { class: "more" }), pair = h("div", { class: "pair" }), header = h("div", { class: "top" }), totals = h("div", { class: "totals" }), card = h("div", { class: "card" }, regionLine.el, more), told = h("aside", { class: "told" }, header, pair, region); region.append(totals, card);
const dockLine = answer(), dockMore = h("p", { class: "more" }), dock = h("section", { class: "dock", hidden: true, "aria-label": "The chosen return" }, dockLine.el, dockMore); // on a phone the chosen return stands at the foot, in sight of the finger
const sides = ["filer", "with"].map((k, i) => { const word = h("button", { type: "button", class: "k-word", id: `name-${k}`, "data-key": k, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => choose(k) }), body = h("div", { class: "body" }), filed = h("p", { class: "filed" }); pair.append(h("div", { class: `side side-${"ab"[i]}`, id: k }, h("div", { class: "named" }, word, filed), body)); return { k, word, body, filed }; });
const foot = h("div", { class: "foot" });

/* ---------- what is shown ---------- */
const out = () => state.value.income === "out", role = (ein) => (ein === state.value.filer ? "a" : ein === state.value.with ? "b" : "c");
const ofWhat = () => (out() ? "other revenue" : "revenue");
const amount = (r) => (state.value.unit === "pct" && state.value.view === "each" ? share(r, out()) : lost(r, out()));
const shownYear = () => (hover?.year ?? (state.value.year ? +state.value.year : LAST));
const tell = (r) => { const v = result(r, out()), p = pct(Math.abs((100 * v) / base(r, out()))); return `${r.h.name}, ${r.months < 11 ? `${r.months} months` : "year"} ended ${dated(r.e)}: ${v < 0 ? `loss of ${money(-v)}, ${p} of ${ofWhat()}` : `revenue ${money(v)} above expenses, ${p}`}`; };

function measure() {
  const W = app.clientWidth, phone = W < 700, M = phone ? 20 : Math.max(36, Math.min(128, W * .08)), each = state.value.view === "each", H = innerHeight;
  G = { W, phone, M, each, H, narrow: W < 1000 }; app.style.setProperty("--k-margin", `${M}px`); app.style.setProperty("--m", `${M}px`); app.classList.toggle("phone", phone); app.classList.toggle("narrow", W < 1000 && !phone); app.classList.toggle("low", H < 800 && !phone); app.dataset.view = state.value.view;
  if (each) { G.gutter = phone ? 0 : G.narrow ? 150 : 186; G.right = phone ? 0 : G.narrow ? 200 : 216; } else { G.gutter = 0; G.right = phone ? 0 : 54; }
  G.x0 = M + G.gutter; G.cw = (W - 2 * M - G.gutter - G.right) / 16; G.x1 = G.x0 + G.cw * 16;
}
const X = (y) => G.x0 + (y - 2010) * G.cw;

function place() {
  const top = G.phone || G.H >= 800 ? 104 : 94, apart = G.phone && G.each; if (apart !== (region.parentElement === app)) { if (apart) app.append(region); else told.append(region); } region.classList.toggle("apart", apart); if (!apart) { const first = G.each ? region : header; if (told.firstElementChild !== first) told.prepend(first); if (!G.each && told.lastElementChild !== region) told.append(region); } figures();
  if (G.each) named(); if (apart) { region.style.top = `${top}px`; reserve(); G.axis = top + region.offsetHeight + 10; }
  else if (G.each) { Object.assign(told.style, { left: `${G.M}px`, top: `${top + (G.phone ? 0 : 4)}px`, width: `${G.W - 2 * G.M}px` }); reserve(); G.axis = top + told.offsetHeight + (G.phone ? 18 : 22); } else G.axis = top;
  const line = axis.offsetHeight; G.years = G.axis + line + (G.phone ? 6 : 10); G.yearHeight = years.offsetHeight; G.y0 = G.years + G.yearHeight + (G.each ? 12 : 24);
  put("axis", { y: G.axis }, (n) => { axis.style.top = `${f1(n.y)}px`; }); put("years", { x: G.x0, y: G.years, w: G.cw * 16 }, (n) => Object.assign(years.style, { left: `${f1(n.x)}px`, top: `${f1(n.y)}px`, width: `${f1(n.w)}px` }));
  G.spots = new Map(); G.rows = [];
  if (!G.each) hole(); else lines();
  app.style.height = `${G.height}px`; svg.setAttribute("width", G.W); svg.setAttribute("height", G.height); svg.setAttribute("viewBox", `0 0 ${G.W} ${G.height}`);
}
/** All together: a year's losses stacked down from the line, the two chosen first, then the largest. One scale for both ways to count, so the holes compare. */
function hole() {
  G.max = Math.max(...YEARS.flatMap((y) => [yearly(D, y, true).sum, yearly(D, y, false).sum])); const room = G.H - G.y0 - 74; G.k = (G.phone ? .5 : Math.max(.44, Math.min(.76, (room * 1e6) / G.max))) / 1e6; G.deep = [];
  for (const y of YEARS) {
    const l = D.returns.filter((r) => r.year === y).sort((a, b) => role(a.ein).localeCompare(role(b.ein)) || lost(b, out()) - lost(a, out())); let d = 0;
    for (const r of l) { const v = lost(r, out()), t = v ? Math.max(1.2, v * G.k) : 0; G.spots.set(r.id, { x: X(y) + 1, w: G.cw - 2, y: G.y0 + d, h: t }); d += t; } G.deep.push(d);
  }
  const deepest = Math.max(...G.deep);
  if (G.phone) { named(); const y = G.y0 + Math.max(deepest, 200) + 58; Object.assign(told.style, { left: `${G.M}px`, top: `${y}px`, width: `${G.W - 2 * G.M}px` }); reserve(); G.bottom = y - 8; G.end = G.height = y + told.offsetHeight; return; }
  // the figures stand in the ground under the shallow years, as far right as they need; where that is under the first ten, they are clear of the hole in either way to count
  const low = G.H < 800, wideAt = (n) => G.cw * (n - .45) - 16, full = 444 + Math.max(...sides.map(({ k }) => wide(D.of(state.value[k]).name, 16))), need = wideAt(15) < full ? 570 : full; let n = 10; while (n < 15 && wideAt(n) < need) n++;
  const y = G.y0 + (n === 10 ? Math.max(...YEARS.slice(0, n).map((y) => Math.max(yearly(D, y, true).sum, yearly(D, y, false).sum) * G.k)) + (low ? 14 : 20) : Math.max(...G.deep.slice(0, n)) + 48);
  Object.assign(told.style, { left: `${G.M}px`, top: `${y}px`, width: `${Math.min(740, wideAt(n) - (n === 15 ? 26 : 0))}px` }); named(); region.style.minHeight = "0";
  G.end = y + told.offsetHeight + (card.hidden ? 96 : 0); G.height = Math.max(G.H, G.y0 + deepest + 116); G.bottom = G.height - 62;
}
const SORTS = { losses: ["Losses", (a, b) => b.n - a.n || b.sum - a.sum], run: ["In a row", (a, b) => b.run.length - a.run.length || b.sum - a.sum], sum: ["In all", (a, b) => b.sum - a.sum] };
/** Each hospital on its own line, its losses below it, all to one scale. */
function lines() {
  named();
  const recs = D.filers.map((x) => record(x, out())), has = recs.filter((r) => r.n || role(r.h.ein) !== "c").sort(SORTS[state.value.sort][1]); G.never = recs.filter((r) => !r.n && role(r.h.ein) === "c");
  const deep = has.map((r) => Math.max(0, ...r.bad.map(amount))), head = G.phone ? 24 : 0, least = G.phone ? 42 : ROW, pad = G.phone ? 14 : 7, start = G.y0 + (G.phone ? 6 : 8), room = Math.max(has.length * least + 280, G.H - start - 104), tall = (k) => deep.reduce((t, d) => t + Math.max(least, head + d * k + pad), 0);
  let a = 0, b = 400 / Math.max(...deep); for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (tall(m) > room) b = m; else a = m; } G.k = a; let y = start;
  has.forEach((r, i) => { const t = Math.max(least, head + deep[i] * a + pad), line = y + head; G.rows.push({ r, y, line, h: t });
    for (const x of r.h.list) { const two = r.h.list.filter((o) => o.year === x.year), w = (G.cw - 1) / two.length, v = amount(x); G.spots.set(x.id, { x: X(x.year) + .5 + w * two.indexOf(x), w, y: line, h: v ? Math.max(1.6, v * a) : 0 }); } y += t; });
  for (const r of G.never) for (const x of r.h.list) G.spots.set(x.id, { x: X(x.year), w: G.cw, y: y + 8, h: 0 }); G.bottom = y; if (!G.phone) { G.end = y + 30; G.height = Math.max(G.H, y + 30); return; }
  Object.assign(told.style, { left: `${G.M}px`, top: `${y + 92}px`, width: `${G.W - 2 * G.M}px` }); G.end = G.height = y + 92 + told.offsetHeight;
}

/* ---------- drawing ---------- */
const rects = new Map(), NAMED = 50e6; let rove = null;
function draw(ms) {
  if (app.clientWidth < 200) return; busy = true; measure(); words(); place(); busy = false; const sorted = [...D.returns];
  back.replaceChildren(...ground()); app.classList.toggle("moving", !!ms); clearTimeout(draw.t); draw.t = setTimeout(() => app.classList.remove("moving"), ms ? ms * .82 : 0);
  for (const r of sorted) {
    let el = rects.get(r.id); if (!el) { el = s("rect", { "data-return": r.id, role: "button", onfocus: () => { rove = r.id; if (el.matches(":focus-visible")) point(r); }, onblur: () => point(null) }); rects.set(r.id, el); blocks.append(el); }
    const p = G.spots.get(r.id), bad = lost(r, out()) > 0; el.setAttribute("class", `block ${role(r.ein)}`); el.setAttribute("aria-label", tell(r)); el.setAttribute("aria-pressed", String(state.value.pick === r.id)); el.toggleAttribute("data-loss", bad); if (bad) el.removeAttribute("aria-hidden"); else el.setAttribute("aria-hidden", "true");
    put(r.id, p, (n) => { el.setAttribute("x", f1(n.x)); el.setAttribute("y", f1(n.y)); el.setAttribute("width", f1(Math.max(0, n.w))); el.setAttribute("height", f1(Math.max(0, n.h - (n.h > 4 ? 1 : 0)))); });
  }
  laned(); rowNames(); roving(); move(ms); keyed(); mark(); stay(); app.style.height = `${Math.max(G.height, G.end + foot.offsetHeight + (G.phone ? 90 : 48))}px`;
}
function roving() { const all = D.returns.filter((r) => lost(r, out()) > 0), on = all.find((r) => r.id === (state.value.pick || rove)) ?? all.filter((r) => r.ein === state.value.filer).at(-1) ?? all.at(-1); rove = on?.id; for (const [id, el] of rects) { if (id === rove) el.setAttribute("tabindex", "0"); else el.setAttribute("tabindex", "-1"); } }
function ground() {
  const g = [], y = state.value.year; if (y) g.push(s("rect", { class: "lit", x: X(+y), y: G.years - 4, width: G.cw, height: (G.each ? G.bottom : G.y0 + G.deep[y - 2010] + 30) - G.years + 4 }));
  if (!G.each) {
    g.push(s("path", { class: "zero", d: `M${G.x0} ${G.y0 - 1}H${G.x1}` })); const deepest = Math.max(...G.deep) / G.k;
    // a loss too small to see as depth still shows as a year: one short rule for each of the two, above the line
    for (const [i, { k }] of sides.entries()) for (const y of new Set(record(D.of(state.value[k]), out()).bad.map((x) => x.year))) g.push(s("rect", { class: `runs ${"ab"[i]}`, x: X(y) + 1, y: G.y0 - 12 + i * 5, width: G.cw - 2, height: 3 }));
    // returns not held have no known depth, so they stand with the count above the line, one square each, as on a hospital's own line
    const slim = G.cw < 60, step = slim ? Math.min(5.4, (G.cw - 1) / 4) : Math.min(10, (G.cw - 1) / 7), size = slim ? Math.min(4, step - 1) : 7, inRow = slim ? 4 : 7; for (const y of YEARS) { const n = yearly(D, y, out()).none; for (let i = 0; i < n; i++) { const row = Math.floor(i / inRow), there = Math.min(inRow, n - row * inRow); g.push(s("rect", { class: "hole", "data-none": y, x: f1(X(y) + G.cw / 2 + (i % inRow - (there - 1) / 2) * step - size / 2), y: f1(G.y0 - 23.5 + row * step), width: size, height: size })); } }
    for (let v = 200e6; v < deepest; v += 200e6) { const yy = G.y0 + v * G.k; g.push(G.phone ? s("text", { class: "tick", x: G.x0, y: yy + 4 }, (v < 1e9 ? `$${v / 1e6}M` : `$${v / 1e9}B`)) : s("g", {}, s("path", { class: "notch", d: `M${G.x1 + 2} ${yy}h7` }), s("text", { class: "tick", x: G.x1 + 13, y: yy + 4 }, (v < 1e9 ? `$${v / 1e6}M` : `$${v / 1e9}B`)))); }
    if (!G.phone) g.push(s("text", { class: "tick", x: G.x1 + 13, y: G.y0 + 4 }, "$0"), s("text", { class: "tick", x: G.x1 + 13, y: G.years + 34 }, "had a loss"));
  }
  return g;
}
/** Each hospital's own line, with the marks for years without a return. It travels with its blocks. */
const lane = new Map();
function laned() {
  if (!G.each) { for (const e of lane.keys()) drop(`lane-${e}`); lane.clear(); return void lanes.replaceChildren(); }
  const now = new Set(G.rows.map((w) => w.r.h.ein)); for (const [e, el] of lane) if (!now.has(e)) { el.remove(); lane.delete(e); drop(`lane-${e}`); }
  for (const { r, line } of G.rows) {
    const e = r.h.ein; let el = lane.get(e); if (!el) lane.set(e, el = s("g")), lanes.append(el);
    let d = ""; for (const x of r.h.list) { const p = G.spots.get(x.id); d += `M${f1(p.x)} -.5h${f1(p.w - .5)}`; }
    el.replaceChildren(s("path", { class: `level ${role(e)}`, d }), ...r.h.missing.map((m) => s("rect", { class: "hole", x: X(m.year) + G.cw / 2 - 3.5, y: -4, width: 7, height: 7 })));
    put(`lane-${e}`, { y: line }, (n) => el.setAttribute("transform", `translate(0 ${f1(n.y)})`));
  }
}
/** A name in as few lines as the block is wide, longest wording first. A block is too narrow for “Pennsylvania”; the university's says what it covers. */
const labels = (x, room) => (x.whole ? ["Penn, whole university", "Penn, whole univ.", "Penn univ."] : [x.short, ...(/Philadelphia$/.test(x.short) ? [x.short.replace("Philadelphia", "Phila.")] : []), ...(/^(Jefferson|Virtua) \S{4,}$/.test(x.short) ? [x.short.split(" ")[1]] : [])]).map((t) => t.split(/[ /]/).reduce((l, w) => { const on = l.length && `${l.at(-1)} ${w}`; if (on && wide(on) <= room) l[l.length - 1] = on; else l.push(w); return l; }, []));
/** What the present state writes on the blocks: whose they are, the depth of a year, the outline of what is touched. */
function mark() {
  const g = [], v = state.value, pick = D.byId.get(v.pick), on = hover?.r ?? pick, y = shownYear(); app.classList.toggle("asking", !!on);
  for (const [id, el] of rects) { el.classList.toggle("same", !!on && D.byId.get(id).ein === on.ein); el.classList.toggle("on", on?.id === id); }
  if (!G.each) {
    const t = yearly(D, y, out()), ends = (n) => G.deep[n - 2010], d = ends(y), text = `${t.n} of ${t.has} · ${money(t.sum)}`, w = wide(text, 16) / 2, x = Math.min(Math.max(X(y) + G.cw / 2, G.x0 + w), G.x1 - w), low = Math.max(...YEARS.filter((n) => X(n) + 1 < x + w && X(n) + G.cw - 1 > x - w).map(ends)); // clear of a deeper neighbor
    g.push(s("path", { class: "depth", d: `M${f1(X(y) + 1)} ${f1(G.y0 + d + 3)}h${f1(G.cw - 2)}` }), s("text", { class: "sum", x, y: G.y0 + low + 21, "text-anchor": "middle" }, text)); if (t.none) g.push(s("text", { class: "short", x, y: G.y0 + low + 38, "text-anchor": "middle" }, `${t.none} not held`));
    // a name on every loss of $50M or more by another filer, on the largest of each year, and on the largest of each of the two; along the block where it is too narrow
    const name = (r) => { const p = G.spots.get(r.id); for (const bits of labels(r.h, p.w - 4)) if (p.h >= bits.length * 15 + 3 && bits.every((b) => wide(b) <= p.w - 4)) return { p, bits }; const line = labels(r.h, 1e3).map((b) => b.join(" ")).find((b) => wide(b) <= p.h - 6); return line && p.w >= 17 && p.w < 64 ? { p, line } : null; };
    const deepest = (l) => l.sort((a, b) => lost(b, out()) - lost(a, out()))[0], wanted = new Set([...sides.map(({ k }) => deepest([...D.of(v[k]).list])), ...YEARS.map((n) => deepest(D.returns.filter((r) => r.year === n && role(r.ein) === "c"))), ...D.returns.filter((r) => role(r.ein) === "c" && lost(r, out()) >= NAMED)].filter((r) => r && lost(r, out()) > 0));
    for (const r of wanted) { const n = name(r); if (!n) continue; const { p, bits, line } = n, cx = p.x + p.w / 2, cy = p.y + p.h / 2; g.push(line ? s("text", { class: `whose ${role(r.ein)}`, "text-anchor": "middle", transform: `translate(${f1(cx + 4.5)} ${f1(cy)}) rotate(-90)` }, line) : s("text", { class: `whose ${role(r.ein)}`, "text-anchor": "middle" }, bits.map((b, i) => s("tspan", { x: f1(cx), y: f1(cy - bits.length * 7.5 + 11.5 + i * 15) }, b)))); }
  } else for (const { r, line } of G.rows) { if (!r.deep) continue; const most = r.bad.reduce((a, x) => (amount(x) > amount(a) ? x : a)), p = G.spots.get(most.id), text = v.unit === "pct" ? pct(amount(most)) : money(amount(most)); if (p.h >= 17 && wide(text) <= p.w - 4) g.push(s("text", { class: `whose ${role(r.h.ein)}`, x: f1(p.x + p.w / 2), y: f1(p.y + 13.5), "text-anchor": "middle" }, text)); }
  if (on) { const p = G.spots.get(on.id); if (p && (p.h || G.each)) g.push(s("rect", { class: "ring", x: p.x - .5, y: p.y - (p.h > 3 ? 0 : 2), width: p.w + 1, height: Math.max(4, p.h) })); }
  over.replaceChildren(...g); for (const b of years.children) b.classList.toggle("at", +b.dataset.year === y);
  speak();
}

/* ---------- the words ---------- */
const act = (text, run, id) => h("button", { type: "button", class: "ev-act", "data-do": id, onclick: run }, text);
const openRows = (rows) => { state.set({ rows, list: true }); table.open(acts.list); };
let said = "";
function speak(trying) {
  const v = state.value, pick = D.byId.get(v.pick), r = hover?.r ?? (hover ? null : pick), o = out(), sig = [r?.id, r && r === pick, r ? "" : `${shownYear()}${!!hover}`, o, v.filer, v.with, v.year, v.list, G.phone].join("|"); if (sig === said) return; said = sig; // a button under the finger is never drawn anew
  const before = (line) => (o ? { nodes: [...line.nodes, " before investment income"], text: `${line.text} before investment income` } : line);
  const low = G.phone && !!pick; dock.hidden = !(low && !v.list);
  const ofReturn = (r, line, more) => {
    const x = result(r, o), p = pct(Math.abs((100 * x) / base(r, o))), when = `${r.months < 11 ? `${r.months} months` : "year"} ended ${dated(r.e)}`;
    line.set(x < 0 ? say`${before(say`${{ who: r.h.name, color: role(r.ein) === "a" ? "var(--first)" : "currentColor" }}, ${when}: lost ${money(-x)}`)}, ${p} of ${ofWhat()}` : say`${before(say`${{ who: r.h.name }}, ${when}: revenue ${money(x)} above expenses`)}, ${p}`);
    const held = pick === r; more.replaceChildren(...[["Revenue", r.v.revenue], ["Investment income in it", r.v.invest], ["Expenses", r.v.expenses]].map(([t, v]) => h("span", {}, `${t} `, h("b", {}, money(v)))), ...(r.h.scope ? [h("span", {}, `Covers ${r.h.scope}`)] : []), ...(held ? [h("span", { class: "acts" }, h("a", { href: r.url, target: "_blank", rel: "noopener" }, r.url.endsWith(".zip") ? "IRS archive with the return" : "Open the return, an IRS data file"), ...(role(r.ein) === "c" ? sides.map((k) => act(`Replace ${D.of(v[k.k]).short}`, () => state.set({ [k.k]: r.ein }), `replace-${k.k}`)) : []), act("Close", () => { state.set({ pick: "" }); rects.get(r.id)?.focus({ preventScroll: true }); }, "close"))] : []));
  };
  figures(); card.hidden = !r || low; totals.hidden = !!r && !low && G.each && !G.phone; if (low && !trying) ofReturn(pick, dockLine, dockMore); if (r && !low) ofReturn(r, regionLine, more);
}
/* ---------- the figures ---------- */
/** From the first loss of either of the two to the last year. */
const span = () => { const v = state.value, from = Math.min(...sides.flatMap(({ k }) => record(D.of(v[k]), out()).bad.map((r) => r.year))); return from < LAST ? YEARS.filter((n) => n >= from) : null; };
const cell = (big, small, cls = "") => h("span", { class: `fact ${cls}` }, h("b", {}, big), small ? " " : null, small ? h("span", {}, small) : null);
let drawnFigures = "";
/** One table: the two hospitals, both together, every loss, and their share, for the year in question and since the first loss. */
function figures() {
  const v = state.value, o = out(), y = shownYear(), all = !G.each, sig = [y, v.filer, v.with, o, v.year, G.each, G.phone].join("|"); if (sig === drawnFigures) return; drawnFigures = sig;
  const eins = [v.filer, v.with], since = span(), one = part(D, eins, [y], o), long = since && part(D, eins, since, o), t = yearly(D, y, o), blank = () => h("span", { class: "fact" }), when = since && `${since[0]} to ${LAST}`;
  const label = (t, note) => h("span", { class: "label" }, t, note ? h("small", {}, note) : null), clear = v.year ? act("All years", () => state.set({ year: "" }), "all-years") : "";
  const heads = [h("span", { class: "label" }, clear), h("span", { class: "head yr" }, `Lost, fiscal ${y}`), h("span", { class: "head" }, since ? when : "")];
  header.replaceChildren(...(all ? [...heads, h("span", { class: "head" }, "Returns with a loss"), h("span", { class: "head" }, "Largest loss")] : []));
  const inYear = (e, i) => {
    const x = D.of(e), l = x.list.filter((r) => r.year === y); if (!l.length) { const gone = outside(x, y), near = x.list.map((r) => r.year).sort((a, b) => Math.abs(a - y) - Math.abs(b - y) || b - a)[0]; return h("span", { class: "fact yr" }, h("span", { class: "gone" }, gone ? "" : gapMark("unreported", 14), gone || "Not held"), " ", v.year || y === LAST && !hover ? act(`View ${near}`, () => state.set({ year: String(near) }), `near-${sides[i].k}`) : null); }
    const sum = one.each[i].sum, short = l.find((r) => r.months < 11), months = l.length > 1 ? "on 2 returns" : short ? `${short.months} months` : "";
    if (!sum) return cell("No loss", months || `${money(result(l[0], o))} surplus`, "yr"); return cell(money(sum), [l.length > 1 ? "" : `${pct(share(l[0], o))} of ${ofWhat()}`, months].filter(Boolean).join(", "), "yr");
  };
  sides.forEach(({ body, k }, i) => {
    const x = D.of(eins[i]), r = record(x, o), n = r.run.length, ran = n > 1 ? `${n} in a row, ${r.run[0].year} to ${r.run.at(-1).year}` : "";
    body.replaceChildren(inYear(eins[i], i), " ", ...(all ? [since ? cell(long.each[i].sum ? money(long.each[i].sum) : "No loss", [long.each[i].none.length ? `${long.each[i].none.length === 1 ? long.each[i].none[0] : `${long.each[i].none.length} years`} not held` : "", long.each[i].apart.length ? low(outside(x, long.each[i].apart[0])) : ""].filter(Boolean).join(", ")) : blank(), " ", h("span", { class: "fact" }, h("b", {}, r.n ? act(`${r.n} of ${r.of}`, () => openRows(x.ein), `losses-${k}`) : `0 of ${r.of}`), ran ? " " : null, ran ? h("span", {}, ran) : null), " ", r.deep ? cell(money(lost(r.deep, o)), month(r.deep.e)) : blank()] : []));
  });
  const uni = t.bad.filter((r) => r.h.whole).reduce((n, r) => n + lost(r, o), 0), count = h("span", {}, act(`${t.n} of ${t.has} filers`, () => openRows(String(y)), "count")), row = (id, name, a, b, more) => h("div", { class: `sum-row ${id}`, "data-sum": id }, label(name), " ", h("span", { class: "fact yr" }, h("b", {}, a), more ? " " : null, more), " ", h("span", { class: "fact" }, h("b", {}, b ?? "")), all ? h("i", {}) : null); // one filer's return covers a whole university: its part of the sum is always told
  totals.replaceChildren(...(all ? [] : [h("div", { class: "sum-row" }, heads)]), row("both", "Both", one.sum ? money(one.sum) : "No loss", long && money(long.sum)), row("every", "Shortfalls", money(t.sum), long && money(long.all), count), ...(uni ? [row("uni", "Whole Univ. of Pennsylvania", money(uni), long && money(part(D, [UNIVERSITY], since, o).sum))] : []), row("share", "Their share", one.sum ? pct(one.share) : "0%", long && (long.sum ? pct(long.share) : "0%")));
}
/** The names as they fit their column, and who filed. */
function named() {
  const v = state.value; for (const { k, word, filed } of sides) { const x = D.of(v[k]), px = 16; word.textContent = G.phone && wide(x.name, 22) > G.W - 2 * G.M ? x.short : x.name; if (!G.phone && (G.each ? G.narrow : wide(x.name, px) + 6 > told.clientWidth - 438)) word.textContent = x.short; filed.textContent = x.scope ? `${x.scope[0].toUpperCase()}${x.scope.slice(1)}` : ""; filed.hidden = !x.scope; }
}
/** The answer as it stands alone, for the source panel. */
function cite() {
  const v = state.value, o = out(), y = v.year ? +v.year : LAST, eins = [v.filer, v.with], t = yearly(D, y, o), one = part(D, eins, [y], o), since = span(), long = since && part(D, eins, since, o), pick = D.byId.get(v.pick), b4 = o ? " before investment income" : "", rate = (r) => `${pct(share(r, o))} of ${ofWhat()}, ${r.months < 11 ? `${r.months} months` : "year"} ended ${dated(r.e)}`;
  const each = eins.map((e, i) => { const x = D.of(e), l = x.list.filter((r) => r.year === y), bad = l.filter((r) => lost(r, o)), by = `filed by ${x.filed}, EIN ${x.number}${x.scope ? `, ${x.scope}` : ""}`; return !l.length ? `${outside(x, y) ? `${x.name} ${low(outside(x, y)).replace("counted", "is counted")}` : `no return is held for ${x.name}`} (${by})` : !bad.length ? `${x.name} had no loss (${by})` : `${x.name} lost ${money(one.each[i].sum)} (${bad.map(rate).join("; ")}; ${by})`; });
  const uni = t.bad.filter((r) => r.h.whole).reduce((n, r) => n + lost(r, o), 0), gaps = (long ?? one).each.filter((e) => e.none.length).map((e) => `${e.h.name} for ${e.none.join(", ")}`);
  return [pick && `${tell(pick)}${b4} (filed by ${pick.h.filed}, EIN ${pick.h.number}, IRS file ${pick.id}).`, `In fiscal years ended in ${y}, ${t.n} of the ${t.has} Delaware Valley hospital filers with a return had expenses above revenue${b4}, ${money(t.sum)} in all; ${each.join(", and ")}${one.sum ? `. The two make ${money(one.sum)}, ${pct(one.share)} of it` : ""}.`, long && `In fiscal years ended in ${since[0]} to ${LAST} the two lost ${money(long.sum)} of ${money(long.all)}, ${pct(long.share)}.`,
    `Losses only: other filers’ surpluses are not taken off${t.none ? `, and no ${y} return is held for ${t.none} more filers` : ""}${gaps.length ? `; none is held for ${gaps.join(" or ")}` : ""}.`, uni && `${money(uni)} of the ${y} losses is the whole University of Pennsylvania.`, `Source: IRS Form 990, Part I line 19${o ? " less line 10" : ""}, as filed.`].filter(Boolean).join(" ");
}
/** The words over the facts keep the height of the longest thing they can say here, so nothing below moves when a block is touched. */
let kept = "";
function reserve() {
  if (!G.each || G.phone) { region.style.minHeight = "0"; kept = ""; said = ""; return speak(); }
  const v = state.value, k = [G.W, G.each, G.phone, app.classList.contains("low"), v.filer, v.with, v.income, v.list].join("|"); if (k === kept) return; kept = k; region.style.minHeight = "0";
  const was_ = [hover, v.pick]; let most = 0; const look = () => { said = ""; speak(true); most = Math.max(most, region.offsetHeight); };
  for (const y of YEARS) { hover = { year: y }; look(); }
  if (!G.phone) for (const r of D.returns.filter((r) => lost(r, out()) > 0 || G.each).sort((a, b) => tell(b).length + (b.h.scope ? 60 : 0) - tell(a).length - (a.h.scope ? 60 : 0)).slice(0, 8)) { hover = { r, year: r.year }; look(); }
  [hover] = was_; said = ""; region.style.minHeight = `${most}px`; speak();
}
function words() {
  const v = state.value, o = out();
  for (const { k, word } of sides) word.setAttribute("aria-label", `${D.of(v[k]).name}. Choose another hospital`);
  incomeWord.textContent = o ? "left out" : "counted"; unitWord.textContent = v.unit === "pct" ? "share of revenue" : "dollars"; axis.replaceChildren(h("b", {}, G.each ? "Expenses above revenue" : "Sum of shortfalls among loss filers"), ` in the Delaware Valley`, ...(G.each ? [", in ", unitWord] : []), ", investment income ", incomeWord);
  years.classList.toggle("stagger", G.cw < 24);
  if (G.phone || G.cw < 24) axis.append(h("span", { class: "year-note" }, "Fiscal year · ", h("b", {}, "Filers with a loss")));
  years.replaceChildren(...YEARS.map((y) => { const t = yearly(D, y, o); return h("button", { type: "button", "data-year": y, tabindex: String(y) === (v.year || "2025") ? "0" : "-1", "aria-pressed": String(v.year === String(y)), "aria-label": `${y}: ${t.n} of ${t.has} filers with a loss, ${money(t.sum)}`, onclick: () => { state.set({ year: v.year === String(y) ? "" : String(y) }); years.querySelector(`[data-year="${y}"]`).focus({ preventScroll: true }); }, onpointerenter: (e) => { if (e.pointerType === "mouse") point(null, y); }, onpointerleave: () => point(null) }, h("b", {}, G.cw < 34 ? `’${String(y).slice(2)}` : y), h("span", {}, G.cw < 56 ? t.n : `${t.n} of ${t.has}`)); }));
  for (const b of views.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.view === v.view));
}
function rowNames() {
  const v = state.value; if (!G.each) return void (names.replaceChildren(), D.filers.forEach((x) => drop(`row-${x.ein}`)));
  const heads = G.phone ? [] : [h("div", { class: "heads", style: { top: `${G.years + 24}px`, left: `${G.x1 + 8}px`, width: `${G.right - 8}px` } }, Object.entries(SORTS).map(([id, [t]]) => h("button", { type: "button", "data-sort": id, "data-key": `sort-${id}`, "aria-pressed": String(v.sort === id), "aria-label": `Order by ${t.toLowerCase()}, most first; ties by dollars lost`, onclick: () => { state.set({ sort: id }); names.querySelector(`[data-sort=${id}]`).focus({ preventScroll: true }); } }, t)))];
  names.replaceChildren(...heads, ...G.rows.map(({ r, y, line }) => { const e = h("div", { class: `row ${role(r.h.ein)}`, "data-row": r.h.ein, style: { left: `${G.M}px`, width: `${G.W - 2 * G.M}px` } }, h("button", { type: "button", class: "nm", style: { width: G.phone ? "auto" : `${G.gutter - 10}px` }, "aria-label": `${r.h.name}, ${r.deep ? "largest loss" : "latest return"}`, onclick: () => state.set({ pick: (r.deep ?? r.h.list.at(-1)).id }) }, r.h.short), h("button", { type: "button", class: "nums", style: { width: G.phone ? "auto" : `${G.right - 8}px` }, "aria-label": `${r.n} of ${r.of} returns with a loss, ${r.run.length} in a row, ${money(r.sum)} in all. Open them`, onclick: () => openRows(r.h.ein) }, h("span", { class: "n" }, `${r.n} of ${r.of}`), G.phone ? null : h("span", {}, r.run.length), h("span", {}, r.sum >= 5e4 && r.sum < 999.5e3 ? `$${(r.sum / 1e6).toFixed(1)}M` : money(r.sum))));
    put(`row-${r.h.ein}`, { y: G.phone ? y : line - 11 }, (n) => { e.style.top = `${f1(n.y)}px`; }); return e; }),
    G.never.length ? h("p", { class: "never", style: { top: `${G.bottom + 8}px`, left: `${G.M}px`, width: `${G.W - 2 * G.M}px` } }, h("b", {}, "No loss on any return held: "), G.never.map((r) => r.h.short + (r.h.whole ? " (whole university)" : "")).join(", ")) : "");
}
function keyed() {
  const sw = (c, w = 14, t = 14) => s("svg", { width: w, height: t }, s("rect", { class: `block ${c}`, width: w, height: t })), unit = state.value.unit === "pct" ? [10, `10% of ${ofWhat()}`] : [1e8, "$100M"], tall = Math.min(60, unit[0] * G.k), v = state.value, twice = D.returns.some((r) => lost(r, out()) > 0 && r.h.list.some((x) => x !== r && x.year === r.year));
  const items = [{ id: "a", mark: sw("a"), name: D.of(v.filer).short }, { id: "b", mark: sw("b"), name: D.of(v.with).short }, { id: "c", mark: sw("c"), name: "Another filer’s loss, one block a return" }, ...(G.phone || G.each ? [{ id: "f", mark: h("b", {}, yearly(D, LAST, out()).n), name: "Filers with a loss that year" }] : []),
    ...(G.each ? [{ id: "s", mark: s("svg", { width: 8, height: Math.ceil(tall) + 2 }, s("path", { class: "scale", d: `M0 1H8M4 1V${f1(tall + 1)}M0 ${f1(tall + 1)}H8` })), name: `${unit[1]} deep` }, ...(twice ? [{ id: "h", mark: sw("c", 7), name: "Two returns ended that year" }] : []), { id: "n", mark: s("svg", { width: 9, height: 9 }, s("rect", { class: "hole", x: 1, y: 1, width: 7, height: 7 })), name: "No return held" }]
      : [{ id: "r", mark: s("svg", { width: 16, height: 9 }, s("rect", { class: "runs a", width: 16, height: 3, y: 0 }), s("rect", { class: "runs b", width: 16, height: 3, y: 5 })), name: "Their years with a loss" }, { id: "n", mark: s("svg", { width: 9, height: 9 }, s("rect", { class: "hole", x: 1, y: 1, width: 7, height: 7 })), name: "No return held" }])];
  foot.replaceChildren(key({ items }).el);
}
function picture(id) {
  const w = 58, t = 26, g = s("svg", { width: w, height: t, "aria-hidden": "true" }), c = w / 16;
  if (id === "all") YEARS.forEach((y, i) => { const v = yearly(D, y, false).sum / Math.max(...YEARS.map((n) => yearly(D, n, false).sum)) * (t - 3); g.append(s("rect", { class: "ink", x: f1(i * c), y: 2, width: f1(c - .4), height: f1(v) })); });
  if (id === "all") g.append(s("path", { class: "zero", d: `M0 1H${w}` }));
  else ["231352181", "231352152", "230469150", "465338502"].forEach((e, j) => { g.append(s("path", { class: "zero", d: `M0 ${j * 7 + .5}H${w}` })); for (const r of D.of(e).list) if (lost(r, false)) g.append(s("rect", { class: "ink", x: f1((r.year - 2010) * c), y: j * 7 + 1, width: f1(c), height: f1(Math.max(.6, share(r, false) / 5)) })); });
  return g;
}

/* ---------- touch ---------- */
let was = "", busy = false;
function point(r, y) { if (busy) return; const now = r ? { r, year: r.year } : y ? { year: y } : null, k = `${now?.r?.id}|${now?.year}`; if (k === was) return; was = k; hover = now; mark(); table?.point(r ? r.id : null); }
/** What lies under the pointer: a block, by the nearest edge, or a year. */
function under(e) {
  const b = svg.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, i = Math.floor((x - G.x0) / G.cw); if (i < 0 || i > 15 || y < G.years) return null; const year = 2010 + i;
  if (y < G.y0 - 10) return { year };
  if (!G.each) { const l = D.returns.filter((r) => r.year === year && lost(r, out()) > 0); if (y > G.y0 + G.deep[i] + 8) return y < G.y0 + G.deep[i] + 34 ? { year } : null; return { year, r: nearest(l, y) }; }
  const row = G.rows.find((w) => y >= w.y - (G.phone ? 0 : 4) && y < w.y + w.h - (G.phone ? 0 : 4)); if (!row) return null; const l = row.r.h.list.filter((r) => r.year === year); return { year, r: l.find((r) => { const p = G.spots.get(r.id); return x >= p.x && x <= p.x + p.w; }) ?? l[0] };
}
const nearest = (l, y) => { let best = null, far = 1e9; for (const r of l) { const p = G.spots.get(r.id), d = y < p.y ? p.y - y : y > p.y + p.h ? y - p.y - p.h : 0; if (d < far) { far = d; best = r; } } return best; };
svg.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; const u = under(e); svg.style.cursor = u ? "pointer" : ""; point(u?.r ?? null, u?.year); });
svg.addEventListener("pointerleave", () => point(null));
svg.addEventListener("click", (e) => { const u = under(e); if (!u) return; if (u.r) { rove = u.r.id; state.set({ pick: state.value.pick === u.r.id ? "" : u.r.id }); } else state.set({ year: state.value.year === String(u.year) ? "" : String(u.year) }); });
svg.addEventListener("keydown", (e) => {
  const r = D.byId.get(e.target.dataset?.return); if (!r) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return void state.set({ pick: state.value.pick === r.id ? "" : r.id }); } if (e.key === "Escape" && state.value.pick) return void state.set({ pick: "" });
  const go = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!go) return; e.preventDefault(); const all = D.returns.filter((x) => lost(x, out()) > 0), p = G.spots.get(r.id), mid = p.y + p.h / 2; let to;
  if (go[0] && G.each) { const l = all.filter((x) => x.ein === r.ein); to = l[l.indexOf(r) + go[0]]; }
  else if (go[0]) { for (let y = r.year + go[0]; y >= 2010 && y <= 2025 && !to; y += go[0]) to = nearest(all.filter((x) => x.year === y), mid); }
  else if (G.each) { const i = G.rows.findIndex((w) => w.r.h.ein === r.ein); for (let j = i + go[1]; G.rows[j] && !to; j += go[1]) to = [...G.rows[j].r.bad].sort((a, b) => Math.abs(a.year - r.year) - Math.abs(b.year - r.year))[0]; }
  else { const l = all.filter((x) => x.year === r.year).sort((a, b) => G.spots.get(a.id).y - G.spots.get(b.id).y); to = l[l.indexOf(r) + go[1]]; }
  if (to) { rove = to.id; roving(); rects.get(to.id).focus({ focusVisible: true }); }
});
years.addEventListener("keydown", (e) => { const i = [...years.children].indexOf(e.target), to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: 15 }[e.key]; if (i < 0 || to === undefined || !years.children[to]) return; e.preventDefault(); years.children[to].focus(); });
years.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) point(null, +e.target.dataset.year); }); years.addEventListener("focusout", () => point(null));

/* ---------- choosing ---------- */
/** What a name typed also stands for: a filer that is kept out of the losses, with the reason. */
const left = (text, some) => { const norm = (t) => t.normalize("NFKD").toLowerCase().replace(/[’'.,–-]/g, "").replace(/\s+/g, " ").trim(), t = norm(text).split(" "), hit = text.trim().length > 2 ? D.left.filter((x) => t.every((w) => `${norm(x.filed)} ${x.ein}`.includes(w))) : []; return hit.length ? [h("div", { class: "colhead apart" }, "Not counted here"), ...hit.map((x) => h("p", { class: "leftout" }, x.filed, h("small", {}, x.why)))] : some ? [] : [h("p", { class: "nobody" }, "No filer by that name")]; };
function choose(k) {
  const v = state.value, other = k === "filer" ? "with" : "filer", o = out(), f = finder({ placeholder: "Find a hospital", "aria-label": "Find a hospital" }), box = h("div", {}), ids = D.filers.map((x) => x.ein);
  const fill = () => box.replaceChildren(...matches(f.input.value, ids, { words: (e) => D.of(e).words }).map(({ id, by }) => { const x = D.of(id), r = record(x, o); return h("button", { type: "button", class: "k-row", "data-ein": id, "aria-pressed": String(id === v[k]), onclick: () => { closeSheet(true); if (id === v[k]) return; state.set(id === v[other] ? { [k]: id, [other]: v[k] } : { [k]: id }); } }, h("span", { class: "who" }, x.name, by && by !== x.name ? h("small", {}, by.replaceAll("'", "’")) : null), h("span", { class: "count" }, r.n ? `${r.n} of ${r.of}` : `0 of ${r.of}`)); }), ...left(f.input.value, matches(f.input.value, ids, { words: (e) => D.of(e).words }).length));
  f.input.addEventListener("input", fill); fill(); const word = sides.find((x) => x.k === k).word;
  openSheet(word, h("div", { class: "pick", role: "dialog", "aria-label": `In place of ${D.of(v[k]).name}` }, f.el, h("div", { class: "colhead" }, h("span", {}, `In place of ${D.of(v[k]).short}`), h("span", {}, "Returns with a loss")), box), { focus: coarse.matches ? undefined : f.input }); const box_ = box.closest(".k-sheet"); if (box_) box_.style.minHeight = `${box_.offsetHeight}px`; // fewer rows, same place
}
const options = (word, k, rows) => openSheet(word, h("div", { role: "dialog", "aria-label": word.textContent }, rows.map(([id, t, n]) => h("button", { type: "button", class: "k-row split", "data-value": id, "aria-pressed": String(state.value[k] === id), onclick: () => { closeSheet(true); if (state.value[k] !== id) state.set({ [k]: id }); } }, h("span", {}, t), n ? h("span", { class: "count" }, n) : null))));
incomeWord.onclick = () => { const n = (o) => `${D.returns.filter((r) => lost(r, o) > 0).length} losses`; options(incomeWord, "income", [["in", "Counted, as on the return", n(false)], ["out", "Left out, with gains on sales", n(true)]]); };
unitWord.onclick = () => options(unitWord, "unit", [["usd", "Dollars"], ["pct", "Share of revenue"]]);

/* ---------- the years stay in sight ---------- */
/** Forty rows are longer than a window: the years, and the words that sort the rows, stop at its top. */
const stay = () => { const by = G.each ? Math.max(0, Math.min(scrollY - G.years + 6, G.bottom - G.years - G.yearHeight - 18)) : 0, heads = names.querySelector(".heads"); app.classList.toggle("stuck", by > 0); years.style.transform = by ? `translateY(${by}px)` : ""; if (heads) heads.style.transform = years.style.transform; };
addEventListener("scroll", stay, { passive: true });

/* ---------- start ---------- */
const source = (d) => ({
  cite: cite(),
  from: [[link("IRS Form 990 returns", d.source_url), `, ${D.filers.length} hospital filers, fiscal years ended ${month(D.returns.reduce((a, r) => (r.e < a ? r.e : a), "9"))} to ${month(D.returns.reduce((a, r) => (r.e > a ? r.e : a), ""))}, as filed, in dollars of each year. Commons data of December 24, 2026`]],
  counted: ["Loss: total expenses above total revenue, Part I line 19. Investment income is Part I line 10, with gains on sales; left out, it is taken from revenue. Gains not yet sold are never in it.", filingNote, "Years end in June or December; a year here is the one the return ended in.", `Not counted: ${D.left.filter((x) => x.role === "parent").length} parents, whose money is their hospitals’ again; ${D.left.filter((x) => x.role === "outside").length} filers mostly outside the nine counties; Thomas Jefferson University; and returns from before a filer had a hospital here (Tower Health to 2017, Einstein Montgomery, ChristianaCare West Grove). Hospitals without a return here, for-profit and government ones among them, are not counted either.`, "The University of Pennsylvania’s return covers the whole university; Tower Health’s covers its hospitals in the nine counties, and Reading Hospital files its own."],
});
try {
  await Promise.all([document.fonts.load('600 13px "IBM Plex Sans"'), document.fonts.load('400 13px "IBM Plex Sans"')]);
  const [filings, amounts, [src]] = await Promise.all([q("filings"), q("amounts"), q("source")]); D = gather(filings, amounts);
  const known = (e) => !!D.of(e), one = (v, l, d) => (l.includes(v) ? v : d);
  mend(state, (v) => { const filer = known(v.filer) ? v.filer : "231352181", w = known(v.with) && v.with !== filer ? v.with : filer === "231352152" ? "231352181" : "231352152"; return { filer, with: w, year: YEARS.includes(+v.year) ? v.year : "", income: one(v.income, ["in", "out"], "in"), view: one(v.view, ["all", "each"], "all"), unit: one(v.unit, ["usd", "pct"], "usd"), sort: one(v.sort, Object.keys(SORTS), "sum"), pick: D.byId.has(v.pick) ? v.pick : "", rows: /^(all|(20\d\d)(-all)?|\d{9})?$/.test(v.rows) && (!/^\d{9}$/.test(v.rows) || known(v.rows)) ? v.rows : "" }; });
  for (const [id, t] of [["all", "All together"], ["each", "Each hospital"]]) views.append(h("button", { type: "button", "data-view": id, onclick: () => state.value.view !== id && state.set({ view: id }) }, picture(id), h("span", {}, t)));
  table = lossList({ D, state, out, where: (id) => rects.get(id) ?? null, onchoose: (id) => state.set({ pick: D.byId.has(id) ? id : "" }), onpoint: (id) => point(D.byId.get(id) ?? null) }); table.onopen = (is) => state.set(is ? { list: true } : { list: false, rows: "" }, { replace: true });
  acts = corner({ reset: () => { table.close(); state.reset(); }, source: () => source(src), download: () => save({ D, state, out, table }), list: table });
  app.append(svg, h("header", {}, h1, views), axis, years, names, told, dock, foot, acts.el);
  const refresh = () => { table.fill(); acts.changed(!state.isDefault()); };
  refresh(); draw(0); shownView = state.value.view; if (state.value.list) table.open(acts.list, { quiet: true });
  state.subscribe((v, changed) => {
    if (!changed && v.list !== table.isOpen) { if (v.list) table.open(acts.list, { quiet: true }); else table.close(); }
    refresh(); const only = changed?.every((k) => ["list", "rows"].includes(k)); if (only) return speak(); if (changed?.every((k) => k === "pick")) { for (const [id, el] of rects) el.setAttribute("aria-pressed", String(id === v.pick)); roving(); mark(); if (G.each || G.phone) settle(); return; }
    hover = null; was = ""; const arranged = shownView !== v.view; shownView = v.view; draw(arranged ? 700 : 600); if (arranged && !matchMedia("(prefers-reduced-motion: reduce)").matches) for (const n of [names, told, lanes, ...back.querySelectorAll(".tick, .notch, .hole, .runs")]) n.animate([{ opacity: 0 }, { opacity: 0, offset: .3 }, { opacity: 1 }], { duration: 700 }); if (changed?.includes("view")) announce(v.view === "each" ? "Each hospital on its own line" : "All losses of a year together");
  });
  const settle = () => { if (G.each && !G.phone) { const h0 = told.offsetHeight; if (Math.abs(G.axis - (G.H >= 800 ? 104 : 94) - h0 - 22) > 3) draw(0); if (told.getBoundingClientRect().top < 0) scrollTo({ top: 0, behavior: "smooth" }); } };
  let size = ""; new ResizeObserver(() => requestAnimationFrame(() => { const now = `${app.clientWidth}x${innerHeight}`; if (now !== size) { size = now; draw(0); } })).observe(app); addEventListener("resize", () => { const now = `${app.clientWidth}x${innerHeight}`; if (now !== size) { size = now; draw(0); } });
  ready();
} catch (e) { fail(e); }
