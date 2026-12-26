import { q, createState, h, s, COUNTIES, announce, ready, fail } from "../shared/page.js";
import * as names from "../shared/names.js";
import { corner, openSheet, closeSheet, find, link, links, mend } from "../shared/corner.js";
import { list, download, gap, figure, SNAPSHOT } from "../shared/evidence.js";
import { rings, regions, pack, settle, spot, pile, label, lines, wide } from "./pack.js";

const $ = (x) => document.querySelector(x), main = $("#page"), art = $("#art"), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const and = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`), still = matchMedia("(prefers-reduced-motion: reduce)");
const KINDS = { general: ["acute care hospitals", ["acute"], "with eye, orthopaedic, heart and addiction hospitals"], all: ["hospitals of every kind", null], psychiatric: ["psychiatric hospitals", ["psychiatric"]], rehabilitation: ["rehabilitation hospitals", ["rehabilitation"]], other: ["children’s, cancer and long-term hospitals", ["childrens", "cancer", "long_term"]] };
const TYPE = { acute: "Acute care", psychiatric: "Psychiatric", rehabilitation: "Rehabilitation", childrens: "Children’s", cancer: "Cancer", long_term: "Long-term care" };
const SPANS = { "2022-2024": [2022, 2024], "2022-2023": [2022, 2023], "2023-2024": [2023, 2024] };
const M = [
  { id: "patients", name: "Inpatients", say: "inpatients", rest: () => "discharged per 365 days", axis: () => "change in discharges per 365 days", tick: "%", cap: 42 },
  { id: "margin", name: "Patient-care margin", say: "patient-care margin", rest: () => "before other income", axis: () => "change in points, before other income", tick: "", cap: 32 },
  { id: "share", name: "Share", say: "share of patient revenue", rest: (n) => `of patient revenue\nat ${n} hospitals of every kind`, axis: (n) => `change in points, ${n} hospitals of every kind`, tick: "", cap: 1.5 },
];

/* ---------- figures: one rule for the drawing, the table and the list ---------- */
const num = (v, d) => Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }), plain = (v, d) => (+v.toFixed(d) < 0 ? `−${num(v, d)}` : num(v, d)), signed = (v, d) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(v, d)}`;
/** Decimals for two figures and their change, so that the change follows from the figures shown and is never a zero that is not one. */
const places = (a, b, least) => { const shown = (d) => +(b.toFixed(d) - a.toFixed(d)).toFixed(d), fair = (d) => shown(d) !== 0 || a === b; for (const d of [least, least + 1]) if (shown(d) === +(b - a).toFixed(d) && fair(d)) return [d, shown(d)]; for (let d = least + 1; d < 6; d++) if (fair(d)) return [d, shown(d)]; return [6, shown(6)]; };
/** The same decimals for every hospital, one more only where a change would read as none. */
const evenly = (a, b, d) => { const shown = (n) => +(b.toFixed(n) - a.toFixed(n)).toFixed(n); while (d < 6 && !shown(d) && a !== b) d++; return [d, shown(d)]; };
const curly = (t) => t.replaceAll("'", "’"), month = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }), day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const span = (r) => `${month(r.from)}–${month(r.to)}`;

