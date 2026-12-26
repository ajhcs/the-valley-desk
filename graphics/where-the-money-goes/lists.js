// The records behind the picture: every filer, both returns line by line, and the years.
import { h, s } from "../shared/page.js";
import { list, download, gap } from "../shared/evidence.js";
import { CUTS, LINES, beside, pieceOf, field, share, dollars, per, lineName, inside, standing, usd, full, day } from "./data.js";

const NONE = (y) => gap("unreported", `no ${y} return`), BLANK = gap("unreported", "left blank"), OWN = gap("na", "named otherwise"), UNPLACED = gap("na", "not placed"), AWAY = gap("na", "pay on line 24");
const money = (v) => (v === null || v === undefined ? BLANK : v), cents = (v) => (v?.gap ? v.word : usd(v));
const sheet = (r) => (r.url.endsWith(".pdf") ? "The return (PDF)" : r.url.endsWith(".zip") ? "IRS archive holding the return" : "The return (IRS data file)");
const note = (t) => h("span", {}, t);
/** A piece of a note, or a dot for any other filer. */
export const swatch = (side) => s("svg", { width: 16, height: 16, viewBox: "0 0 16 16", class: `swatch ${side}`, "aria-hidden": "true" }, side ? s("rect", { x: 1, y: 3.5, width: 14, height: 9 }) : s("circle", { cx: 8, cy: 8, r: 4 }));
const SOURCE = ["IRS Form 990 returns, Part IX", "https://www.irs.gov/charities-non-profits/form-990-series-downloads"];
const MEANS = ["Per $100 is dollars on the line divided by total functional expenses, line 25 column A, of the same return, times 100", "Left blank means the filer entered nothing; $0 means it entered zero", "Dollars as filed, of that year, not adjusted for prices", "Supplies and other costs is lines 13, 14 and 24 together, because filers put the same bill on different lines"];
const NAMES = "Names of lines 24a to 24e are the filer’s own words, read from each return on December 24, 2026";

function facts(D, r, cut, id, uses) {
  const w = D.who.get(r.ein), parts = inside(r, cut, id, uses);
  return { ids: [["EIN", w.number], ["IRS file", r.id]], facts: [["Filed as", w.filed], ["Covers", w.covers || (w.group ? "a group of organizations" : "this filer alone")], ["First day", day(r.s)], ...(r.first ? [["Filed", "twice, using the replacement or amendment"]] : [])],
    more: parts.length ? h("table", { class: "parts" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, pieceOf(cut, id).name), h("th", { scope: "col" }, "Dollars"), h("th", { scope: "col" }, "Of $100"))), h("tbody", {}, parts.map((p) => h("tr", {}, h("th", { scope: "row" }, p.n ? `${p.n}  ${p.name}` : p.name), h("td", {}, full(p.usd)), h("td", {}, usd(per(r, p.usd))))))) : null,
    links: [[sheet(r), r.url], ...(r.first ? [["The other filing", r.first.url]] : [])] };
}

