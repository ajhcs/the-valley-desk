// Overdose deaths: paired counts by residence and place of death. One count for one period opens into a stroke for each person.
import { q, createState, h, s, fmt, announce, ready, fail, embedded, COUNTIES } from "../shared/page.js";
import { corner, openSheet, closeSheet, sheetOpen, link, mend } from "../shared/corner.js";
import { list as things, say, unavailable, nearest, download, gap, NA } from "../shared/evidence.js";
import { columns, plan, stroke, along, yearAt, endNames, Y0, YL, ROLL, YEARS } from "./layout.js";
import { OFFICES, KEYS, EARLY, REPORT, GROUPS } from "./offices.js";

const CITY = "42101", PLACES = [CITY, "42017", "42029", "42045", "42091", "34005", "34007", "34015", "34021"], HOME = { county: CITY, year: 2021, office: "cdc", view: "" };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const placeName = (c) => (c === CITY ? "Philadelphia" : `${COUNTIES[c]} County`), yearName = (y) => (y === ROLL ? "June 2025 to May 2026" : String(y)), inYear = (y) => (y === ROLL ? "from June 2025 to May 2026" : `in ${y}`);
const dates = (y) => (y === ROLL ? ["2025-06-01", "2026-05-31"] : [`${y}-01-01`, `${y}-12-31`]), exact = (y) => (y === ROLL ? "June 1, 2025 to May 31, 2026" : `January 1 to December 31, ${y}`), windowOf = (y) => dates(y).join("--");

/* ---------- the address ---------- */
/** A place by its plain name, "bucks" or "Camden County, NJ", as well as by its number. */
const placeCode = (v) => { const plain = String(v ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/ (nj|pa|new jersey|pennsylvania) ?$/, "").replace(/ county ?$/, "").trim(); return PLACES.find((c) => c === plain || COUNTIES[c].toLowerCase() === plain) ?? ""; };
{ const p = new URLSearchParams(location.search), c = placeCode(p.get("county")) || placeCode(p.get("place")); if (p.has("place") || (c && c !== p.get("county"))) { p.delete("place"); if (c) p.set("county", c); history.replaceState(null, "", `${location.pathname}${p.size ? `?${p}` : ""}${location.hash}`); } }
const state = createState({ ...HOME, window: "", list: "" });
/** The exact dates are always in the address. They win over the year, unless the year alone was changed from outside. */
const clean = (v, byYear) => { const y = byYear ? null : YEARS.find((x) => windowOf(x) === v.window); return { county: placeCode(v.county) || CITY, year: y ?? clamp(Math.round(v.year), Y0, ROLL), office: v.office === "district" ? "vital" : v.office === "cause" ? "vital" : OFFICES[v.office] ? v.office : "cdc", view: v.view === "tally" ? "tally" : "" }; };
const all = () => st.view !== "tally"; // every year is the opening; the tally is the look inside one count for one period
const put = (next, how) => state.set({ ...next, ...(next.year ? { window: windowOf(next.year) } : {}) }, how);

/* ---------- the counts ---------- */
const still = matchMedia("(prefers-reduced-motion: reduce)");
let data, parts, L, st, W = 0, now = null, raf = 0, sources = [], over = "", overYear = null, held = null;
const get = (k, y = st.year, c = st.county) => data.get(`${k}|${c}|${y}`), src = (k) => sources.find((d) => d.id === (k === "report" ? REPORT : OFFICES[k]).set);
const covers = (k, c = st.county) => YEARS.some((y) => get(k, y, c)), yearsOf = (k, c = st.county) => YEARS.filter((y) => get(k, y, c));
/** The counts for this place, and the chosen one even where it has none, so that a new place never changes the question. */
const shown = () => KEYS.filter((k) => covers(k) || k === st.office), early = (k, y = st.year) => { const r = get(k, y); return r ? (r.early ? "preliminary" : EARLY[k]?.[y] ?? "") : ""; };
const maxOf = (c) => Math.max(...KEYS.flatMap((k) => yearsOf(k, c).map((y) => get(k, y, c).n)));
const said = (k, y = st.year, c = st.county) => { const r = get(k, y, c); return r ? fmt.n(r.n) : "not reported"; };
/** How many more deaths there are by place of death than by residence: both the City’s own counts, both of accidental overdoses. */
const apart = (y = st.year, c = st.county) => { const a = get("drugs", y, c), b = get("vital", y, c); return a && b ? a.n - b.n : null; }, GAP = "by place of death than by residence", CITY_GAP = "place of death minus residence", APART = "City drug count less City death records, both of accidental overdoses: deaths in the city, whoever died, less deaths of residents, wherever they died. Residents who died elsewhere and visitors who died in the city offset each other in it, and the two come from different records.";
/** "2012, 2014 to 2021": calendar years only. */
const runs = (k, c) => { const out = []; for (const y of yearsOf(k, c).filter((y) => y <= YL)) { const r = out.at(-1); if (r && r[1] === y - 1) r[1] = y; else out.push([y, y]); } return out.map(([a, b]) => (a === b ? a : `${a} to ${b}`)).join(", "); };
const cover = (k) => (!covers(k) ? (k === "state" ? "Pennsylvania only" : "Philadelphia only") : `Reported ${st.year === ROLL && get(k) ? yearName(ROLL) : runs(k)}`), title2 = (v) => v.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
const districts = (y) => parts.filter((p) => p.office === "vital" && p.y === y), withheld = (y) => districts(y).filter((p) => p.held).map((p) => title2(p.name));
/** What the City gives district by district, and what is left of its own total: in no district, or withheld. */
const placed = (y) => districts(y).reduce((n, p) => n + (p.n ?? 0), 0), rest = (y) => get("vital", y, CITY).n - placed(y), given = (y) => `${districts(y).length - withheld(y).length} of ${districts(y).length}`;

