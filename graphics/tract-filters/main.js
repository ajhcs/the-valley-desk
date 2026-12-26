import { createState, h, s, ready, fail, fmt, announce, COUNTIES } from "../shared/page.js";
import { corner, find, links, link, mend, openSheet, closeSheet } from "../shared/corner.js";
import { list, download, gap, range } from "../shared/evidence.js";
import { MEASURES, KEYS, MOST, load, judge, fits, total, one, middle, meets, levels, readLimits, writeLimits, placeName, whose } from "./data.js";
import { stage } from "./stage.js";
import { strip } from "./strip.js";

const START = "pov:25:,nocar:25:,diab:15:", n0 = (v) => fmt.n(v), p1 = (v) => `${one(v).toFixed(1)}%`, pc = (l) => `${Number.isInteger(l.at) ? l.at : l.at.toFixed(1)}%`;
const still = matchMedia("(prefers-reduced-motion: reduce)"), WAY = { min: "at least", max: "at most" };
const NOFIG = gap("unreported", "no figure");

try {
  const [D] = await Promise.all([load(), document.fonts.load('400 16px "IBM Plex Sans"').catch(() => []), document.fonts.load('600 16px "IBM Plex Sans"').catch(() => [])]);
  const state = createState({ county: "42101", with: "34007", limits: START, view: "map", show: "", at: "", tract: "", whole: false, even: "", list: false });
  const isPlace = (c) => c === "all" || c in COUNTIES;
  mend(state, (v) => {
    const county = isPlace(v.county) ? v.county : "42101", pair = county === "all" || v.with === county || !(v.with in COUNTIES) ? "" : v.with, ls = readLimits(v.limits), limits = writeLimits(ls.length ? ls : readLimits(START)), n = Math.max(1, ls.length || 3);
    const people = v.view === "people", asked = /^m[2-5]$/.test(v.show) ? "more" : v.show, show = ["firm", "soft", "meet", "m1", ...(people ? [] : n > 1 ? ["none", "more"] : ["none"])].includes(asked) || (asked.startsWith("only.") && limits.split(",").some((x) => x.startsWith(`${asked.slice(5)}:`))) ? asked : "";
    const t = D.byId.get(v.tract); return { county, with: pair, limits, view: people ? "people" : "map", show, at: show && [county, pair].includes(v.at) ? v.at : "", tract: t && (county === "all" || [county, pair].includes(t.county)) ? v.tract : "", even: v.even && readLimits(limits).filter((l) => l.k !== "pov").length > 1 ? readLimits(limits).some((l) => l.k === v.even && v.even !== "pov") ? v.even : readLimits(limits).filter((l) => l.k !== "pov").at(-1).k : "" };
  });
  /** What the page shows: the choices, the tracts of the chosen places, each judged. While a handle is held its limit is a draft. */
  let draft = null, M = null;
  function model() {
    const v = state.value, places = [v.county, v.with].filter(Boolean), limits = draft ?? readLimits(v.limits), tracts = v.county === "all" ? D.tracts : D.tracts.filter((t) => places.includes(t.county)); judge(tracts, limits);
    const of = (c) => (c === "all" ? tracts : tracts.filter((t) => t.county === c)), sides = places.map((c) => { const all = of(c), known = all.filter((t) => t.kind !== "none"); return { c, all, known, meet: known.filter(fits), firm: known.filter((t) => t.kind === "firm") }; });
    const has = (t, show = v.show) => (!show ? true : show === "meet" ? fits(t) : show.startsWith("only.") ? t.misses?.length === 1 && t.misses[0] === show.slice(5) : t.kind === show);
    return { v, places, limits, tracts, sides, has: (t) => has(t) && (!v.at || v.at === "all" || t.county === v.at), alone: (k) => tracts.filter((t) => t.misses?.length === 1 && t.misses[0] === k), chosen: D.byId.get(v.tract) ?? null };
  }
  const allN = (n) => (n === 1 ? "the limit" : n === 2 ? "both limits" : `all ${n} limits`);

  /* ---------- the parts ---------- */
  const main = document.getElementById("app"), h1 = h("h1"), figures = h("div", { id: "answer" }), named = h("p", { id: "named" }), head = h("header", { id: "head" }, h1, named, figures);
  const mapEl = h("section", { id: "map", "aria-label": "Census tracts" }), foot = h("div", { id: "foot" }), keyEl = h("ul", { id: "key", "aria-label": "Key" }), band = h("div", { id: "now" }), views = h("div", { id: "views", role: "group", "aria-label": "Picture" });
  const limitsEl = h("section", { id: "limits", "aria-label": "Limits" }), rowsEl = h("div", { id: "rows" }), add = h("button", { type: "button", class: "k-word", id: "add", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => chooseMeasure(null, add) }, "Add a limit");
  const evenBy = h("button", { type: "button", class: "ev-act", id: "even", "aria-expanded": "false", onclick: () => state.set({ even: state.value.even ? "" : spare().at(-1).k }) }), evenEl = h("section", { id: "levels", "aria-label": "Equally poor tracts", hidden: true });
  limitsEl.append(rowsEl, h("p", { id: "more" }, add, evenBy), evenEl); foot.append(band, keyEl); mapEl.append(foot, views); const brief = h("p", { id: "brief", "aria-hidden": "true" }); main.append(head, mapEl, limitsEl, brief); new IntersectionObserver(([e]) => main.classList.toggle("past", !e.isIntersecting && e.boundingClientRect.top < 0)).observe(figures); const fine = matchMedia("(pointer: fine)");
  /** A line to type into over the rows of a sheet: the best match first, the rest put away. */
  function finder(what, rows, also = () => "") {
    const none = h("p", { class: "col", hidden: true }, "No match"), hold = h("div", {}, rows), f = find({ placeholder: `Find a ${what}`, "aria-label": `Find a ${what}`, oninput: () => { const ask = f.input.value.trim().toLowerCase(), text = (r) => `${r.firstElementChild.textContent.toLowerCase()} ${also(r)}`, hit = rows.filter((r) => text(r).includes(ask)); hold.replaceChildren(...(ask ? hit.sort((a, b) => text(b).startsWith(ask) - text(a).startsWith(ask)) : rows)); none.hidden = hit.length > 0; } });
    return { f, parts: [f.el, hold, none], focus: fine.matches ? { focus: f.input } : {} };
  }
  const S = stage(mapEl, D, { still, onpick: (id) => choose(id === state.value.tract ? "" : id), onpoint: (id) => point(id), air: main });
  const strips = new Map();

  /* ---------- the places, in the title ---------- */
  const w1 = h("button", { type: "button", class: "k-word", id: "first", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => pickPlace(0, w1) }), w2 = h("button", { type: "button", class: "k-word", id: "second", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => pickPlace(1, w2) });
  const heads = h("tr"), row1 = h("tr", {}, h("th", { scope: "row" }, w1)), row2 = h("tr", {}, h("th", { scope: "row" }, w2)); figures.append(h("table", {}, h("thead", {}, heads), h("tbody", {}, row1, row2)));
  function pickPlace(i, by) {
    const v = state.value, now = i ? v.with : v.county, other = i ? v.county : v.with, set = (c) => { closeSheet(true); state.set(i ? { with: c, at: "" } : c === "all" ? { county: "all", with: "", at: "" } : { county: c, at: "" }); };
    const row = (c, name, cls = "") => { const ts = D.tracts.filter((t) => c === "all" || t.county === c); judge(ts, M.limits); const n = ts.filter(fits).length, d = ts.filter((t) => t.kind !== "none").length; return h("button", { type: "button", class: `k-row ${cls}`, "data-place": c, disabled: c === other && c !== "", "aria-pressed": String(c === now), onclick: () => set(c) }, h("span", { class: "grow" }, name), h("span", {}, `${n} of ${n0(d)}`)); };
    const seek = finder("county", [...Object.keys(COUNTIES).sort((a, b) => (b === "42101") - (a === "42101") || COUNTIES[a].localeCompare(COUNTIES[b])).map((c) => row(c, placeName(c))), ...(i ? [] : [row("all", "All nine counties")])]);
    openSheet(by, h("div", { role: "dialog", "aria-label": i ? "Second place" : "First place", class: "wide" }, seek.f.el, h("p", { class: "col" }, h("span", { class: "grow" }, "Place"), h("span", {}, `Tracts that meet ${allN(M.limits.length)}`)), seek.parts.slice(1), i && v.with ? h("button", { type: "button", class: "k-row k-act", onclick: () => set("") }, `Take out ${placeName(v.with)}`) : null), seek.focus);
    judge(M.tracts, M.limits);
  }

  /* ---------- the limits ---------- */
  const setLimits = (ls, more = {}) => { const v = state.value, gone = v.show.startsWith("only.") ? !ls.some((l) => l.k === v.show.slice(5)) : v.show === "more" && ls.length < 2; state.set({ limits: writeLimits(ls), ...(gone ? { show: "", at: "" } : {}), ...(state.value.even && (!ls.some((l) => l.k === state.value.even) || ls.filter((l) => l.k !== "pov").length < 2) ? { even: ls.filter((l) => l.k !== "pov").length > 1 ? ls.filter((l) => l.k !== "pov").at(-1).k : "" } : {}), ...more }); };
  const withLimit = (k, change) => readLimits(state.value.limits).map((l) => (l.k === k ? { ...l, ...change } : l));
  function chooseMeasure(k, by) {
    const ls = readLimits(state.value.limits), used = new Set(ls.map((l) => l.k));
    const pick = (m) => { closeSheet(true); if (m === k) return; const next = { k: m, way: MEASURES[m].way ?? "min", at: Math.round(middle(M.tracts, m)) }; setLimits(k ? ls.map((l) => (l.k === k ? next : l)) : [...ls, next]); if (k) requestAnimationFrame(() => document.getElementById(`m-${m}`)?.focus({ preventScroll: true })); };
    const group = (name, ks) => [h("p", { class: "col" }, h("span", { class: "grow" }, name), h("span", {}, "Middle tract")), ks.map((m) => { const mid = middle(M.tracts, m); return h("button", { type: "button", class: "k-row", "data-measure": m, disabled: m !== k && used.has(m), "aria-pressed": String(m === k), onclick: () => pick(m) }, h("span", { class: "grow" }, MEASURES[m].name), h("span", {}, mid === null ? "no figure" : p1(mid))); })];
    openSheet(by, h("div", { role: "dialog", "aria-label": k ? `Measure in place of ${MEASURES[k].name}` : "Add a limit on", class: "wide" }, group("Census survey, 2020–24", KEYS.filter((m) => !MEASURES[m].cdc)), group("CDC model estimates, adults", KEYS.filter((m) => MEASURES[m].cdc)), k && ls.length > 1 ? h("button", { type: "button", class: "k-row k-act", id: "takeout", onclick: () => { closeSheet(); setLimits(ls.filter((l) => l.k !== k)); add.focus(); } }, `Take out ${MEASURES[k].name}`) : null));
  }
  function chooseWay(k, by) {
    const now = readLimits(state.value.limits).find((l) => l.k === k).way;
    openSheet(by, h("div", { role: "dialog", "aria-label": "Which side of the limit" }, ["min", "max"].map((w) => h("button", { type: "button", class: "k-row", "data-way": w, "aria-pressed": String(w === now), onclick: () => { closeSheet(true); if (w !== now) setLimits(withLimit(k, { way: w })); } }, WAY[w]))));
  }
  function buildRows() {
    const want = M.limits.map((l) => l.k); for (const [k, r] of strips) if (!want.includes(k)) { r.el.remove(); strips.delete(k); }
    const fresh = []; want.forEach((k, i) => {
      let r = strips.get(k);
      if (!r) {
        r = strip(MEASURES[k], { ondraft: (at) => { draft = readLimits(state.value.limits).map((l) => (l.k === k ? { ...l, at } : l)); paint(); }, oncommit: (at) => { draft = null; if (withLimit(k, { at }).some((l, j) => l.at !== readLimits(state.value.limits)[j].at)) setLimits(withLimit(k, { at })); else paint(); }, onmeasure: (b) => chooseMeasure(k, b), onway: (b) => chooseWay(k, b), onalone: () => show(state.value.show === `only.${k}` ? "" : `only.${k}`), onpick: (id) => choose(id === state.value.tract ? "" : id), onpoint: (id) => point(id), view: () => S.view(), tall: () => tall });
        strips.set(k, r); fresh.push(k);
      }
      if (rowsEl.children[i] !== r.el) rowsEl.insertBefore(r.el, rowsEl.children[i] ?? null);
    }); return fresh;
  }

  /* ---------- the limits named under the title: each part leads to its own control ---------- */
  const says = (l) => `${pc(l)} or ${l.way === "min" ? "more" : "less"}`, spare = () => readLimits(state.value.limits).filter((l) => l.k !== "pov");
  function drawNamed() {
    const held = document.activeElement?.dataset?.to; named.replaceChildren(...M.limits.flatMap((l, i) => { const t = `${MEASURES[l.k].short} ${says(l)}`; return [i ? ", " : null, h("button", { type: "button", "data-to": l.k, onclick: () => { const r = strips.get(l.k); r.el.scrollIntoView({ block: phone ? "end" : "nearest", behavior: still.matches ? "instant" : "smooth" }); document.getElementById(`h-${l.k}`).focus({ preventScroll: true }); } }, i ? t : t.replace(/^./, (c) => c.toUpperCase()))]; }).filter(Boolean));
    if (held) named.querySelector(`[data-to="${held}"]`)?.focus({ preventScroll: true });
  }

  /* ---------- equally poor tracts: does a limit still go with the others once poverty is level? ---------- */
  const up = (t) => t.replace(/^./, (c) => c.toUpperCase()), part9 = (x) => (!x.n ? "none" : x.n < 10 ? `${x.hit} of ${x.n}` : `${Math.round((100 * x.hit) / x.n)}%`), theirs = (z) => up(z.rest.map((l) => `${MEASURES[l.k].short} ${says(l)}`).join(", "));
  function drawLevels() {
    const v = M.v, can = M.limits.filter((l) => l.k !== "pov"), z = v.even ? levels(M.tracts, M.limits, v.even) : null; evenBy.hidden = can.length < 2; evenBy.textContent = v.even ? "Close" : "Equally poor tracts"; evenBy.setAttribute("aria-expanded", String(!!z)); evenEl.hidden = !z; if (!z) return;
    const m = MEASURES[v.even], cdc = [z.own, ...z.rest].some((l) => MEASURES[l.k].cdc), most = Math.max(...z.five.map((g) => g.n)), held = evenEl.contains(document.activeElement);
    const word = can.length > 1 ? h("button", { type: "button", class: "k-word", id: "even-of", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => openSheet(word, h("div", { role: "dialog", "aria-label": "Compared among equally poor tracts" }, can.map((l) => h("button", { type: "button", class: "k-row", "data-even": l.k, "aria-pressed": String(l.k === v.even), onclick: () => { closeSheet(true); state.set({ even: l.k }); } }, `${up(MEASURES[l.k].short)} ${says(l)}`)))) }, `${up(m.short)} ${says(z.own)}`) : null;
    /** One run of tracts: those that meet the limit first, in ink, then the rest. Every group of five is as long as any other. */
    const run = (x, of) => h("span", { class: "lv-run" }, h("i", { class: "in", style: `width:${(100 * x.hit) / of}%` }), h("i", { class: "out", style: `width:${(100 * (x.n - x.hit)) / of}%` })), row = (g, head, cls = "") => h("tr", { class: cls }, h("th", { scope: "row" }, head), h("td", {}, run(g.with, g.n), run(g.other, g.n)), h("td", { class: "lv-n" }, h("b", {}, part9(g.with)), h("span", {}, part9(g.other))));
    evenEl.replaceChildren(h("p", { class: "name" }, h("i", { class: "sw ink" }), word, " at equal poverty"), h("p", { class: "lv-unit" }, cdc ? "Share of tracts, CDC model that uses poverty" : "Share of tracts"),
      h("table", {}, h("thead", {}, h("tr", {}, h("th", { scope: "col", class: "lv-from" }, "In poverty"), h("th", { scope: "col", colspan: 2 }, h("b", {}, theirs(z)), h("span", {}, "Other tracts")))), h("tbody", {}, row(z.all, "All tracts", "lv-all"), z.five.map((g, i) => row(g, `${g.from.toFixed(1)}–${g.to.toFixed(1)}%`, i ? "" : "lv-first")))));
    if (held) document.getElementById("even-of")?.focus({ preventScroll: true });
  }
  /** The same in words, for the citation. */
  const levelText = () => { const z = M.v.even ? levels(M.tracts, M.limits, M.v.even) : null; if (!z) return ""; const g = z.five[4], x = (o) => `${n0(o.hit)} of ${n0(o.n)}`; return `${up(MEASURES[z.own.k].short)} ${says(z.own)}: ${x(z.all.with)} tracts with ${theirs(z).replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}, against ${x(z.all.other)} other tracts; among the fifth of tracts with the most poverty (${g.from.toFixed(1)}–${g.to.toFixed(1)}%), ${x(g.with)} against ${x(g.other)}.`; };

  /* ---------- one tract, and one kind of tract ---------- */
  let over = null, tall = 62, phone = null;
  const choose = (id) => { over = null; state.set({ tract: id }); const t = D.byId.get(id); if (t) announce(`${t.name}, ${placeName(t.county)}. ${told(t)}. ${M.limits.map((l) => `${MEASURES[l.k].name} ${t.f[l.k] ? p1(t.f[l.k].v) : "no figure"}`).join(", ")}`); };
  const point = (id) => { if (over === id) return; over = id; table.point(id); lightUp(); };
  const inWords2 = (ks) => (ks.length > 2 ? `${ks.length} of them` : inWords(ks));
  const show = (kind, at = "", open = false) => { state.set({ show: kind, at }); if (open) table.open(acts.list); };
  const inWords = (ks) => ks.map((k) => MEASURES[k].in).join(" and ");
  function told(t) { return t.kind === "none" ? "no figure for a limit" : t.misses.length ? `misses ${t.misses.length === M.limits.length && t.misses.length > 1 ? allN(t.misses.length) : `the limit on ${t.misses.length > 2 ? t.misses.map((k) => MEASURES[k].in).join(", ") : inWords(t.misses)}`}` : `meets ${allN(M.limits.length)}${t.past.length ? `, but survey error crosses the limit on ${inWords2(t.past)}` : ", across each range"}`; }
  function lightUp() { const t = D.byId.get(over) ?? M.chosen; S.light(over, M.v.tract); for (const [, r] of strips) r.mark(t && M.tracts.includes(t) ? t : null); drawNow(); }
  /** Whether groups of the second picture run on below the window. */
  const more1 = () => !phone && state.value.view === "people" && mapEl.getBoundingClientRect().bottom > innerHeight - (parseFloat(document.documentElement.style.getPropertyValue("--k-list-high")) || 0) + 24;
  let ran = false; addEventListener("scroll", () => { const m = more1(); if (m !== ran) { ran = m; drawNow(); } }, { passive: true });
  /** The words under the picture: the tract touched or chosen, else what is shown, else how much of the places is in view. */
  function drawNow() {
    const t = D.byId.get(over) ?? M.chosen, on = t && M.tracts.includes(t), v = M.v, map = v.view === "map", act = (id, text, run) => h("button", { type: "button", class: "ev-act", id, onclick: run }, text), all = M.tracts.length, lines = [], acts2 = [], held = band.contains(document.activeElement) ? document.activeElement.id : null;
    const seen = map ? S.inView() : 0, inView = seen === all ? `All ${n0(all)} tracts in view` : `${n0(seen)} of ${n0(all)} tracts in view`;
    if (on) {
      lines.push([h("b", {}, t.name), ` ${placeName(t.county)}, ${t.people ? n0(t.people) : "no"} residents`], [told(t).replace(/^./, (c) => c.toUpperCase())]);
      if (t === M.chosen) acts2.push(table.isOpen ? null : act("record", "Record", () => { table.open(acts.list); table.choose(t.id); }), act("letgo", "Let go", () => { choose(""); S.focus(); }));
    } else {
      if (v.show && !table.isOpen) { lines.push([h("b", {}, `Showing ${showing()}`)]); acts2.push(act("listthem", "List them", () => table.open(acts.list)), act("showall", "Show all", () => { show(""); S.focus(); })); }
      if (map) { if (!lines.length) lines.push([inView]); if (!v.show && M.tracts.some(fits) && (v.whole || seen < all)) acts2.push(act("whole", v.whole ? "Closer" : v.county === "all" ? "Whole region" : v.with ? "Whole counties" : v.county === "42101" ? "Whole city" : "Whole county", () => state.set({ whole: !state.value.whole }))); }
      else { const more = M.tracts.filter((x) => x.kind === "more"), none = M.tracts.filter((x) => x.kind === "none").length, bits = [more.length ? `${n0(more.length)} tracts that miss ${M.limits.length === 2 ? "both limits" : "2 or more limits"}, ${n0(total(more).n)} residents` : "", none ? `${n0(none)} with no figure` : ""].filter(Boolean); if (bits.length) lines.push([`Not drawn: ${bits.join(", and ")}`]); if (more1()) acts2.push(act("below", "More below", () => scrollBy({ top: innerHeight * .6, behavior: still.matches ? "instant" : "smooth" }))); }
    }
    band.replaceChildren(...[map && !(phone && on) ? S.locator(44) : null, h("div", { id: "tell" }, lines.map((x) => h("p", {}, x))), acts2.some(Boolean) ? h("p", { class: "acts" }, acts2) : null].filter(Boolean)); if (held) document.getElementById(held)?.focus({ preventScroll: true });
  }
  const kindName = (kind, n) => (kind === "firm" ? (n === 1 ? "Meets it, across each range" : `Meets ${n === 2 ? "both" : `all ${n}`}, across each range`) : kind === "soft" ? (n === 1 ? "Meets it, but a range crosses" : `Meets ${n === 2 ? "both" : `all ${n}`}, but a range crosses`) : kind === "none" ? "No figure" : kind === "m1" ? (n === 1 ? "Misses it" : "Misses 1") : n === 2 ? "Misses both" : `Misses 2 ${n === 3 ? "or" : "to"} ${n}`);
  function drawKey() {
    const n = M.limits.length, kinds = ["firm", "soft", "m1", ...(n > 1 ? ["more"] : []), "none"], held = document.activeElement?.dataset?.kind, count = (k) => M.tracts.filter((t) => t.kind === k).length;
    keyEl.replaceChildren(...kinds.map((k) => { const c = count(k), inn = [h("i", { class: `sw ${k}` }), h("span", { class: "ev-name" }, kindName(k, n)), h("b", {}, M.v.show === k && M.v.at ? `${n0(M.tracts.filter(M.has).length)} of ${n0(c)}` : n0(c))]; return h("li", {}, c ? h("button", { type: "button", class: "ev-item", "data-kind": k, "aria-pressed": String(M.v.show === k), onclick: () => show(M.v.show === k ? "" : k) }, inn) : h("span", { class: "ev-item" }, inn)); }));
    const sources = [...new Set(M.limits.map((l) => MEASURES[l.k].cdc ? "CDC model 95%" : "Census survey 90%"))];
    keyEl.append(h("li", { class: "range-key" }, "Ranges · " + sources.join(" · ")));
    if (held) keyEl.querySelector(`[data-kind="${held}"]`)?.focus();
  }
  const showing = () => { const v = M.v, n = M.limits.length, k = v.show, c = M.tracts.filter(M.has).length, tr = `${n0(c)} ${c === 1 ? "tract" : "tracts"}`, where = v.at && v.at !== "all" ? ` in ${placeName(v.at)}` : ""; return k === "meet" ? `${tr}${where} that meet ${allN(n)}` : k.startsWith("only.") ? `${tr}${where} held back by the limit on ${MEASURES[k.slice(5)].in} alone` : k === "none" ? `${tr} with no figure` : k === "firm" ? `${tr}${where} that meet ${allN(n)}, across each range` : k === "soft" ? `${tr} that meet ${allN(n)}, but a range crosses` : k === "m1" ? `${tr} that ${c === 1 ? "misses" : "miss"} ${n === 1 ? "the limit" : `1 of ${n} limits`}` : `${tr} that miss ${n === 2 ? "both limits" : `2 ${n === 3 ? "or" : "to"} ${n} of ${n} limits`}`; };

  /* ---------- the answer ---------- */
  const press = (id, n, kind, c) => (n ? h("button", { type: "button", class: "num", id, onclick: () => show(kind, c, true) }, n0(n)) : h("b", {}, "0"));
  let told2 = null, telling;
  /** One line of figures for each place: the tracts that meet every limit, their share, and what is left of them across the error ranges. */
  function drawAnswer() {
    const people = M.v.view === "people", k = M.v.show.startsWith("only.") ? M.v.show.slice(5) : null, held = document.activeElement?.id, th = (...x) => h("th", { scope: "col" }, x), td = (cls, ...x) => h("td", { class: cls }, x), share = (n, d) => `${one((100 * n) / d).toFixed(1)}%`;
    heads.replaceChildren(h("td"), th("Tracts"), ...(people ? [th("Residents"), th("Of all ", h("br"), "residents")] : [th("Of tracts ", h("br"), "with figures"), k ? th("Without ", h("br"), `${MEASURES[k].in} limit`) : th(h("i", { class: "sw firm" }), "Across ", h("br"), "each range")]));
    for (const [tr, x, i] of [[row1, M.sides[0], "a"], [row2, M.sides[1], "b"]]) {
      const cells = !x ? [h("td", { colspan: 3 })] : [td("big", press(`n-${i}`, x.meet.length, "meet", x.c))];
      if (x && people) { const g = total(x.meet), w = total(x.known); cells.push(td("", h("b", {}, n0(g.n)), x.meet.length ? h("span", {}, ` ±${n0(Math.ceil(g.moe))}`) : ""), td("", share(g.n, w.n))); }
      else if (x) cells.push(td("", h("b", {}, share(x.meet.length, x.known.length)), h("span", {}, ` of ${n0(x.known.length)}`)), td("big", k ? h("b", {}, n0(x.known.filter((t) => t.misses.every((m) => m === k)).length)) : press(`f-${i}`, x.firm.length, "firm", x.c)));
      while (tr.children.length > 1) tr.lastChild.remove(); tr.append(...cells);
    }
    row2.hidden = M.v.county === "all"; const now = answerText(); clearTimeout(telling); if (told2 !== null && now !== told2) telling = setTimeout(() => announce(now), 500); told2 = now;
    brief.replaceChildren(...M.sides.map((x) => h("span", {}, h("b", {}, n0(x.meet.length)), ` ${x.c === "all" ? "in nine counties" : placeName(x.c)}`)), h("span", {}, `${M.sides.reduce((c, x) => c + x.meet.length, 0) === 1 ? "meets" : "meet"} ${allN(M.limits.length)}`));
    if (/^[nf]-[ab]$/.test(held ?? "")) document.getElementById(held)?.focus({ preventScroll: true });
  }

  /** The same figures as sentences, for the citation and for a screen reader. */
  function answerText() {
    const n = M.limits.length, [a, b] = M.sides, part = (x) => `${one((100 * x.meet.length) / x.known.length).toFixed(1)}%`, verb = (c) => (c === 1 ? "meets" : "meet");
    const first = `${n0(a.meet.length)} of ${whose(a.c)} ${n0(a.known.length)} census tracts with figures (${part(a)}) ${verb(a.meet.length)} ${allN(n)}${b ? `, and ${n0(b.meet.length)} of ${whose(b.c)} ${n0(b.known.length)} (${part(b)})` : ""}.`;
    if (M.v.view === "people") { const live = (x) => { const g = total(x.meet), w = total(x.known); return `${n0(g.n)} ±${n0(Math.ceil(g.moe))} residents, ${one((100 * g.n) / w.n).toFixed(1)}% of ${whose(x.c)}`; }, some = M.sides.filter((x) => x.meet.length); return some.length ? `${first} In those tracts live ${some.map(live).join(", and ")}.` : first; }
    const k = M.v.show.startsWith("only.") ? M.v.show.slice(5) : null, without = (x) => n0(x.known.filter((t) => t.misses.every((m) => m === k)).length), own = M.limits.map((l) => !!MEASURES[l.k].cdc), sure = own.includes(true) && own.includes(false) ? "90% Census, 95% CDC" : own[0] ? "95%" : "90%";
    return `${first}${k ? ` Without the limit on ${MEASURES[k].in}: ${without(a)}${b ? ` and ${without(b)}` : ""}.` : !a.meet.length && !b?.meet.length ? "" : ` Across each estimate’s range (${sure} ranges), ${n0(a.firm.length)}${b ? ` and ${n0(b.firm.length)}` : ""} still ${!b && a.firm.length === 1 ? "does" : "do"}.`}`;
  }
  function cite() {
    const none = M.tracts.filter((t) => t.kind === "none").length, t = M.chosen, cdc = M.limits.filter((l) => MEASURES[l.k].cdc), acs = M.limits.length > cdc.length || M.v.view === "people";
    return [answerText(), levelText(), `${M.limits.length === 1 ? "Limit" : "Limits"}: ${M.limits.map((l) => { const m = MEASURES[l.k]; return `${m.name.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())} ${WAY[l.way]} ${pc(l)}${m.name === "Households without a car" ? "" : ` ${m.cdc ? "of adults" : m.of}`}, ${m.cdc ? `CDC modeled estimate, ${m.when}` : m.when}`; }).join("; ")}.`, none ? `${n0(none)} ${none === 1 ? "tract" : "tracts"} with no figure left out.` : "", t && M.tracts.includes(t) ? `${t.name}, ${placeName(t.county)}: ${M.limits.map((l) => `${MEASURES[l.k].in} ${t.f[l.k] ? p1(t.f[l.k].v) : "no figure"}`).join(", ")}.` : "", `${[acs ? "U.S. Census Bureau, American Community Survey 2020–2024" : "", cdc.length ? "Centers for Disease Control and Prevention, PLACES 2024 release" : ""].filter(Boolean).join("; ")}.`];
  }

  /* ---------- the list ---------- */
  /** The number of limits missed is left out where every row has the same. full: for the download, with every column and the measures named in full. */
  const columns = (full = false) => [
    { id: "name", head: "Census tract", value: (t) => t.name, width: 190, means: "the neighborhood or town the tract is mostly in, with its number where several share the name" },
    ...M.limits.map((l, i) => ({ id: l.k, head: (!full && MEASURES[l.k].head) || MEASURES[l.k].name, unit: "%", of: MEASURES[l.k].cdc ? "of adults" : MEASURES[l.k].of, decimals: 1, always: i < 3, value: (t) => t.f[l.k]?.v ?? NOFIG, means: MEASURES[l.k].unit })),
    ...(!full && M.v.show && M.v.show !== "more" ? [] : [{ id: "missed", head: "Limits missed", unit: ["limit", "limits"], of: `of ${M.limits.length}`, value: (t) => (t.misses ? t.misses.length : NOFIG), order: ["fewest first", "most first"], first: "up", means: M.limits.map((l) => `${MEASURES[l.k].name} ${WAY[l.way]} ${pc(l)}`).join("; ") }]),
    ...M.limits.map((l) => ({ id: `r-${l.k}`, head: `${MEASURES[l.k].name}, ${MEASURES[l.k].sure}% range`, unit: "%", decimals: 1, record: true, value: (t) => (t.f[l.k] ? range(t.f[l.k].lo, t.f[l.k].hi) : NOFIG), means: MEASURES[l.k].cdc ? "95% limits, from the CDC" : "90% margin, worked out from the Census Bureau’s published margins" })),
    { id: "firm", head: "Range check", value: (t) => (t.kind === "firm" ? "crosses no limit" : t.kind === "soft" ? `crosses the limit on ${inWords(t.past)}` : t.kind === "none" ? NOFIG : "misses a limit"), width: 150, means: "whether the whole error range of every figure lies on the right side of its limit" },
    { id: "people", head: "Residents", value: (t) => t.people, unit: ["person", "people"], means: "civilians outside institutions, Census survey, 2020–24" },
    { id: "county", head: "County", value: (t) => COUNTIES[t.county], width: 110 },
  ];
  const drawnMark = (t) => { const [x0, y0, x1, y1] = t.box, k = 15 / Math.max(x1 - x0, y1 - y0); return s("svg", { width: 16, height: 16, viewBox: "0 0 16 16", class: t.kind }, s("path", { d: t.rings.map((r) => `M${r.map(([x, y]) => `${(8 + (x - (x0 + x1) / 2) * k).toFixed(1)} ${(8 + (y - (y0 + y1) / 2) * k).toFixed(1)}`).join("L")}Z`).join("") })); };
  M = model();
  const table = list({
    name: "Census tracts", things: ["tract", "tracts"], columns: columns(), sort: ["missed", "up"], needs: 860, mark: drawnMark, search: (t) => [t.id, t.num, placeName(t.county)],
    record: (t) => ({ ids: [["Census tract", t.id]], facts: [["Residents, margin", `±${n0(Math.round(t.peopleM))}`], ...M.limits.filter((l) => t.f[l.k]?.d).map((l) => [`${MEASURES[l.k].name}, counted`, `${n0(t.f[l.k].n)} of ${n0(t.f[l.k].d)}`])], links: [...new Set(M.limits.map((l) => MEASURES[l.k]).filter((m) => m.cells).map((m) => m.all.split("/")[1].slice(0, 6).toUpperCase()))].map((b) => [`Census table ${b}`, `https://data.census.gov/table/ACSDT5Y2024.${b}?g=1400000US${t.id}`]).concat(M.limits.some((l) => MEASURES[l.k].cdc) ? [["CDC estimates", D.sources["cdc-ai6z-tcin"].url]] : []) }),
    where: (id) => S.node(id), onchoose: (id) => { state.set({ tract: id ?? "" }); toMap(); }, onpoint: (id) => { over = id; lightUp(); }, onroom: () => drawNow(),
  });
  const source = () => ({
    cite: cite(),
    from: [links([...new Set(M.limits.map((l) => (MEASURES[l.k].cdc ? "cdc-ai6z-tcin" : `acs-2024-${MEASURES[l.k].all.split("/")[0]}`)))].map((id) => [D.sources[id].title, D.sources[id].url, D.sources[id].publisher])), h("p", {}, "Neighborhood names: ", link("OpenDataPhilly", "https://opendataphilly.org/datasets/philadelphia-neighborhoods/"), ". Tract lines and water: Census Bureau, 2020.")],
    counted: [M.limits.some((l) => MEASURES[l.k].cdc) ? "The CDC works out each health figure from a state survey and from who lives in a tract, poverty included, so the measures partly move together. They are not adjusted for age." : null, "A figure is held against a limit as printed, to one decimal. Each error range is held against its own limit alone.", M.v.even ? "Equally poor tracts: the tracts shown, in five groups of the same number by share of people in poverty." : null, "Residents are civilians outside institutions. A new limit starts at the middle tract of the places shown."].filter(Boolean).map((t) => h("p", {}, t)),
    credit: "This product is not endorsed or certified by the Census Bureau. Use of CDC data does not imply endorsement by CDC, ATSDR, HHS or the United States Government.",
  });
  const save = () => download({ file: "census-tracts-within-limits", what: "Census tracts against several limits", choices: { Places: M.places.map(placeName).join(" and "), Limits: M.limits.map((l) => `${MEASURES[l.k].name} ${WAY[l.way]} ${pc(l)}`).join("; "), Showing: M.v.show ? showing() : "every tract", ...(table.search ? { Search: `only tracts matching “${table.search}”` } : {}) }, shown: table.says, dates: ["Census survey, January 2020 to December 2024", ...M.limits.map((l) => MEASURES[l.k]).filter((m) => m.cdc).map((m) => `CDC estimates, ${m.in}, ${m.when}`)].join("; "), definitions: ["Figures are compared with the limits after rounding to one decimal"], source: M.limits.map((l) => D.sources[MEASURES[l.k].cdc ? "cdc-ai6z-tcin" : `acs-2024-${MEASURES[l.k].all.split("/")[0]}`]).filter((x, i, a) => a.indexOf(x) === i).flatMap((x) => [`${x.publisher}, ${x.title}`, x.url]), columns: [{ id: "geoid", head: "Census tract ID", value: (t) => t.id }, ...columns(true)], rows: table.rows });
  const acts = corner({ reset: () => { draft = null; state.reset(); table.close(); }, source, download: save, list: table });

  /* ---------- the two pictures ---------- */
  const tab = (v, name, mark) => h("button", { type: "button", "data-view": v, onclick: () => state.set({ view: v, ...(v === "people" && ["more", "none"].includes(state.value.show) ? { show: "", at: "" } : {}) }) }, mark, h("span", {}, name));
  function drawViews() {
    const any = M.tracts.some(fits), some = (any ? M.tracts.filter(fits) : M.tracts).slice(0, 3), held = views.contains(document.activeElement) ? document.activeElement.dataset.view : null, bit = (t, x, y, k) => { const [a, b, c, d] = t.box, q = k / Math.max(c - a, d - b); return s("path", { d: t.rings.map((r) => `M${r.map(([X, Y]) => `${(x + (X - (a + c) / 2) * q).toFixed(1)} ${(y + (Y - (b + d) / 2) * q).toFixed(1)}`).join("L")}Z`).join("") }); };
    views.replaceChildren(tab("map", "Where they are", s("svg", { width: 22, height: 22, viewBox: "0 0 22 22", "aria-hidden": "true" }, s("path", { class: "land", d: S.outline(M.places, 22) }))), tab("people", "By residents", s("svg", { width: 26, height: 22, viewBox: "0 0 26 22", "aria-hidden": "true" }, some.map((t, i) => bit(t, 5 + i * 8, 11 + (i - 1) * 2, 6 + i * 2)))));
    for (const b of views.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === M.v.view)); if (held) views.querySelector(`[data-view="${held}"]`)?.focus();
  }

  /* ---------- drawing ---------- */
  /** Everything that follows a limit while it moves. */
  function paint() { M = model(); S.paint(M); mapEl.classList.toggle("held", !!draft); for (const [i, l] of M.limits.entries()) strips.get(l.k).first(!i).set(l, M, i); drawNamed(); drawAnswer(); drawKey(); drawLevels(); }
  const atStart = () => { const p = new URLSearchParams(location.search); p.delete("list"); p.delete("theme"); return ![...p].length; };
  let flat = null;
  /** The list opens on the fewest limits missed; where all rows miss the same, on the first limit. */
  function sorting() { const f = !!M.v.show && M.v.show !== "more", was = flat; flat = f; return was === f && (f ? table.order[0] !== "missed" : true) ? {} : { sort: f ? [M.limits[0].k, M.limits[0].way === "min" ? "down" : "up"] : ["missed", "up"] }; }
  /** The squares give up height so that every limit fits the window, down to half. */
  function fitRows() { let h2 = 62; if (!phone) { const free = innerHeight - rowsEl.getBoundingClientRect().top - scrollY - 46, rest = [...strips.values()].reduce((a, r) => a + r.el.offsetHeight + 12 - r.box.offsetHeight + 36, 0) + (evenEl.hidden ? 0 : evenEl.offsetHeight + 8); h2 = Math.max(30, Math.min(62, Math.floor((free - rest) / strips.size))); } if (h2 !== tall) { tall = h2; for (const r of strips.values()) r.draw(); } }
  /** On a phone the list covers most of the window: the map comes up to stand above it. */
  function toMap() { if (phone && table.isOpen) scrollTo({ top: Math.max(0, head.offsetTop + head.offsetHeight - 34), behavior: "instant" }); }
  function lay() { const W = main.clientWidth, p = W < 700; main.style.setProperty("--w", `${W}px`); if (p !== phone) { phone = p; main.classList.toggle("phone", p); (p ? main : foot).append(acts.el); if (p) { mapEl.append(band); mapEl.after(foot); } else { foot.prepend(band); mapEl.append(foot); } } }
  function draw(changed, first = false) {
    M = model(); lay(); const { v } = M, all = v.county === "all";
    w1.textContent = placeName(v.county).replace(/^t/, "T"); w2.textContent = v.with ? placeName(v.with) : "Add a place"; w2.classList.toggle("open", !v.with);
    h1.textContent = `Census tracts that meet ${allN(M.limits.length)}`; document.title = `${h1.textContent} in ${M.places.map(placeName).join(" and ")}`;
    const fresh = buildRows(); add.hidden = M.limits.length >= MOST;
    paint(); fitRows(); drawViews(); acts.changed(!atStart());
    table.set({ columns: columns(), rows: M.tracts.filter(M.has).sort((a, b) => (a.misses?.length ?? 9) - (b.misses?.length ?? 9)), total: v.show ? M.tracts.length : null, chosen: v.tract || null, only: v.show ? { says: showing(), clear: () => show("") } : null, ...sorting() }); lightUp();
    if (!first && changed?.includes("even") && v.even && !evenEl.hidden) evenEl.scrollIntoView({ block: "nearest", behavior: still.matches ? "instant" : "smooth" });
    const move = !first && !still.matches; S.place(M, { move, why: changed }); lightUp();
    if (!first && fresh.length && !phone) { const r = strips.get(fresh.at(-1)).el.getBoundingClientRect(), low = innerHeight - 8; if (r.bottom > low) scrollBy({ top: r.bottom - low, behavior: still.matches ? "instant" : "smooth" }); }
    if (changed?.[0] !== "size" && fresh.length && !still.matches && !phone && v.view === "map") return S.fly(M, fresh.map((k) => [M.limits.find((l) => l.k === k), strips.get(k)]), first);
  }
  table.onopen = (is) => { state.set({ list: is }, { replace: true }); if (is) toMap(); };
  state.subscribe((v, changed) => { if (changed && changed.every((k) => k === "list")) return drawNow(); if (changed && changed.every((k) => k === "tract")) { M = model(); table.choose(v.tract || null); acts.changed(!atStart()); S.place(M, { move: !still.matches, why: changed }); return lightUp(); } draft = null; draw(changed); });
  if (state.value.list) table.open(acts.list, { quiet: true });
  const landed = draw(null, true);
  const room = () => `${main.clientWidth}|${main.clientWidth < 700 && !table.isOpen ? "" : innerHeight}|${document.documentElement.style.getPropertyValue("--k-list-high")}`; let had = room(); const again = () => { const r = room(); if (r === had) return; had = r; draw(["size"], true); }; new ResizeObserver(again).observe(main); addEventListener("resize", again);
  await landed; ready();
} catch (e) { fail(e); }
