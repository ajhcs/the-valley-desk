import { filingNote } from "../shared/filing-order.js";
import { q, createState, h, s, ready, fail, announce } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as finder, mend, link } from "../shared/corner.js";
import { list, agree, figure, gap, isGap, nearest, download, unavailable } from "../shared/evidence.js";
import { gather, seek, became, without, onDay, inMonth, curly } from "./filers.js";
import { scene, blend } from "./scene.js";

const TEMPLE = "232825878", COOPER = "210634462", BLUE = "var(--viz-1)", RUST = "var(--viz-2)";
const state = createState({ filer: TEMPLE, with: COOPER, start: 2019, list: false });
const main = document.querySelector("main"), still = matchMedia("(prefers-reduced-motion: reduce)");
const V = () => state.value, clamp = (n, a, b) => Math.max(a, Math.min(b, n)), ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
let all, years, end, out, L, now = null, view = null, table, acts, src, spoken = null, read = null, held = null, pointed = null, frame = 0;

const NEAR = 1; // dollars per $100: a lead under this is called level
const per = (n) => figure(n, "$", 2), pct = (n) => `${n < 0 ? "−" : "+"}${Math.abs(n * 100).toFixed(1)}%`;
const money = (v) => figure(v, "$M", 1);
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const side = (k) => all.get(k === "a" ? V().filer : V().with), hue = (k) => (k === "a" ? BLUE : RUST);
const starts = () => years.slice(0, -1);
/** The two amounts from one starting year, and who is ahead, all as they are printed. */
function pair(start) {
  const p = became(side("a"), start, end), z = became(side("b"), start, end); if (!p || !z) return null;
  const g = agree(p, z, { unit: "$", least: 2, most: 2 }), tie = g.a === g.b, by = Math.abs(Math.round(p * 100) - Math.round(z * 100)) / 100, near = by < NEAR; return { ...g, tie, near, ahead: tie ? null : p > z ? "a" : "b", side: near ? "near" : p > z ? "a" : "b" };
}
function rank(f) {
  const of = [...all.values()].map((x) => became(x, V().start, end)).filter(Boolean).map((n) => Math.round(n * 100)), mine = became(f, V().start, end); if (!mine) return null;
  const n = Math.round(mine * 100), at = of.filter((x) => x > n).length + 1; return { text: `${of.filter((x) => x === n).length > 1 ? "Tied " : ""}${nth(at)} of ${of.length} filers`, of: of.length };
}

/* ---------- the parts that stay ---------- */
const yearWord = h("button", { type: "button", class: "k-word", id: "since", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => pickYear() });
const title = h("h1", {}, "Hospital spending growth ", h("span", { class: "nb" }, "since ", yearWord));
const scope = h("p", { class: "scope" });
const parts = {};
/** How far apart the two are at the end: on the rung between the two ropes, or under the lesser figure where there is no room beside it. */
const gapLine = h("p", { class: "gap", id: "apart" });
const stage = h("div", { class: "stage" }), foot = h("div", { class: "foot" }), svg = s("svg", { "aria-hidden": "true" });
const G = {}; const layer = (name, on = svg) => (G[name] = on.appendChild(s("g", { class: `g-${name}` })));
const ends = { a: h("div", { class: "end a", id: "end-a" }), b: h("div", { class: "end b", id: "end-b" }) };
const tab = h("button", { type: "button", class: "tab", id: "clamp", role: "slider", "aria-label": "Starting year", "aria-orientation": "horizontal" });
const reader = h("div", { class: "reader", id: "reader", tabindex: "0", role: "slider", "aria-label": "Read one year" });
const plotName = h("p", { class: "name", id: "plot-name" }), stripName = h("p", { class: "name", id: "strip-name" }), begun = h("p", { class: "begun" }, "Fiscal year begun");
const tag = h("div", { class: "tag", hidden: true }), nodes = new Map();
const put = (g, id, name, attrs = {}) => { let n = nodes.get(id); if (!n) nodes.set(id, n = g.appendChild(s(name, attrs))); return n; };
const set = (n, attrs) => { for (const k in attrs) { const v = attrs[k]; if (n.__[k] !== v) { n.__[k] = v; if (v === null) n.removeAttribute(k); else n.setAttribute(k, v); } } return n; };
const at = (g, id, name, attrs, text) => { const n = put(g, id, name); n.__ ??= {}; set(n, attrs); if (text !== undefined && n.textContent !== text) n.textContent = text; return n; };

function build() {
  main.append(h("header", { class: "top" }, title, scope), stage, foot);
  const clip = s("clipPath", { id: "after" }, s("rect", { id: "after-r" })), box = s("clipPath", { id: "box" }, s("rect", { id: "box-r" })); const g = (id, a, b, y) => s("linearGradient", { id, x1: 0, x2: 0, y1: 0, y2: 1 }, s("stop", { offset: 0, "stop-color": a }), s("stop", { offset: y, "stop-color": "#fff" }), s("stop", { offset: 1 - y, "stop-color": "#fff" }), s("stop", { offset: 1, "stop-color": b }));
  // before the starting year a pale line may run on past the picture: there it fades out
  const mask = s("mask", { id: "runs-on", maskUnits: "userSpaceOnUse", x: 0, y: 0, width: 4000, height: 4000 }, s("rect", { id: "fade-l", x: 0, y: 0 }), s("rect", { id: "fade-r", y: 0, width: 4000, height: 4000, fill: "#fff" }));
  svg.append(s("defs", {}, clip, box, mask, g("fade", "#000", "#000", .09)));
  layer("grid"); const inside = svg.appendChild(s("g", { "clip-path": "url(#box)" })); layer("strands", inside).setAttribute("mask", "url(#runs-on)"); layer("before", inside); layer("rungs", inside); layer("after", inside).setAttribute("clip-path", "url(#after)");
  for (const n of ["leaders", "notes", "clamp", "read", "strip", "values", "years"]) layer(n);
  stage.append(svg, plotName, stripName, begun, reader, ends.a, ends.b, tag, tab);
}