/* ---------- what is on the page ---------- */
const app = document.querySelector("#app"), canvas = h("canvas", { id: "marks", "aria-hidden": "true" }), pen = canvas.getContext("2d");
const place = h("button", { id: "place", class: "k-word", type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" }), when = h("span", { id: "when", class: "keep" });
const icon = (...c) => s("svg", { viewBox: "0 0 56 24", width: 56, height: 24, "aria-hidden": "true" }, ...c);
const VIEWS = [["", "years", "All years", icon(s("path", { class: "i-home", d: "M2 24V17H11V12H20V8H29V7H38V9H47V13H54V24Z" }), s("path", { class: "i-city", d: "M2 17V14H11V7H20V2H29V1H38V9H29V7H29V8H20V12H11V17Z" }))], ["tally", "tally", "One count", icon(s("path", { class: "i-one", d: [4, 23, 42].map((x) => `M${x} 4v17M${x + 3.5} 4v17M${x + 7} 4v17M${x + 10.5} 4v17M${x - 2.5} 18L${x + 13} 7`).join("") }))]];
const tabs = VIEWS.map(([v, id, name, mark]) => h("button", { type: "button", "data-view": id, onclick: () => put({ view: v }) }, mark, h("span", {}, name)));
const title = h("div", { id: "head" }, h("h1", {}, "Overdose deaths in ", h("span", { class: "keep" }, place, ","), " ", when)), views = h("div", { id: "views", role: "group", "aria-label": "Arrangement" }, tabs);
const places = h("ul", { id: "places", role: "listbox", tabindex: -1, "aria-label": "Place" });
const under = s("svg", { id: "under", "aria-hidden": "true" }), lines = s("svg", { id: "lines", "aria-hidden": "true" });
const pick = (k) => { if (k !== st.office) put({ office: k }); }, look = (k, y = null) => { if (over !== k || overYear !== y) { over = k; overYear = y; draw(); } };
/* The mark of each office, as it is in the drawing. */
const chip = (k) => s("svg", { class: "own-mark", viewBox: "0 0 24 18", width: 24, height: 18, "aria-hidden": "true" }, { drugs: () => s("rect", { x: 1, y: 2, width: 22, height: 14, class: "x-city" }), vital: () => s("rect", { x: 1, y: 2, width: 22, height: 14, class: "x-home" }), cdc: () => s("path", { d: "M1.5 4V14M1.5 9H22.5M22.5 4V14", class: "x-cap" }), state: () => s("rect", { x: 1.5, y: 5, width: 21, height: 8, class: "x-tube" }) }[k]());
const rows = Object.fromEntries(KEYS.map((k) => { const n = { who: h("span", { class: "who" }, OFFICES[k].name), num: h("span", { class: "num" }), what: h("span", { class: "what" }), pre: h("span", { class: "cover" }) }; n.node = h("button", { class: "row", type: "button", "data-office": k, "data-ink": OFFICES[k].ink, onclick: () => pick(k), onpointerenter: (e) => { if (e.pointerType === "mouse") look(k); }, onpointerleave: () => look("") }, chip(k), n.who, " ", n.num, " ", n.what, " ", n.pre); return [k, n]; }));
const groups = GROUPS.map(([id, head]) => ({ id, ks: KEYS.filter((k) => OFFICES[k].group === id), node: h("div", { class: "group", role: "group", "aria-label": head, "data-group": id }, h("p", {}, head)) }));
const table = h("div", { id: "counts", role: "group", "aria-label": "Count" }), more = h("div", { id: "more", class: "figs" }), gone = h("div", { id: "gone" }), right = h("div", { id: "say", "aria-live": "polite" }, more, gone);
const hold = h("div", { id: "hold" }), edge = h("div", { id: "edge", "aria-hidden": "true" }), slider = h("div", { id: "year", role: "slider", tabindex: 0, "aria-label": "Period", "aria-valuemin": Y0, "aria-valuemax": ROLL });

/* The parts of the drawing that are lines and letters. Made once, then moved. */
const T = (a = {}, ...c) => s("text", a, ...c), P = {}, at = (n, o) => { for (const k in o) n.setAttribute(k, o[k]); }, show = (n, o) => { n.setAttribute("opacity", o); n.style.display = o > .01 ? "" : "none"; };
const COLOR = { text: "var(--text)", hollow: "var(--text)", rust: "var(--alternate-4)" }, color = (k) => COLOR[OFFICES[k].ink];
const hatch = (id, c) => s("pattern", { id, width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 4, height: 4, fill: "var(--paper)" }), s("rect", { width: 1.5, height: 4, fill: c }));
/** Solid for a count, hollow for the State’s estimate, hatched while it is not final. */
const fillOf = (k, y) => (early(k, y) ? `url(#h-${OFFICES[k].ink === "rust" ? "rust" : "ink"})` : OFFICES[k].ink === "hollow" ? "var(--paper)" : color(k));
under.append(s("defs", {}, hatch("h-ink", "var(--text)"), hatch("h-rust", "var(--alternate-4)"), s("pattern", { id: "h-home", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 6, height: 6, fill: "var(--paper)" }), s("rect", { width: 3.4, height: 6, fill: "var(--home)" }))));
P.grid = s("g"); P.at = s("rect", { fill: "var(--accent)" }); P.stems = s("g"); P.base = s("line", { stroke: "var(--text)" }); P.years = s("g"); P.words = s("g"); P.row = T({ class: "t1" }); P.name = T({ class: "t1" }); P.twelve = T({ class: "t1", "text-anchor": "middle" }); P.tip = s("path", { fill: "var(--accent)" }); P.hold = s("path", { fill: "none", stroke: "var(--accent)", "stroke-width": 1.5 }); P.lid = s("path", { fill: "var(--accent)", stroke: "var(--accent)", "stroke-width": 2 }); P.col = s("rect", {}); P.tags = s("g"); P.point = T({ class: "point", "text-anchor": "middle" });
P.lead = s("path", { class: "gap-lead" }); P.more = T({ class: "gap-more" }); P.than = T({ class: "gap-than" }, CITY_GAP); P.gap = s("g", { id: "gap" }, P.more, P.than);
under.append(P.grid, P.at); lines.append(P.row, P.name, P.hold, P.stems, P.col, P.years, P.base, P.lead, P.tags, P.twelve, P.gap, P.point, P.lid, P.words, P.tip);
/* One year: separate residence and occurrence counts; the State's hollow bar; the CDC's capped line. */
const columnsOf = YEARS.map((y) => { const c = { y, body: s("rect", { class: "x-home" }), more: s("rect", { class: "x-city" }), tube: s("rect", { class: "x-tube", height: 9 }), core: s("path", { class: "x-core" }), first: s("path", { class: "x-first" }), under: s("path", { class: "x-under" }), cap: s("path", { class: "x-cap" }), n: T({ class: "x-n", "text-anchor": "middle" }), soon: T({ class: "t1" }) }; c.g = s("g", { "data-column": y }, c.body, c.more, c.first, c.tube, c.core, c.under, c.cap, c.n, c.soon); P.years.append(c.g); return c; });
for (const k of KEYS) { const n = rows[k]; n.lead = s("path", { fill: "none", stroke: "var(--text)" }); n.tag = T({ class: `tag tag-${k}` }); P.tags.append(n.lead, n.tag); }
const stems = YEARS.map(() => { const g = { a: s("rect", { "stroke-width": 1.2 }), tick: s("line", { stroke: "var(--text)" }) }; P.stems.append(g.a, g.tick); return g; });
const two = (t, a, b) => { t.replaceChildren(s("tspan", { x: 0 }, a), s("tspan", { x: 0, dy: "1.2em" }, b)); return t; };
const yearWords = YEARS.map((y) => { const t = T({ class: "t1", "text-anchor": "middle" }); if (y === ROLL) two(t, "June 2025", "to May 2026"); else t.textContent = y; P.words.append(t); return { y, t, half: y === ROLL ? 38 : 16 }; });
const nowWord = T({ "text-anchor": "middle", class: "now" }); P.words.append(nowWord); let grid = [];

const split = () => st.office === "vital" && !!get("vital");
const paler = () => s("svg", { class: "pale", viewBox: "0 0 18 18", width: 18, height: 18, "aria-hidden": "true" }, s("path", { d: "M3 2V16M9 2V16M15 2V16", fill: "none", stroke: "currentColor", "stroke-width": 1.6, opacity: PALE }));

/* ---------- the list ---------- */
const soon = (r) => (r.first ? "preliminary" : early(r.k, r.y)), status = (r) => soon(r) || (r.k === "vital" ? "final" : gap("unreported", "not stated"));
const COLS = [
  { id: "office", head: "Count", value: (r) => OFFICES[r.k].name, width: 104 },
  { id: "period", head: "Period", value: (r) => dates(r.y)[0], show: (_, r) => `${yearName(r.y)}${soon(r) ? `, ${soon(r)}` : ""}`, order: ["earliest first", "latest first"], first: "down", width: 86 },
  { id: "deaths", head: "Deaths", unit: ["death", "deaths"], value: (r) => r.n, width: 88 },
  { id: "rate", head: "Per 100,000 residents", decimals: 1, value: (r) => r.k === "state" ? NA : r.rate ?? gap("unreported", "no rate given"), means: "CDC only: deaths divided by the people living there, not adjusted for age; the CDC does not give the population year" },
  { id: "who", head: "Whose deaths", value: (r) => OFFICES[r.k].what(), width: 220 },
  { id: "status", head: "Status", value: status, means: "preliminary, provisional or final as marked by the publisher" },
];
const officeOf = (id) => String(id).split("|")[0].replace("-first", ""), causes = (r) => (r.first ? "" : OFFICES[r.k].causes) || gap("unreported", "not stated"), urlOf = (r) => src(r.first ? "report" : r.k).source_url, whole = (r) => r.k === "vital" && !r.first;
const partsOf = (r) => (r.first ? [] : parts).filter((p) => p.office === r.k && p.y === r.y);
const list = things({
  name: "Counts", things: ["count", "counts"], columns: COLS, sort: ["period", "down"], needs: 860, keep: true, search: (r) => `${yearName(r.y)} ${OFFICES[r.k].by} ${OFFICES[r.k].causes}`,
  record: (r) => ({ facts: [["Dates", exact(r.y)], ["Causes", causes(r)], ...(OFFICES[r.k].from ? [["Records", OFFICES[r.k].from]] : []), ["Publisher", OFFICES[r.k].by], ...partsOf(r).map((p) => [r.k === "vital" ? title2(p.name) : p.name, p.held ? gap("withheld", "withheld, fewer than 10") : p.n, ["death", "deaths"]]), ...(whole(r) ? [["In no district, or withheld", rest(r.y), ["death", "deaths"]]] : []), ...(["drugs", "vital"].includes(r.k) && !r.first && apart(r.y) ? [["More by place of death than by residence", apart(r.y), ["death", "deaths"]]] : [])], links: [["Original data", urlOf(r)], ["Definitions", r.first ? REPORT.notes : OFFICES[r.k].notes]] }),
  where: (id) => rows[officeOf(id)]?.node, onchoose: (id) => { if (!id) return; const k = officeOf(id), y = id.split("|")[1]; if (id === `vital-first|${st.year}` && st.office === "vital") return; if (k !== st.office || +y !== st.year) put({ office: k, year: +y }); }, onpoint: (id) => look(id ? officeOf(id) : "", id ? +id.split("|")[1] : null),
});
const acts = corner({ reset: () => put({ ...HOME }), source, download: save, list });
app.append(title, views, under, canvas, lines, hold, slider, edge, table, right, acts.el);

