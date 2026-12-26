import { filingNote } from "../shared/filing-order.js";
// Charity care and community benefit: every square is one million dollars. On the ground, a hospital is as wide as its spending; line by line, two hospitals face each other with what others paid left open.
import { createState, h, s, ready, fail, announce } from "../shared/page.js";
import { corner, link, mend, openSheet, closeSheet, find } from "../shared/corner.js";
import { list, download, figure, agree, isGap, nearest } from "../shared/evidence.js";
import { KINDS, ALL, PENN, BLANK, kindOf, load, net, share, bill, odd, look, elsewhere, reported, span, day } from "./data.js";
import { ground, between, lines, deep, squares } from "./field.js";

const A = "232825878", B = "232829095", still = matchMedia("(prefers-reduced-motion: reduce)");
const state = createState({ filer: A, with: B, purpose: "care", year: 2025, order: "size", view: "ground", penn: false, list: false });
const app = document.querySelector("#app"), ruler = document.createElement("canvas").getContext("2d");
const wide = (t, px, w = 400) => { ruler.font = `${w} ${px}px "IBM Plex Sans"`; return ruler.measureText(t).width; };
/** Money in one form everywhere: millions with a decimal, and from a billion on as billions, to the same million. */
const M = (v) => (isGap(v) ? figure(v) : v === 0 ? "$0" : v >= 999.95e6 ? `$${(v / 1e9).toFixed(v >= 1e10 ? 2 : 3)}B` : figure(v, "$M", 1)), P = (v) => (isGap(v) ? figure(v) : figure(v, "%", 2));
const PLACE = "Philadelphia area, PA and NJ";
let db, now, hot = null, last = "", arrived = false;