/* ---------- room ---------- */
function measure() {
  const m = document.documentElement.clientWidth < 700 ? 20 : Math.round(clamp(main.clientWidth * .078, 36, 116)); main.style.setProperty("--k-margin", `${m}px`);
  const W = main.clientWidth - 2 * m, phone = W < 560, low = innerHeight < 720, narrow = W < 900; main.classList.toggle("phone", phone); main.classList.toggle("low", low && !phone); main.classList.toggle("narrow", narrow && !phone);
  const right = phone ? 112 : narrow ? 184 : low ? 226 : 270, left = phone ? 34 : 52, x0 = left + 8, x1 = W - right - (phone ? 12 : narrow ? 26 : 88);
  reserve(); plotWords(); Object.assign(plotName.style, { left: `${phone ? 0 : x0 - 8}px`, width: `${phone ? W : x1 - x0 + 8}px` }); Object.assign(stripName.style, { left: `${phone ? 0 : x0 - 8}px`, width: `${phone ? W : W - x0 + 8}px` });
  const name = plotName.offsetHeight + (phone ? 10 : 5), bars = phone ? 64 : low ? 48 : innerHeight < 840 ? 72 : 96, strip = 44 + stripName.offsetHeight + (low ? 20 : 26), under = strip + bars + (phone ? 60 : low ? 56 : 64);
  const free = innerHeight - stage.offsetTop - foot.offsetHeight - 4, H = phone ? name + 342 + under : Math.max(low ? 350 : 430, free), plot = H - name - under;
  L = { W, H, phone, wide: !phone && !narrow, short: low || narrow || phone, right, top: name, above: 0, plot, x0, x1, x: (y) => x0 + (y - years[0]) / (end - years[0]) * (x1 - x0), bars, axis: name + plot + 8, label: name + plot + 44, strip: name + plot + strip };
  L.col = (x1 - x0) / (end - years[0]);
  stage.style.height = `${H}px`; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); for (const k of ["a", "b"]) { ends[k].style.width = `${right}px`; ends[k].style.left = `${W - right}px`; }
  const to = (id, o) => { const n = document.getElementById(id); for (const k in o) n.setAttribute(k, o[k]); };
  to("box-r", { x: x0 - 8, width: x1 - x0 + 16, y: name - 4, height: plot + 4 }); to("fade-l", { y: name - 4, height: plot + 4, fill: "url(#fade)" });
  Object.assign(reader.style, { left: `${x0 - 8}px`, top: `${name}px`, width: `${x1 - x0 + 16}px`, height: `${plot}px` });
  stripName.style.top = `${L.label}px`; Object.assign(begun.style, { top: `${L.axis + 4}px`, left: phone ? "auto" : `${W - right}px`, right: phone ? "0" : "auto" }); begun.textContent = phone ? "Year begun" : "Fiscal year begun";
}
/** The key keeps the room its longest form needs for these two, so that the drawing stands still while the year moves. */
let room = "";
function reserve() {
  const key = [V().filer, V().with, foot.clientWidth, main.className].join(); if (key === room) return; room = key; foot.style.minHeight = ""; let most = 0;
  const low = h("div", { class: "foot try", "aria-hidden": "true" }); main.append(low); low.style.width = `${foot.clientWidth}px`; for (const y of starts()) { keys(low, y); most = Math.max(most, low.offsetHeight); } low.remove(); foot.style.minHeight = `${most}px`;
}
const sizes = () => ({ a: ends.a.offsetHeight, b: ends.b.offsetHeight });
const lay = (start = V().start) => scene(L, all, { start, a: V().filer, b: V().with, years, end }, sizes());

