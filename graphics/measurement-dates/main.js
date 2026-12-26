import { q, createState, h, s as S, announce, ready, fail } from "../shared/page.js";
import { corner, link, links, mend, openSheet, closeSheet, find } from "../shared/corner.js";
import { list, download, gap, unavailable } from "../shared/evidence.js";
import { show, short, matches } from "../shared/names.js";
import { GROUPS, FIRST, LAST, LACK, at, key, month, span, brief, join, say, adjusted, unitOf } from "./data.js";
import { stage, wide as widthOf } from "./stage.js";

const $ = (x) => document.querySelector(x), main = $("#page"), rail = $("#rail"), cal = $("#calendar"), svg = $("#bands"), over = $("#over");
const DEF = { patients: "hf", stay: "", hospital: "facility:310014", with: "facility:390111", chosen: "", list: false, only: "" }, state = createState(DEF);
const group = (id) => GROUPS.find((g) => g.id === id), clamp = (v, a, b) => Math.max(a, Math.min(b, v)), text = (n) => n.toLocaleString("en-US");
let hospitals = [], silent = [], rows = [], loaded = "", G = null, table, acts, turn = 0, held = null, later = 0;
/** The month the reader holds against the results, or null when none is chosen. */
const stay = () => held ?? (/^\d{4}-\d\d$/.test(state.value.stay) ? clamp(at(state.value.stay), FIRST, LAST) : null), covers = (r, m = stay()) => m === null || (r.a <= m && r.b >= m), has = (f) => f && f.v !== null;
const SIDE = [["A", "hospital", "--viz-1"], ["B", "with", "--viz-2"]], idOf = (k) => state.value[k === "A" ? "hospital" : "with"], name = (k) => short(idOf(k));
const tally = (k, g) => { const l = rows.filter((r) => (!g || r.g === g) && has(r[k])); return { on: l.filter((r) => covers(r)).length, all: l.length }; };
const lack = (f) => gap(...LACK[f?.why ?? ""]), none = (k, g) => { const w = new Set(rows.filter((r) => r.g === g).map((r) => r[k]?.why ?? "")); return LACK[w.has("few") ? "few" : w.size === 1 ? [...w][0] : ""][1]; };
const place_ = (k) => { const c = hospitals.find((x) => x.id === idOf(k))?.city; return c && !show(idOf(k)).includes(c) ? `, ${c}` : ""; }; // the town once, unless the name has it
const counted = (r, f) => (f.n !== null ? [text(f.n), r.count] : r.id === "PSI_90" ? null : ["", `${r.count}, number ${f.few ? "withheld" : "not in this data"}`]);

