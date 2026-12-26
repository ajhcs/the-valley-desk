import { q, createState, h, s, fmt, COUNTIES, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list, download, unavailable, gap } from "../shared/evidence.js";
import { PA } from "../overdose-counts/offices.js";
import { build, read, round1 } from "./data.js";
import { field, person } from "./field.js";
import { counties, years } from "./layout.js";

const $ = (x) => document.querySelector(x), DEFAULTS = { county: "42101", vs: "34007", year: "latest", by: "share", count: "cdc", view: "counties", list: "" };
const state = createState(DEFAULTS), still = matchMedia("(prefers-reduced-motion: reduce)"), main = $("#app"), stage = $("#stage"), marks = $("#marks"), frame = $("#frame"), rail = $("#rail"), people = field($("#people"));
let M, S, acts, tables, seen = null, drawn = null, pointed = null, dragging = false;
const V = () => state.value, set = () => M[V().count], per = (id = V().year) => set().periods.find((p) => p.id === id) ?? (id === "latest" ? set().latest : null);
const n0 = (v) => fmt.n(v), n1 = (v) => fmt.n(v, 1), minus = (t) => String(t).replace("-", "−"), side = (c) => (c === V().county ? "a" : c === V().vs ? "b" : "o"), other = (c) => (c === V().county ? V().vs : V().county);
const below = (d) => (d === 0 ? "level" : d > 0 ? `−${n1(d)}%` : `+${n1(-d)}%`), called = { cdc: "CDC count", pa: "Pennsylvania count" };
const basis = (c = V().count) => c === "pa" ? "county of death" : "county of residence";
const paDefinition = `${PA.about} ${PA.noRate} ${PA.marked}`;
const nobody = () => V().view === "years" && ![V().county, V().vs].some((c) => set().counties.has(c)); // both chosen counties are outside this count
const possible = () => (V().by === "share" || set().hasRate) && !!per() && !nobody();

/* ---------- words that open a choice; made once, so none loses its focus ---------- */
const word = (id, open) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => open(e.currentTarget) });
const wA = word("county-a", (b) => chooseCounty(b, "county")), wB = word("county-b", (b) => chooseCounty(b, "vs")), wBy = word("height", chooseHeight), wCount = word("count", chooseCount);
const row = (text, more, on, act) => h("button", { type: "button", class: "k-row", "aria-pressed": String(on), onclick: () => { closeSheet(true); act(); } }, h("span", { class: "n" }, text), more ? h("span", { class: "m" }, more) : null);

function chooseCounty(by, slot) {
  const all = Object.keys(COUNTIES).sort((a, b) => COUNTIES[a].localeCompare(COUNTIES[b])), p = per();
  const fact = (c) => { const k = set().counties.get(c), v = k && p ? k.deaths[p.id] : null; return !k ? "not counted" : Number.isFinite(v) ? `${n0(v)} ${v === 1 ? "death" : "deaths"}` : "not reported"; };
  const pick = (c) => state.set(c === V()[slot === "county" ? "vs" : "county"] ? { county: V().vs, vs: V().county } : { [slot]: c });
  let typed = "", at = 0; // letters go to the county whose name starts with them; Enter then takes it
  const type = (e) => { if (e.key.length !== 1 || e.key === " " || e.ctrlKey || e.metaKey || e.altKey) return; typed = e.timeStamp - at > 1200 ? e.key : typed + e.key; at = e.timeStamp; const i = all.findIndex((c) => COUNTIES[c].toLowerCase().startsWith(typed.toLowerCase())); if (i >= 0) { e.preventDefault(); e.currentTarget.querySelectorAll(".k-row")[i].focus(); } };
  openSheet(by, h("div", { class: "choose", onkeydown: type, "aria-label": `Replace ${COUNTIES[V()[slot]]}` }, all.map((c) => row(`${COUNTIES[c]}, ${c.startsWith("42") ? "PA" : "NJ"}`, fact(c), c === V()[slot], () => pick(c))),
    h("button", { type: "button", class: "k-row k-act", onclick: () => { closeSheet(true); state.set({ county: V().vs, vs: V().county }); } }, `Swap ${COUNTIES[V().county]} and ${COUNTIES[V().vs]}`)));
}
function chooseHeight(by) {
  openSheet(by, h("div", { class: "choose" }, row("Share of highest year", "deaths", V().by === "share", () => state.set({ by: "share" })), row("Deaths per 100,000 people", set().hasRate ? "" : "not published", V().by === "rate", () => state.set({ by: "rate" }))));
}
const spanOf = (m) => `${m.first.name} to ${m.latest.early ? m.latest.months[1] : m.latest.name}`;
function chooseCount(by) {
  openSheet(by, h("div", { class: "choose" }, ["cdc", "pa"].map((c) => row(`${called[c]} by ${basis(c)}, ${spanOf(M[c])}`, `${M[c].counties.size} counties`, c === V().count, () => state.set({ count: c })))));
}