/* ---------- words ---------- */
/** The break that turns the start round, if either hospital has one: the last after the starting year, or the one with a known cause before it. */
function breakOf(start) {
  const all2 = ["a", "b"].flatMap((k) => side(k).jumps.map((j) => ({ ...j, k }))), after = all2.filter((j) => j.from >= start).sort((p, z) => p.year - z.year || !!p.why - !!z.why).at(-1), j = after ?? all2.filter((x) => x.why).at(-1), year = j && (after ? j.year : j.from);
  const t = j && year < end && year !== start && pair(year); return t ? { j, after: !!after, year, t, why: j.why } : null;
}
/** Who is ahead, and by what: the words are few and the figures carry them. */
const ahead = (t, name) => (t.tie ? `the same, ${t.a}` : t.near ? `nearly the same, ${name("a")} ${t.a}, ${name("b")} ${t.b}` : `${name(t.ahead)} leads, ${t[t.ahead]} to ${t[t.ahead === "a" ? "b" : "a"]}`);
const less = (g) => (g.tie ? "the same" : g.near ? `nearly the same, ${g.apart} apart` : `${g.apart} less`);
/** The page as sentences that stand alone, for the two hospitals and the year that are chosen. */
function cite() {
  const { start } = V(), g = pair(start), b = breakOf(start), name = (k) => side(k).short;
  const one = (k) => { const f = side(k), a = f.by.get(start), z = f.by.get(end); return a && z ? `${f.name} ${g ? g[k] : per(became(f, start, end))} (${money(a.v)} to ${money(z.v)}, ${range(a)} compared with ${range(z)})` : `${f.name}: ${without(f, start)}`; };
  const first = g && g.ahead === "b" ? "b" : "a", other = first === "a" ? "b" : "a", why = b?.why && b.why.joined <= side(b.j.k).by.get(b.j.from).e ? `, which held ${b.why.name} for ${months(b.why.joined, side(b.j.k).by.get(b.j.from).e)} months of the year begun in ${b.j.from}` : "", big = ["a", "b"].flatMap((k) => side(k).jumps.filter((j) => j.from >= start && !j.why).map((j) => `${name(k)} ${pct(j.change)} ${j.year - j.from > 1 ? `from ${j.from} to ${j.year}` : `in ${j.year}`}`));
  return [`Hospital spending in the fiscal year begun in ${end} for every $100 in the one begun in ${start}: ${one(first)}; ${one(other)}${g ? `; ${less(g).replace(/less$/, "apart")}` : ""}.`,
    b?.why ? `${b.why.name} joined ${name(b.j.k)}’s return on ${onDay(b.why.joined)}${why.replace(", which held", "; the return held").replace(b.why.name, "it")}.` : "", big.length ? `Changes of 20% or more in one step: ${big.join("; ")}.` : "",
    b ? `From ${b.year}: ${ahead(b.t, name)}.` : "", ...["a", "b"].filter((k) => side(k).wide).map((k) => `The ${name(k)} return covers the whole university.`),
    "Total expenses of nonprofit hospital filers around Philadelphia, full-year returns only, not adjusted for inflation. Internal Revenue Service, Form 990, Part I, line 18."].filter(Boolean).join(" ");
}
function plotWords() {
  plotName.replaceChildren(`What $100 spent in ${V().start} became`, h("span", {}, ", ratio scale"));
  const sides = new Set(starts().map((y) => pair(y)?.side));
  stripName.replaceChildren(`Lead in ${end} per $100, by starting year`, h("span", {}, [["a", side("a").short], ["b", side("b").short], ["near", "Under $1 apart"]].filter(([k]) => sides.has(k)).map(([k, t]) => h("span", { class: `lk ${k}` }, h("i"), t))));
}
function keys(into, start) {
  const A = side("a"), B = side("b");
  const gone = [...all.values()].filter((f) => !f.by.has(start)), other = all.size - gone.filter((f) => f !== A && f !== B).length - 2;
  const some = (t) => ["a", "b"].some((k) => side(k).jumps.some(t)), lacks = starts().map((y) => [A, B].filter((f) => !f.by.has(y)).length), names = gone.map((f) => f.short);
  into.replaceChildren(...[
    [s("path", { d: "M1 13 25 3", class: "k-strand" }), `One of ${other} other filers`],
    some((j) => j.year - j.from === 1) && [[s("path", { d: "M1 13 25 3", class: "k-hollow" }), s("path", { d: "M1 13 25 3", class: "k-core" })], "Change of 20% or more"],
    [s("path", { d: "M2 8H25", class: "k-dots" }), "No full-year return"],
    Math.max(...lacks) > 0 && [s("rect", { x: 7.5, y: 2.5, width: 11, height: 11, class: "k-none" }), `No full-year return for ${lacks.includes(2) ? "one or both" : "one"} of the two`],
    gone.length && [null, `No full ${start} return: ${names.length > 3 ? `${names.length} filers` : names.join(", ")}`],
  ].filter(Boolean).map(([m, t]) => h("span", { class: "k" }, m && s("svg", { width: 26, height: 16, "aria-hidden": "true" }, m), t)));
}
/** The other side of a break in either return, beside the figure it turns round: what the same dollars became from that year, and who leads then. A press moves the start there. */
function other({ year, t, after }, k) {
  const press = t.near ? k === "b" : k === t.ahead, says = `${t.near ? (t.tie ? "level " : "nearly level ") : press ? "leads " : ""}from ${year}`;
  return h("p", { class: `alt${press && !t.near ? " leads" : ""}` }, h("b", {}, t[k]), " ", press ? h("button", { type: "button", class: "ev-act", id: after ? "from-after" : "from-before", onclick: () => { state.set({ start: year }); (document.querySelector("#from-before, #from-after") ?? tab).focus({ preventScroll: true }); } }, says) : h("span", {}, says));
}
function words() {
  const { start } = V(), A = side("a"), B = side("b"), g = pair(start);
  if (yearWord.textContent !== String(start)) yearWord.textContent = start;
  scope.textContent = `${all.size} nonprofit hospital filers around Philadelphia, ${years[0]} to ${end}, not inflation-adjusted`;
  plotWords(); const b = breakOf(start);
  const says = cite().split(". ")[0]; if (spoken !== null && says !== spoken && !held) announce(says); spoken = says; const under = g && (g.near ? "b" : g.ahead === "a" ? "b" : "a");
  const beside = L.wide && g && !g.near;
  for (const k of ["a", "b"]) {
    const f = side(k), n = became(f, start, end), r = rank(f), a = f.by.get(start), z = f.by.get(end), word = h("button", { type: "button", class: "k-word", id: `pick-${k}`, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `${f.name}, change`, onclick: () => pickFiler(k) }, f.short);
    const near = nearest(starts().filter((y) => f.by.has(y)), start), filed = f.wide ? "The whole university" : "";
    word.replaceChildren(...f.short.split("/").flatMap((t, i) => (i ? [h("wbr"), `/${t}`] : [t])));
    const p = parts[k] = n ? { val: h("b", { class: "val" }, per(n)), alt: b ? other(b, k) : null, gap: k === under && !beside ? gapLine : null, sum: h("p", { class: "sum" }, `${money(a.v)} to ${money(z.v)}`), to: h("p", { class: "to" }, `${inMonth(a.s).slice(0, 3)} ${a.s.slice(0, 4)}–${inMonth(z.e).slice(0, 3)} ${z.e.slice(0, 4)}`), rank: h("button", { type: "button", class: "rank", id: `rank-${k}`, onclick: () => { table.open(acts.list); table.choose(f.ein); } }, r.text) } : null;
    if (p) p.was = { val: p.val.textContent, sum: p.sum.textContent, to: p.to.textContent };
    ends[k].replaceChildren(h("h2", {}, word), ...(p ? [h("div", { class: "figs" }, ...[p.val, p.gap, p.alt].filter(Boolean)), p.sum, p.to, filed && h("p", { class: "filed" }, filed), p.rank].filter(Boolean)
      : [h("p", {}, `${start}: ${without(f, start)}`), h("button", { type: "button", class: "ev-act", onclick: () => state.set({ start: near }) }, `View ${near}`)]));
  }
  gapLine.hidden = !g; gapLine.textContent = !g ? "" : beside ? g.apart : less(g); gapLine.dataset.ahead = g && !g.near ? g.ahead : ""; if (beside && gapLine.parentNode !== stage) stage.append(gapLine); else if (!g) gapLine.remove(); if (!beside) gapLine.style.transform = "";
  stage.classList.remove("snug"); stage.classList.toggle("snug", ends.a.offsetHeight + ends.b.offsetHeight + 14 > L.plot + L.top - 6); // a short window keeps the filers' legal names for the list
  keys(foot, start);
  tab.textContent = start; for (const [k, v] of Object.entries({ "aria-valuemin": years[0], "aria-valuemax": end - 1, "aria-valuenow": start, "aria-valuetext": `${start}. ${g ? `${A.short} ${g.a}, ${B.short} ${g.b}` : "No comparison"}` })) tab.setAttribute(k, v);
}