/* ---------- where everything should be ---------- */
const xs = (g, y) => g.x0 + along(y) * g.step;
function goal() {
  const g = { a: 1, P: all() ? 1 : 0, px: along(st.year), top: L.max * 1.1, n: get(st.office)?.n ?? 0, cut: split() ? placed(st.year) : get(st.office)?.n ?? 0, stub: rows[st.office].y ?? 0 };
  for (const k of KEYS) { g[`f_${k}`] = k === st.office ? 1 : 0; for (const y of YEARS) g[`s_${k}_${y}`] = get(k, y)?.n ?? null; }
  for (const y of YEARS) g[`t_${y}`] = get(st.office, y)?.n ?? 0; return g;
}
/** One office's strokes: where each stands in the tally, and the figure they come out of. */
function people(k, n) { const at4 = new Float64Array(n * 4); for (let i = 1; i <= n; i++) stroke(L, i, at4, (i - 1) * 4); const r = rows[k]; return { k, n, T: at4, L, x: r.x ?? L.M, w: r.w ?? 40, y: r.y ?? L.top, h: BAR, early: !!early(k), cut: Infinity, u: 1 }; }
const PALE = .34, faint = (early) => (early ? .52 : PALE), BAR = 18;

/* ---------- moving ---------- */
const bez = (t) => { let a = 0, b = 1; for (let i = 0; i < 20; i++) { const m = (a + b) / 2; (3 * m * (1 - m) ** 2 * .3 + 3 * m * m * (1 - m) * .1 + m ** 3 < t ? (a = m) : (b = m)); } const m = (a + b) / 2; return 3 * m * m * (1 - m) + m ** 3; };
let aim = null, crowd = null, leaving = null, soft = 0;
/** fold: another count is other people. Its strokes come out of its own figure, and the last ones go back into theirs. */
function travel(ms, fold) {
  cancelAnimationFrame(raf); const to = goal(), old = crowd; aim = to; leaving = null; const room = Math.max(...KEYS.flatMap((k) => yearsOf(k).map((y) => get(k, y).n)));
  crowd = people(st.office, room); crowd.n = to.n; if (split()) crowd.cut = to.cut;
  if (!ms || !now || still.matches) { now = to; soft = 0; draw(); return; }
  const from = { ...now }, folds = fold && from.P < .01 && to.P < .01; if (folds) { leaving = old && from.n > 0 ? { ...old, n: Math.round(from.n) } : null; crowd.u = 0; from.n = to.n; from.cut = to.cut; }
  if (from.top !== to.top) { for (const id in from) if (/^[st]_/.test(id) && from[id] != null) from[id] *= to.top / from.top * (from.high ?? 1) / mix(L.chart[0].high, L.chart[1].high, from.P); from.top = to.top; } // another place has another scale of years: each mark leaves from the height it has
  const t0 = performance.now(), f = (t) => {
    const u = clamp((t - t0) / ms, 0, 1); if (u === 1) { now = to; leaving = null; crowd.u = 1; soft = 0; draw(); return; }
    const e = bez(u), g = {}; for (const id in to) { const a = from[id], b = to[id]; g[id] = b === null ? null : a == null ? b : a + (b - a) * e; }
    if (folds) { crowd.u = leaving ? clamp((u - .36) / .64, 0, 1) : u; if (leaving) leaving.u = 1 - clamp(u / .46, 0, 1); } else soft = 4 * u * (1 - u) * Math.min(60, Math.abs(to.n - from.n)); now = g; draw(); raf = requestAnimationFrame(f);
  }; raf = requestAnimationFrame(f);
}