/* ---------- the answer ---------- */
const act = (text, go, label) => h("button", { type: "button", class: "ev-act", "aria-label": label, onclick: go }, text);
function openRecord(c, p) { const id = `${c}|${p}`; tables.counts.open(acts.list, { quiet: true }); state.set({ list: "counts" }, { replace: true }); tables.counts.choose(id); }
function tellPair() {
  const p = per(), by = V().by, named = (c) => `${COUNTIES[c]}, ${c.startsWith("42") ? "PA" : "NJ"}`; let said = false; wA.textContent = named(V().county); wB.textContent = named(V().vs);
  const cells = (c) => {
    const k = set().counties.get(c); if (!k) return [h("span", { class: "wide" }, `not in the Pennsylvania count `, act("View CDC count", () => state.set({ count: "cdc" })))];
    if (!possible()) return [h("span", { class: "wide" }, `highest in ${k.high.share.name}, ${n0(k.top)} deaths`)];
    const r = read(set(), c, p.id, by); if (r.v === null) return [h("span", { class: "wide" }, k.note[p.id]?.withheld ? "count withheld" : "not reported")];
    const top = by === "rate" ? n1(r.high) : n0(r.high), first = by === "rate" ? `${n1(r.v)} per 100,000 people` : `${n0(r.v)} ${r.v === 1 ? "death" : "deaths"}`, d = by === "rate" ? 0 : r.high - r.v, y = `${k.high[by].name}${k.high[by].atStart ? ", the first year counted" : ""}`, tail = r.isHigh || said ? "" : " its highest year"; if (tail) said = true;
    const mid = r.isHigh ? `its highest year since ${set().first.name}${p === set().first ? ", the first year counted" : ""}` : by === "rate" ? `${top} in ${y}` : d === 0 ? `the same as in ${y}` : `${n0(Math.abs(d))} ${d > 0 ? "fewer" : "more"} than ${top} in ${y}`;
    return [h("span", { class: "v" }, act(first, () => openRecord(c, p.id), `${k.name}: ${first} by ${basis()}, ${p.name}. Open the record`)), h("span", {}, mid), h("span", { class: "v" }, r.isHigh ? "" : `${n1(Math.abs(r.below))}% ${r.below >= 0 ? "below" : "above"}${tail}`)];
  };
  for (const [k, w, c] of [["a", wA, V().county], ["b", wB, V().vs]]) { // the words stay where they are, so they keep the focus
    const line = w.closest(".row") ?? $("#pair").appendChild(h("p", { class: `row ${k}` }, h("span", { class: "who" }, w))); line.dataset.county = c; while (line.childNodes.length > 1) line.lastChild.remove(); line.append(...cells(c));
  }
}
/** One line under the title: whom, where and when. */
function tellWhat() {
  const p = per(), n = set().counties.size, count = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n] ?? n, when = p ? `${p.name}${p.early ? ", early count" : ""}` : V().year;
  $("#what").textContent = V().view === "years" ? `By ${basis()}, ${when}, beside every year since ${set().first.name}` : `${V().count === "cdc" ? `Residents of ${count} Philadelphia-area counties` : `By county of death in ${count} Pennsylvania counties`}, ${when}`;
  const m = set(), end = m.lastYear.name, start = m.first.name;
  const gap = m.latest.early ? ` The provisional ${m.latest.name} window starts five months after ${end} and is excluded from peaks.` : "";
  const order = V().view === "counties" ? `Fixed order by percentage below peak deaths in ${m.latest.name}, largest decline first. ` : "";
  const scope = m.src === "pa" ? `Pennsylvania counts deaths where they occurred, including accidental deaths, deaths of undetermined intent and some homicides. ${PA.marked} ` : "";
  $("#reading").textContent = scope + (V().by === "rate" && !m.hasRate ? PA.noRate : order + `Peaks use calendar-year ${V().by === "rate" ? "rates" : "counts"} from ${start} through ${end}.` + gap);
  $("main h1").textContent = document.title = `Overdose deaths against the highest year since ${set().first.name}`; $("#told").textContent = V().by === "rate" && !m.hasRate ? PA.noRate : `${when}, by ${basis()}${m.src === "pa" && when === "2024" ? ", provisional" : ""}: ${[V().county, V().vs].map(stands).join(", ")}`;
}
/** The CDC count starts in 2019. Where Pennsylvania's, which goes back further, was highest before that, the page says so beside the name of the count, and opens it. */
const older = h("button", { type: "button", class: "ev-act", id: "older", onclick: () => state.set({ count: "pa" }) });
function tellOlder() {
  const k = V().count === "cdc" ? [V().county, V().vs].map((c) => M.pa.counties.get(c)).filter((k) => k && +k.high.share.years.at(-1) < +M.cdc.first.id) : [];
  older.hidden = !k.length; if (k.length) older.textContent = `${called.pa} by county of death, ${spanOf(M.pa)}: highest in ${k.length > 1 && k[0].high.share.name === k[1].high.share.name ? `${k[0].high.share.name} in ${k[0].name} and ${k[1].name}` : k.map((x) => `${x.high.share.name} in ${x.name}`).join(", ")}`;
}
/** The sentence to cite: both counties, the period, the highest year of the count, and what limits the count. */
function cite() {
  const v = V(), m = set(), p = per(), cdc = v.count === "cdc", rate = v.by === "rate", x = source(v.count), from = `${cdc ? "Centers for Disease Control and Prevention" : x.publisher}, ${x.title}, updated ${fmt.date(x.up)}.`, f = rate ? n1 : n0, last = m.lastYear, named = (c) => `${COUNTIES[c]}, ${c.startsWith("42") ? "PA" : "NJ"}`;
  if (rate && !m.hasRate) return `${called[v.count]}. ${PA.noRate} ${from}`;
  if (!p) return `${called[v.count]} by ${basis()}: no ${rate ? "rate" : "count"} of overdose deaths is published for ${v.year}. ${from}`;
  const both = [v.county, v.vs].map((c) => ({ c, r: read(m, c, p.id, v.by), was: read(m, c, last.id, v.by) })), said = both.map(({ c, r, was }) => { if (!r) return `${named(c)}, not in this count`; if (r.v === null) return `${named(c)}, ${r.k.note[p.id]?.withheld ? "count withheld" : "not reported"}`;
    return `${named(c)}, ${f(r.v)}${r.isHigh ? `, its highest calendar year since ${m.first.name}` : `, ${n1(Math.abs(r.below))}% ${r.below >= 0 ? "below" : "above"} ${f(r.high)} in ${r.k.high[v.by].name}, its highest calendar year${r.k.high[v.by].years.length > 1 ? "s" : ""} since ${m.first.name}`}${r.k.high[v.by].atStart ? ", the first year counted" : ""}${p.early && was?.v != null ? `, and ${f(was.v)} in ${last.name}` : ""}`; });
  const [a, b] = both.map((x) => x.r?.below ?? null), d = a === null || b === null || both.some((x) => x.r.isHigh) ? null : round1(a - b), above = p.early && v.view === "counties" ? m.order.map((c) => [c, read(m, c, p.id, v.by).v, read(m, c, last.id, v.by).v]).filter(([, now, was]) => now !== null && was !== null && now > was) : [];
  const gone = p.early && m.latest.from - last.to > .05 ? ` ${between()} is not in this count.` : "";
  return [`Drug overdose deaths${rate ? " per 100,000 people" : ""}, by ${basis()}, ${p.dates}${p.early ? " (an early count that can still rise)" : ""}: ${said.join("; ")}.`, d === null ? "" : d === 0 ? "Both are the same distance below." : `${COUNTIES[d > 0 ? v.county : v.vs]} is ${n1(Math.abs(d))} points further below.`,
    above.length ? `Above ${last.name}: ${above.map(([c, now, was]) => `${COUNTIES[c]}, ${f(now)} from ${f(was)}`).join("; ")}.${gone}` : gone.trim(), cdc ? "" : paDefinition, from].filter(Boolean).join(" ");
}
/* On a phone the answer stands above a long drawing: once it has scrolled away, the pair and its figures stay along the foot. */
const dock = h("button", { type: "button", id: "dock", "aria-label": "Back to the answer", hidden: true, onclick: () => scrollTo({ top: 0, behavior: still.matches ? "auto" : "smooth" }) });
const stand = (c) => { const p = per(), r = p && possible() ? read(set(), c, p.id, V().by) : null; return !set().counties.has(c) ? "not counted" : !r || r.v === null ? "not reported" : `${V().by === "rate" ? n1(r.v) : n0(r.v)}, ${r.isHigh ? "highest" : below(r.below)}`; }, stands = (c) => `${COUNTIES[c]} ${stand(c)}`;
function drawDock() {
  const one = (c, k) => h("span", { class: k }, h("b", {}, COUNTIES[c]), ` ${stand(c)}`);
  dock.replaceChildren(one(V().county, "a"), one(V().vs, "b"));
}