/* ---------- the drawing ---------- */
const runs = (f, g) => { const out = [[]]; f.years.forEach((y, i) => { if (i && y - f.years[i - 1] > 1) out.push([]); const v = g[`s${f.ein}.${y}`]; if (v !== null) out.at(-1).push([L.x(y), v]); }); return out.filter((r) => r.length); };
const path = (r) => (r.length > 1 ? `M${r.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}` : `M${r[0][0] - 3},${r[0][1]}h6`);
function paint(g) {
  now = g; const { start } = V(), A = side("a"), B = side("b"), cx = g.cx;
  for (const k in g) if (/^t\d/.test(k)) { const t = k.slice(1), o = g[k] < L.top - 6 || g[k] > L.top + L.plot + 2 ? 0 : g[`to${t}`]; at(G.grid, `l${t}`, "line", { x1: L.x0 - 8, x2: L.x1 + 8, y1: g[k], y2: g[k], opacity: o, class: t === "100" ? "base" : "" }); at(G.grid, `n${t}`, "text", { x: L.x0 - 16, y: g[k] + 4.5, "text-anchor": "end", opacity: o, class: t === "100" ? "b" : "" }, `$${t}`); }
  for (const f of all.values()) {
    const r = runs(f, g), d = r.map(path).join(""), k = f === A ? "a" : f === B ? "b" : "", lit = !k && pointed === f.ein;
    const own = at(k ? G.before : G.strands, `s${f.ein}`, "path", { d: d || "M0,0", opacity: d ? g[`o${f.ein}`] : 0, class: `strand ${k}${lit ? " lit" : ""}` }), home = k ? G.before : G.strands; if (own.parentNode !== home) home.append(own);
    const gaps = r.slice(1).map((x, i) => `M${r[i].at(-1).join(",")}L${x[0].join(",")}`).join(""); const span = at(home, `g${f.ein}`, "path", { d: gaps || "M0,0", opacity: gaps ? g[`o${f.ein}`] : 0, class: `bridge ${k}` }); if (span.parentNode !== home) home.append(span);
    if (k) at(G.after, `h${k}`, "path", { d: gaps || "M0,0", opacity: gaps ? g[`o${f.ein}`] : 0, class: `bridge full ${k}` });
  }
  const left = document.getElementById("fade-l"), rest = document.getElementById("fade-r"); left.setAttribute("width", Math.max(0, cx)); rest.setAttribute("x", cx);
  for (const [k, f] of [["b", B], ["a", A]]) { const d = runs(f, g).map(path).join(""); at(G.after, `after${k}`, "path", { d: d || "M0,0", opacity: d ? g[`o${f.ein}`] : 0, class: `rope ${k}` }); }
  document.getElementById("after-r").setAttribute("x", cx); document.getElementById("after-r").setAttribute("y", 0); document.getElementById("after-r").setAttribute("width", Math.max(0, L.W - cx)); document.getElementById("after-r").setAttribute("height", L.H);
  for (const y of years) { const p = g[`ra${y}`], z = g[`rb${y}`], on = p !== null && z !== null, x = L.x(y); if (y !== end && !nodes.has(`r${y}`) && read !== y) continue; at(G.rungs, `r${y}`, "line", { x1: x, x2: x, y1: on ? p : 0, y2: on ? z : 0, opacity: on && (y === (read ?? end)) ? x >= cx - 1 ? 1 : .3 : 0, class: `rung ${on && z < p ? "b" : "a"}${read === y ? " lit" : ""}` }); }
  jumps(g); reading(g);
  // the clamp: both ropes pass through it at $100
  at(G.clamp, "post", "line", { x1: cx, x2: cx, y1: g.zero, y2: L.axis + 2, class: "post" });
  at(G.clamp, "block", "rect", { x: cx - 8, y: g.zero - 13, width: 16, height: 26, rx: 2, class: "block" }); at(G.clamp, "cut", "path", { d: `M${cx - 2.5},${g.zero - 6}v12M${cx + 2.5},${g.zero - 6}v12`, class: "cut" });
  tab.style.transform = `translate(${cx}px, ${L.axis}px) translateX(-50%)`; tab.style.setProperty("--reach", `${L.axis - g.zero + 16}px`);
  const apart = clamp(Math.abs(g.ea - g.eb) / ((g.ea < g.eb ? ends.a : ends.b).offsetHeight || 1), 0, 1); ends.b.style.opacity = apart > .98 ? 1 : apart ** 2; // two names that trade places do not print over each other
  for (const k of ["a", "b"]) ends[k].style.transform = `translateY(${g[`e${k}`]}px)`;
  for (const k of ["a", "b", "hi", "lo"]) {
    const y = g[`h${k}`], to = g[`e${k}`], f = k === "a" ? A : k === "b" ? B : view[k === "hi" ? "top" : "low"], on = y !== null && f && f.by.has(start); if (y === null && !nodes.has(`j${k}`)) continue;
    if (k.length > 1 && ["a", "b"].some((z) => to + 16 > g[`e${z}`] && to < g[`e${z}`] + ends[z].offsetHeight)) { for (const n of [`j${k}`, `t${k}`]) if (nodes.has(n)) set(nodes.get(n), { opacity: 0 }); continue; } // while names pass one another
    const mid = on ? to + (k.length > 1 ? 9 : L.phone ? 10 : 15) : 0, x = L.x1; at(G.leaders, `j${k}`, "path", { d: on ? `M${x + 6},${y}L${L.W - L.right - 6},${mid}` : "M0,0", opacity: on && !(k.length > 1 ? pointed : read !== null) ? 1 : 0, class: `lead ${k}` });
    if (k.length > 1) at(G.leaders, `t${k}`, "text", { x: L.W - L.right, y: mid + 4.5, opacity: on && !pointed ? 1 : 0 }, on ? `${f.short} ${per(became(f, start, end))}` : "");
  }
  if (gapLine.parentNode === stage) { const p = g[`ra${end}`], z = g[`rb${end}`]; if (p !== null && z !== null) gapLine.style.transform = `translate(${L.x1 + 10}px, ${(p + z) / 2 - 11}px)`; }
  strip(g);
}
/** A change of a fifth or more in one year is a hollow piece of rope, with what is known about it. Before the starting year it is as pale as the rope is there. */
function jumps(g) {
  const { start } = V(), used = new Set(), full = { a: null, b: null }, past = { a: null, b: null }; let taken = null;
  for (const k of ["a", "b"]) {
    const f = side(k); if (!f.by.has(start)) continue;
    for (const j of f.jumps) {
      const id = `${k}${j.year}`, ends = { x1: L.x(j.from), x2: L.x(j.year), y1: g[`s${f.ein}.${j.from}`], y2: g[`s${f.ein}.${j.year}`], opacity: 1 };
      if (j.year - j.from === 1) { used.add(id); at(G.rungs, `was${id}`, "line", { ...ends, opacity: .38, class: `hollow ${k}` }); at(G.rungs, `wascore${id}`, "line", { ...ends, class: "core" }); at(G.after, `core${id}`, "line", { ...ends, class: "core" }); }
      if (j.from >= start) { if (!full[k] || Math.abs(j.change) + !!j.why > Math.abs(full[k].change) + !!full[k].why) full[k] = j; } else if (j.why) past[k] = j;
    }
  }
  for (const [id, n] of nodes) { const t = /^(?:was|wascore|core)([ab]\d+)$/.exec(id); if (t && !used.has(t[1])) set(n, { opacity: 0 }); }
  for (const k of ["a", "b"]) {
    const j = full[k] ?? past[k], f = side(k), before = !full[k], show = !!j && read === null && !pointed, t = at(G.notes, `note${k}`, "text", { opacity: show ? 1 : 0, class: `note ${k}` }), e = at(G.notes, `tie${k}`, "line", { opacity: show ? 1 : 0, class: "tie" }); if (!j) { t.replaceChildren(); delete t.dataset.says; continue; }
    const x = (L.x(j.from) + L.x(j.year)) / 2, y = (g[`s${f.ein}.${j.from}`] + g[`s${f.ein}.${j.year}`]) / 2, o = g[`s${side(k === "a" ? "b" : "a").ein}.${j.year}`], over = before || o === undefined || o === null || g[`s${f.ein}.${j.year}`] <= o;
    const size = `${pct(j.change)} in ${j.year - j.from > 1 ? `${j.year - j.from} years` : "one year"}`, held = j.why && j.why.joined <= f.by.get(j.from).e ? months(j.why.joined, f.by.get(j.from).e) : 0;
    const says = j.why ? L.phone ? [curly(j.why.name), `joined ${onDay(j.why.joined).replace(/^(\w{3})\w*/, "$1")}`, ...(before ? [] : [size])] : [`${curly(j.why.name)} joined`, onDay(j.why.joined), ...(before ? [] : [...(held ? [`${held} months of ${j.from}’s return`] : []), size])] : [size];
    const wide = Math.max(...says.map((w) => w.length)) * (L.phone ? 6.6 : 7.9), line = L.phone ? 16 : 20, tall = (says.length - 1) * line;
    const left = over === j.change > 0, by = x - (L.phone ? 22 : 40), clear = !before && by > g.cx - 6 && by - wide < g.cx + 6 ? g.cx - 14 : by /* never across the clamp */, tx = left ? Math.max(clear, wide + L.x0) : Math.min(x + 34, L.x1 - wide), from = left ? tx - wide : tx;
    const roof = !before ? 0 : Math.min(g.zero - 46, ...[...all.values()].flatMap((z) => z.years.filter((i) => L.x(i) > from - L.col && L.x(i) < tx + L.col && i !== start).map((i) => g[`s${z.ein}.${i}`] ?? 1e4))); // clear of every line that runs there
    let base = before ? Math.max(L.top + 16, roof - 12 - tall) : over ? L.phone && left ? L.top + 14 : Math.max(L.top + 14, y - 30 - tall) : Math.min(L.top + L.plot - 8 - tall, y + 48);
    if (!over && base - line < g.zero && base > g.zero - 6) base = g.zero + line + 2;
    if (over && !before && base - line < g.zero && base + tall > g.zero - 6) base = g.zero - 10 - tall; // never across the $100 line
    if (taken && from < taken.to && from + wide > taken.from && base - line < taken.end && base + tall > taken.base - line) base = base > taken.base || taken.base - tall - line - 4 < L.top + 14 ? taken.end + line + 4 : taken.base - tall - line - 4; // two notes in one place stand one over the other
    taken = { from, to: from + wide, base, end: base + tall };
    if (L.phone && !left) { t.replaceChildren(); delete t.dataset.says; set(t, { opacity: 0 }); set(e, { opacity: 0 }); continue; } // no room there; the line under the bars has the way round
    if (t.dataset.says !== says.join("|") + left) { t.dataset.says = says.join("|") + left; t.replaceChildren(...says.map((w, i) => s("tspan", { "font-weight": i ? 400 : 600 }, w))); }
    set(t, { "text-anchor": left ? "end" : "start" }); [...t.children].forEach((n, i) => { n.setAttribute("x", tx); n.setAttribute("y", base + i * line); });
    const down = left && tx > x - 10; set(e, { x1: down ? x : tx + (left ? 5 : -5), y1: down ? over ? base + tall + 5 : base - line : over ? base + tall - 4 : base - 5, x2: x, y2: y - (before ? 4 : 0) });
  }
}
const months = (from, to) => (+to.slice(0, 4) - +from.slice(0, 4)) * 12 + +to.slice(5, 7) - +from.slice(5, 7) + (from.endsWith("-01") ? 1 : 0);
/** One year of both ropes: a point on each, and its figures in the place where the last year's stand. */
function reading(g) {
  const { start } = V(), y = read, on = y !== null, x = on ? L.x(y) : 0;
  at(G.read, "rl", "line", { x1: x, x2: x, y1: L.top, y2: L.axis, opacity: on ? 1 : 0, class: "hair" });
  for (const k of ["a", "b"]) {
    const f = side(k), n = on ? became(f, start, y) : null, p = parts[k], r = on && f.by.get(y); at(G.read, `rd${k}`, "circle", { cx: x, cy: n ? g[`s${f.ein}.${y}`] : 0, r: 5.5, opacity: n ? 1 : 0, class: k });
    if (!p) continue; const now = !on ? p.was : { val: n ? per(n) : "No figure", sum: r && !L.phone ? `in ${y}, ${money(r.v)}` : `in ${y}`, to: r ? `year ended ${inMonth(r.e)}` : without(f, y) };
    for (const i of ["val", "sum", "to"]) if (p[i].textContent !== now[i]) p[i].textContent = now[i]; ends[k].classList.toggle("reads", on);
  }
}
/** Where a hospital is on record as joining one of the two returns, the starting years stand in two brackets, before it joined and after: the row turns round there. */
function sides(deep) {
  const j = ["a", "b"].flatMap((k) => side(k).jumps.map(j => ({ ...j, k }))).filter((x) => x.why).at(-1), y = deep + 26, w = Math.min(30, L.col * .62) / 2, name = j && curly(j.why.name);
  const mixed = j && j.why.joined <= side(j.k).by.get(j.from).e;
  const before = j && (mixed ? j.from - 1 : j.from);
  for (const [id, from, to, says] of [
    j && before >= years[0] ? ["was", years[0], before, L.phone ? "Before" : `Before ${name} joined`] : ["was"],
    mixed ? ["transition", j.from, j.from, L.phone ? "Part year" : "Transition"] : ["transition"],
    j ? ["since", j.year, end - 1, "After"] : ["since"],
  ]) {
    at(G.strip, `side-${id}`, "path", { d: from ? `M${L.x(from) - w},${y - 5}V${y}H${L.x(to) + w}V${y - 5}` : "M0,0", opacity: from ? 1 : 0, class: "sides" }); at(G.strip, `says-${id}`, "text", { x: from ? L.x(from) + (id === "transition" ? w : -w) : 0, y: y + 17, "text-anchor": id === "transition" ? "end" : "start", opacity: from ? 1 : 0, class: "b", id: `side-${id}` }, says ?? "");
  }
}
function strip(g) {
  const { start } = V(), z = g.line, w = Math.min(30, L.col * .62), kind = new Map(starts().map((y) => [y, pair(y)])); at(G.strip, "base", "line", { x1: L.x0 - 8, x2: L.x(end - 1) + L.col / 2, y1: z, y2: z, class: "base" });
  const high = (y) => Math.max(2, Math.abs(g[`l${y}`] ?? 0)), up = (y) => kind.get(y).ahead !== "b", shown = new Map();
  // a value on the chosen bar, then where the lead changes hands, then wherever else there is room
  const have = starts().filter((y) => kind.get(y)), turns = have.filter((y, i) => [have[i - 1], have[i + 1]].some((o) => o && kind.get(o).ahead !== kind.get(y).ahead));
  for (const y of new Set([start, ...turns, ...have])) {
    const p = kind.get(y); if (!p) continue; const half = p.apart.length * 3.75 + (y === start ? 4 : 2), x = L.x(y); if ([...shown].some(([o, h]) => up(o) === up(y) && Math.abs(L.x(o) - x) < half + h.half)) continue;
    const lift = Math.max(...have.filter((o) => up(o) === up(y) && Math.abs(L.x(o) - x) < half + w / 2).map(high)); if (lift > high(y) + 2 && y !== start && !turns.includes(y)) continue; shown.set(y, { half, lift });
  }
  sides(z + Math.max(0, ...have.filter((y) => !up(y)).map((y) => high(y) + 8)));
  for (const y of years) {
    const x = L.x(y), on = y === start, l = y === end ? null : g[`l${y}`], p = kind.get(y), H = l === null ? 0 : high(y), above = !p || up(y), skip = L.col < 24 && y % 5 !== 0 && y !== end, near = Math.abs(x - g.cx) < (L.col < 40 ? 40 : 46), v = shown.get(y);
    at(G.years, `y${y}`, "text", { x, y: L.axis + 18, "text-anchor": "middle", opacity: near || skip ? 0 : 1, class: read === y ? "b" : "" }, L.col < 40 ? `’${String(y).slice(2)}` : String(y)); if (y === end) continue;
    at(G.strip, `b${y}`, "rect", { x: x - w / 2, width: w, y: above ? z - H : z, height: H, opacity: l === null ? 0 : 1, class: `bar ${p?.near ? "level" : above ? "a" : "b"}${on ? " on" : H < 6 ? " thin" : ""}` });
    at(G.strip, `q${y}`, "rect", { x: x - 4.5, y: z - 4.5, width: 9, height: 9, opacity: l === null ? 1 : 0, class: "none" });
    const far = v ? v.lift : H; at(G.values, `u${y}`, "line", { x1: x, x2: x, y1: above ? z - H : z + H, y2: above ? z - far - 3 : z + far + 3, opacity: v && far > H + 4 ? 1 : 0, class: "tie" });
    at(G.values, `v${y}`, "text", { x, y: above ? z - far - 6 : z + far + 15, "text-anchor": "middle", opacity: v && l !== null ? 1 : 0, class: `${p?.near ? "" : !p || up(y) ? "va" : "vb"}${on ? " b" : ""}` }, p ? p.apart : "");
  }
}

