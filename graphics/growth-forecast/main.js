// Growth against the forecast: every county is a street, built as far as its people go, staked as far as the planners' forecast.
import { q, createState, h, s, fmt, COUNTIES, announce, ready, fail, commons } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list, gap, gapMark, isGap, download, SNAPSHOT } from "../shared/evidence.js";
import { street, river } from "./street.js";

const state = createState({ county: "42101", year: 2025, unit: "people", list: false }), app = document.querySelector("#app"), still = matchMedia("(prefers-reduced-motion: reduce)");
const NOW = 2025, NONE = gap("unreported", "not on file"), NEEDLESS = gap("na", "none"), GAP = "No forecast on file", minus = (t) => t.replace("-", "−");
const n = (v) => fmt.n(Math.abs(v)), mix = (a, b, t) => (a === null || b === null || a === undefined ? b : a + (b - a) * t);
let F, E, src, YEARS, ALL;
/** Delaware is also a state and a river: the county says that it is one. */
const nameOf = (c) => (c === "42045" ? "Delaware County" : COUNTIES[c]), inFull = (c) => `${COUNTIES[c]} County`;

/** What one county, or a sum of counties, comes to in a year. */
const facts = (ids, year) => {
  const sum = (rows, y) => { const v = ids.map((c) => rows.find((r) => r.c === c && r.y === y)?.v); return v.some((x) => x === undefined || x === null) ? null : v.reduce((a, b) => a + b, 0); };
  const base = sum(F, 2020), goal = sum(F, year), now = sum(E, NOW), before = sum(E, NOW - 1), d = (a, b) => (a === null || b === null ? null : a - b);
  return { base, goal, now, before, plan: d(goal, base), got: d(now, base), diff: d(now, goal), last: d(now, before), need: year > NOW && goal !== null && now !== null ? (goal - now) / (year - NOW) : null };
};
const DEC = 2, cut = (x) => Math.round(Math.abs(x) * 100) / 100 * Math.sign(x);
/** A signed figure in the unit of the page. A share is always of the people of 2020. */
const share = () => state.value.unit === "share";
const val = (v, base) => (v === null || v === undefined || (share() && !base) ? null : share() ? v / base * 100 : v);
const tiny = (x) => share() && x !== 0 && Math.abs(x) < .005;
const text = (v, base) => { const x = val(v, base); return x === null ? null : tiny(x) ? `${x < 0 ? "−" : ""}<0.01%` : `${minus(fmt.signed(x, share() ? DEC : 0))}${share() ? "%" : ""}`; };
const size = (v, base) => (tiny(val(v, base)) ? "<0.01%" : share() ? `${fmt.n(Math.abs(val(v, base)), DEC)}%` : n(v));
/** The difference between the two figures as they are shown, so that a reader who subtracts gets the same. */
const apartOf = (r) => (r.diff === null ? null : !share() ? r.diff : state.value.year > NOW ? cut(val(r.diff, r.base)) : cut(cut(val(r.got, r.base)) - cut(val(r.plan, r.base))));
const apart = (r) => { const x = apartOf(r); return x === null ? null : minus(fmt.signed(x, share() ? DEC : 0)); };
const gapSays = (r, short) => (share() ? `${apart(r).slice(1)}${short ? "" : " points"}` : n(r.diff));

const title = h("h1", { id: "title" }), sub = h("p", { id: "sub" }), rail = h("div", { id: "rail" }), field = h("div", { id: "field" }), key = h("div", { id: "key" });
const yearWord = h("button", { class: "k-word", id: "year-word", type: "button", "aria-haspopup": "true" });
title.append("Growth against the ", h("span", { class: "nb" }, yearWord, " forecast"));
const slider = h("input", { type: "range", id: "year", "aria-label": "Year of the forecast", step: 5 });
const art = s("svg", { id: "art", role: "img" }), heads = h("div", { class: "heads", "aria-hidden": "true" }), rowsBox = h("div", { id: "rows" }), sums = {}, rowEls = new Map();
field.append(art, heads, rowsBox);
app.append(title, sub, rail, field, key);

let L = null, cur = null, frame = 0, table, acts, hover = "";

let held = null; // the order of the rows, kept while the year is being dragged
const order = (v) => ["34", "42"].map((st) => ALL.filter((c) => c.startsWith(st)).map((c) => ({ c, ...facts([c], v.year) })).sort((a, b) => (held ? held.indexOf(a.c) - held.indexOf(b.c) : (a.diff === null) - (b.diff === null) || val(b.diff, b.base) - val(a.diff, a.base))));