/* ---------- the rail: true time, and the months no figure covers ---------- */
const box = h("div", { class: "box", role: "slider", tabindex: 0, id: "period", "aria-label": "Period" });
let geo = null;
function railSpan() {
  const { x, w } = geo, m = set(), a = m.first.from, b = m.latest.to, gapless = geo.phone ? 2 : Math.max(6, w * .012), u = w / (b - a);
  return (p) => [x + (p.from - a) * u, x + (p.to - a) * u - (p === m.latest ? 0 : gapless)];
}
const short = (p, w) => { if (!p.early) return [w < 34 ? `’${p.id.slice(2)}` : p.name]; const [a, b] = p.months; return w < 84 ? [`${w < 42 ? "" : "’"}${a.slice(-2)}–${b.slice(-2)}`, "early"] : w < 108 ? [`${a.slice(0, 3)} ’${a.slice(-2)} to`, `${b.slice(0, 3)} ’${b.slice(-2)}, early`] : [`${a} to`, `${b}, early`].map((t) => (w < 124 ? t.replace(/(January|February|March|April|June|July|August|September|October|November|December)/, (x) => x.slice(0, 3)) : t)); };
function drawRail(ms) {
  const span = railSpan(), m = set(), p = per(), now = p && m.periods.indexOf(p);
  const parts = m.periods.map((q) => { const [a, b] = span(q); return h("div", { class: `per${q === p ? " on" : ""}${q.early ? " early" : ""}`, "data-period": q.id, style: { left: `${a}px`, width: `${b - a}px` } }, q === p ? [] : short(q, b - a).map((t) => h("span", {}, t))); });
  const end = span(m.lastYear)[1], next = m.latest.early ? span(m.latest)[0] : null, hole = next && next - end > 3 ? h("div", { class: "hole", style: { left: `${end + 1}px`, width: `${next - end - 2}px` } }) : null;
  const old = [...rail.querySelectorAll(".per, .hole")]; for (const o of old) o.remove(); rail.prepend(...parts, ...(hole ? [hole] : [])); if (!box.isConnected) rail.append(box);
  box.hidden = !p; if (p) { const [a, b] = span(p); box.style.transitionDuration = `${ms}ms`; box.style.left = `${a}px`; box.style.width = `${b - a}px`; box.replaceChildren(...short(p, b - a).map((x) => h("span", {}, x))); }
  box.setAttribute("aria-valuemin", 0); box.setAttribute("aria-valuemax", m.periods.length - 1); box.setAttribute("aria-valuenow", now ?? 0); box.setAttribute("aria-valuetext", p ? `${p.name}, by ${basis()}${p.early ? ", early count" : m.src === "pa" && p.id === "2024" ? ", provisional" : ""}` : "none");
}
const goto = (i, held) => { const p = set().periods[Math.max(0, Math.min(set().periods.length - 1, i))], id = p === set().latest ? "latest" : p.id; if (p !== per()) state.set({ year: id }, { replace: held }); };
box.addEventListener("keydown", (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -99, End: 99 }[e.key]; if (d) { e.preventDefault(); goto(set().periods.indexOf(per()) + d, false); } });
const nearestSeg = (X) => { const span = railSpan(), l = rail.getBoundingClientRect().left; let best = 0, far = 1e9; set().periods.forEach((p, i) => { const [a, b] = span(p), d = Math.max(a - (X - l), X - l - b, 0); if (d < far) { far = d; best = i; } }); return best; };
rail.addEventListener("pointerdown", (e) => { if (e.button) return; const first = nearestSeg(e.clientX), was = V().year; let moved = false, kept = false; // a whole drag is one step for Back
  rail.setPointerCapture(e.pointerId); goto(first, false); kept = V().year !== was; box.focus({ preventScroll: true });
  const move = (m) => { if (!moved && Math.abs(m.clientX - e.clientX) < 5) return; moved = dragging = true; const now = V().year; goto(nearestSeg(m.clientX), kept); kept ||= V().year !== now; }, up = () => { dragging = false; rail.removeEventListener("pointermove", move); rail.removeEventListener("pointerup", up); rail.removeEventListener("pointercancel", up); };
  rail.addEventListener("pointermove", move); rail.addEventListener("pointerup", up); rail.addEventListener("pointercancel", up); });

/* ---------- the two pictures, chosen from small drawings of themselves ---------- */
const views = [["counties", "Every county"], ["years", "Every year"]].map(([id, name]) => { const pic = s("svg", { width: 40, height: 22, viewBox: "0 0 40 22", "aria-hidden": "true" }), t = h("span", {}, name), el = h("button", { type: "button", "data-view": id, onclick: () => state.set({ view: id }) }, pic, t); return { id, pic, t, el }; });
function drawViews() {
  const m = set(), p = per() ?? m.latest, lead = m.counties.get(V().county) ?? m.counties.get(V().vs) ?? m.counties.get(m.order[0]);
  for (const v of views) {
    const bars = v.id === "counties" ? m.order.map((c) => [side(c), (m.counties.get(c).deaths[p.id] ?? 0) / m.counties.get(c).top]) : m.periods.map((q) => [side(lead.id), lead.deaths[q.id] / lead.top]), w = 40 / bars.length;
    v.pic.replaceChildren(s("path", { d: "M0 .75H40", class: "top" }), ...bars.map(([k, f], i) => s("rect", { class: k, x: (i * w).toFixed(1), y: (22 - 20 * f).toFixed(1), width: (w - 1).toFixed(1), height: (20 * f).toFixed(1) })));
    v.el.setAttribute("aria-pressed", String(v.id === V().view));
  }
}