/* ---------- movement ---------- */
function travel(to, ms) {
  cancelAnimationFrame(frame); view = to; if (!now || !ms || still.matches) return paint(to.g);
  const from = now, t0 = performance.now(); paint(blend(from, to.g, 0)); const step = (t) => { const p = clamp((t - t0) / ms, 0, 1); paint(p < 1 ? blend(from, to.g, ease(p)) : to.g); if (p < 1) frame = requestAnimationFrame(step); }; frame = requestAnimationFrame(step);
}
let last = "";
function render(changed) {
  const { start, filer, with: other } = V(), key = [start, filer, other].join(), moved = key !== last; last = key; words();
  if (!held && (moved || !now)) travel(lay(), now ? 560 : 0); else if (!held) paint(now); if (moved) { read = null; pin(null); }
  fill(); acts.changed(!state.isDefault()); if (changed === null && V().list !== table.isOpen) V().list ? table.open(acts.list, { quiet: true }) : table.close();
}
/** The clamp follows the hand between two years, and the page changes as each year is reached. */
const yearAt = (e) => years[0] + (e.clientX - stage.getBoundingClientRect().left - L.x0) / (L.x1 - L.x0) * (end - years[0]);
function pull(e) {
  const f = clamp(yearAt(e) - held.off, years[0], end - 1), lo = Math.min(Math.floor(f), end - 2), near = Math.round(f);
  if (near !== V().start) { state.set({ start: near }, { replace: held.moved }); held.moved = true; }
  cancelAnimationFrame(frame); const p = lay(lo), z = lay(lo + 1); view = near === lo ? p : z; paint(still.matches ? view.g : blend(p.g, z.g, f - lo));
}
function grab() {
  tab.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); tab.focus({ preventScroll: true }); tab.setPointerCapture(e.pointerId); held = { off: yearAt(e) - V().start, moved: false }; stage.classList.add("held"); });
  tab.addEventListener("pointermove", (e) => { if (held) pull(e); });
  const drop = () => { if (!held) return; held = null; stage.classList.remove("held"); travel(lay(), 200); };
  tab.addEventListener("pointerup", drop); tab.addEventListener("pointercancel", drop);
  tab.addEventListener("keydown", (e) => { const n = { ArrowLeft: V().start - 1, ArrowDown: V().start - 1, ArrowRight: V().start + 1, ArrowUp: V().start + 1, Home: years[0], End: end - 1 }[e.key]; if (n === undefined) return; e.preventDefault(); const to = clamp(n, years[0], end - 1); if (to !== V().start) state.set({ start: to }, { replace: e.repeat }); });
  // the row of years and the bars under it: a press takes the clamp there
  stage.addEventListener("click", (e) => { if (e.target.closest("button, .end, .tag, .reader")) return; const b = stage.getBoundingClientRect(), y = Math.round(yearAt(e)); if (e.clientY - b.top > L.axis - 4 && y >= years[0] && y < end && y !== V().start) state.set({ start: y }); });
  const strand = (e) => { const b = stage.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, i = clamp((x - L.x0) / L.col, 0, end - years[0]), lo = years[0] + Math.min(Math.floor(i), end - years[0] - 1), t = i - (lo - years[0]); let best = null, far = 9;
    for (const f of all.values()) { const p = now[`s${f.ein}.${lo}`], z = now[`s${f.ein}.${lo + 1}`]; if (p == null || z == null) continue; const d = Math.abs(p + (z - p) * t - y) * Math.cos(Math.atan((z - p) / L.col)); const mine = f === side("a") || f === side("b"); if (d < far - (mine ? -5 : 0)) { far = d; best = mine ? "pair" : f.ein; } } return best; };
  const look = (e) => { if (held || tag.dataset.pinned) return; const id = strand(e), on = id && id !== "pair" ? id : null, y = clamp(Math.round(yearAt(e)), years[0], end); read = on ? null : y; point(on); };
  reader.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") look(e); }); reader.addEventListener("pointerleave", (e) => { if (e.pointerType !== "mouse" || tag.dataset.pinned) return; read = null; point(null); });
  reader.addEventListener("click", (e) => { pin(null); look(e); if (pointed) pin(pointed); });
  reader.addEventListener("keydown", (e) => { const y = read ?? end, n = { ArrowLeft: read === null ? end : y - 1, ArrowRight: y + 1, Home: years[0], End: end }[e.key]; if (e.key === "Escape") { read = null; pin(null); return paint(now); } if (n === undefined) return; e.preventDefault(); pin(null); read = clamp(n, years[0], end); told(); paint(now); });
  reader.addEventListener("blur", () => { if (read !== null) { read = null; paint(now); } });
  document.addEventListener("pointerdown", (e) => { if (!stage.contains(e.target) && (read !== null || pointed)) { read = null; pin(null); paint(now); } });
}
function told() { const y = read ?? end; for (const [k, v] of Object.entries({ "aria-valuemin": years[0], "aria-valuemax": end, "aria-valuenow": y, "aria-valuetext": `${y}: ${["a", "b"].map((k) => { const n = became(side(k), V().start, y); return `${side(k).short} ${n ? per(n) : without(side(k), y)}`; }).join(", ")}` })) reader.setAttribute(k, v); }
/** Another filer, lit in place with its name at its end; pressed, it can take the second place. */
function point(ein) { pointed = ein; const f = ein && all.get(ein); tag.hidden = !f; if (!f && nodes.has("jt")) set(nodes.get("jt"), { opacity: 0 }); if (f) { const n = became(f, V().start, end); tag.replaceChildren(h("b", {}, f.short), ` ${n ? per(n) : ""}`); set_tag(ein); } told(); paint(now); }
function set_tag(ein) {
  if (L.phone) return Object.assign(tag.style, { left: `${L.x0 - 6}px`, top: `${L.top}px`, width: "", maxWidth: `${Math.min((L.x1 - L.x0) * .74, 230)}px` });
  // the free place in the margin that is nearest the end of its line
  tag.style.width = `${L.right}px`; tag.style.maxWidth = ""; const y = now[`s${ein}.${end}`] ?? L.top, H = tag.offsetHeight, taken = [...["a", "b"].map((k) => [now[`e${k}`], now[`e${k}`] + ends[k].offsetHeight]), [L.axis + 2, L.axis + 24]]; let best = L.strip;
  for (let t = -6; t < L.axis - H; t += 2) if (taken.every(([p, z]) => t + H + 4 < p || t > z + 4) && Math.abs(t + 10 - y) < Math.abs(best + 10 - y)) best = t;
  Object.assign(tag.style, { left: `${L.W - L.right}px`, top: `${best}px`, width: `${L.right}px`, maxWidth: "" }); at(G.leaders, "jt", "path", { d: `M${L.x1 + 6},${y}L${L.W - L.right - 6},${best + 10}`, class: "lead", opacity: best === L.strip ? 0 : 1 });
}
function pin(ein) { delete tag.dataset.pinned; if (!ein) { pointed = null; tag.hidden = true; if (nodes.has("jt")) set(nodes.get("jt"), { opacity: 0 }); return; } point(ein); tag.dataset.pinned = "1"; tag.append(h("button", { type: "button", class: "ev-act", id: "compare", onclick: () => state.set({ with: ein }) }, `Put in place of ${side("b").short}`)); set_tag(ein); }