function layout(v) {
  const W = app.clientWidth, H = innerHeight, phone = W < 700, M = phone ? 20 : Math.max(40, Math.min(108, W * (W < 960 ? .055 : .08))), low = H < 800;
  app.style.setProperty("--m", `${M}px`); app.dataset.phone = phone; app.dataset.low = low; app.dataset.tight = !phone && W < 960;
  const groups = order(v), count = groups.flat().length, foot = phone ? 0 : key.offsetHeight + 24, top = phone ? 26 : 34;
  const box = field.getBoundingClientRect(), y0 = box.top + scrollY, room = Math.max(phone ? 0 : 420, H - y0 - foot);
  const sumH = phone ? 30 : low ? 21 : 26, water = phone ? 26 : low ? 26 : 36, extra = phone ? 17 : low ? 17 : 18; // room for the words above a street: on a phone only the chosen one has it
  const air = phone ? 0 : 3, rh = phone ? 55 : Math.min(46, (room - top - 2 * (sumH + air) - water) / count - extra);
  const left = phone ? 0 : (W - 2 * M < 860 ? 388 : 428), width = W - 2 * M;
  const ys = new Map(), tall = new Map(); let y = top; const sumY = [];
  let waterY = 0;
  groups.forEach((rows, i) => {
    for (const r of rows) { const big = !phone || r.c === v.county ? extra : 0; ys.set(r.c, y); tall.set(r.c, rh + big); y += rh + big; }
    y += air; sumY.push(y); y += sumH; if (!i) { waterY = y + 3; y += water; }
  });
  const flat = groups.flat(), u = share() ? .1 : 1000, lots = (x, b) => (x === null || (share() && !b) ? null : val(x, b) / u);
  const marks = new Map(flat.map((r) => [r.c, { plan: lots(r.plan, r.base), got: lots(r.got, r.base), last: v.year > NOW ? lots(r.last, r.base) : null, need: v.year > NOW ? lots(r.need, r.base) : null }]));
  const some = [...marks.values()].filter((m) => m.plan !== null), lo = Math.min(0, ...some.map((m) => m.got)), hi = Math.max(...some.map((m) => Math.max(m.plan, m.got)));
  const x = left + (phone ? 0 : 6), pad = phone ? 14 : 16, run = phone ? 3 : 3.5, pitch = (width - x - pad) / ((hi - lo) / 2 + run), x0 = x + (run - lo / 2) * pitch;
  return { W, M, phone, groups, flat, ys, tall, sumY, sumH, waterY, water, rh, left: x, width, height: y + 4, marks, pitch, x0, top, extra };
}