/* ---------- the drawing ---------- */
function measure() {
  // Reserve the axis and room for each county’s name, peak years and rise.
  // Keep the orientation fixed while the reader scrubs through years.
  const w = main.clientWidth, axisWidth = 104, desktopMargin = Math.min(116, Math.round(w * (w < 1100 ? .05 : .076)));
  const phone = w < 700 || (V().view === "counties" && w - 2 * desktopMargin - axisWidth < 86 * set().order.length);
  const m = phone ? Math.max(20, Math.round(w * .076)) : desktopMargin, inner = w - 2 * m, gutter = phone ? 0 : axisWidth;
  if (!phone) dock.hidden = true;
  main.style.setProperty("--k-margin", `${m}px`); main.classList.toggle("phone", phone); main.classList.toggle("mid", !phone && w < 1100); main.classList.toggle("near", w >= 1100 && w < 1400);
  geo = { phone, w: inner, x: gutter, plot: inner - gutter }; geo.w = inner - gutter; geo.full = inner;
}
function stageHeight() { // what is left of the window once the words above and the time line below have their room
  const above = stage.offsetTop, under = $("#rail").offsetHeight + $("#key").offsetHeight + (innerHeight <= 760 && !geo.phone ? 52 : 84); return Math.max(270, Math.min(660, innerHeight - above - under));
}
const pen = document.createElement("canvas").getContext("2d"), wide = (t, f) => { pen.font = f; return pen.measureText(t).width; };
const kept = new Map(); // drawn parts by name, so each travels and none blinks
const part = (id, make) => { let e = kept.get(id); if (!e) { e = make(); kept.set(id, e); e.fresh = true; } e.used = true; return e; };
const put = (el, x, y, ms, fresh) => { el.style.transitionDuration = fresh ? "0ms" : `${ms}ms`; el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; };

const wrapped = () => Math.max(0, $("#how").offsetHeight - 24); // the two words above the drawing on two lines
let flip = false, named24 = false; // whether the row of 2024 deaths, with its line, already names the line
function drawCounties(ms) {
  const m = set(), p = per(), rate = V().by === "rate", tight = !geo.phone && geo.w < 900, TOP = (geo.phone ? 34 : rate ? 78 : tight ? 108 : 98) + wrapped(), high = stageHeight(), row24 = m.latest.early && !geo.phone && high > 330, FOOT = row24 ? 90 : 70, chooseable = m.order;
  const atStart = "first year counted", startWide = tight ? "first year" : atStart; // a narrow drawing keeps its room for the people
  const outs = m.out.length, label = (r) => Math.max(58, wide(r.k.name, "600 13px IBM Plex Sans") + 4, wide(r.k.high[V().by].short, "600 13px IBM Plex Sans") + 4, r.k.high[V().by].atStart ? wide(startWide, "400 13px IBM Plex Sans") + (tight ? 4 : 14) : 0), rise = (r) => { const was = p.early && r.v !== null ? read(m, r.k.id, m.lastYear.id, V().by).v : null; return was === null ? 0 : Math.max(0, round1(r.v - was)); }, more = (r) => [`${rate ? n1(rise(r)) : n0(rise(r))} more`, ...(tight ? [] : [`than in ${m.lastYear.name}`])], spare = outs && !geo.phone ? 132 : 0;
  // Put change and peak on a second line when the four labels would crowd each other.
  // Add that line to both the header allowance and the canvas, preserving the scale of the marks.
  const extra = geo.phone && geo.full < 340 ? 20 : 0;
  const bx = geo.phone ? { flat: true, x: 0, w: geo.full, y: TOP, h: Math.max(560, innerHeight * .72) - 9 * 26, gap: 30, head: 22, label, over: (r) => extra + 18 * ((rise(r) > 0) + r.k.high[V().by].atStart) } : { flat: false, x: geo.x, w: geo.w, y: TOP, h: high - TOP - FOOT, gap: Math.max(8, geo.w * .013), spare, label, beside: (r) => (rise(r) ? (tight ? 11 : 13) + Math.max(...more(r).map((t, i) => wide(t, i ? "600 13px IBM Plex Sans" : "600 16px IBM Plex Sans"))) : 0) };
  if (geo.phone) bx.h += (m.order.length - 1) * bx.gap + m.order.length * extra;
  named24 = row24 && p.early; const L = counties(m, V(), p.id, bx), want = new Map(), base = bx.y + bx.h, total = geo.phone ? L.end + 14 + (outs ? 56 : 0) : high;
  stage.style.height = `${total}px`; people.size(geo.full, total);
  for (const b of L.blocks) {
    const k = side(b.id), r = b.r, e = part(`c${b.id}`, () => { const t = h("span", { class: "t" }), n = h("span", { class: "n" }), d = h("span", { class: "d" }), g = h("span", { class: "g" }), hint = h("span", { class: "hint" }), l = h("span", { class: "l" }), steps = s("svg", { class: "steps", "aria-hidden": "true" }), rule = h("i", { class: "rule" }), level = h("i", { class: "level" }), up = h("span", { class: "rise" }), start = h("span", { class: "start" }); const el = h("button", { type: "button", class: "block", "data-county": b.id, onclick: () => press(b.id) }, rule, level, steps, up, start, t, h("span", { class: "f" }, n, g, d, l, hint)); return { el, t, n, d, g, l, hint, rule, level, steps, up, start }; });
    e.el.className = `block ${k}${extra ? " two-lines" : ""}`; const w = Math.max(b.slot, 24);
    if (geo.phone) { put(e.el, 0, b.y - 22 - b.over, ms, e.fresh); e.el.style.width = `${geo.full}px`; e.el.style.height = `${b.w + 26 + b.over}px`; e.rule.style.cssText = `left:${b.top - 1}px;top:${20 + b.over}px;width:2px;height:${b.w + 4}px`; }
    else { put(e.el, b.x, 0, ms, e.fresh); e.el.style.width = `${w}px`; e.el.style.height = `${high}px`; e.rule.style.cssText = `left:-1px;top:${base - b.top - 2}px;width:${b.w + 2}px;height:2px`; }
    const lv = p.early && b.level !== null, over = lv && b.level < b.high, stepped = over && !rate; e.level.hidden = !lv || stepped; e.steps.style.display = stepped ? "" : "none"; if (stepped) staircase(e.steps, b, r.k.deaths[m.lastYear.id], base, extra); e.level.classList.toggle("ends", over); e.el.classList.toggle("row24", row24); const was = rate ? r.k.rate[m.lastYear.id] : r.k.deaths[m.lastYear.id]; e.l.textContent = row24 && p.early && b.level !== null ? (rate ? n1(was) : n0(was)) : "";
    // a county above last year says so on last year's line; a high that is only where the count begins says that over its year
    const up = rise(r) > 0, first = r.k.high[V().by].atStart; e.up.hidden = !up; e.start.hidden = !first; e.start.replaceChildren(...(tight ? ["first year ", h("br"), "counted"] : [atStart]));
    if (up && !rate) e.el.dataset.above = r.k.deaths[p.id] - r.k.deaths[m.lastYear.id]; else delete e.el.dataset.above; // drawn in ink
    if (up && geo.phone) {
      const text = more(r).join(" "), line = stepped ? Number(e.steps.dataset.top) : b.level;
      const side = line + 6 + wide(text, "600 13px IBM Plex Sans") <= geo.full ? `left:${line + 5}px` : `right:${geo.full - line + 5}px`;
      e.up.textContent = text;
      e.up.style.cssText = `${side};top:${20 + extra}px`;
    } else if (up) {
      e.up.replaceChildren(...more(r).map((t) => h("span", {}, t)));
      e.up.style.cssText = `left:${b.w + (tight ? 10 : 12)}px;top:${base - b.level - (tight ? 10 : 20)}px`;
    }
    if (first) e.start.style.cssText = geo.phone ? `right:0;top:${extra + (up ? 38 : 20)}px` : `left:0;top:${base - b.top - (tight ? 80 : 63)}px`;
    e.level.textContent = geo.phone || up || k === "o" || b.w < 58 ? "" : set().lastYear.name; if (lv) e.level.style.cssText = geo.phone ? `left:${b.level - 1}px;top:${21 + (up ? extra : b.over)}px;width:1px;height:${b.w + 2 + (up ? b.over - extra : 0)}px` : `left:${over ? -7 : -3}px;top:${base - b.level - 1}px;width:${b.w + (over ? 14 : 6)}px;height:1px`;
    const top = rate ? n1(r.high) : n0(r.high), v = r.v === null ? "not reported" : rate ? n1(r.v) : n0(r.v), y4 = r.k.high[V().by].name;
    if (geo.phone) { e.t.replaceChildren(`${top} in ${y4}`); e.t.style.top = `${extra}px`; } else { e.t.replaceChildren(h("b", {}, r.k.high[V().by].short), h("br"), top); e.t.style.top = `${base - b.top - 44}px`; }
    e.n.textContent = r.k.name; e.g.textContent = r.v === null ? "" : r.isHigh ? "highest" : below(r.below); e.d.textContent = geo.phone && !rate && r.v !== null ? `${v} ${r.v === 1 ? "death" : "deaths"}` : v; e.hint.textContent = k === "o" ? "Compare" : "Every year";
    e.el.setAttribute("aria-label", `${r.k.name}, ${p.name}: ${v} ${rate ? "deaths per 100,000 people" : "deaths"} by ${basis()}, ${r.isHigh ? `its highest year since ${m.first.name}` : r.v === null ? "" : `${n1(Math.abs(r.below))}% ${r.below >= 0 ? "below" : "above"} ${y4}, its highest year since ${m.first.name}${first ? ", the first year counted" : ""}, ${top}`}${up ? `; ${more(r).join(" ")}` : ""}. ${k === "o" ? `Compare with ${COUNTIES[V().county]}` : "See every year"}`);
    want.set(b.id, { n: b.n, cells: b.cells, at: b.at, k: b.k, a: 1, color: k, over: up && !rate ? r.k.deaths[m.lastYear.id] : undefined, z: k === "o" ? 0 : 1, from: `${b.id}|${p.id}`, when: flip && k === "o" ? [.5, 1] : null });
  }
  if (outs) { const e = part("out", () => ({ el: h("div", { class: "out" }) })); const names = m.out.map((c) => h("span", { class: side(c) }, COUNTIES[c])); e.el.replaceChildren(h("b", {}, "Not in this count"), ...names); geo.phone ? put(e.el, 0, L.end + 8, ms, e.fresh) : put(e.el, geo.full - 120, base - 110, ms, e.fresh); }
  if (!geo.phone) axis(L.sc, base, rate, true, row24 && p.early);
  return { want, k: L.cell, L };
}
/** Last year's count drawn round that many people, so those above it can be counted: it runs between the rows and steps down where the row was not full. */
function staircase(el, b, count, base, extra) {
  const rows = Math.floor(count / b.lines), over = count % b.lines, tall = (b.high * b.lines) / b.n, cell = b.w / b.lines, y = (k) => base - k * tall, down = 22 + b.over, far = (rows + (over ? 1 : 0)) * tall; el.dataset.top = far;
  const d = geo.phone ? `M${far} ${21 + extra}${over ? `V${down + over * cell}H${rows * tall}` : ""}V${down + b.w + 2}` : over ? `M-5 ${y(rows + 1)}H${over * cell}V${y(rows)}H${b.w + 5}` : `M-5 ${y(rows)}H${b.w + 5}`;
  el.replaceChildren(s("path", { d }));
}
function press(c) { if (side(c) === "o") state.set({ vs: c }); else state.set({ view: "years" }); }

