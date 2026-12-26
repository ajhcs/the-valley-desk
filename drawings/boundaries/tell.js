// What the page says beside the drawing: the answer, the key, the list of every eligible pair, the places a search can start from, and the files.
import { h, s, COUNTIES, properName } from "../shared/page.js";
import { list, gap, figure, say, download, copyId } from "../shared/evidence.js";
import { openSheet, closeSheet, find } from "../shared/corner.js";
import { MEASURES, FEW, WIDE, SHORTEST, gapText, status, reason, method } from "./people.js";
import { gapTo } from "./ground.js";

const MILE = 14.48, POINTS = "percentage points";
export const KINDS = { "": "any boundary", road: "a road", water: "a river, creek or lake", rail: "a railway", line: "a municipal line alone", other: "no single feature" };
const KIND = { road: "Road", water: "River, creek or lake", rail: "Railway", line: "Municipal line, no road, water or railway along most of it", other: "No one road, river, railway or municipal line along most of it" };
export const TESTS = { 99: "Above 99% margin", 90: "Above 90% margin", within: "Within 90% margin", none: "Comparison withheld" };
export const ages = (what, age) => MEASURES[what].ages[age].replace(/^[A-Z]/, (c) => c.toLowerCase()).replace(/^all ages$/, "all ages");
/** "people in poverty", "people 19 to 34". */
const counted = (age, what) => (age === "all" ? "people" : `people ${ages(what, age)}`);
export const nameOf = (b) => b.name || { road: "Unnamed road", water: "Unnamed water", rail: "Railway", line: "Municipal line" }[b.kind] || "Tract line";
export const figures = (x) => ({ apart: `${gapText(x)} ${POINTS}` });
export const give = (m) => `±${one(m)}`;
/** A tract's number as the Census Bureau writes it: 42101036902 is 369.02. */
export const tractNumber = (id) => { const n = Number(id.slice(5, 9)), d = id.slice(9); return d === "00" ? String(n) : `${n}.${d}`; };
/** One side of a pair, as a reader would cite it: the neighborhood first, then the tract. */
export const called = (ground, i) => `${ground.tracts[i].town}, tract ${tractNumber(ground.ids[i])}`;
/** Both sides, the higher rate first. A neighborhood on both sides is named once. */
export const duo = (ground, x) => (ground.tracts[x.hi].town === ground.tracts[x.lo].town ? `${ground.tracts[x.hi].town}, tracts ${tractNumber(ground.ids[x.hi])} | ${tractNumber(ground.ids[x.lo])}` : `${called(ground, x.hi)} | ${called(ground, x.lo)}`);
/** The same, as short as it can be where the full names stand near by. */
export const short = (ground, x) => (ground.tracts[x.hi].town === ground.tracts[x.lo].town ? duo(ground, x) : `${ground.tracts[x.hi].town} | ${ground.tracts[x.lo].town}`);
/** Every rate and gap has one decimal, zero too. */
export const one = (v, unit = "") => (v === 0 ? `0.0${unit}` : figure(v, unit, 1));
export const count = (n) => n === null ? "—" : figure(n);
export const estimate = (r) => r.p === null ? "" : `${one(r.p, "%")}${r.moe === null ? "" : " " + give(r.moe)}`;
const describe = (r) => [estimate(r), reason(r)].filter(Boolean).join(", ");
/* ---------- the answer ---------- */
const across = (b) => (b.name.startsWith("Beside ") ? `, ${b.name.replace("B", "b")}` : b.name || b.kind !== "other" ? `, across ${/^(City|County|Municipal|Unnamed|Rail)/.test(nameOf(b)) ? `the ${nameOf(b).toLowerCase()}` : `${/(River|Canal)$/.test(b.name) ? "the " : ""}${b.name}`}` : "");
/** One line for each side and one for the gap. first: the kind of boundary this pair leads, when it is the largest gap of that kind and not of all. */
export function line(x, ground, v, { brief = false, first = "" } = {}) {
  const row = (parts) => { const l = say`${parts.map((t) => (/^[\d±<]/.test(t) ? t : say([t])))}`; return { text: l.text, el: h("span", { class: "b-line" }, l.nodes) }; };
  const side = (r, i) => {
    const name = called(ground, i);
    const l = row([describe(r), ...(brief ? [] : [", ", `${count(r.n)} of ${count(r.d)}`, ` estimated ${counted(v.age, v.what)}`])]);
    return { text: `${name}: ${l.text}. `, el: h("span", { class: "b-one" }, h("b", {}, name), l.el) };
  };
  const all = [side(x.H, x.hi), side(x.L, x.lo), ...(x.gap === null ? [row([status(x)])] : [row([figures(x).apart, " apart, ", give(x.m), `${x.test === "within" ? ", no larger than its survey error" : ""}${across(x.b)}${first ? `, the largest gap across ${KINDS[first]}` : ""}`])])];
  return { nodes: all.map((l) => l.el), text: all.map((l) => l.text).join("") };
}

