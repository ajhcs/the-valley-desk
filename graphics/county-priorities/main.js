// Put what matters in order; see which counties stand ahead of which, however much more the first counts.
import { createState, h, s, fmt, announce, loadGeo, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list as things, download } from "../shared/evidence.js";
import * as D from "./data.js";
import { stand, string } from "./layout.js";
const { M, IDS, name, nth, span, listed } = D;

const HOME = { order: ["life", "housing", "commute", "doctors", "parks"], county: "42029", against: "42091", list: "", show: "" }, state = createState(HOME);
const still = matchMedia("(prefers-reduced-motion: reduce)"), clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, t) => a + (b - a) * t;
const clean = (v) => { const got = [...new Set(v.order)].filter((k) => M[k]).slice(0, D.MOST), a = IDS.includes(v.county) ? v.county : HOME.county; let b = IDS.includes(v.against) ? v.against : HOME.against; if (a === b) b = a === HOME.against ? HOME.county : HOME.against;
  return { order: got.length > 1 ? got : HOME.order, county: a, against: b, list: ["counties", "pairs"].includes(v.list) ? v.list : "", show: ["always", "firm", "partly", "ranges", "depends"].includes(v.show) ? v.show : "" }; };
let v, S, L, over = "", two = null, drag = null, raf = 0, now = null, first = true, room = null, left = 0, sizes, paths;