/* ---------- drawing ---------- */
let INK, RUST;
const colors = () => { const p = document.body.appendChild(h("i")), of = (v) => { p.style.color = `var(${v})`; return getComputedStyle(p).color; }; INK = of("--text"); RUST = of("--alternate-4"); p.remove(); };
/** Strokes on their way between a bar and the tally: the first rows leave first. */
function flock(c, o) {
  if (!c.n) return; const near = new Path2D(), far = new Path2D(), last = Math.ceil(c.n / c.L.per);
  if (!c.L.wide) { o = 1; for (let i = 0; i < Math.round(c.n * bez(c.u)); i++) { const a = i * 4, path = i < c.cut ? near : far; path.moveTo(c.T[a], c.T[a + 1]); path.lineTo(c.T[a + 2], c.T[a + 3]); } }
  else for (let i = 0; i < c.n; i++) {
    const a = i * 4, r = Math.floor(i / c.L.per) / Math.max(1, last), e = bez(clamp((c.u - r * .22) / .78, 0, 1)), x = c.x + (i + .5) / c.n * c.w, y = c.y + c.h / 2, tx = (c.T[a] + c.T[a + 2]) / 2, ty = (c.T[a + 1] + c.T[a + 3]) / 2;
    const gx = c.L.rx - c.L.gap * (.45 + .3 * ((i * 7) % 11) / 11), d1 = gx - x, d2 = Math.abs(ty - y), go = e * (d1 + d2 + tx - gx), px = go < d1 ? x + go : go < d1 + d2 ? gx : gx + go - d1 - d2, py = go < d1 ? y : go < d1 + d2 ? y + Math.sign(ty - y) * (go - d1) : ty;
    const vx = mix(0, (c.T[a + 2] - c.T[a]) / 2, e), vy = mix(c.h, c.T[a + 3] - c.T[a + 1], e) / 2, path = i < c.cut ? near : far; path.moveTo(px - vx, py - vy); path.lineTo(px + vx, py + vy);
  }
  pen.strokeStyle = OFFICES[c.k].ink === "rust" ? RUST : INK; pen.globalAlpha = o * (c.early ? .5 : 1); pen.lineWidth = c.L.line; pen.lineCap = "round"; pen.stroke(near); pen.globalAlpha *= faint(c.early); pen.stroke(far); pen.globalAlpha = 1;
}
function draw() {
  const g = now, p = g.P, [c0, c1] = L.chart, c = { x0: c0.x0, step: c0.step, base: c0.base, high: mix(c0.high, c1.high, p) }, top = g.top; g.high = c.high; const Y = (v) => c.base - (v / top) * c.high, cx = c.x0 + g.px * c.step, k0 = st.office, lid = mix(L.lid[0], L.lid[1], p), half = L.phone ? 4 : 5;
  const dpr = Math.min(3, devicePixelRatio || 1); pen.setTransform(dpr, 0, 0, dpr, 0, 0); pen.clearRect(0, 0, L.W, L.H);
  /* people: in their rows, or, as the edge is lifted, gathered under it into their period */
  if (leaving) flock(leaving, smooth(leaving.u * 5));
  if (crowd.u < 1) flock(crowd, smooth(crowd.u * 8));
  else if (p < .995 && g.n > .5) {
    const reach = (L.phone ? 100 : 150) * Math.min(1, p * 5), S = 1 + soft, end = Math.min(crowd.T.length / 4, Math.ceil(g.n + S)), near = new Path2D(), far = new Path2D(), flat = new Path2D(), cut = split() ? g.cut : Infinity;
    for (let i = 1; i <= end; i++) {
      const len = clamp((g.n - i) / S + 1, 0, 1); if (len <= 0) continue; const up = i <= cut ? near : far, a = (i - 1) * 4, r = Math.floor((i - 1) / L.per) * L.per, Q = crowd.T, low = Q[r * 4 + 3], e = p < .001 ? 0 : smooth((low - lid) / (L.h + 4));
      if (e > 0) { const yy = mix(low - (i - .5 - r) / L.per * L.h, Y(i - .5), e); flat.moveTo(cx - half, yy); flat.lineTo(cx - half + half * 2 * len, yy); continue; }
      const close = p < .001 ? 0 : smooth((low + reach - lid) / Math.max(1, reach)), tight = 1 - close * (1 - half * 2 / L.rw), x1 = cx + (Q[a] - cx) * tight; up.moveTo(x1, Q[a + 1]); up.lineTo(x1 + (cx + (Q[a + 2] - cx) * tight - x1) * len, Q[a + 1] + (Q[a + 3] - Q[a + 1]) * len);
    }
    pen.strokeStyle = OFFICES[k0].ink === "rust" ? RUST : INK; pen.globalAlpha = early(k0) ? .5 : 1; pen.lineCap = "round"; pen.lineWidth = L.line; pen.stroke(near); const full = pen.globalAlpha; pen.globalAlpha = full * faint(early(k0)); pen.stroke(far); pen.globalAlpha = full * mix(1, .2, smooth(p * 6 - 5)); pen.lineCap = "butt"; pen.lineWidth = c.high / top + .6; pen.stroke(flat); pen.globalAlpha = 1;
  }
  /* which row the strokes belong to */
  const has = !!get(k0), settled = (crowd.u < 1 ? smooth(crowd.u * 6 - 5) : 1) * clamp(1 - 9 * p, 0, 1), y1 = L.tT + (Math.ceil(Math.max(1, get(k0)?.n ?? 1) / L.per) - 1) * L.pitch + L.h, hx = L.rx - Math.min(18, L.gap * .3), sy = g.stub + BAR / 2, off = 1 - smooth(p * 6 - 4);
  P.hold.setAttribute("d", L.wide ? `M${L.M + L.col} ${sy}H${hx}M${hx + 6} ${Math.min(L.sayY + 5, sy)}H${hx}V${Math.max(sy, y1 + 4)}h6` : ""); show(P.hold, L.wide ? clamp(1 - 5 * p, 0, 1) : 0);
  const named = L.rowNamed && has && get(k0).n >= L.per; P.row.textContent = named ? `${L.per} deaths` : "Each stroke is one death"; at(P.row, named ? { x: L.rx + L.rw + 12, y: L.tT + L.h / 2 + 4.5, "text-anchor": "start" } : { x: L.rx, y: y1 + 22, "text-anchor": "start" }); show(P.row, has ? settled : 0);
  /* the years of the chosen count */
  YEARS.forEach((y, i) => {
    const m = stems[i], v = g[`t_${y}`], x = xs(c, y), on = clamp(1 - Math.abs(along(y) - g.px), 0, 1), w = mix(L.phone ? 4 : 5, half * 2, on), q2 = 1 - smooth(p * 2 - 1);
    at(m.a, { x: x - w / 2, width: w, y: Y(v), height: Math.max(0, c.base - Y(v)), fill: fillOf(k0, y), stroke: color(k0) }); show(m.a, v > .5 ? q2 * mix(1, .16, on * smooth(p * 6)) : 0);
    at(m.tick, { x1: x, x2: x, y1: c.base, y2: c.base + 6 }); show(m.tick, 1 - p);
  });
  at(P.col, { x: cx - half, width: half * 2, y: Y(g.n), height: Math.max(0, c.base - Y(g.n)), fill: fillOf(k0, st.year), stroke: color(k0), "stroke-width": 1.2 }); show(P.col, 0);
  at(P.base, { x1: c.x0 - 8, x2: xs(c, YL) + 8, y1: c.base + .5, y2: c.base + .5 }); show(P.base, 1);
  for (const t of grid) { at(t.line, { x1: c.x0 - 8, x2: xs(c, ROLL) + 10, y1: Y(t.v), y2: Y(t.v) }); at(t.text, { x: c.x0 - 14, y: Y(t.v) + 4.5 }); show(t.g, t.first ? 1 : clamp(p * 2 - 1, 0, 1)); }
  /* every year: compare residence with occurrence */
  const oy = smooth(p * 2 - .8), hw = Math.max(2, c.step / 2 - .5), rise = clamp(g.a * 1.7, 0, 1), lift = smooth(g.a * 2.4 - 1.4), sizeOf = (y) => (y === st.year ? 22 : 13), v9 = (k, y) => g[`s_${k}_${y}`]; show(P.years, oy); show(P.tags, smooth(p * 6 - 5) * smooth(g.a * 4 - 3));
  at(P.at, { x: cx - hw - 3, width: hw * 2 + 6, y: c.base - c.high, height: c.high }); show(P.at, oy * .13);
  if (oy <= .01) for (const e of columnsOf) { e.n.textContent = ""; e.soon.textContent = ""; } // nothing unseen is left to be read
  else for (const e of columnsOf) {
    const y = e.y, x = xs(c, y), home = v9("vital", y) ?? v9("cdc", y), hk = v9("vital", y) != null ? "vital" : "cdc", city = v9("drugs", y), cdc = v9("cdc", y), st9 = v9("state", y), now9 = y === st.year, yh = home == null ? c.base : c.base + (Y(home) - c.base) * rise, box = { x: x - hw, width: hw * 2 }, strong = (k) => k === k0 || over === k;
    // Keep both series on the same zero line.
    const paired = city != null && v9("vital", y) != null;
    const width = paired ? Math.max(1, hw - 1) : box.width;
    at(e.body, { x: box.x, width, y: yh, height: Math.max(0, c.base - yh) });
    e.body.style.fill = early(hk, y) ? "url(#h-home)" : "";
    show(e.body, home == null ? 0 : now9 ? 1 : .84);
    const yc = city == null ? c.base : c.base + (Y(city) - c.base) * rise;
    at(e.more, { x: paired ? x + 1 : box.x, width, y: yc, height: Math.max(0, c.base - yc) });
    show(e.more, city == null ? 0 : now9 ? 1 : .84);
    show(e.core, 0);
    if (st9 != null) at(e.tube, { x: x - hw + 1, width: hw * 2 - 2, y: Y(st9) - 4.5 }); e.tube.style.strokeWidth = strong("state") ? 2.4 : 1.3; e.tube.style.strokeDasharray = early("state", y) ? "3 2.5" : ""; show(e.tube, st9 == null ? 0 : lift);
    const cp = L.snug ? 3.5 : 5, capped = cdc != null && hk !== "cdc", d = capped ? `M${x - hw + 1.5} ${Y(cdc) - cp}v${cp * 2}m0-${cp}h${hw * 2 - 3}m0-${cp}v${cp * 2}` : ""; e.cap.setAttribute("d", d); e.under.setAttribute("d", d); e.cap.style.strokeWidth = strong("cdc") ? 3 : 1.7; show(e.cap, capped ? lift : 0); show(e.under, capped ? lift : 0);
    const r1 = get("cause", y), other = r1 && get("vital", y) && r1.n !== get("vital", y).n; e.first.setAttribute("d", other ? `M${x - hw + 2} ${Y(r1.n) + 1}h${hw * 2 - 4}` : ""); show(e.first, other && rise === 1 ? 1 : 0);
    // A difference belongs to the paired counts, never inside one series.
    e.n.textContent = "";
    const word = L.snug || y === ROLL ? "" : early("vital", y); e.soon.textContent = word; at(e.soon, { x: x - hw, y: Y(home ?? 0) - 8 }); show(e.soon, word && g.a > .99 ? 1 : 0);
  }
  for (const k of KEYS) { const b = ends9?.[k]; show(rows[k].tag, b ? 1 : 0); show(rows[k].lead, b && b.far > 14 ? 1 : 0); rows[k].tag.classList.toggle("is-on", over === k); if (b) at(rows[k].lead, { d: `M${b.ex} ${b.ey}L${b.nx} ${b.ny}`, "stroke-width": 1 }); }
  { const r = get("cdc", ROLL), o = r ? smooth(p * 6 - 5) * smooth(g.a * 4 - 3) : 0; if (r) P.twelve.setAttribute("transform", `translate(${Math.min(xs(c, ROLL), L.W - 40)} ${Y(v9("cdc", ROLL) ?? r.n) - 25})`); show(P.twelve, o); }
  /* what the space is, in words, with a line to the block of the year in view */
  { const v = apart(), o = v == null ? 0 : smooth(p * 6 - 5) * smooth(g.a * 5 - 4), hx1 = L.hero.x + L.hero.w + 12, hy = L.hero.y + (L.phone ? 14 : 25), yt = Y(Math.max(v9("drugs", st.year) ?? 0, v9("state", st.year) ?? 0)) - 6; show(P.gap, o); show(P.lead, o); P.than.textContent = o ? CITY_GAP : ""; if (!o) P.more.textContent = ""; else { P.more.textContent = `City · ${fmt.n(v)} net`; at(P.more, { x: L.hero.x, y: L.hero.y + (L.phone ? 20 : 34) }); at(P.than, { x: L.hero.x, y: L.hero.y + (L.phone ? 40 : 58) }); const short = cx > hx1 ? hx1 : null; at(P.lead, { d: short ? `M${L.hero.x + L.hero.big + 12} ${hy}H${cx}V${yt}` : `M${cx} ${L.hero.y + (L.phone ? 46 : 66)}V${yt}` }); } }
  { const v = over && overYear != null ? get(over, overYear) : null; if (v && p > .99) { const px9 = xs(c, overYear); P.point.textContent = fmt.n(v.n); at(P.point, { x: clamp(px9, 24, L.W - 24), y: Y(v.n) - 9 }); } show(P.point, v && p > .99 ? 1 : 0); }
  /* the period, and the point that holds it */
  const hx2 = held == null ? cx : c.x0 + held * c.step, by = c.base + 6, wideNow = st.year === ROLL, half2 = wideNow ? 48 : 20, tx = clamp(hx2, half2, L.W - half2 - 12);
  P.tip.setAttribute("d", `M${hx2} ${by}l8 8v8h-16v-8Z`); nowWord.setAttribute("transform", `translate(${tx} ${by + 34})`);
  for (const { y, t, half: w } of yearWords) { const x = Math.min(xs(c, y), L.W - w - 4); t.setAttribute("transform", `translate(${x} ${by + 33})`); show(t, (y !== ROLL && c.step < 36 && (y % 5 || (L.phone && y % 10))) || (y === 2025 && c.step * 2.7 < 64) || Math.abs(x - tx) < half2 + w + (c.step < 40 ? 6 : 0) ? 0 : 1); }
  const wideTo = xs(c, ROLL) + 12; at(P.name, { x: L.rx, y: lid + 18 }); show(P.name, off); show(P.lid, off); edge.style.display = all() && p === 1 ? "none" : ""; const nd = p > .5 ? 7 : -7; P.lid.setAttribute("d", `M${L.rx} ${lid}H${wideTo}M${wideTo - 12} ${lid}l6 ${nd}l6 ${-nd}Z`); Object.assign(edge.style, { transform: `translate(${L.rx}px, ${lid - 14}px)`, width: `${wideTo - L.rx}px` });
  Object.assign(slider.style, { left: `${hx2}px`, top: `${c.base}px` }); Object.assign(hold.style, { left: `${c.x0 - c.step / 2}px`, width: `${xs(c, ROLL) + 24 - c.x0 + c.step / 2}px`, top: `${c.base - c.high - 4}px`, height: `${c.high + 52}px` });
}