/** The filers of a year: every one that stands beside the others and could have filed for it. */
const rowsIn = (D, f, year) => f.rows.filter((x) => beside(D, x.ein) && (x.r || (year >= D.who.get(x.ein).life[0] && year <= D.who.get(x.ein).life[1])));
export function makeLists({ D, state, chosen, compare, point, pick }) {
  let uses = null; const v = () => state.value, A = () => D.who.get(v().filer), B = () => D.who.get(v().with), per100 = (id, head, value, o = {}) => ({ id, get head() { return typeof head === "function" ? head() : head; }, unit: "$", decimals: 2, of: "of each $100", value, show: cents, ...o });
  const markOf = (ein) => swatch(ein === v().filer ? "side-a" : ein === v().with ? "side-b" : "");
  const filers = list({ name: "Every filer this year", things: ["filer", "filers"], sort: ["per", "down"], columns: [
    { id: "name", head: "Filer", value: (r) => r.w.name },
    per100("per", () => pieceOf(v().cut, chosen()).brief ?? pieceOf(v().cut, chosen()).name, (r) => (!r.r ? NONE(v().year) : r.away ? AWAY : money(r.v)), { always: true }),
    { id: "place", head: "Place", decimals: 0, first: "up", value: (r) => (!r.r ? NONE(v().year) : r.v === null ? BLANK : r.place?.rank ?? UNPLACED), show: (x, r) => (x?.gap ? x.word : `${x}${r.place.tied ? ", tied" : ""} of ${r.place.n}`), means: "1 is the highest hospital filer; a square is not placed" },
    { id: "usd", head: "Dollars", unit: "$M", decimals: 1, value: (r) => (r.r ? money(r.usd) : NONE(v().year)), means: "dollars on the lines of the chosen piece" },
    { id: "all", head: "All expenses", unit: "$M", decimals: 1, value: (r) => (r.r ? r.r.v.total : NONE(v().year)), means: "Form 990 Part IX line 25" },
    { id: "end", head: "Year ended", unit: "date", value: (r) => r.r?.e ?? NONE(v().year) },
  ], search: (r) => r.w.words, mark: (r) => markOf(r.id), onpoint: point,
    record: (r) => { if (!r.r) return { ids: [["EIN", r.w.number]], facts: [["Filed as", r.w.filed], ["Years here", `${D.yearsOf(r.id).at(-1)} to ${D.yearsOf(r.id)[0]}`]] }; const f = facts(D, r.r, v().cut, chosen(), uses); if (r.id !== v().filer && r.id !== v().with) f.more = h("div", {}, h("button", { type: "button", class: "ev-act", onclick: () => compare(r.id) }, `Compare ${r.w.short} with ${A().short}`), f.more); return f; } });
  const lines = list({ name: "Both returns, line by line", things: ["line", "lines"], sort: ["name", "up"], columns: [
    { id: "name", head: "Line of the return", value: (r) => `${r.n} ${r.name}`, order: ["in the order of the form", "last line first"] },
    per100("a", () => A().short, (r) => r.a, { always: true }), per100("b", () => B().short, (r) => r.b, { always: true }), per100("gap", "Difference", (r) => (typeof r.a === "number" && typeof r.b === "number" ? r.a - r.b : gap("na", "not both")), { means: "the first less the second" }),
  ], record: (r) => ({ facts: [["Part IX line", r.n], ["Piece", r.piece], ...["a", "b"].filter((k) => typeof r[k] === "number").map((k) => [(k === "a" ? A() : B()).short, full(r[`usd${k}`])])], more: split(r) }) });
  const years = list({ name: "Every year", things: ["year", "years"], sort: ["year", "down"], keep: true, columns: [
    { id: "year", head: "Year ended in", value: (r) => String(r.id), order: ["earliest first", "latest first"] }, per100("a", () => A().short, (r) => r.a, { always: true }), per100("b", () => B().short, (r) => r.b, { always: true }), per100("mid", "Median filer", (r) => r.mid),
    { id: "n", head: "In the median", unit: ["filer", "filers"], value: (r) => r.n, means: "hospital filers that entered an amount" },
  ], onchoose: (y) => { if (y && y !== v().year) state.set({ year: Number(y) }); }, record: (r) => ({ facts: ["filer", "with"].flatMap((k) => { const x = D.at(v()[k], r.id); return x ? [[D.who.get(v()[k]).short, `year ended ${day(x.e)}`]] : []; }), links: ["filer", "with"].flatMap((k) => { const x = D.at(v()[k], r.id); return x ? [[`${D.who.get(v()[k]).short}: ${sheet(x)}`, x.url]] : []; }) }) });
  /** What one line was for, at each of the two. */
  const split = (r) => { if (!uses) return null; const of = (k, u) => { const x = D.at(k === "a" ? v().filer : v().with, v().year), hit = x && uses.find((q) => q.id === x.id && q.n === r.id.split(":")[0] && q.u === u); return typeof r[k] !== "number" ? "" : hit ? full(hit.v) : "left blank"; };
    return h("table", { class: "parts" }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "What it is for"), h("th", { scope: "col" }, A().short), h("th", { scope: "col" }, B().short))), h("tbody", {}, CUTS.uses.pieces.map((p) => h("tr", {}, h("th", { scope: "row" }, p.brief ?? p.name), h("td", {}, of("a", p.id)), h("td", {}, of("b", p.id)))))); };
  const all = { filers, lines, years };
  const lineRows = () => {
    const { filer, with: other, year } = v(), a = D.at(filer, year), b = D.at(other, year), get = (r, n) => (r ? money(per(r, r.v[`l${n}`])) : NONE(year)), out = [];
    LINES.forEach(([n], i) => {
      const piece = CUTS.buys.pieces.find((p) => p.of.includes(n)).name, num = n === "24z" ? "24" : n, base = { piece, n: num, order: i, usda: a?.v[`l${n}`], usdb: b?.v[`l${n}`] };
      if (/^24[a-e]$/.test(n)) { for (const [k, r, w] of [["a", a, A()], ["b", b, B()]]) if (r?.v[`l${n}`]) out.push({ ...base, id: `${n}:${k}`, name: `${lineName(r, n)}, ${w.short}`, a: OWN, b: OWN, [k]: get(r, n) }); }
      else out.push({ ...base, id: `${n}:`, name: lineName(null, n), a: get(a, n), b: get(b, n) });
    }); return out;
  };
  const rowsOf = { filers: () => { const f = field(D, v().year, v().cut, chosen()); return rowsIn(D, f, v().year).map((x) => ({ away: f.away.includes(x.ein), place: standing(D, f, x.ein), id: x.ein, w: D.who.get(x.ein), r: x.r, v: x.v, usd: dollars(x.r, v().cut, chosen()) })); }, lines: lineRows,
    years: () => D.years.map((y) => { const f = field(D, y, v().cut, chosen()), g = (e) => { const r = D.at(e, y); return r ? money(share(r, v().cut, chosen())) : NONE(y); }; return { id: y, a: g(v().filer), b: g(v().with), mid: f.mid, n: f.n }; }) };
  for (const [k, l] of Object.entries(all)) l.onopen = (is) => { if (is && v().list !== k) state.set({ list: k }, { replace: true }); else if (!is && v().list === k) state.set({ list: "" }, { replace: true }); };
  const api = { all: Object.values(all), set(rows) {
    uses = rows; const p = pieceOf(v().cut, chosen()), pair = `${A().name} and ${B().name}`;
    filers.set({ rows: rowsOf.filers(), chosen: null, links: [note(`${p.name}, Form 990 Part IX ${p.form}`)] }); lines.set({ rows: rowsOf.lines(), links: [note(`${pair}, years ended in ${v().year}`), ...["filer", "with"].flatMap((k) => { const r = D.at(v()[k], v().year); return r ? [[`${D.who.get(v()[k]).short}: ${sheet(r)}`, r.url]] : []; })] }); years.set({ rows: rowsOf.years(), chosen: v().year, links: [note(`${p.name}, Form 990 Part IX ${p.form}`)] });
  }, close() { for (const l of Object.values(all)) if (l.isOpen) l.close?.(); }, sync(icon) { const want = v().list; for (const [k, l] of Object.entries(all)) if (l.isOpen && k !== want) l.close?.(); if (want && !all[want].isOpen) all[want].open(icon, { quiet: true }); },
  save() {
    const k = Object.keys(all).find((n) => all[n].isOpen); if (!k || k === "filers") return false; const { year, filer, with: other, cut } = v(), p = pieceOf(cut, chosen()), ra = D.at(filer, year), rb = D.at(other, year), rows = rowsOf[k](), info = (w, r) => `${w.name}, filed by ${w.filed}, EIN ${w.number}${r ? `, year ended ${day(r.e)}, IRS file ${r.id}, ${r.url}` : ""}`;
    const cols = k === "lines" ? [{ id: "n", head: "Part IX line", value: (r) => r.n }, { id: "name", head: "Name", value: (r) => r.name }, { id: "piece", head: "Piece", value: (r) => r.piece }, { id: "a", head: `${A().name} of each $100`, unit: "$", value: (r) => r.a }, { id: "b", head: `${B().name} of each $100`, unit: "$", value: (r) => r.b }, { id: "da", head: `${A().name} dollars`, unit: "$", value: (r) => (r.a?.gap ? r.a : r.usda) }, { id: "db", head: `${B().name} dollars`, unit: "$", value: (r) => (r.b?.gap ? r.b : r.usdb) }]
      : [{ id: "y", head: "Year ended in", value: (r) => String(r.id) }, { id: "a", head: `${A().name} of each $100`, unit: "$", value: (r) => r.a }, { id: "b", head: `${B().name} of each $100`, unit: "$", value: (r) => r.b }, { id: "m", head: "Median hospital filer of each $100", unit: "$", value: (r) => r.mid }, { id: "n", head: "Filers in the median", unit: "filers", value: (r) => r.n }, ...[["a", filer], ["b", other]].flatMap(([s, e]) => [{ id: `e${s}`, head: `${D.who.get(e).name} last day`, unit: "date", value: (r) => D.at(e, r.id)?.e ?? NONE(r.id) }, { id: `l${s}`, head: `${D.who.get(e).name} return`, value: (r) => D.at(e, r.id)?.url ?? NONE(r.id) }])];
    download({ file: k === "lines" ? `each-100-by-line-${year}` : `each-100-${chosen()}-by-year`, what: k === "lines" ? "Each $100 of spending, line by line, for two filers" : `${p.name}, of each $100 of spending, by year`, choices: { "Blue note": info(A(), ra), "Rust note": info(B(), rb), ...(k === "years" ? { Piece: `${p.name}, Form 990 Part IX ${p.form}` } : {}) }, shown: `all ${rows.length} ${k}`, dates: k === "lines" ? `years ended in ${year}` : `years ended in ${D.years.at(-1)} to ${D.years[0]}`, definitions: [...MEANS, NAMES], source: SOURCE, columns: cols, rows }); return true;
  } };
  return api;
}
/** Every filer of the year, every piece, in cents of each $100 and in dollars. */
export function saveFilers(D, v, id) {
  const p = pieceOf(v.cut, id), none = NONE(v.year), f = field(D, v.year, v.cut, id), rows = rowsIn(D, f, v.year).map((x) => ({ ...x, place: standing(D, f, x.ein), w: D.who.get(x.ein) })).sort((a, b) => a.w.name.localeCompare(b.w.name)), of = (f) => (x) => (x.r ? f(x.r, x) : none), side = (e) => (e === v.filer ? "blue note" : e === v.with ? "rust note" : "");
  const cols = [{ id: "n", head: "Filer", value: (x) => x.w.name }, { id: "s", head: "On the page", value: (x) => side(x.ein) || (!x.r ? "not drawn" : x.w.whole ? "a square" : "a dot") }, { id: "f", head: "Filed as", value: (x) => x.w.filed }, { id: "e", head: "EIN", value: (x) => x.w.number }, { id: "c", head: "Counted in the median", value: of((r, x) => (x.w.whole ? `no, ${x.w.covers}` : f.away.includes(x.ein) ? "no, its pay is on line 24" : "yes")) }, { id: "r", head: `Place for ${p.name}`, value: of((r, x) => (x.v === null ? BLANK : x.place?.rank ?? UNPLACED)), means: `1 is the highest of ${f.n} hospital filers that entered an amount; equal amounts share a place` }, { id: "d1", head: "First day", unit: "date", value: of((r) => r.s) }, { id: "d2", head: "Last day", unit: "date", value: of((r) => r.e) }, { id: "t", head: "All expenses", unit: "$", value: of((r) => r.v.total) },
    ...Object.entries(CUTS).flatMap(([cut, c]) => c.pieces.flatMap((q) => [{ id: `p${q.id}`, head: `${q.name} of each $100`, unit: "$", value: of((r) => money(share(r, cut, q.id))), means: `Part IX ${q.form}` }, { id: `u${q.id}`, head: `${q.name} dollars`, unit: "$", value: of((r) => money(dollars(r, cut, q.id))) }])), { id: "i", head: "IRS file number", value: of((r) => `IRS ${r.id}`) }, { id: "l", head: "Return", value: of((r) => r.url) }];
  download({ file: `each-100-of-spending-${v.year}`, what: "Where each $100 of spending goes, by filer", choices: { "Blue note": D.who.get(v.filer).name, "Rust note": D.who.get(v.with).name, Piece: `${p.name}, Form 990 Part IX ${p.form}`, Cut: CUTS[v.cut].name }, shown: `all ${rows.length} filers, ${rows.filter((x) => x.r).length} with a return`, dates: `years ended in ${v.year}`, definitions: [...MEANS, "The median is over the hospital filers that entered an amount, and places count from the highest of them; the University of Pennsylvania’s return covers the whole university and is not counted", "Parents, filers mostly outside the nine counties, Thomas Jefferson University and returns from before a hospital opened are not in this file unless chosen on the page; Tower Health is counted from fiscal 2018"], source: SOURCE, columns: cols, rows });
}