/* ---------- what stands on the page ---------- */
const word = (act, label, run) => h("button", { type: "button", class: "k-word", "data-act": act, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": label, onclick: run });
const kindWord = word("purpose", null, () => kinds()), yearWord = word("year", null, () => years()), orderWord = word("order", null, () => orders());
const when = h("p", { class: "when" }, h("span", { class: "place" }, "Hospital tax returns, Philadelphia area, "), "fiscal years ended ", yearWord);
/** The two drawings, each as itself, small: every return, and what others paid the two compared. */
const door = (act, view) => h("button", { type: "button", class: "door", "data-act": act, "data-to": view, onclick: () => { if (state.value.view === view) return; state.set({ view }); if (size === "phone") doors.scrollIntoView({ block: "start" }); } });
const toAll = door("all", "ground"), toPaid = door("view", "lines"), doors = h("div", { class: "doors", role: "group", "aria-label": "Drawing" }, toAll, toPaid);
const figures = h("table", { class: "figures", id: "answer" });
const head = h("header", { class: "head" }, h("div", { class: "title" }, h("h1", {}, kindWord), when, doors), figures);
const canvas = h("canvas", { "aria-hidden": "true" }), under = s("svg", { class: "ink", "aria-hidden": "true" }), ink = s("svg", { class: "ink", "aria-hidden": "true" }), touch = h("div", { class: "touch", role: "group" }), field = h("div", { class: "field" }, under, canvas, ink, touch);
const one = h("span", { class: "one" }), breadth = h("span", { class: "one" }), height = h("span", { class: "one tallness" }, h("i", { class: "height" }), "Height: share of spending"), open = h("span", { class: "one open", hidden: true }, h("i"), "$1 million paid by others"), hollow = h("span", { class: "one hollow", hidden: true }, s("svg", { width: 12, height: 12, "aria-hidden": "true" }, s("rect", { class: "blank", x: .5, y: .5, width: 11, height: 11 })), "Left blank"), pennAct = h("button", { type: "button", class: "ev-act", "data-act": "penn", onclick: () => state.set({ penn: !state.value.penn }) });
const foot = h("div", { class: "foot" }, h("span", { class: "order" }, orderWord), one, breadth, height, hollow, open, pennAct);
const paint = squares(canvas);

/* ---------- the list: the same returns ---------- */
const val = (r, k) => net(r, k) ?? BLANK, part = (r, k) => share(r, k) ?? BLANK;
const paidOf = (r, k) => bill(r, k).paid ?? BLANK, costOf = (r, k) => bill(r, k).cost ?? BLANK, over = (r) => KINDS.filter((k) => bill(r, k.id).over);
let table, acts;
const columnsFor = (k) => [
  { id: "name", head: "Hospital filer", value: (r) => r.name },
  { id: "share", head: k.name, unit: "%", of: "of spending", decimals: 2, value: (r) => part(r, k.id), means: `${k.name} (${k.form}, net expense) divided by total expenses on the same return` },
  { id: "money", head: k.name, unit: "$M", decimals: 1, show: M, value: (r) => val(r, k.id), means: `${k.form}, net community benefit expense` },
  ...(k === ALL ? [] : [{ id: "all", head: "All benefit", unit: "%", of: "of spending", decimals: 2, value: (r) => part(r, "total"), means: "Total community benefit, line 7k, divided by total expenses on the same return" }]),
  { id: "paid", head: "Paid by others", unit: "$M", of: "all eight kinds", show: M, value: (r) => paidOf(r, "total"), means: "Payments received towards all eight kinds, line 7k, as filed" },
  { id: "spent", head: "Spent", unit: "$M", decimals: 1, show: M, value: (r) => r.spent, means: "Total expenses, Form 990" },
  { id: "end", head: "Year ended", unit: "date", value: (r) => r.end },
];
const record = (r) => ({
  ids: [["EIN", r.id], ["Return", r.object]],
  facts: [["Filed as", r.filed], ...(r.listed.length > 1 ? [["Hospitals here, listed on this return", r.listed.join(", ")]] : r.covers.length > 1 && !r.listed.length && r.id !== PENN ? [["Hospitals under this name today", r.covers.join(", ")]] : []), ...(r.id === PENN ? [["Covers", "The whole university, with its hospital"]] : []), ...over(r).map((k) => [k.name, `${M(paidOf(r, k.id))} paid by others, above the ${M(costOf(r, k.id))} cost, and $0 filed`]), ["Months covered", r.months], ...(r.others ? [["Returns filed for this year", `${r.others + 1}, latest shown`]] : []),
    ...(r.v.total.pct === undefined ? [] : [["All benefit, as a share printed on the return", 100 * r.v.total.pct, "%"]]),
    ...(r.id === PENN ? db.hup.filter((x) => x.period.split("/")[1] === r.end).map((x) => ["Hospital of the University of Pennsylvania alone, charity care on its Medicare cost report", M(x.charity)]) : [])],
  links: !r.url ? [] : /\.zip$/.test(r.url) ? [[`IRS archive of many returns (ZIP). Look for ${r.object}_public.xml`, r.url]] : [[/\.xml$/.test(r.url) ? "This return as filed with the IRS (XML)" : "This return as filed with the IRS", r.url]],
  more: h("div", {}, h("table", { class: "past" }, h("caption", {}, "Community benefit on this return"), h("thead", {}, h("tr", {}, h("td"), ...["Left to hospital", "Paid by others", "Cost"].map((x) => h("th", { scope: "col" }, x)))),
      h("tbody", {}, [...KINDS, ALL].map((k) => h("tr", { class: k === ALL ? "sum" : null }, h("th", { scope: "row" }, k.name), ...(net(r, k.id) === undefined && bill(r, k.id).cost === undefined ? [h("td", { colspan: 3, class: "blank" }, "left blank")] : [val(r, k.id), paidOf(r, k.id), costOf(r, k.id)].map((v) => h("td", {}, M(v)))))))),
    h("table", { class: "past" }, h("caption", {}, `${kindOf(now.kind.id).name}, every year`), h("tbody", {}, db.list.map((y) => [y, db.years.get(y).get(r.id)]).filter(([, x]) => x).map(([y, x]) => h("tr", { "aria-current": y === now.year ? "true" : null }, h("th", { scope: "row" }, day(x.end, { month: "short", year: "numeric" })), h("td", {}, P(part(x, now.kind.id))), h("td", {}, M(val(x, now.kind.id)))))))),
});
function makeList() {
  const columns = columnsFor(kindOf("care"));
  for (const c of columns) if (c.id === "share" || c.id === "money") { Object.defineProperty(c, "head", { get: () => now?.kind.name ?? "Charity care" }); Object.defineProperty(c, "means", { get: () => now?.kind.form }); c.value = (r) => (c.id === "share" ? part(r, now.kind.id) : val(r, now.kind.id)); }
  table = list({ name: "Returns", things: ["return", "returns"], columns, sort: ["share", "down"], needs: 720, record, search: (r) => `${r.filed} ${r.tags.map((x) => x.text).join(" ")} ${r.id}`,
    where: (id) => touch.querySelector(`[data-filer="${id}"]`), onchoose: (id) => { if (id && id !== now.a && id !== now.b) state.set({ with: id }); }, onpoint: (id) => { hot = id; label(); } });
  acts = corner({ reset: () => state.reset(), source, download: save, list: table });
  table.onopen = (is) => state.set({ list: is }, { replace: true });
}
function save() {
  const k = now.kind, all = [...KINDS, ALL], rows = table.rows;
  const uneven = rows.flatMap((r) => { const off = KINDS.filter((x) => { const b = bill(r, x.id); return b.paid !== undefined && b.net !== undefined && Math.abs(b.cost - b.paid - b.net) > 2; }); return off.length ? [`${r.name}, ${off.map((x) => x.name).join(" and ")}`] : []; });
  download({ file: `community-benefit-${k.id}-${now.year}`, what: "Community benefit reported by hospital filers, Form 990 Schedule H", choices: { Place: PLACE, Compared: now.duo.map((x) => db.names.get(x.id)).join(" and "), Benefit: k.name, "Fiscal years ended": now.span }, shown: table.says, dates: `Fiscal years ended ${now.span}`,
    definitions: ["Net expense is what each kind of benefit cost less payments received for it, as the filer reported it. Bad debt and Medicare shortfalls are not in it.", "Left blank means the filer left the line empty. It is not zero.", ...(uneven.length ? [`All figures are as filed. Cost less payments does not equal the net expense on these lines, and so in these filers’ totals, as where payments above the cost are entered as $0: ${uneven.join("; ")}.`] : []), "Shares divide by total expenses on the same return.", "The University of Pennsylvania return covers the whole university.", `Parents of these hospitals, a separate university and organizations mostly outside the region, ${db.left} filers, are left out.`],
    source: ["Internal Revenue Service, Form 990 and Schedule H, Part I, line 7", db.source.source_url], rows,
    columns: [{ id: "n", head: "Hospital filer", value: (r) => r.name }, { id: "f", head: "Filed as", value: (r) => r.filed }, { id: "e", head: "EIN", value: (r) => r.id }, { id: "p0", head: "Year began", unit: "date", value: (r) => r.period.split("/")[0] }, { id: "p1", head: "Year ended", unit: "date", value: (r) => r.end }, { id: "s", head: "Spent", unit: "$", value: (r) => r.spent, means: "Total expenses, Form 990" },
      ...all.flatMap((x) => [{ id: `${x.id}n`, head: x.name, unit: "$", value: (r) => val(r, x.id), means: x.form }, { id: `${x.id}c`, head: `${x.name}, cost before payments`, unit: "$", value: (r) => costOf(r, x.id) }, { id: `${x.id}b`, head: `${x.name}, paid by others`, unit: "$", value: (r) => paidOf(r, x.id) }, { id: `${x.id}s`, head: `${x.name}, share of spending`, unit: "%", value: (r) => part(r, x.id) }]),
      { id: "o", head: "IRS return number", value: (r) => r.object }, { id: "u", head: "Return", value: (r) => r.url ?? "" }] });
}
function source() {
  return { cite: cite(), from: [["Internal Revenue Service, ", link("Form 990 and Schedule H", db.source.source_url), ", Part I, line 7. Returns read from public copies of IRS files."]],
    counted: ["What each kind of benefit cost the filer, less payments received for it, by the form’s own rules. Bad debt and Medicare shortfalls are not in it.", `${now.kind.name}: ${now.kind.means.toLowerCase().replace("medicaid", "Medicaid")}. ${now.kind.form}.`, `${db.latest.length} filers with a hospital in Philadelphia, Bucks, Chester, Delaware, Montgomery, Burlington, Camden, Gloucester or Mercer County. One can run several hospitals. For-profit and government hospitals do not file.`, `Left out, because they repeat these hospitals’ money or report hospitals mostly elsewhere: ${db.left} filers that are parents, a separate university or outside organizations. ${filingNote} June and December year-ends within twelve months stand together.`] };
}

/* ---------- choices ---------- */
const row = (on, run, ...kids) => h("button", { type: "button", class: "k-row", "aria-pressed": String(on), onclick: () => { closeSheet(true); run(); } }, ...kids);
const pairHead = () => h("div", { class: "pick head" }, h("span"), ...now.duo.map((x) => h("span", { class: "n" }, db.short.get(x.id))));
function kinds() {
  openSheet(kindWord, h("div", { class: "picks" }, pairHead(), [...KINDS, ALL].map((k) => row(k === now.kind, () => state.set({ purpose: k.id }), h("span", { class: "pick" }, h("span", {}, k.name), ...now.duo.map(({ r }) => h("span", { class: "n" }, r ? P(part(r, k.id)) : "no return")))))));
}
function years() {
  openSheet(yearWord, h("div", { class: "picks" }, pairHead(), db.list.map((y) => { const m = db.years.get(y); return row(y === now.year, () => state.set({ year: y }), h("span", { class: "pick" }, h("span", {}, `${brief(span([...m.values()]))}${m.size < db.latest.length * .6 ? `, ${m.size} returns` : ""}`), ...now.duo.map(({ id }) => h("span", { class: "n" }, m.get(id) ? P(part(m.get(id), now.kind.id)) : "no return")))); })));
}
const ORDERS = { size: "Largest spending first", share: "Highest share first" };
function orders() { openSheet(orderWord, h("div", {}, Object.entries(ORDERS).map(([id, t]) => row(id === state.value.order, () => state.set({ order: id }), t)))); }
function hospitals(by, slot) {
  const f = find({ placeholder: "Hospital, former name or EIN", "aria-label": "Find a hospital" }), ul = h("div"), other = slot === "filer" ? "with" : "filer";
  const choose = (r) => state.set(r.id === state.value[other] ? { [slot]: r.id, [other]: state.value[slot] } : { [slot]: r.id });
  let first = null;
  const fill = () => {
    const typed = f.input.value.trim(), hits = look(db.latest, typed); first = typed && hits.length ? hits[0].r : null; const known = !hits.length && elsewhere(typed);
    ul.replaceChildren(...(hits.length ? hits.map(({ r, says }) => { const x = now.map.get(r.id); return row(r.id === state.value[slot], () => choose(r), h("span", { class: "pick one-n" }, h("span", {}, r.name, says ? h("span", { class: "says" }, says) : null), h("span", { class: "n" }, x ? P(part(x, now.kind.id)) : "no return"))); }) : [h("p", { class: "none", role: "status" }, known ? `${known}: no tax return here` : "No hospital here by that name")]));
  };
  f.input.addEventListener("input", fill); f.input.addEventListener("keydown", (e) => { if (e.key !== "Enter" || !first) return; e.preventDefault(); const r = first; closeSheet(true); choose(r); }); fill(); openSheet(by, h("div", { class: "picks" }, f.el, ul), { focus: f.input });
}
function pick(id) { if (id === now.a || id === now.b) { table.choose(id); if (!table.isOpen) table.open(acts.list); } else state.set({ with: id }); }

/* ---------- the figures ---------- */
/** The two shares of spending in decimals that agree with their difference, or null where one of the two has none. */
const shares = (k) => { const { ra, rb } = now, a = ra && share(ra, k.id), b = rb && share(rb, k.id); return a === undefined || b === undefined || !ra || !rb ? null : agree(a, b, { unit: "%", least: 2, most: 2 }); };
/** The page as sentences that stand alone: the same figures as the table, for whatever is chosen. */
function cite() {
  const { kind, rows, duo } = now, name = (id) => db.names.get(id), and = (a) => a.join(" and "), g = shares(kind), all = kind === ALL ? null : shares(ALL), filed = duo.filter((x) => x.r), spent = rows.reduce((n, r) => n + r.spent, 0), matched = reported(rows, kind.id);
  const each = ({ id, r, side }) => (!r ? `${name(id)} has no return for fiscal years ended ${now.span}` : isGap(val(r, kind.id)) ? `${name(id)} left the line blank` : `${name(id)}, ${M(val(r, kind.id))}, ${g ? g[side] : P(share(r, kind.id))} of its spending (${r.months < 12 ? `${r.months} months` : "year"} ended ${day(r.end, { month: "long", day: "numeric", year: "numeric" })})`);
  const apart = (x) => (!x ? "" : x.same === "exactly" ? ", the same" : `, ${x.apart} apart`), low = kind.id === "care" ? filed.filter(({ r }) => odd(r)).map(({ id, r }) => `${name(id)}: ${odd(r)}.`) : [];
  return [`${kind.name}, net of payments by others: ${duo.map(each).join("; ")}${apart(g)}.`, ...low,
    filed.length && kind !== ALL ? `All eight kinds of community benefit came to ${and(filed.map(({ r, side }) => `${M(val(r, "total"))}, ${all ? all[side] : P(share(r, "total"))},`)).replace(/,$/, "")}${filed.length > 1 ? " respectively" : ""}${apart(all)}.` : "",
    filed.length ? `Others paid ${and(filed.map(({ r }) => (isGap(paidOf(r, "total")) ? "an amount left blank" : M(paidOf(r, "total")))))} towards all eight kinds.` : "",
    `For fiscal years ended ${now.span}, ${matched.count} of ${rows.length} Philadelphia-area hospital returns reported ${kind.name.toLowerCase()}. Their ${M(matched.dollars)} was ${P(matched.percent)} of ${M(matched.spent)} in expenses. All returns together spent ${M(spent)}.`,
    `Not counted: bad debt and Medicare shortfalls; for-profit and government hospitals, which do not file${now.map.has(PENN) && !rows.some((r) => r.id === PENN) ? "; the University of Pennsylvania, whose return covers the whole university" : ""}.${rows.some((r) => r.id === PENN) ? " The University of Pennsylvania return covers the whole university." : ""}`,
    "As filed by the hospitals. Internal Revenue Service, Form 990, Schedule H, Part I, line 7."].filter(Boolean).join(" ");
}
/** The latest year while most of its returns are still to come. */
const early = () => now.year === db.list[0] && now.map.size < db.latest.length * .6;
function tell() {
  const { kind, rows } = now, two = kind === ALL ? [ALL] : [kind, ALL];
  const g = two.map(shares);
  const cell = (r, k, i, side) => { const v = val(r, k.id); return isGap(v) ? [h("td", { class: `pc ${i ? "" : "lit"}` }, "left blank"), h("td", { class: "m" })] : [h("td", { class: `pc ${i ? "" : "lit"}` }, g[i] ? g[i][side] : P(share(r, k.id))), h("td", { class: "m" }, M(v))]; };
  const line = ({ slot, id, r, side }) => { const b = h("button", { type: "button", class: "k-word", "data-slot": slot, "aria-haspopup": "dialog", "aria-expanded": "false" }, called(id)); b.onclick = () => hospitals(b, slot); const have = db.list.filter((y) => db.years.get(y).has(id)), at = nearest(have, now.year);
    return h("tr", { "data-row": side }, h("th", { scope: "row" }, b), ...(r ? [...two.flatMap((k, i) => cell(r, k, i, side)), h("td", { class: "m paid" }, M(paidOf(r, "total")), h("span", { class: "says" }, " paid by others across all eight kinds")), h("td", { class: "ended" }, day(r.end, { month: "short", year: "numeric" }), r.months < 12 ? `, ${r.months} months` : "")] : [h("td", { class: "gone", colspan: two.length * 2 + 2 }, "No return for this year ", at ? h("button", { type: "button", class: "ev-act", onclick: () => state.set({ year: at }) }, `View ${day(db.years.get(at).get(id).end, { month: "long", year: "numeric" })}`) : null)])); };
  const spent = rows.reduce((n, r) => n + r.spent, 0), match = reported(rows, kind.id);
  const payments = rows.map(r => bill(r, "total").paid).filter(Number.isFinite);
  const paid = payments.length ? payments.reduce((a, b) => a + b, 0) : BLANK;
  const slim = size !== "phone" && fit > 2, top = (k) => (k !== ALL ? [k.name, h("br"), "of spending"] : [slim ? "All benefit" : "All community benefit", h("br"), slim ? "of spending" : "after payments, of spending"]);
  figures.replaceChildren(h("caption", { class: "sr-only" }, `${kind.name}, share of hospital spending`), h("thead", {}, h("tr", {}, h("td"), ...two.map((k, i) => h("th", { scope: "colgroup", colspan: 2, class: "col" }, h("i", { class: `sq ${i ? "both" : "lit"}` }), top(k))), h("th", { scope: "col", class: "paid" }, h("i", { class: "sq open" }), "Paid by others,", h("br"), "all eight kinds"), h("th", { scope: "col", class: "ended" }, "Year", h("br"), "ended"))),
    h("tbody", {}, ...now.duo.map(line),
      g[0] ? h("tr", { class: "apart" }, h("th", { scope: "row" }, "Apart"), ...g.flatMap((x) => [h("td", { class: "pc", colspan: 2 }, x.same === "exactly" ? "the same" : x.apart, h("span", { class: "says" }, x.same === "exactly" ? "" : " apart"))]), h("td", { class: "paid" }), h("td", { class: "ended" })) : null,
      h("tr", { class: "every" }, h("th", { scope: "row" }, `${match.count} of ${rows.length} reported`, h("small", {class: "matched"}, `${M(match.spent)} of ${M(spent)} spent`)), ...two.flatMap((k, i) => { const t = reported(rows, k.id); return [h("td", { class: `pc ${i ? "" : "lit"}` }, P(t.percent)), h("td", { class: "m" }, M(t.dollars))]; }), h("td", { class: "m paid" }, M(paid), payments.length < rows.length ? ` (${payments.length} returns)` : null, h("span", { class: "says" }, " paid by others across all eight kinds")), h("td", { class: "ended" }))));
  const text = `${kind.name}, fiscal years ended ${now.span}. ${now.duo.map(({ id, r }) => `${db.names.get(id)}: ${r ? (isGap(val(r, kind.id)) ? "left blank" : `${P(share(r, kind.id))} of spending, ${M(val(r, kind.id))}`) : "no return"}`).join(". ")}.`;
  if (last && text !== last) announce(text); last = text;
}

/* ---------- the drawing ---------- */
let F, size = "", fit = 0, stood = null;
/** One name for a hospital on the whole page: the full one, or the short one where the table has no room for it. */
const called = (id) => ((size === "phone" ? wide(db.names.get(id) ?? id, 16) > app.clientWidth - 118 : fit > 1) ? db.short : db.names).get(id) ?? id;
/** The page is laid out for the room it has: the list takes some of it. */
function fitRoom() {
  const W = app.clientWidth; size = W < 700 ? "phone" : W < 1000 ? "narrow" : W < 1320 ? "mid" : "wide"; app.dataset.size = size; pennSays(); const home = size === "phone" ? head : head.firstChild, held = doors.contains(document.activeElement) && document.activeElement; if (doors.parentElement !== home) { home.append(doors); if (held) held.focus({ preventScroll: true }); }
  // What gives way first: the long dates, the long names, the width of the heads, what others paid, the year ended, the size of the title.
  for (fit = size === "phone" ? 1 : 0; fit <= 6; fit++) { app.dataset.fit = fit; yearWord.replaceChildren(fit ? brief(now.span) : now.span); tell(); if (size === "phone" || figures.getBoundingClientRect().right <= app.getBoundingClientRect().left + W - parseFloat(getComputedStyle(head).paddingRight) + 1) break; }
}
const brief = (t) => t.replaceAll("December", "Dec").replaceAll("June", "Jun").replaceAll("September", "Sep");
const pennSays = () => { const s = app.clientWidth < 1060; pennAct.textContent = state.value.penn ? `Without ${s ? "Univ." : "the University"} of Pennsylvania` : s ? "Add Univ. of Pennsylvania" : "Add the whole University of Pennsylvania"; breadth.replaceChildren(h("i", { class: "width" }), app.dataset.size === "narrow" ? "Width: spent" : s ? "Width: spending" : "Width is what each spent"); one.replaceChildren(h("i"), app.dataset.view === "lines" ? "$1 million left to the hospital" : s ? "$1 million" : "Each square $1 million"); };
/** Words move with the squares they belong to, by the same time and curve; new ones come in as the squares arrive. */
let places = new Map(), fresh = new Map();
const MOVE = 620, EASE = "cubic-bezier(.3, 0, .1, 1)";
const ride = (node, key, x, y) => { fresh.set(key, { x, y, node }); return node; };
function travel(move) {
  if (move && !still.matches) for (const [k, p] of fresh) { const q = places.get(k); p.node.animate(q ? [{ transform: `translate(${q.x - p.x}px, ${q.y - p.y}px)` }, { transform: "none" }] : [{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }], { duration: MOVE, easing: q ? EASE : "linear" }); }
  places = fresh; fresh = new Map();
}
function draw(move) {
  const stay = scrollY; app.style.height = field.style.height = ""; app.dataset.view = state.value.view === "lines" && (now.ra || now.rb) ? "lines" : "ground"; fresh = new Map(); fitRoom(); const W = app.clientWidth, phone = W < 700, pad = parseFloat(getComputedStyle(app).getPropertyValue("--pad")), top = field.offsetTop, view = app.dataset.view; app.toggleAttribute("data-all", now.kind === ALL);
  const room = Math.max(phone ? 380 : 250, app.clientHeight - top - foot.offsetHeight - 16); let H = room, out;
  ink.replaceChildren(); under.replaceChildren(); const keep = document.activeElement?.closest?.(".touch") ? document.activeElement.dataset : null; touch.replaceChildren();
  if (view === "ground") {
    const high = Math.max(...now.rows.map((r) => share(r, "total"))), topPct = Math.max(20, high * 1.02), left = phone ? 42 : pad, right = pad, many = now.rows.length > 28, head = phone ? (many ? 158 : 104) : 60; if (phone && many) H += 54; // three names stand over one another where the columns are thin
    F = ground(now.rows, { kind: now.kind.id, pair: [now.a, now.b], box: { x: left, y: head, w: W - left - right, h: H - head - 26 }, gap: (phone ? 3 : W < 1100 ? 6 : 8) * (many ? .6 : 1), top: topPct }); out = F.out;
    for (let t = 5; t <= topPct; t += 5) under.append(s("path", { class: "level", d: `M${left} ${F.y(t)}H${W - right}` }), s("text", { class: "axis", x: left - (phone ? 6 : 10), y: F.y(t) + 4, "text-anchor": "end" }, `${t}%`));
    const axis = s("text", { class: "axis" }, "Share of spending"), aw = wide("Share of spending", 13), ay = Math.min(F.y(5 * Math.floor(topPct / 5)), ...F.cols.map((c) => c.y)) - 8; under.append(axis);
    /** The axis is named at the end of its top line, on the side where no pole is in the way. */
    F.left = left; F.axis = (right) => { if (phone) { axis.remove(); F.taken = []; return; } const x = right ? W - pad - aw : left; axis.setAttribute("x", x); axis.setAttribute("y", ay); F.taken = [{ lo: x, hi: x + aw, y0: ay - 12, y1: ay + 4 }]; }; F.axis(F.right = false);
    ink.append(s("path", { class: "base", d: `M${left} ${F.base + .5}H${W - right}` }));
    const two = F.cols.filter((c) => now.ids.includes(c.r.id)).map((c) => { const t = `${M(c.r.spent)} spent`, w = wide(t, 13); return { c, t, w, x: Math.max(left, Math.min(W - right - w, c.x + c.w / 2 - w / 2)) }; });
    if (two.length === 2 && two[0].x + two[0].w > two[1].x - 10) { const m = (two[0].x + two[0].w + two[1].x) / 2, at = Math.max(left + two[0].w + 6, Math.min(W - right - two[1].w - 6, m)); two[0].x = at - 6 - two[0].w; two[1].x = at + 6; }
    for (const { c, t, x } of two) ink.append(net(c.r, now.kind.id) === undefined ? "" : ride(s("path", { class: "span", d: `M${c.x + .5} ${F.base + 4}v5h${Math.max(1, c.w - 1)}v-5` }), `span|${c.r.id}`, c.x, 0), ride(s("text", { class: "axis", x, y: F.base + 23 }, t), `spent|${c.r.id}`, x, 0));
    // A line left blank is a hatched place under the ground, off the scale, where $0 has nothing at all.
    ink.append(s("defs", {}, s("pattern", { id: "blank", width: 4, height: 4, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { class: "hatch", d: "M0 0V4" }))));
    for (const c of F.cols) if (net(c.r, now.kind.id) === undefined) { const mid = (q) => q.x + q.w / 2, w = Math.max(c.w, 4, Math.min(9, ...F.cols.filter((q) => q !== c && net(q.r, now.kind.id) === undefined).map((q) => Math.abs(mid(q) - mid(c)) - 2))); ink.append(ride(s("rect", { class: "blank", "data-blank": c.r.id, x: Math.min(W - right - w + 1, c.x + (c.w - w) / 2), y: F.base + 3.5, width: w, height: 9 }), `blank|${c.r.id}`, c.x, 0)); }
    F.cols.forEach((c, i) => { const p = F.cols[i - 1], n = F.cols[i + 1], x0 = p ? (p.x + p.w + c.x) / 2 : c.x - 6, x1 = n ? (c.x + c.w + n.x) / 2 : W - (phone ? 0 : 6), on = now.ids.includes(c.r.id), v = val(c.r, now.kind.id);
      touch.append(h("button", { type: "button", "data-filer": c.r.id, "data-millions": F.out.filter((q) => q.id.startsWith(`${c.r.id}|`)).reduce((n, q) => n + (q.w * q.h) / ((c.w * (F.base - F.y(1))) / (c.r.spent / 1e8)), 0).toFixed(1), tabindex: c.r.id === (keep?.filer ?? now.a) || (i === 0 && !now.map.has(now.a)) ? "0" : "-1", "aria-pressed": String(on), "aria-label": `${c.r.name}: ${now.kind.name.toLowerCase()} ${isGap(v) ? "left blank" : `${P(share(c.r, now.kind.id))} of spending, ${M(v)}`}; all community benefit ${P(share(c.r, "total"))}; spent ${M(c.r.spent)}. ${on ? "Open its return" : `Compare with ${db.short.get(now.a)}`}`, style: { left: `${x0}px`, width: `${x1 - x0}px`, top: "0px", height: `${F.base + 26}px` }, onclick: () => { if (!slid) pick(c.r.id); }, onfocus: () => point(c.r.id), onblur: () => point(null) })); });
    touch.setAttribute("aria-label", "Hospital returns");
  } else {
    const two = now.duo.map((x) => x.r), tight = size === "narrow", brief = { other: "Other low-income", health: "Community health" };
    const words = (r, id) => { if (!r) return { a: "no return", b: "", note: "" }; const b = bill(r, id); if (b.net === undefined && b.cost === undefined) return { a: "left blank", b: "", note: "" }; return { a: b.net === undefined ? "left blank" : M(b.net), b: b.paid === undefined ? "left blank" : M(b.paid), note: b.over || b.net === undefined || id === "total" ? `cost ${M(b.cost)}` : "" }; };
    const rows = [...KINDS, ALL].map((k) => ({ ...k, sum: k === ALL, label: (tight && brief[k.id]) || k.name, words: two.map((r) => words(r, k.id)) })), others = (x) => (!x.b || x.b === "left blank" || x.b === "$0" ? "" : `others paid ${x.b}`), bPx = tight ? 13 : 16;
    for (const k of rows) k.lead = phone ? 40 + (k.words.some(others) ? 17 : 0) + (k.words.some((x) => x.note) ? 17 : 0) : 0;
    const most = (f) => Math.max(...rows.flatMap((k) => k.words.map(f))), heads = tight ? ["Left to it", "Others paid"] : ["Left to hospital", "Paid by others"];
    const tag = phone ? 0 : Math.max(...rows.map((k) => wide(k.label, 16, 600))) + 18, aw = phone ? 0 : Math.max(wide(heads[0], 13), most((x) => wide(x.a, 16, 600))) + 16, sum = phone ? 0 : aw + Math.max(wide(heads[1], 13), most((x) => Math.max(wide(x.b, bPx), wide(x.note, 13)))) + 16;
    const mid = phone ? 14 : 32, x0 = pad + tag, half = (W - pad - x0 - mid) / 2, side = [0, 1].map((j) => ({ x: x0 + j * (half + mid) + sum, w: half - sum })), at = [0, 1].map((j) => (phone ? side[j].x : side[j].x - sum)), headH = phone ? 52 : 60, low = !phone && H < 470, gapY = phone ? 16 : low ? 3 : 9;
    const least = (k) => (phone ? 0 : k.words.some((x) => x.note) ? 41 : low ? 22 : 23), tallest = (k, z) => (k.sum ? 0 : Math.max(...two.map((r) => deep(r, k.id, z, side[0].w))));
    const fit = (z) => headH + rows.reduce((n, k) => n + (phone ? k.lead + tallest(k, z) : Math.max(least(k), tallest(k, z))) + gapY, phone ? 0 : 6);
    let z = phone ? 7 : 12; while (z > (phone ? 5 : 2.75) && fit(z) > H) z -= .25; H = Math.max(phone ? 0 : H, fit(z)); let y = headH;
    rows.forEach((k) => { const d = tallest(k, z), tall = phone ? k.lead + d : Math.max(least(k), d); if (k.sum && !phone) y += 6; k.top = y; k.tall = tall; k.y = y + (phone ? k.lead : d < 16 ? (23 - Math.max(z, d)) / 2 : 3); y += tall + gapY; });
    F = lines(two, { kind: now.kind.id, rows: rows.filter((k) => !k.sum), side, size: z, gap: 0 }); out = F.out;
    now.duo.forEach(({ id, r }, j) => { const x = at[j], spent = r ? `${M(r.spent)} spent` : "", apart = !phone && wide(fitName(id, half), 16, 600) + wide(spent, 13) + 12 > half; ink.append(s("text", { class: "who", x, y: 16 }, fitName(id, phone || !r || apart ? half : half - wide(spent, 13) - 12)), s("text", { class: "axis", x: phone ? x : side[j].x + side[j].w, y: phone ? 34 : apart ? 43 : 16, "text-anchor": phone ? "start" : "end" }, spent), s("path", { class: "base", d: `M${x} ${headH - 8.5}H${side[j].x + side[j].w}` }));
      if (!phone && r) ink.append(s("text", { class: "axis", x, y: 43 }, heads[0]), s("text", { class: "axis", x: x + aw, y: 43 }, heads[1])); });
    rows.forEach((k) => { const on = k.id === now.kind.id || now.kind === ALL; if (k.sum) under.append(s("path", { class: "level", d: `M${pad} ${k.top - (low ? 3.5 : 7.5)}H${W - pad}` }));
      ink.append(s("text", { class: `kind ${on ? "lit" : ""} ${k.sum ? "sum" : ""}`, x: pad, y: k.top + (phone ? 14 : 16) }, k.label));
      two.forEach((r, j) => { const x = at[j], w = k.words[j], y = k.top + (phone ? 32 : 16), put = (t, x, y, cl) => t && ink.append(s("text", { class: cl, x, y }, t));
        put(w.a, x, y, `kind sum ${on ? "lit" : ""}`); if (phone) { put(others(w), x, y + 17, "axis"); put(w.note, x, y + (others(w) ? 34 : 17), "axis"); } else { put(w.b, x + aw, y, tight || w.b === "left blank" ? "axis" : "by"); if (k.sum && side[j].w > wide(w.note, 16) + 4) put(w.note, side[j].x, y, "by"); else put(w.note, x + aw, y + 18, "axis"); } });
      touch.append(h("button", { type: "button", "data-kind": k.id, "aria-pressed": String(k.id === now.kind.id), "aria-label": `${k.name}. ${now.duo.map(({ id, r }, j) => { const w = k.words[j]; return `${db.names.get(id)}: ${r ? [w.a === "left blank" ? w.a : `${w.a} left to the hospital`, w.b && (w.b === "left blank" ? "payments left blank" : `${w.b} paid by others`), w.note].filter(Boolean).join(", ") : "no return"}`; }).join(". ")}`, style: { left: `${pad - 8}px`, width: `${W - 2 * pad + 16}px`, top: `${k.top - 4}px`, height: `${k.tall + 8}px` }, onclick: () => state.set({ purpose: k.id }) })); });
    touch.setAttribute("aria-label", "Kinds of community benefit");
  }
  field.style.height = `${H}px`; if (!phone && H > room + 1) app.style.height = `${top + H + foot.offsetHeight + 24}px`; for (const x of [ink, under]) { x.setAttribute("width", W); x.setAttribute("height", H); } if (scrollY !== stay) scrollTo(0, stay); // the page is short while it is measured
  // From one ground to another for the same kind, columns move whole. Where the kind or the picture changes, the squares do.
  let way = null; if (F.state) { const before = stood?.kind === now.kind.id ? stood.cols : null, mine = (stood = { kind: now.kind.id, cols: F.state }); if (before && move) { const path = between(before, F.state, now.kind.id); way = (e) => { const x = path(e); if (stood === mine) stood.cols = x.state; return x.out; }; } } else stood = null;
  const lab = s("g", { class: "names" }); ink.append(lab); label(true); travel(move);
  paint.set(out, W, H, move && !still.matches ? MOVE : 0, now.ids, way);
  if (keep) (touch.querySelector(keep.filer ? `[data-filer="${keep.filer}"]` : `[data-kind="${keep.kind}"]`) ?? touch.querySelector("button"))?.focus({ preventScroll: true });
}
const fitName = (id, w) => (wide(called(id), 16, 600) <= w - 8 ? called(id) : db.short.get(id));
const layerAt = (c, e) => { const y = e.clientY - field.getBoundingClientRect().top; return c.layers.find((l) => y <= l.from && y >= l.to); };
let layer = null;
/** The names above the columns: the two compared, the highest, and the one being touched. Each is a flag on a pole that ends at the exact top of its column. */
function label(settle) {
  const g = ink.querySelector(".names"); if (!g || app.dataset.view !== "ground") return; g.replaceChildren();
  const k = now.kind.id, best = F.cols.filter((c) => share(c.r, k) !== undefined).sort((a, b) => share(b.r, k) - share(a.r, k))[0], pair = F.cols.filter((c) => now.ids.includes(c.r.id)), at = F.cols.find((c) => c.r.id === hot);
  const uniq = (a) => [...new Set(a.filter(Boolean))], tries = [[uniq([at, ...pair, best]), called], [uniq([at, ...pair, best]), (id) => db.short.get(id)], [uniq([at, ...pair]), called], [uniq([at, ...pair]), (id) => db.short.get(id)], [uniq([at, ...pair]), (id) => db.short.get(id), true], [uniq([at ?? pair[0]]), (id) => db.short.get(id)]];
  let put = null;
  for (const [cols, nameOf, bare] of tries) { const all = cols.map((c) => flag(c, nameOf, k, bare)); if ((put = flags(all))) break; F.axis((F.right = !F.right)); if ((put = flags(all))) break; }
  // The widest column and the tallest of the wide ones draw the eye: they are named too, wherever that leaves the others in place.
  const broad = F.cols.filter((c) => c.w >= (F.cols.at(-1).x - F.cols[0].x) * .015), rise = (c) => share(c.r, "total");
  for (const c of uniq([[...F.cols].sort((a, b) => b.w - a.w)[0], [...broad].sort((a, b) => rise(b) - rise(a))[0]])) if (put && !put.some((p) => p.c === c)) { const more = [called, (id) => db.short.get(id)].map((f) => flags([{ ...flag(c, f, k, true), lines: [{ t: f(c.r.id), cl: "plain", px: 13, w: 400, tall: 17 }], w: wide(f(c.r.id), 13), tall: 17 }], put)).filter(Boolean).sort((a, b) => b.at(-1).foot - a.at(-1).foot)[0]; if (more) put = more; else if (size === "phone" && c.w > 18) g.append(s("text", { class: "plain", x: c.x + c.w / 2 + 4.5, y: F.base - 40, transform: `rotate(-90 ${c.x + c.w / 2 + 4.5} ${F.base - 40})` }, db.short.get(c.r.id))); }
  for (const { c, lines, l, x, pole, top } of put ?? []) {
    const on = now.ids.includes(c.r.id), is = c.r.id === hot, node = s("g", { class: `name ${on ? "on" : ""} ${is ? "hot" : ""}`, "data-name": c.r.id }, s("path", { class: "lead", d: `M${pole} ${top + 3}V${c.y}` }));
    if (is && !on) node.append(s("path", { class: "frame", d: `M${c.x - 2} ${F.base}V${c.y - 2}H${c.x + c.w + 1}V${F.base}` }));
    if (l) { const q = c.layers.find((z) => z.kind === l); if (q) node.append(s("path", { class: "frame", d: `M${c.x - 2} ${q.from}V${q.to}H${c.x + c.w + 1}V${q.from}Z` })); }
    let y = top; for (const n of lines) { y += n.tall; node.append(s("text", { class: n.cl, x, y: y - 4 }, n.t)); } g.append(settle ? ride(node, `name|${c.r.id}`, pole, top) : node);
  }
}
function flag(c, nameOf, k, bare = false) {
  const on = now.ids.includes(c.r.id), is = c.r.id === hot, l = is && on ? layer : null, other = l && l !== k, v = val(c.r, k), says = !bare && k === "care" && odd(c.r)?.replace(size === "phone" ? " filed" : "~", ""), near = now.duo.find((x) => x.slot === "filer");
  const lines = [{ t: nameOf(c.r.id), cl: "n", px: 13, w: 600, tall: 17 }, { t: other ? `${kindOf(l).name} ${P(share(c.r, l))}` : isGap(v) ? "left blank" : `${P(share(c.r, k))}${is ? `, ${M(v)}` : ""}`, cl: other ? "v other" : "v", px: 16, w: 600, tall: 19 }];
  if (says && !other) lines.push({ t: says, cl: "axis", px: 13, w: 400, tall: 18 });
  if (is) lines.push({ t: on ? "Open its return" : `Compare with ${db.short.get(near.id)}`, cl: "do", px: 13, w: 400, tall: 18 });
  return { c, l, lines, w: Math.max(...lines.map((n) => wide(n.t, n.px, n.w))), tall: lines.reduce((n, x) => n + x.tall, 0) };
}
/** Sets flags on either side of their poles and at the lowest height at which no name touches a column, a pole or another name. Null where they do not fit. */
function flags(all, set = []) {
  const W = app.clientWidth, orders = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r]))); let best = null, low = Infinity;
  for (const order of orders(all)) for (let bits = 0; bits < 1 << order.length; bits++) {
    const put = [...set]; let cost = 0;
    for (const [i, f] of order.entries()) {
      const { c, w, tall } = f, back = (bits >> i) & 1, pole = back ? c.x + c.w - .5 : c.x + .5, x = back ? pole - 7 - w : pole + 7, lo = Math.min(x, pole), hi = Math.max(x + w, pole); if (lo < F.left - 3 || hi > W - 4) { cost = Infinity; break; }
      let foot = Math.min(...F.cols.filter((q) => q.x < hi + 4 && q.x + q.w > lo - 1).map((q) => q.y)) - 7;
      for (let n = 0; n < 12; n++) { const top = foot - tall, hit = [...F.taken, ...put].find((q) => q.lo < hi + 10 && q.hi > lo - 10 && q.y0 < foot + 5 && q.y1 > top - 5) ?? put.map((q) => ({ y0: q.y0, x: q.pole, to: q.c.y })).find((q) => q.x > lo - 6 && q.x < hi + 6 && q.y0 < foot + 3 && q.to > top); if (!hit) break; foot = hit.y0 - 7; }
      const top = foot - tall; if (top < 0 || [...F.taken, ...put].some((q) => pole > q.lo - 5 && pole < q.hi + 5 && q.y1 > top && q.y0 < c.y)) { cost = Infinity; break; }
      cost += c.y - foot + back * 40; put.push({ ...f, x, pole, top, foot, lo, hi, y0: top, y1: foot });
    }
    if (cost < low) { low = cost; best = put; }
  }
  return best;
}
function point(id, l = null) { if (hot === id && layer === l) return; hot = id; layer = l; label(); table?.point(id); }
/** A finger can slide along the columns, however thin they are: the one it is over is named, and lifting the finger takes it. */
let slid = false, from = null;
const under_ = (e) => { if (!F?.cols) return null; const b = document.elementFromPoint(e.clientX, field.getBoundingClientRect().top + F.base - 4)?.closest?.("[data-filer]") ?? document.elementFromPoint(e.clientX, e.clientY)?.closest?.("[data-filer]"); return b?.dataset.filer; };
touch.addEventListener("pointerdown", (e) => { slid = false; from = e.pointerType === "touch" && F.cols ? e.clientX : null; if (from !== null) point(under_(e) ?? null); });
touch.addEventListener("pointermove", (e) => { const id = under_(e), c = F.cols?.find((q) => q.r.id === id); if (!c) return; if (from !== null && Math.abs(e.clientX - from) > 6) slid = true; point(id, from === null ? layerAt(c, e)?.kind : null); });
touch.addEventListener("pointerup", (e) => { if (from === null) return; from = null; if (slid) { const id = under_(e); if (id) pick(id); setTimeout(() => (slid = false), 400); } });
touch.addEventListener("pointercancel", () => { from = null; slid = false; point(null); });
touch.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" || from === null) point(null); });
touch.addEventListener("keydown", (e) => { const all = [...touch.querySelectorAll("button")], i = all.indexOf(document.activeElement), to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (to === undefined || i < 0) return; e.preventDefault(); const b = all[Math.max(0, Math.min(all.length - 1, to))]; if (b.dataset.filer) { all.forEach((x) => (x.tabIndex = -1)); b.tabIndex = 0; } b.focus(); });