const F16 = "600 16px IBM Plex Sans", F13 = "600 13px IBM Plex Sans", R13 = "400 13px IBM Plex Sans";
function drawYears(ms) {
  const m = set(), p = per(), rate = V().by === "rate", span = railSpan(), phone = geo.phone, high = phone ? Math.max(380, innerHeight * .56) : stageHeight(), one = Math.min(...m.periods.map((q) => span(q)[1] - span(q)[0])), pair = [V().county, V().vs], here = pair.filter((c) => m.counties.has(c));
  const words = (c) => { const prev = m.periods[m.periods.indexOf(c.p) - 1], was = prev && read(m, c.c, prev.id, V().by), step = was && was.v !== null && c.r.v !== null ? round1(c.r.v - was.v) : null; return { text: c.r.v === null ? "not reported" : rate ? n1(c.r.v) : n0(c.r.v), d: step === null ? "" : step === 0 ? "same" : `${step > 0 ? "+" : "−"}${rate ? n1(Math.abs(step)) : n0(Math.abs(step))}` }; };
  const top = 34 + wrapped(), foot = here.length > 1 ? 46 : 28, L = years(m, V(), pair, { y: top, h: high - top - foot }, span), base = high - foot, want = new Map();
  const big = one >= wide("1,248", F16) + wide("−235", R13) + 14, F = big ? F16 : F13, room = wide("1,248", F) + 5, inline = one >= wide("1,248", F) + wide("−235", R13) + 12, show = new Set(m.periods.map((q) => q.id)); stage.style.height = `${high}px`; people.size(geo.full, high);
  if (one < room) { const first = m.periods[0].id, keep = [p.id, ...pair.flatMap((c) => m.counties.get(c)?.high[V().by].years ?? []), m.latest.id, first]; show.clear(); for (const id of keep) { const i = m.periods.findIndex((q) => q.id === id); const at = (n) => Math.min(span(m.periods[n])[0], geo.full - room); if (![...show].some((x) => Math.abs(at(m.periods.findIndex((q) => q.id === x)) - at(i)) < room)) show.add(id); } }
  for (const c of L.cols) { // the figures stand in two rows under the bars, where they can be read across
    const k = side(c.c), f = words(c), e = part(`y${c.id}`, () => { const v = h("b"), d = h("span"); return { el: h("div", { class: "fig" }, v, d), v, d }; });
    e.el.className = `fig ${k}${c.p === p ? " now" : ""}${big ? " big" : ""}`; e.v.textContent = show.has(c.p.id) ? f.text : ""; e.d.textContent = inline ? f.d : "";
    put(e.el, Math.min(span(c.p)[0], geo.full - wide(f.text, F) - 3), base + 4 + 20 * here.indexOf(c.c), ms, e.fresh);
    const rl = part(`r${c.id}`, () => ({ el: h("i", { class: "rule" }) })); put(rl.el, c.x - 1, base - c.top - 2, ms, rl.fresh); rl.el.style.width = `${c.w + 2}px`;
    const on = c.p === p; want.set(c.id, { n: c.n, cells: c.cells, at: c.at, k: c.k, a: on ? 1 : .62, color: k, z: 1, from: on ? c.c : null, rise: flip && !on ? base : undefined, when: flip && !on ? [.52, 1] : null });
  }
  if (!phone) axis(L.sc, base, rate, false);
  if (!phone) here.forEach((c, i) => { const e = part(`hn${c}`, () => ({ el: h("div", { class: "head strong" }) })); e.el.className = `head strong ${side(c)} name`; e.el.textContent = COUNTIES[c]; put(e.el, 0, base + 4 + 20 * i, 0, true); });
  return { want, k: L.cell, L };
}
function axis(sc, base, rate, heads, row24) {
  sc.ticks.forEach(([t, y, text]) => { const e = part(`t${text}`, () => ({ el: h("div", { class: "tick" }, h("span"), h("i")) })); e.el.firstChild.textContent = text; put(e.el, 0, base - y, 0, true); e.el.style.width = `${geo.full}px`; e.el.classList.toggle("base", t === 0); });
  if (!heads) return; const p = per(), H = (id, text, y, cls = "") => { const e = part(id, () => ({ el: h("div", { class: `head ${cls}` }) })); e.el.textContent = text; put(e.el, 0, y, 0, true); };
  if (!rate) { H("h1", "Highest year,", base - sc.top() - 63, "strong"); H("h0", `${set().first.name} to ${set().lastYear.name}`, base - sc.top() - 44, "strong"); H("h2", "Deaths", base - sc.top() - 24); }
  H("h3", "From highest", base + 27, "strong"); H("h4", rate ? "Per 100,000" : "Deaths", base + 48); if (row24) H("h5", `In ${set().lastYear.name}`, base + 68, "was");
}