const LOTS = ["way", "here", "gone", "cross", "empty", "added", "last", "year"], STAKES = ["stakehalo", "stake", "flag"];
/** One picture, somewhere between two states. */
function paint(from, to, t) {
  const g = { x0: mix(from.x0, to.x0, t), pitch: mix(from.pitch, to.pitch, t), left: to.left }, v = state.value, out = [], lines = [];
  if (!art.querySelector(".streets")) {
    const each = (names) => ALL.map((c) => s("g", { "data-s": c }, names.map((k) => s("path", { class: `s-${k}` }))));
    art.append(s("defs", {}, s("linearGradient", { id: "away" }, s("stop", { offset: 0, class: "a0" }), s("stop", { offset: 1, class: "a1" })), s("mask", { id: "fade", maskUnits: "userSpaceOnUse", x: -50, y: -50, width: 4000, height: 4000 }, s("rect", { x: 0, y: -50, width: 4000, height: 4000, fill: "#fff" }), s("rect", { class: "s-before", x: -50, y: 0, height: 4000, fill: "#000" }), s("rect", { class: "s-away", fill: "url(#away)" }))), s("g", { class: "streets", mask: "url(#fade)" }, each(LOTS)), s("path", { class: "s-base" }), s("g", {}, each(STAKES)), s("path", { class: "s-river" }), s("text", { class: "s-water", "text-anchor": "middle" }, "Delaware River"), s("text", { class: "s-2020", "text-anchor": "middle" }, "2020 census"), s("g", { class: "tags" }));
  }
  const at = to.flat.map((r) => ({ r, y: mix(from.ys.get(r.c), to.ys.get(r.c), t), tall: mix(from.tall.get(r.c), to.tall.get(r.c), t) }));
  for (const { r, y, tall } of at) {
    const a = from.marks.get(r.c), b = to.marks.get(r.c), el = rowEls.get(r.c), line = to.phone ? 25 : 0, on = tall - to.rh;
    // two rows that pass through each other give way, the chosen one stays whole
    const clear = t === 1 || r.c === v.county ? 1 : Math.min(1, ...at.filter((o) => o.r !== r).map((o) => Math.abs(o.y - y) / Math.max(1, o.y < y ? o.tall : tall))) ** 2.5;
    el.style.opacity = clear > .97 ? "" : clear; el.style.transform = `translateY(${y}px)`; el.style.height = `${tall}px`; el.style.setProperty("--extra", `${to.phone ? 0 : on}px`);
    if (b.plan === null) continue;
    const road = to.rh < 30 ? 4 : to.rh < 34 ? 5 : to.phone ? 6 : 8, hh = Math.max(5, Math.min(18, (to.rh - line - road - (to.phone ? 9 : 6)) / 2)), mid = y + line + on + (to.rh - line) / 2 + (to.phone ? 1 : 0);
    const d = street({ y: mid, plan: mix(a.plan, b.plan, t), got: mix(a.got, b.got, t), last: t === 1 ? b.last : null, need: t === 1 ? b.need : null, hh, road, rise: to.phone ? 2 : 9 }, g); d.stakehalo = d.stake;
    for (const box of art.querySelectorAll(`[data-s="${r.c}"]`)) { box.style.opacity = clear > .97 ? "" : clear; for (const p of box.children) p.setAttribute("d", d[p.getAttribute("class").slice(2)]); }
    if (r.c === v.county) out.push({ r, d, up: d.up });
    if (to.phone) lines.push(`M${g.x0.toFixed(1)},${(d.up - 3).toFixed(1)}V${(d.down + hh + 3).toFixed(1)}`);
  }
  const set = (sel, o) => { const e = art.querySelector(sel); for (const [a, b] of Object.entries(o)) e.setAttribute(a, b); };
  set(".s-away", { x: to.left, y: 0, width: g.pitch * 2.5, height: to.height });
  set(".s-before", { width: to.left + 50 });
  const x = g.x0.toFixed(1), last = to.groups[1].find((r) => r.diff === null), end = last ? to.ys.get(last.c) : to.sumY[1];
  set(".s-base", { d: to.phone ? `M${x},${to.top - 8}v7${lines.join("")}` : `M${x},${to.top - 8}V${to.sumY[0]}M${x},${to.waterY + to.water}V${end}` });
  set(".s-2020", { x, y: to.top - 14 });
  return out;
}

/** The words on the chosen street: what each stretch comes to. Longer ones give way to shorter ones. */
function tags(rows, l) {
  const box = art.querySelector(".tags"), v = state.value; box.replaceChildren();
  for (const { r, d, up } of rows) {
    const X = d.X, m = l.marks.get(r.c), y = up - 6, z = (x) => size(x, r.base), all = [];
    if (l.phone && (v.year > NOW || r.got >= 0)) {
      // the two columns have no room on a phone: the chosen street carries both
      const last = `${r.last < 0 ? "−" : "+"}${z(r.last)} in ${NOW - 1}–${NOW % 100}`, said = v.year === NOW ? `${z(r.got)} ${r.got < 0 ? "lost" : "added"}, ${z(r.plan)} forecast` : `${r.need > 0 ? `${z(r.need)} needed a year` : `${gapSays(r)} above`}, ${last}`;
      box.append(s("text", { x: l.width, y, class: `tag ${r.diff < 0 ? "short" : "more"}`, "text-anchor": "end" }, said));
    } else if (v.year > NOW) {
      const start = X(Math.max(0, m.got)) + 5, stake = X(m.plan);
      if (r.got < 0) all.push({ x: X(m.got), from: "start", cls: "is", says: [`${NOW} estimate`], room: X(0) - X(m.got) - 6 });
      if (r.diff < 0) all.push({ x: start > stake - 5 ? stake + 15 : start, from: "start", cls: "short", says: [`${z(r.need)} needed a year`] });
      else all.push({ x: stake + 15, from: "start", cls: "more", says: [`${gapSays(r)} above the ${v.year} forecast`, `${gapSays(r)} above`] });
    } else {
      if (r.got < 0) all.push({ x: X(m.got), from: "start", cls: "short", says: [`${z(r.got)} fewer than in 2020`, `${z(r.got)} fewer`] });
      if (r.got > 0) all.push({ x: X(0) + 4, from: "start", cls: "more", says: [r.got > r.plan ? `${z(r.plan)} as forecast` : `${z(r.got)} added`], room: X(Math.min(m.got, m.plan)) - X(0) - 6 });
      if (r.got < r.plan) all.push({ x: X(Math.max(0, m.got)) + (r.got < 0 ? 5 : 4), from: "start", cls: "short", says: [`${r.got < 0 ? z(r.plan) : gapSays(r)} forecast, not here`, `${r.got < 0 ? z(r.plan) : gapSays(r)} not here`] });
      else if (r.got > r.plan) all.push({ x: X(m.plan) + 15, from: "start", cls: "more", says: [`${gapSays(r)} more than forecast`, `${gapSays(r)} more`] });
    }
    all.forEach((a, i) => {
      const t = s("text", { x: a.x, y, class: `tag ${a.cls}` }); box.append(t); const next = all[i + 1]?.x ?? l.width + l.M - 4, stake = X(m.plan), room = Math.min(a.room ?? 1e9, next - a.x - 6, a.x < stake - 1 ? stake - a.x - 5 : 1e9), wide = (v.year > NOW && a.cls !== "is") || (r.got > 0 && r.got < r.plan && i === 1);
      for (const w of a.says) { t.textContent = w; if (t.getComputedTextLength() <= room) return; }
      // no room before the stake: the words go past its flag
      t.textContent = a.says[0]; if (wide) { t.setAttribute("x", stake + 15); if (stake + 15 + t.getComputedTextLength() > l.width + l.M - 4) t.textContent = a.says.at(-1); if (stake + 15 + t.getComputedTextLength() > l.width + l.M - 4) { t.setAttribute("x", stake - 5); t.setAttribute("text-anchor", "end"); } } else t.remove();
    });
  }
}