/** Both drawings, small, from the present figures. The money in the second is to one scale, so its open wall is as long as it is on the page. */
function mini() {
  const w = 132, high = 40, all = s("svg", { width: w, height: high, viewBox: `0 0 ${w} ${high}`, "aria-hidden": "true" }), paid = all.cloneNode(), spent = now.rows.reduce((n, r) => n + r.spent, 0), up = high / Math.max(20, ...now.rows.map((r) => share(r, "total"))); let x = 0;
  for (const r of now.rows) { const c = (r.spent / spent) * w, y = share(r, "total") * up, v = now.kind === ALL ? 0 : Math.max(0, share(r, now.kind.id) ?? 0) * up, on = now.ids.includes(r.id); all.append(s("rect", { class: now.kind === ALL && on ? "lit" : on ? "near" : "far", x, y: high - y, width: Math.max(.6, c - .8), height: y }), s("rect", { class: "lit", x, y: high - v, width: Math.max(.6, c - .8), height: v })); x += c; }
  // The two compared, all eight kinds: the same squares, each worth more, solid where the hospital paid and open where others did.
  const each = 5.7, wide = 11, deep = 7, sum = (r) => Math.max(0, net(r, "total")) + Math.max(0, bill(r, "total").paid ?? 0), worth = Math.max(1, ...now.duo.flatMap(({ r }) => (r ? [sum(r)] : []))) / (wide * deep);
  now.duo.forEach(({ r }, j) => { if (!r) return; const lit = now.kind === ALL ? net(r, "total") : net(r, now.kind.id) ?? 0, own = net(r, "total"); for (let i = 0; i < Math.round(sum(r) / worth); i++) paid.append(s("rect", (i + .5) * worth < own ? { class: (i + .5) * worth < lit ? "lit" : "near", x: j * (w - wide * each + .7) + (i % wide) * each, y: Math.floor(i / wide) * each, width: 4.8, height: 4.8 } : { class: "hollow", x: j * (w - wide * each + .7) + (i % wide) * each + .4, y: Math.floor(i / wide) * each + .4, width: 4, height: 4 })); });
  const on = state.value.view === "lines" ? toPaid : toAll; for (const [b, pic, t] of [[toAll, all, `All ${now.rows.length} returns`], [toPaid, paid, "What others paid"]]) { b.replaceChildren(pic, h("span", {}, t)); b.setAttribute("aria-pressed", String(b === on)); }
}

