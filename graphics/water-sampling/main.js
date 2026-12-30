import { h, s, COUNTIES, createState, ready, fail, announce } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, download, copyId, SNAPSHOT } from "../shared/evidence.js";
import * as D from "./data.js";
import { sea, hollows } from "./sea.js";

const $ = (id) => document.getElementById(id), stage = $("stage");
const state = createState({ test: "bacteria", a: "schuylkill-river", b: "brandywine-creek", year: 0, view: "years", day: "", only: "", list: false, sort: "", find: "" });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`, clamp = (x, a, b) => Math.max(a, Math.min(b, x));
let draw, table, acts, rows = [], now = null;

/* ---------- what the state means ---------- */
const recs = (v) => [D.record(v.a, v.test), D.record(v.b, v.test)];
const dayIn = (v) => { const [k, t] = v.day.split("."); if (!t) return null; const side = k === "b" ? 1 : 0, d = D.fromIso(t); return recs(v)[side].days.includes(d) ? { side, d } : null; };
function reach(v) { const first = Math.min(...recs(v).flatMap((r) => [r.first === null ? 9999 : D.yearOf(r.first), ...r.vague])), to = D.yearOf(D.END); return [Math.min(first, to - 7), to]; }
const groups = new Map();   // side.day -> samples
const placeCount = (side, d) => { const g = groups.get(`${"ab"[side]}.${d}`); return g ? new Set(g.map((r) => (r.lat === null ? r.loc : `${r.lat},${r.lon}`))).size : null; };

/** The fewest and most places on one sampling day, once the samples are here. */
const spread = (i) => { const n = rows.filter((x) => x.side === "ab"[i] && x.d !== null).map((x) => x.places); return n.length ? [Math.min(...n), Math.max(...n)] : null; };
const perDay = (i) => { const p = spread(i); return p && (p[0] === p[1] ? `${plural(p[0], "place")} a day` : `${p[0]} to ${p[1]} places a day`); };
/** The year drawn wide, once the reader has opened one. Until then every year is as wide as the next. */
const yearOn = (v) => { const [from, to] = reach(v); return v.year ? clamp(v.year, from, to) : 0; };
/** A creek whose branches the file keeps under their own names. */
const forked = (r) => D.waters.some((w) => w.name !== r.w.name && w.name.endsWith(` Branch ${r.w.name}`));
const COUNTY = "Philadelphia, Bucks, Chester, Delaware and Montgomery counties";

/* ---------- drawing ---------- */
function geometry() {
  const W = stage.clientWidth, H = innerHeight, phone = W < 700, m = phone ? 20 : clamp(W * .066, 40, 104), col = phone ? 28 : clamp(W * .19, 222, 256);
  stage.dataset.size = phone ? "phone" : W < 1120 ? "mid" : "wide"; stage.style.setProperty("--m", `${m}px`); stage.style.setProperty("--col", `${col - 44}px`);
  const edge = W - m - $("views").offsetWidth - 16; for (const id of ["title", "unit"]) $(id).style.maxWidth = phone ? "" : `${edge - m}px`; $("views").style.top = phone ? `${$("head").offsetTop + $("head").offsetHeight + 8}px` : ""; const low = H < 720, top = Math.max($("head").offsetTop + $("head").offsetHeight, $("views").offsetTop + $("views").offsetHeight) + (phone ? 12 : low ? 2 : 22), sideH = phone ? Math.max($("side-a").offsetHeight, $("side-b").offsetHeight) + 2 : 0, axis = phone && !yearOn(state.value) && state.value.view !== "months" ? 34 : 50, foot = phone ? 62 : low ? 48 : 62, x = m + col, w = W - m - x, years = reach(state.value), narrow = (w - (yearOn(state.value) ? clamp(w * .28, 0, 330) : 0)) / (years[1] - years[0]), months = state.value.view === "months";
  // Both waters share one scale for time without a sample, so each has only the depth its own longest needs.
  const R = recs(state.value), long = R.map((r) => (r.longest ? r.longest.b - r.longest.a : 0)), most = Math.max(1, ...long), share = months ? [0, 0] : long.map((d) => d / most), head = months ? 24 : phone || narrow < 21 ? 50 : 38, across = (most / 365.25) * ((w - (yearOn(state.value) ? 200 : 0)) / (years[1] - years[0] + 1));
  const under = R.map((r, i) => (months ? 50 : !share[i] ? 32 : share[i] * across > 230 ? 16 : phone && share[i] * across > 150 ? 12 : hollows(r).length > 1 ? 74 : phone ? 66 : 54)), room = H - top - foot - axis - 2 * sideH - 2 * head - under[0] - under[1] - 6; let band = phone ? 30 : low ? 34 : 46, deep = 0;
  if (months) band = clamp(room / 2, phone ? 120 : 110, 260); else deep = clamp((room - 2 * band) / Math.max(1, share[0] + share[1]), phone ? 96 : 100, Math.max(100, Math.min(290, across * .52)));
  if (!months && !phone) band = clamp((room - deep * (share[0] + share[1])) / 2, band, 84);
  const tall = share.map((q, i) => head + band + deep * q + under[i]), t1 = top + sideH, axisY = t1 + tall[0], t2 = axisY + axis + sideH + 6, total = Math.max(t2 + tall[1] + foot, phone ? 0 : H);
  stage.style.height = `${total}px`; const sea = $("sea"); sea.setAttribute("viewBox", `0 0 ${W} ${total}`); sea.style.height = `${total}px`;
  const put = (id, y) => { $(id).style.top = `${y}px`; }, beside = (id, line) => put(id, line - (low ? 58 : 66)); if (phone) { put("side-a", top); put("side-b", axisY + axis + 6); } else { beside("side-a", t1 + head + (months ? band - 20 : band)); beside("side-b", t2 + head + (months ? band - 20 : band)); }
  return { x, w, band, deep, axis: axisY, phone, sides: [t1, t2].map((t, i) => ({ top: t, line: t + head + band, floor: t + tall[i] })) };
}
const testNow = (v) => D.testOf(v.test);
function render(v, changed) {
  const R = recs(v), [from, to] = reach(v), test = testNow(v), year = yearOn(v); if (!changed || ["a", "b", "test"].some((k) => changed.includes(k))) rows = [];
  $("title").replaceChildren("Days sampled for ", h("button", { type: "button", class: "k-word", id: "test", "aria-haspopup": "dialog", onclick: pickTest }, test.word));
  $("unit").textContent = `State records · ${from} to ${D.long(D.END).replaceAll(" ", "\u00a0")} · Sampling days only. Gaps mean no state ${test.word === "any test" ? "" : test.word + " "}sample recorded here.`;
  $("views").replaceChildren(...[["years", "Year by year"], ["months", "Months together"]].map(([id, t]) => h("button", { type: "button", "data-view": id, "aria-pressed": String(v.view === id), onclick: () => { state.set({ view: id }); $("views").querySelector(`[data-view=${id}]`).focus({ preventScroll: true }); } }, sketch(id, R), h("span", {}, t))));
  R.forEach((r, i) => side(i, r, v)); stage.classList.toggle("is-moving", !!changed && !changed.quick && changed.includes("view"));
  now = { recs: R, test: v.test, from, to, year, fold: v.view === "months", day: dayIn(v), only: v.only, places: placeCount };
  draw.set(now, geometry(), { quick: !changed || changed.quick || changed.includes("a") || changed.includes("b") || changed.includes("test") });
  acts.changed(!state.isDefault()); if (!changed || ["a", "b", "test"].some((k) => changed.includes(k))) loading = gather(); else { fillList(); }
  if (changed?.some?.((k) => ["a", "b", "test", "view"].includes(k))) announce(R.map((r) => `${r.w.full}: ${plural(r.days.length, "day")} sampled for ${test.word}, ${r.season} from May to September`).join(". "));
}
/** The two arrangements, drawn small: a level line with a hollow in it, and days stacked up from one. */
function sketch(id, R) {
  const W = 64, H = 26, y = id === "years" ? 9 : 24, top = Math.max(1, ...R[1].months), dots = id === "years" ? [4, 9, 13, 50, 54, 60].map((x) => [x, y]) : R[1].months.flatMap((c, m) => d3range(Math.ceil(c / top * 4)).map((k) => [3 + m * 5.27, y - 3 - k * 4.6]));
  return s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, "aria-hidden": "true" }, id === "years" ? s("path", { class: "v-pit", d: "M17 9A14.5 15 0 0 0 46 9Z" }) : null, s("path", { class: "v-line", d: `M0 ${y}H${W}` }), dots.map(([a, b]) => s("circle", { cx: a.toFixed(1), cy: b.toFixed(1), r: 2.1 })));
}
const d3range = (n) => Array.from({ length: n }, (_, i) => i);
function side(i, r, v) {
  const k = "ab"[i], open = (only) => () => show(only), on = (only) => String(v.list && v.only === only), n = r.days.length;
 const mark = (...x) => s("svg", { width: 14, height: 14, class: `is-${k} s-mark`, "aria-hidden": "true" }, x);
  const num = (id, only, count, words, big, sign) => h("button", { type: "button", id: `${id}-${k}`, class: big ? "s-days" : "s-more", disabled: !count, "aria-pressed": on(only), onclick: open(only) }, h("b", {}, count.toLocaleString("en-US")), " ", sign ?? null, words);
  const note = [r.w.part || r.w.counties.map((c) => COUNTIES[c]).filter(Boolean).join(", "), forked(r) ? "branches excluded" : ""].filter(Boolean).join(", ");
  $(`side-${k}`).replaceChildren(h("h2", {}, h("button", { type: "button", class: "k-word", id: `water-${k}`, "aria-haspopup": "dialog", onclick: () => pickWater(k) }, r.w.name), note ? h("span", { class: "s-part" }, note) : null),
    h("div", { class: "s-figs" }, num("days", k, n, n === 1 ? "sampling day" : "sampling days", true, mark(s("circle", { cx: 6, cy: 7, r: 4.6, class: "w-float" }))), num("season", `${k}:season`, r.season, "in swimming season", false, mark(s("rect", { x: 2, y: 0, width: 9, height: 14, class: "w-band" }))), n ? h("button", { type: "button", id: `places-${k}`, class: "s-more", "aria-label": `${perDay(i) ?? "Places a day"}, ${r.w.name}`, onclick: () => { show(k); table.set({ sort: ["places", "down"] }); state.set({ sort: "places.down" }, { replace: true }); } }, perDay(i) ?? "\u00a0") : null, r.vague.length ? num("vague", `${k}:vague`, r.vague.length, `${r.vague.length === 1 ? "year" : "years"} with a sample, day not given`, false, mark(s("rect", { x: 1, y: 4, width: 12, height: 7, class: "w-vague" }))) : null));
}

/* ---------- the list ---------- */
let turn = 0, loading = null;
async function gather() {
  const v = state.value, mine = ++turn, bit = testNow(v).bit; let sets;
  try { sets = await Promise.all([v.a, v.b].map((id) => D.samples(id))); } catch { if (mine === turn) table.set({ links: [h("button", { type: "button", class: "ev-act", onclick: () => { loading = gather(); } }, "The samples did not load. Try again")] }); return; }
  if (mine !== turn) return; table.set({ links: [] });
  groups.clear(); rows = [];
  sets.forEach((set, i) => {
    const r = recs(v)[i], vague = new Set(r.vague), by = new Map();
    for (const x of set) { const b = D.bitOf(x.category); if (!(b & bit)) continue; const d = D.dayOf(x.d), y = +x.d.slice(0, 4), key = x.d.endsWith("0101") && vague.has(y) && b === 32 ? `y${y}` : d; if (!by.has(key)) by.set(key, []); by.get(key).push({ ...x, loc: D.placeOf(x) }); }
    for (const [key, all] of by) { groups.set(`${"ab"[i]}.${key}`, all); const day = typeof key === "number" ? key : null; rows.push({ id: `${"ab"[i]}.${day === null ? key : D.isoOf(day)}`, side: "ab"[i], d: day, date: day === null ? key.slice(1) : D.isoOf(day), water: r.w.full, places: placeCount(i, key), samples: all.length, all }); }
  });
  fillList(true); draw.relabel(); [0, 1].forEach((i) => { const e = $(`places-${"ab"[i]}`), t = perDay(i); if (e && t) { e.textContent = t; e.setAttribute("aria-label", `${t}, ${recs(v)[i].w.name}`); } });
}
const SAYS = { season: "swimming season", vague: "day not given" };
function part(v) { if (!v.only) return { has: () => true, says: "" }; const [k, w] = v.only.split(":"), name = D.byId.get(v[k]).full, test = !w ? () => true : w === "season" ? (r) => r.d !== null && D.inSeason(r.d) : w === "vague" ? (r) => r.d === null : w[0] === "y" ? (r) => r.d !== null && D.yearOf(r.d) === +w.slice(1) : (r) => r.d !== null && D.monthOf(r.d) === w - 1; return { has: (r) => r.side === k && test(r), says: `${name}${w ? `, ${SAYS[w] ?? (w[0] === "y" ? w.slice(1) : D.MONTHS[w - 1])}` : ""}` }; }
function fillList(fresh) {
  const v = state.value, p = part(v), sort = /^(date|water|places|samples)\.(up|down)$/.test(v.sort) ? v.sort.split(".") : null;
  table.set({ rows: rows.filter(p.has), total: v.only ? rows.length : null, only: v.only ? { says: p.says, clear: () => state.set({ only: "" }) } : null, chosen: rows.some((r) => r.id === v.day) ? v.day : null, ...(fresh === true && sort ? { sort } : {}) });
}
function show(only) { state.set({ only, list: true }); if (!table.isOpen) table.open(acts.list); }

/* ---------- choosing ---------- */
const bars = (m, cls = "") => { const top = Math.max(1, ...m); return s("svg", { class: `m-bars ${cls}`, width: 60, height: 20, viewBox: "0 0 60 20", "aria-hidden": "true" }, m.map((n, i) => s("rect", { x: i * 5, width: 4, y: n ? 19 - n / top * 18 : 18.4, height: n ? n / top * 18 + 1 : .8, class: n ? "" : "is-none" }))); };
function pickTest() {
  const v = state.value, names = [v.a, v.b].map((id) => D.byId.get(id).name);
  openSheet($("test"), h("div", { class: "x-tests" }, h("div", { class: "x-head", "aria-hidden": "true" }, h("span", {}, ""), h("span", { class: "x-mon" }, h("i", {}, "Jan"), h("i", {}, "Dec")), h("span", { class: "is-a" }, names[0]), h("span", { class: "is-b" }, names[1])),
    D.TESTS.map((t) => ({ t, a: D.record(v.a, t.id), b: D.record(v.b, t.id) })).sort((p, q) => !(p.a.days.length + p.b.days.length + p.a.vague.length + p.b.vague.length) - !(q.a.days.length + q.b.days.length + q.a.vague.length + q.b.vague.length)).map(({ t, a, b }) => { const all = Array(12).fill(0); for (const r of [a, b]) r.months.forEach((n, i) => { all[i] += n; }); return h("button", { type: "button", class: "k-row", "data-test": t.id, "aria-pressed": String(v.test === t.id), "aria-label": `${t.name}: ${plural(a.days.length, "day")} ${names[0]}, ${b.days.length} ${names[1]}`, onclick: () => { closeSheet(true); state.set({ test: t.id, day: "", only: "" }); } }, h("span", {}, t.name), bars(all), h("b", { class: "is-a" }, String(a.days.length)), h("b", { class: "is-b" }, String(b.days.length))); })));
}
function pickWater(k) {
  const v = state.value, o = k === "a" ? "b" : "a", test = testNow(v), all = D.waters.map((w) => ({ w, r: D.record(w.id, v.test) })).sort((x, y) => y.r.days.length - x.r.days.length || (x.w.full < y.w.full ? -1 : 1)), box = h("div", { class: "x-list" });
  const line = find({ placeholder: "River, creek or lake", "aria-label": "Find a water", oninput: () => fill(line.input.value) });
  const fill = (t) => { const words = t.toLowerCase().split(/\s+/).filter(Boolean), hit = all.filter(({ w }) => words.every((x) => w.full.toLowerCase().includes(x))).sort((x, y) => (words.length ? Number(y.w.name.toLowerCase().startsWith(words[0])) - Number(x.w.name.toLowerCase().startsWith(words[0])) : 0)).slice(0, words.length ? 60 : 40);
    box.replaceChildren(...hit.map(({ w, r }) => h("button", { type: "button", class: `k-row is-${k}`, "data-water": w.id, "aria-pressed": String(v[k] === w.id), onclick: () => { closeSheet(true); state.set(v[o] === w.id ? { [k]: w.id, [o]: v[k], day: "", only: "" } : { [k]: w.id, day: "", only: "" }); } }, h("span", {}, w.name, w.part ? h("small", {}, w.part) : null), bars(r.months), h("b", {}, plural(r.days.length, "day")))), ...(hit.length ? [] : [h("p", { class: "x-none" }, "No water by that name")])); };
  fill(""); openSheet($(`water-${k}`), h("div", { class: `x-waters is-${k}`, "aria-label": `Days sampled for ${test.word}` }, line.el, box), { focus: line.input });
}

/* ---------- source, download ---------- */
const DATA = "https://gis.dep.pa.gov/depgisprd/rest/services/CleanWater/WQDS_WaterSamples/MapServer/1";
const stretch = (g) => `${g.sure ? "" : "at least "}${D.span(g.a, g.b)} (${g.sure ? (g.open ? `since ${D.long(g.a)}` : `${D.long(g.a)} to ${D.long(g.b)}`) : g.open ? `since ${D.yearOf(g.a)}` : `${D.yearOf(g.a)} to ${D.yearOf(g.b)}`})`;
const about = (r, t, i) => { const n = r.days.length, v = r.vague.length ? `${plural(r.vague.length, "year")} ${r.vague.length === 1 ? "has" : "have"} a sample with no day given` : ""; if (!n) return `${r.w.full} has no dated sample for ${t.word}${v ? `; ${v}` : ""}`; const p = perDay(i), G = [...r.gaps].sort((a, b) => a.a - b.a);
  return `${r.w.full}${forked(r) ? ", without its branches," : ""} had state samples for ${t.word} on ${plural(n, "day")} from ${D.long(r.first)} to ${D.long(r.last)}, ${r.season} of them in May to September${p ? `, at ${p}` : ""}; ${v ? `${v}; ` : ""}${G.length ? `state records show a gap of at least a year ${G.length === 1 ? "once" : G.length === 2 ? "twice" : `${G.length} times`}: ${G.map(stretch).join(G.length === 2 ? " and " : "; ")}` : "state records show no gap of a year or more"}`; };
const caveat = (v) => { const t = testNow(v), T = D.totals.filter((x) => D.bitOf(x.category) & t.bit), n = T.reduce((a, x) => a + x.n, 0), small = T.reduce((a, x) => a + x.small, 0); return `Of ${n.toLocaleString("en-US")} samples for ${t.word} in the file, ${small.toLocaleString("en-US")} are from unnamed streams, which are not counted under the river they flow into. Samples named only for a discharge, a well or a street are left out too. The timeline also excludes invalid dates.`; };
const source = () => { const v = state.value, t = testNow(v), R = recs(v); return {
  cite: `In ${COUNTY}, Pennsylvania: ${about(R[0], t, 0)}. ${about(R[1], t, 1)}. Days with a sample in the Pennsylvania Department of Environmental Protection’s Water Quality Data System, to ${D.long(D.END)}.`,
  from: [[link("Pennsylvania Water Quality Data System water samples", DATA), `, Department of Environmental Protection, loaded ${SNAPSHOT}`]],
  counted: [`${COUNTY}. A day counts once for a water, however many samples were taken. A gap means no state ${t.word} sample recorded here between those dates. Other agencies’ samples may be missing. The records show sampling dates and sites, not test results.`, caveat(v), [link("Swimming season", "https://www.pacodeandbulletin.gov/Display/pacode?file=/secure/pacode/data/025/chapter93/s93.7.html"), " is May 1 to September 30 in the state’s bacteria standard."]],
  marks: [{ mark: s("svg", { width: 14, height: 14, class: "is-a" }, s("circle", { cx: 7, cy: 7, r: 4.5, class: "w-float" })), text: "A day with a sample. Its area is the number of places sampled that day; in Months together every day is the same size" }, { mark: s("svg", { width: 14, height: 14, class: "is-a" }, s("path", { d: "M1 2A6 11 0 0 0 13 2Z", class: "w-pit" })), text: "Deeper curves show longer gaps in state records. Each water shows up to two of the longest gaps of a year or more. One that has not ended is cut off at its deepest. The others are counted in the sentence above" }, { mark: s("svg", { width: 14, height: 14, class: "is-a" }, s("rect", { x: 1, y: 3, width: 12, height: 8, class: "w-vague" })), text: "A year with a sample for which the state gives no day" }],
  credit: "Source: Pennsylvania Department of Environmental Protection. Not for commercial use or resale. Provided as is; the Commonwealth is held harmless for any use.",
}; };
/** The file waits for the samples: pressed early, it would otherwise hold no rows. */
async function save() {
  for (let was; was !== loading;) { was = loading; await was; }
  if (!rows.length && recs(state.value).some((r) => r.days.length || r.vague.length)) { announce("The samples did not load. Try again"); return; }
  const v = state.value, t = testNow(v), R = recs(v);
  download({ file: `water-sampling-days-${t.id}`, what: `Days sampled for ${t.word}`, choices: { Waters: R.map((r) => r.w.full).join(" and "), Shown: part(v).says || "both waters, every day" }, shown: table.says, dates: `To ${D.long(D.END)}`, definitions: [`Place: ${COUNTY}, Pennsylvania.`, `${about(R[0], t, 0)}.`, `${about(R[1], t, 1)}.`, "One row is one water on one day; what the samples found is not given.", caveat(v), "Where the state gives only a year, January 1 stands for a day that is not known."], source: ["Pennsylvania Department of Environmental Protection, Water Quality Data System", DATA],
    columns: [{ id: "date", head: "Date", value: (r) => r.date }, { id: "water", head: "Water", value: (r) => r.water }, { id: "places", head: "Places", value: (r) => r.places, means: "different positions sampled that day; different place names where the state’s position lies outside the sample’s county" }, { id: "samples", head: "Samples", value: (r) => r.samples }, { id: "season", head: "Swimming season", means: "May 1 to September 30", value: (r) => (r.d === null ? "not known" : D.inSeason(r.d) ? "yes" : "no") }, { id: "kinds", head: "Kinds", value: (r) => [...new Set(r.all.map((x) => D.kindName(x.category)))].join("; ") }, { id: "where", head: "Place names", value: (r) => [...new Set(r.all.map((x) => x.loc))].join("; ") }, { id: "ids", head: "Sample IDs", value: (r) => r.all.map((x) => x.id).join("; ") }], rows: table.rows });
}

/* ---------- start ---------- */
try {
  await Promise.all([D.load(), document.fonts.load('600 13px "IBM Plex Sans"').catch(() => []), document.fonts.load('400 13px "IBM Plex Sans"').catch(() => [])]);
  const parse = (id) => { const [k, t] = (id ?? "").split("."); return id && t[0] !== "y" ? { side: k === "b" ? 1 : 0, d: D.fromIso(t) } : null; };
  table = list({ name: "Sampling days", things: ["sampling day", "sampling days"], needs: 760, sort: ["date", "down"],
    columns: [{ id: "water", head: "Water", value: (r) => r.water }, { id: "date", head: "Date", unit: "date", value: (r) => r.date, show: (x, r) => (r.d === null ? `${x}, day not given` : D.nice(r.d)), width: 130, order: ["earliest first", "latest first"], always: true }, { id: "places", head: "Places", value: (r) => r.places }, { id: "samples", head: "Samples", value: (r) => r.samples }],
    mark: (r) => s("svg", { width: 16, height: 16, class: `is-${r.side}` }, r.d === null ? s("rect", { x: 1, y: 4, width: 14, height: 8, class: "w-vague" }) : s("circle", { cx: 8, cy: 8, r: 4.5, class: "w-float" })), search: (r) => r.all.map((x) => `${x.loc} ${x.id}`).join(" "),
    record: (r) => ({ facts: [], more: h("ul", { class: "x-samples" }, r.all.map((x) => h("li", {}, h("span", {}, x.id ? link(x.loc, D.recordUrl(x.id)) : x.loc), h("span", { class: "x-kind" }, `${D.kindName(x.category)}${D.opensTwo(x.id) ? ". The state’s page lists two samples under this ID" : ""}`), x.id ? copyId(x.id, "Sample") : null))) }),
    where: (id) => { const p = parse(id); return p ? draw.at(p.side, p.d) : null; },
    onchoose: (id) => { const p = parse(id); state.set({ day: id ?? "", ...(p ? { year: D.yearOf(p.d) } : {}) }); }, onpoint: (id) => draw.point(parse(id)),
    onorder: ([id, way]) => state.set({ sort: `${id}.${way}` === "date.down" ? "" : `${id}.${way}` }, { replace: true }), onsearch: (t) => state.set({ find: t }, { replace: true }) });
  table.onopen = (is) => { if (state.value.list !== is) state.set({ list: is, ...(is ? {} : { only: "" }) }, { replace: true }); };
  acts = corner({ reset: () => state.reset(), source, download: save, list: table }); stage.append(acts.el);
  const key = (side, d) => `${"ab"[side]}.${D.isoOf(d)}`;
  draw = sea($("sea"), {
    year: (y, held) => { const to = !held && y === state.value.year ? 0 : y; state.set({ year: to, day: "" }, { replace: !!held }); }, day: (i, d, held) => { state.set({ day: state.value.day === key(i, d) && !held ? "" : key(i, d), year: D.yearOf(d), ...(state.value.only && !part(state.value).has({ side: "ab"[i], d }) ? { only: "" } : {}) }, { replace: !!held }); announce(`${D.byId.get(state.value["ab"[i]]).full}, ${D.long(d)}`); },
    tally: (i, y) => show(`${"ab"[i]}:y${y}`), month: (i, k) => show(`${"ab"[i]}:${k + 1}`), point: (v) => { if (table.isOpen) table.point(v ? key(v.side, v.d) : null); }, open: () => { if (!table.isOpen) table.open(acts.list); state.set({ list: true }, { replace: true }); },
  });
  const known = (v) => { const a = D.byId.has(v.a) ? v.a : "schuylkill-river", b0 = D.byId.has(v.b) ? v.b : "brandywine-creek", b = b0 !== a ? b0 : a === "schuylkill-river" ? "brandywine-creek" : "schuylkill-river", test = D.testOf(v.test) ? v.test : "bacteria", w = { ...v, a, b, test }, [from, to] = reach(w); return { a, b, test, sort: /^(date|water|places|samples)\.(up|down)$/.test(v.sort) ? v.sort : "", view: v.view === "months" ? "months" : "years", year: Math.round(v.year) ? clamp(Math.round(v.year), from, to) : 0, day: /^[ab]\.\d{4}-\d\d-\d\d$/.test(v.day) && dayIn(w) ? v.day : "", only: /^[ab](:(season|vague|[1-9]|1[0-2]|y(19|20)\d\d))?$/.test(v.only) ? v.only : "" }; };
  mend(state, known); if (state.value.find) table.set({ search: state.value.find });
  state.subscribe((v, changed) => { render(v, changed); if (!changed) { if (v.list && !table.isOpen) table.open(acts.list, { quiet: true }); if (!v.list && table.isOpen) table.close?.(); } });
  render(state.value);
  let w = stage.clientWidth, H = innerHeight; addEventListener("resize", () => { if (stage.clientWidth < 200 || (w === stage.clientWidth && H === innerHeight)) return; w = stage.clientWidth; H = innerHeight; now = { ...now, year: yearOn(state.value) }; draw.set(now, geometry(), { quick: true }); });
  if (state.value.list) table.open(acts.list, { quiet: true });
  ready();
} catch (e) { fail(e); }
