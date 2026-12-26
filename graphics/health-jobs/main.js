// The Delaware Valley cut through: nine counties, each as wide as its share of the economy and as high as its health jobs for that economy.
import { h, s, createState, ready, fail, fmt, COUNTIES } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, download, unavailable, gap, WITHHELD, SNAPSHOT } from "../shared/evidence.js";
import { load, ORDER, BANKS, PARTS, KINDS, BASES, sum, together, upper } from "./data.js";
import { frame, layout, spread, clamp } from "./layout.js";

const $ = (id) => document.getElementById(id), stage = $("stage"), land = $("land"), still = matchMedia("(prefers-reduced-motion: reduce)"), f1 = (v) => v.toFixed(1);
const state = createState({ county: "42101", with: "42091", kind: "all", by: "output", year: "", from: "", view: "share", list: "", row: "" });
const n0 = (v) => fmt.n(v), pc = (v) => `${v.toFixed(1)}%`, minus = (t) => String(t).replace("-", "−"), plus = (v, d = 0) => { const r = +v.toFixed(d); return r === 0 ? (0).toFixed(d) : `${r > 0 ? "+" : "−"}${fmt.n(Math.abs(r), d)}`; };
const money = (v) => `$${(v / 1e9).toFixed(1)}B`, ST = (c) => (BANKS.pa.includes(c) ? "PA" : "NJ"), rateText = (r) => (r >= 10 ? r.toFixed(1) : r.toFixed(2)), many = (n, one, more = `${one}s`) => `${n0(n)} ${n === 1 ? one : more}`;
const phoneBase = { output: "GDP", residents: "pop.", income: "income", jobs: "jobs" };
const baseText = (b, v) => (BASES[b].money ? money(v) : n0(v));

/* ---------- the width of a word, for labels that must not touch ---------- */
const pen = document.createElement("canvas").getContext("2d"), wide = (t, size = 13, weight = 400) => { pen.font = `${weight} ${size}px "IBM Plex Sans"`; return pen.measureText(t).width; };