/* ---------- the head ---------- */
const months = (n) => `${n} ${n === 1 ? "month" : "months"}`;
function shared(l) { const a = Math.max(...l.map((r) => r.a)), b = Math.min(...l.map((r) => r.b)); return b >= a ? { a, b, n: b - a + 1 } : null; }
/** Under the title: whose results, where and when. A group that neither hospital reports is said here, since it has no band. */
function speak() {
  const g = group(state.value.patients); const towns = [...new Set(["A", "B"].map((k) => hospitals.find((x) => x.id === idOf(k))?.city).filter(Boolean))]; $("#scope").textContent = `Months of care counted in Medicare’s November 2026 results${towns.length ? `, ${towns.join(" and ")}` : ""}`;
  $("#answer").replaceChildren(...(rows.some((r) => r.g === g.id) ? [] : [unavailable({ what: g.title, word: "no figure for either hospital", small: true })]));
}
/** The sentence to cite: the opened result, or every result of the chosen patients, with the months they share and the month that is held. */
function cite() {
  const g = group(state.value.patients), all = rows.filter((r) => r.g === g.id), one = all.find((r) => r.id === state.value.chosen), l = one ? [one] : all, m = stay(), full = (k) => `${show(idOf(k))}${place_(k)}`, both = l.length > 1 ? shared(l) : null;
  const end = "Centers for Medicare & Medicaid Services, Provider Data Catalog, hospital files, November 12, 2026."; if (!all.length) return `${g.title}: no figure for ${full("A")} or ${full("B")}. ${end}`;
  const fig = (r, k) => { const f = r[k]; if (!has(f)) return `${show(idOf(k))} ${lack(f).word}`; const c = counted(r, f)?.filter(Boolean).join(" "); return `${show(idOf(k))} ${say(r.id, f)}${adjusted(r.id) ? ", risk-adjusted" : ""}${c || (one && f.high !== null) ? ` (${[c, one && f.high !== null ? `95% range ${f.low ?? "not given"} to ${f.high}` : ""].filter(Boolean).join("; ")})` : ""}`; };
  return [`${g.title} in Medicare’s hospital results, ${full("A")}, and ${full("B")}.`, ...l.map((r) => `${r.name}, ${span(r.a, r.b)}: ${fig(r, "A")}; ${fig(r, "B")}.`),
    l.length < 2 ? "" : both ? `The ${l.length} results share ${months(both.n)}, ${span(both.a, both.b)}.` : `No month is in all ${l.length} results.`,
    m === null ? "" : `${month(m)} is in the dates of ${l.filter((r) => covers(r)).length} of ${l.length} ${l.length === 1 ? "result" : "results"}${one ? "" : `: ${SIDE.map(([k]) => { const c = tally(k, g.id); return c.all ? `${c.on} of ${c.all} at ${show(idOf(k))}` : `${none(k, g.id)} at ${show(idOf(k))}`; }).join(", ")}`}.`,
    "A month inside a result’s dates does not show that a given stay was counted. Results without dates are left out.", end].filter(Boolean).join(" ");
}
function heads() {
  const g = group(state.value.patients), w = $("#patients"); w.textContent = g.one; w.setAttribute("aria-label", `${g.title}. Change the patients`); document.title = `Dates behind ${g.one} results`;
}
const glyph = (c, holes = 0, full = 2) => S("svg", { width: 44, height: 16, viewBox: "0 0 44 16", "aria-hidden": "true", class: c }, S("path", { class: "body", d: "M8 2H36a6 6 0 0 1 0 12H8A6 6 0 0 1 8 2Z" }), S("path", { class: "ea", d: "M2 8A6 6 0 0 1 8 2H36A6 6 0 0 1 42 8" }), S("path", { class: "eb", d: "M2 8A6 6 0 0 0 8 14H36A6 6 0 0 0 42 8" }), holes ? [0, 1, 2, 3, 4].map((i) => S("circle", { class: full && (i === 1 || i === 2) ? "hole all" : "hole", cx: 10 + i * 6, cy: 8, r: 1.9 })) : null);
function legend() {
  const l = rows.filter((r) => r.g === state.value.patients), dots = l.length > 1 && shared(l), m = stay() !== null, last = Math.max(...rows.map((r) => r.b)), lone = (k, j) => (G.phone ? l : rows).some((r) => has(r[k]) && !has(r[j]));
  const items = [["on", 0, m ? "Its dates include the month" : "A result, as long as its dates"], m && ["off", 0, "Its dates do not"], lone("A", "B") && ["on noB", 0, `Only ${name("A")} has a figure`], lone("B", "A") && ["on noA", 0, `Only ${name("B")} has a figure`], rows.some((r) => !has(r.A) && !has(r.B)) && ["on noA noB", 0, "No figure for either"], ["holes", 5, dots ? (G.phone ? `In all ${l.length}: ${brief(dots.a, dots.b, true)}` : `A month, filled if in all ${l.length}`) : l.length > 1 ? `No month is in all ${l.length}` : "A month", dots ? 2 : 0], G.phone && ["later", 0, `No stays after ${brief(last, last)}`]].filter(Boolean), was = JSON.stringify(items);
  if ($("#key").dataset.was !== was) { $("#key").dataset.was = was; $("#key").replaceChildren(...items.map(([c, holes, t, full]) => h("li", {}, c === "later" ? S("svg", { width: 44, height: 16, "aria-hidden": "true" }, S("rect", { x: 1, y: 1, width: 42, height: 14, fill: "url(#none-yet)" })) : glyph(c, holes, full), t))); }
}