/* ---------- choosing ---------- */
function pickFiler(k) {
  const which = k === "a" ? "filer" : "with", other = k === "a" ? "with" : "filer", box = h("div", {}), rows = [...all.values()].map((f) => ({ f, n: became(f, V().start, end) })).sort((p, z) => (z.n ?? -1) - (p.n ?? -1));
  const choose = (ein) => { closeSheet(true); state.set(V()[other] === ein ? { filer: V().with, with: V().filer } : { [which]: ein }); };
  const search = finder({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => fillRows() });
  const fillRows = () => { const t = search.input.value.trim(), hit = t ? seek([...all.values()], t).map((m) => ({ ...rows.find((r) => r.f === m.f), why: m.why })) : rows; box.replaceChildren(...(hit.length ? hit.map(({ f, n, why }) => h("button", { type: "button", class: "k-row", "data-ein": f.ein, "aria-pressed": String(V()[which] === f.ein), onclick: () => choose(f.ein) }, h("span", { class: "who" }, f.name, why ? h("small", {}, why) : f.wide ? h("small", {}, "Whole university, with HUP") : null, V()[other] === f.ein ? h("small", {}, "Trades places") : null), h("span", { class: "num" }, n ? per(n) : without(f, V().start)))) : [h("p", { class: "nothing" }, "No filer by that name")])); };
  fillRows(); openSheet(document.getElementById(`pick-${k}`), h("div", { class: "pick", style: { "--k-on": hue(k) } }, search.el, h("p", { class: "cap" }, h("span", {}, "Filer"), h("span", {}, `$100 in ${V().start} became`)), box), { focus: matchMedia("(pointer: coarse)").matches ? undefined : search.input });
}
function pickYear() {
  openSheet(yearWord, h("div", { class: "pick" }, h("p", { class: "cap" }, h("span", {}, "Year begun"), h("span", {}, "Lead by " + end)), starts().map((y) => { const g = pair(y), f = g?.ahead && side(g.ahead), gone = ["a", "b"].map(side).filter((x) => !x.by.has(y)); return h("button", { type: "button", class: "k-row", "data-year": y, "aria-pressed": String(y === V().start), onclick: () => { closeSheet(true); state.set({ start: y }); } }, h("span", { class: "who" }, String(y)), h("span", { class: "num" }, g ? f ? [h("b", { style: { color: hue(g.ahead) } }, f.short), ` ${g.apart}`] : "The same" : `No ${gone.map((x) => x.short).join(" or ")} return`)); })));
}