function words(l) {
  const v = state.value, ahead = v.year > NOW, u = share() ? "points" : "people";
  yearWord.textContent = v.year; document.title = `Growth against the ${v.year} forecast`;
  app.dataset.ahead = ahead;
  const cols = ahead ? [["Needed", "each year", "year"], ["Change", `${NOW - 1} to ${NOW}`, "last"], [`${NOW} estimate`, `against ${v.year}`]] : [["Forecast", `2020 to ${NOW}`], ["Estimated", `2020 to ${NOW}`], ["Difference", u]];
  heads.replaceChildren(...cols.map(([a, b, k], i) => h("span", { class: `h${i}` }, h("b", {}, k ? swatch(k) : null, a), h("span", {}, b))));
  const cells = (r) => (ahead ? [r.need, r.last] : [r.plan, r.got]).map((x, i) => (ahead && !i && x !== null && x <= 0 ? "none" : text(x, r.base)));
  for (const r of l.flat) {
    const el = rowEls.get(r.c), [a, b] = cells(r), on = r.c === v.county, name = nameOf(r.c);
    el.classList.toggle("on", on); el.querySelector(".name").setAttribute("aria-pressed", on);
    el.classList.toggle("none", r.diff === null);
    el.querySelector(".c0").textContent = a ?? ""; el.querySelector(".c1").textContent = b ?? "";
    const d = el.querySelector(".diff"); d.textContent = apart(r) ?? ""; d.hidden = r.diff === null; d.dataset.way = r.diff > 0 ? "more" : "short"; d.setAttribute("aria-label", `${name}: ${d.textContent} against the ${v.year} forecast. Open its records`);
    el.querySelector(".gapline").hidden = r.diff !== null; el.querySelector(".known").textContent = r.diff === null && on ? `${n(r.now)} people in ${NOW}${l.phone ? `, ${n(r.last)} ${r.last < 0 ? "fewer" : "more"} than in ${NOW - 1}` : ""}` : "";
  }
  l.groups.forEach((rows, i) => {
    const have = rows.filter((r) => r.diff !== null), t = facts(have.map((r) => r.c), v.year), out = rows.filter((r) => r.diff === null).map((r) => nameOf(r.c)), [a, b] = cells(t), el = sums[i];
    el.style.transform = `translateY(${l.sumY[i]}px)`; el.style.height = `${l.sumH}px`;
    el.replaceChildren(...[h("span", { class: "name" }, i ? "Pennsylvania" : "New Jersey"), h("span", { class: "c0" }, ahead ? "" : a), h("span", { class: "c1" }, b), h("span", { class: "diff", id: i ? "sum-pa" : "sum-nj" }, apart(t)), out.length ? h("span", { class: "less" }, `without ${out.join(", ")}`) : null].filter(Boolean));
  });
  art.setAttribute("aria-label", l.flat.filter((r) => r.diff !== null).map((r) => `${COUNTIES[r.c]} ${apart(r)}`).join(", ") + `, against the ${v.year} forecast`);
}