/* ---------- where things stand ---------- */
function measure() {
  const W = main.clientWidth, phone = W < 820, wide = W >= 1100, mx = phone ? 20 : wide ? clamp(W * .062, 60, 100) : 32, lab = phone ? 0 : wide ? 176 : 108, col = phone ? (W - 40) / 2 : wide ? 184 : 162, X0 = mx + lab, X1 = phone ? W - mx : W - mx - 2 * col - (wide ? 26 : 18);
  const x = (m) => X0 + (m - FIRST) / (LAST + 1 - FIRST) * (X1 - X0);
  // Leave a full row for both hospital counts when the widest patient name would touch them.
  const countWidth = 106, countX = (k) => W - mx - countWidth - (k === "A" ? countWidth + 6 : 0);
  const countRow = phone && GROUPS.some((g) => mx + widthOf(g.name, "600 16px") + 8 > countX("A")) ? 26 : 0;
  return { W, phone, wide, mx, lab, countWidth, countX, countRow, col, X0, X1, x, month: (px) => clamp(Math.floor(FIRST + (px - X0) / (X1 - X0) * (LAST + 1 - FIRST)), FIRST, LAST), cell: (k) => (phone ? mx + (k === "B" ? col : 0) : X1 + (wide ? 26 : 18) + (k === "B" ? col : 0)) };
}
function plan() {
  const out = [], open = state.value.patients, P = 6; let y = G.phone ? 8 : 16;
  for (const g of [...GROUPS].sort((p, q) => (q.id === open) - (p.id === open))) { // the chosen patients first, the rest in their order
    const l = rows.filter((r) => r.g === g.id), on = g.id === open; if (!l.length) continue;
    if (!on) { const up = G.phone ? 26 + G.countRow : 0, tall = Math.max(l.length * P, G.phone ? 6 : 24), top = y + up + (tall - l.length * P) / 2; out.push({ g, l, on, y, up, tall: tall + up, bands: l.map((r, i) => ({ r, y: top + i * P + 2, h: 1 })) }); y += tall + up + (G.phone ? 14 : 8); continue; }
    const n = l.length, up = 30 + G.countRow, gapy = G.phone ? 12 : n <= 5 ? 12 : 6, top = y + up; let ry = top;
    const fits = l.map((r) => { const w = widthOf(r.name); return [w + 26 < G.x(r.b + 1) - G.x(r.a), G.x(r.a) - 13 - w > G.X0]; }), all = [0, 1].findIndex((i) => fits.every((f) => f[i])); // names stand alike where they can
    const bands = l.map((r, i) => {
      const lost = SIDE.some(([k]) => has(r[k]) && r[k].n === null && r.id !== "PSI_90"), b = { r, top: ry };
      // a name stands inside its band, before it, or above it: whichever has the room
      if (G.phone) { const two = widthOf(r.name) + widthOf(brief(r.a, r.b, true), "400 13px") + 14 > G.W - 40; Object.assign(b, { head: two ? 40 : 22, two, bh: 24, cells: (lost ? 52 : 38) + (G.col < 160 ? 17 : 0), spot: "row" }); b.tall = b.head + 26 + b.cells; b.y = ry + b.head + 12; }
      else { const inside = all === 0 || (all < 0 && fits[i][0]), before = !inside && (all === 1 || fits[i][1]); b.spot = inside ? "in" : before ? "before" : "above"; b.bh = n <= 5 ? 54 : inside || lost ? 44 : 38; b.head = b.spot === "above" ? 22 : 0; b.tall = b.head + b.bh; b.y = ry + b.head + b.bh / 2; }
      b.h = b.bh / 2; ry += b.tall + gapy; return b;
    }), tall = ry - y, both = n > 1 ? shared(l) : null, foot = both && !G.phone ? 26 : 0;
    out.push({ g, l, on, y, up, tall: tall + foot, bands, both: both && { ...both, top: bands[0].y - bands[0].h, foot: G.phone ? bands.at(-1).y + 16 : y + tall - 2 } }); y += tall + foot + (G.phone ? 10 : 22);
  }
  return { out, H: y + 8 };
}