function render(_, changed) {
  const v = state.value, kind = kindOf(v.purpose), map = db.years.get(v.year), on = v.penn || v.filer === PENN || v.with === PENN;
  const rows = [...map.values()].filter((r) => on || r.id !== PENN).sort((a, b) => (v.order === "share" ? (share(b, kind.id) ?? -1) - (share(a, kind.id) ?? -1) : 0) || b.spent - a.spent);
  now = { kind, map, rows, year: v.year, a: v.filer, b: v.with, ra: map.get(v.filer), rb: map.get(v.with), span: span([...map.values()]) }; hot = layer = null;
  // The two stand in the same order in the table, the menus and the drawing: that of the columns.
  const rank = (id) => { const i = rows.findIndex((r) => r.id === id); return i < 0 ? 99 : i; };
  now.duo = [{ slot: "filer", side: "a", id: now.a, r: now.ra }, { slot: "with", side: "b", id: now.b, r: now.rb }].sort((x, y) => rank(x.id) - rank(y.id)); now.ids = [now.a, now.b];
  kindWord.replaceChildren(kind.name); orderWord.replaceChildren(ORDERS[v.order]);
  const penn = map.get(PENN); pennAct.hidden = !penn || v.filer === PENN || v.with === PENN || v.view === "lines"; pennAct.setAttribute("aria-pressed", String(v.penn));
  open.hidden = v.view !== "lines"; hollow.hidden = v.view === "lines" || !rows.some((r) => net(r, kind.id) === undefined); breadth.hidden = height.hidden = !open.hidden; orderWord.parentElement.hidden = v.view === "lines";
  mini();
  table.set({ rows, chosen: [now.a, now.b].filter((id) => map.has(id)) }); acts.changed(!state.isDefault());
  document.title = `${kind.name}, hospitals, ${now.span}`;
  if (v.list !== table.isOpen) { if (v.list) table.open(acts.list, { quiet: true }); else table.close?.(); }
  if (!(changed?.length === 1 && changed[0] === "list")) draw(arrived);
}

try {
  db = await load(); await document.fonts.ready; await Promise.all([400, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`)));
  db.names = new Map(); db.short = new Map(); db.latest = []; for (const y of db.list) for (const r of db.years.get(y).values()) if (!db.names.has(r.id)) { db.names.set(r.id, r.name); db.short.set(r.id, r.short); db.latest.push(r); } db.latest.sort((a, b) => b.spent - a.spent);
  makeList(); app.append(head, field, foot, acts.el);
  mend(state, (v) => ({ filer: db.names.has(v.filer) ? v.filer : A, with: db.names.has(v.with) && v.with !== v.filer ? v.with : v.filer === B ? A : B, purpose: kindOf(v.purpose) ? v.purpose : "care", year: db.years.has(v.year) ? v.year : 2025, order: ORDERS[v.order] ? v.order : "size", view: v.view === "lines" ? "lines" : "ground" }));
  state.subscribe(render); render(); arrived = true; ready();
  let w = app.clientWidth, t = innerHeight; const again = () => { if (app.clientWidth === w && innerHeight === t) return; w = app.clientWidth; t = innerHeight; draw(false); }; new ResizeObserver(again).observe(app); addEventListener("resize", again);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => draw(false));
} catch (e) { fail(e); }