/* ---------- the page ---------- */
const TOP = 40, ctx = document.createElement("canvas").getContext("2d"), app = document.querySelector("#app"), word = (id, onclick) => h("button", { id, type: "button", class: "k-word", "aria-haspopup": "dialog", "aria-expanded": "false", onclick });
const aWord = word("county", () => chooseCounty("county", aWord)), bWord = word("against", () => chooseCounty("against", bWord)), addWord = word("add", choosePriority);
const rowsBox = h("ol", { id: "rows", "aria-label": "Priorities, most important first" }), leads = s("svg", { id: "leads", "aria-hidden": "true" });
const heads = h("div", { id: "heads" }, h("span", { class: "c1" }, "Most important first"), h("span", { class: "c2" }, aWord), h("span", { class: "c3" }, bWord), h("span", { class: "c4" }, h("b", {}, "Points ahead"), h("span", {}, "rows so far counted equally")));
const top = h("div", { id: "head" }, h("h1", {}, "Counties by what matters most"), h("p", { id: "sub" }, "Nine Philadelphia-region counties, County Health Rankings 2025"));
const art = s("svg", { id: "art", "aria-hidden": "true" }), hits = h("div", { id: "hits", role: "group", "aria-label": "Counties" }), field = h("div", { id: "field" }, art, hits), keyBox = h("div", { id: "key" }), stage = h("div", { id: "stage" }, field, keyBox);
/** One line of the drawing, by what bears it out; the same four textures are used for the bars. */
const lineOf = (kind, d) => { const g = s("g", { class: `line ${kind}` }, ...["stem", "ink", "core", "ticks"].map((c) => s("path", { class: c }))); g.d = ([stem, run, from]) => { for (const n of g.children) n.setAttribute("d", n.classList.contains("stem") ? (g.classList.contains("depends") ? "" : stem) : (g.classList.contains("depends") ? stem : from) + run); }; g.d(d); return g; };
const sample = (kind) => s("svg", { width: kind === "depends" ? 30 : 48, height: 14, viewBox: `0 0 ${kind === "depends" ? 30 : 48} 14`, "aria-hidden": "true" }, lineOf(kind, ["M2 7", "H29", "M2 7"]), kind === "depends" ? null : s("rect", { x: 36, y: 1.5, width: 11, height: 11, class: `bar ink ${kind}` }));
/** The bar alone, for the narrow slot in Source. */
const swatch = (kind) => s("svg", { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true" }, s("rect", { x: 1, y: 1.5, width: 11, height: 11, class: `bar ink ${kind}` }));
const hatch = (id) => s("pattern", { id: `hatch-${id}`, width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 4, height: 4, class: "ground" }), s("rect", { width: 1.6, height: 4, class: id }));

/* ---------- lists ---------- */
const ORIGIN = (...c) => c.map((x) => [`${name(x)} at County Health Rankings`, D.page(x)]);
/** Where the list opens along the foot, the whole drawing takes the room above it. */
const roomed = (r) => { const was = room; room = r?.mode ?? null; left = room === "foot" ? r.height : 0; draw(true); if (room === "foot" && was !== "foot") requestAnimationFrame(() => scrollTo({ top: L.phone ? top.getBoundingClientRect().bottom + scrollY + 2 : 0, behavior: "instant" })); };
const countyList = things({ name: "Counties", things: ["county", "counties"], needs: 860, columns: [{ id: "name", head: "County", value: (r) => name(r.id) }], sort: ["place", "up"], onroom: roomed,
  record: (r) => ({ facts: v.order.flatMap((k) => [[`${M[k][2]}, ${M[k][4]}`, `${D.show(k, r.id)}, ${M[k][5]}${D.modeled(k) ? ", modeled" : ""}${D.careful(k) ? "; the publisher advises caution between states" : ""}`], ["95% range", D.range(k, r.id) ?? "none published"]]).concat([["Ahead at any weights of", listed(S.below[r.id].map(name), "and") || "none"], ["Behind at any weights", listed(S.above[r.id].map(name), "and") || "none"]]), links: ORIGIN(r.id) }),
  where: (id) => hitOf[id], onchoose: (id) => { if (id) pick(id); }, onpoint: (id) => look(id ?? "") });
const countyCols = () => [{ id: "name", head: "County", value: (r) => name(r.id) }, { id: "place", head: "Places it can take", value: (r) => S.places[r.id][0] * 10 + S.places[r.id][1], show: (_, r) => span(S.places[r.id]), order: ["first places first", "last places first"], first: "up", means: "best place times 10, plus worst place, among nine, over every weighting that keeps the order" },
  ...v.order.map((k) => ({ id: k, head: M[k][2], unit: M[k][7], of: `${M[k][4]}${D.modeled(k) ? ", modeled" : ""}`, decimals: k === "doctors" || k === "dentists" || k === "stays" || k === "income" || k === "flu" || k === "mammograms" ? 0 : 1, value: (r) => D.raw[k][r.id].v, means: M[k][5] }))];
const KIND = { firm: "ahead at any weights and beyond the 95% ranges", partly: "ahead at any weights; a 95% range is missing", ranges: "ahead at any weights; 95% ranges could reverse it", depends: "depends on the weights" };
const pairRows = () => IDS.flatMap((x, i) => IDS.slice(i + 1).map((y) => { const flip = S.ahead(y, x) || (!S.ahead(x, y) && S.V[y][0] > S.V[x][0]), [a, b] = flip ? [y, x] : [x, y], r = S.rel[`${a}>${b}`], g = v.order.map((_, j) => S.V[a][j] - S.V[b][j]); return { id: [x, y].sort().join("-"), a, b, kind: r ?? "depends", lo: Math.min(...g), hi: Math.max(...g) }; }));
const aheadOn = () => `Ahead on ${M[v.order[0]][2].toLowerCase()}`;
const pairCols = () => [{ id: "a", head: aheadOn(), value: (r) => name(r.a), always: true }, { id: "b", head: "Of", value: (r) => name(r.b), always: true }, ...(["", "always"].includes(v.show) ? [{ id: "kind", head: "In this order", value: (r) => KIND[r.kind].replace("ahead at ", "").replace("95% ", ""), width: 190 }] : []), { id: "lo", head: "Least lead", unit: "points", decimals: 1, value: (r) => r.lo, means: "smallest lead of the first county over every weighting that keeps the order; below zero it is behind" }, { id: "hi", head: "Most lead", unit: "points", decimals: 1, value: (r) => r.hi, means: "largest lead of the first county over every weighting that keeps the order" }];
const pairList = things({ name: "Pairs of counties", things: ["pair", "pairs"], needs: 860, onroom: roomed, sort: ["kind", "up"], search: (r) => `${name(r.a)} ${name(r.b)}`,
  columns: [],
  record: (r) => ({ facts: v.order.map((k) => [`${M[k][2]}, ${M[k][4]}`, `${name(r.a)} ${D.show(k, r.a)}, ${name(r.b)} ${D.show(k, r.b)}`]), links: ORIGIN(r.a, r.b) }), onchoose: (id) => { if (!id) return; const r = pairRows().find((x) => x.id === id); put({ county: r.a, against: r.b }); }, onpoint: (id) => { const r = id && pairRows().find((x) => x.id === id); two = r ? first1(r.a, r.b) : null; strings(now, true); } });
const lists = { counties: countyList, pairs: pairList };
const acts = corner({ reset: () => { closeLists(); state.reset(); }, source, download: save, list: [countyList, pairList] });
countyList.onopen = (is) => state.set({ list: is ? "counties" : v.list === "counties" ? "" : v.list }, { replace: true });
pairList.onopen = (is) => { two = null; state.set({ list: is ? "pairs" : v.list === "pairs" ? "" : v.list, ...(is ? {} : { show: "" }) }, { replace: true }); };
const closeLists = () => { for (const l of Object.values(lists)) if (l.isOpen) l.toggle(acts.list); };
const inShow = (r) => !v.show || r.kind === v.show || (v.show === "always" && r.kind !== "depends");
const SAYS = { always: "pairs where one is ahead at any weights", firm: "leads that hold beyond the 95% ranges", partly: "leads with a range missing", ranges: "leads that 95% ranges could reverse", depends: "pairs that depend on the weights" };
function fillLists() {
  const all = pairRows();
  countyList.set({ columns: countyCols(), rows: IDS.map((id) => ({ id })), chosen: null });
  pairList.set({ columns: pairCols(), rows: all.filter(inShow), total: all.length, only: v.show ? { says: SAYS[v.show], clear: () => put({ show: "" }) } : null });
}
app.append(top, h("div", { id: "order" }, heads, h("div", { id: "body" }, rowsBox, leads), h("div", { id: "addrow" }, addWord, h("span", { id: "points" }, "Points: last of nine 0, first 100"))), stage, acts.el);
const put = (next, how) => state.set(next, how), pick = (c) => { if (c === v.against) return; put(c === v.county ? { county: v.against, against: c } : { against: c }); };

/* ---------- the choosers ---------- */
/** Letters typed in a list of names go to the name. */
function named(box) { let typed = "", at = 0; box.addEventListener("keydown", (e) => { if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || (e.key === " " && !typed)) return; e.preventDefault(); typed = e.timeStamp - at > 1200 ? e.key.toLowerCase() : typed + e.key.toLowerCase(); at = e.timeStamp; const rows = [...box.querySelectorAll(".k-row:not(:disabled)")], of = (r) => r.firstElementChild.textContent.toLowerCase(); (rows.find((r) => of(r).startsWith(typed)) ?? rows.find((r) => of(r).includes(typed)))?.focus(); }); return box; }
function chooseCounty(slot, by) {
  const other = slot === "county" ? v.against : v.county, rows = [...IDS].sort((x, y) => S.places[x][0] - S.places[y][0] || S.places[x][1] - S.places[y][1]);
  openSheet(by, named(h("div", { class: "wide" }, rows.map((c) => h("button", { type: "button", class: "k-row", "aria-pressed": String(c === v[slot]), onclick: () => { closeSheet(true); if (c !== v[slot]) put(c === other ? { county: v.against, against: v.county } : { [slot]: c }); } }, h("span", {}, name(c)), h("span", { class: "side" }, c === other ? "trade places" : span(S.places[c])))))));
}
const firstsOf = (keys) => `1st: ${listed(D.order(keys).firsts.map(name))}`;
const act = (text, keys, go, off) => h("button", { type: "button", class: "k-row k-act", disabled: off, onclick: () => { closeSheet(true); go(); } }, h("span", {}, text), off ? null : h("span", { class: "side" }, firstsOf(keys)));
const moved = (keys, i, j) => { const a = [...keys]; a.splice(j, 0, a.splice(i, 1)[0]); return a; };
function openRow(k, by) {
  const keys = v.order, i = keys.indexOf(k), go = (next) => () => put({ order: next }), rest = keys.filter((x) => x !== k);
  openSheet(by, named(h("div", { class: "wide" }, act("Move up", moved(keys, i, Math.max(0, i - 1)), go(moved(keys, i, i - 1)), i === 0), act("Move down", moved(keys, i, Math.min(keys.length - 1, i + 1)), go(moved(keys, i, i + 1)), i === keys.length - 1), rest.length > 1 ? act("Take out", rest, () => { put({ order: rest }); addWord.focus({ preventScroll: true }); }) : null, h("hr"),
    Object.keys(M).filter((x) => x === k || !keys.includes(x)).map((x) => { const next = keys.map((y) => (y === k ? x : y)); return h("button", { type: "button", class: "k-row", "aria-pressed": String(x === k), onclick: () => { closeSheet(true); if (x !== k) { put({ order: next }); rowOf[x].word.focus({ preventScroll: true }); } } }, h("span", {}, M[x][2]), h("span", { class: "side" }, firstsOf(next))); }))));
}
function choosePriority() {
  openSheet(addWord, named(h("div", { class: "wide" }, Object.keys(M).filter((x) => !v.order.includes(x)).map((x) => h("button", { type: "button", class: "k-row", "aria-pressed": "false", onclick: () => { closeSheet(true); put({ order: [...v.order, x] }); } }, h("span", {}, M[x][2]), h("span", { class: "side" }, firstsOf([...v.order, x])))))));
}