const st = stage({ svg, over, press: { group: (id) => { if (id !== state.value.patients) state.set({ patients: id, chosen: "", only: "" }); }, band: (id) => pick(id), count: (k, g) => records(k, g) } });
function pick(id) { state.set({ chosen: id, list: true, only: "" }); table.open(acts.list, { quiet: true }); table.choose(id); clear(id); }
/** A list along the foot must not lie over the band it was opened from. */
function clear(id) { if (main.clientWidth < innerWidth - 40) return; const e = st.where(id); if (e) scrollBy({ top: e.getBoundingClientRect().top - rail.offsetHeight - 14, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
function records(k, g) { state.set({ only: `${k}.${g || "every"}`, list: true, chosen: "", ...(g ? { patients: g } : {}) }); table.open(acts.list, { quiet: true }); }

function draw(ms = 560) {
  G = measure(); main.classList.toggle("phone", G.phone); main.classList.toggle("wide", G.wide); main.classList.toggle("tall", G.phone && SIDE.some(([k]) => widthOf(name(k), "600 16px") > G.col - 14)); main.style.setProperty("--mx", `${G.mx}px`); main.style.setProperty("--dates", `${G.lab - 8}px`); main.style.setProperty("--k-margin", `${G.mx}px`);
  heads(); const p = plan(), last = Math.max(...rows.map((r) => r.b)); drawRail();
  st.draw({ G, ...p, last, chosen: state.value.chosen, say, adjusted, has, lack, counted, brief, colors: SIDE, show: { A: show(idOf("A")), B: show(idOf("B")) }, name: { A: name("A"), B: name("B") }, span }, ms); mark();
}
/** What follows the stay: nothing moves to another place, so this is quick enough for a drag. */
function mark() {
  const m = stay(); st.mark({ m, covers, tally, none, name: { A: name("A"), B: name("B") } }); speak(); place(); legend();
  for (const [k] of SIDE) { const t = tally(k), b = $(`#sum-${k}`); if (b) { b.textContent = m === null ? `${t.all} results` : `${t.on} of ${t.all} results`; b.setAttribute("aria-label", m === null ? `${t.all} results at ${show(idOf(k))}. Show them` : `${t.on} of ${t.all} results at ${show(idOf(k))} include ${month(m)}. Show them`); } }
}

/* ---------- the rail: the stay, the years, the two hospitals ---------- */
/** Where the marker waits before a month is chosen: the middle of the months the open results share. */
const rest = () => { const l = rows.filter((r) => r.g === state.value.patients), z = (l.length && shared(l)) || { a: l[0]?.a ?? FIRST, b: l.at(-1)?.b ?? LAST }; return Math.floor((z.a + z.b) / 2); };
/** The page follows at once; the address is written when the month settles, since browsers limit how often it may change. */
const hold = (m, wait = 220) => { held = m; mark(); clearTimeout(later); later = setTimeout(settle, wait); };
const settle = () => { clearTimeout(later); const m = held; if (m === null) return; held = null; if (key(m) !== state.value.stay) state.set({ stay: key(m) }, { replace: state.value.stay !== "" }); };
const step = (d) => hold(stay() === null ? rest() : clamp(stay() + d, FIRST, LAST));
const handle = h("div", { id: "stay", role: "slider", tabindex: 0, "aria-label": "Month to look for in the results", "aria-valuemin": FIRST, "aria-valuemax": LAST, onkeydown: (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -12, PageUp: 12, Home: -999, End: 999 }[e.key]; if (d) { e.preventDefault(); step(d); } } }, h("span", { id: "when" }));
const grip = h("div", { id: "grip", "aria-hidden": "true" }, h("i"));
const block = h("div", { id: "block" }, h("button", { id: "earlier", type: "button", "aria-label": "One month earlier", onclick: () => step(-1) }, h("i", { class: "arrow back" })), handle, h("button", { id: "later", type: "button", "aria-label": "One month later", onclick: () => step(1) }, h("i", { class: "arrow" })), h("button", { id: "drop", type: "button", "aria-label": "Take the month away", onclick: () => { held = null; clearTimeout(later); state.set({ stay: "" }); handle.focus({ preventScroll: true }); } }, h("i", { class: "cross" })));
const years = h("div", { id: "years", "aria-hidden": "true" }), sides = h("div", { id: "sides" });
function drawRail() {
  if (!block.isConnected) rail.append(years, grip, block, sides);
  years.replaceChildren(...[2021, 2022, 2023, 2024, 2025, 2026].map((y) => h("span", { style: { left: `${G.x(Math.max(FIRST, y * 12))}px` } }, G.x(6) - G.x(0) < 46 && y === 2021 ? "’21" : y)));
  sides.replaceChildren(...SIDE.map(([k, , c]) => h("div", { class: `side ${k}`, style: { "--k-on": `var(${c})`, left: `${G.cell(k)}px`, width: `${G.col - 12}px` } }, h("button", { id: `name-${k}`, class: `k-word${SIDE.some(([j]) => widthOf(name(j), "600 22px") > G.col - 12) ? " slim" : ""}`, type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `${show(idOf(k))}. Change this hospital`, onclick: (e) => choose(k, e.currentTarget) }, name(k)), h("button", { id: `sum-${k}`, class: "sum", type: "button", onclick: () => records(k, "") }))));
}
function place() {
  const real = stay(), m = real ?? rest(), X = G.x(m + .5); $("#drop").hidden = real === null; const l = rows.filter((r) => r.g === state.value.patients), on = l.filter((r) => covers(r)).length;
  $("#when").textContent = real === null ? "Which results cover a month?" : G.phone ? `${brief(m, m)}: covered by ${on} of ${l.length}` : `${month(m)}: covered by ${on} of ${l.length} ${l.length === 1 ? "result" : "results"}`; const w = block.offsetWidth; grip.style.left = `${X}px`; rail.classList.toggle("held", real !== null);
  for (const y of years.children) { const x = parseFloat(y.style.left); y.style.visibility = real !== null && X > x - 4 && X < x + 42 ? "hidden" : ""; } block.style.left = `${clamp(X - w / 2, G.phone ? 8 : G.mx, (G.phone ? G.W - 8 : G.X1 + 2) - w)}px`;
  handle.setAttribute("aria-valuenow", m); handle.setAttribute("aria-valuetext", real === null ? "No month chosen" : month(m)); $("#earlier").disabled = m <= FIRST; $("#later").disabled = m >= LAST;
}
/* Pull the stay from anywhere on the calendar. A press that does not travel stays a press. */
function pull(node, now) {
  let from = null, moving = false;
  node.addEventListener("pointerdown", (e) => { if (e.button || e.target.closest("button#earlier, button#later, button#drop, #sides, .count")) return; from = { x: e.clientX, m: stay() ?? rest(), id: e.pointerId }; moving = false; });
  node.addEventListener("pointermove", (e) => {
    if (!from || e.pointerId !== from.id) return; if (!moving) { if (Math.abs(e.clientX - from.x) < 6) return; moving = true; node.setPointerCapture(e.pointerId); main.classList.add("pulling"); }
    const left = main.getBoundingClientRect().left, m = now ? G.month(G.x(from.m + .5) + e.clientX - from.x) : G.month(e.clientX - left); if (m !== stay()) hold(m, 60000);
  });
  const end = () => { if (moving) { settle(); main.classList.remove("pulling"); addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true }); setTimeout(() => dispatchEvent(new Event("k-none")), 0); } from = null; moving = false; };
  node.addEventListener("pointerup", end); node.addEventListener("pointercancel", () => { settle(); from = null; moving = false; main.classList.remove("pulling"); });
}

