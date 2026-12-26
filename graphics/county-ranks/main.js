import { createState, h, s, ready, fail, commons, COUNTIES } from "../shared/page.js";
import { corner, links, mend, openSheet, closeSheet } from "../shared/corner.js";
import { list, key, download, gap } from "../shared/evidence.js";
import { load, M, RANKED, GROUPS, FIPS, YESNO, byCode, digits, full, between, nth, placeWord, sum, doubt, earlier, PER, NOT_RANKED, NO_RANGE } from "./data.js";

const state = createState({ county: "42101", with: "42091", measure: "", nine: false, lit: "", rung: 0, list: false });
const COLOR = ["var(--viz-1)", "var(--viz-2)"], NAME = (c) => COUNTIES[c], ALL = new Intl.ListFormat("en-US").format(FIPS.map(NAME).sort());
const px = (v) => `${Math.round(v * 10) / 10}px`, put = (el, x, y, w, hh) => { el.style.transform = `translate(${px(x)}, ${px(y)})`; if (w !== undefined) el.style.width = px(w); if (hh !== undefined) el.style.height = px(hh); };

try {
  const src = await load(); await Promise.all(["400", "600"].map((w) => document.fonts.load(`${w} 13px "IBM Plex Sans"`)));
  mend(state, (v) => {
    const county = COUNTIES[v.county] ? v.county : "42101", other = COUNTIES[v.with] && v.with !== county ? v.with : county === "42091" ? "42101" : "42091", measure = byCode.has(v.measure) ? v.measure : "";
    return { county, with: other, measure, nine: (v.nine && !!measure) || measure === YESNO, lit: GROUPS.some((g) => g.id === v.lit) ? v.lit : "", rung: v.rung >= 1 && v.rung <= 9 ? Math.round(v.rung) : 0 };
  });
  /* the gallery can set one county to the other's: the two then trade places */
  const now = () => { const v = state.value, a = COUNTIES[v.county] ? v.county : "42101"; let b = COUNTIES[v.with] ? v.with : "42091"; if (a === b) b = a === "42091" ? "42101" : "42091"; const m = byCode.get(v.measure) ?? null; return { ...v, a, b, m, nine: (v.nine && !!m) || m?.code === YESNO }; };
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  /* ---------- parts, made once ---------- */
  const app = document.getElementById("app");
  const word = (id, run) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: run });
  const wa = word("county", () => openSheet(wa, countySheet(0))), wb = word("with", () => openSheet(wb, countySheet(1))), wm = word("on", () => openSheet(wm, measureSheet()));
  const title = h("h1", {}, "Where ", wa, " and ", wb, " rank"), scope = h("p", { class: "scope" }, h("span", {}, "on "), wm, h("span", { class: "tail" })), tail = scope.lastChild;
  const fig = h("table", { id: "fig" }), turn = h("button", { type: "button", class: "ev-act turn", id: "turn", onclick: () => { const v = now(); state.set(v.nine ? { nine: false, ...(v.m.ranked ? {} : { measure: "" }) } : { nine: true }); } }), said = h("div", { class: "said", "aria-live": "polite" }, fig);
  const pic = h("div", { id: "pic", role: "group" }), under = s("svg", { class: "under", "aria-hidden": "true" }), ends = [h("p", { class: "end" }, "Healthier end"), h("p", { class: "end" }, "Less healthy end")];
  const rails = [h("i", { class: "rail" }), h("i", { class: "rail" })], rungs = Array.from({ length: 9 }, (_, i) => ({ bar: h("i", { class: "rung" }), shelf: h("i", { class: "shelf" }), label: h("button", { type: "button", class: "nth", "data-rung": i + 1, onclick: () => state.set({ rung: i + 1 }) }, nth(i + 1)) }));
  const heads = [0, 1].map((i) => h("p", { class: `head s${i}`, "aria-hidden": "true" }));
  /* a plate that travels under a resting mouse is not pointed at: the hand has to move first */
  let hand = [0, 0], rest = [0, 0], keyed = false, waiting = null; const moved = (e) => e.pointerType === "mouse" && Math.hypot(e.clientX - rest[0], e.clientY - rest[1]) > 4;
  for (const n of ["pointermove", "pointerdown"]) addEventListener(n, (e) => { hand = [e.clientX, e.clientY]; keyed = false; if (waiting && moved(e)) { const id = waiting; waiting = null; if (table.el.contains(e.target)) point(id, true); } }, true);
  addEventListener("keydown", () => { keyed = true; }, true);
  const plates = [0, 1].map((side) => new Map(M.map((m) => {
    const el = h("button", { type: "button", class: `plate s${side} ${m.result ? "res" : "con"}`, "data-code": m.code, "data-side": side, tabindex: "-1", "aria-label": m.name }, h("span", { class: "nm" }), h("i", { class: "end95" }));
    el.addEventListener("click", () => touch(m.code)); el.addEventListener("pointermove", (e) => { if (moved(e)) point(m.code); }); el.addEventListener("pointerleave", () => point(null)); el.addEventListener("focus", () => { if (el.matches(":focus-visible")) point(m.code); }); el.addEventListener("blur", () => point(null)); el.addEventListener("keydown", (e) => walk(e, side, m.code)); return [m.code, el];
  })));
  const people = new Map(FIPS.map((c) => { const el = h("button", { type: "button", class: "who", "data-c": c }, h("span", { class: "p" }), h("span", { class: "n" }, NAME(c)), h("span", { class: "v" }), h("span", { class: "r95" })); el.addEventListener("click", () => state.set({ with: c })); const on = () => { if (innerWidth < 700) return; hover = c; tell(); }, off = () => { hover = null; tell(); }; el.addEventListener("pointermove", (e) => { if (moved(e) && hover !== c) on(); }); el.addEventListener("pointerleave", off); el.addEventListener("focus", () => { if (el.matches(":focus-visible")) on(); }); el.addEventListener("blur", off); return [c, el]; }));
  pic.append(under, ...rungs.map((r) => r.shelf), ...rungs.map((r) => r.bar), ...rails, ...ends, ...heads, ...rungs.map((r) => r.label), ...plates[0].values(), ...plates[1].values(), ...people.values());
  const swatch = (cls) => () => s("svg", { width: 16, height: 16, class: `sw ${cls}` }, s("rect", { width: 16, height: 16, rx: 1 }));
  const endmark = (cls) => h("i", { class: `sample ${cls}`, "aria-hidden": "true" }, h("i", { class: "end95" }));
  const legend = key({ act: "highlight", value: state.value.lit || null, onchange: (id) => state.set({ lit: id ?? "" }), items: GROUPS.map((g) => ({ id: g.id, mark: swatch(g.id === "health" ? "solid" : "pale"), name: g.name, count: RANKED.filter((m) => m.group === g.id).length, unit: g.id === "health" ? ["measure", "measures"] : "", says: g.name })) });
  const ends95 = h("div", { class: "ends95" }, h("p", {}, "95% range"), h("div", {}, [["meets", "overlaps another county’s"], ["clear", "overlaps none"], ["open", "none to compare"]].map(([c, name]) => h("p", { class: "ev-item" }, endmark(c), name))));
  const foot = h("div", { class: "foot" }, legend.el, ends95);

  /* ---------- the list ---------- */
  const place = (side) => (m) => { const r = m.at[side ? now().b : now().a]; return !m.ranked ? NOT_RANKED : r.place ?? r.gone; };
  const slim = innerWidth < 700, of = (side) => (side ? now().b : now().a);
  const col = (side) => [
    { id: `p${side}`, get head() { return NAME(of(side)); }, of: slim ? "place" : "place of nine", value: place(side), show: (x, m) => `${nth(x)}${m.at[of(side)].tied ? ", tied" : ""}`, order: ["1st first", "last first"], first: "up", always: true },
    { id: `v${side}`, get head() { return NAME(of(side)); }, of: "figure", width: 130, value: (m) => (m.at[of(side)].v === null ? m.at[of(side)].gone : full(m, m.at[of(side)].v)) }];
  const [pa, va] = col(0), [pb, vb] = col(1);
  const columns = () => [{ id: "name", head: "Measure", value: (m) => m.name }, pa, pb, { id: "gap", head: "Places apart", value: (m) => (m.ranked ? Math.abs(m.at[of(0)].place - m.at[of(1)].place) : NOT_RANKED), always: !slim }, va, vb, { id: "group", head: "Group", value: (m) => m.groupName, record: true }, { id: "years", head: "Years", value: (m) => m.years, record: true }];
  const pageOf = (c) => `https://www.countyhealthrankings.org/health-data/${c.startsWith("42") ? "pennsylvania" : "new-jersey"}/${NAME(c).toLowerCase()}?year=2025`, stuck = (m) => `The publisher’s range ends at the figure itself in ${m.stuck} counties, so the ranges are not drawn or compared`;
  let table; const build = () => list({
    name: "Measures", width: 540, needs: 760, things: ["measure", "measures"], columns: columns(), sort: slim ? ["p0", "down"] : ["gap", "down"], mark: slim ? undefined : (m) => swatch(m.result ? "solid" : "pale")(), search: (m) => `${m.def} ${m.source} ${m.code}`,
    record: (m) => ({ ids: [["Publisher’s measure number", m.code]], facts: [["Counted", m.def], ...(PER[m.code] ? [["Also published as", PER[m.code]]] : []), ["Collected by", m.source], ...(m.modeled ? [["Kind of figure", "Modeled estimate"]] : []), ...(m.stuck ? [["95% ranges", stuck(m)]] : [])], links: [...[now().a, now().b].map((c) => [`${NAME(c)}, publisher’s page`, pageOf(c)]), ["Measure in the Commons", commons(`?view=measures&dataset=${encodeURIComponent("regional:county-health-rankings-2025")}&q=${encodeURIComponent(m.label)}`)]], more: h("div", {}, nineTable(m), before(m)) }),
    where: (id) => plates[0].get(id), onchoose: (id) => state.set({ measure: id ?? "", nine: id ? now().nine || id === YESNO : false }),
    onpoint: (id) => { if (id && !keyed && Math.hypot(hand[0] - rest[0], hand[1] - rest[1]) <= 4) waiting = id; else { waiting = null; point(id, true); } },
  });
  const nineTable = (m) => h("table", { class: "nine" }, h("caption", {}, `Nine counties, ${m.pct ? "% " : ""}${m.unit || "yes or no"}, ${m.years}`), h("thead", {}, h("tr", {}, ["Place", "County", "Figure", "95% range"].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, m.order.map((c) => { const r = m.at[c]; return h("tr", {}, h("td", {}, r.place ? `${nth(r.place)}${r.tied ? ", tied" : ""}` : "not ranked"), h("th", { scope: "row" }, NAME(c)), h("td", {}, r.v === null ? r.gone.word : digits(m, r.v)), h("td", {}, r.has ? `${digits(m, r.lo)} to ${digits(m, r.hi)}` : "not published")); })), m.ranked ? h("tfoot", {}, [["Pennsylvania", m.states[42]], ["New Jersey", m.states[34]], ["United States", m.us]].map(([n, x]) => h("tr", {}, h("td", {}), h("th", { scope: "row" }, n), h("td", {}, x === null ? "not published" : digits(m, x)), h("td", {})))) : null);
  /** The two counties in the years before, each year with its own places. */
  const before = (m) => { const box = h("div", {}); if (!m.ranked) return box; const two = [now().a, now().b];
    earlier(m).then(({ rows }) => { if (rows.length) box.append(h("table", { class: "past" }, h("caption", {}, `Earlier years, place of nine and ${m.pct ? "% " : ""}${m.unit}`), h("thead", {}, h("tr", {}, ["Years", ...two.map(NAME)].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, rows.flatMap((r, i) => [h("tr", {}, h("th", { scope: "row" }, r.period, r.note ? h("small", {}, r.note) : null), two.map((c) => h("td", {}, `${placeWord(r.at[c])}, ${digits(m, r.at[c].v, r.at[c].rough ? 0 : Math.min(m.dec, 1))}`))), r.starts && i < rows.length - 1 ? h("tr", { class: "cut" }, h("th", { colspan: 3 }, "Older series, not joined to the one above")) : null].filter(Boolean))))); }).catch(() => box.append(h("p", {}, "Earlier years could not be loaded"))); return box; };

  /* ---------- corner ---------- */
  const credit = src.notice.match(/^.*? is implied\./)?.[0] ?? src.publisher;
  const source = () => { const m = now().m; return {
    cite: cite(),
    from: [links([[src.title, src.source_url, src.publisher]]), "The figures come from 2017 to 2024, by measure. Each measure gives its own years."],
    counted: [...(m ? [`${m.name}: ${m.def} Collected by ${m.source}.${m.modeled ? " A modeled estimate." : ""}${m.varies ? " The publisher notes that years or availability differ by state." : ""}`, m.stuck ? `${stuck(m)}.` : ""] : []), "The 29 measures the publisher counts in its 2025 county summaries, of the 90 in its file. 28 can be ranked. Drinking water violation is a yes or no and is in the list.", "Place: 1 plus the counties nearer the healthier end, among these nine. All measures on a rung share its place, and so do equal figures. Which end is healthier follows the publisher. Our count, not a published rank. The publisher asks for care in comparing counties of two states.", "This is the publisher’s full release of 2025. Its supplement of March 2026 leaves some of these measures empty and is not used. Earlier years in the list are its own trend series, or its releases of 2020 to 2024; some are rounded to a whole percent."],
    marks: ["95% range: the publisher’s own. Where two ranges overlap, the two counties may not differ. None to compare: no range is published, or it ends at the figure itself."], credit: `${credit} Commons data of December 24, 2026.`,
  }; };
  const save = () => { const v = now(), ms = v.nine ? [v.m] : table.rows, rows = ms.flatMap((m) => m.order.map((c) => ({ m, r: m.at[c], c })));
    download({ file: v.nine ? `county-ranks-${v.m.name.toLowerCase().replace(/[^a-z]+/g, "-")}` : "county-ranks-delaware-valley", what: v.nine ? `${v.m.name}, nine counties` : "Places of nine counties on County Health Rankings measures", choices: { Counties: `${NAME(v.a)} and ${NAME(v.b)}`, ...(v.m ? { Measure: v.m.name } : {}), ...(v.lit ? { Highlighted: GROUPS.find((g) => g.id === v.lit).name } : {}) },
      shown: `${ms.length} ${ms.length === 1 ? "measure" : "measures"}, nine counties each${table.search && !v.nine ? `, matching the search “${table.search}”` : ""}`, dates: v.nine ? v.m.years : "2017 to 2024, by measure", source: [src.title, src.publisher, src.source_url, credit], definitions: ["Which end is healthier follows the publisher.", "Drinking water violation is yes (1) or no (0) and is not ranked."], rows,
      columns: [["Measure", (x) => x.m.name], ["Group", (x) => x.m.groupName], ["County", (x) => `${NAME(x.c)} County`], ["County FIPS", (x) => x.c], ["Place of nine", (x) => (x.m.ranked ? x.r.place ?? x.r.gone : NOT_RANKED), "1 plus the counties nearer the healthier end; equal figures share a place; our count, not a published rank"], ["Tied", (x) => (x.m.ranked ? (x.r.tied ? "yes" : "no") : NOT_RANKED)], ["Value", (x) => (x.r.v === null ? x.r.gone : x.r.v)], ["Counted in", (x) => (x.m.code === YESNO ? "1 = violation, 0 = none" : x.m.pct ? `percent ${x.m.unit}` : x.m.unit)], ["95% low", (x) => x.r.lo ?? NO_RANGE], ["95% high", (x) => x.r.hi ?? NO_RANGE], ["95% range against the other eight", (x) => (!x.m.ranked ? NOT_RANKED : x.r.has && x.m.stuck ? gap("na", "not compared because the range ends at the figure") : { open: NO_RANGE, meets: "overlaps another county’s", clear: "overlaps none" }[doubt(x.m, x.r)])], ["Modeled estimate", (x) => (x.m.modeled ? "yes" : "no")], ["Its state", (x) => x.m.states[x.c.slice(0, 2)] ?? NO_RANGE], ["United States", (x) => x.m.us ?? NO_RANGE], ["Healthier end", (x) => (x.m.high ? "high" : "low")], ["Years", (x) => x.m.years], ["Definition", (x) => x.m.def], ["Collected by", (x) => x.m.source], ["Measure number", (x) => x.m.code]].map(([head, value, means]) => ({ id: head, head, value, means })) }); };
  table = build(); const acts = corner({ reset: () => state.reset(), source, download: save, list: table });
  const left = h("div", { class: "lead-in" }, title, scope), head = h("header", {}, left, said); app.append(head, pic, foot, acts.el);

  /* ---------- sheets ---------- */
  function finger(c) { // nine steps, one square for a measure
    const t = sum(c).steps, g = s("svg", { viewBox: "0 0 206 34", class: "finger", "aria-hidden": "true" }); t.forEach((l, i) => { g.append(s("path", { d: `M${i * 23} 33.5h20`, class: "b" })); l.forEach((m, k) => g.append(s("rect", { x: i * 23 + (k % 4) * 5, y: 27 - Math.floor(k / 4) * 5, width: 4, height: 4, class: m.result ? "r" : "c" }))); }); return g;
  }
  function countySheet(side) {
    const v = now(), here = side ? v.b : v.a;
    const row = (c) => { const t = sum(c); return h("button", { type: "button", class: "k-row c-row", "data-pick": c, "aria-pressed": String(c === here), "aria-label": `${NAME(c)}: first on ${t.first} and last on ${t.last} of ${t.n} measures`, onclick: () => { closeSheet(true); const other = side ? v.a : v.b; state.set(c === other ? { county: v.b, with: v.a } : side ? { with: c } : { county: c }); } }, h("span", { class: "n" }, NAME(c)), finger(c)); };
    return h("div", { class: `counties s${side}` }, h("div", { class: "c-heads", "aria-hidden": "true" }, h("b", {}, "County"), h("span", { class: "axis" }, h("span", {}, "1st"), h("span", {}, swatch("solid")(), "Health results"), h("span", {}, "9th"))), [...FIPS].sort((x, y) => NAME(x).localeCompare(NAME(y))).map(row));
  }
  function measureSheet() {
    const v = now(), row = (m) => h("button", { type: "button", class: "k-row m-row", "data-pick": m.code, "aria-pressed": String(v.nine && v.m === m), onclick: () => { closeSheet(true); state.set({ measure: m.code, nine: true }); } }, h("span", { class: "n" }, m.name), [v.a, v.b].map((c, i) => h("span", { class: `s${i}` }, m.ranked ? nth(m.at[c].place) : "not ranked")));
    return h("div", { class: "measures" }, h("button", { type: "button", class: "k-row m-row", "data-pick": "", "aria-pressed": String(!v.nine), onclick: () => { closeSheet(true); state.set({ nine: false, ...(v.m && !v.m.ranked ? { measure: "" } : {}) }); } }, h("span", { class: "n" }, `${RANKED.length} health measures`), h("span", { class: "s0" }, NAME(v.a)), h("span", { class: "s1" }, NAME(v.b))), GROUPS.map((g) => [h("p", { class: "m-head" }, g.name), M.filter((m) => m.group === g.id).map(row)]));
  }

  /* ---------- touch and point ---------- */
  let near = null, hover = null, from = false;
  function touch(code) { const v = now(); if (v.nine) return; const el = document.activeElement, shut = el?.classList.contains("shut"), at = shut ? byCode.get(code).at[el.dataset.side === "1" ? v.b : v.a].place : 0; state.set({ measure: v.measure === code && !shut ? "" : code, ...(at ? { rung: at } : {}) }); }
  function point(code, listed = false) { if (code === near || code && innerWidth < 700) return; /* on a phone the line answers to a press: a longer answer would move the plates under the finger */ near = code; from = listed; mark(); tell(); if (!listed && table.isOpen) table.point(code); }
  function walk(e, side, code) {
    const v = now(), c = side ? v.b : v.a, seq = sequence(c), i = seq.indexOf(code), at = byCode.get(code).at[c].place ?? 10; if (v.nine) return; let to;
    if (e.key === "ArrowRight") to = seq[i + 1]; else if (e.key === "ArrowLeft") to = seq[i - 1]; else if (e.key === "Home") to = seq[0]; else if (e.key === "End") to = seq.at(-1);
    else if (e.key === "ArrowDown") to = seq.find((k) => (byCode.get(k).at[c].place ?? 10) > at); else if (e.key === "ArrowUp") { const up = seq.filter((k) => (byCode.get(k).at[c].place ?? 10) < at), p = up.length && (byCode.get(up.at(-1)).at[c].place ?? 10); to = up.find((k) => (byCode.get(k).at[c].place ?? 10) === p); }
    else if (e.key === "Escape" && v.measure) to = (state.set({ measure: "" }), null); else return; e.preventDefault();
    if (to) { for (const el of plates[side].values()) el.tabIndex = -1; const el = plates[side].get(to); el.tabIndex = 0; el.focus(); }
  }
  const sequence = (c) => [...sum(c).steps.flat().map((m) => m.code)];

  /* ---------- words ---------- */
  /** Two rows of figures under the two names, and the gap between them. */
  function rows(first, cols, body, big = false) {
    const phone = innerWidth < 700; fig.classList.toggle("big", big); // on a phone the name of the measure stands over the columns
    fig.replaceChildren(...(phone && first && !big ? [h("caption", {}, first)] : []), h("thead", {}, h("tr", {}, h("th", { scope: "col" }, phone && !big ? "" : first), cols.map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", {}, body.map(([name, color, ...cells]) => h("tr", { class: color ? "" : "apart" }, h("th", { scope: "row", style: color ? { color } : {} }, name), cells.map((x) => h("td", {}, x))))));
  }
  const verdict = (m, x, y) => (m.stuck || !x.has || !y.has ? "" : x.meets.includes(y.c) ? "overlap" : "no overlap"), rangeOf = (m, x) => (m.stuck ? "not compared" : x.has ? `${digits(m, x.lo)} to ${digits(m, x.hi)}` : "not published");
  const apartOf = (m, x, y) => (x.v === null || y.v === null ? "" : between(m, x.v, y.v).replace(/ apart$/, "").replace("Exactly the same", "the same"));
  function compare(m, a, b, cb = COLOR[1]) {
    const x = m.at[a], y = m.at[b], one = (k) => (k.v === null ? k.gone.word : digits(m, k.v)), first = now().nine ? "" : [h("b", {}, m.name), `, ${m.years}`];
    if (!m.ranked) return rows(first, ["Violations, not ranked"], [[x, a, COLOR[0]], [y, b, cb]].map(([k, c, color]) => [NAME(c), color, k.v === null ? k.gone.word : k.v ? "at least one" : "none"]));
    const phone = innerWidth < 700, range = (k) => (phone && now().nine && m.usable ? "" : rangeOf(m, k)), gap = apartOf(m, x, y); // on a phone the nine have their ranges under the figures
    rows(first, [["Place", h("span", { class: "of" }, " of nine"), ",", h("br"), m.high ? "highest first" : "lowest first"], (m.pct ? "% " : "") + m.unit, m.modeled ? ["Modeled figure,", h("br"), "95% range"] : "95% range"], [[NAME(a), COLOR[0], placeWord(x), one(x), range(x)], [NAME(b), cb, placeWord(y), one(y), range(y)], ["Apart", null, "", phone && !m.pct ? gap.replace(/ (days|years|visits|µg)$/, "") : gap, verdict(m, x, y)], ...(now().nine && m.us !== null ? [["United States", null, "", digits(m, m.us), ""]] : [])]);
  }
  function tell() {
    const v = now(), m = v.nine ? v.m : byCode.get(near) ?? v.m;
    if (v.nine && hover && hover !== v.a && hover !== v.b) return compare(v.m, v.a, hover, "var(--text)"); if (m) return compare(m, v.a, v.b);
    const g = GROUPS.find((x) => x.id === v.lit), set = g ? RANKED.filter((x) => x.group === g.id) : RANKED, S = [v.a, v.b].map((c) => sum(c, set)), n = `${set.length} measures`;
    rows(g ? [h("b", {}, g.name), `, ${n}`] : h("b", {}, n), [S.some((x) => x.tiedFirst) ? "First or tied" : "First", S.some((x) => x.tiedLast) ? "Last or tied" : "Last"], S.map((x, i) => [NAME(i ? v.b : v.a), COLOR[i], x.first, x.last]), true);
  }
  /** The sentence to cite, from what is chosen, never from what is only pointed at. */
  function cite() {
    const v = now(), m = v.m, A = `${NAME(v.a)}${v.a === "42101" ? "" : " County"}`, B = `${NAME(v.b)}${v.b === "42101" ? "" : " County"}`, out = [], us = `${src.title}, ${src.publisher}.`, nine = `the nine counties of the Delaware Valley (${ALL})`;
    if (m) {
      const x = m.at[v.a], y = m.at[v.b], one = (r) => (r.v === null ? r.gone.word : full(m, r.v));
      out.push(`${m.name}, ${m.years}:`);
      if (!m.ranked) out.push(`${A} ${x.v ? "at least one" : "none"}, ${B} ${y.v ? "at least one" : "none"}. Yes or no, not ranked. ${m.order.filter((c) => m.at[c].v === 1).length} of ${nine} had at least one.`);
      else out.push(`${A} ${one(x)}, ${placeWord(x)}, and ${B} ${one(y)}, ${placeWord(y)}, of ${nine}, ${m.high ? "highest" : "lowest"} first.`, x.v === null || y.v === null ? "" : `${between(m, x.v, y.v)}.`,
        m.stuck ? "95% ranges not compared: the publisher’s ends at the figure itself in some counties." : x.has && y.has ? `95% ranges ${rangeOf(m, x)} and ${rangeOf(m, y)}, which ${x.meets.includes(v.b) ? "overlap" : "do not overlap"}.` : m.ranges ? `No 95% range published for ${[x.has ? "" : A, y.has ? "" : B].filter(Boolean).join(" or ")}.` : "No 95% range published.");
      out.push(m.modeled ? `Modeled estimates.` : "", m.ranked && m.us !== null ? `United States: ${full(m, m.us)}.` : "", m.def);
    } else {
      const g = GROUPS.find((x) => x.id === v.lit), set = g ? RANKED.filter((x) => x.group === g.id) : RANKED, one = (c, name) => { const k = sum(c, set), n = (z) => z || "none"; return `${name} is ${k.tiedLast ? "last or tied for last" : "last"} on ${n(k.last)} and ${k.tiedFirst ? "first or tied for first" : "first"} on ${n(k.first)}`; };
      out.push(`On ${set.length} ${g ? `measures of ${g.name.toLowerCase()}` : "health measures"}, among ${nine}, ${one(v.a, A)}; ${one(v.b, B)}.`, `Each measure has its own years, ${g ? "between 2017 and 2024" : "2017 to 2024"}.${g ? "" : " Drinking water violation, a yes or no, is left out."}`);
    }
    if (!m || m.ranked) out.push("Places counted by Valley Desk, not published ranks; which end is healthier follows the publisher.");
    return [...out, us].filter(Boolean).join(" ");
  }
  /** Which plates stand forward. */
  function mark() {
    const v = now(), on = near ?? v.measure, hot = byCode.get(on);
    for (const side of [0, 1]) for (const [code, el] of plates[side]) { const m = byCode.get(code); el.classList.toggle("on", !!on && code === on); el.classList.toggle("off", !v.nine && (on ? code !== on && !!v.measure && !near : !!v.lit && m.group !== v.lit)); el.setAttribute("aria-pressed", String(code === v.measure)); }
    pic.classList.toggle("held", !!v.measure && !v.nine);
    rungs.forEach((r, i) => { r.label.classList.toggle("a", hot?.at[v.a].place === i + 1); r.label.classList.toggle("b", hot?.at[v.b].place === i + 1);
      const c = v.nine ? v.m.order[i] : null; r.bar.classList.toggle("a", v.nine ? c === v.a : hot?.at[v.a].place === i + 1); r.bar.classList.toggle("b", v.nine ? c === v.b : hot?.at[v.b].place === i + 1); });
  }
  let L = null; // what the last layout decided

  /* ---------- layout ---------- */
  const ctx = document.createElement("canvas").getContext("2d"), wide = (t, w = 400, z = 13) => { ctx.font = `${w} ${z}px "IBM Plex Sans"`; return ctx.measureText(t).width; };
  const need1 = (m, k) => wide(m[k], m.result ? 600 : 400) + 23, SHORT = Math.max(...M.filter((m) => m.ranked).map((m) => need1(m, "short")));
  function layout() {
    const v = now(), W = pic.clientWidth, phone = W < 560, low = innerHeight < 720 && innerWidth > 699, top = pic.getBoundingClientRect().top + scrollY, room = innerHeight - top - (v.nine ? 92 : foot.offsetHeight + (low ? 24 : 36));
    const lw = phone ? 54 : W < 900 ? 72 : 88, gut = phone ? 6 : 14, lx = Math.round((W - lw) / 2), side = lx - gut, gap = low ? 2 : 3;
    const cols = Math.max(1, Math.min(4, Math.floor((side + gap) / (SHORT + gap))));
    const pw = Math.min((side + gap) / cols - gap, 214), sa = sum(v.a).steps, sb = sum(v.b).steps, open = phone ? v.rung || fullest(sa) : 0;
    const box = 21, per = Math.floor((side + gap) / (box + gap)), need = (l, i) => Math.max(1, Math.ceil(l.length / (phone ? (i + 1 === open ? 1 : per) : cols)));
    const rows = sa.map((l, i) => Math.max(need(l, i), need(sb[i], i))), total = rows.reduce((a, b) => a + b, 0), air = phone ? 12 : low ? 3 : room < 620 ? 8 : 12, headroom = phone ? 34 : low ? 0 : 6;
    let ph = phone ? box : Math.max(low ? 19 : 21, Math.min(30, (room - headroom - 9 * air - 10) / total - gap)); const tall = phone ? 37 : ph;
    let y = headroom; const base = rows.map((n, i) => { y += air + n * ((phone && i + 1 === open ? tall : ph) + gap); return y; });
    const high = v.nine ? Math.max(phone ? 470 : 440, Math.min(room, 640)) : y + 12;
    L = { lx, lw, base, y: new Map(), phone, open };
    pic.style.height = px(high); pic.dataset.view = v.nine ? "nine" : "ladder"; pic.dataset.kind = v.nine && !v.m.ranked ? "groups" : "rungs"; pic.classList.toggle("phone", phone); pic.style.setProperty("--ph", px(ph));
    pic.setAttribute("aria-label", v.nine ? `${v.m.name}, nine counties${v.m.ranked ? " at their true distances" : " in two groups"}` : `Nine places, with the measures of ${NAME(v.a)} on the left and ${NAME(v.b)} on the right`);
    if (v.nine) return v.m.ranked ? nine(v, W, high, phone, lw, lx) : groups(v, W, phone);
    for (const r of rails) r.style.visibility = ""; put(rails[0], lx, phone ? 6 : 0, 5, y + 12 - (phone ? 6 : 0)); put(rails[1], lx + lw - 5, phone ? 6 : 0, 5, y + 12 - (phone ? 6 : 0));
    rungs.forEach((r, i) => { r.bar.classList.remove("near"); r.bar.style.visibility = ""; put(r.bar, lx, base[i], lw); put(r.shelf, 0, base[i] + 1, W); put(r.label, lx + 5, phone && i + 1 === open && rows[i] > 2 ? base[i] - rows[i] * (tall + gap) + 6 : base[i] - (phone ? 27 : low ? 23 : 26), lw - 10); r.label.tabIndex = phone ? 0 : -1; r.label.disabled = !phone; r.label.setAttribute("aria-expanded", phone ? String(i + 1 === open) : null); if (!phone) r.label.removeAttribute("aria-expanded"); r.label.setAttribute("aria-label", `${nth(i + 1)} place: ${NAME(v.a)} ${sa[i].length} measures, ${NAME(v.b)} ${sb[i].length}`); });
    [v.a, v.b].forEach((c, sd) => {
      const steps = sd ? sb : sa, set = (m, x, yy, w, hh, shut) => { const el = plates[sd].get(m.code), r = m.at[c]; el.classList.toggle("shut", shut); el.dataset.place = r.place ?? ""; for (const k of ["meets", "clear", "open"]) el.classList.toggle(k, doubt(m, r) === k); el.firstChild.textContent = need1(m, "name") <= w ? m.name : m.short; put(el, x, yy, w, hh); el.disabled = false; el.setAttribute("aria-label", `${m.name}, ${NAME(c)}: ${r.v === null ? r.gone.word : full(m, r.v)}, ${placeWord(r)}${m.ranked ? " of nine" : ""}`); };
      steps.forEach((l, i) => l.forEach((m, k) => {
        const full1 = phone && i + 1 === open, n = phone ? (full1 ? 1 : per) : cols, w = phone ? (full1 ? side : box) : pw, hh = full1 ? tall : ph, cx = k % n, ry = full1 ? l.length - 1 - k : Math.floor(k / n), x = sd ? lx + lw + gut + cx * (w + gap) : lx - gut - (cx + 1) * (w + gap) + gap;
        set(m, x, base[i] - (ry + 1) * (hh + gap) + 1, w, hh, phone && !full1);
      }));
      put(plates[sd].get(YESNO), sd ? lx + lw + gut : lx - gut - 40, 0, 40, ph);
    });
    const seqs = [sequence(v.a), sequence(v.b)]; plates.forEach((p, i) => { const keep = v.m?.ranked ? v.measure : seqs[i][0]; for (const [k, el] of p) el.tabIndex = k === keep ? 0 : -1; });
    heads.forEach((el, i) => { el.textContent = NAME(i ? v.b : v.a); el.hidden = !phone; put(el, i ? lx + lw + gut : 0, 0, i ? W - lx - lw - gut : lx - gut); });
    /* the two ends are named in the emptier corner of the picture */
    const free = (i, sd) => (sd ? sb : sa)[i].length, tw = [wide("Healthier end", 400, 16), wide("Less healthy end", 400, 16)];
    [[0, 0], [8, 1]].forEach(([i, k]) => { const sd = free(i, 0) <= free(i, 1) ? 0 : 1, yy = base[i] - 23; ends[k].hidden = phone || free(i, sd) > cols - 1; put(ends[k], sd ? W - tw[k] - 2 : 0, yy); });
    under.replaceChildren(); for (const el of people.values()) { el.tabIndex = -1; el.style.visibility = "hidden"; }
  }

  /** One measure: the same nine rungs slide to where the counties really stand. */
  function nine(v, W, H, phone, lw, lx0) {
    const m = v.m, all = m.order.map((c) => m.at[c]).filter((r) => r.v !== null), lx = phone ? 56 : lx0; L.lx = lx;
    const lows = all.flatMap((r) => (r.has && m.usable ? [r.lo, r.hi, r.v] : [r.v])), min = Math.min(...lows), max = Math.max(...lows), T = 62, B = H - 44, one = (x) => digits(m, x), span0 = max - min || 1, Y = (x) => T + (m.high ? max - x : x - min) / span0 * (B - T);
    const tip = phone ? 26 : 8; for (const r of rails) r.style.visibility = ""; put(rails[0], lx, tip, 5, H - tip - (phone ? 26 : 8)); put(rails[1], lx + lw - 5, tip, 5, H - tip - (phone ? 26 : 8));
    rungs.forEach((r, i) => { const c = m.order[i], k = m.at[c]; r.bar.style.visibility = k.v === null ? "hidden" : ""; if (k.v !== null) put(r.bar, lx, Y(k.v), lw); put(r.shelf, 0, k.v === null ? 0 : Y(k.v), W); put(r.label, lx + 5, (k.v === null ? T : Y(k.v)) - 26, lw - 10); r.label.tabIndex = -1; r.label.disabled = true; });
    const right = all.filter((r) => phone || r.c !== v.a).map((r) => ({ c: r.c, want: Y(r.v), y: Y(r.v) })), valueW = Math.max(...all.map((r) => wide(one(r.v), 600, 16))), lead = phone ? 22 : 40, x0 = lx + lw + lead, sideW = W - x0, lab = Math.min(sideW, 52 + 104 + valueW + 26), rx = x0 + lab + (phone ? 8 : 34), rw = W - rx - 4, rangeName = rw < 150 ? "95% ranges" : "95% ranges, 1st to 9th", gapR = Math.min(26, rw / 9), written = m.usable && gapR < 6, step = written ? 41 : phone ? 38 : 31, crown = written ? 46 : 20;
    const a0 = m.at[v.a], b0 = m.at[v.b], twins = a0.v !== null && b0.v !== null && Math.abs(Y(a0.v) - Y(b0.v)) < 5; // two chosen rungs in one spot share its width
    rungs.forEach((r) => r.bar.classList.toggle("near", twins));
    for (const r of all) L.y.set(r.c, Y(r.v));
    /* names keep a line's height apart and stay as near their rung as they can */
    const blocks = right.map((r) => ({ items: [r], y: r.want })); for (let i = 0; i < blocks.length; i++) while (i > 0 && blocks[i].y - blocks[i - 1].y < (blocks[i].items.length + blocks[i - 1].items.length) / 2 * step) { const a = blocks[i - 1], b = blocks.splice(i, 1)[0]; a.items.push(...b.items); a.y = a.items.reduce((t, x) => t + x.want, 0) / a.items.length; i--; }
    for (const b of blocks) { const half = (b.items.length - 1) / 2 * step; b.y = Math.max(crown + half, Math.min(H - 20 - half, b.y)); b.items.forEach((r, i) => { r.y = b.y - half + i * step; }); }
    for (let i = 1; i < right.length; i++) right[i].y = Math.max(right[i].y, right[i - 1].y + step); for (let i = right.length - 1, lim = H - 18; i >= 0; i--) { right[i].y = Math.min(right[i].y, lim); lim = right[i].y - step; }
    const g = []; const at = new Map(right.map((r) => [r.c, r]));
    const tone = (c) => (c === v.a ? "a" : c === v.b ? "b" : "");
    for (const r of right) g.push(s("path", { class: `lead ${tone(r.c)}`, d: `M${lx + lw} ${r.want + 2}L${x0 - 5} ${r.y}` }));
    if (!phone) { const y = Y(m.at[v.a].v) + 2; if (m.at[v.a].v !== null) g.push(s("path", { class: "lead a", d: `M${lx - 14} ${y}H${lx}` })); }
    if (written) g.push(s("text", { class: "t1", x: x0 + lab, y: 14, "text-anchor": "end" }, "95% range under each figure"));
    if (m.usable && gapR >= 6) { all.forEach((r, i) => { const x = rx + gapR * (i + .5); if (r.has) g.push(s("path", { class: `range ${tone(r.c)}`, d: `M${x} ${Y(r.lo) + 2}V${Y(r.hi) + 2}` })); g.push(s("path", { class: `mid ${tone(r.c)}`, d: `M${x - 4} ${Y(r.v) + 2}h8` })); }); if (!phone) g.push(s("text", { class: "t1", x: Math.min(rx + gapR * 4.5, W - wide(rangeName) / 2), y: 14, "text-anchor": "middle" }, rangeName)); }
    /* the scale, on the outside of the ladder */
    { const ticks = scale(min, max, phone ? 4 : 5), d = Math.max(0, ...ticks.map((t) => (String(+t.toPrecision(6)).split(".")[1] ?? "").length)), ya = m.at[v.a].v === null ? -99 : Y(m.at[v.a].v); for (const t of ticks) { const y = Y(t) + 2; if (!phone && Math.abs(y - ya) < 27) continue; g.push(s("path", { class: "tick", d: `M${lx - 7} ${y}h7` }), s("text", { class: "t1", x: lx - 11, y: y + 4.5, "text-anchor": "end" }, `${new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }).format(t)}${m.pct ? "%" : ""}`)); } }
    if (m.unit && !phone) g.push(s("text", { class: "t1", x: lx - 26, y: 36, "text-anchor": "end" }, (m.pct ? "% " : "") + m.unit));
    under.setAttribute("viewBox", `0 0 ${W} ${H}`); under.setAttribute("width", W); under.setAttribute("height", H); under.replaceChildren(...g);
    const fresh = shown !== "nine", rowH = written ? 38 : 30, plateH = written ? 40 : 34; for (const [c, el] of people) { const r = m.at[c], mine = c === v.a || c === v.b, p = at.get(c); el.children[0].textContent = r.place ? nth(r.place) : ""; el.children[2].textContent = r.v === null ? r.gone.word : one(r.v); el.children[3].textContent = written && r.has ? `${one(r.lo)} to ${one(r.hi)}` : ""; el.setAttribute("aria-label", `${NAME(c)}: ${r.v === null ? r.gone.word : full(m, r.v)}, ${placeWord(r)}. Compare with ${NAME(v.a)}`); const hide = mine || !p; el.tabIndex = hide ? -1 : 0; el.style.visibility = hide ? "hidden" : ""; if (p) { if (fresh && L0) { el.style.transition = "none"; put(el, x0, (L0[(r.place ?? 1) - 1] ?? 0) - rowH / 2, lab, rowH); void el.offsetWidth; el.style.transition = ""; } put(el, x0, p.y - rowH / 2, lab, rowH); } }
    [v.a, v.b].forEach((c, sd) => { const el = plates[sd].get(m.code), r = m.at[c], p = at.get(c), w = p ? lab : Math.min(lx - 14, 72 + Math.max(wide(NAME(c), 600, 16) + valueW, written ? wide(`${one(r.hi)} to ${one(r.hi)}`) : 0) + 20); el.firstChild.replaceChildren(h("span", { class: "p" }, r.place ? nth(r.place) : ""), h("span", { class: "n" }, NAME(c)), h("span", { class: "v" }, r.v === null ? r.gone.word : one(r.v)), h("span", { class: "r95" }, written && r.has ? `${one(r.lo)} to ${one(r.hi)}` : "")); seat(el, sd, m, c, p ? x0 : lx - 14 - w, (p ? p.y : Y(r.v) + 2) - plateH / 2, w, plateH); el.setAttribute("aria-label", `${NAME(c)}: ${r.v === null ? r.gone.word : full(m, r.v)}, ${placeWord(r)}`); });
    for (const p of plates) for (const [k, el] of p) { el.tabIndex = -1; el.disabled = k !== m.code; el.classList.remove("shut"); }
    ends[0].hidden = ends[1].hidden = false; put(ends[0], phone ? 0 : lx - 26 - wide("Healthier end", 400, 16), 0); put(ends[1], phone ? 0 : lx - 26 - wide("Less healthy end", 400, 16), H - (phone ? 22 : 24));
    if (phone) pic.style.height = px(H + 8);
  }
  const fullest = (steps) => steps.reduce((best, l, i) => (l.length > steps[best].length ? i : best), 0) + 1;
  /** A plate among the nine. Another county: the color leaves one row and comes up on another, no county's name travels. Another measure: the plate starts where the last one stood. */
  let seats = [null, null];
  function seat(el, sd, m, c, x, y, w, hh) {
    const was = seats[sd]; if (shown === "nine" && was && (was.c !== c || was.m !== m)) { el.style.transition = "none"; if (was.c === c) put(el, was.x, was.y, was.w, was.hh); else put(el, x, y, w, hh); void el.offsetWidth; if (was.c === c) el.style.transition = ""; else { if (!still.matches) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease-out" }); requestAnimationFrame(() => { el.style.transition = ""; }); } }
    put(el, x, y, w, hh); seats[sd] = { c, m, x, y, w, hh };
  }

  /** A yes or no has no places and no distances: two groups of names. */
  function groups(v, W, phone) {
    const m = v.m, x0 = 0, room = W, gapX = phone ? 12 : 40, w = Math.min(560, (room - gapX) / 2), step = phone ? 42 : 56, ph = step - 6, top = 58, sets = [0, 1].map((k) => m.order.filter((c) => m.at[c].v === k)), g = [];
    for (const r of rails) r.style.visibility = "hidden"; for (const r of rungs) r.bar.style.visibility = "hidden"; ends[0].hidden = ends[1].hidden = true;
    for (const p of plates) for (const [k, el] of p) { el.tabIndex = -1; el.disabled = k !== m.code; el.classList.remove("shut"); }
    sets.forEach((set, k) => { const x = x0 + k * (w + gapX), n = `${set.length} ${set.length === 1 ? "county" : "counties"}`; g.push(s("text", { class: "gh", x: x + 10, y: 18 }, k ? (phone ? "Violation" : "At least one violation") : "No violation"), s("text", { class: "t1", x: x + 10, y: 38 }, n), s("path", { class: "tick", d: `M${x} 49H${x + w}` }));
      set.forEach((c, i) => { const y = top + i * step, sd = c === v.a ? 0 : c === v.b ? 1 : -1, el = sd < 0 ? people.get(c) : plates[sd].get(m.code), name = `${NAME(c)}: ${digits(m, k).toLowerCase()}`; el.setAttribute("aria-label", sd < 0 ? `${name}. Compare with ${NAME(v.a)}` : name);
        if (sd < 0) { el.tabIndex = 0; el.style.visibility = ""; for (const j of [0, 2, 3]) el.children[j].textContent = ""; put(el, x, y, w, ph); } else { people.get(c).tabIndex = -1; people.get(c).style.visibility = "hidden"; el.firstChild.replaceChildren(h("span", { class: "n" }, NAME(c))); seat(el, sd, m, c, x, y, w, ph); } }); });
    const H = top + Math.max(...sets.map((x) => x.length)) * step + 8; under.setAttribute("viewBox", `0 0 ${W} ${H}`); under.setAttribute("width", W); under.setAttribute("height", H); under.replaceChildren(...g);
    pic.style.height = px(H);
  }
  const scale = (a, b, n) => { const raw = (b - a) / n, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= raw), out = []; for (let t = Math.ceil(a / st - 1e-9) * st; t <= b + st * 1e-6; t += st) out.push(+t.toPrecision(10)); return out; };

  /* ---------- one render ---------- */
  let shown = null, L0 = null, pair = [], swaps = [], kept = 0;
  /** Where the answer line stands: beside the title, under it, or on a phone directly on the page, so that it can stay in view. */
  function frame() { const phone = innerWidth < 700, wideHead = head.clientWidth >= 1150; head.classList.toggle("stack", !wideHead); const seat = phone ? said : left; if (turn.parentNode !== seat) seat.append(turn); if (phone && said.parentNode === head) app.insertBefore(said, pic); else if (!phone && said.parentNode !== head) head.append(said); }
  function render() {
    const v = now(), phone = innerWidth < 700, view = v.nine ? "nine" : "ladder", at0 = scrollY, top0 = pic.getBoundingClientRect().top; near = null; hover = null; rest = hand; waiting = null;
    if (shown === "ladder" && view === "ladder" && !still.matches) [v.a, v.b].forEach((c, i) => { if (c !== pair[i]) { pic.classList.add(`swap${i}`); clearTimeout(swaps[i]); swaps[i] = setTimeout(() => pic.classList.remove(`swap${i}`), 400); } }); pair = [v.a, v.b];
    wa.textContent = NAME(v.a); wb.textContent = NAME(v.b); wa.setAttribute("aria-label", `${NAME(v.a)}, change county`); wb.setAttribute("aria-label", `${NAME(v.b)}, change county`);
    wm.textContent = v.nine ? v.m.name.toLowerCase().replace("medicare", "Medicare") : `${RANKED.length} health measures`; wm.setAttribute("aria-label", `${wm.textContent}, change measure`); tail.textContent = `, nine Delaware Valley counties, ${v.nine ? v.m.years : "2017 to 2024"}`;
    turn.hidden = !v.m; if (v.m) turn.textContent = v.nine ? `Back to ${RANKED.length} measures` : `Nine counties on ${v.m.name.toLowerCase().replace("medicare", "Medicare")}`;
    legend.set(v.lit || null); foot.classList.toggle("quiet", v.nine); foot.classList.toggle("lit", !!v.lit); said.classList.toggle("held", !v.nine && !!(v.m || v.lit)); frame(); tell(); layout(); mark(); acts.changed(!state.isDefault());
    if (phone && shown) { // the drawing holds still under the finger while the line above it changes its height; another picture starts at its top
      if (view !== shown) { if (view === "nine") kept = at0; scrollTo(0, view === "nine" ? 0 : kept); } else if (view === "ladder" && at0 > 0) { const by = pic.getBoundingClientRect().top - top0; if (by) scrollBy(0, by);
        const seat = v.m && [0, 1].map((i) => [i, v.m.at[i ? v.b : v.a].place]).find(([, p]) => p === (v.rung || L.open)), el = seat && plates[seat[0]].get(v.m.code); // a chosen plate never ends up under the answer line
        if (el) { const over = said.getBoundingClientRect().height + 10 - (pic.getBoundingClientRect().top + new DOMMatrix(el.style.transform).f); if (over > 0) scrollBy(0, -over); } }
    }
    shown = view; if (!v.nine) L0 = L.base;
    const g = GROUPS.find((x) => x.id === v.lit);
    table.set({ rows: [...M], chosen: v.measure || null, lit: g ? { says: g.name, has: (m) => m.group === g.id } : null });
  }
  table.onopen = (is) => { if (state.value.list !== is) state.set({ list: is }, { replace: true }); };
  state.subscribe(render); render(); if (state.value.list) table.open(acts.list, { quiet: true });
  let wait; const again = () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { pic.classList.add("still"); frame(); tell(); layout(); mark(); void pic.offsetWidth; pic.classList.remove("still"); }); };
  addEventListener("resize", again); new ResizeObserver(again).observe(app.firstChild);
  requestAnimationFrame(() => requestAnimationFrame(() => pic.classList.add("live"))); ready();
} catch (e) { fail(e); }