const swatch = (kind) => {
  const o = { viewBox: "0 0 18 16", width: 18, height: 16, "aria-hidden": "true" }, box = "M2.5,2.5h13v11h-13z";
  return { here: s("svg", o, s("path", { class: "s-here", d: box })), added: s("svg", o, s("path", { class: "s-added", d: box })), gone: s("svg", o, s("path", { class: "s-gone", d: box }), s("path", { class: "s-cross", d: "M2.5,2.5l13,11M15.5,2.5l-13,11" })), empty: s("svg", o, s("path", { class: "s-empty", d: box })), stake: s("svg", o, s("path", { class: "s-stake", d: "M5,16V1" }), s("path", { class: "s-flag", d: "M5,1h11l-3.5,4l3.5,4h-11z" })), last: s("svg", o, s("path", { class: "s-way", d: "M0,4h18v8h-18z" }), s("path", { class: "s-last", d: "M4,4h10v8h-10z" })), year: s("svg", o, s("path", { class: "s-year", d: "M2,3v10M16,3v10M2,8h14" })) }[kind];
};
const unitWord = h("button", { class: "k-word", id: "unit-word", type: "button", "aria-haspopup": "true" });
function legend() {
  const v = state.value, item = (k, ...t) => h("span", { class: "k" }, swatch(k), h("span", {}, ...t));
  unitWord.textContent = share() ? "0.1% of 2020 people" : "1,000 people";
  key.replaceChildren(h("span", { class: "k unit" }, h("span", {}, "1 lot = ", unitWord)), item("here", "Here in 2020"), item("added", `Added by ${NOW}`), item("gone", `Gone by ${NOW}`), item("empty", v.year > NOW ? "Still to go" : "Forecast, not here"), item("stake", `DVRPC ${v.year} forecast`), ...(v.year > NOW && app.clientWidth < 700 ? [item("last", `Change, ${NOW - 1} to ${NOW}`), item("year", "Needed each year")] : []));
}

function drawRail() {
  const W = rail.clientWidth, p = 16, X = (y) => p + (y - YEARS[0]) / (YEARS.at(-1) - YEARS[0]) * (W - 2 * p), v = state.value.year;
  let g = rail.querySelector("svg"); if (!g) { g = s("svg", { height: 44, "aria-hidden": "true" }); rail.append(g, slider); }
  g.setAttribute("width", W); g.setAttribute("viewBox", `0 0 ${W} 44`);
  g.replaceChildren(s("path", { class: "r-way", d: `M${p},14H${W - p}` }), ...YEARS.map((y) => s("path", { class: "r-tick", d: `M${X(y)},9v10` })), ...YEARS.map((y) => s("text", { x: X(y), y: 41, "text-anchor": "middle", class: y === v ? "on" : "" }, y)), s("g", { class: "r-handle", style: { transform: `translateX(${X(v)}px)` } }, s("rect", { x: -9, y: 4, width: 18, height: 20, rx: 2 }), s("path", { d: "M-3,9v10M3,9v10" })));
  slider.min = YEARS[0]; slider.max = YEARS.at(-1); slider.value = v; slider.setAttribute("aria-valuetext", `${v} forecast`);
}