/* ---------- choosing ---------- */
function choosePatients(by) {
  const row = (g) => { const [a, b] = ["A", "B"].map((k) => tally(k, g.id)); return h("button", { class: "k-row pat", type: "button", "aria-pressed": String(g.id === state.value.patients), onclick: () => { closeSheet(true); state.set({ patients: g.id, chosen: "", only: "" }); } }, h("span", {}, g.title), h("span", { class: "n A" }, a.all || none("A", g.id)), h("span", { class: "n B" }, b.all || none("B", g.id))); };
  openSheet(by, h("div", {}, h("div", { class: "pat top" }, h("span", {}, "Results"), h("span", { class: "n A" }, name("A")), h("span", { class: "n B" }, name("B"))), GROUPS.filter((g) => rows.some((r) => r.g === g.id) || g.id === state.value.patients).map(row)), { dock: true });
}
const HOW = { former: "Formerly", holds: "Includes", "part of": "Part of", number: "Medicare number" };
function choose(k, by) {
  const box = h("div", { class: "hosps" }), other = idOf(k === "A" ? "B" : "A"), every = [...hospitals, ...silent], ids = every.map((x) => x.id);
  const fill = (t) => { const hits = matches(t, ids, { words: (id) => [every.find((x) => x.id === id).county].filter(Boolean) }), l = hits.filter((x) => !silent.some((y) => y.id === x.id));
    if (t && hits.length && l[0] !== hits[0]) { box.replaceChildren(h("p", { class: "none" }, `${show(hits[0].id)}: no figure in these files`)); return; } // the hospital asked for is named, and Enter does not choose another
    box.replaceChildren(...(l.length ? l.map(({ id, by: was, how }) => h("button", { class: "k-row", type: "button", "aria-pressed": String(id === idOf(k)), onclick: () => { closeSheet(true); swap(k, id, other); } }, h("span", {}, show(id), was ? h("small", {}, `${HOW[how] ?? "Also"} ${was}`) : null), h("small", { class: "county" }, hospitals.find((x) => x.id === id).county ?? ""))) : [h("p", { class: "none" }, "No hospital with results has that name")])); };
  const f = find({ placeholder: "Hospital, former name or county", "aria-label": "Find a hospital", oninput: () => fill(f.input.value) }); fill("");
  openSheet(by, h("div", { style: { "--k-on": `var(${k === "A" ? "--viz-1" : "--viz-2"})` } }, f.el, box), { dock: true, focus: f.input });
}
function swap(k, id, other) { const [mine, theirs] = k === "A" ? ["hospital", "with"] : ["with", "hospital"]; if (id === idOf(k)) return; state.set({ [mine]: id, ...(id === other ? { [theirs]: idOf(k) } : {}), only: "" }); }