/* ---------- the words ---------- */
const act = (text, run) => h("button", { type: "button", class: "ev-act", onclick: run }, text);
/** The present count in one line, by whose deaths it is. */
function sentence(k, y, c = st.county) {
  const r = get(k, y, c), n = fmt.n(r.n), of = placeName(c), t = inYear(y); // built from the counts, with what each office says it counts
  return { cdc: () => say`${n} ${of} residents died of drug overdoses ${t}, wherever they died.`, vital: () => say`${n} ${of} residents died of accidental overdoses ${t}.`, drugs: () => say`${n} people died of drug overdoses in ${of} ${t}, residents or not.`, state: () => say`Pennsylvania estimates that ${n} people died of drug overdoses in ${of} ${t}, regardless of where they lived.` }[k]();
}
/** Where the deaths left over by the districts can be: in none, or in one that is withheld. */
const left = (y) => { const w = withheld(y); return w.length ? `In no district, or withheld in ${w.length > 1 ? `${w.length} districts` : w[0]}` : "In no district"; };
/** The figures over the strokes: the deaths with their causes, and beside them the rate, or what the districts leave over. */
function figures(k, y, c = st.county) {
  const o = OFFICES[k], r = get(k, y, c), fig = (note, n, unit, ...more) => h("p", { class: "fig", "data-ink": o.ink }, h("span", { class: "of" }, note ? h("small", {}, `${note} `) : null, h("b", {}, n), ` ${unit}`), h("span", {}, ...more));
  return [fig(early(k, y), fmt.n(r.n), "deaths", o.figure, k === "vital" ? h("button", { type: "button", class: "ev-act", id: "districts", onclick: () => { state.set({ list: "1" }); syncList(); list.choose(inList()); } }, `${fmt.n(placed(y))} in ${given(y)} districts`) : null),
    k === "cdc" ? fig("", r.rate.toFixed(1), "per 100,000", "Residents, not adjusted for age") : k === "vital" ? fig("", fmt.n(rest(y)), "of them", paler(), left(y)) : null].filter(Boolean);
}
/** What an office counts, with the periods it marks as not final. */
const same = () => { const ys = yearsOf("vital", CITY).filter((y) => get("cause", y, CITY)), off = ys.filter((y) => get("vital", y, CITY).n !== get("cause", y, CITY).n); return ys.length ? `The City gives the same record again in its Health of the City report: equal in ${ys.length - off.length} of the ${ys.length} years both cover${off.map((y) => `, and ${fmt.n(get("cause", y, CITY).n)}, ${EARLY.cause[y] ?? "not marked"}, for ${y}`).join("")}. That report does not state which causes it includes.` : ""; };
const notes = (k) => [OFFICES[k].about, k === "vital" ? same() : "", OFFICES[k].marked].filter(Boolean).join(" ");
/** The City's own line repeats the department's name; it is given once here. */
const cited = (k) => OFFICES[k].cited ?? src(k).citation;
/** The sentence to cite, for the count, place and period in view. */
const citation = () => { const k = st.office, r = get(k), o = OFFICES[k], y = st.year, one = k === "vital" ? get("cause", y) : null, w = k === "vital" && r ? withheld(y) : [], where = placeName(st.county); if (!r) return `${o.name}, ${where}, ${exact(st.year)}: not reported. ${cited(k)} ${src(k).source_url} Copy of the data: December 24, 2026.`;
  return [sentence(k, st.year).text, k === "cdc" && r.rate ? `That is ${r.rate.toFixed(1)} per 100,000 residents, not adjusted for age; population year not given.` : "", k === "state" ? `${o.causes}.${early(k) ? ` ${o.marked}` : ""}` : k === "drugs" ? `${o.causes}, from ${o.from}.` : k === "vital" ? `By planning district the City gives ${fmt.n(placed(y))} of them, in ${given(y)} districts; the other ${fmt.n(rest(y))} are in no district${w.length ? ` or in ${w.join(", ")}, withheld with fewer than 10 deaths${w.length > 1 ? " each" : ""}` : ""}.` : `${o.causes}.`, one && r && one.n !== r.n ? `The City’s Health of the City report gave ${fmt.n(one.n)}, ${EARLY.cause[y] ?? "not marked"}.` : "", `${o.name}, ${exact(st.year)}${early(k) ? `, ${early(k)}` : ""}.`, cited(k), src(k).source_url, "Copy of the data: December 24, 2026."].filter(Boolean).join(" "); };