function show(quick = false) {
  const w0 = app.clientWidth; app.dataset.phone = w0 < 700; app.dataset.low = innerHeight < 800; app.dataset.tight = w0 >= 700 && w0 < 960; app.style.setProperty("--m", `${w0 < 700 ? 20 : Math.max(40, Math.min(108, w0 * (w0 < 960 ? .055 : .08)))}px`);
  yearWord.textContent = state.value.year; sub.textContent = `People gained or lost from 2020 to ${NOW}, nine counties around Philadelphia`;
  legend(); drawRail();
  const l = layout(state.value); L = l;
  for (const [name, val] of [["width", l.width], ["height", l.height], ["viewBox", `0 0 ${l.width} ${l.height}`]]) art.setAttribute(name, val);
  field.style.height = `${l.height}px`; words(l);
  // rows stand in the page in the order they are read
  const want = l.flat.map((r) => rowEls.get(r.c)), have = [...rowsBox.querySelectorAll(".row")]; if (want.some((e, i) => e !== have[i])) { const f = document.activeElement; rowsBox.append(...want); if (rowsBox.contains(f)) f.focus({ preventScroll: true }); }
  cancelAnimationFrame(frame);
  const from = cur, done = () => { const out = paint(l, l, 1); tags(out, l); cur = l; };
  if (!art.querySelector(".streets")) paint(l, l, 1);
  const r = art.querySelector(".s-river"); r.setAttribute("transform", `translate(${-l.M},0)`); r.setAttribute("d", river(l.W, l.waterY, l.water - 8)); const w = art.querySelector(".s-water"); w.setAttribute("x", l.phone ? l.width / 2 : l.left + (l.width - l.left) / 2); w.setAttribute("y", l.waterY + (l.water - 8) / 2 + 5);
  if (quick || still.matches || !from) return done();
  art.querySelector(".tags").replaceChildren(); const t0 = performance.now(), ms = 600, ease = (t) => 1 - (1 - t) ** 3;
  const tick = (now) => {
    const t = Math.min(1, Math.max(0, (now - t0) / ms)); if (t >= 1) return done(); const e = ease(t);
    paint(from, l, e); cur = between(from, l, e); frame = requestAnimationFrame(tick);
  };
  tick(t0);
}
/** Where a movement stands, so that the next one starts from there. */
const between = (a, b, t) => ({ ...b, x0: mix(a.x0, b.x0, t), pitch: mix(a.pitch, b.pitch, t), ys: new Map([...b.ys].map(([c, y]) => [c, mix(a.ys.get(c), y, t)])), tall: new Map([...b.tall].map(([c, y]) => [c, mix(a.tall.get(c), y, t)])), marks: new Map([...b.marks].map(([c, m]) => [c, { plan: mix(a.marks.get(c).plan, m.plan, t), got: mix(a.marks.get(c).got, m.got, t) }])) });