/* ---------- list, source, download ---------- */
const cell = (r, k) => (has(r[k]) ? r[k].v : lack(r[k])), many = (r, k) => (has(r[k]) ? r[k].n ?? gap(r.id === "PSI_90" ? "na" : "unreported", r[k].few ? "withheld" : r.id === "PSI_90" ? "does not apply" : "not in this data") : lack(r[k]));
const columns = () => [
  { id: "name", head: "Patients and result", value: (r) => `${group(r.g).slim ?? group(r.g).name}: ${r.name}`, width: 220 },
  ...SIDE.flatMap(([k]) => [{ id: `v${k}`, head: name(k), value: (r) => cell(r, k), show: (v, r) => (has(r[k]) ? say(r.id, r[k]).replace(/(over|under) expected$/, "$1") : null) ?? lack(r[k]).word, means: `result published for ${show(idOf(k))}, in the unit named in its own column`, width: 104, always: true }]),
  { id: "dates", head: "Dates of care", value: (r) => r.s, show: (v, r) => brief(r.a, r.b), order: ["earliest first", "latest first"], width: 178 },
  ...SIDE.map(([k]) => ({ id: `n${k}`, head: `Counted, ${name(k)}`, value: (r) => many(r, k), show: (v, r) => (has(r[k]) && r[k].n !== null ? `${text(r[k].n)} ${r.count}` : many(r, k).word), means: `stays, cases, surveys or days counted at ${show(idOf(k))}, as the unit column says` })),
];
/** What the row does not say: Medicare's own name for it, its range and comparison, and the file. */
function record(r) {
  const facts = [], urls = new Set();
  for (const [k] of SIDE) { const f = r[k]; if (!f) continue; if (has(f) && f.high !== null) facts.push([`95% range, ${name(k)}`, `${f.low ?? "not given"} to ${f.high}`]); if (f.than) facts.push([`Medicare’s comparison, ${name(k)}`, f.than]); if (has(f) && f.back) facts.push([`Patients who came back, ${name(k)}`, `${text(f.back[0])} of ${text(f.back[1])}`]); if (!has(f) && f.notes) facts.push([`Medicare’s note, ${name(k)}`, f.notes]); urls.add(f.url); }
  const label = (r.A ?? r.B).l; return { ids: SIDE.map(([k]) => ["Medicare number", idOf(k).split(":")[1], name(k)]), facts: [["Medicare’s name", /HRRP$/.test(label) ? "Excess readmission ratio, 1 is what Medicare expects" : label], ...(adjusted(r.id) ? [["Kind of rate", "Risk-adjusted"]] : []), ...facts], links: [...urls].map((u) => ["Medicare’s file", u]) };
}
const picked = () => { const [k, g] = state.value.only.split("."); return /^[AB]$/.test(k) && (g === "every" || group(g)) ? { k, g: g === "every" ? "" : g } : null; };
function fillList() {
  const o = picked(), l = o ? rows.filter((r) => (!o.g || r.g === o.g) && has(r[o.k]) && covers(r)) : rows;
  table.set({ rows: l, total: o ? rows.length : undefined, columns: columns(), chosen: state.value.chosen || null, only: o ? { says: `${o.g ? `${group(o.g).name} results` : "Results"} at ${name(o.k)}${stay() === null ? "" : ` that include ${month(stay())}`}`, clear: () => state.set({ only: "" }) } : null });
}
const source = () => ({ cite: cite(), from: ["Medicare’s hospital files, November 12, 2026:", links([["Complications and deaths", "https://data.cms.gov/provider-data/dataset/ynj2-r877"], ["Unplanned hospital visits", "https://data.cms.gov/provider-data/dataset/632h-zaca"], ["Readmissions penalty", "https://data.cms.gov/provider-data/dataset/9n3s-kdb3"], ["Timely and effective care", "https://data.cms.gov/provider-data/dataset/yv7e-xc69"], ["Maternal health", "https://data.cms.gov/provider-data/dataset/nrdb-3fcy"], ["Infections", "https://data.cms.gov/provider-data/dataset/77hc-ibv8"], ["Patient survey", "https://data.cms.gov/provider-data/dataset/dgck-syfz"], ["Psychiatric units", "https://data.cms.gov/provider-data/dataset/q9vs-r7wp"], ["Cancer hospitals", "https://data.cms.gov/provider-data/dataset/z8ax-x9j1"]])],
  counted: [`Every result about patients that has dates of care, for either hospital. The survey counts as ten. ${hospitals.length} hospitals in the nine counties have at least one; ${silent.length} more are in the files without a figure.`, "Left out: the star rating, which has no dates; payment changes; staff flu shots; what a hospital says of its own practices; rehabilitation and long-term care hospitals; the VA’s own quarterly files; Fox Chase’s prostate surgery score, which has no unit in the file.", "A month inside the dates does not show that a given stay was counted. Medicare results cover Medicare patients; some others use a sample.", "Days back in hospital: emergency, observation and inpatient days within 30 days, above or below what Medicare expects."],
  marks: [], credit: "Centers for Medicare & Medicaid Services (CMS)." });