/** What stands behind the two rates: the people affected, those counted and the margin, the higher side first. extra: what one tract needs said on its own figures. */
export const HEADS = { poverty: "In poverty", uninsured: "Uninsured", disability: "Disability" };
export function counts(x, ground, v, shade, extra = () => ({})) {
  const cell = (t) => h("td", {}, t);
  const side = (r, i) => {
    const { young, ranks } = extra(i);
    return h("tbody", { ...(ranks?.length > 2 ? { id: "often" } : {}) },
      h("tr", { class: "b-name" }, h("th", { colspan: 3, scope: "rowgroup" }, h("i", { class: r.ok ? "" : "b-hatch", style: r.ok ? { background: shade(r.p) } : {} }), h("span", {}, h("b", {}, `${ground.tracts[i].town},`), " ", h("b", {}, `tract ${tractNumber(ground.ids[i])}`), ranks?.length > 2 ? h("small", {}, ` also rank ${ranks.join(", ")}`) : null))),
      h("tr", {}, cell(count(r.n)), cell(count(r.d)), cell(estimate(r) || "—")),
      !r.ok ? h("tr", { class: "b-warning" }, h("td", { colspan: 3 }, reason(r))) : null,
      young ? h("tr", { class: "b-part" }, cell(figure(young)), h("td", { colspan: 2 }, "aged 18 to 24")) : null);
  };
  return h("table", { class: "b-count" }, h("thead", {}, h("tr", {}, [HEADS[v.what], "Est. pop.", "Rate ± margin"].map((t) => h("th", { scope: "col" }, t)))), side(x.H, x.hi), side(x.L, x.lo));
}
/** The sentence to cite: both sides in full, the gap, its rank, what is left out and who published it. */
export function cite(x, ground, d, { place, ranked }) {
  const { what, age } = d, of = counted(age, what), full = (i) => `${called(ground, i)} (GEOID ${ground.ids[i]}, ${COUNTIES[ground.tracts[i].county]} County)`;
  const side = (r, i) => `${full(i)}: ${describe(r)}, ${count(r.n)} of ${count(r.d)} estimated ${of}`;
  return [`${{ poverty: "People in poverty", uninsured: "People with no insurance", disability: "People with a disability" }[what]}, ${ages(what, age)}, in two adjacent census tracts, January 2020 to December 2024. ${side(x.H, x.hi)}. ${side(x.L, x.lo)}.`,
    x.gap === null ? `${nameOf(x.b)}. ${status(x)}.${ranked ? " Ring ordered " + ranked.trim() + "." : ""}` : `${across(x.b) ? `${across(x.b).slice(2).replace(/^./, (c) => c.toUpperCase())}, the` : "The"} gap is ${figures(x).apart}, ${give(x.m)}${x.test === "within" ? ", no larger than its survey error" : ""}${x.rank ? `, ${x.tied ? "tied at " : ""}rank ${figure(x.rank)} of ${figure(d.n)} ${ranked}${ranked ? "" : "gaps "}larger than survey error in ${place}${d.kind ? `, across ${KINDS[d.kind]}` : ""}` : ", not ranked"}.`,
    `${method(x.H)}.${ranked ? " Ranking method uses " + method(d.base0[x.hi]) + "." : ""} Individual 90% margins cannot establish rank. Ranked pairs leave out tracts with an estimated population below ${FEW} or a survey error over ${WIDE} points, and gaps within their survey error. U.S. Census Bureau, American Community Survey 5-year estimates, 2020–24.`].join(" ");
}