function words() {
  const difference = apart(), other = get("cdc");
  const reading = document.getElementById("reading");
  reading.replaceChildren();
  if (st.office === "state" && get("state")) reading.append(
    h("b", {}, sentence("state", st.year).text),
    h("p", {}, "The estimate includes accidental deaths, deaths of undetermined intent and some homicides.", early("state") ? ` ${OFFICES.state.marked}` : ""));
  if (difference != null) reading.append(
    h("b", {}, `${yearName(st.year)} · City counts only · Accidental overdose deaths in Philadelphia minus deaths of Philadelphia residents`),
    h("p", {}, `${said("drugs")} − ${said("vital")} = ${fmt.n(difference)} net. The groups overlap. Residents who died elsewhere also affect the difference.`),
    other ? h("p", {}, `CDC counted ${fmt.n(other.n)} resident deaths including undetermined intent.`) : "");
  const k0 = st.office, r0 = get(k0); place.textContent = placeName(st.county); when.textContent = yearName(st.year); document.title = `Overdose deaths in ${placeName(st.county)}, ${yearName(st.year)}`;
  for (const k of KEYS) {
    const n = rows[k], r = get(k); n.node.hidden = !shown().includes(k); if (n.node.hidden) continue; const one = k === "vital" && r ? get("cause") : null, other = one && one.n !== r.n;
    n.num.replaceChildren(...(r ? [early(k) ? h("small", {}, `${early(k)} `) : "", fmt.n(r.n)] : [h("small", {}, covers(k) ? "not reported" : "none here")])); n.what.textContent = r ? OFFICES[k].causes : cover(k); n.pre.textContent = !r ? "" : other ? `${fmt.n(one.n)} ${EARLY.cause[st.year] ?? ""}`.trim() : ""; n.node.toggleAttribute("data-none", !r); n.node.setAttribute("aria-pressed", k === k0);
  }
  for (const g of groups) g.node.hidden = !g.ks.some((k) => shown().includes(k));
  right.classList.toggle("is-low", all()); if (r0) { gone.replaceChildren(); more.hidden = all(); more.replaceChildren(...figures(k0, st.year)); }
  else { more.hidden = true; const here = covers(k0), y = here ? nearest(yearsOf(k0), st.year) : null, name = OFFICES[k0].name; gone.replaceChildren(here ? unavailable({ what: `${name}, ${placeName(st.county)}`, when: yearName(st.year), near: yearName(y), go: () => { put({ year: y }); slider.focus({ preventScroll: true }); } }) : unavailable({ what: name, when: placeName(st.county), near: "CDC count", go: () => { put({ office: "cdc" }); rows.cdc.node.focus({ preventScroll: true }); } })); }
  if (st.year === ROLL) two(nowWord, "June 2025", "to May 2026"); else nowWord.textContent = st.year;
  at(slider, { "aria-valuenow": st.year, "aria-valuetext": `${yearName(st.year)}, ${OFFICES[k0].name} ${said(k0)}${r0 ? `, ${OFFICES[k0].what()}, ${OFFICES[k0].causes}${early(k0) ? `, ${early(k0)}` : ""}` : ""}${difference == null ? "" : `. City counts only, ${fmt.n(difference)} more ${GAP}`}` }); tabs.forEach((b, i) => b.setAttribute("aria-pressed", String(all() === !i))); P.name.textContent = `${OFFICES[k0].name}, deaths in each year`; two(P.twelve, "CDC count", early("cdc", ROLL) || "");
  acts.changed(JSON.stringify(st) !== JSON.stringify(HOME)); app.classList.toggle("years", all());
}
const listRows = () => KEYS.flatMap((k) => yearsOf(k).flatMap((y) => { const one = k === "vital" ? get("cause", y) : null; return [{ id: `${k}|${y}`, k, ...get(k, y) }, ...(one && one.n !== get(k, y).n ? [{ ...one, id: `vital-first|${y}`, k, first: true }] : [])]; })), inList = () => (get(st.office) ? `${st.office}|${st.year}` : null);