function draw(changed) {
  if (main.clientWidth < 240) return; // no room yet, as while a window is being made; the next size draws it
  measure(); const v = V(), flips = seen && seen !== v.view, ms = still.matches || !drawn || !changed ? 0 : dragging ? 160 : flips ? 800 : 560; flip = flips && !!ms;
  tellPair(); tellWhat(); tellOlder(); drawDock(); drawViews(); drawKey(); drawRail(ms); const ok = possible();
  wBy.textContent = v.by === "rate" ? (geo.phone ? "Deaths per 100,000" : "Deaths per 100,000 people") : "Share of highest year"; wCount.textContent = `${geo.phone && v.count === "pa" ? "PA count" : called[v.count]}, ${spanOf(set())}`;
  stage.classList.toggle("off", !ok); $("#gone").hidden = ok; stage.dataset.view = v.view;
  for (const e of kept.values()) e.used = e.fresh = false;
  named24 = false;
  if (!ok) { stage.style.height = `${geo.phone ? 300 : stageHeight()}px`; people.set(new Map(), 0); const noRate = v.by === "rate" && !set().hasRate, near = set().years.reduce((a, b) => (Math.abs(+b.id - +v.year) < Math.abs(+a.id - +v.year) ? b : a));
    $("#gone").replaceChildren(noRate ? unavailable({ what: "Pennsylvania count", when: "", word: "No resident rate is available.", near: "share of highest year", go: () => state.set({ by: "share" }) }) : nobody() && per() ? unavailable({ what: `${COUNTIES[v.county]} and ${COUNTIES[v.vs]}, ${called[v.count]}`, when: "", word: "not counted", near: "the counties it has", go: () => state.set({ view: "counties" }) }) : unavailable({ what: `Overdose deaths, ${called[v.count]}`, when: v.year, near: near.name, go: () => state.set({ year: near.id }) })); }
  else {
    // a death is the same small person in every picture, count and window, however small
    const now = v.view === "years" ? drawYears(ms) : drawCounties(ms), p = per();
    people.set(now.want, ms, (id) => { const c = id.split("|")[0]; return v.view === "counties" ? id === `${c}|${p.id}` && now.want.has(c) : !id.includes("|") && now.want.has(`${c}|${p.id}`); }, flip ? [0, .4] : null);
    drawKey();
  }
  for (const [id, e] of kept) { if (!e.used) { kept.delete(id); e.el.remove(); } else if (!e.el.isConnected) { (/^[th]/.test(id) ? frame : marks).append(e.el); if (ms) e.el.animate([{ opacity: 0 }, { opacity: 0, offset: flip ? .72 : .45 }, { opacity: 1 }], { duration: ms, easing: "ease-out" }); } }
  if (ok && v.view === "counties") for (const c of set().order) { const e = kept.get(`c${c}`).el; if (marks.lastChild !== e) { const f = document.activeElement === e; if ([...marks.querySelectorAll(".block")].indexOf(e) !== set().order.indexOf(c)) { marks.append(e); if (f) e.focus(); } } }
  seen = v.view; drawn = true; fillTables(); acts.changed(!state.isDefault());
}