/* ---------- the marks, for the key and the list ---------- */
const dash = (d, o = {}) => s("path", { d, fill: "none", stroke: "currentColor", "stroke-width": 1.5, ...o });
const box = (...inside) => s("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true" }, ...inside);
export const mark = (kind) => ({
  99: () => box(s("rect", { x: 0, y: 5, width: 16, height: 6, fill: "var(--alternate-4)" })),
  90: () => box(s("rect", { x: .75, y: 5, width: 14.5, height: 6, fill: "none", stroke: "var(--alternate-4)", "stroke-width": 1.5 })),
  within: () => box(s("rect", { x: .75, y: 5, width: 14.5, height: 6, fill: "none", stroke: "var(--alternate-4)", "stroke-width": 1.5, "stroke-dasharray": "2.5 2.5" })),
  none: () => box(dash("M.75 .75H15.25V15.25H.75ZM.75 6L6 .75M.75 11L11 .75M.75 15.25L15.25 .75M5 15.25L15.25 5M10 15.25L15.25 10", { stroke: "var(--viz-3)", "stroke-width": 1 })),
  water: () => box(s("rect", { y: 4, width: 16, height: 8, fill: "var(--water)" }), dash("M0 4H16M0 12H16", { "stroke-width": .75 })),
  road: () => box(s("rect", { width: 16, height: 16, fill: "var(--map-2)" }), s("path", { d: "M2 16L14 0", fill: "none", stroke: "var(--paper)", "stroke-width": 3 })),
  left: () => box(s("rect", { width: 9, height: 16, fill: "var(--land-2)" }), s("rect", { x: 9, width: 7, height: 16, fill: "var(--park)" }), dash("M.5 .5H15.5V15.5H.5Z", { "stroke-width": .75 })),
  margin: () => box(dash("M8 2V10M4 6H12M4 13H12")),
  clinic: () => box(s("rect", { width: 16, height: 16, fill: "currentColor" }), s("path", { d: "M6.25 3H9.75V13H6.25ZM3 6.25H13V9.75H3Z", fill: "var(--paper)" })),
}[kind]());
/** Only what is in the drawing now, and only what does not name itself there: the streets and creeks carry their own names. tests: the tests of the bars on the ring; seen: what lies under the glass; ten: the length of ten points on the ring, in pixels. */
export const keyItems = (tests, seen, ten) => [
  ["99", TESTS[99]], ["90", TESTS[90]], ["within", TESTS.within], ["none", TESTS.none], ["length", "10 points"], ["clinic", "Health center"], ["left", "Park, airport, base or yard"],
].filter(([id]) => id === "length" || tests.has(id) || seen.has(id)).map(([id, name]) => ({ id, name, still: true, mark: id === "length" ? s("svg", { viewBox: `0 0 ${ten} 16`, width: ten, height: 16, "aria-hidden": "true" }, s("path", { d: `M.75 3V13M${ten - .75} 3V13M.75 8H${ten - .75}`, fill: "none", stroke: "currentColor", "stroke-width": 1.5 })) : mark(id) }));