// ---- the list, the source and the download
const DV = "Adopted 2050 population forecast";
let sorted = false;
function fillList() {
  const v = state.value, ahead = v.year > NOW, u = share() ? "%" : "people", d = share() ? DEC : 0, g = (x, b) => { const y = val(x, b); return y === null ? NONE : y; }, signed = (get) => (x, r) => (isGap(x) ? x : `${text(get(r), r.base)}`);
  const col = (id, head, get, means, more = {}) => ({ id, head, unit: u, of: share() ? "of 2020 people" : undefined, decimals: d, width: 104, value: (r) => g(get(r), r.base), show: signed(get), means: share() ? `${means}, as a percentage of the 2020 census count` : means, ...more });
  const people = (id, head, get, means) => ({ id, head, unit: "people", decimals: 0, width: 104, record: true, value: (r) => get(r) ?? NONE, means });
  table.set({
    columns: [{ id: "name", head: "County", value: (r) => r.name },
      col("diff", ahead ? `${NOW} estimate against ${v.year}` : "Difference", (r) => r.diff, `${NOW} estimate minus the ${v.year} forecast`, { always: true, ...(share() ? { unit: "points" } : {}), show: (x, r) => (isGap(x) ? x : apart(r)) }),
      ...(ahead ? [col("need", "Needed each year", (r) => r.need, `the ${v.year} forecast minus the ${NOW} estimate, divided by ${v.year - NOW} years; none where the estimate is already above`, { value: (r) => (r.need !== null && r.need <= 0 ? NEEDLESS : g(r.need, r.base)) }), col("last", `Change, ${NOW - 1} to ${NOW}`, (r) => r.last, `the ${NOW} estimate minus the ${NOW - 1} estimate`)] : [col("plan", "Forecast change", (r) => r.plan, "the 2025 forecast minus the 2020 census count"), col("got", "Estimated change", (r) => r.got, "the 2025 estimate minus the 2020 census count")]),
      people("goal", `Forecast for ${v.year}`, (r) => r.goal, "people in the adopted forecast"), people("now", `Estimate for ${NOW}`, (r) => r.now, "mid-year estimate, revised every year"), people("before", `Estimate for ${NOW - 1}`, (r) => r.before, "mid-year estimate, revised every year")],
    rows: L.flat.map((r) => ({ id: r.c, name: nameOf(r.c), ...r })), chosen: v.county, ...(sorted ? {} : { sort: ["diff", "up"] }),
  }); sorted = true;
}
const record = (r) => ({
  ids: [["County FIPS", r.c]],
  facts: E.filter((e) => e.c === r.c && e.y > 2020 && e.y < NOW - 1).reverse().map((e) => [`Estimate for ${e.y}`, e.v, "people", 0]).concat([["2020 census count", r.base ?? NONE, "people", 0]], YEARS.filter((y) => y !== state.value.year).map((y) => [`Forecast for ${y}`, F.find((f) => f.c === r.c && f.y === y)?.v ?? NONE, "people", 0])),
  links: [[`${DV}, ${src.publisher}`, src.url], ...E.filter((e) => e.c === r.c && e.y === NOW).map((e) => [`Population estimate, record ${e.id}, U.S. Bureau of Economic Analysis (whole table, ZIP)`, e.url])],
});
const out = () => ALL.filter((c) => facts([c], NOW).diff === null).map((c) => inFull(c));
const cite = () => {
  const v = state.value, r = facts([v.county], v.year), name = inFull(v.county), bea = `U.S. Bureau of Economic Analysis, release of ${fmt.date(E[0].d)}`;
  if (r.diff === null) return `${name} had an estimated ${n(r.now)} people in ${NOW}, ${n(r.last)} ${r.last < 0 ? "fewer" : "more"} than in ${NOW - 1} (${bea}). Its forecast is not on file in the Commons.`;
  const pc = share() ? ` That is ${gapSays(r, true)}% of its 2020 population.` : "", a = `${name} had an estimated ${n(r.now)} people in ${NOW}, ${n(r.diff)} ${r.diff < 0 ? "fewer" : "more"} than the ${n(r.goal)} in the adopted forecast for ${v.year}.${pc}`;
  const b = v.year > NOW ? ` ${r.need > 0 ? `Reaching that forecast takes a gain of ${n(r.need)} people a year; ` : ""}${r.need > 0 ? "from" : "From"} ${NOW - 1} to ${NOW} the county ${r.last < 0 ? "lost" : "gained"} ${n(r.last)}.` : ` From the 2020 census count of ${n(r.base)}, the forecast was a ${r.plan < 0 ? "loss" : "gain"} of ${n(r.plan)} and the estimate is a ${r.got < 0 ? "loss" : "gain"} of ${n(r.got)}.`;
  const rest = L.flat.filter((o) => o.c !== v.county && o.diff !== null).map((o) => `${COUNTIES[o.c]} ${minus(fmt.signed(o.diff, 0))}`).join(", ");
  return `${a}${b} The same difference in the other counties: ${rest} people${out().length ? `; ${out().join(", ")} has no forecast on file` : ""}. Forecast: ${src.publisher}, ${src.title.replace(" Population & Employment Forecasts", "")}, updated ${fmt.date(src.d)}. Estimate: ${bea}, revised every year. Valley Desk Data Commons, ${SNAPSHOT}.`;
};
const source = () => ({
  cite: cite(),
  from: [[link(src.title, src.url), `. ${src.publisher}, updated ${fmt.date(src.d)}.`], [link("Personal Income by County, population line", "https://www.bea.gov/data/income-saving/personal-income-by-county"), `. U.S. Bureau of Economic Analysis, release of ${fmt.date(E[0].d)}.`], link("Measures in the Commons", commons("?view=measures"))],
  counted: ["Residents. The forecast starts from the 2020 census count and gives one figure every five years. The estimate is for the middle of the year.", "Needed each year is the difference divided evenly over the years left. It is arithmetic, not a prediction.", ...(out().length ? [`${out().join(", ")} is left out of the Pennsylvania sums: DVRPC publishes its forecast, but it is not on file here.`] : [])],
  credit: `${src.notice ?? ""} ${src.license ?? ""}`.trim(),
});
const save = () => {
  const v = state.value; fillList();
  download({ file: `growth-against-${v.year}-forecast`, what: `County population against the ${v.year} forecast`, choices: { Forecast: String(v.year), Unit: share() ? "share of the 2020 census count, percent" : "people", "County chosen": inFull(v.county) }, shown: table.says, dates: `2020 census count; ${NOW - 1} and ${NOW} estimates; forecast for ${v.year}`, definitions: ["Difference: estimate minus forecast. Below zero, fewer people than forecast.", "Needed each year: an even split of the difference over the years left, not a prediction.", ...(out().length ? [`${out().join(", ")}: forecast not on file, not zero.`] : [])], source: [`${src.title}, ${src.publisher}, updated ${fmt.date(src.d)}; population line of Personal Income by County, U.S. Bureau of Economic Analysis, release of ${fmt.date(E[0].d)}`, src.url], columns: [...(table.columns ?? COLS()), { id: "base", head: "2020 census count", unit: "people", decimals: 0, value: (r) => r.base ?? NONE, means: "the count the forecast starts from" }], rows: table.rows });
};
let lastColumns; const COLS = () => lastColumns;