/* ---------- the order: rows that travel ---------- */
const rowOf = {}, years = (k) => M[k][4].replace(/–20(\d\d)$/, "–$1").replace(" and ", ", ");
function row(k) {
  if (rowOf[k]) return rowOf[k]; const r = (rowOf[k] = { k });
  r.num = h("b", { class: "num1" }); r.grip = h("button", { type: "button", class: "grip", "data-key": `grip-${k}` }, s("svg", { width: 18, height: 26, viewBox: "0 0 18 26", "aria-hidden": "true" }, s("rect", { width: 18, height: 26 }), s("path", { d: "M4.5 10H13.5M4.5 16H13.5" })));
  r.word = h("button", { type: "button", class: "k-word", id: `p-${k}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => openRow(k, r.word) }, M[k][2]); r.a = h("span", { class: "fig a" }); r.b = h("span", { class: "fig b" });
  r.el = h("li", { "data-k": k }, r.grip, r.num, h("div", { class: "what" }, r.word, h("span", { class: "unit" }, M[k][3], ", ", h("span", { class: "yr" }, years(k)), D.modeled(k) ? ", modeled" : null)), r.a, r.b, D.raw[k][v.county].low === null ? h("span", { class: "none" }, s("svg", { width: 11, height: 11, "aria-hidden": "true" }, s("rect", { x: .5, y: .5, width: 10, height: 10, class: "bar ink partly" })), "no 95% range") : null); r.what = r.el.children[2];
  r.grip.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); r.grip.focus({ preventScroll: true, focusVisible: false }); r.grip.setPointerCapture(e.pointerId); drag = { k, y: e.clientY + scrollY, from: v.order.indexOf(k), any: false, moved: false }; r.el.classList.add("held"); requestAnimationFrame(tick); });
  const reach = () => [L.phone && field.classList.contains("stay") ? field.getBoundingClientRect().bottom + L.rowH / 2 : 40, innerHeight - 40];
  const tick = () => { if (drag?.k !== k) return; const [roof, foot] = reach(); if (drag.last && (drag.last.clientY < roof || drag.last.clientY > foot)) move(drag.last); requestAnimationFrame(tick); };
  const move = (e) => { if (drag?.k !== k) return; drag.last = { clientY: e.clientY };
    /* the held row stays in sight: clear of the drawing that stays at the top of a phone, and of the foot of the window */
    const [roof, foot] = reach(); if (drag.any && e.clientY < roof && rowsBox.getBoundingClientRect().top < roof - L.rowH / 2) scrollBy({ top: -9, behavior: "instant" }); else if (drag.any && e.clientY > foot && rowsBox.getBoundingClientRect().bottom > innerHeight) scrollBy({ top: 9, behavior: "instant" });
    const dy = e.clientY + scrollY - drag.y, n = v.order.length, pos = clamp(drag.from * L.rowH + dy, -6, (n - 1) * L.rowH + 6), i = v.order.indexOf(k), j = clamp(Math.round(pos / L.rowH), 0, n - 1); if (Math.abs(dy) > 4) drag.any = true; r.el.style.transform = `translateY(${pos}px)`; now[`r_${k}`] = drag.pos = pos; drawLeads(now);
    if (j !== i && Math.abs(pos - i * L.rowH) > L.rowH * .56) { put({ order: moved(v.order, i, j) }, { replace: drag.moved }); drag.moved = true; } }; r.grip.addEventListener("pointermove", move);
  const drop = () => { if (drag?.k !== k) return; const was = drag; drag = null; r.el.classList.remove("held"); draw(); if (!was.any) openRow(k, r.grip); else say(); };
  r.grip.addEventListener("pointerup", drop); r.grip.addEventListener("pointercancel", drop);
  r.grip.addEventListener("click", (e) => { if (e.detail === 0) openRow(k, r.grip); });
  r.grip.addEventListener("keydown", (e) => { const i = v.order.indexOf(k), n = v.order.length, j = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: n - 1 }[e.key]; if (j === undefined || r.grip.getAttribute("aria-expanded") === "true") return; e.preventDefault(); if (j >= 0 && j < n && j !== i) { put({ order: moved(v.order, i, j) }); say(); } });
  return r;
}
function drawRows() {
  for (const k in rowOf) if (!v.order.includes(k)) { rowOf[k].el.remove(); delete rowOf[k]; }
  v.order.forEach((k, i) => { const r = row(k), fresh = !r.el.isConnected; if (fresh) { r.el.style.transform = `translateY(${i * L.rowH}px)`; rowsBox.append(r.el); }
    r.num.textContent = i + 1; r.a.textContent = D.show(k, v.county); r.b.textContent = D.show(k, v.against); r.grip.setAttribute("aria-label", `${M[k][2]}, ${i + 1} of ${v.order.length}. Move with the up and down arrow keys`); r.el.setAttribute("aria-posinset", i + 1); });
  if (!drag) { const want = v.order.map((k) => rowOf[k].el), has = document.activeElement; if (want.some((n, i) => rowsBox.children[i] !== n)) { rowsBox.append(...want); if (has && has !== document.activeElement && want.some((n) => n.contains(has))) has.focus({ preventScroll: true }); } }
}
function placeRows() {
  rowsBox.style.height = `${v.order.length * L.rowH}px`; rowsBox.style.setProperty("--row", `${L.rowH}px`);
  addWord.textContent = v.order.length < D.MOST ? "Add a priority" : "Six at most"; addWord.disabled = v.order.length >= D.MOST;
}

/* ---------- the standing: made once, then moved ---------- */
const node = {}, hitOf = {}, layer = (id) => s("g", { id }), rulerLayer = layer("ruler"), edgeLayer = layer("edges"), pairLayer = layer("pair"), nodeLayer = layer("nodes"), sayLayer = layer("says"), rules = [], pairLine = lineOf("depends", ["", "", ""]), can = s("text", { class: "nth", x: 0, y: 27 }, "Can come");
function make() {
  art.append(s("defs", {}, hatch("ink"), hatch("a"), hatch("b")), rulerLayer, edgeLayer, pairLayer, nodeLayer, sayLayer); pairLayer.append(pairLine);
  for (let i = 0; i <= 9; i++) { const r = { line: s("path", { class: "rung" }), text: i < 9 ? s("text", { class: "nth", y: 27, "text-anchor": "middle" }, nth(i + 1)) : null }; rules.push(r); rulerLayer.append(r.line, ...(r.text ? [r.text] : [])); } rulerLayer.append(can);
  for (const c of IDS) {
    const n = (node[c] = { g: s("g", { id: `c-${c}` }), bar: s("rect", { class: "reach", "data-reach": "" }), shape: s("path", { d: paths[c], "vector-effect": "non-scaling-stroke" }), name: s("text", { class: "nm", x: 0 }, name(c)), place: s("text", { class: "pl" }) }); n.g.append(n.bar, n.shape, n.name, n.place); nodeLayer.append(n.g);
    const b = (hitOf[c] = h("button", { type: "button", "data-county": c })); hits.append(b); b.addEventListener("click", () => pick(c)); b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") look(c); }); b.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") look(""); }); b.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") look(c); }); b.addEventListener("focus", () => { if (b.matches(":focus-visible")) look(c); }); b.addEventListener("blur", () => look(""));
  }
  addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" && !hits.contains(e.target)) look(""); });
}
const kindOf = (a, b) => S.rel[`${a}>${b}`] ?? S.rel[`${b}>${a}`] ?? "depends";
/** Of two counties the one that is ahead, or can stand higher. The rows are in this order, so a string always runs down from the county that leads. */
const above1 = (a, b) => (S.ahead(a, b) ? -1 : S.ahead(b, a) ? 1 : S.places[a][0] - S.places[b][0] || S.places[a][1] - S.places[b][1] || (a < b ? -1 : 1)), first1 = (a, b) => (above1(a, b) < 0 ? [a, b] : [b, a]);
function look(c) { if (over === c || drag) return; over = c; paint(); strings(now, true); for (const l of Object.values(lists)) if (l.isOpen && l === countyList) l.point(c || null); }
function paint() { for (const x of IDS) node[x].g.setAttribute("class", `${x === v.county ? "a" : x === v.against ? "b" : "rest"}${x === over ? " on" : ""}`); }
/** Strings for one county only: the one pointed at or focused, or else the first of the two chosen. Each says how it stands with one other. */
function strings(G, resting) {
  if (!G || !L) return; const c = two ? two[0] : over || v.county, foe = two ? two[1] : c === v.county ? v.against : c === v.against ? v.county : "", { N } = L.st, st = L.st, Yy = (x) => G[`y_${x}`], shown = (k) => two || !v.show || k === v.show || (v.show === "always" && k !== "depends");
  const all = (two ? [two[1]] : IDS.filter((x) => x !== c)).map((x) => ({ x, kind: kindOf(c, x), d: Math.abs(N[x].i - N[c].i) })).filter((e) => shown(e.kind)), kx = st.cx + N[c].w / 2 + 4;
  for (const way of [-1, 1]) all.filter((e) => Math.sign(N[e.x].i - N[c].i) === way).sort((p, q) => p.d - q.d).forEach((e, i) => { e.lane = st.g1 - i * st.lane; e.path = string(kx, Yy(c), G[`from_${e.x}`], Yy(e.x), i + 1, st); });
  const mine = all.find((e) => e.x === foe); pairLine.style.display = mine ? "" : "none"; if (mine) { const up = N[c].i < N[foe].i ? c : foe; pairLine.setAttribute("class", `line ${mine.kind}`); pairLayer.setAttribute("class", mine.kind === "depends" ? "" : up === v.county ? "a" : up === v.against ? "b" : ""); pairLine.d(mine.path); }
  edgeLayer.replaceChildren(...all.filter((e) => e !== mine).map((e) => { const g = lineOf(e.kind, e.path); g.dataset.to = e.x; return g; }));
  /* the rule in words, once for each kind of string: on the longest run, or beyond the bar of the other chosen county */
  const says = []; if (resting) { ctx.font = `600 ${L.tight ? 12 : 13}px "IBM Plex Sans", sans-serif`; for (const open of [false, true]) { for (const e of all.filter((x) => (x.kind === "depends") === open).sort((p, q) => (q === mine) - (p === mine) || G[`from_${q.x}`] - G[`from_${p.x}`])) {
    const room = Math.max(G[`from_${e.x}`] - 16 - e.lane - st.lane, e === mine ? L.FW - G[`to_${e.x}`] - 12 : 0), full = open ? "depends on the weights" : N[e.x].i > N[c].i ? `${name(c)} leads at any weights` : `leads ${name(c)} at any weights`, t = full.startsWith("leads") && ctx.measureText(full).width > room ? "leads at any weights" : full, w = ctx.measureText(t).width, x = e.lane + st.lane + 8, y = Yy(e.x); if (says.some((q) => Math.abs(q.y - y) < 1)) continue;
    if (x + w < G[`from_${e.x}`] - 8) { says.push({ t, x, y, up: 8 }); break; } if (e === mine && G[`to_${e.x}`] + 12 + w < L.FW) { says.push({ t, x: G[`to_${e.x}`] + 12, y, up: -4.5 }); break; } } } }
  sayLayer.replaceChildren(...says.map((q) => s("text", { class: "say", x: q.x.toFixed(1), y: (q.y - q.up).toFixed(1) }, q.t)));
}
const bez = (t) => { let a = 0, b = 1; const f = (u, p, q) => 3 * (1 - u) * (1 - u) * u * p + 3 * (1 - u) * u * u * q + u * u * u; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (f(m, .3, .1) < t) a = m; else b = m; } return f((a + b) / 2, 0, 1); };
const FIELDS = ["y", "k", "from", "to"];
/** Everything that moves, as numbers. */
function goal() { const G = {}; for (const c of IDS) for (const f of FIELDS) G[`${f}_${c}`] = L.st.N[c][f]; v.order.forEach((k, i) => { G[`r_${k}`] = i * L.rowH; G[`d_${k}`] = S.V[v.county][i] - S.V[v.against][i]; }); G.scale = L.scale; return G; }
function frame(G, resting) {
  for (const c of IDS) { const n = node[c], g = (f) => G[`${f}_${c}`], y = g("y"), at = (e, o) => { for (const k in o) e.setAttribute(k, typeof o[k] === "number" ? o[k].toFixed(1) : o[k]); }, t = L.st.thick; n.shape.setAttribute("transform", `translate(${L.st.cx.toFixed(1)} ${y.toFixed(1)}) scale(${g("k").toFixed(3)})`); at(n.bar, { x: g("from"), y: y - t / 2, width: g("to") - g("from"), height: t }); at(n.name, { y: y + 5.5 }); at(n.place, { x: g("from") + (L.tight ? 5 : 9), y: y + 4.7 }); n.name.style.opacity = resting ? "" : G[`n_${c}`] ?? 1; }
  for (const k of v.order) if (drag?.k !== k) rowOf[k].el.style.transform = `translateY(${G[`r_${k}`].toFixed(1)}px)`;
  strings(G, resting); drawLeads(G);
}
function drawLeads(G) {
  const n = v.order.length, mid = L.leadW / 2, end = mid - 4, big = Math.max(...v.order.map((k) => Math.abs(G[`d_${k}`]))), k = end / G.scale, foot = n * L.rowH, kids = [], inline = !L.phone && mid - big * k > 44, put1 = (x, y, cls, text, anchor = "middle") => kids.push(s("text", { x, y, class: cls, "text-anchor": anchor }, text));
  for (let p = 25; p <= G.scale + .01; p += 25) for (const d of [-1, 1]) kids.push(s("path", { d: `M${mid + d * p * k} 0V${foot}`, class: "grid" }));
  kids.push(s("path", { d: `M${mid} 0V${foot + 6}`, class: "zero" })); for (const [x, t] of [[mid - end, L.scale], [mid, 0], [mid + end, L.scale]]) put1(x, foot + 20, "tick", t);
  v.order.forEach((key, i) => { const d = G[`d_${key}`], real = D.lead(S, v.county, v.against, i), y = G[`r_${key}`] + L.rowH / 2, w = Math.abs(d) * k, left = d > 0, none = Math.abs(real.by) < .05, side = left ? "a" : "b";
    if (!none) kids.push(s("rect", { x: left ? mid - w : mid, y: y - 6, width: Math.max(w, .01), height: 14, class: `bar ${side} ${real.kind}` })); if (inline || none) put1(none ? mid + 6 : left ? mid - w - 6 : mid + w + 6, y + 5.5, none ? "level" : side, none ? "level" : fmt.n(Math.abs(d), 1), left && !none ? "end" : "start"); else put1(left ? mid - 4 : mid + 4, y - 12, side, fmt.n(Math.abs(d), 1), left ? "end" : "start");
    });
  leads.replaceChildren(...kids);
}
function measure() {
  const W = app.clientWidth, phone = W < 760, H = Math.max(innerHeight, 560), n = v.order.length, compact = !phone && (W < 960 || (room === "beside" && W < 1000)); L = { W, phone }; const m = phone ? 16 : compact ? 36 : W < 1100 ? 44 : clamp(W * .069, 28, 120);
  for (const [c, is] of [["phone", phone], ["compact", compact], ["close", !phone && !compact && W < 1130]]) app.classList.toggle(c, is);
  if (phone) { L.leftW = W - 2 * m; L.leadW = W < 360 ? 80 : 92; } else if (compact) { L.leftW = 316; L.leadW = 120; } else { L.leftW = clamp((W - 2 * m) * .43, 430, 560); L.leadW = clamp(L.leftW * .28, 122, 156); }
  app.classList.toggle("oneline", !phone && !compact && L.leftW >= 500);
  for (const [k, x] of [["--m", m], ["--k-margin", m], ["--left", L.leftW], ["--lead", L.leadW]]) app.style.setProperty(k, `${x}px`);
  const headH = top.offsetHeight; L.rowH = phone ? 76 : clamp((H - headH - 230) / Math.max(n, 5), 54, 84);
  drawRows(); L.rowH = Math.max(L.rowH, ...v.order.map((k) => rowOf[k].what.offsetHeight + (compact && D.raw[k][v.county].low === null ? 32 : 12)));
  const FW = phone ? W - 2 * m : W - 2 * m - L.leftW - (compact ? 28 : clamp(W * .045, 24, 70)); stage.style.width = phone ? "" : `${FW}px`; keyBox.classList.toggle("one", FW < 600); drawKey();
  const FH = left ? Math.max(left - (phone ? 12 : 34), 9 * 29 + TOP + 2) : phone ? 9 * 45 + TOP + 2 : Math.max(H - 24 - keyBox.offsetHeight - 76, 9 * 46 + TOP + 2); const big = Math.max(...v.order.map((_, i) => Math.abs(S.V[v.county][i] - S.V[v.against][i]))); L.scale = [25, 50, 75, 100].find((x) => x >= big - 1e-9) ?? 100;
  field.classList.toggle("stay", phone && innerHeight >= FH + 3 * L.rowH); L.FW = FW; field.style.width = `${FW}px`; field.style.height = `${FH}px`; for (const [k, x] of [["width", FW], ["height", FH]]) art.setAttribute(k, x); leads.setAttribute("width", L.leadW); leads.setAttribute("height", n * L.rowH);
  const tight = (L.tight = FW < 420), size = tight ? 13 : FW < 560 ? 15 : 16; art.style.setProperty("--nm", `${size}px`); ctx.font = `600 ${size}px "IBM Plex Sans", sans-serif`; const wide = Object.fromEntries(IDS.map((c) => [c, ctx.measureText(name(c)).width]));
  L.st = stand({ w: FW, h: FH, top: TOP, foot: 2 }, sizes, [...IDS].sort(above1), S.places, (c) => wide[c], tight); L.pair = first1(v.county, v.against);
  rules.forEach((r, i) => { const x = L.st.x0 + i * L.st.cell; r.line.setAttribute("d", `M${x.toFixed(1)} ${TOP - 4}V${FH}`); r.text?.setAttribute("x", (x + L.st.cell / 2).toFixed(1)); if (r.text) r.text.style.display = L.st.cell < 32 && i % 2 ? "none" : ""; });
}
function draw(instant = false) {
  if (!S) return; v = state.value; S = D.order(v.order); measure(); placeRows();
  aWord.textContent = name(v.county); bWord.textContent = name(v.against); const { N, u, cell } = L.st; pairLayer.dataset.kind = kindOf(...L.pair);
  for (const c of IDS) { const p = S.places[c], q = N[c]; node[c].place.textContent = span(p); node[c].place.style.display = ctx.measureText(span(p)).width + (L.tight ? 8 : 14) > q.to - q.from ? "none" : ""; node[c].bar.dataset.reach = p.join("–"); Object.assign(hitOf[c].style, { left: "-4px", top: `${q.y - u / 2 + 1}px`, width: `${L.FW + 4}px`, height: `${u - 2}px` });
    hitOf[c].setAttribute("aria-pressed", String(c === v.county || c === v.against)); hitOf[c].setAttribute("aria-label", `${name(c)}: ${span(p)} of nine. At any weights ahead of ${listed(S.below[c].map(name), "and") || "none"}, and behind ${listed(S.above[c].map(name), "and") || "none"}.`); }
  const want = [...IDS].sort((x, y) => N[x].y - N[y].y).map((c) => hitOf[c]); if (want.some((b, i) => hits.children[i] !== b)) { const has = document.activeElement; hits.append(...want); if (hits.contains(has) || want.includes(has)) has.focus({ preventScroll: true }); }
  const G = goal(); paint(); acts.changed(!state.isDefault()); fillLists();
  cancelAnimationFrame(raf); if (instant || first || still.matches || !now) { now = G; frame(G, true); return; }
  const from = { ...now }, t0 = performance.now(); for (const k in G) from[k] ??= k.startsWith("d_") ? 0 : G[k]; const travels = IDS.filter((c) => Math.abs(from[`y_${c}`] - G[`y_${c}`]) > 24);
  /* names fade while their counties travel, so none runs over another */
  const step = (t) => { const u = clamp((t - t0) / 560, 0, 1), e = bez(u); now = {}; for (const k in G) now[k] = mix(from[k], G[k], e); for (const c of travels) now[`n_${c}`] = u < .72 ? Math.max(0, (from[`n_${c}`] ?? 1) - u * 6) : (u - .72) / .28; if (drag?.pos !== undefined) now[`r_${drag.k}`] = drag.pos; frame(now, u === 1); if (u < 1) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step);
}
function drawKey() {
  const item = (id, n, text, of = "") => h("button", { type: "button", id: `k-${id}`, "aria-pressed": String(v.show === id), disabled: !n, onclick: () => openPairs(id) }, id === "always" ? null : sample(id), h("b", {}, `${n}${of} ${n === 1 && !of ? "pair" : "pairs"}`), h("span", {}, text));
  const had = keyBox.contains(document.activeElement) && document.activeElement.id, of = ` of ${S.pairs}`;
  keyBox.replaceChildren(item("always", S.settled, "ahead at any weights", of), item("firm", S.count("firm"), "beyond the 95% ranges too"), item("ranges", S.count("ranges"), "95% ranges could reverse it"), item("partly", S.count("partly"), "a 95% range is missing"), item("depends", S.pairs - S.settled, "depends on the weights", of)); if (had) document.getElementById(had)?.focus({ preventScroll: true });
}
function openPairs(id) { const next = v.show === id && pairList.isOpen ? "" : id; put({ show: next }); if (!pairList.isOpen) pairList.open(acts.list); }
const verdict = () => { const a = v.county, b = v.against; return S.ahead(a, b) ? `${name(a)} is ahead of ${name(b)} at every weighting that keeps the order` : S.ahead(b, a) ? `${name(b)} is ahead of ${name(a)} at every weighting that keeps the order` : `${name(a)} or ${name(b)} can be ahead, depending on the weights`; };
const say = () => announce(`${listed(v.order.map((k) => M[k][2]), "then")}. ${listed(S.firsts.map(name))} can come first. ${verdict()}.`);

/* ---------- source and download ---------- */
const pts = (i) => { const d = S.V[v.county][i] - S.V[v.against][i]; return Math.abs(d) < .05 ? "they are level" : `${name(d >= 0 ? v.county : v.against)} leads by ${fmt.n(Math.abs(d), 1)} points`; };
const spanYears = () => { const y = v.order.flatMap((k) => M[k][4].match(/\d{4}/g)).map(Number), a = Math.min(...y), b = Math.max(...y); return a === b ? String(a) : `${a} to ${b}`; };
function source() {
  const a = v.county, b = v.against, n = v.order.length, r = kindOf(a, b), open = pairRows().filter((x) => x.kind === "depends"), none = v.order.filter((k) => D.raw[k][a].low === null).map((k) => M[k][2].toLowerCase()), care = v.order.filter(D.careful).map((k) => M[k][2].toLowerCase()), model = v.order.filter(D.modeled).map((k) => M[k][2].toLowerCase());
  return { cite: `With ${listed(v.order.map((k) => M[k][2].toLowerCase()), "and")} weighted in that order, ${verdict()}: ${pts(0)} on the first alone and ${pts(n - 1)} when all ${n} count equally${r === "ranges" ? ", though the published 95% ranges could reverse it" : ""}. ${name(a)} can place ${span(S.places[a])} and ${name(b)} ${span(S.places[b])} among the nine counties of the Philadelphia region; ${S.firsts.length === 1 ? `only ${name(S.firsts[0])} can come first` : S.firsts.length === 9 ? "any of the nine can come first" : `only ${listed(S.firsts.map(name))} can come first`}. In ${S.settled} of ${S.pairs} county pairs one is ahead at any weights in this order, and ${S.count("firm") || "none"} of those leads ${S.count("firm") === 1 ? "holds" : "hold"} beyond the published 95% ranges: ${S.count("ranges")} could be reversed by them and ${S.count("partly")} ${S.count("partly") === 1 ? "has" : "have"} a range missing${open.length ? `; ${open.length === 1 ? "one depends" : `${open.length} depend`} on the weights (${open.map((x) => `${name(x.a)} and ${name(x.b)}`).sort().join("; ")})` : ""}. Points run from 0 for the last of the nine to 100 for the first on each priority; the figures are from ${spanYears()}.${none.length ? ` No 95% range is published for ${listed(none, "and")}.` : ""}${model.length ? ` The figures for ${listed(model, "and")} are modeled by the source.` : ""}${care.length ? ` The publisher advises caution in comparing ${listed(care, "and")} across states.` : ""} Valley Desk calculation from County Health Rankings & Roadmaps 2025, University of Wisconsin Population Health Institute, as held on December 24, 2026.`,
    from: [[link(D.source.title, D.source.source_url), ", University of Wisconsin Population Health Institute. Years differ by measure and stand under each priority."]],
    counted: ["The score is this page’s own, not the publisher’s. On each priority the last of the nine counties gets 0 points and the first 100. An earlier priority never counts less than a later one.", "One county is ahead at any weights when it leads, or is level, with the first priority alone, the first two weighted equally, and so on to the last. Every weighting in this order is a blend of those."],
    marks: [{ mark: swatch("firm"), text: "The lead holds even with one county at the low end and the other at the high end of the published 95% ranges." }, { mark: swatch("ranges"), text: "One county at the low end and the other at the high end of the published 95% ranges would undo the lead." }, { mark: swatch("partly"), text: "The published ranges do not undo it, but a priority counted here has none." }], credit: D.source.notice };
}
function save() {
  const pairs = pairList.isOpen, t = pairs ? pairList : countyList; t.set({});
  const extra = v.order.flatMap((k) => [{ id: `${k}low`, head: `${M[k][2]}, low end of 95% range`, unit: M[k][7], value: (r) => (D.raw[k][r.id].low === null ? null : D.raw[k][r.id].low) }, { id: `${k}high`, head: `${M[k][2]}, high end of 95% range`, unit: M[k][7], value: (r) => (D.raw[k][r.id].high === null ? null : D.raw[k][r.id].high) }, { id: `${k}pts`, head: `${M[k][2]}, points of 100`, value: (r) => D.points[k][r.id].v }]);
  const cols = pairs ? [{ id: "a", head: aheadOn(), value: (r) => name(r.a) }, { id: "b", head: "Of", value: (r) => name(r.b) }, { id: "k", head: "In this order", value: (r) => KIND[r.kind] }, { id: "lo", head: "Least lead", unit: "points", value: (r) => r.lo }, { id: "hi", head: "Most lead", unit: "points", value: (r) => r.hi }]
    : [{ id: "name", head: "County", value: (r) => name(r.id) }, { id: "best", head: "Best place possible", value: (r) => S.places[r.id][0] }, { id: "worst", head: "Worst place possible", value: (r) => S.places[r.id][1] }, ...countyCols().slice(2), ...extra];
  download({ file: pairs ? "county-pairs-by-priorities" : "counties-by-priorities", what: pairs ? "Pairs of Philadelphia-region counties under an order of priorities" : "Philadelphia-region counties under an order of priorities", choices: { "Priorities, most important first": v.order.map((k) => M[k][2]).join("; "), Counties: `${name(v.county)} and ${name(v.against)}`, Finding: verdict() }, shown: t.says, dates: v.order.map((k) => `${M[k][2]} ${M[k][4]}${D.modeled(k) ? ", modeled" : ""}`).join("; "),
    definitions: ["Points: on each priority the last of nine counties has 0 and the first 100. The score is this page's own.", "Ahead at any weights: level or ahead at every weighting in which an earlier priority counts at least as much as a later one.", "A range that is not reported was not published; the figure is taken as exact."], source: ["County Health Rankings & Roadmaps 2025, University of Wisconsin Population Health Institute", D.source.source_url], columns: cols, rows: t.rows });
}

/* ---------- start ---------- */
try {
  const [geo] = await Promise.all([loadGeo("counties"), D.load()]); sizes = {}; paths = {};
  for (const f of geo.features) { const c = String(f.properties.id ?? f.id).replace("county:", ""); if (!IDS.includes(c)) continue; const parts = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).map((p) => p[0].map(([x, y]) => [x * Math.cos((40 * Math.PI) / 180) * 1000, -y * 1000])), all = parts.flat(), X = all.map((p) => p[0]), Y = all.map((p) => p[1]), mx = (Math.min(...X) + Math.max(...X)) / 2, my = (Math.min(...Y) + Math.max(...Y)) / 2;
    sizes[c] = { w: Math.max(...X) - Math.min(...X), h: Math.max(...Y) - Math.min(...Y), mx }; { const segs = parts.flatMap((p) => p.slice(1).map((q, i) => [p[i][0] - mx, p[i][1] - my, q[0] - mx, q[1] - my])); sizes[c].edge = (x) => { let lo = Infinity, hi = -Infinity; for (const [a, b, d, e] of segs) if ((a - x) * (d - x) <= 0 && a !== d) { const y = b + (e - b) * (x - a) / (d - a); lo = Math.min(lo, y); hi = Math.max(hi, y); } return lo < hi ? [lo, hi] : [0, 0]; }; } paths[c] = parts.map((p) => `M${p.map(([x, y]) => `${(x - mx).toFixed(1)} ${(y - my).toFixed(1)}`).join("L")}Z`).join(""); }
  { const X = IDS.map((c) => sizes[c].mx), lo = Math.min(...X), hi = Math.max(...X); for (const c of IDS) sizes[c].gx = (sizes[c].mx - lo) / (hi - lo); }
  mend(state, clean); v = state.value; S = D.order(v.order); make(); draw(true); first = false;
  state.subscribe((_, changed) => { const good = clean(state.value); if (JSON.stringify(good) !== JSON.stringify(state.value)) return mend(state, clean); const only = changed && changed.every((k) => k === "list" || k === "show"); if (only) draw(); else { draw(); if (!drag) announce(verdict()); } });
  let w = app.clientWidth, hh = innerHeight; addEventListener("resize", () => { if (app.clientWidth === w && innerHeight === hh) return; w = app.clientWidth; hh = innerHeight; draw(true); });
  if (v.list) lists[v.list].open(acts.list, { quiet: true }); document.fonts.ready.then(() => draw(true)); ready();
} catch (e) { fail(e); }