/* ---------- the size of things ---------- */
const widthOf = (t, px, w = 600) => { pen.font = `${w} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };
let ends9 = null, listed = "";
function size() {
  W = app.clientWidth; const C = columns(W), view = innerHeight; app.classList.toggle("phone", C.phone); app.classList.toggle("slim", C.col < 380); app.classList.toggle("tight", C.rw < 520); app.style.setProperty("--k-margin", `${C.M}px`); app.style.setProperty("--axis", `${C.wide ? 44 : 38}px`);
  Object.assign(title.style, { left: `${C.M}px`, width: `${C.wide ? C.w - 230 : C.w}px` }); Object.assign(views.style, C.wide ? { right: `${C.M - 10}px`, left: "" } : { left: `${C.M - 10}px`, right: "" }); Object.assign(table.style, { left: `${C.M}px`, width: `${C.col}px` }); Object.assign(right.style, all() ? { left: `${C.M}px`, width: `${C.col}px` } : { left: `${C.rx}px`, width: `${C.rw}px` });
  table.style.rowGap = ""; // measured at its closest: the room found last time may be gone
  for (const g of groups) g.node.replaceChildren(g.node.firstChild, ...g.ks.map((k) => rows[k].node)); const rowNamed = C.wide && C.M >= 96, there = groups.filter((g) => !g.node.hidden); if (table.children.length !== there.length || there.some((g, i) => table.children[i] !== g.node)) table.replaceChildren(...there.map((g) => g.node));
  const then = st, was = when.textContent; when.textContent = yearName(st.year === ROLL ? ROLL : 2021); const head = title.offsetHeight + (C.phone ? 50 : 0); when.textContent = was;
  /* the tallest answer this place can give, so the drawing does not move with the choice */
  const probe = h("div", { class: "probe", style: { width: `${C.rw}px` } }); app.append(probe); let tallest = 40; for (const c of new Set([CITY, st.county])) for (const k of KEYS) for (const y of new Set([yearsOf(k, c).find((y) => k !== "vital" || withheld(y).length === 1) ?? null, covers(k, c) ? yearsOf(k, c).at(-1) : null])) if (y) { probe.replaceChildren(h("div", { class: "figs" }, figures(k, y, c))); tallest = Math.max(tallest, probe.offsetHeight); } probe.remove(); st = then;
  L = plan(C, view, { max: maxOf(st.county), most: Math.max(...PLACES.map(maxOf)), head, rows: table.offsetHeight, say: tallest, key: 0 });
  const spare = C.wide ? L.chart[0].base - 70 - L.top - table.offsetHeight : 0, n = table.children.length; table.style.rowGap = `${C.wide && n > 1 ? clamp(spare / (n - 1), 0, L.H > 850 ? 34 : 14) + 18 : 18}px`;
  app.style.height = `${L.H}px`; title.style.top = `${L.title}px`; table.style.top = `${L.rowsY}px`; L.rowNamed = rowNamed; pen.font = `600 ${L.phone ? 22 : 38}px "IBM Plex Sans"`; const big = pen.measureText("City · 141 net").width; L.hero = { x: C.phone ? L.M : L.chart[1].x0 + (C.snug ? -30 : 6), y: C.wide ? L.top - 6 : L.top + 6, big, w: Math.max(big, widthOf(CITY_GAP, L.phone ? 13 : 16)) }; right.style.top = `${all() ? L.rowsY + table.offsetHeight + 18 : L.sayY}px`; views.style.top = `${C.wide ? L.title - 4 : L.title + title.offsetHeight + 4}px`; const o = app.getBoundingClientRect().top;
  for (const k of KEYS) if (rows[k].node.isConnected && !rows[k].node.hidden) { const b = rows[k].num.getBoundingClientRect(); Object.assign(rows[k], { x: b.left - app.getBoundingClientRect().left, w: b.width, y: Math.round(b.top - o + 5) }); }
  const dpr = Math.min(3, devicePixelRatio || 1), cw = Math.round(L.W * dpr), ch = Math.round(L.H * dpr); if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; } canvas.style.height = `${L.H}px`; for (const v of [under, lines]) { v.setAttribute("viewBox", `0 0 ${L.W} ${L.H}`); v.style.height = `${L.H}px`; }
  const by = L.max > 1000 ? 500 : L.max > 220 ? 100 : 50, tops = []; for (let v = by; v < L.max * 1.1; v += by) tops.push(v); P.grid.replaceChildren(); const wideBy = by * Math.max(1, Math.ceil(24 / (by / (L.max * 1.1) * L.chart[0].high))); grid = tops.map((v) => { const t = { v, first: v % wideBy === 0 && v / (L.max * 1.1) * L.chart[0].high < L.chart[0].high - 12, g: s("g"), line: s("line", { stroke: "var(--viz-grid)" }), text: T({ class: "t1", "text-anchor": "end" }, fmt.n(v)) }; t.g.append(t.line, t.text); P.grid.append(t.g); return t; });
  /* the names: residents inside their body, the others beside their own marks */
  const c = L.chart[1], Y = (v) => c.base - v / (L.max * 1.1) * c.high, px = L.phone ? 13 : 16, lh = px * 1.25, hw = Math.max(2, c.step / 2 - .5), here = KEYS.filter((k) => covers(k)), body = covers("vital") ? "vital" : covers("cdc") ? "cdc" : "", cal = (k) => yearsOf(k).filter((y) => y <= YL);
  const blocks = YEARS.flatMap((y) => { const x = xs(c, y), out = [], v = get("vital", y) ?? get("cdc", y), d = get("drugs", y); if (v || (d && get("vital", y))) { const t = Y(Math.max(v.n, d && get("vital", y) ? d.n : 0)); for (let e = -hw; e <= hw; e += Math.max(4, hw / 3)) out.push([[x + e, t], [x + e, c.base]]); } for (const k of ["cdc", "state", "drugs"]) { const r = get(k, y); if (r) for (const e of [-4, 0, 4]) out.push([[x - hw, Y(r.n) + e], [x + hw, Y(r.n) + e]]); } const w = L.snug || y === ROLL ? "" : early("vital", y); if (w) { const t = Y(get("vital", y).n) - 14; out.push([[x - hw, t], [x - hw + widthOf(w, 13), t]]); } if (y === ROLL && get("cdc", y)) out.push([[x - 40, Y(get("cdc", y).n) - 30], [x + 40, Y(get("cdc", y).n) - 30]], [[x - 40, Y(get("cdc", y).n) - 14], [x + 40, Y(get("cdc", y).n) - 14]]); return out; });
  if (covers("drugs") && !C.snug) for (let i = 0; i < 9; i++) blocks.push([[L.hero.x, L.hero.y + i * 8], [L.hero.x + L.hero.w + 12, L.hero.y + i * 8]]);
  const sub = { drugs: ["Died in the city,", "residents or not"], cdc: ["Residents"], state: ["Died in", "the county"] }, ends = here.filter((k) => k !== body).map((k) => { const ys = cal(k), y = k === "drugs" ? (L.snug ? 2016 : ys[0]) : ys.at(-1), one = sub[k].join(" "), note = k !== "drugs" && early(k, y) ? [`${y} ${early(k, y)}`] : [], forms = [[OFFICES[k].name, one, ...note], ...(sub[k].length > 1 ? [[OFFICES[k].name, ...sub[k], ...note]] : [])].map((l) => ({ lines: l, w: Math.max(widthOf(l[0], px), ...l.slice(1).map((t) => widthOf(t, 13, 400))), h: lh + 17 * (l.length - 1) })); return { k, x: xs(c, y) + (k !== "drugs" ? hw : L.snug ? -hw : 0), y: Y(get(k, y).n), forms }; }).sort((a, b) => a.y - b.y);
  ends9 = endNames(ends, blocks, { x: c.x0, y: C.phone ? L.top + 50 : C.snug ? L.top + 64 : L.top - 6, w: L.W - 8 - c.x0 - (L.wide ? L.M * .3 : 0), h: c.base - L.top }); const tag = (k, lines, x, y, anchor) => { rows[k].tag.replaceChildren(...lines.map((t, i) => s("tspan", { x, y: y + (i ? lh + 17 * (i - 1) + 13 : lh * .82), class: i ? "is-sub" : "", style: `font-size:${i ? 13 : px}px` }, t))); rows[k].tag.setAttribute("text-anchor", anchor); rows[k].tag.classList.toggle("is-in", k === body); };
  for (const k of KEYS) rows[k].tag.replaceChildren(); for (const e of ends) { const b = ends9[e.k]; if (!b) continue; b.ex = e.x; b.ey = e.y; const back = b.x + b.w / 2 < e.x && e.k !== "drugs"; tag(e.k, b.lines, back ? b.x + b.w : b.x, b.y, back ? "end" : "start"); }
  if (body) { const ys = cal(body), least = Math.min(...ys.map((y) => get(body, y).n)), x = xs(c, ys[0]) - hw + 10, room = c.base - Y(least), y = c.base - Math.min(room - 6, L.phone ? 62 : 84); ends9[body] = { x, y, w: widthOf(OFFICES[body].what(), 13), h: lh + 17, far: 0, nx: x, ny: y, ex: x, ey: y }; const w9 = xs(c, ys.at(-1)) + hw - x - 6; tag(body, [OFFICES[body].name, w9 > widthOf(OFFICES[body].what(), 13, 400) ? OFFICES[body].what() : "Residents"], x, y, "start"); }
}
let quickly = false;
function update(v, changed) {
  const before = st, next = clean(v, changed && changed.includes("year") && !changed.includes("window"));
  if (v.window !== windowOf(next.year) || v.year !== next.year) { state.set({ year: next.year, window: windowOf(next.year) }, { replace: true }); return; }
  if (JSON.stringify(before) === JSON.stringify(next)) { if (!changed) syncList(); return; }
  st = next; if (sheetOpen()) closeSheet(); words(); const place9 = before.county !== st.county, moved = place9 || before.view !== st.view || !get(st.office) || !get(before.office, before.year) || !covers(before.office) || !covers(st.office); const p = now.P; if (moved || before.year === ROLL || st.year === ROLL) size(); now.P = p; over = "";
  if (place9 || listed !== st.county) { list.set({ rows: listRows() }); listed = st.county; } list.choose(inList()); syncList();
  travel(quickly ? 0 : place9 || before.office !== st.office ? 860 : 560, place9 || before.office !== st.office);
}
const syncList = () => { const want = state.value.list === "1"; if (want !== list.isOpen) { if (want) list.open(acts.list, { quiet: true }); else list.close(); } };

/* ---------- choosing a place ---------- */
let on = 0;
const mark = (i) => { on = (i + PLACES.length) % PLACES.length; [...places.children].slice(1, -1).forEach((n, j) => n.classList.toggle("k-at", j === on)); places.setAttribute("aria-activedescendant", places.children[on + 1].id); };
const choose = (c) => { closeSheet(true); if (c !== st.county) put({ county: c }); };
place.onclick = () => {
  const y = PLACES.some((c) => get("cdc", st.year, c)) ? st.year : nearest(YEARS.filter((y) => get("cdc", y, CITY)), st.year), others = (c) => { const city = ["vital", "drugs"].filter((k) => covers(k, c)).length; return [covers("state", c) ? "State" : null, city ? `${city} City` : null].filter(Boolean).join(", ") || "none"; };
  places.replaceChildren(h("li", { class: "heads", role: "presentation" }, h("span", {}, `CDC count, ${yearName(y)}`), h("span", {}, "Deaths"), h("span", {}, "Per 100,000 residents"), h("span", {}, "Other counts")), ...PLACES.map((c, i) => { const r = get("cdc", y, c); return h("li", { id: `p${c}`, class: "k-row", role: "option", "aria-selected": String(c === st.county), onclick: () => choose(c), onpointermove: () => on !== i && mark(i), "aria-label": `${placeName(c)}, CDC count ${fmt.n(r.n)}, ${r.rate.toFixed(1)} per 100,000 residents, other counts: ${others(c)}` }, h("span", {}, placeName(c)), h("span", {}, fmt.n(r.n)), h("span", {}, r.rate.toFixed(1)), h("span", {}, others(c))); }));
  places.append(h("li", { class: "foot", role: "presentation" }, "Rates are not adjusted for age. The CDC does not give the population year."));
  openSheet(place, places, { keys: false, focus: places }); mark(PLACES.indexOf(st.county));
};
places.onkeydown = (e) => { const k = e.key; if (k === "ArrowDown") mark(on + 1); else if (k === "ArrowUp") mark(on - 1); else if (k === "Home") mark(0); else if (k === "End") mark(PLACES.length - 1); else if (k === "Enter" || k === " ") choose(PLACES[on]); else if (k === "Tab") return void closeSheet(true); else if (/^[a-z]$/i.test(k)) { for (let i = 1; i <= PLACES.length; i++) { const j = (on + i) % PLACES.length; if (placeName(PLACES[j]).toLowerCase().startsWith(k.toLowerCase())) { mark(j); break; } } } else return; e.preventDefault(); };

/* ---------- moving through the periods, and pulling them up ---------- */
slider.onkeydown = (e) => {
  const i = YEARS.indexOf(st.year), to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, PageUp: i + 5, PageDown: i - 5, Home: 0, End: YEARS.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault();
  const y = YEARS[clamp(to, 0, YEARS.length - 1)]; if (y === st.year) return; quickly = e.repeat; put({ year: y }, { replace: e.repeat }); quickly = false;
};
/** The count, and its year, whose mark is nearest a point in the picture of all years; or the count alone, at its name. */
function lineAt(e, reach) {
  if (!all() || now.P < 1) return null; const b = app.getBoundingClientRect(), c = L.chart[1], px = e.clientX - b.left, y = e.clientY - b.top, Y = (v) => c.base - v / now.top * c.high; let best = null, least = reach;
  for (const k in ends9) { const n = ends9[k]; if (px > n.x - 6 && px < n.x + n.w + 6 && y > n.y - 4 && y < n.y + n.h + 4) return { k, y: null }; }
  const at9 = YEARS.find((a) => Math.abs(xs(c, a) - px) <= c.step / 2); if (at9 === undefined) return null;
  for (const k of KEYS) { const r = get(k, at9); if (!r) continue; const d = Math.abs(Y(r.n) - y); if (d < least - .01) { least = d; best = { k, y: at9 }; } }
  return best;
}
hold.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" || e.buttons) return; const f = lineAt(e, 9); hold.style.cursor = f ? "pointer" : ""; look(f?.k ?? "", f?.y ?? null); }); hold.addEventListener("pointerleave", () => look(""));
function grab(node, only) {
  node.addEventListener("pointerdown", (e) => {
    if (e.button) return; const x0 = e.clientX, y0 = e.clientY, c = L.chart[0], left = app.getBoundingClientRect().left, p0 = all() ? 1 : 0; let way = only ?? null, pushed = false, speed = 0, lastY = y0, lastT = e.timeStamp, later = 0;
    node.setPointerCapture(e.pointerId); e.preventDefault(); if (node !== slider) slider.focus({ preventScroll: true, focusVisible: false });
    const again = () => { cancelAnimationFrame(later); later = requestAnimationFrame(() => draw()); };
    const toYear = (v, drag) => { const u = clamp((v.clientX - left - c.x0) / c.step, 0, along(ROLL)); held = drag ? u : null; const y = YEARS.reduce((a, b) => (Math.abs(along(b) - u) < Math.abs(along(a) - u) ? b : a)); if (y !== st.year) { quickly = drag; put({ year: y }, { replace: pushed }); quickly = false; pushed = true; } else again(); };
    const move = (v) => {
      const dx = v.clientX - x0, dy = v.clientY - y0; if (!way && Math.hypot(dx, dy) > 6) way = Math.abs(dy) > Math.abs(dx) * 1.2 ? "pull" : "year"; if (way === "year") toYear(v, true);
      if (way === "pull" && Math.abs(dy) > 4) { if (!pushed) { cancelAnimationFrame(raf); now = { ...aim, P: now.P }; crowd.u = 1; leaving = null; soft = 0; pushed = true; } if (v.timeStamp > lastT) speed = (v.clientY - lastY) / (v.timeStamp - lastT); lastY = v.clientY; lastT = v.timeStamp; now.P = clamp(p0 - dy / (L.lid[0] - L.lid[1]), 0, 1); again(); }
    };
    const end = (v) => {
      for (const t of ["pointermove", "pointerup", "pointercancel"]) node.removeEventListener(t, t === "pointermove" ? move : end); cancelAnimationFrame(later);
      if (way === "pull" && pushed) { const up = Math.abs(speed) > .4 ? speed < 0 : now.P > (p0 ? .75 : .25), view = up ? "" : "tally"; if (view !== st.view) put({ view }); else travel(320); return; }
      if (!way && v.type === "pointerup") { if (node === edge) return put({ view: "" }); if (node === hold) { const f = lineAt(v, v.pointerType === "mouse" ? 9 : 14); if (f && (f.k !== st.office || (f.y ?? st.year) !== st.year)) { look(""); return put({ office: f.k, ...(f.y ? { year: f.y } : {}) }); } return toYear(v, false); } }
      if (held != null) { held = null; travel(200); }
    };
    node.addEventListener("pointermove", move); node.addEventListener("pointerup", end); node.addEventListener("pointercancel", end);
  });
}
grab(hold); grab(slider, "year"); grab(edge, "pull");

/* ---------- the corner ---------- */
function save() {
  const here = shown().filter((k) => covers(k)), ys = here.flatMap((k) => yearsOf(k)), a = Math.min(...ys), z = Math.max(...ys);
  download({ file: `overdose-deaths-${placeName(st.county).toLowerCase().replaceAll(" ", "-")}`, what: `Drug overdose deaths, ${placeName(st.county)}, as counted by ${here.length === 1 ? "one office" : `${here.length} official counts that must not be added together`}`, choices: { Place: placeName(st.county), Count: OFFICES[st.office].name, Period: exact(st.year) }, shown: list.says, dates: `${dates(a)[0]} to ${dates(z)[1]}`, address: location.href,
    definitions: [...here.map((k) => `${OFFICES[k].name}: ${notes(k)}`), "Counts by different offices overlap: they must not be added, and the distance between them is not a margin of error.", ...(covers("drugs") ? [`More by place of death than by residence: ${APART}`] : [])], source: here.map((k) => `${OFFICES[k].name}: ${cited(k)} ${src(k).source_url} Definitions: ${OFFICES[k].notes}`),
    columns: [{ id: "chosen", head: "Chosen on the page", value: (r) => (r.id === inList() ? "yes" : "no") }, { id: "place", head: "Place", value: () => placeName(st.county) }, COLS[0], { id: "from", head: "First day", unit: "date", value: (r) => dates(r.y)[0] }, { id: "to", head: "Last day", unit: "date", value: (r) => dates(r.y)[1] }, { id: "calendar", head: "Calendar year", value: (r) => (r.y === ROLL ? "no, twelve months across two years" : "yes") }, ...COLS.slice(2), { id: "causes", head: "Causes", value: causes }, { id: "records", head: "Records counted", value: (r) => OFFICES[r.k].records ?? OFFICES[r.k].from?.replace(/^the /, "") ?? gap("unreported", "not stated") }, { id: "population", head: "Population year of the rate", value: (r) => (r.rate == null ? NA : gap("unreported", "not given by the CDC")) }, { id: "placed", head: "Deaths given by planning district", unit: ["death", "deaths"], value: (r) => (whole(r) ? placed(r.y) : NA) }, { id: "rest", head: "Deaths in no district, or withheld", unit: ["death", "deaths"], value: (r) => (whole(r) ? rest(r.y) : NA) }, { id: "held", head: "Districts withheld, fewer than 10 deaths", value: (r) => (whole(r) ? withheld(r.y).join("; ") || "none" : NA) }, { id: "gap", head: "More by place of death than by residence", unit: ["death", "deaths"], value: (r) => (r.first || !["drugs", "vital"].includes(r.k) ? NA : apart(r.y) ?? NA) }, { id: "url", head: "Original data", value: urlOf }], rows: list.rows });
}
function source() {
  const here = shown().filter((k) => covers(k)), one = (k, ...rest) => [h("b", {}, `${OFFICES[k].name}: `), ...rest];
  return { cite: citation(), from: [...here].sort((a, b) => (b === st.office) - (a === st.office)).map((k) => one(k, link(OFFICES[k].by, src(k).source_url), `, ${runs(k)}${get(k, ROLL) ? ", and June 2025 to May 2026" : ""}. `, link(k === "state" ? "Technical notes, pp. 1 and 3" : "Definitions", OFFICES[k].notes), ...(k === "vital" ? [". Given again in ", link("Health of the City", src("report").source_url)] : []))), counted: [...here.map((k) => one(k, notes(k))), ...(covers("drugs") ? [[h("b", {}, `More ${GAP}: `), APART]] : [])],
    credit: `${here.includes("state") ? "State: Pennsylvania Department of Health via Open Data Pennsylvania; the Commonwealth does not endorse analyses of these data. " : ""}CDC: National Center for Injury Prevention and Control, free from data.cdc.gov; use here does not imply CDC, ATSDR, HHS or U.S. government endorsement.${here.includes("vital") ? " City: City of Philadelphia via OpenDataPhilly, under the City of Philadelphia License. The City reserves all rights in the data, provides it as is, and is not responsible for this use. The Pennsylvania Department of Health supplied the City’s death records and disclaims responsibility for any analyses, interpretations or conclusions." : ""}` };
}

/* ---------- opening ---------- */
try {
  const [found, src2, parts2] = await Promise.all([q("counts"), q("sources"), q("parts"), ...["400", "600"].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`))]);
  sources = src2; parts = parts2; data = new Map(found.map((r) => [`${r.office}|${r.c}|${r.y}`, r])); colors(); st = clean(state.value); mend(state, (v) => ({ ...clean(v), window: windowOf(clean(v).year) })); words(); size(); list.set({ rows: listRows(), chosen: inList() }); listed = st.county; state.subscribe(update);
  list.onopen = (is) => { if ((state.value.list === "1") !== is) state.set({ list: is ? "1" : "" }, { replace: true }); }; syncList();
  let seen = false; try { seen = sessionStorage.getItem("overdose-counts") === "1"; sessionStorage.setItem("overdose-counts", "1"); } catch {}
  travel(0); if (!still.matches && !embedded && !seen && all()) { now = { ...now, a: 0 }; travel(1300); } // once: both series rise together
  const recolor = () => { colors(); draw(); }; matchMedia("(prefers-color-scheme: dark)").addEventListener("change", recolor); new MutationObserver(recolor).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  const again = () => { size(); travel(0); }; new ResizeObserver(() => { if (app.clientWidth !== W) again(); }).observe(app); addEventListener("resize", again);
  ready();
} catch (e) { fail(e); }