const save = () => download({ file: `hospital-results-dates-${state.value.hospital.split(":")[1]}-${state.value.with.split(":")[1]}`, what: "Dates of care behind each published hospital result", choices: { Hospitals: `${show(idOf("A"))} (${idOf("A").split(":")[1]}) and ${show(idOf("B"))} (${idOf("B").split(":")[1]})`, "Stay in": stay() === null ? "no month chosen" : month(stay()), "Patients on the page": group(state.value.patients).title }, shown: table.says, dates: `${span(Math.min(...rows.map((r) => r.a)), Math.max(...rows.map((r) => r.b)))}, published November 12, 2026`,
  definitions: ["A month inside a result’s dates does not show that a given stay was counted.", "Star ratings, payment changes and results without dates are left out."], source: ["Centers for Medicare & Medicaid Services, Provider Data Catalog, hospital files", "https://data.cms.gov/provider-data/topics/hospitals"], rows: table.rows,
  columns: [...columns().filter((c) => c.id !== "dates").map(({ show: _, ...c }) => c), { id: "from", head: "First day", unit: "date", value: (r) => r.s }, { id: "to", head: "Last day", unit: "date", value: (r) => r.e }, { id: "unit", head: "Unit of the result", value: (r) => unitOf(r.id, (has(r.A) ? r.A : r.B).u) }, { id: "of", head: "What is counted", value: (r) => r.count }, ...(stay() === null ? [] : [{ id: "in", head: `Dates include ${month(stay())}`, value: (r) => (covers(r) ? "yes" : "no") }]), ...SIDE.map(([k]) => ({ id: `u${k}`, head: `File, ${name(k)}`, value: (r) => r[k]?.url ?? "no row" }))] });