/* ---------- places a search can start from ---------- */
export const flat = (lat, lon) => ({ x: (lon + 75) * Math.cos((40 * Math.PI) / 180) * 1000, y: -(lat - 40) * 1000 });
export function sites(rows) { return rows.map((r) => ({ ...r, name: properName(r.name), ...flat(r.lat, r.lon) })); }
export const miles = (b, p) => gapTo(b, p.x, p.y) / MILE;
export const closestTo = (b, all, n) => all.map((q) => ({ q, d: miles(b, q) })).sort((x, y) => x.d - y.d).slice(0, n);
/** Neighborhoods and municipalities from the tract names, with the middle of their tracts. */
export function towns(ground) {
  const by = new Map(); for (const t of ground.tracts) { if (t.apart || !t.town || !COUNTIES[t.county]) continue; const k = `${t.town}|${t.county}`, e = by.get(k) ?? by.set(k, { id: `town:${k}`, name: t.town, county: t.county, x: 0, y: 0, n: 0, what: t.county === "42101" ? "Philadelphia neighborhood" : `${COUNTIES[t.county]} County` }).get(k); e.x += (t.box[0] + t.box[2]) / 2; e.y += (t.box[1] + t.box[3]) / 2; e.n++; }
  return [...by.values()].map((e) => ({ ...e, x: e.x / e.n, y: e.y / e.n }));
}
const plain = (t) => t.normalize("NFKD").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/** A line to type into, over the open map, with the places that match under it. */
export function finder({ places, pick }) {
  const id = "b-found", rows = h("div", { id, class: "b-found", role: "listbox", "aria-label": "Places", hidden: true }), line = find({ placeholder: "Hospital, clinic or place", "aria-label": "Find a hospital, health center or neighborhood to start from", role: "combobox", "aria-expanded": "false", "aria-controls": id, enterkeyhint: "search" }); let at = 0, hits = [];
  const light = () => [...rows.children].forEach((n, i) => { n.setAttribute("aria-selected", String(i === at && hits.length > 0)); if (i === at && n.id) { line.input.setAttribute("aria-activedescendant", n.id); n.scrollIntoView({ block: "nearest" }); } });
  const close = () => { rows.hidden = true; line.input.setAttribute("aria-expanded", "false"); line.input.removeAttribute("aria-activedescendant"); };
  line.input.addEventListener("input", () => {
    const ask = plain(line.input.value).split(" ").filter(Boolean); at = 0; if (!ask.length) return close();
    hits = places().map((p) => { const n = ` ${plain(p.name)}`, all = `${n} ${plain(`${p.address ?? ""} ${p.city ?? ""} ${p.zip ?? ""} ${p.what}`)}`; return { p, ok: ask.every((w) => all.includes(` ${w}`)), first: (n.startsWith(` ${ask[0]}`) ? 0 : n.includes(` ${ask[0]}`) ? 4 : 8) + (["Hospital", "Health center", "Benefits office"].indexOf(p.what) + 4) % 4 }; }).filter((x) => x.ok).sort((a, b) => a.first - b.first || a.p.name.localeCompare(b.p.name)).slice(0, 8).map((x) => x.p);
    rows.replaceChildren(...(hits.length ? hits.map((p, i) => h("button", { type: "button", tabindex: "-1", id: `${id}-${i}`, role: "option", class: "k-row", onclick: () => pick(p) }, h("span", {}, p.name, h("small", {}, [p.what, p.address].filter(Boolean).join(", "))))) : [h("p", {}, /^\s*\d+\s+\D/.test(line.input.value) ? "Street addresses are not in this data. A hospital, health center, neighborhood or ZIP code can be found." : `No hospital, health center, benefits office or neighborhood here is called “${line.input.value.trim()}”`)])); rows.hidden = false; line.input.setAttribute("aria-expanded", "true"); light();
  });
  line.input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); if (hits.length) { at = (at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length; light(); } }
    else if (e.key === "Enter") { e.preventDefault(); if (!rows.hidden && hits[at]) pick(hits[at]); } else if (e.key === "Escape" && line.input.value) { e.preventDefault(); e.stopPropagation(); line.input.value = ""; close(); } else if (e.key !== "Tab" && e.key !== "Escape") e.stopPropagation();
  });
  return { el: h("div", { class: "b-find" }, line.el, rows), input: line.input, clear() { line.input.value = ""; hits = []; close(); } };
}