try {
  const [raw, sources] = await Promise.all([q("reports"), q("sources"), document.fonts.load('600 13px "IBM Plex Sans"'), document.fonts.load('400 13px "IBM Plex Sans"')]), H = new Map();
  for (const r of raw) {
    if (!H.has(r.id)) { const e = names.entity(names.find(r.id)); H.set(r.id, { id: r.id, ccn: r.ccn, type: r.type, place: COUNTIES[r.county], full: e ? curly(names.plain(e.id)) : r.id, short: e ? curly(names.short(e.id)) : r.id, closed: e?.state?.is === "closed" ? e.state.on : null, former: e ? names.former(e.id) : [], y: {} }); }
    const [from, to] = r.period.split("/"); H.get(r.id).y[r.year] = { from, to, days: Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1, revenue: r.revenue, expense: r.expense, raw: r.discharges, report: r.report, url: r.url };
  }

  /* ---------- what each hospital did between two reports ---------- */
  const memo = new Map();
  function compare(key) {
    if (memo.has(key)) return memo.get(key);
    const [a, b] = SPANS[key], all = [];
    for (const x of H.values()) {
      const A = x.y[a], B = x.y[b], r = { id: x.id, x, A, B, why: null }; all.push(r);
      const gone = [[a, A], [b, B]].find(([, t]) => !t), blank = [[a, A], [b, B]].find(([, t]) => t && !t.revenue), odd = [[a, A], [b, B]].find(([, t]) => t && (t.days < 350 || t.days > 380));
      if (gone) r.why = `no report for ${gone[0]}`; else if (blank) r.why = `no patient revenue in the ${blank[0]} report`; else if (odd) r.why = `the ${odd[0]} report covers ${odd[1].days} days`;
      else if (Math.max(A.revenue, B.revenue) > 3 * Math.min(A.revenue, B.revenue)) r.why = `revenue in doubt: ${figure(A.revenue, "$M")}, then ${figure(B.revenue, "$M")}`;
      else if (!A.raw || !B.raw) r.why = "no discharges reported";
    }
    const ok = all.filter((r) => !r.why), sum = (k) => ok.reduce((n, r) => n + r[k].revenue, 0), TA = sum("A"), TB = sum("B");
    for (const r of ok) {
      const f = (t, T) => ({ patients: t.raw / t.days * 365, margin: 100 * (t.revenue - t.expense) / t.revenue, share: 100 * t.revenue / T }); r.a = f(r.A, TA); r.b = f(r.B, TB);
      r.d = { patients: 100 * (r.b.patients / r.a.patients - 1), margin: r.b.margin - r.a.margin, share: r.b.share - r.a.share };
      r.up = M.map((m) => r.d[m.id] > 0); r.n = r.up.filter(Boolean).length; r.key = r.up.map(Number).join("");
      r.near = [Math.abs(r.d.patients) < 1, Math.abs(r.d.margin) < 1, Math.abs(r.b.share / r.a.share - 1) < .01];
      const [dm, cm] = places(r.a.margin, r.b.margin, 1), [ds, cs] = evenly(r.a.share, r.b.share, 3), dp = Math.abs(r.d.patients) < .05 && r.d.patients ? 2 : 1;
      r.dec = dm; r.t = { patients: signed(r.d.patients, dp), margin: signed(cm, dm), share: signed(cs, ds) };
      r.from = { patients: num(r.a.patients, 0), margin: `${plain(r.a.margin, dm)}%`, share: `${num(r.a.share, ds)}%` }; r.to = { patients: num(r.b.patients, 0), margin: `${plain(r.b.margin, dm)}%`, share: `${num(r.b.share, ds)}%` };
    }
    const got = { key, a, b, all, ok, TA, TB, by: new Map(all.map((r) => [r.id, r])) }; memo.set(key, got); return got;
  }
  /** One hospital's figures as the pair shows them: both margins with the same decimals. */
  const beside = (r, m) => { const d = Math.max(...[m.me, m.other].filter((x) => x && !x.why).map((x) => x.dec)); if (r.why || d === r.dec) return r; const a = +r.a.margin.toFixed(d), b = +r.b.margin.toFixed(d); return { ...r, t: { ...r.t, margin: signed(+(b - a).toFixed(d), d) }, from: { ...r.from, margin: `${plain(a, d)}%` }, to: { ...r.to, margin: `${plain(b, d)}%` } }; };
  const UNIT = { patients: "%", margin: " points", share: " points" };

  const state = createState({ hospital: "facility:390222", with: "facility:390180", years: "2022-2024", kind: "general", view: "", show: "", list: false });
  mend(state, (v) => ({ hospital: H.has(v.hospital) ? v.hospital : "facility:390222", with: v.with && (!H.has(v.with) || v.with === v.hospital) ? "" : v.with, years: SPANS[v.years] ? v.years : "2022-2024", kind: KINDS[v.kind] ? v.kind : "general", view: M.some((m) => m.id === v.view) ? v.view : "", show: /^([01]{3}|out|all|(patients|margin|share)[01])$/.test(v.show) ? v.show : "" }));
  let last, G, pointed = null, touched = null;
  function model(v = state.value) {
    const c = compare(v.years), kinds = KINDS[v.kind][1], fits = (r) => !kinds || kinds.includes(r.x.type), set = c.ok.filter(fits), out = c.all.filter((r) => r.why && fits(r)), me = c.by.get(v.hospital), other = c.by.get(v.with) ?? null;
    const extra = [me, other].filter((r) => r && !set.includes(r) && !out.includes(r));
    return { v, c, set, out: [...out, ...extra.filter((r) => r.why)], extra, aside: extra.filter((r) => !r.why), drawn: [...set, ...extra.filter((r) => !r.why)], ins: new Set(set.map((r) => r.id)), counted: out.length, me, other, line: M.findIndex((m) => m.id === v.view) };
  }
  const picks = { out: (m) => m.out.filter((r) => KINDS[m.v.kind][1]?.includes(r.x.type) ?? true), all: (m) => m.set };
  const chosenBy = (m, k) => (!k ? null : picks[k] ? picks[k](m) : /^[01]{3}$/.test(k) ? m.set.filter((r) => r.key === k) : m.set.filter((r) => (r.d[k.slice(0, -1)] > 0) === (k.at(-1) === "1")));
  /** "inpatients and patient-care margin, not share of patient revenue" */
  const gains = (k) => { const yes = M.filter((_, i) => k[i] === "1").map((m) => m.say), no = M.filter((_, i) => k[i] === "0").map((m) => m.say); return !yes.length ? "gained none of the three" : `gained ${and(yes)}${no.length ? `, not ${no.join(" or ")}` : ""}`; };
  const told = (k, brief) => (k === "out" ? "cannot be compared" : brief && k === "111" ? "gained all three" : k === "out" ? "cannot be compared" : /^[01]{3}$/.test(k) ? gains(k) : `${k.at(-1) === "1" ? "gained" : "did not gain"} ${M.find((m) => k.startsWith(m.id))?.say}`);

  /* ---------- small parts ---------- */
  const word = (id, text, run, label, cls = "") => h("button", { type: "button", class: `k-word ${cls}`, id, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": label ?? null, onclick: run }, text);
  const act = (n, k, label) => (n ? h("button", { type: "button", class: "ev-act", "data-key": `n-${k}`, "aria-label": label, onclick: () => state.set({ show: k, list: true }) }, String(n)) : h("b", {}, "0"));
  const pick = (on, text, aside, run, cls = "") => h("button", { type: "button", class: `k-row two ${cls}`, "aria-pressed": on === null ? null : String(on), onclick: () => { closeSheet(true); if (!on) run(); } }, h("span", {}, text), aside ? h("span", { class: "aside" }, aside) : null);
  function choose(id) { const v = state.value; if (id === v.hospital) return; touched = id; state.set(id === v.with ? { hospital: id, with: v.hospital } : { hospital: id }); }

  $("#years").onclick = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "Years compared" }, Object.entries(SPANS).map(([k, [a, b]]) => { const m = model({ ...state.value, years: k }); return pick(k === state.value.years, `${a} to ${b}`, `${m.set.filter((r) => r.n === 3).length} of ${m.set.length} gained all three`, () => state.set({ years: k, show: "" })); })));
  const kinds = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "Kind of hospital" }, Object.entries(KINDS).map(([k, [t, , with_]]) => pick(k === state.value.kind, [t[0].toUpperCase() + t.slice(1), with_ ? h("small", { class: "with" }, with_) : null], `${model({ ...state.value, kind: k }).set.length} compared`, () => state.set({ kind: k, show: "" })))));
  const standing = (r) => (r.why ? "not comparable" : ["gained none", "gained 1 of 3", "gained 2 of 3", "gained all 3"][r.n]);
  const hospitalsIn = (key) => (e) => {
    const m = last, by = e.currentTarget, rows = h("div", {}), ids = [...m.c.all].sort((a, b) => a.x.full.localeCompare(b.x.full)).map((r) => r.id);
    const fill = (t = "") => rows.replaceChildren(...(key === "with" && m.other && !t ? [pick(null, "No second hospital", "", () => state.set({ with: "" }), "k-act")] : []), ...names.matches(t, ids, { words: (id) => [H.get(id).place] }).filter((r) => key !== "with" || r.id !== m.v.hospital).map((r) => { const x = H.get(r.id), as = r.by && r.how === "former" ? `, formerly ${r.by.replaceAll("'", "’")}` : ""; return pick(m.v[key] === x.id, `${x.full}${as}`, standing(m.c.by.get(x.id)), () => (key === "hospital" ? choose(x.id) : ((touched = x.id), state.set({ with: x.id })))); }));
    const f = find({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: (ev) => fill(ev.target.value) }); fill(); openSheet(by, h("div", { role: "dialog", "aria-label": "Hospitals", class: "long" }, f.el, rows), { focus: f.input });
  };

  /* ---------- the words ---------- */
  const partOf = (m) => { const k = m.v.show; return k && k !== "all" && k !== "out" ? k : m.line >= 0 ? `${M[m.line].id}1` : "111"; };
  let heard; const tell = (m) => {
    const { a, b } = m.c, all = m.set.length;
    $("#years").textContent = `${a} to ${b}`; document.title = `Hospital gains, ${a} to ${b}`;
    $("#when").replaceChildren(all ? act(all, "all", `${all}, list them`) : h("b", {}, "0"), " ", word("kind", KINDS[m.v.kind][0], kinds), ` in nine counties. `, act(chosenBy(m, "111").length, "111", "List hospitals that gained on all three measures"), ` gained on all three. Revenue shares use ${m.c.ok.length} hospitals of all kinds.`);
    const n = chosenBy(m, partOf(m)).length, says = `${n} of ${all} ${KINDS[m.v.kind][0]} ${told(partOf(m))}. ${[m.me, m.other].filter(Boolean).map(facts).join(". ")}`; if (heard !== undefined && heard !== says) announce(says); heard = says;
  };
  /** The sentence to cite, from what is chosen: the count, who they are, the two hospitals with their dates, and what is left out. */
  function cite(m) {
    const { a, b } = m.c, all = m.set.length, part = partOf(m), some = [...chosenBy(m, part)].sort((x, y) => y.b.share - x.b.share), kind = KINDS[m.v.kind][0], full = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), dates = (r) => [r.A, r.B].filter(Boolean).map((t) => `${full(t.from)} to ${full(t.to)}`).join(" and ");
    const one = (r0) => { const r = beside(r0, m), x = r.x; return `${x.full} (${[dates(r), x.closed && `closed ${day(x.closed)}`].filter(Boolean).join("; ")}): ${r.why ? `not comparable, ${r.why}` : `inpatients per 365 days ${r.t.patients}%, ${r.from.patients} to ${r.to.patients}; patient-care margin ${r.t.margin} points, ${r.from.margin} to ${r.to.margin}; share of patient revenue ${r.t.share} points, ${r.from.share} to ${r.to.share}`}.`; };
    return [all ? `In nine counties around Philadelphia, ${some.length} of ${all} ${kind} ${told(part)} between Medicare cost reports for fiscal years starting in ${a} and in ${b}${some.length && some.length <= 16 ? `: ${and(some.map((r) => r.x.short))}` : ""}.` : `No ${kind} in nine counties around Philadelphia can be compared between Medicare cost reports for ${a} and ${b}.`,
      m.counted ? `${m.counted} more cannot be compared.` : "", ...[m.me, m.other].filter(Boolean).map(one), `Patient-care margin is patient revenue less all operating expenses, before other income. Share is of patient revenue at ${m.c.ok.length} hospitals of every kind with comparable reports.`, `Source: Centers for Medicare & Medicaid Services, Hospital Provider Cost Report.`].filter(Boolean).join(" ");
  }
  const WHAT = [["Inpatients", "discharged per 365 days"], ["Patient-care margin", "% of patient revenue"], ["Share of patient revenue", ""]];
  function table(m) {
    const both = [m.me, m.other], cls = ["me", "other"];
    const row = (f) => h("tr", {}, both.map((r, i) => h("td", { class: "small" }, r ? f(r) : null)));
    const head = [h("tr", {}, both.map((r, i) => h("th", { scope: "col", class: cls[i] }, word(i ? "with" : "hospital", r ? r.x.short : "Add a second", hospitalsIn(i ? "with" : "hospital"), r ? `${r.x.full}. Change the hospital` : "Add a second hospital")))), row((r) => `${r.x.place} County${r.x.closed ? `, closed ${day(r.x.closed)}` : ""}${m.extra.includes(r) ? `. ${TYPE[r.x.type]}, not counted` : ""}`), row((r) => [r.A ? span(r.A) : `no ${m.c.a} report`, h("br"), r.B ? span(r.B) : `no ${m.c.b} report`])];
    const held = { patients: (t) => (t?.raw ? num(t.raw / t.days * 365, 0) : null), margin: (t) => (t?.revenue ? `${plain(100 * (t.revenue - t.expense) / t.revenue, 1)}%` : null), share: () => null }; // what a report does hold when the two cannot be compared
    const cell = (r, k) => {
      if (!r) return h("td", {}); if (!r.why) return h("td", { "data-cell": k.id }, h("b", {}, beside(r, m).t[k.id], h("span", { class: "un" }, UNIT[k.id])), h("span", {}, `${beside(r, m).from[k.id]} to ${beside(r, m).to[k.id]}`));
      const two = [[m.c.a, r.A], [m.c.b, r.B]].map(([y, t]) => [y, held[k.id](t)]).filter(([, v]) => v).map(([y, v]) => `${v} in ${y}`); return h("td", { "data-cell": k.id }, h("b", { class: "gone" }, "Not comparable"), h("span", {}, k.id === "patients" ? r.why : k.id === "share" ? "" : two.join(", ")));
    };
    $("#pair").replaceChildren(h("table", {}, h("thead", {}, head), M.map((k, i) => h("tbody", {}, h("tr", { class: "what" }, h("th", { colspan: 2, scope: "rowgroup" }, WHAT[i][0], WHAT[i][1] ? h("span", {}, `, ${WHAT[i][1]}`) : null)), h("tr", {}, cell(m.me, k), cell(m.other, k))))));
  }
  /** On a phone the drawing has no room for every name: those that gained all three stand under it, each a way to choose it. */
  function winners(m) {
    const all = chosenBy(m, "111").sort((a, b) => b.b.share - a.b.share), e = $("#who"), show = G.stack && m.line < 0 && !m.v.show && all.length && all.length < 17 && all.some((r) => !G.names.has(r.id)); e.hidden = !show;
    e.replaceChildren(...(show ? [h("h2", {}, "Gained all 3"), h("ul", {}, all.map((r) => h("li", {}, h("button", { type: "button", class: r === m.me ? "me" : r === m.other ? "other" : "", "data-key": `w-${r.id}`, "aria-pressed": String(r === m.me), onclick: () => choose(r.id) }, r.x.short))))] : []));
  }
  const mini = (k, size = 16) => s("svg", { width: size, height: size, viewBox: "0 0 16 16", "aria-hidden": "true" }, [[5.6, 5.7], [10.4, 5.7], [8, 10.2]].map(([x, y], i) => s("circle", { cx: x, cy: y, r: 4.3, style: { fill: k?.[i] === "1" ? "var(--viz-1)" : "none", fillOpacity: .5, stroke: "currentColor", strokeWidth: 1 } })));
  function key(m) {
    const at = [5, 2, 1, .5].find((v) => G.k * Math.sqrt(v) < (G.low ? 10.5 : 15)) ?? .5, r = G.k * Math.sqrt(at), dot = (n) => s("svg", { width: 13, height: 13, viewBox: "-6.5 -6.5 13 13" }, s("g", { class: `disc n${n}` }, s("circle", { r: 5.5 })));
    $("#key").replaceChildren(h("li", {}, s("svg", { width: 2 * r + 2, height: 2 * r + 2, viewBox: `${-r - 1} ${-r - 1} ${2 * r + 2} ${2 * r + 2}` }, s("g", { class: "disc n2" }, s("circle", { r }))), `${at}% of patient revenue, ${m.c.b}`),
      h("li", { class: "blues" }, [["gained all 3", 3], ["2", 2], ["1", 1], ["none", 0]].map(([says, n]) => h("span", {}, dot(n), says))),
      ...(m.line < 0 ? [h("li", { class: "whole" }, s("svg", { width: 26, height: 20, viewBox: "0 0 26 20" }, s("path", { d: "M16 0A30 30 0 0 1 16 20", style: { fill: "none", stroke: "var(--viz-1)", strokeWidth: 2 } }), s("g", { class: "disc n2" }, s("circle", { cx: 12.9, cy: 10, r: 5.5 }))), "Touching a line: changed by under 1% or 1 point")] : []));
  }

  /* ---------- the drawing: layout ---------- */
  function frame(m) {
    const W = main.clientWidth, stack = W < 800, phone = W < 560, set = main.style, mar = stack ? (phone ? 20 : 40) : clamp(W * .055, 30, 88), col = stack ? W - 2 * mar : clamp(W * .27, 268, 348), low = !stack && (innerHeight < 780 || (col < 300 && innerHeight < 960));
    main.classList.toggle("stack", stack); main.classList.toggle("phone", phone); main.classList.toggle("low", low); set.setProperty("--m", `${mar}px`); set.setProperty("--col", `${col}px`);
    const top = low ? 20 : 40, left = stack ? 0 : mar + col + clamp(W * .045, 24, 72), w = stack ? W - 2 * mar : W - left - mar, hgt = stack ? Math.min(w * 1.12 + 40, 860) : Math.max(520, innerHeight - top - (low ? 58 : 74)), tight = w < 640; main.classList.toggle("tight", tight);
    const draw = $("#draw").style; if (!stack) { draw.left = `${left}px`; draw.top = `${top}px`; } else draw.left = draw.top = ""; draw.width = `${w}px`; draw.height = `${hgt}px`; art.setAttribute("width", w); art.setAttribute("height", hgt); art.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
    if (!stack) { $("main > header").style.top = `${top - 8}px`; } else { main.style.setProperty("--sink", "0px"); for (const e of ["main > header", "#who", "#pair", "#key"]) { $(e).style.top = $(e).style.left = $(e).style.width = ""; main.style.minHeight = ""; } }
    return { W: w, H: hgt, stack, phone, low, tight, top };
  }
  /** The words of the left column stand under each other; the key ends with the drawing. */
  function column(m) { if (G.stack) return; let y = $("main > header").offsetTop + $("main > header").offsetHeight + (G.low ? 18 : 44); for (const e of [$("#pair")]) { e.style.top = `${y}px`; y += e.offsetHeight + (G.low ? 10 : 22); } const k = $("#key"), at = (l, w, y_) => { k.style.left = l; k.style.width = w; k.style.top = `${y_}px`; }, x0 = $("#draw").offsetLeft, foot = G.top + (m.line < 0 ? G.base : G.H) + (G.low ? 8 : 12);
    let end = y - 8; if (m.line < 0 && G.side) at(`${x0 + G.side}px`, `${G.W - G.side}px`, G.top + 2); else { at(`${x0}px`, `${G.W - (m.line < 0 ? 0 : 190)}px`, foot); if (foot + k.offsetHeight > innerHeight - (G.low ? 8 : 60)) { at("", "", 0); const top = Math.max(y - 8, innerHeight - (G.low ? 20 : 26) - k.offsetHeight); k.style.top = `${top}px`; end = top + k.offsetHeight + 6; } }
    const tall = Math.max(innerHeight, end); main.style.minHeight = `${tall}px`; main.style.setProperty("--sink", `${tall - innerHeight}px`); }

  const across = (b, x, y, R) => { const far = Math.max(...[[0, 1], [2, 1], [0, 3], [2, 3]].map(([i, j]) => Math.hypot(b[i] - x, b[j] - y))), close = Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3])); return close < R + 2 && far > R - 2; };
  const ranked = (m) => { const v = (r) => (r === m.me ? 1e6 : r === m.other ? 1e5 : r.n === 3 && m.line < 0 ? 100 + r.b.share : r.b.share); return [...m.drawn].sort((a, b) => v(b) - v(a)); };
  const nice = (reach, px, least) => [.1, .2, .5, 1, 2, 5, 10, 20, 50].find((t) => t / reach * px >= least) ?? 50;
  /** The hospitals that cannot be compared, in rows from the right; one of another kind stands apart from them. */
  function squares(m) {
    const odd = m.extra.filter((r) => r.why), n = m.out.length - odd.length, per = Math.max(4, Math.floor((G.tight ? 170 : 190) / 24)), wide_ = Math.min(n, per), beside_ = !G.tight && n <= per, at = [], step = 24;
    for (let i = 0; i < n; i++) at.push([(wide_ - i % per) * step, Math.floor(i / per)]); const full = Math.ceil(n / per); odd.forEach((_, i) => at.push(beside_ ? [wide_ * step + (n ? 14 : 0) + (i + 1) * step, 0] : [(i + 1) * step, full]));
    return { at, bw: Math.max(0, ...at.map((p) => p[0])), rows: Math.max(0, ...at.map((p) => p[1] + 1)) };
  }
  const kept = new Map();
  const laid = new Map();
  function layout(m) { const id = [G.W, G.H, G.low, G.phone, m.v.kind, m.v.years, ...m.extra.map((r) => r.id)].join(); if (laid.size > 30) laid.clear(); if (!laid.has(id)) laid.set(id, arrange(m)); return { ...laid.get(id), ...G }; }
  function arrange(m) {
    const { W, H, tight, phone } = G, head = tight || G.low ? 50 : 30, grid = squares(m), { bw, rows } = grid, boxH = 24 + (m.out.length ? 26 + rows * 24 : 0), foot = phone ? 62 : tight ? 26 : 0;
    const geo = rings(W, H, { top: head, foot, spare: tight && !phone ? 0 : G.low ? 262 : Infinity, beside: tight && !phone ? .24 : 0 }), { R, c } = geo, all = regions(geo, W, H, 6), big = tight ? 22 : 38, mid = {};
    for (const k of ["111", "110", "101", "011", "100", "010", "001"]) mid[k] = all.get(k)?.mid ?? [W / 2, H / 2]; // the count of each region stands where the lines are farthest
    const n = Math.max(108, tight ? bw : Math.min(m.counted, 7) * 24 + 38), base = c[2][1] + R + foot, corner = [W - n, base - boxH, W, base], side = G.low && W - c[1][0] - R > 250 ? c[1][0] + R + 24 : null, none = [side ? side + 90 : W - R * .2, Math.min(c[2][1] + R * .12, corner[1] - R * .2)];
    const stops = [...Object.entries(mid).map(([k, [x, y]]) => { const e = k === "111" ? big * .62 : tight ? 11 : 14; return [x - e, y - e * .8, x + e, y + e * .8]; }), corner, [0, base - (tight ? 58 : 66), 184, base], [0, 0, 190, 52], [side ? c[1][0] + R - 190 : W - 190, 0, W, side ? 170 : 52], [0, base + 1, W, H + 400]];
    const plot = { l: 0, r: W, t: phone ? 66 : 86, b: H - 62 }, middle = (plot.t + 34 + plot.b) / 2; let k = R * .066, least = 3.2, spots, lines;
    for (let i = 0; i < 44; i++, k *= .94) { least = i < 18 ? 3.2 : 2.2;
      const things = m.drawn.map((r) => ({ id: r.id, r: Math.max(least, k * Math.sqrt(r.b.share)), up: r.up, near: r.near })).sort((a, b) => b.r - a.r); spots = pack(things.filter((t) => m.ins.has(t.id)), geo, W, H, { stops, none, most: R * .16 }); if (!spots) continue;
      lines = M.map((me) => {
        const v = m.drawn.map((r) => r.d[me.id]), lo = Math.max(Math.min(...v, 0), -me.cap), hi = Math.min(Math.max(...v, 0), me.cap), off = (x) => (x > me.cap ? 1 : x < -me.cap ? -1 : 0), strip = phone ? 62 : 124; let a = v.some((x) => off(x) < 0) ? strip : 4, b = W - (v.some((x) => off(x) > 0) ? strip : 4);
        const A = a, B = b, at = (x) => a + (x - lo) / (hi - lo || 1) * (b - a); for (let j = 0; j < 4; j++) { let l = 0, r = 0; for (const t of things) { const x = m.c.by.get(t.id).d[me.id]; if (off(x)) continue; l = Math.max(l, A + t.r + 2 - at(x)); r = Math.max(r, at(x) + t.r + 2 - B); } a += l; b -= r; }
        const placed = pile(things.map((t) => { const x = m.c.by.get(t.id).d[me.id], o = off(x); return { id: t.id, r: t.r, room: !!o, x: o > 0 ? W - strip / 2 + 2 : o < 0 ? strip / 2 - 2 : at(x) }; }), middle, plot.t + 34, plot.b - 6);
        return placed && { at, lo, hi, placed, off, cutL: A > 4 ? A - 2 : null, cutR: B < W - 4 ? B + 2 : null };
      }); if (lines.every(Boolean)) break; lines = null;
    }
    if (!lines) console.error("Hospital gains layout unavailable", W, H, state.value.kind, state.value.years);
    // each disc and its name find their places together, the same for every choice of hospital
    const small = tight || G.low, thing = (r) => ({ id: r.id, r: Math.max(least, k * Math.sqrt(r.b.share)), up: r.up, near: r.near, name: r.x.short, worth: r.n === 3 ? (phone ? 24 : 900) : !r.n ? (phone ? 30 + 30 * r.b.share : 320) : phone ? (r.b.share > 4 ? 30 : 0) : small ? 40 * r.b.share : 60 + 40 * r.b.share });
    const counts = Object.fromEntries(Object.entries(mid).map(([q, [x, y]]) => [q, [x, y, q === "111" ? big * .62 : tight ? 10 : 13, q === "111" ? big * .52 : tight ? 11 : 14]])), edges = stops.slice(7), id = [Math.round(W), Math.round(H), m.v.kind, m.v.years, rows, k].join(); let home = kept.get(id);
    if (!home) { // smaller discs, down to a little over half the width, where they let every hospital that gained all three be named
      const k0 = k, all = m.set.filter((r) => r.n === 3); let best = -1; for (const f of phone ? [1] : tight ? [.76] : [1, .74]) {
        k = k0 * f; const some = f === 1 ? spots : pack(m.set.map(thing).sort((a, b) => b.r - a.r), geo, W, H, { stops, none, most: R * .16 }); if (!some) continue;
        const got = settle(some, m.set.map(thing), geo, W, H, { stops: edges, counts, none, room: tight ? 5 : 9, hyphen: tight }), n = all.filter((r) => got.names.has(r.id)).length; if (n > best) { best = n; home = { ...got, k }; } if (n === all.length) break;
      }
      if (kept.size > 40) kept.clear(); kept.set(id, home);
    } k = home.k;
    if (m.aside.length) { const from = new Map(m.aside.map((r) => [r.id, r.key === "000" ? none : home.counts[r.key]])), more = settle(from, m.aside.map((r) => ({ ...thing(r), worth: 400, near: [false, false, false] })), geo, W, H, { stops: [...edges, ...Object.entries(home.counts).map(([q, [x, y]]) => [x - counts[q][2], y - counts[q][3], x + counts[q][2], y + counts[q][3]])], none, room: 4, fixed: home.done }), hit = m.aside.some((r) => { const [x, y] = more.spots.get(r.id), q = thing(r).r; return home.done.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + q + 2) || home.done.some((o) => o.box && Math.hypot(Math.max(o.box[0] - x, 0, x - o.box[2]), Math.max(o.box[1] - y, 0, y - o.box[3])) < q + 4) || Object.entries(home.counts).some(([v, [a, b]]) => Math.hypot(Math.max(Math.abs(a - x) - counts[v][2], 0), Math.max(Math.abs(b - y) - counts[v][3], 0)) < q + 2); });
      const every = hit ? pack(m.drawn.map(thing).sort((a, b) => b.r - a.r), geo, W, H, { stops, none, most: R * .16 }) : null; home = every ? settle(every, m.drawn.map(thing), geo, W, H, { stops: edges, counts, none, room: tight ? 5 : 9, hyphen: tight }) : { ...home, spots: new Map([...home.spots, ...more.spots]), names: new Map([...home.names, ...more.names]) }; }
    spots = home.spots;
    return { ...G, geo, mid: home.counts, names: home.names, side, grid, corner, base, plot, k, spots, lines, bw, rows, middle, r: new Map(m.drawn.map((r) => [r.id, Math.max(least, k * Math.sqrt(r.b.share))])) };
  }

  /* ---------- the drawing: marks ---------- */
  art.append(s("defs", {}, s("clipPath", { id: "hold" }, s("rect", { id: "holds" }))));
  const gR = s("g", { "clip-path": "url(#hold)" }), gA = s("g", { id: "axis" }), gD = s("g", { id: "discs" }), gN = s("g", { id: "nones" }), gT = s("g", { id: "tags", "aria-hidden": "true" }); art.append(gR, gA, gD, gN, gT);
  const ring = M.map(() => s("circle", { class: "ring" })); gR.append(...ring);
  const discs = new Map(), nones = new Map(), now = { ring: null, clip: null };
  const words = M.map((m) => { const b = h("button", { type: "button", class: "k-word", id: `view-${m.id}`, "aria-pressed": "false", onclick: () => state.set({ view: state.value.view === m.id ? "" : m.id, show: "" }) }, m.name), small = h("small", { "aria-hidden": "true" }), el = h("div", { class: "name" }, b, small); return { b, small, el }; });
  const back = h("button", { type: "button", id: "all", class: "ev-act", hidden: true, onclick: () => { state.set({ view: "", show: "" }); words[0].b.focus({ preventScroll: true, focusVisible: false }); } }, mini("000", 22), "All three"); $("#names").append(back, ...words.map((w) => w.el));
  const facts = (r) => (r.why ? `${r.x.full}, not comparable: ${r.why}` : `${r.x.full}: ${M.map((k) => `${k.say} ${r.t[k.id]}${UNIT[k.id]}`).join(", ")}`);
  function targets(m) {
    const { R, c } = G.geo, L = m.line, straight = 60000;
    const ringTo = M.map((_, i) => (i === L ? { ex: G.lines[i].at(0), ey: G.middle, k: 1 / straight, o: 1 } : { ex: c[i][0] - R, ey: c[i][1], k: 1 / R, o: L < 0 ? 1 : 0 })), clip = L < 0 ? [0, 0, G.W, G.H] : [0, G.plot.t + 22, G.W, G.plot.b - G.plot.t - 22];
    return { ring: ringTo, clip, disc: (id) => (L < 0 ? G.spots : G.lines[L].placed).get(id) };
  }
  const put = {
    ring: (i, v) => { const r = 1 / v.k, e = ring[i]; e.setAttribute("cx", v.ex + r); e.setAttribute("cy", v.ey); e.setAttribute("r", r); e.style.opacity = v.o; e.style.display = v.o < .005 ? "none" : ""; },
    clip: (v) => { const e = $("#holds"); ["x", "y", "width", "height"].forEach((a, i) => e.setAttribute(a, v[i])); },
    disc: (d) => { d.g.setAttribute("transform", `translate(${d.x.toFixed(2)} ${d.y.toFixed(2)})`); d.c.setAttribute("r", d.r); d.halo.setAttribute("r", d.r + 3.5); d.g.style.opacity = d.o; },
  };
  let frameId = 0, done = null;
  function travel(m, ms) {
    cancelAnimationFrame(frameId); const T = targets(m), first = !now.ring, L = (a, b, t) => a + (b - a) * t; if (still.matches || first) ms = 0;
    const from = { ring: now.ring?.map((v) => ({ ...v })) ?? T.ring, clip: now.clip ?? T.clip, disc: [...discs.values()].map((d) => ({ d, x: d.x, y: d.y, r: d.r, o: d.o })) };
    const to = from.disc.map(({ d }) => { const p = T.disc(d.id); return p ? { x: p[0], y: p[1], r: G.r.get(d.id), o: 1 } : { x: d.x, y: d.y, r: d.r, o: 0 }; });
    const step = (t) => {
      now.ring = T.ring.map((b, i) => { const a = from.ring[i]; return { ex: L(a.ex, b.ex, t), ey: L(a.ey, b.ey, t), k: t === 1 ? b.k : L(a.k, b.k, t), o: L(a.o, b.o, t) }; }); now.ring.forEach((v, i) => put.ring(i, v)); now.clip = T.clip.map((b, i) => L(from.clip[i], b, t)); put.clip(now.clip);
      from.disc.forEach((a, i) => { const { d } = a, b = to[i]; d.x = L(a.x, b.x, t); d.y = L(a.y, b.y, t); d.r = L(a.r, b.r, t); d.o = L(a.o, b.o, t); put.disc(d); });
    };
    done = () => { main.classList.remove("moving"); for (const [id, d] of discs) if (!T.disc(id)) { d.g.remove(); discs.delete(id); } name(m); done = null; };
    if (!ms) { step(1); return done(); }
    main.classList.add("moving"); const t0 = performance.now(), ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    const tick = (n) => { const t = clamp((n - t0) / ms, 0, 1); step(t === 1 ? 1 : ease(t)); if (t < 1) frameId = requestAnimationFrame(tick); else done?.(); }; frameId = requestAnimationFrame(tick);
  }
  const press = (id) => ({ role: "button", onclick: (e) => { e.stopPropagation(); choose(id); }, onkeydown: (e) => keys(e, id), onfocus: (e) => { if (e.currentTarget.matches(":focus-visible")) point(id); }, onblur: () => point(null) });
  function marks(m) {
    const start = targets(m), order = m.line < 0 ? [...m.drawn].sort((a, b) => b.n - a.n || b.key.localeCompare(a.key) || b.b.share - a.b.share) : [...m.drawn].sort((a, b) => b.d[M[m.line].id] - a.d[M[m.line].id]);
    for (const r of m.drawn) if (!discs.has(r.id)) { const c = s("circle"), halo = s("circle", { class: "halo" }), t = s("text"), p = start.disc(r.id), d = { id: r.id, c, halo, t, x: p[0], y: p[1], r: G.r.get(r.id), o: now.ring ? 0 : 1 }; d.g = s("g", press(r.id), halo, c, t); discs.set(r.id, d); }
    const lit = m.v.show && m.v.show !== "all" ? new Set(chosenBy(m, m.v.show).map((r) => r.id)) : null; m.order = [...order.map((r) => r.id), ...m.out.map((r) => r.id)];
    for (const r of [...order].sort((a, b) => b.b.share - a.b.share)) { const d = discs.get(r.id), mine = r === m.me, his = r === m.other; d.g.setAttribute("class", `disc n${r.n}${mine ? " me" : his ? " other" : ""}${m.ins.has(r.id) ? "" : " aside"}${lit && !lit.has(r.id) && !mine && !his ? " dim" : ""}`); d.g.setAttribute("aria-label", facts(r)); d.g.setAttribute("aria-pressed", String(mine)); d.g.setAttribute("tabindex", mine || (m.me.why && r === order[0]) ? 0 : -1); d.g.dataset.id = r.id; gD.append(d.g); }
    gN.replaceChildren(); nones.clear(); const y0 = m.line < 0 ? G.base - G.rows * 24 : -99;
    if (m.line < 0) m.out.forEach((r, i) => { const [right, row] = G.grid.at[i], x = G.W - right, y = y0 + row * 24, g = s("g", { ...press(r.id), class: `none${r === m.me ? " me" : r === m.other ? " other" : ""}`, tabindex: r === m.me ? 0 : -1, "aria-label": facts(r), "aria-pressed": String(r === m.me), "data-id": r.id }, s("rect", { class: "hit", x: x + 1, y: y + 1, width: 22, height: 22 }), s("rect", { class: "box", x: x + 6, y: y + 6, width: 12, height: 12 })); nones.set(r.id, { g, x: x + 12, y: y + 12, r: 8 }); gN.append(g); });
  }
  /** Names on the marks, counts in the regions, the axis: what is written once everything has arrived. */
  function name(m) {
    const { W, H } = G, L = m.line, at = L < 0 ? null : G.lines[L], blocks = [];
    const crossing = (b) => (L >= 0 ? b[0] < at.at(0) + 3 && b[2] > at.at(0) - 3 : G.geo.c.some(([x, y]) => across(b, x, y, G.geo.R)));
    const box = (e) => { const p = $("#draw").getBoundingClientRect(), b = e.getBoundingClientRect(); return [b.left - p.left, b.top - p.top, b.right - p.left, b.bottom - p.top]; };
    blocks.push(...[...$("#counts").children].map(box), ...words.map((w, i) => { const [x, y] = w.to; return [x, y, x + w.el.offsetWidth, y + w.el.offsetHeight]; })); if (L < 0) blocks.push([W - G.bw, G.base - G.rows * 24, W, G.base]); else { blocks.push([0, G.plot.b, W, H], [0, 0, W, G.plot.t], ...[at.cutL, at.cutR].filter((v) => v !== null).map((v) => [v - 1, 0, v + 1, H])); for (const r of [m.me, m.other]) if (r && !r.why && !at.off(r.d[M[L].id])) { const d = discs.get(r.id); blocks.push([d.x - 2, d.y + d.r, d.x + 2, G.plot.b]); } }
    const want = ranked(m).map((r) => { const d = discs.get(r.id); return { id: r.id, x: d.x, y: d.y, r: d.r, name: r.x.short, under: at?.off(r.d[M[L].id]) ? [r.x.short, `${r.t[M[L].id]}${L ? "" : "%"}`] : null, must: r === m.me || r === m.other, weight: r === m.me || r === m.other ? 600 : 400 }; });
    const got = L < 0 ? G.names : label(want, { W, H, blocks, crosses: crossing, size: 13 }); m.named = got;
    for (const [id, d] of discs) { const l = got.get(id); d.t.replaceChildren(...(l ? l.lines.map((t, i) => s("tspan", { x: l.x, y: l.y + i * l.lead }, t)) : [])); if (l) { d.t.setAttribute("text-anchor", l.anchor); d.t.setAttribute("class", l.inside ? "in" : ""); } }
    light();
  }
  function around(m) { // the names of the rings, the counts and the axis take their places for this view
    const L = m.line, { W, geo: { R, c }, tight, phone, plot } = G, all = m.c.ok.length; main.classList.toggle("lined", L >= 0); back.hidden = L < 0; main.classList.toggle("still", !now.ring);
    M.forEach((k, i) => { words[i].b.setAttribute("aria-pressed", String(i === L)); words[i].b.setAttribute("aria-label", i === L ? `${k.name}, back to all three` : `${k.name}, lined up by change`); words[i].b.textContent = L >= 0 && tight && k.id === "margin" ? "Margin" : k.name; words[i].small.style.marginLeft = ""; words[i].el.classList.toggle("on", i === L); words[i].el.style.textAlign = L < 0 && i === 1 ? "right" : ""; }); subs();
    let x = back.hidden ? 0 : back.offsetWidth + (phone ? 14 : 30); const size = words.map((w) => w.b.offsetWidth);
    words.forEach((w, i) => { if (L < 0) w.to = [[Math.max(0, c[0][0] - R), 0], [Math.min(W, c[1][0] + R) - w.el.offsetWidth, 0], [Math.max(0, c[0][0] - R), G.base - w.el.offsetHeight]][i]; else { w.to = [x, 0]; x += size[i] + (phone ? 12 : 30); } w.el.style.translate = `${w.to[0]}px ${w.to[1]}px`; if (L === i) w.small.style.marginLeft = `${-Math.max(0, w.to[0] + w.small.scrollWidth - W)}px`; });
    const counts = $("#counts"), n = (k) => chosenBy(m, k).length; counts.replaceChildren(); gA.replaceChildren();
    if (L < 0) {
      for (const [k, [px, py]] of Object.entries(G.mid)) counts.append(h("span", { class: k === "111" ? "mid" : "", "data-count": k, style: { left: `${px}px`, top: `${py}px` } }, act(n(k), k, `${n(k)} ${told(k)}, list them`)));
      const right = W, y = G.corner[1], low = (t, ...kids) => h("span", { class: "word", style: { right: `${W - right}px`, top: `${t}px` } }, kids); counts.append(h("span", { class: "word", "data-count": "000", style: { right: "0px", top: `${y}px` } }, act(n("000"), "000", `${n("000")} gained none, list them`), " gained none"));
      if (m.counted) counts.append(low(y + 26, act(m.counted, "out", `${m.counted} not comparable, list them`), " not comparable")); return;
    }
    const line = G.lines[L], z = line.at(0), id = M[L].id, y = plot.t + 24; counts.append(h("span", { class: "word", "data-count": `${id}1`, style: { left: `${z + 10}px`, top: `${y}px` } }, act(n(`${id}1`), `${id}1`, `${n(`${id}1`)} gained, list them`), " gained"), h("span", { class: "word", "data-count": `${id}0`, style: { right: `${W - z + 10}px`, top: `${y}px` } }, act(n(`${id}0`), `${id}0`, `${n(`${id}0`)} did not, list them`), phone ? " did not" : " did not gain"));
    if (m.counted) counts.append(h("span", { class: "word", style: { right: "0px", top: `${plot.t}px` } }, act(m.counted, "out", `${m.counted} not comparable, list them`), " not comparable"));
    const reach = line.hi - line.lo, px = line.at(line.hi) - line.at(line.lo), st = nice(reach, px, phone ? 52 : 68), vals = [m.me, m.other].filter((r) => r && !r.why && !line.off(r.d[id])).map((r) => { const d = line.placed.get(r.id), t = `${beside(r, m).t[id]}${UNIT[id].replace(" points", phone ? "" : " points")}`; return { x: d[0], y: d[1] + G.r.get(r.id), t, w: wide(t, 16, 600), me: r === m.me }; });
    for (const v of vals) v.at = clamp(v.x, v.w / 2, W - v.w / 2); // two values side by side never touch or leave the drawing
    if (vals.length === 2) { const [a, b] = vals[0].x <= vals[1].x ? vals : [vals[1], vals[0]], need = (a.w + b.w) / 2 + 12, more = need - (b.at - a.at); if (more > 0) { a.at -= more / 2; b.at += more / 2; const l = a.w / 2 - a.at, r = b.at + b.w / 2 - W; if (l > 0) { a.at += l; b.at = Math.max(b.at, a.at + need); } else if (r > 0) { b.at -= r; a.at = Math.min(a.at, b.at - need); } } }
    gA.append(s("line", { x1: 0, x2: W, y1: plot.b, y2: plot.b }), ...[line.cutL, line.cutR].filter((v) => v !== null).map((v) => s("line", { class: "cut", x1: v, x2: v, y1: plot.t + 30, y2: plot.b })));
    for (let i = Math.ceil(line.lo / st - 1e-9); i * st <= line.hi + 1e-9; i++) { const v = i * st, d = st < 1 ? 1 : 0, t = i ? `${signed(v, d)}${M[L].tick}` : "same", tx = line.at(v), w = wide(t, 13) / 2; if (tx - w < 0 || tx + w > W) continue; gA.append(s("line", { x1: tx, x2: tx, y1: plot.b, y2: plot.b + 5 }), s("text", { x: tx, y: plot.b + 20, "text-anchor": "middle" }, t)); }
    for (const v of vals) gA.append(s("line", { class: `drop ${v.me ? "me" : "other"}`, x1: v.x, x2: v.x, y1: v.y, y2: plot.b + 5 }), s("text", { class: `val ${v.me ? "me" : ""}`, x: v.at, y: plot.b + 44, "text-anchor": "middle" }, v.t));
  }

  /* ---------- touching it ---------- */
  function subs() { // the hospital under the finger answers at the ring names
    const m = last, r = pointed ? m.c.by.get(pointed) : G.phone && touched ? m.c.by.get(touched) : null, n = m.c.ok.length;
    M.forEach((k, i) => { const rest = m.line < 0 ? k.rest(n) : i === m.line ? k.axis(n) : "", e = words[i].small; if (r && !r.why && (m.line < 0 || !G.phone || i === m.line)) e.replaceChildren(h("b", {}, `${r.t[k.id]}${UNIT[k.id]}`), i === 0 || m.line === i || (m.line < 0 && !G.tight) ? ` ${r.x.short}` : ""); else if (r?.why && i === 0) e.replaceChildren(h("b", {}, r.x.short), ` ${r.why}`); else e.textContent = r?.why ? "" : rest; });
    if (m.line < 0 && words[1].to) { const w = words[1]; w.to[0] = Math.min(G.W, G.geo.c[1][0] + G.geo.R) - w.el.offsetWidth; main.classList.add("still"); w.el.style.translate = `${w.to[0]}px ${w.to[1]}px`; if (now.ring && !main.classList.contains("moving")) requestAnimationFrame(() => main.classList.remove("still")); }
  }
  function light() {
    gT.replaceChildren(); for (const [id, d] of discs) { d.g.classList.toggle("at", id === pointed); d.t.style.opacity = ""; } for (const [id, d] of nones) d.g.classList.toggle("at", id === pointed); if (main.classList.contains("moving")) return;
    const all = [...discs.values()], put_ = [], boxOf = (o) => { const e = discs.get(o), l = last.named?.get(o); if (!e || !l) return null; const n = Math.max(...l.lines.map((q) => wide(q, 13, 600))), a = e.x + l.x - (l.anchor === "middle" ? n / 2 : l.anchor === "end" ? n : 0), b = e.y + l.y - 12; return [a, b, a + n, b + l.lead * l.lines.length]; }, chosen = [last.v.hospital, last.v.with];
    const written = [...discs.keys()].map((o) => [o, boxOf(o)]).filter(([, b]) => b), p0 = $("#draw").getBoundingClientRect(), fast = [...$("#counts").children, ...words.map((w) => w.el)].map((e) => { const b = e.getBoundingClientRect(); return [b.left - p0.left, b.top - p0.top, b.right - p0.left, b.bottom - p0.top]; });
    if (last.line >= 0) fast.push([0, G.plot.b - 2, G.W, G.H]);
    const tag = (id, cls) => { // a name for a mark that has none: the one pointed at, or a chosen one with no room of its own
      const d = discs.get(id) ?? nones.get(id); if (!d || (last.named?.has(id) && discs.has(id) && !d.g.classList.contains("dim"))) return; const with_ = { W: G.W, H: G.H + (nones.has(id) ? 24 : 0), discs: [...all, ...nones.values()], boxes: [...fast, ...put_, ...written.filter(([o]) => chosen.includes(o) && o !== id).map(([, b]) => b)], names: written.filter(([o]) => !chosen.includes(o)).map(([, b]) => b), crosses: last.line < 0 ? (b) => G.geo.c.some(([x, y]) => across(b, x, y, G.geo.R)) : (b) => { const z = G.lines[last.line].at(0); return b[0] < z && b[2] > z; } };
      const at = lines(H.get(id).short).slice(0, 2).map((l, i) => { const w = Math.max(...l.map((v) => wide(v, 13, 600))) + 2, p = spot(d, w, 15.5 * l.length, with_); return p && { ...p, l, e: p.e + 9 * i }; }).filter(Boolean).sort((a, b) => a.e - b.e)[0]; if (!at) return;
      const { x, y, b } = at; put_.push(b); if (at.far > 8) { const ex = clamp(d.x, b[0], b[2]), ey = clamp(d.y, b[1], b[3]), n = Math.hypot(ex - d.x, ey - d.y) || 1; gT.append(s("line", { class: `lead ${cls}`, x1: d.x + (ex - d.x) / n * (d.r + 1), y1: d.y + (ey - d.y) / n * (d.r + 1), x2: ex, y2: ey })); }
      gT.append(s("text", { class: `tag ${cls}`, x, y, "text-anchor": "middle" }, at.l.map((v, i) => s("tspan", { x, y: y + 4.5 + (i - (at.l.length - 1) / 2) * 15.5 }, v))));
      for (const [o, q] of written) if (o !== id && q[0] < b[2] + 4 && q[2] > b[0] - 4 && q[1] < b[3] + 1 && q[3] > b[1] - 1) discs.get(o).t.style.opacity = 0;
    };
    for (const [id, cls] of [[last.v.hospital, "me"], [last.v.with, ""]]) if (id && (discs.has(id) || last.line < 0)) tag(id, cls); if (pointed && !chosen.includes(pointed)) tag(pointed, "");
  }
  function point(id, from) { if (pointed === id) return; pointed = id; if (!last) return; subs(); light(); if (from !== "list") hosp.point(id); }
  const nearest = (e, reach) => { const b = art.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null; for (const [id, d] of [...discs, ...nones]) { const far = Math.hypot(x - d.x, y - d.y) - d.r; if (far < reach && (!best || far < best.far)) best = { id, far }; } return best?.id ?? null; };
  art.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; const id = nearest(e, 12); art.style.cursor = id ? "pointer" : ""; point(id); }); art.addEventListener("pointerleave", () => point(null));
  art.addEventListener("click", (e) => { const id = nearest(e, matchMedia("(pointer: coarse)").matches ? 20 : 12); if (id) choose(id); }, true);
  function keys(e, id) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return choose(id); } const o = last.order, i = o.indexOf(id), to = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: o.length - 1 }[e.key]; if (to === undefined) return; e.preventDefault();
    const next = o[(to + o.length) % o.length], g = (discs.get(next) ?? nones.get(next))?.g; if (!g) return; for (const d of [...discs.values(), ...nones.values()]) d.g.setAttribute("tabindex", -1); g.setAttribute("tabindex", 0); g.focus(); point(next);
  }

  /* ---------- the list, the source, the download ---------- */
  const no = gap("na", "not comparable"), dash = gap("na", "–"), val = (k) => (r) => (r.r.why ? no : r.r.d[k]), put2 = (k) => (v, row) => `${row.r.t[k]}${k === "patients" ? "%" : ""}`;
  const columns = () => [
    { id: "name", head: "Hospital", value: (r) => r.r.x.full, show: (v, r) => r.r.x.short },
    { id: "n", head: "Gained", of: "of 3", always: true, value: (r) => (r.r.why ? no : r.r.n), decimals: 0, width: 56, means: "how many of inpatients, patient-care margin and share of patient revenue rose" },
    { id: "patients", head: "Inpatients", of: "%", kind: "number", always: true, value: val("patients"), show: put2("patients"), means: "change in inpatients discharged per 365 days, percent" },
    { id: "margin", head: "Margin", of: "points", kind: "number", always: true, value: val("margin"), show: put2("margin"), means: "change in patient-care margin, percentage points: patient revenue less all operating expenses, as a percentage of patient revenue; other income is not in it" },
    { id: "share", head: "Share", of: "points", kind: "number", always: true, value: val("share"), show: put2("share"), means: `change in share of patient revenue, percentage points, at the ${last.c.ok.length} hospitals with comparable reports` },
    { id: "county", head: "County", value: (r) => r.r.x.place, record: true }, { id: "type", head: "Kind", value: (r) => TYPE[r.r.x.type], record: true },
  ];
  const quiet = (l) => l.map((c) => (["patients", "margin", "share"].includes(c.id) ? { ...c, value: (r) => (r.r.why ? dash : r.r.d[c.id]) } : c)); // said once in a row, not four times
  const reasons = () => [{ id: "name", head: "Hospital", value: (r) => r.r.x.full, show: (v, r) => r.r.x.short }, { id: "why", head: "Why not comparable", always: true, width: 190, value: (r) => `${r.r.why[0].toUpperCase()}${r.r.why.slice(1)}` }, ...columns().slice(5)];
  const was = (x) => { const f = x.former.find((t) => t.until && t.until.slice(0, 4) >= "2022"); return f ? ["Name until", `${f.until}: ${f.name.replaceAll("'", "’")}`] : null; };
  const hosp = list({ name: "Hospitals", things: ["hospital", "hospitals"], needs: 860, sort: ["n", "down"], keep: true, columns: [{ id: "name", head: "Hospital", value: () => "" }, { id: "n", head: "Gained", value: () => 0 }],
    search: (r) => [r.r.x.short, r.r.x.ccn, ...r.r.x.former.map((f) => f.name)], mark: (r) => (r.r.why ? s("svg", { width: 16, height: 16, viewBox: "0 0 16 16" }, s("rect", { x: 2.5, y: 2.5, width: 11, height: 11, style: { fill: "none", stroke: "currentColor", strokeDasharray: "3 3" } })) : mini(r.r.key)),
    where: (id) => (discs.get(id) ?? nones.get(id))?.g, onchoose: (id) => { if (id) choose(id); }, onpoint: (id) => point(id, "list"),
    record: ({ r }) => ({ ids: [["Medicare number", r.x.ccn]], facts: [r.x.full !== r.x.short ? ["Full name", r.x.full] : null, r.why ? ["Not comparable", r.why] : null, r.x.closed ? ["Closed", day(r.x.closed)] : null, was(r.x), ...[[last.c.a, r.A, r.from], [last.c.b, r.B, r.to]].flatMap(([y, t, f]) => (t ? [[`${y} report`, `${day(t.from)} to ${day(t.to)}, no. ${t.report ?? "not in our copy"}`], [`${y} discharges`, t.raw === null ? gap("unreported") : `${num(t.raw, 0)} in ${t.days} days`], [`${y} patient revenue`, t.revenue || gap("unreported"), "$M", 1], [`${y} operating expense`, t.expense || gap("unreported"), "$M", 1], f ? [`${y} margin and share`, `${f.margin}, ${f.share}`] : null] : [[`${y} report`, gap("unreported", "none in the file")]]))].filter(Boolean), links: [[last.c.a, r.A], [last.c.b, r.B]].filter(([, t]) => t?.url).map(([y, t]) => [`${y} file at Medicare, every hospital`, t.url]) }) });
  function fill(m) {
    const k = m.v.show, some = chosenBy(m, k), kind = KINDS[m.v.kind][0], rows = (some ?? [...m.set, ...picks.out(m)]).map((r) => ({ id: r.id, r }));
    hosp.set({ columns: k === "out" ? reasons() : quiet(columns()), rows, total: m.c.all.length, only: some ? { says: k === "all" ? `${kind} compared` : `${kind} that ${told(k, true)}`, clear: () => state.set({ show: "" }) } : m.v.kind !== "all" ? { says: kind, clear: () => state.set({ kind: "all" }) } : null, chosen: rows.some((r) => r.id === m.v.hospital) ? m.v.hospital : null });
  }
  const LEFT = "Not comparable: a report is missing, has no patient revenue, covers under 350 or over 380 days, or its revenue is more than three times the other year’s.";
  const source = () => ({ cite: cite(last), from: [links(sources.filter((x) => [last.c.a, last.c.b].some((y) => x.title.includes(y))).map((x) => [x.title, x.url])), `Centers for Medicare & Medicaid Services. Snapshot ${SNAPSHOT}.`],
    counted: ["Inpatients: discharges in the report, set to 365 days.", "Patient-care margin: patient revenue less all operating expenses. Research, teaching, investment and other income are not in it, so many hospitals are below zero.", `Share: of ${figure(last.c.TA, "$B")} in ${last.c.a} and ${figure(last.c.TB, "$B")} in ${last.c.b}, whichever hospitals are shown.`, LEFT, "One Medicare number can cover several campuses."], marks: ["Touching a line: inpatients or share changed by under 1% of the earlier figure.", "The smallest discs are drawn a little larger than their share. A change is the difference between the two figures shown; the download has them unrounded."], credit: "Source: Centers for Medicare & Medicaid Services, Hospital Provider Cost Report. This use does not imply endorsement by CMS." });
  function save() {
    const m = last, { a, b } = m.c, per = (y, t) => [{ head: `${y} report starts`, value: (r) => r.r[t]?.from ?? gap("unreported", "no report") }, { head: `${y} report ends`, value: (r) => r.r[t]?.to ?? gap("unreported", "no report") }, { head: `${y} report number`, value: (r) => r.r[t]?.report ?? gap("unreported") }, { head: `${y} discharges as filed`, unit: "discharges", value: (r) => r.r[t]?.raw ?? gap("unreported") }, { head: `${y} patient revenue`, unit: "$", value: (r) => r.r[t]?.revenue || gap("unreported") }, { head: `${y} operating expense`, unit: "$", value: (r) => r.r[t]?.expense || gap("unreported") }, ...M.map((k) => ({ head: `${y} ${k.say}`, unit: k.id === "patients" ? "per 365 days" : "%", value: (r) => r.r[t === "A" ? "a" : "b"]?.[k.id] ?? no }))];
    download({ file: `hospital-gains-${m.v.years}`, what: "Change in inpatients, patient-care margin and share of patient revenue by hospital", choices: { Years: `${a} to ${b}`, Hospitals: KINDS[m.v.kind][0], "First hospital": m.me.x.full, "Second hospital": m.other?.x.full ?? "none", Place: "Nine counties around Philadelphia" }, shown: hosp.says, dates: `Fiscal years starting in ${a} and in ${b}`, definitions: ["Inpatients: discharges in the report, set to 365 days", "Patient-care margin: patient revenue less all operating expenses, as a percentage of patient revenue; other income is not in it", `Share: of patient revenue at the ${m.c.ok.length} hospitals of every kind with comparable reports`, LEFT], source: ["Centers for Medicare & Medicaid Services, Hospital Provider Cost Report", sources[0].url], columns: [...columns(), { head: "Reason not comparable", value: (r) => r.r.why ?? gap("na", "comparable") }, { head: "Medicare number", value: (r) => r.r.x.ccn }, ...per(a, "A"), ...per(b, "B")], rows: hosp.rows });
  }
  const acts = corner({ reset: () => { touched = null; state.reset(); }, source, download: save, list: hosp }); main.append(acts.el);
  hosp.onopen = (is) => { if (state.value.list !== is) state.set(is ? { list: true } : { list: false, show: "" }, { replace: true }); };

  /* ---------- all together ---------- */
  function render(ms = 620) {
    const held = document.activeElement?.closest?.("#counts, #discs, #nones") ? document.activeElement.dataset : null, m = model(); last = m; G = frame(m); G = layout(m); tell(m); winners(m); table(m); key(m); column(m); pointed = null; marks(m); around(m); if (now.ring && ms) main.classList.remove("still"); travel(m, ms); fill(m); acts.changed(!state.isDefault());
    if (held?.id) (discs.get(held.id) ?? nones.get(held.id))?.g.focus({ preventScroll: true }); else if (held?.key) $(`#counts [data-key="${held.key}"]`)?.focus({ preventScroll: true });
  }
  state.subscribe((v, changed) => { if (!(changed && changed.every((k) => k === "list"))) render(); else acts.changed(!state.isDefault()); if (v.list && !hosp.isOpen) hosp.open(acts.list); else if (!v.list && hosp.isOpen) hosp.close(); });
  let W0 = main.clientWidth, H0 = innerHeight; const size = () => { if (main.clientWidth < 200 || (main.clientWidth === W0 && (innerHeight === H0 || G.stack))) return; W0 = main.clientWidth; H0 = innerHeight; render(0); }; new ResizeObserver(size).observe(main); addEventListener("resize", size);
  render(0); if (state.value.list) { hosp.open(acts.list, { quiet: true }); render(0); } ready();
} catch (e) { fail(e); }