/* ---------- list, source, download ---------- */
const file = (r) => (r.url.endsWith(".zip") ? "IRS archive (ZIP)" : r.url.endsWith(".pdf") ? "Return (PDF)" : "Return (XML)");
const mon = (t) => inMonth(t).replace(/^(\w{3})\w*/, "$1");
const range = (r) => `${onDay(r.s)} to ${onDay(r.e)}`;
function makeList() {
  const start = () => V().start, amount = (y) => (r) => r.f.by.get(y())?.v ?? gap("unreported", without(r.f, y()));
  return list({ name: "Filers", things: ["filer", "filers"], sort: ["became", "down"], width: 470, columns: [
    { id: "name", head: "Hospital", value: (r) => r.f.name, width: 190 },
    { id: "became", head: "$100 became", unit: "$", decimals: 2, always: true, value: (r) => r.n ?? gap("unreported", `no full ${start()} return`), means: "total expenses in the latest year for every $100 in the starting year" },
    { id: "from", get head() { return `Spent ${start()}`; }, unit: "$M", decimals: 1, value: amount(start) },
    { id: "to", head: `Spent ${end}`, unit: "$M", decimals: 1, value: amount(() => end) },
  ], search: (r) => [r.f.filer, r.f.ein, r.f.number, ...r.f.old, r.f.parent], record, where: (id) => { const b = stage.getBoundingClientRect(), y = b.top + (now[`s${id}.${end}`] ?? 0); return { top: y - 10, bottom: y + 10 }; },
    onpoint: (id) => { pin(null); if (id && id !== V().filer && id !== V().with) point(id); else point(null); }, onroom: () => size() });
}
/** Every full-year return of a filer, with those begun after the last year the page compares. */
const full = (f) => [...f.by.values(), ...f.newer];
function record({ f }) {
  const rows = [...full(f), ...f.brief].sort((a, b) => b.s.localeCompare(a.s)), change = (r) => { const p = f.brief.includes(r) ? null : f.by.get(r.year - 1); return p ? pct(r.v / p.v - 1) : ""; };
  return { ids: [["EIN", f.number]], facts: [["Filed by", f.filer], ["Covers", f.covers], ...(f.parent ? [["Part of today", f.parent]] : []), ...(f.old.length ? [["Formerly", f.old.join(", ")]] : []), ...f.has.map((j) => ["Joined this return", `${j.name}, ${onDay(j.joined)}`])],
    more: h("div", { class: "scroll" }, h("table", { class: "all" }, h("thead", {}, h("tr", {}, ["Fiscal year", "Total expenses", "One year", "Record"].map((t) => h("th", {}, t)))), h("tbody", {}, rows.map((r) => h("tr", {}, h("td", { title: range(r) }, `${mon(r.s)} to ${mon(r.e)}`, f.brief.includes(r) ? h("small", {}, "(half)") : ""), h("td", {}, money(r.v)), h("td", {}, change(r)), h("td", {}, h("a", { href: r.url, target: "_blank", rel: "noopener", "aria-label": `${file(r)}, ${range(r)}, number ${r.id}` }, file(r)))))))) };
}
function fill() { table.set({ rows: [...all.values()].map((f) => ({ id: f.ein, f, n: became(f, V().start, end) })), lit: { says: `${side("a").short} and ${side("b").short}`, has: (r) => r.id === V().filer || r.id === V().with } }); }
function save() {
  const { start } = V(), rows = [...all.values()].flatMap((f) => full(f).map((r) => ({ f, r, n: f.by.has(start) ? r.v / f.by.get(start).v * 100 : null, up: f.by.has(r.year - 1) ? (r.v / f.by.get(r.year - 1).v - 1) * 100 : gap("na", "no full year before"), why: f.has.find((j) => j.joined >= r.s && j.joined <= r.e) })));
  download({ file: `hospital-spending-since-${start}`, what: "Total expenses of nonprofit hospital filers, each full fiscal year, and for every $100 in the starting year", choices: { "Starting year": `fiscal years begun in ${start}`, "First hospital": side("a").name, "Second hospital": side("b").name }, shown: `${rows.length} full-year returns by ${all.size} filers; the list’s search does not change this file`, dates: `${onDay(rows.map((x) => x.r.s).sort()[0])} to ${onDay(rows.map((x) => x.r.e).sort().at(-1))}`,
    definitions: ["Total expenses is Form 990 Part I line 18, dollars as filed, not adjusted for inflation", "A return covers the organization that filed it. The University of Pennsylvania’s covers the whole university", ...leftOut()], source: ["IRS Form 990 returns", src.source_url], rows,
    columns: [{ id: "h", head: "Hospital", value: (x) => x.f.name }, { id: "f", head: "Filed by", value: (x) => x.f.filer }, { id: "e", head: "EIN", value: (x) => x.f.number }, { id: "y", head: "Fiscal year begun", value: (x) => String(x.r.year) }, { id: "s", head: "First day", unit: "date", value: (x) => x.r.s }, { id: "z", head: "Last day", unit: "date", value: (x) => x.r.e }, { id: "v", head: "Total expenses", unit: "$", value: (x) => x.r.v }, { id: "n", head: `For every $100 in ${start}`, unit: "$", value: (x) => x.n ?? gap("unreported", `no full ${start} return`) }, { id: "u", head: "Change from the year before", unit: "%", value: (x) => x.up }, { id: "w", head: "Joined this return during the year", value: (x) => (x.why ? `${x.why.name}, ${onDay(x.why.joined)}` : gap("na", "none recorded")) }, { id: "i", head: "IRS file number", value: (x) => x.r.id }, { id: "l", head: "Return", value: (x) => x.r.url }] });
}
/** Who and what is not in the comparison, counted from the returns. */
function leftOut() {
  const halves = [...all.values()].flatMap((f) => f.brief.map((r) => ({ f, r }))), took = halves.filter((x) => x.f.took), later = [...all.values()].filter((f) => f.newer.length).length;
  return [filingNote,
    `Left out: ${halves.length - took.length} six-month returns; ${took.map((x) => `the year begun in ${x.r.year} for ${x.f.name}, taken over on ${onDay(x.f.took)}`).join("; ")}; ${out.filers} filers that are parents of these hospitals, a separate university or organizations mostly outside the region; ${out.noHospital} that attach no Schedule H, the form for hospitals, and years before a filer attached one; and ${out.ended.map((f) => f.name).join(" and ")}, whose returns end before ${end}.`,
    `${later} filers have already filed for the year begun in January ${end + 1}. Those returns are in the list and the download, not in the comparison.`];
}
const source = () => ({ cite: cite(), from: [[link(src.title, src.source_url), `, ${src.publisher}`], ...[...all.values()].flatMap((f) => f.has).filter((j) => j.url).map((j) => [link(`${j.name} on Temple University Hospital’s return for the year ended June 2020`, j.url)])],
  counted: [["a", "b"].map((k) => `${side(k).name}: filed by ${side(k).filer}, EIN ${side(k).number}.`).join(" "), `Total expenses, Form 990 Part I line 18, dollars as filed. ${end} divided by the starting year, times 100. A year is the fiscal year begun in it, so June and December filers stand in one column.`, "A return covers the organization that filed it. The University of Pennsylvania’s covers the whole university.", leftOut().join(" ")],
  marks: [{ mark: s("svg", { width: 16, height: 14 }, s("path", { d: "M1 12 15 2", class: "k-hollow" }), s("path", { d: "M1 12 15 2", class: "k-core" })), text: "Spending changed by 20% or more from one full-year return to the next. A hospital joining a return is on record only for Jeanes Hospital. The returns give no reason for the other changes." }, { mark: s("svg", { width: 16, height: 14 }, s("path", { d: "M1 7H15", class: "k-dots" })), text: "A year without a full-year return." }], credit: `${src.notice.split(". ")[0].replace(/\.$/, "")}.` });