/* ---------- the list ---------- */
const missing = gap("na", "Unavailable");
const withheld = (r) => gap("na", status(r));
const COLUMNS = (ground, away) => [
  { id: "pair", head: "Adjacent tracts", keepName: true, value: (r) => duo(ground, r), means: "the side with the higher rate first; each tract is named by the neighborhood or municipality that holds most of it" },
  ...(away ? [{ id: "away", head: "Distance", unit: "miles", decimals: 1, first: "up", order: ["nearest first", "farthest first"], value: (r) => miles(r.b, away), means: `straight line from ${away.name} to the nearest point of the boundary` }] : []),
  { id: "gap", head: "Gap", unit: "points", decimals: 1, value: (r) => (r.gap === null ? withheld(r) : r.gap), show: (v, r) => gapText(r), means: "percentage points between the two rates, unrounded here; the page rounds the final difference" },
  { id: "margin", head: "Survey error", unit: "points", decimals: 1, first: "up", order: ["most precise first", "least precise first"], value: (r) => (r.m === null ? withheld(r) : r.m), show: (v) => give(v), means: "plus or minus on the gap, a 90% margin of error" },
  { id: "rank", head: "Rank", first: "up", value: (r) => r.rank ?? gap("na", "not ranked"), show: (v, r) => `${figure(v)}${r.tied ? ", tied" : ""}`, means: "place among all gaps larger than survey error, largest unrounded gap first; equal gaps share a rank" },
  { id: "name", head: "Boundary", value: (r) => nameOf(r.b) },
  { id: "kind", head: "Follows", record: true, value: (r) => KIND[r.b.kind], means: "the feature the Census line file gives for more than half of the boundary's length" },
  { id: "town", head: "Municipal line", record: true, value: (r) => (r.b.municipal ? "Yes" : "No") },
  { id: "test", head: "Comparison", record: true, value: status },
  { id: "long", head: "Shared boundary", unit: "miles", decimals: 1, record: true, value: (r) => r.b.miles },
];
/** The columns of the file: all of the list's, and each side in full. */
const FILE = (c, ground, all) => [...c, { head: "Margin method", value: (r) => method(r.H) }, { head: "Gap as shown", unit: "points", value: (r) => (r.gap === null ? withheld(r) : r.d === 0 && r.gap > 0 ? gapText(r) : r.d) }, ...[["Higher side", "H", "hi"], ["Lower side", "L", "lo"]].flatMap(([n, k, i]) => [
  { head: `${n}, tract GEOID`, value: (r) => `tract ${ground.ids[r[i]]}` }, { head: `${n}, name`, value: (r) => ground.tracts[r[i]].town },
  { head: `${n}, rate`, unit: "%", value: (r) => r[k].p ?? missing },
  { head: `${n}, survey error of the rate`, unit: "points", value: (r) => r[k].moe ?? missing },
  { head: `${n}, eligibility`, value: (r) => reason(r[k]) || "Eligible" },
  { head: `${n}, people affected`, value: (r) => r[k].n ?? missing },
  { head: `${n}, estimated population`, value: (r) => r[k].d ?? missing },
  { head: `${n}, all ages estimated population`, value: (r) => all[r[i]].d ?? missing },
])];
export function pairs({ away, ground, now, clinics, benefits, dataset, onchoose, onpoint, where, one: save1, young, shares }) {
  const cols = COLUMNS(ground, away), short = cols.filter((c) => !c.record), long = cols.filter((c) => c.record);
  const person = (x, r, i, all) => { const { what, age } = now(), t = ground.ids[i], n = h("div", { class: "b-tract" }, h("b", {}, called(ground, i)), h("p", {}, describe(r)), h("p", {}, `${count(r.n)} of ${count(r.d)} estimated ${counted(age, what)}`), age === "all" ? null : h("p", {}, `All ages, estimated population ${count(all[i].d)}`), young(i) ? h("p", {}, young(i)) : null, h("p", { class: "ev-ids" }, copyId(t, "GEOID"))); return n; };
  const place = ({ q, d }) => h("li", {}, h("b", {}, q.name), ` ${figure(d, "miles", 1)}, ${[q.address, q.city].filter(Boolean).join(", ")}`);
  const table = list({
    name: "Adjacent census tracts", things: ["pair", "pairs"], columns: short, keep: true, sort: away ? ["away", "up"] : ["gap", "down"], mark: (r) => mark(r.test), where,
    search: (r) => [ground.ids[r.b.a], ground.ids[r.b.b], tractNumber(ground.ids[r.b.a]), tractNumber(ground.ids[r.b.b]), KIND[r.b.kind]], onchoose, onpoint,
    record: (r) => {
      const { total } = now(), c = closestTo(r.b, clinics, 3), help = r.b.ca === "42101" || r.b.cb === "42101" ? closestTo(r.b, benefits, 2) : [], tr = dataset().split("/").at(-1);
      return { facts: long.map((c) => [c.head, c.value(r), c.unit, c]), more: h("div", { class: "b-more" }, h("div", { class: "b-two" }, person(r, r.H, r.hi, total), person(r, r.L, r.lo, total)), shares(r).map((t) => h("p", {}, t)), h("p", {}, method(r.H) + ". A gap does not show what caused it."), h("h3", {}, "Nearest health centers"), h("ul", {}, c.map(place)), help.length ? [h("h3", {}, "Nearest benefits offices"), h("ul", {}, help.map(place))] : null, h("p", {}, h("button", { type: "button", class: "ev-act", onclick: () => save1(r) }, "Download this pair"))),
        links: [["Census table for both tracts", `https://data.census.gov/table/ACSDT5Y2024.${tr}?g=1400000US${ground.ids[r.b.a]},1400000US${ground.ids[r.b.b]}`], ["Health centers, HRSA", "https://data.hrsa.gov/topics/health-centers/"], ...(help.length ? [["Benefits offices, OpenDataPhilly", "https://opendataphilly.org/datasets/free-food-and-meal-sites/"]] : [])] };
    },
  });
  return { table, cols };
}
/** The file. rows are the pairs, or one of them. */
export function save({ file, rows, cols, ground, total, choices, shown, source, clinics, benefits, dates, pair }) {
  const near = (all, n, name, means) => Array.from({ length: n }, (_, k) => { const at = (r) => closestTo(r.b, all, n)[k], head = n > 1 ? `${name} ${k + 1}` : name; return [{ head, value: (r) => at(r)?.q.name ?? missing, ...(k ? {} : { means }) }, ...(pair ? [{ head: `${head}, address`, value: (r) => !at(r) ? missing : [at(r).q.address, at(r).q.city, at(r).q.zip].filter(Boolean).join(", ") }] : []), { head: `${head}, distance`, unit: "miles", value: (r) => at(r)?.d ?? missing, ...(k ? {} : { means: "straight line from the nearest point of the boundary" }) }]; }).flat();
  const inCity = rows.some((r) => r.b.ca === "42101" || r.b.cb === "42101");
  download({ file, what: "Rates in adjacent census tracts, and the gap between them", choices, shown, dates: `American Community Survey 5-year estimates, January 1, 2020 to December 31, 2024. Tract lines of 2020. ${dates}`,
    definitions: ["Survey errors are 90% margins of error", "Individual tests do not establish rank. Ranks order selected examples by unrounded gap", `Reliable rate: estimated population at least ${FEW} and a survey error of ${WIDE} points or less`, `Ranked pair: two tracts that share at least ${SHORTEST} miles of boundary, a reliable rate on both sides, and a gap larger than its survey error. Tracts of parks, airports, bases and yards, and pairs across the Delaware River, are left out`, "A gap between two tracts does not say what caused it"], source,
    columns: [...FILE(cols, ground, total), ...near(clinics, pair ? 3 : 1, "Nearest health center", "HRSA-funded or look-alike site; other clinics are not in this data"), ...(pair && inCity ? near(benefits, 2, "Nearest benefits office", "City of Philadelphia public benefits site; there are none in this data for the other counties") : [])], rows });
}
/** Which boundaries the ring holds, with how many there are of each, and how the glass gets from one to the next. */
export function kindSheet(by, { counts, now, jump, pick, motion }) {
  const row = (k) => h("button", { type: "button", class: "k-row", "data-kind": k, "aria-pressed": String(k === now), disabled: !counts[k] && k !== now, onclick: () => { closeSheet(true); pick(k); } }, h("span", { class: "b-grow" }, KINDS[k].replace(/^./, (c) => c.toUpperCase())), h("span", {}, figure(counts[k] ?? 0, ["pair", "pairs"])));
  openSheet(by, h("div", { role: "dialog", "aria-label": "Boundary" }, Object.keys(KINDS).map(row), h("p", { class: "b-out" }, `Left out: under ${SHORTEST} miles shared, across the Delaware, or beside a park, airport, base or yard`), h("div", { class: "b-motion", role: "group", "aria-label": "From pair to pair" }, h("span", {}, "From pair to pair"), [["", "Fly"], ["jump", "Jump"]].map(([k, t]) => h("button", { type: "button", class: "ev-act", "data-move": k || "fly", "aria-pressed": String((jump ? "jump" : "") === k), onclick: (e) => { motion(k); for (const n of e.currentTarget.parentElement.querySelectorAll("button")) n.setAttribute("aria-pressed", String(n === e.currentTarget)); } }, t)))), { align: "end", dock: true });
}