try {
  const D = await load(); await Promise.all([400, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`)));
  const last = D.years.at(-1), start = D.years[0];
  mend(state, (v) => { const a = ORDER.includes(v.county) ? v.county : "42101"; return { county: a, with: ORDER.includes(v.with) && v.with !== a ? v.with : a === "42091" ? "42101" : "42091", kind: Object.hasOwn(KINDS, v.kind) ? v.kind : "all", by: Object.hasOwn(BASES, v.by) ? v.by : "output", year: D.years.includes(v.year) && v.year !== last ? v.year : "", from: D.years.includes(v.from) && v.from !== start && v.from < (D.years.includes(v.year) ? v.year : last) ? v.from : "", view: v.view === "change" ? "change" : "share", list: ["counties", "records"].includes(v.list) ? v.list : "", row: v.list === "records" && D.J.has(v.row) && D.years.includes(v.row.split("|")[2]) || v.list === "counties" && ORDER.includes(v.row) ? v.row : "" }; });
  /* was: the year a change is counted from, the first one held unless another is chosen */
  const V = () => { const year = state.value.year || last; return { ...state.value, year, was: year > start ? state.value.from || start : "" }; }, was = (v) => v.was, can = (v) => v.view !== "change" || !!v.was, span = (v) => [v.was, v.year].filter(Boolean), side = (c, v) => (c === v.county ? "a" : c === v.with ? "b" : "o");
  let acts, tables, F, T, cur, pointed = null, frameId = 0;

  /** Kinds withheld apart are drawn as one block, striped in the tones of the kinds in it. */
  const mixId = (k, g) => `mix-${k}-${g.join("")}`;

  /* ---------- drawing, made once ---------- */
  land.append(s("defs", {}, ["a", "b", "o"].flatMap((k) => [["622", "623"], ["622", "624"], ["622", "623", "624"]].map((g) => s("pattern", { id: mixId(k, g), width: g.length * 3.5, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, g.map((p, i) => s("rect", { x: i * 3.5, width: 3.5, height: 7, class: `l-${k}-${p}` }))))),
    s("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0 0V6", class: "l-held" }))));
  const G = { band: s("g"), tick: s("g", { class: "l-ticks" }), block: s("g"), water: s("path", { class: "l-water" }), ground: s("path", { class: "l-ground" }), voids: s("g"), level: s("path", { class: "l-level" }), on: s("g", { class: "l-on" }), foot: s("g"), banks: s("g"), says: s("g"), hit: s("g") };
  land.append(G.band, G.tick, G.block, G.voids, G.ground, G.water, G.level, G.on, G.foot, G.banks, G.says, G.hit);
  const bands = {}, blocks = {}, voids = {}, foots = {}, hits = {};
  for (const c of ORDER) {
    G.band.append((bands[c] = s("rect", { class: "l-band" }))); G.voids.append((voids[c] = s("rect", { class: "l-void" })));
    for (const p of PARTS) G.block.append((blocks[`${c}|${p}`] = s("rect", { "data-b": `${c}|${p}` })));
    const o = (foots[c] = { g: s("g", { class: "l-foot", "data-county": c }), lead: s("path", { class: "l-lead" }), name: s("text", { class: "l-name" }), one: s("text", { class: "l-one" }), two: s("text", { class: "l-two" }), more: s("text", { class: "l-more" }) }); o.name.textContent = COUNTIES[c]; o.g.append(o.lead, o.name, o.more, o.one, o.two); G.foot.append(o.g);
    hits[c] = s("rect", { class: "l-hit", tabindex: 0, role: "button", "data-hit": c }); G.hit.append(hits[c]);
    const choose = () => { const v = V(); if (c === v.county || c === v.with) return openCounty(c === v.county ? "county" : "with", $(c === v.county ? "name-a" : "name-b")); state.set({ with: c }); };
    hits[c].addEventListener("click", choose); hits[c].addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
    hits[c].addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; point(c, blockAt(c, e)); }); hits[c].addEventListener("pointerleave", () => point(null)); hits[c].addEventListener("focus", () => { if (hits[c].matches(":focus-visible")) point(c); }); hits[c].addEventListener("blur", () => point(null));
  }
  /** In the change picture the pointer is over one of a county's four blocks. */
  const blockAt = (c, e) => { if (!T?.change) return null; const r = land.getBoundingClientRect(), at = F.phone ? e.clientY - r.top : e.clientX - r.left; let best = null, far = 1e9; for (const p of PARTS) { const b = T.blocks[`${c}|${p}`]; if (!b.on) continue; const a = F.phone ? b.y : b.x, z = a + (F.phone ? b.h : b.w), d = at < a ? a - at : at > z ? at - z : 0; if (d < far) { far = d; best = p; } } return best; };
  function point(c, p = null) { const k = c && `${c}|${p}`; if (k === (pointed && `${pointed.c}|${pointed.p}`) || (!c && !pointed)) return; pointed = c && { c, p }; if (T) { dress(V()); says(V()); } tables?.counties.point(c); }

  /* ---------- words that open a choice ---------- */
  const word = (id, text, run, cls = "") => h("button", { type: "button", id, class: `k-word ${cls}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => run(e.currentTarget) }, text);
  const rows = (items, now, set, top) => h("div", { class: "x-rows" }, top, items.map(([id, name, note, off]) => h("button", { type: "button", class: "k-row", "aria-pressed": String(id === now), disabled: off, "data-value": id, onclick: () => { closeSheet(true); set(id); } }, h("span", {}, name), note && h("small", {}, note))));
  const openKind = (b) => openSheet(b, rows(Object.entries(KINDS).sort((x, y) => ["all", "care", ...PARTS].indexOf(x[0]) - ["all", "care", ...PARTS].indexOf(y[0])).map(([id, k]) => [id, k.name, k.means]), V().kind, (kind) => state.set({ kind })));
  const openBase = (b) => openSheet(b, rows(Object.entries(BASES).map(([id, k]) => [id, k.head, k.means]), V().by, (by) => state.set({ by })));
  const openYear = (b) => openSheet(b, rows((V().view === "change" ? D.years.filter((y) => y > V().was) : D.years).toReversed().map((y) => [y, y]), V().year, (y) => state.set({ year: y === last ? "" : y })));
  const openFrom = (b) => openSheet(b, rows(D.years.filter((y) => y < V().year).map((y) => [y, y]), V().was, (y) => state.set({ from: y === start ? "" : y })));
  function openCounty(which, b) {
    const v = V(), other = which === "county" ? "with" : "county", line = F.phone ? null : find({ placeholder: "Find a county", "aria-label": "Find a county", oninput: () => { const t = line.input.value.trim().toLowerCase(), all = [...el.querySelectorAll(".k-row")], hit = (r) => r.textContent.toLowerCase(); for (const r of all) r.hidden = !!t && !hit(r).includes(t); none.hidden = all.some((r) => !r.hidden); } }), none = h("p", { class: "x-none", hidden: true }, "None of the nine counties");
    const el = rows(ORDER.map((c) => [c, `${COUNTIES[c]} County`, ST(c) === "PA" ? "Pennsylvania" : "New Jersey"]), v[which], (c) => state.set(c === v[other] ? { [which]: c, [other]: v[which] } : { [which]: c }), line?.el); el.append(none);
    // a letter typed on a row goes to the line above it
    if (line) el.addEventListener("keydown", (e) => { if (e.target !== line.input && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) line.input.focus(); }); openSheet(b, el);
  }

  /* ---------- the title and the figures of the two counties ---------- */
  function head(v) {
    const K = KINDS[v.kind], change = v.view === "change", y = $("kind") ? null : 1;
    if (y) $("title").append(word("kind", "", openKind), h("span", { id: "when" }));
    const out = !change && D.against(v.kind, v.by, v.year).has.length < 9 || change && ORDER.some((c) => can(v) && !D.change(v.kind, c, v.year, was(v))); $("unit").textContent = `Private jobs by workplace, ${out ? (stage.clientWidth < 700 ? "eight" : "eight of nine") : "nine"} Philadelphia-area counties`;
    $("kind").textContent = K.name; const two = change && can(v), same = $("year"); if (!same || !!$("from") !== two) { const at = document.activeElement?.id; $("when").replaceChildren(...(two ? [stage.clientWidth < 700 ? " " : ", ", word("from", v.was, openFrom), " to "] : [", "]), word("year", v.year, openYear)); if (at === "year") $("year").focus({ preventScroll: true }); } $("year").textContent = v.year; if (two) $("from").textContent = v.was;
    document.title = `${K.name} by county, ${two ? `${was(v)} to ${v.year}` : v.year}`;
  }
  /** A figure opens the list on its own record, among the records of its county. */
  const open1 = (c, k, y) => { const row = `${c}|${k}|${y}`; state.set({ list: "records", row }, { replace: true }); sync(); };
  function pair(v) {
    $("pair").dataset.n = v.view === "change" ? 7 : 6;
    const change = v.view === "change", K = KINDS[v.kind], cols = [change ? { id: "first", head: `Jobs, ${was(v)}` } : { id: "first", head: `${BASES[v.by].head}, ${v.year}` }, ...PARTS.map((p) => ({ id: p, head: KINDS[p].head, kind: p })), { id: "last", head: v.kind === "care" ? "Without social and child care" : "All four kinds" }], focus = document.activeElement?.id;
    const cell = (c, o) => {
      const k = o.kind ?? (v.kind === "care" ? "care" : "all"), on = o.id === "first" || (o.id === "last" ? v.kind === "all" || v.kind === "care" : K.parts.includes(o.id)), cls = `p-n${on ? "" : " is-off"}${o.id === "last" ? " is-all" : ""}`;
      if (o.id === "first" && !change) return h("span", { class: cls }, baseText(v.by, D.base(v.by, c, v.year)));
      const ys = change ? span(v) : [v.year], g = D.held(c, ys), i = g.indexOf(o.id); if (i >= 0) { const side2 = !F.phone && g.join() === "622,623"; if (i && side2) return null; const n = D.rest(c, v.year, ys), a = change && D.rest(c, was(v), ys); return h("span", { class: `${cls} is-mix`, style: side2 ? { "grid-column": "span 2" } : {} }, i ? "with hospitals" : `${change ? plus(n - a) : n0(n)} together`); }
      const x = change ? D.change(o.id === "first" ? v.kind : k, c, v.year, was(v)) : null, n = change ? (o.id === "first" ? x?.a : x?.d) : D.count(k, c, v.year); if (n == null) return h("span", { class: cls }, "withheld");
      const t = change && o.id !== "first" ? plus(n) : n0(n), code = (o.id === "first" ? v.kind : k); if (code === "care") return h("span", { class: cls }, t);
      const yr = change && o.id === "first" ? was(v) : v.year, rec = code === "all" ? "62" : code; return h("button", { type: "button", id: `n-${side(c, v)}-${o.id}`, class: cls, "aria-label": `${COUNTIES[c]}, ${KINDS[code].of}, ${t}, open the record`, onclick: () => open1(c, rec, yr) }, t);
    };
    const sw = (p) => h("i", { class: "p-sw" }, h("b", { class: `is-a-${p}` }), h("b", { class: `is-b-${p}` })), headOf = (o) => (o.kind && F.phone ? h("span", { class: "p-h p-key" }, sw(o.id), h("span", {}, o.head)) : o.kind ? h("button", { type: "button", id: `k-${o.id}`, class: "p-h p-key", "aria-pressed": String(v.kind === o.id), onclick: () => state.set({ kind: V().kind === o.id ? "all" : o.id }) }, sw(o.id), h("span", {}, KINDS[o.id].stack ?? o.head)) : h("span", { class: "p-h" }, o.head));
    const name = (c, k) => h("span", { class: `p-name is-${k}` }, word(`name-${k}`, COUNTIES[c], (b) => openCounty(k === "a" ? "county" : "with", b)), h("small", {}, ST(c)));
    const over = (c) => { const x = D.against(v.kind, v.by, v.year).at[c].over; return h("span", { class: "p-n is-over", id: `over-${side(c, v)}` }, x == null ? "withheld" : plus(x)); };
    if (F.phone) { $("pair").replaceChildren(h("span"), name(v.county, "a"), name(v.with, "b"), ...cols.flatMap((o) => [headOf(o), cell(v.county, o), cell(v.with, o)]), ...(change ? [] : [h("span", { class: "p-h" }, "From an even share"), over(v.county), over(v.with)]));
      $("key").replaceChildren(...PARTS.map((p) => h("button", { type: "button", id: `k-${p}`, class: "p-key", "aria-pressed": String(v.kind === p), onclick: () => state.set({ kind: V().kind === p ? "all" : p }) }, sw(p), h("span", {}, KINDS[p].short)))); }
    else {
      // since the year before, the nine counties together stand under the two, with every other private job beside them
      const others = (cs) => sum(cs.map((c) => D.job(c, "10", v.year) - D.job(c, "62", v.year) - D.job(c, "10", was(v)) + D.job(c, "62", was(v)))), add = (k) => sum(ORDER.map((c) => D.job(c, k, v.year) - D.job(c, k, was(v)))), all = add("62"), lost = PARTS.filter((p) => ORDER.some((c) => change && D.held(c, span(v)).includes(p))), cl = (k) => (k === "all" || v.kind === "all" || K.parts.includes(k) ? "p-n" : "p-n is-off");
      const nine = change ? [h("span", { class: "p-name" }, "All nine counties"), h("span", { class: "p-n" }, ...((cs) => [n0(sum(cs.map((c) => D.count(v.kind, c, v.was)))), cs.length < 9 ? h("small", {}, F.tight ? " in 8" : " in eight") : null])(ORDER.filter((c) => D.change(v.kind, c, v.year, v.was)))), /* a kind withheld in one county is added over the counties that publish it in both years, and says how many they are */
        ...PARTS.map((p) => { const cs = ORDER.filter((c) => D.change(p, c, v.year, v.was)); return h("span", { class: cl(p), id: `nine-${p}` }, plus(sum(cs.map((c) => D.change(p, c, v.year, v.was).d))), cs.length < 9 ? h("small", {}, F.tight ? ` in ${cs.length}` : ` in ${["none", "one", "two", "three", "four", "five", "six", "seven", "eight"][cs.length]}`) : null); }), h("span", { class: `p-n is-all${v.kind === "all" || v.kind === "care" ? "" : " is-off"}`, id: "sum" }, ...(v.kind === "care" ? ((cs) => [plus(sum(cs.map((c) => D.change("care", c, v.year, v.was).d))), cs.length < 9 ? h("small", {}, F.tight ? " in 8" : " in eight") : null])(ORDER.filter((c) => D.change("care", c, v.year, v.was))) : [plus(all)])), h("span", { class: "p-n", id: "rest" }, plus(others(ORDER)))] : [];
      $("key").replaceChildren(); $("pair").replaceChildren(h("span"), ...cols.map(headOf), ...(change ? [h("span", { class: "p-h" }, F.tight ? "All other\njobs" : "All other\nprivate jobs")] : []), ...[["a", v.county], ["b", v.with]].flatMap(([k, c]) => [name(c, k), ...cols.map((o) => cell(c, o)).filter(Boolean), ...(change ? [h("span", { class: "p-n" }, plus(others([c])))] : [])]), ...nine);
    }
    if (focus && document.activeElement?.id !== focus) $(focus)?.focus({ preventScroll: true });
  }

  /* ---------- the drawing at rest: words, colors, names ---------- */
  function dress(v) {
    const A = T.A, change = T.change, of = F.phone || change ? null : [...ORDER].sort((x, y) => T.counties[y].w - T.counties[x].w).find((c) => { const q = T.counties[c]; return A.at[c].of != null && Math.abs(q.name - q.mid) <= 3 && q.w > wide(`25.0% of ${BASES[v.by].short}`, 16, 600) + 28; });
    for (const c of ORDER) {
      const k = side(c, v), near = pointed?.c === c, o = foots[c], a = A.at[c], x = change ? D.change(v.kind, c, v.year, T.was) : null;
      o.g.setAttribute("class", `l-foot is-${k}${near ? " is-near" : ""}`); o.more.textContent = F.phone && !change && k !== "o" ? (a.over == null ? "withheld" : a.over === 0 ? "even share" : `${plus(a.over)} vs ${phoneBase[v.by]}`) : ""; o.one.textContent = change ? (x ? plus(x.d) : "withheld") : a.of == null ? baseText(v.by, a.m) : `${pc(a.of)}${of === c ? ` of ${BASES[v.by].short}` : ""}`; o.two.textContent = change ? (x ? `${plus(x.p, 1)}%` : "") : a.share == null ? "withheld" : pc(a.share);
      for (const p of PARTS) { const b = T.blocks[`${c}|${p}`]; blocks[`${c}|${p}`].setAttribute("class", b.held ? "l-block is-held" : b.mix ? "l-block" : `l-block l-${k}-${p}`); blocks[`${c}|${p}`].style.fill = b.mix && !b.held ? `url(#${mixId(k, b.g)})` : ""; }
      bands[c].setAttribute("class", `l-band${near ? " is-near" : ""}`); hits[c].setAttribute("class", `l-hit is-${k}`);
      const fact = change ? (x ? `${plus(x.d)} jobs, ${plus(x.p, 1)}%` : "withheld") : a.share == null ? "withheld" : `${pc(a.of)} of ${BASES[v.by].of}, ${pc(a.share)} of ${KINDS[v.kind].of}`;
      hits[c].setAttribute("aria-label", `${COUNTIES[c]} County, ${fact}${k === "o" ? `. Compare with ${COUNTIES[v.county]}` : ". Change county"}`); hits[c].setAttribute("aria-pressed", String(k !== "o"));
    }
  }
  /** What stands on the drawing beside the marks: how far a chosen county is from an even share, or the largest gain and loss. */
  function says(v) {
    G.says.replaceChildren(); G.on.replaceChildren(); if (cur?.t < 1) return;
    const out = [], size = (l, i, q) => (i || q ? wide(l) : wide(l, 16, 600)), text = (x, y, t, cls, a) => Object.assign(s("text", { x: f1(x), y: f1(y), class: cls, "text-anchor": a }), { textContent: t }), put = (at, y, lines, cls, from = y) => out.push({ at, y, lines, cls, from, w: Math.max(...lines.map((l, i) => size(l, i, cls.includes("is-quiet")))) });
    if (F.phone) { // the deepest loss is named under its own mark, where there is room
      if (T.change && KINDS[v.kind].parts.length > 1) { const r = [...T.rows].sort((x, y) => x.d - y.d)[0], b = T.blocks[`${r.c}|${r.p}`], q = T.counties[r.c]; if (r.d < 0 && b.w > 70 && q.at + q.w - b.y - b.h > 27) [plus(r.d), KINDS[r.p].of].forEach((l, i) => G.says.append(text(b.x, b.y + b.h + 13 + i * 14, l, i ? "l-sub" : "l-sub is-strong"))); }
      return;
    }
    // names on the widest county's own blocks; since the year before, the largest gain carries its jobs as well
    const c0 = "42101", k0 = side(c0, v), many1 = KINDS[v.kind].parts.length > 1, byGain = T.change ? [...T.rows].sort((x, y) => y.d - x.d) : [], best = many1 ? byGain[0] : null; let held = null;
    for (const p of PARTS) {
      const b = T.blocks[`${c0}|${p}`]; if (!b.on || b.h < 13.5) continue; const t = KINDS[p].short, words = t.split(" "), edge = !T.change && [v.county, v.with].includes(c0) && T.A.at[c0].over > 0 && p === KINDS[v.kind].parts.filter((x) => T.blocks[`${c0}|${x}`].on).at(-1) && T.level - T.counties[c0].top > 8, one = wide(t) + (edge ? 28 : 18) <= b.w; let top = edge, lines = one ? [t] : null;
      if (!lines && b.h > 38) { const m = Math.ceil(words.length / 2), two = [words.slice(0, m).join(" "), words.slice(m).join(" ")]; if (Math.max(...two.map((x) => wide(x))) + 16 <= b.w) lines = two; } if (!lines) continue;
      const jobs = best && best.c === c0 && best.p === p ? `${plus(best.d)} jobs` : null; if (jobs && b.h >= lines.length * 16 + 24 && wide(jobs, 13, 600) + 16 <= b.w) { lines.push(jobs); held = best; }
      let y = b.h < 24 ? b.y + b.h / 2 + 4.5 : b.y + (top ? 21 : 17); /* a name never stands on the even-share line */ const end = (lines.length - 1) * 16; if (!T.change && T.level > y - 14 && T.level < y + end + 7) { if (T.level + 18 + end + 5 > b.y + b.h) continue; y = T.level + 18; top = false; } lines.forEach((l, i) => G.on.append(text(b.x + (top ? 13 : 9), y + i * 16, l, `l-in is-${k0}-${p}${l === jobs ? " is-strong" : ""}`)));
    }
    if (T.change && many1) {
      const pick = pointed?.p ? byGain.filter((r) => r.c === pointed.c && r.p === pointed.p) : [best, byGain.at(-1)].filter((r, i, z) => r && z.indexOf(r) === i);
      for (const r of pick) {
        const b = T.blocks[`${r.c}|${r.p}`], q = T.counties[r.c], down = r.d < 0, cls = `is-${side(r.c, v)}`, kind = r.m ? upper(together(r.g)) : KINDS[r.p].short, pct = `${plus(r.pc, 1)}%`, beside = q.at + q.w - b.x - b.w - 8;
        if (down && b.h > 84 && beside >= 48) { out.push({ c: r.c, lines: [plus(r.d), ...KINDS[r.p].of.split(" ").slice(-2), pct], cls, x: b.x + b.w + 6, y: b.y + b.h - 50, anchor: "start" }); continue; }
        if (down && b.h > 84) { out.push({ c: r.c, lines: [`${plus(r.d)} ${KINDS[r.p].of}`, `${COUNTIES[r.c]}, ${pct}`], cls, x: b.x + b.w + 6, y: b.y + b.h - 18, anchor: "start" }); continue; }
        const inside = [r === held ? [pct] : [`${plus(r.d)} jobs`, `${kind}, ${pct}`], [`${plus(r.d)} jobs`, kind, pct], [plus(r.d), kind, pct], [plus(r.d), pct]], w = (l) => Math.max(...l.map((x, i) => size(x, i))); let lines = inside.find((l) => w(l) <= q.w - 6), lo = q.at + 3, hi = q.at + q.w - 3; if (!lines) { lines = [`${plus(r.d)} jobs`, `${COUNTIES[r.c]}, ${kind.toLowerCase()}, ${pct}`]; lo = F.x0; hi = F.x1; }
        const W = w(lines), x = clamp(b.x + b.w / 2, lo + W / 2, hi - W / 2), near = Object.values(T.blocks).filter((o) => o.on && o.x < x + W / 2 + 4 && o.x + o.w > x - W / 2 - 4);
        out.push({ c: r.c, lines, cls, x, y: down ? Math.max(...near.map((o) => o.y + o.h)) + 19 : Math.min(...near.map((o) => o.y)) - 9 - 16 * (lines.length - 1) });
      }
    } else if (!T.change) {
      const quiet = ORDER.filter((c) => T.A.at[c].over == null), which = [...new Set([v.county, v.with, ...quiet, ...(pointed ? [pointed.c] : [])])].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
      for (const c of which) { const a = T.A.at[c], q = T.counties[c], n = out.length, k = side(c, v); if (a.over == null) { put(q.mid, q.top, ["withheld,", `up to ${n0(D.most(v.kind, c, v.year))}`], `is-${k} is-quiet is-withheld`); out[n].c = c; continue; } put(q.mid, Math.min(q.top, T.level), a.over === 0 ? ["An even share", "of jobs"] : [many(Math.abs(a.over), a.over > 0 ? "more job" : "fewer job"), `vs. ${BASES[v.by].short} share`], `is-${k}`, a.over < 0 ? T.level : q.top); out[n].c = c; }
      const guest = pointed && side(pointed.c, v) === "o" ? out.find((q) => q.c === pointed.c) : null; if (guest) guest.x = spread([guest], F.x0 + 4, F.x1)[0].x;
      const hosts = out.filter((q) => q !== guest), placed = spread(hosts, F.x0 + 4, F.x1, 18); hosts.forEach((q, i) => { q.x = placed[i].x; }); if (guest) for (const q of hosts) if (Math.abs(q.x - guest.x) < (q.w + guest.w) / 2 + 12) out.splice(out.indexOf(q), 1);
      for (const q of out) { let roof = q.y; for (const c of ORDER) { const o = T.counties[c]; if (o.at < q.x + q.w / 2 + 6 && o.at + o.w > q.x - q.w / 2 - 6) roof = Math.min(roof, o.top); } if (T.level < roof + 4 && T.level > roof - 16 * q.lines.length - 14) roof = Math.min(roof, T.level); q.from = q.y; q.y = roof - 10 - 16 * (q.lines.length - 1); }
    }
    for (const q of out) { const g = s("g", { class: `l-say ${q.cls}`, "data-county": q.c }), n = q.lines.length, foot = q.y + 16 * (n - 1) + 6; if (!T.change && q.from - foot > 18) g.append(s("path", { d: `M${f1(clamp(q.at, q.x - q.w / 2 + 6, q.x + q.w / 2 - 6))} ${f1(foot)}L${f1(q.at)} ${f1(foot + 10)}V${f1(q.from - 3)}`, class: "l-lead" })); q.lines.forEach((l, i) => g.append(text(q.x, q.y + i * 16, l, i || q.cls.includes("is-quiet") ? "l-sub" : "l-big", q.anchor ?? "middle"))); G.says.append(g); }
  }

  /* ---------- from one drawing to the next ---------- */
  const numbers = (t) => { const o = { level: t.level, zero: t.zero, river: t.river, air: t.change ? 1 : 0 }; for (const [k, b] of Object.entries(t.blocks)) for (const f of ["x", "y", "w", "h", "on"]) o[`${k}.${f}`] = b[f]; for (const [c, q] of Object.entries(t.counties)) for (const f of ["at", "w", "mid", "name", "top"]) o[`${c}.${f}`] = q[f]; return o; };
  const put = (n, o) => { for (const [k, v] of Object.entries(o)) n.setAttribute(k, typeof v === "number" ? f1(v) : v); };
  function paint(o) {
    const P = F.phone, y0 = F.y0, y1 = F.y1, end = P ? F.x1 : y1;
    for (const c of ORDER) {
      const at = o[`${c}.at`], w = o[`${c}.w`], mid = o[`${c}.mid`], nm = o[`${c}.name`], q = foots[c];
      put(bands[c], P ? { x: F.x0, y: at, width: F.x1 - F.x0, height: w } : { x: at, y: y0 + 24, width: w, height: y1 - y0 - 24 }); bands[c].style.opacity = f1(o.air);
      for (const p of PARTS) { const b = `${c}|${p}`, n = blocks[b]; put(n, { x: o[`${b}.x`], y: o[`${b}.y`], width: Math.max(0, o[`${b}.w`]), height: Math.max(0, o[`${b}.h`]) }); n.style.opacity = o[`${b}.on`].toFixed(2); }
      const gapless = Math.abs(o.level - o[`${c}.top`]), low = P ? o[`${c}.top`] < o.level : o[`${c}.top`] > o.level, chosen = [state.value.county, state.value.with].includes(c), held = T.A.at[c].n == null, on = low ? 2 : 5; voids[c].style.opacity = chosen && !held && !T.change && gapless > 5 ? 1 - o.air : 0; voids[c].classList.toggle("is-over", !low); voids[c].classList.toggle("is-dark", !low && T.A.at[c].n != null && ["622", "623"].includes(KINDS[state.value.kind].parts.at(-1)));
      const near = low ? 1 : 0, far = low ? 0 : 4; put(voids[c], P ? { x: Math.min(o.level, o[`${c}.top`]) + near, y: at + on, width: Math.max(0, gapless - near - far), height: Math.max(0, w - 2 * on) } : { x: at + on, y: Math.min(o.level, o[`${c}.top`]) + far, width: Math.max(0, w - 2 * on), height: Math.max(0, gapless - near - far) });
      if (P) { q.lead.setAttribute("d", ""); const two = chosen && !T.change; put(q.name, { x: F.mar, y: nm + (two ? -3 : 5) }); put(q.more, { x: F.mar, y: nm + 13 }); put(q.one, { x: F.W - F.mar - 74, y: mid + 5 }); put(q.two, { x: F.W - F.mar, y: mid + 5 }); put(hits[c], { x: F.mar - 6, y: at + Math.min(0, (w - 26) / 2), width: F.W - 2 * F.mar + 12, height: Math.max(26, w) }); }
      else { q.lead.setAttribute("d", Math.abs(nm - mid) > 5 ? `M${f1(mid)} ${y1 + 4}V${y1 + 8}L${f1(nm)} ${y1 + 15}V${y1 + 18}` : ""); put(q.name, { x: nm, y: y1 + 32 }); put(q.one, { x: nm, y: y1 + 53 }); put(q.two, { x: nm, y: y1 + 74 }); const l = Math.min(at, mid - 14), r = Math.max(at + w, mid + 14); put(hits[c], { x: l, y: y0, width: r - l, height: y1 - y0 + 82 }); }
    }
    const r = o.river, R = F.river; if (P) { G.ground.setAttribute("d", `M${f1(o.zero)} ${y0}V${f1(r)}M${f1(o.zero)} ${f1(r + R)}V${y1}`); G.water.setAttribute("d", wave(R, (a, b) => `${f1(F.x0 + b)} ${f1(r + 1 + a)}`, F.x1 - F.x0)); }
    else { G.ground.setAttribute("d", `M${F.x0} ${f1(o.zero)}H${f1(r)}M${f1(r + R)} ${f1(o.zero)}H${F.x1}`); G.water.setAttribute("d", [-18, -11, -4].map((d) => `M${f1(r + 3)} ${f1(o.zero + d)}q${f1((R - 6) / 8)} -5 ${f1((R - 6) / 4)} 0t${f1((R - 6) / 4)} 0t${f1((R - 6) / 4)} 0t${f1((R - 6) / 4)} 0`).join("")); }
    G.level.setAttribute("d", P ? `M${f1(o.level)} ${y0 - 6}V${y1 + 4}` : `M${F.x0 - 8} ${f1(o.level)}H${F.x1}`); G.level.style.opacity = f1(1 - o.air);
  }
  const wave = (R, at) => [0, 7, 14].map((d) => { let q = ""; for (let i = 0; i <= 8; i++) q += `${i ? "L" : "M"}${at((i * (R - 2)) / 8, d + 3 + Math.sin((i / 8) * Math.PI * 4) * 2)}`; return q; }).join("");
  const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  function go(quick) {
    cancelAnimationFrame(frameId); const to = numbers(T), from = cur?.o, v = V(); if (quick || !from || still.matches) { cur = { o: to, t: 1 }; paint(to); G.tick.style.opacity = $("total").style.opacity = 1; axis(v); says(v); return; }
    cur = { o: from, t: 0 }; G.tick.style.opacity = $("total").style.opacity = 0; says(v); axis(v); const t0 = performance.now(); const tick = (now) => { const t = clamp((now - t0) / 620, 0, 1), e = ease(t), o = {}; for (const k in to) o[k] = (from[k] ?? to[k]) + (to[k] - (from[k] ?? to[k])) * e; cur = { o, t }; paint(o); G.tick.style.opacity = t < 1 ? f1(t ** 4) : 1; $("total").style.opacity = t < 1 ? 0 : 1; if (t < 1) frameId = requestAnimationFrame(tick); else says(v); }; frameId = requestAnimationFrame(tick);
  }
  function axis(v) {
    const B = BASES[v.by], tx = (x, y, t, cls, a) => Object.assign(s("text", { x: f1(x), y: f1(y), class: cls, "text-anchor": a }), { textContent: t }), out = [], P = F.phone, K = KINDS[v.kind], part = "Even share", dash = (d) => out.push(s("path", { d, class: "l-dim" }));
    const say = (t) => (t.v === 0 ? "0" : T.change ? (false ? "" : `${plus(t.v)}%`) : t.step < .1 ? t.v.toFixed(2) : t.step < 1 && t.step !== .5 ? t.v.toFixed(t.step === .25 ? 2 : 1) : t.step === .5 || t.step === 2.5 ? t.v.toFixed(1) : String(t.v));
    for (const t of T.ticks) { if (P) { out.push(s("path", { d: `M${f1(t.at)} ${F.y0}V${F.y1}`, class: "l-grid" })); if (T.change ? t.v === 0 || t === T.ticks[0] || t === T.ticks.at(-1) && t.v > 4 : T.ticks.indexOf(t) % 2 === 0) out.push(tx(t.at, F.y1 + 20, say(t), "l-t", "middle")); } else { out.push(s("path", { d: `M${F.x0} ${f1(t.at)}H${F.x1}`, class: "l-grid" })); if (T.change || Math.abs(t.at - T.level) > 26) out.push(tx(F.x0 - 12, t.at + 4.5, say(t), "l-t", "end")); } }
    if (P) { const top = F.y0; if (T.change) out.push(tx(F.x0, F.y1 + 38, "Percent change in jobs", "l-t")); else { out.push(tx(F.x0, F.y1 + 38, `Jobs ${B.unit}`, "l-t")); const l = `${part}: ${rateText(T.A.level)} jobs ${B.rate}`; out.push(tx(clamp(T.level, F.x0 + wide(l, 13, 600) / 2 - 30, F.x1 - wide(l, 13, 600) / 2 + 20), top - 12, l, "l-t is-level", "middle")); } }
    else { const u = T.change ? ["Percent change in", `jobs, ${T.was} to ${v.year}`] : ["Jobs", B.unit]; if (!T.change && wide(B.unit) > F.gut - 14) { const w = B.unit.split(" "); u.splice(1, 1, w.slice(0, 3).join(" "), w.slice(3).join(" ")); } u.forEach((t, i) => out.push(tx(F.mar, F.y0 + 8 + i * 16, t, "l-t"))); if (!T.change) { out.push(tx(F.x0 - 12, T.level - 2, part, "l-t is-level", "end"), tx(F.x0 - 12, T.level + 15, [`${rateText(T.A.level)} jobs ${B.rate}`, `${rateText(T.A.level)} ${B.rate}`, rateText(T.A.level)].find((x) => wide(x, 13, 600) <= F.gut - 12), "l-t is-level", "end")); } }
    // widths, measured off on the drawing: a county's base, or one block's jobs of the year before
    if (!T.change) for (const c of ORDER) {
      const q = T.counties[c], a = T.A.at[c], big = side(c, v) !== "o"; if (a.of == null) continue;
      if (P) { if (q.w < 46) continue; const x = F.W - F.mar - 74 - wide("20.2%", 13) / 2, y0 = q.at + 2, y1 = q.at + q.w - 2; dash(`M${f1(x - 4)} ${f1(y0)}h8M${f1(x)} ${f1(y0)}V${f1(q.mid - 11)}M${f1(x)} ${f1(q.mid + 11)}V${f1(y1)}M${f1(x - 4)} ${f1(y1)}h8`); continue; }
      const w = wide(foots[c].one.textContent, big ? 16 : 13, big ? 600 : 400) / 2 + 6, x0 = q.at + 2, x1 = q.at + q.w - 2, y = F.y1 + 48.5; if (Math.abs(q.name - q.mid) > 3 || q.w / 2 - w < 9 || ORDER.some((o) => o !== c && Math.abs(T.counties[o].name - q.mid) < q.w / 2 + 4 + wide(foots[o].one.textContent, side(o, v) === "o" ? 13 : 16, 600) / 2)) continue;
      dash(`M${f1(x0)} ${y - 4}v8M${f1(x0)} ${y}H${f1(q.mid - w)}M${f1(q.mid + w)} ${y}H${f1(x1)}M${f1(x1)} ${y - 4}v8`);
    } else {
      const r = T.rows.filter((r) => r.c === "42101").sort((x, y) => y.a - x.a)[0], b = r && T.blocks[`42101|${r.p}`], under = b && T.rows.some((o) => o.c === "42101" && o !== r && o.d < 0), full = r && `${n0(r.a)} jobs in ${T.was}`, short = r && `${n0(r.a)} jobs`, t = !r ? "" : !under || F.phone || wide(full) + 6 <= b.w ? full : wide(short) + 6 <= b.w ? short : "";
      if (r?.d > 0 && P && T.zero - F.x0 < wide(`${n0(r.a)} jobs`) + 24) { /* no room left of the line */ }
      else if (r?.d > 0 && P) { const x = T.zero - 9; dash(`M${f1(x - 4)} ${f1(b.y)}h8M${f1(x)} ${f1(b.y)}V${f1(b.y + b.h)}M${f1(x - 4)} ${f1(b.y + b.h)}h8`); out.push(tx(x - 8, b.y + b.h / 2 - 3, `${n0(r.a)} jobs`, "l-t", "end"), tx(x - 8, b.y + b.h / 2 + 12, `in ${T.was}`, "l-t", "end")); }
      else if (r?.d > 0) { const y = f1(T.zero + 13), q = T.counties["42101"], w = wide(t) / 2 + 4; dash(`M${f1(b.x)} ${f1(T.zero + 9)}v8M${f1(b.x)} ${y}H${f1(b.x + b.w)}M${f1(b.x + b.w)} ${f1(T.zero + 9)}v8`); out.push(tx(clamp(b.x + b.w / 2, q.at + w, q.at + q.w - w), T.zero + 33, t, "l-t", "middle")); }
    }
    G.tick.replaceChildren(...out);
    const b = [], a0 = T.counties[ORDER[0]].at, r = T.river, z = T.counties[ORDER.at(-1)], y = F.y1 + 98; if (P) b.push(tx(F.mar, T.riverName + 5, "Delaware River", "l-t is-water")); else {
      const e = z.at + z.w, m = r + F.river / 2, w = wide("Delaware River") / 2 + 8, line = (x0, x1, t) => { const c = (x0 + x1) / 2, q = wide(t) / 2 + 8; b.push(s("path", { d: `M${f1(x0)} ${y - 4}H${f1(c - q)}M${f1(c + q)} ${y - 4}H${f1(x1)}`, class: "l-bank" }), tx(c, y, t, "l-t", "middle")); };
      line(a0, m - w, "Pennsylvania"); b.push(tx(m, y, "Delaware River", "l-t is-water", "middle")); line(m + w, e, "New Jersey"); }
    G.banks.replaceChildren(...b);
    // the two lines of figures under the names say what they are; the first holds the word that changes the width
    const base = $("base"), eight = T.A.has.length < 9; if (!$("by")) base.append(h("span", { id: "by-1" }), word("by", "", openBase), h("span", { id: "by-2" })); $("by").textContent = P || F.tight ? B.short : B.name; $("by").hidden = T.change; $("by-1").textContent = T.change ? (P ? "Jobs" : "Jobs added or lost") : P ? "Share of" : "Share of "; $("by-2").textContent = T.change ? "Change" : P ? "these jobs" : "Share of these jobs";
    const key = $("heldkey"), ys = T.change ? span(v) : [v.year]; key.className = P ? "is-withheld" : ""; const mixed = ORDER.find((c) => D.held(c, ys).length), g = mixed ? D.held(mixed, ys) : [], one = !g.every((p) => K.parts.includes(p)); key.hidden = !g.some((p) => K.parts.includes(p)) || one && (T.change || !P); if (!key.hidden) { key.replaceChildren(swatch(one ? "url(#hatch)" : `url(#${mixId("o", g)})`), h("span", {}, one ? `${COUNTIES[mixed]}: withheld, up to ${n0(D.most(v.kind, mixed, v.year))}` : `${COUNTIES[mixed]}: ${together(g)} together`)); Object.assign(key.style, P ? { top: `${F.y1 + (T.change ? 154 : 50)}px`, bottom: "" } : { top: "", bottom: "26px" }); }
    base.className = `${T.change ? "is-change" : ""}${eight ? " is-eight" : ""}`; base.style.top = `${P ? F.y0 - (T.change ? 26 : 68) : F.y1 + 39}px`;
  }
  /* ---------- the two drawings, drawn small ---------- */
  function views(v) {
    const mini = (change) => { const M = { mini: true, W: 92, x0: 0, x1: 92, y0: 0, y1: 34, river: 5 }, t = layout(D, { ...v, view: change ? "change" : "share" }, M, () => 1), g = s("svg", { width: 92, height: 36, viewBox: "0 -1 92 36", "aria-hidden": "true" }); for (const [k, b] of Object.entries(t.blocks)) if (b.on) g.append(s("rect", { x: f1(b.x), y: f1(b.y), width: f1(Math.max(.8, b.w)), height: f1(Math.max(.6, b.h)), class: `v-${side(k.split("|")[0], v)}` })); g.append(s("path", { d: `M0 ${f1(t.level)}H92`, class: "v-line" })); return g; };
    const one = (id, name) => h("button", { type: "button", id: `v-${id}`, "aria-pressed": String(v.view === id), onclick: () => state.set({ view: id }) }, F.phone ? null : id === "change" && !v.was ? s("svg", { width: 92, height: 36, "aria-hidden": "true" }, s("path", { d: "M0 9H92", class: "v-line" })) : mini(id === "change"), h("span", {}, name)), had = document.activeElement?.id;
    $("views").replaceChildren(one("share", `Against ${BASES[v.by].short}`), one("change", `Change since ${was(v) || start}`)); if (had?.startsWith("v-")) $(had)?.focus({ preventScroll: true });
  }
  function total(v) {
    const box = $("total"); box.hidden = v.view !== "change" || !F.phone || v.kind !== "all"; if (box.hidden) { box.replaceChildren(); return; } const all = (k, y) => sum(ORDER.map((c) => D.job(c, k, y)));
    const d = all("62", v.year) - all("62", was(v)), rest = all("10", v.year) - all("10", was(v)) - d;
    box.replaceChildren(h("span", {}, "All nine counties"), h("b", { id: "sum" }, plus(d)), h("span", {}, "health and social care jobs"), h("b", { id: "rest" }, plus(rest)), h("span", {}, "all other private jobs")); Object.assign(box.style, { left: `${F.mar}px`, top: `${F.y1 + 58}px` });
  }

  /* ---------- everything, once ---------- */
  let size = "";
  function draw(changed) {
    const v = V(), W = stage.clientWidth, H = innerHeight; if (W < 240) return; const phone = W < 700; stage.dataset.view = v.view; stage.dataset.size = phone ? "phone" : W < 1000 ? "tight" : "wide"; stage.style.setProperty("--m", `${phone ? 16 : W >= 1240 ? Math.round(W * .05) : 28}px`);
    F = frame(W, H, 0); head(v); acts?.changed(!isPlain()); const ok = can(v); land.toggleAttribute("hidden", !ok); $("base").hidden = $("heldkey").hidden = $("key").hidden = !ok; if (phone) { $("views").style.top = `${$("head").offsetTop + $("head").offsetHeight + 8}px`; $("key").style.top = `${$("head").offsetTop + $("head").offsetHeight + 52}px`; } else $("views").style.top = ""; $("gone").hidden = ok; views(v);
    if (!ok) { cancelAnimationFrame(frameId); $("total").hidden = true; const near = last; $("gone").replaceChildren(unavailable({ what: "Change in jobs", when: `before ${v.year}`, word: "not held here", near, go: () => state.set({ year: near === last ? "" : near }) })); T = null; cur = null; pairOnly(v); stage.style.height = `${Math.max(H, 600)}px`; return; }
    if (!phone) $("pair").style.top = ""; pair(v); const top = phone ? $("key").offsetTop + $("key").offsetHeight : Math.max($("pair").offsetTop + $("pair").offsetHeight + 14, 200); F = frame(W, H, top, v.view === "change"); T = layout(D, v, F, (c) => Math.max(wide(COUNTIES[c], 13, 600), 40));
    let tall = F.h; if (phone) { tall = F.y1 + (v.view === "change" ? 194 : 92) + $("pair").offsetHeight + 64; $("pair").style.top = `${F.y1 + (v.view === "change" ? 194 : 92)}px`; } stage.style.height = `${tall}px`; land.setAttribute("viewBox", `0 0 ${W} ${tall}`); land.setAttribute("width", W); land.setAttribute("height", tall); land.setAttribute("aria-label", `${KINDS[v.kind].name}, nine counties west to east, ${v.view === "change" ? span(v).join(" to ") : v.year}`); land.dataset.phone = phone ? 1 : "";
    dress(v); const now = `${W}|${H}`; go(size !== now); size = now; total(v); fill(v);
  }
  /** No earlier year: the two counties stay chosen, with the figures of the year that is held. */
  function pairOnly(v) { pair({ ...v, view: "share" }); const p = F.phone; $("key").hidden = true; $("pair").style.top = p ? `${$("views").offsetTop + 210}px` : ""; $("gone").style.top = p ? `${$("views").offsetTop + 56}px` : `${$("pair").offsetTop + $("pair").offsetHeight + 60}px`; }
  const isPlain = () => { const { list: _, row: _r, ...a } = state.value; return JSON.stringify(a) === JSON.stringify({ county: "42101", with: "42091", kind: "all", by: "output", year: "", from: "", view: "share" }); };

  /* ---------- list, source, download ---------- */
  const label = (k) => (k === "62" ? "All four kinds" : k === "10" ? "All private jobs" : KINDS[k].head), BLS = "https://www.bls.gov/cew/", GDP = "https://www.bea.gov/data/gdp/gdp-county-metro-and-other-areas", INC = "https://www.bea.gov/data/income-saving/personal-income-county-metro-and-other-areas";
  const countyColumns = () => { const all = countyFields(); return V().view === "change" ? [all[0], ...all.filter((c) => c.id === "d" || c.id === "p"), ...all.slice(1).filter((c) => c.id !== "d" && c.id !== "p")] : all; };
  const countyFields = () => { const v = V(), K = KINDS[v.kind], B = BASES[v.by], ch = !!v.was;
    return [{ id: "name", head: "County", value: (r) => `${COUNTIES[r.c]}, ${ST(r.c)}` },
      { id: "share", head: "Share of jobs", unit: "%", decimals: 1, value: (r) => r.share ?? WITHHELD, means: `share of the counties’ ${K.of}, ${v.year}; counties with a withheld count are in neither total` },
      { id: "of", head: `Share of ${B.short}`, unit: "%", decimals: 1, value: (r) => r.of ?? gap("na", "not compared"), means: `share of the same counties’ ${B.of}, ${v.year}` },
      { id: "over", head: `From an even share, ${v.year}`, unit: "jobs", decimals: 0, value: (r) => r.over ?? WITHHELD, means: `jobs above or below what the county would have if ${K.of} were spread as ${B.of} is` },
      { id: "n", head: `Jobs, ${v.year}`, unit: "jobs", decimals: 0, value: (r) => r.n ?? WITHHELD, means: `annual average private ${K.of}` },
      ...(ch ? [{ id: "over0", head: `From an even share, ${was(v)}`, unit: "jobs", decimals: 0, value: (r) => r.over0 ?? WITHHELD, means: `the same in ${was(v)}` }] : []),
      { id: "rate", head: "Jobs", unit: B.unit, decimals: 2, value: (r) => r.rate ?? WITHHELD },
      ...(ch ? [{ id: "d", head: `Added since ${was(v)}`, unit: "jobs", decimals: 0, value: (r) => r.x?.d ?? WITHHELD }, { id: "p", head: `Change since ${was(v)}`, unit: "%", decimals: 1, value: (r) => r.x?.p ?? WITHHELD }] : []),
      { id: "m", head: `${B.head}, ${v.year}`, unit: B.money ? "$B" : B.name === "residents" ? "people" : "jobs", decimals: B.money ? 1 : 0, value: (r) => r.m }]; };
  const recordColumns = [{ id: "name", head: "County", value: (r) => `${COUNTIES[r.c]}, ${ST(r.c)}` }, { id: "kind", head: "Private jobs", value: (r) => label(r.k), get width() { return innerWidth < 700 ? 90 : 118; }, always: true }, { id: "y", head: "Year", value: (r) => +r.y, show: (x) => String(x), always: true }, { id: "v", head: "Annual average", unit: "jobs", decimals: 0, value: (r) => r.v ?? WITHHELD, always: true }, { id: "n", head: "Workplaces", unit: "establishments", decimals: 0, value: (r) => r.n ?? null }, { id: "pay", head: "Average pay", unit: "$", of: "per job a year", decimals: 0, value: (r) => r.pay ?? WITHHELD }];
  const records = D.jobs.filter((r) => D.years.includes(r.y)).map((r) => ({ ...r, rid: r.id, id: `${r.c}|${r.k}|${r.y}` }));
  let sorted = "share";
  function fill(v) {
    const ch = !!v.was, A = D.against(v.kind, v.by, v.year); const turned = v.view !== sorted; sorted = v.view; tables.counties.set({ ...(turned ? { sort: [v.view === "change" && ch ? "d" : "share", "down"] } : {}), columns: countyColumns(), rows: ORDER.map((c) => ({ id: c, ...A.at[c], over0: ch ? D.against(v.kind, v.by, was(v)).at[c].over : null, x: ch ? D.change(v.kind, c, v.year, was(v)) : null })), chosen: v.list === "counties" && v.row || null });
  }
  tables = {
    counties: list({ name: "Counties", things: ["county", "counties"], columns: countyColumns(), sort: ["share", "down"], needs: 720, onchoose: (id) => state.set({ row: id ?? "" }, { replace: true }), where: (id) => hits[id], onpoint: (c) => point(c),
      record: (r) => { const v = V(), g = D.E.get(`output|${r.c}|${v.year}`), i = D.E.get(`income|${r.c}|${v.year}`); return { ids: [["County code", r.c]], facts: PARTS.map((p) => [`${KINDS[p].head}, ${v.year}`, D.job(r.c, p, v.year) ?? WITHHELD, "jobs", 0]), links: [["Jobs, original file", D.J.get(`${r.c}|62|${v.year}`).url], [`GDP, ${g.id}`, GDP], [`Income and residents, ${i.id}`, INC]], more: h("button", { type: "button", class: "ev-act", onclick: () => open1(r.c, "62", v.year) }, "Every job record") }; } }),
    records: list({ name: "Job records", things: ["record", "records"], columns: recordColumns, sort: ["v", "down"], needs: 720, onchoose: (id) => state.set({ row: id ?? "" }, { replace: true }), where: (id) => hits[id.split("|")[0]], onpoint: (id) => point(id ? id.split("|")[0] : null), search: (r) => `${r.y} ${r.k}`,
      record: (r) => ({ ids: [["Record", r.rid]], facts: [["Industry code", r.k === "10" ? "10, total" : `NAICS ${r.k}`], ["File last changed", fmt.date(r.up)]], links: [["Original file", r.url]] }) }),
  };
  tables.records.set({ rows: records });
  for (const [k, t] of Object.entries(tables)) t.onopen = (is) => { if (syncing) return; const now = state.value.list; if (is) { if (now !== k) state.set({ list: k, row: "" }, { replace: true }); } else { t.choose(null); if (now === k) state.set({ list: "", row: "" }, { replace: true }); } };
  /** The list follows the address: on opening the page, on Back, and when a figure is pressed. */
  let syncing = false;
  function sync() {
    const { list: k, row } = state.value; syncing = true; for (const [n, t] of Object.entries(tables)) if (n !== k && t.isOpen) { t.close(); t.choose(null); }
    if (k) { const t = tables[k]; if (k === "records" && row) t.set({ search: COUNTIES[row.split("|")[0]] }); t.choose(row || null); if (!t.isOpen) t.open(acts.list, { quiet: true }); } syncing = false;
  }
  const cite = (v) => {
    const K = KINDS[v.kind], B = BASES[v.by], a = v.county, b = v.with, A = D.against(v.kind, v.by, v.year), n = A.has.length === 9 ? "nine" : "eight", names = (c) => `${COUNTIES[c]} County, ${ST(c)}`;
    if (!can(v)) return "No earlier year is held to compare with."; const file = (y) => `${y} file of ${fmt.date(D.J.get(`42101|62|${y}`).up)}`, pub = `U.S. Bureau of Labor Statistics, Quarterly Census of Employment and Wages, ${v.view === "change" ? `${file(was(v))}, ` : ""}${file(v.year)}`, bea = `U.S. Bureau of Economic Analysis, ${v.by === "output" ? "county GDP" : "county personal income and population"}, released ${fmt.date(D.E.get(`${v.by === "output" ? "output" : "income"}|42101|${v.year}`).rel)}`;
    if (v.view === "change") { const one = (c) => { const x = D.change(v.kind, c, v.year, was(v)); return x ? `${names(c)} went from ${n0(x.a)} to ${n0(x.b)} private ${K.of} (${plus(x.d)}, ${plus(x.p, 1)}%)` : `${names(c)}’s count is withheld`; }; return `From ${was(v)} to ${v.year}, ${one(a)}; ${one(b)}. Annual averages by workplace, government employers left out. ${pub}. Valley Desk Data Commons, ${SNAPSHOT}.`; }
    const one = (c) => { const x = A.at[c]; return x.n == null ? `the count for ${names(c)} is withheld` : `${names(c)} had ${pc(x.of)} of ${B.of} and ${pc(x.share)} of private ${K.of} (${many(x.n, "job")}, ${rateText(x.rate)} ${B.unit}), ${x.over === 0 ? "an even share" : `${n0(Math.abs(x.over))} ${x.over > 0 ? "more" : "fewer"} jobs than an even share`}`; };
    return `In ${v.year}, among ${n} Philadelphia-area counties, ${one(a)}; ${one(b)}. An even share is the jobs a county would have if they were spread as ${B.of} is${B.money ? ", in current dollars" : ""}. Jobs are annual averages by workplace, government employers left out${n === "eight" ? "; Gloucester County’s count is withheld and in no total" : ""}. ${pub}${v.by === "jobs" ? "" : `; ${bea}`}. Valley Desk Data Commons, ${SNAPSHOT}.`;
  };
  const source = () => { const v = V(), rel = D.E.get(`output|42101|${v.year}`).rel, up = (v.view === "change" ? span(v) : [v.year]).map((y) => `${y} file of ${fmt.date(D.J.get(`42101|62|${y}`).up)}`).join(", ");
    return { cite: cite(v), from: [[link("Quarterly Census of Employment and Wages", BLS), `, Bureau of Labor Statistics, ${up}`], [link("County GDP", GDP), " and ", link("personal income", INC), `, Bureau of Economic Analysis, released ${fmt.date(rel)}, current dollars`]],
      counted: ["Jobs, not people, at private employers, where the work is. Government hospitals and clinics are left out of the jobs; their output is in the county’s GDP.", "Social assistance takes in child day care and services for older and disabled people.", v.view === "change" ? "Width is jobs in the first year, height the percent change, area the jobs added or lost." : `Even share: a county’s part of the jobs if they were spread as ${BASES[v.by].of} is.`],
      marks: [{ mark: swatch(`url(#${mixId("o", ["622", "623"])})`), text: `Gloucester withholds ${together(D.held("34015", v.view === "change" ? span(v) : [v.year]))} apart. Together they are the published total less the kinds that are published.` }, { mark: swatch("url(#hatch)"), text: "Withheld: the count lies somewhere in the hatched part." }] }; };
  const swatch = (fill) => s("svg", { width: 16, height: 16, viewBox: "0 0 16 16" }, s("rect", { x: .5, y: .5, width: 15, height: 15, style: `fill:${fill}` }));
  const save = () => { const v = V(), rec = v.list === "records", t = rec ? tables.records : tables.counties; download({ file: rec ? "health-job-records-nine-counties" : `${KINDS[v.kind].name.toLowerCase().replaceAll(" ", "-")}-by-county-${v.view === "change" ? `${was(v)}-to-` : ""}${v.year}`, what: rec ? "Private health and social care job records" : v.view === "change" ? `${KINDS[v.kind].name}, change from ${was(v)} to ${v.year}` : `${KINDS[v.kind].name} against ${BASES[v.by].of}`, choices: rec ? {} : { Counties: `${COUNTIES[v.county]} and ${COUNTIES[v.with]} chosen, all nine in the file`, Kind: KINDS[v.kind].name, "Set against": BASES[v.by].head, Drawing: v.view === "change" ? `Change since ${was(v)}` : `Against ${BASES[v.by].of}` }, shown: t.says, dates: rec ? `${start} to ${last}` : v.view === "change" ? `${was(v)} to ${v.year}` : v.year,
    definitions: ["Jobs are annual averages at private employers, counted by workplace. Social assistance takes in child day care.", "The Bureau of Labor Statistics withholds two or three kinds for Gloucester County in every year, not always the same ones; the county is left out of both totals where its count is withheld."], source: [`U.S. Bureau of Labor Statistics, Quarterly Census of Employment and Wages, ${rec ? `files for ${start} to ${last}, each with its own date in the list` : span(v).map((y) => `${y} file of ${fmt.date(D.J.get(`42101|62|${y}`).up)}`).join(", ")}${rec ? "" : `; U.S. Bureau of Economic Analysis, county GDP in current dollars and personal income, released ${fmt.date(D.E.get(`output|42101|${v.year}`).rel)}`}`, BLS], columns: rec ? recordColumns : countyColumns(), rows: t.rows }); };
  acts = corner({ reset: () => state.reset(), source, download: save, list: [tables.counties, tables.records] }); stage.append(acts.el);

  state.subscribe((v, changed) => { if (changed?.every((k) => k === "list" || k === "row")) return; pointed = null; draw(changed); if (!changed) sync(); });
  let wait = 0; new ResizeObserver(() => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { if (size && size !== `${stage.clientWidth}|${innerHeight}`) draw(); }); }).observe(stage); addEventListener("resize", () => { if (size !== `${stage.clientWidth}|${innerHeight}`) draw(); });
  await new Promise((r) => requestAnimationFrame(r)); if (!size) draw(); sync(); ready();
} catch (e) { fail(e); }