function choose(c) { if (c !== state.value.county) state.set({ county: c }); }
function start() {
  for (const c of ALL) {
    const name = h("button", { class: "name", type: "button", "data-county": c }, nameOf(c)), el = h("div", { class: "row", "data-c": c }, name, h("span", { class: "c0" }), h("span", { class: "c1" }), h("button", { class: "diff", type: "button", "data-open": c }), h("span", { class: "gapline" }, gapMark("unreported", 14), h("span", {}, GAP), h("span", { class: "known" })));
    el.onclick = (e) => { choose(c); if (e.target.closest(".diff")) { if (!state.value.list) table.open(acts.list); table.choose(c); } };
    name.onkeydown = (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const all = [...rowsBox.querySelectorAll(".row .name[data-county]")]; all[all.indexOf(name) + d]?.focus(); };
    rowEls.set(c, el); rowsBox.append(el);
  }
  for (const i of [0, 1]) field.append(sums[i] = h("div", { class: "sum" }));
  const pick = (word, items, now, go) => () => openSheet(word, h("div", {}, items.map(([id, label]) => h("button", { class: "k-row", type: "button", "aria-pressed": String(id === now()), onclick: () => { closeSheet(true); go(id); } }, label))));
  yearWord.onclick = pick(yearWord, YEARS.map((y) => [y, String(y)]), () => state.value.year, (year) => state.set({ year }));
  unitWord.onclick = pick(unitWord, [["people", "1,000 people"], ["share", "0.1% of 2020 people"]], () => state.value.unit, (unit) => state.set({ unit }));
  // while the handle is held the rows keep their order; letting go is one step for Back
  let was = null;
  slider.oninput = () => { if (state.value.year === +slider.value) return; if (!was) { was = location.href; held = L.flat.map((r) => r.c); } state.set({ year: +slider.value }, { replace: true }); };
  slider.onchange = () => { if (!was) return; const is = location.href, old = was; was = held = null; if (is !== old) { history.replaceState(null, "", old); history.pushState(null, "", is); } show(); fillList(); };
}

try {
  [F, E, [src]] = await Promise.all([q("forecast"), q("estimate"), q("source")]);
  YEARS = [...new Set(F.map((r) => r.y))].filter((y) => y >= NOW); ALL = [...new Set(E.map((r) => String(r.c)))];
  mend(state, (v) => ({ county: ALL.includes(v.county) ? v.county : "42101", year: YEARS.includes(v.year) ? v.year : NOW, unit: v.unit === "share" ? "share" : "people" }));
  start();
  table = list({ name: "Counties", things: ["county", "counties"], columns: [{ id: "name", head: "County", value: (r) => r.name }], needs: 780, record, where: (c) => rowEls.get(c), onchoose: (c) => c && choose(c), onpoint: (c) => { for (const [k, e] of rowEls) e.classList.toggle("near", k === c); } });
  const set = table.set; table.set = (o) => { if (o.columns) lastColumns = o.columns; return set.call(table, o); };
  acts = corner({ reset: () => state.reset(), source, download: save, list: table }); app.append(acts.el);
  table.onopen = (is) => state.set({ list: is }, { replace: true });
  await document.fonts.ready;
  const render = (v, changed) => { if (changed?.length === 1 && changed[0] === "list") { acts.changed(!state.isDefault()); return; } show(); fillList(); table.choose(v.county); acts.changed(!state.isDefault()); if (changed) { const r = facts([v.county], v.year); announce(r.diff === null ? `${inFull(v.county)}: no forecast on file` : `${COUNTIES[v.county]}: ${apart(r)} against the ${v.year} forecast`); } };
  state.subscribe(render); let w = app.clientWidth, hgt = innerHeight;
  // the one arrival: the stakes stand, and the streets are built from 2020 to now
  show(true);
  if (!still.matches) { const l = cur; cur = { ...l, marks: new Map([...l.marks].map(([c, m]) => [c, { ...m, got: m.got === null ? null : 0 }])) }; show(); }
  fillList(); acts.changed(!state.isDefault());
  if (state.value.list) table.open(acts.list, { quiet: true }); table.choose(state.value.county);
  const fit = () => { if (app.clientWidth === w && Math.abs(innerHeight - hgt) < 90) return; w = app.clientWidth; hgt = innerHeight; show(true); };
  addEventListener("resize", fit); new ResizeObserver(fit).observe(app);
  setTimeout(ready, still.matches ? 0 : 640);
} catch (e) { fail(e); }