let wide = 0;
function size() { if (!all || !table || main.clientWidth < 200) return; measure(); words(); cancelAnimationFrame(frame); view = lay(); paint(view.g); }
try {
  const [returns, joined, [s0]] = await Promise.all([q("returns"), q("joined"), q("source")]); src = s0; const got = gather(returns, joined), from = got.from; ({ all, end, out } = got); years = Array.from({ length: end - from + 1 }, (_, i) => from + i);
  mend(state, (v) => { const a = all.has(v.filer) ? v.filer : TEMPLE, b = all.has(v.with) && v.with !== a ? v.with : a === COOPER ? TEMPLE : COOPER; return { filer: a, with: b, start: years.includes(v.start) && v.start < end ? v.start : 2019 }; });
  build(); table = makeList(); table.onopen = (is) => state.set({ list: is }, { replace: true });
  document.addEventListener("click", (e) => { // a link that is passed on names the two hospitals and the year, also when they are the ones the page opens with
    if (!e.target.closest?.("[data-act=share]")) return; const p = new URLSearchParams(location.search), v = V(); for (const k of ["filer", "with", "start"]) p.set(k, v[k]); history.replaceState(history.state, "", `?${p}`);
  }, true);
  acts = corner({ reset: () => { read = null; pin(null); state.reset(); }, list: table, source, download: save }); main.append(acts.el);
  await document.fonts.ready; measure(); state.subscribe((_, changed) => render(changed)); render(); size(); grab(); told();
  addEventListener("resize", size); if (V().list) table.open(acts.list, { quiet: true }); ready();
} catch (e) { fail(e); }