/* ---------- key ---------- */
/** The months between the last full year and the latest 12, which no figure covers. */
function between() { const m = set(), d = (t, by) => { const x = new Date(`${t}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + by); return x.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" }); }, a = d(m.lastYear.end, 1), b = d(m.latest.start, -1); return `${a.slice(-4) === b.slice(-4) ? a.slice(0, -5) : a} to ${b}`; }
function drawKey() {
  if (V().by === "rate" && !set().hasRate) { $("#key").replaceChildren(); return; }
  const dpr = 3, dot = (on, who = "o") => { const c = h("canvas", { width: 14 * dpr, height: 14 * dpr, "aria-hidden": "true" }), x = c.getContext("2d"); x.scale(dpr, dpr); x.translate(7, 7); x.fillStyle = inks[on ? who : "o-gone"]; if (on) person(x, 14); else { x.beginPath(); x.arc(0, 0, 1.5, 0, 7); x.fill(); } return c; };
  const m = set(), p = per(), last = m.lastYear, inYears = V().view === "years", flat = geo?.phone && !inYears, items = inYears ? [V().county, V().vs].filter((c) => m.counties.has(c)).map((c) => [dot(true, side(c)), `One person who died, ${COUNTIES[c]}`]) : [[dot(true), "One person who died"]];
  items.push([dot(false), "One fewer than the highest year"], [h("i", { class: `k-top${flat ? " up" : ""}` }), `Highest year; ${flat ? "deeper" : "wider"} means more ${V().by === "rate" ? "residents" : "deaths"}`]);
  if (p?.early && !inYears && !named24) items.push([h("i", { class: `k-level${flat ? " up" : ""}` }), `${last.name}, last full year`]);
  if (m.latest.early && m.latest.from - last.to > .05) items.push([h("i", { class: "k-hole" }), `${between()}, not in this count`]);
  $("#key").replaceChildren(...items.map(([mark, text]) => h("li", {}, mark, text)));
}
let inks = {};
function readInks() { const probe = h("i", { hidden: true }); probe.style.display = "none"; document.body.append(probe); const get = (c) => { probe.style.color = c; return getComputedStyle(probe).color; };
  inks = { ink: get("var(--text)"), a: get("var(--viz-1)"), b: get("var(--viz-2)"), o: get("var(--quiet)"), "a-gone": get("var(--map-3)"), "b-gone": get("var(--alternate-3)"), "o-gone": get("var(--field)") }; probe.remove(); people.ink(inks); }

/* ---------- lists, source, download ---------- */
const source = (c) => S.find((x) => (c === "cdc") === x.id.includes("cdc"));
const NOT = gap("unreported", "not published"), OUT = gap("na", "not in this count");
function countyColumns() {
  const p = per() ?? set().latest, w = "the calendar year, or tied years, with the most deaths in this count; the first year counted may follow higher ones", cols = [
    { id: "name", head: "County", value: (r) => r.name },
    { id: "below", head: "Below highest year", unit: "%", decimals: 1, means: "100 minus the period's deaths as a percent of the highest calendar year's", value: (r) => r.below },
    { id: "deaths", head: "Deaths", unit: "deaths", of: p.early ? p.name : p.name, decimals: 0, value: (r) => r.deaths },
    { id: "high", head: `Highest year, ${set().first.name} to ${set().lastYear.name}`, value: (r) => r.high, means: w },
    { id: "top", head: "Deaths, highest year", unit: "deaths", decimals: 0, value: (r) => r.top },
    { id: "since", head: `Change since ${set().lastYear.name}`, unit: "deaths", decimals: 0, value: (r) => r.since },
    { id: "rate", head: "Rate", unit: "per 100,000 people", decimals: 1, value: (r) => r.rate }, { id: "topRate", head: "Highest yearly rate", unit: "per 100,000 people", decimals: 1, value: (r) => r.topRate }];
  return cols;
}
const countyRows = () => { const m = set(), p = per(); return Object.keys(COUNTIES).map((c) => { const k = m.counties.get(c), name = `${COUNTIES[c]}, ${c.startsWith("42") ? "PA" : "NJ"}`; if (!k) return { id: c, name, below: OUT, deaths: OUT, high: OUT, top: OUT, since: OUT, rate: OUT, topRate: OUT }; const r = p ? read(m, c, p.id, "share") : { v: null, below: null };
  return { id: c, name, below: r.below, deaths: r.v, high: `${k.high.share.name}${k.high.share.atStart ? ", first year counted" : ""}`, top: k.top, since: r.v === null ? null : r.v - k.deaths[m.lastYear.id], rate: m.hasRate ? (p ? k.rate[p.id] ?? NOT : NOT) : NOT, topRate: k.topRate ?? NOT }; }); };
const signed = (v, one) => (typeof v !== "number" ? undefined : `${v > 0 ? "+" : v < 0 ? "−" : ""}${one === true ? n1(Math.abs(v)) : n0(Math.abs(v))}`);
const countColumns = [{ id: "place", head: "County", value: (r) => r.place }, { id: "when", head: "Period", width: 172, order: ["earliest first", "latest first"], value: (r) => r.sort, show: (v, r) => r.when, search: true, always: true }, { id: "deaths", head: "Deaths", unit: "deaths", decimals: 0, always: true, value: (r) => r.deaths }, { id: "step", head: "Change from the full year before", means: "the latest 12 months are set against the last full calendar year, which does not end where they begin", unit: "deaths", decimals: 0, value: (r) => r.step, show: signed },
  { id: "stepPct", head: "Percent change", unit: "%", decimals: 1, value: (r) => r.stepPct, show: (v) => (v === null || typeof v !== "number" ? undefined : `${signed(round1(v), true)}%`), means: "change from the full calendar year before, as a percent of it" }, { id: "share", head: "Share of highest year", unit: "%", decimals: 1, value: (r) => r.share }, { id: "rate", head: "Rate", unit: "per 100,000 people", decimals: 1, value: (r) => r.rate },
  { id: "from", head: "First day", unit: "date", value: (r) => r.p.start, record: true }, { id: "to", head: "Last day", unit: "date", value: (r) => r.p.end, record: true }];
const countRows = () => { const m = set(); return [...m.counties.values()].flatMap((k) => m.periods.map((p, i) => { const v = k.deaths[p.id] ?? null, was = i ? k.deaths[m.periods[i - 1].id] ?? null : null; return { id: `${k.id}|${p.id}`, c: k.id, p, place: `${k.name}, ${k.state}`, when: p.early ? p.months.map((t) => `${t.slice(0, 3)} ${t.slice(-4)}`).join("–") : p.name, sort: p.start, deaths: v, step: !i ? gap("na", "first period") : v === null || was === null ? null : v - was, stepPct: !i ? gap("na", "first period") : v === null || was === null ? null : (100 * (v - was)) / was, share: v === null ? null : (100 * v) / k.top, rate: m.hasRate ? k.rate[p.id] ?? null : NOT, analysis: k.note[p.id]?.analysis }; })); };
let wrote = "";
function fillTables() {
  const v = V(), id = `${v.count}|${v.year}`; if (id !== wrote) { wrote = id; tables.counties.set({ columns: countyColumns(), rows: countyRows() }); tables.counts.set({ rows: countRows(), links: set().latest.early ? [h("span", {}, `${set().latest.name} is an early count`)] : [] }); }
  const pair = [v.county, v.vs]; tables.counties.set({ lit: { says: `${COUNTIES[v.county]} and ${COUNTIES[v.vs]}`, has: (r) => pair.includes(r.id) } }); tables.counts.set({ lit: { says: `${COUNTIES[v.county]} and ${COUNTIES[v.vs]}`, has: (r) => pair.includes(r.c) } });
}
const light = (c) => { pointed = c; for (const b of marks.querySelectorAll(".block")) b.classList.toggle("lit", b.dataset.county === c); };
function sourcePanel() {
  const one = (c) => { const x = source(c); return [link(x.title, x.url), `, ${x.publisher.replace(/, National Center.*/, "")}, updated ${fmt.date(x.up)}`]; }, notes = [...new Set([...set().counties.values()].flatMap((k) => Object.values(k.note).map((n) => /(\d{4}-\d\d-\d\d)/.exec(n.analysis ?? "")?.[1])).filter(Boolean))].sort();
  return { cite: cite(), from: [one("cdc"), one("pa"), link("Pennsylvania technical notes, pp. 1 and 3", PA.notes)], counted: ["The CDC counts deaths from drug overdose by the county where the person lived, since 2019. Its latest 12 months can still rise.", notes.length > 1 ? `Full years are from its ${fmt.date(notes[0])} analysis, the latest 12 months from ${fmt.date(notes.at(-1))}.` : "", paDefinition, "The two counts overlap. Compare years within each source and keep the totals separate.", V().by === "rate" && !set().hasRate ? "" : V().by === "rate" ? "A block is as tall as the rate and as wide as the residents, worked out from deaths and rate. Years with the same published rate are tied." : "A block’s width follows the deaths in the county’s highest year. Counties stand by how far below it they are in the newest period."].filter(Boolean),
    credit: source(V().count).notice };
}
function save() {
  const c = V().list === "counts", t = c ? tables.counts : tables.counties, m = set(), p = per() ?? m.latest, x = source(V().count);
  download({ file: c ? `overdose-deaths-every-period-${V().count}` : `overdose-deaths-against-highest-year-${V().count}-${p.id}`, what: c ? "Drug overdose deaths by county and period" : `Drug overdose deaths by county, against the highest calendar year since ${m.first.name}`, choices: { Count: called[V().count], Counties: `${COUNTIES[V().county]} and ${COUNTIES[V().vs]} chosen, all in the file`, ...(c ? {} : { Period: `${p.name}${p.early ? ", early count" : ""}` }) }, shown: t.says,
    dates: c ? spanOf(m) : `${p.start} to ${p.end}`, definitions: [`Highest year: the calendar year, or tied years, from ${m.first.name} to ${m.lastYear.name} with the most deaths in this count. Earlier years, which may have been higher, are not in it.`, V().count === "cdc" ? "Deaths are counted by county of residence. The latest 12 months are an early count and can still rise. They do not follow directly on the last full year." : `${paDefinition} New Jersey counties are not in this count.`], source: [`${x.publisher}, ${x.title}`, x.url, ...(m.src === "pa" ? [`Pennsylvania technical notes, pp. 1 and 3: ${PA.notes}`] : [])], columns: c ? countColumns.map((x) => (x.id === "when" ? { ...x, value: (r) => `${r.p.name}${r.p.early ? ", early count" : ""}` } : x)) : countyColumns(), rows: t.rows });
}
function setUpLists() {
  const orig = () => source(V().count), record = (r, c, p) => ({ ids: [["County code", c]], facts: [["Count", called[V().count]], ["Whose deaths", V().count === "pa" ? PA.what : "Residents, wherever they died"], ...(V().count === "pa" ? [["Causes", PA.causes], ...(p.id === "2024" ? [["Status", PA.marked]] : [])] : []), ...(r.p ? [] : [["Period", p.dates]]), ...(r.analysis ? [["CDC analysis", fmt.date(r.analysis.replace(/^CDC analysis /, ""))]] : [])], links: [[`${orig().title}, original data`, orig().url], ...(V().count === "pa" ? [["Technical notes, pp. 1 and 3", PA.notes]] : [])] });
  const T = { counties: list({ name: "Counties, one period", things: ["county", "counties"], columns: countyColumns(), sort: ["below", "down"], needs: 720, record: (r) => ({ ...record(r, r.id, per() ?? set().latest), more: set().counties.has(r.id) ? act("Every period", () => { const c = r.id; state.set({ list: "counts" }, { replace: true }); T.counts.set({ search: COUNTIES[c] }); T.counts.open(acts.list, { quiet: true }); }) : null }), where: (id) => kept.get(`c${id}`)?.el, onpoint: light }),
    counts: list({ name: "Every county and period", things: ["count", "counts"], columns: countColumns, sort: ["when", "down"], needs: 720, record: (r) => record(r, r.c, r.p), search: (r) => `${r.when} ${r.p.name}`, where: (id) => kept.get(`y${id}`)?.el ?? kept.get(`c${id.split("|")[0]}`)?.el, onpoint: (id) => light(id?.split("|")[0]) }) };
  for (const [id, t] of Object.entries(T)) t.onopen = (is) => { if (is) state.set({ list: id }, { replace: true }); else if (V().list === id) state.set({ list: "" }, { replace: true }); };
  return T;
}

try {
  const [rows, src] = await Promise.all([q("counts"), q("sources"), document.fonts.load("600 13px IBM Plex Sans"), document.fonts.load("400 13px IBM Plex Sans")]); M = build(rows); S = src;
  const has = (o, v) => Object.hasOwn(o, v), tidy = (v) => { const count = has(M, v.count) ? v.count : "cdc", county = has(COUNTIES, v.county) ? v.county : "42101", vs = has(COUNTIES, v.vs) && v.vs !== county ? v.vs : county === "34007" ? "42101" : "34007"; let year = /^(20\d\d|latest)$/.test(v.year) ? v.year : "latest"; if (year === M[count].latest.id) year = "latest"; return { county, vs, count, year, by: v.by === "rate" ? "rate" : "share", view: v.view === "years" ? "years" : "counties", list: ["counties", "counts"].includes(v.list) ? v.list : "" }; };
  mend(state, tidy);
  $("#views").append(...views.map((v) => v.el)); $("#how").append(wBy, wCount, older); tables = setUpLists();
  acts = corner({ reset: () => state.reset(), source: sourcePanel, download: save, list: [tables.counties, tables.counts] }); main.append(acts.el); readInks();
  draw(null);
  state.subscribe((v, changed) => { if (changed && changed.length === 1 && changed[0] === "list") { acts.changed(!state.isDefault()); return; } draw(changed ?? ["all"]); });
  main.append(dock); new IntersectionObserver(([e]) => { dock.hidden = !geo.phone || e.isIntersecting || e.boundingClientRect.top > 0; }).observe($("#pair"));
  let size = ""; const again = () => { const now = `${main.clientWidth}|${innerHeight}`; if (now === size) return; size = now; draw(null); }; size = `${main.clientWidth}|${innerHeight}`; addEventListener("resize", again); new ResizeObserver(again).observe(main);
  if (V().list) tables[V().list].open(acts.list, { quiet: true });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { readInks(); drawKey(); });
  ready();
} catch (e) { fail(e); }