/** The chosen patients stand first: bring that place into view when the page has been read past it. */
function show_() { const top = cal.getBoundingClientRect().top - rail.offsetHeight; if (top < -4) scrollTo({ top: G.phone ? 0 : scrollY + top, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
async function load() {
  const { hospital, with: b } = state.value, want = `${hospital} ${b}`; if (want === loaded) return true; const mine = ++turn, raw = await q("results", { a: hospital, b }); if (mine !== turn) return false;
  rows = join(raw, hospital, b); loaded = want; return true;
}
try {
  const everyone = (await q("hospitals")).sort((a, b) => show(a.id).localeCompare(show(b.id))); hospitals = everyone.filter((x) => x.has); silent = everyone.filter((x) => !x.has); const known = (id) => hospitals.some((x) => x.id === id);
  mend(state, (v) => { const a = known(v.hospital) ? v.hospital : DEF.hospital; let b = known(v.with) ? v.with : DEF.with; if (a === b) b = a === DEF.with ? DEF.hospital : DEF.with; return { hospital: a, with: b, patients: group(v.patients) ? v.patients : "hf", stay: stay() === null ? "" : key(stay()) }; });
  await load(); if (state.value.chosen && !rows.some((r) => r.id === state.value.chosen)) state.set({ chosen: "" }, { replace: true });
  table = list({ name: "Results", things: ["result", "results"], columns: columns(), sort: ["name", "up"], needs: 860, search: (r) => [r.id, r.A?.l ?? "", r.B?.l ?? ""], record, where: (id) => st.where(id), onchoose: (id) => { const r = rows.find((x) => x.id === id); state.set({ chosen: id ?? "", ...(r ? { patients: r.g } : {}) }); }, onpoint: (id) => st.light(id) });
  acts = corner({ list: table, reset: () => { state.reset(); announce("Reset"); }, source, download: save, held: true }); main.append(acts.el);
  table.onopen = (is) => { if (is !== state.value.list) state.set({ list: is, ...(is ? {} : { only: "" }) }, { replace: true }); };
  $("#patients").onclick = (e) => choosePatients(e.currentTarget); pull(cal, false); pull(handle, true); pull(grip, true); rail.addEventListener("click", (e) => { if (e.target === rail || e.target.closest("#years")) { const x = e.clientX - main.getBoundingClientRect().left; if (x > G.X0 && x < G.X1) hold(G.month(x), 0); } });
  draw(0); fillList(); if (state.value.list) table.open(acts.list, { quiet: true }); acts.changed(!state.isDefault());
  state.subscribe(async (v, changed) => {
    acts.changed(!state.isDefault()); if (changed === null) { held = null; clearTimeout(later); } const only = (...k) => changed && changed.every((x) => k.includes(x));
    if (only("list")) return; if (only("stay")) { mark(); if (v.only) fillList(); return; }
    if (!(await load())) return; if (changed === null) { if (v.list) table.open(acts.list, { quiet: true }); else table.close?.(); } draw(); fillList(); if (changed === null || changed.includes("patients")) show_();
  });
  let W = main.clientWidth; const fit = () => { if (main.clientWidth !== W) { W = main.clientWidth; draw(0); } }; addEventListener("resize", fit); new ResizeObserver(fit).observe(main);
  await document.fonts.ready; draw(0); ready();
} catch (e) { fail(e); }
