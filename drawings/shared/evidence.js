// The list, the key, the answer line, the unavailable state, the download, and figures that agree. See README.md.
import { h, announce, layer } from "./page.js";
import { icon } from "./icons.js";
import { openSheet, closeSheet, sheetOpen, find, link } from "./corner.js";

/* ---------- what is not a figure ---------- */
const ICON = { withheld: "withheld", unreported: "missing", na: "not-applicable" };
/** A value that is not there. kind says how it is drawn and grouped, word how it is said: gap("na", "never offered"). Without a word it has the standard one. */
const WORD = { withheld: "withheld", unreported: "not reported", na: "does not apply" };
export const gap = (kind, word) => { if (!ICON[kind]) throw new Error(`gap: no kind called "${kind}"`); return Object.freeze({ gap: kind, word: word || WORD[kind] }); };
export const WITHHELD = gap("withheld"), UNREPORTED = gap("unreported"), NA = gap("na");
/** A figure known only from below, or only between two ends. */
export const atLeast = (n) => Object.freeze({ low: n, high: null }), range = (low, high) => (low === high ? low : Object.freeze({ low, high }));
export const isGap = (v) => v === null || v === undefined || v === "" || Number.isNaN(v) || !!v?.gap;
const asGap = (v) => (v?.gap ? v : UNREPORTED), isBound = (v) => v !== null && typeof v === "object" && "low" in v;
/** The mark for a kind of gap, for a key or a cell. */
export const gapMark = (g, size = 14) => icon(ICON[g.gap ?? g], { size });

/* ---------- figures ---------- */
const forms = new Map(), form = (d) => { if (!forms.has(d)) forms.set(d, new Intl.NumberFormat("en-US", { signDisplay: "negative", minimumFractionDigits: d, maximumFractionDigits: d })); return forms.get(d); };
const MONEY = { $: 1, $K: 1e3, $M: 1e6, $B: 1e9 }, scaleOf = (unit) => MONEY[unit] ?? 1;
/** Rounds the decimal as written, half away from zero: 1.005 to two places is 1.01. */
export const round = (v, d = 0) => { const a = Number(`${Math.round(Number(`${+Math.abs(v).toPrecision(15)}e${d}`))}e${-d}`) || 0; return v < 0 && a ? -a : a; };
const day = (v) => { const [y, m, d] = String(v).slice(0, 10).split("-"); return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", ...(m && { month: "short" }), ...(d && { day: "numeric" }) }); };
const needs = (v, most) => { for (let d = 0; d < most; d++) if (Math.abs(round(v, d) - v) < 1e-9 * Math.max(1, Math.abs(v))) return d; return most; };
/** Below zero is said with a minus sign, as on an axis, not with a hyphen. The download keeps the hyphen that a program reads. */
const MINUS = "\u2212";
/** The number alone, without its unit. */
function digits(v, unit, d) {
  if (isGap(v)) return asGap(v).word;
  if (isBound(v)) return v.high === null ? `at least ${digits(v.low, unit, d)}` : `${digits(v.low, unit, d)}–${digits(v.high, unit, d)}`;
  if (unit === "date") return day(v);
  if (typeof v !== "number") return String(v);
  const x = v / scaleOf(unit), places = d ?? (scaleOf(unit) > 1 ? 1 : needs(x, 1)); const t = round(x, places); return x === 0 ? "0" : `${x < 0 ? MINUS : ""}${t === 0 ? `<${form(places).format(10 ** -places)}` : form(places).format(Math.abs(t))}`;
}
/**
 * figure(10.36, "%") "10.4%" · figure(31, ["inspection", "inspections"]) "31 inspections" · figure(67.9e6, "$M") "$67.9M" · figure(atLeast(844), "deaths") "at least 844 deaths"
 * Nothing at all is "0", and "$0" also in millions; something too small for the decimals is "<0.1".
 * unit: "%", "×", "$", "$K", "$M", "$B", "date", [one, many] or any words. A gap gives its word.
 */
export function figure(v, unit = "", d) {
  if (isGap(v)) return asGap(v).word; const t = digits(v, unit, d);
  if (unit in MONEY) return t.replace(/(\u2212?<?)([\d][\d,.]*)/g, (_, sign, n) => `${sign}$${n}${n === "0" ? "" : unit.slice(1)}`); // nothing is $0, in any scale
  if (unit === "%" || unit === "×") return t + unit; if (!unit || unit === "date") return t;
  return `${t} ${Array.isArray(unit) ? unit[!isBound(v) && t === "1" ? 0 : 1] : unit}`;
}

/** The decimals of a fact in a record that names none: as it was written, up to four. A figure that was worked out gets one, and below 1 two that count: 0.56, 12.3, 0.038. */
const written = (v, unit) => {
  if (isBound(v)) { const ends = [v.low, v.high].map((x) => written(x, unit)).filter((x) => x !== undefined); return ends.length ? Math.max(...ends) : undefined; }
  if (typeof v !== "number" || !Number.isFinite(v) || !v || scaleOf(unit) > 1) return undefined;
  const n = needs(v, 5); if (n < 2) return undefined; if (n < 5) return n; return Math.abs(v) < 1 ? Math.min(4, Math.max(2, Math.ceil(-Math.log10(Math.abs(v))) + 1)) : undefined;
};

/* ---------- figures that agree ---------- */
const whole = (v, d) => Math.round(round(v, d) * 10 ** d), clean = (v) => +v.toPrecision(12);
const IN = { $: "dollars", $K: "$\u00a0thousands", $M: "$\u00a0millions", $B: "$\u00a0billions" }, APART = { "%": "points" };
/**
 * agree(43.19, 4.54, { unit: "%", most: 1 }): both figures and their difference with the fewest decimals at which the difference follows from the figures shown, and two different values never look the same.
 * -> { a, b, apart: text, decimals, same: "exactly" | "nearly" | null, exact: true when the difference is the rounded true one }
 * most is the finest the data can bear. If the three still do not agree there, the difference is the one between the figures shown and exact is false.
 */
export function agree(a, b, { unit = "", least = 0, most = 2, apart = APART[unit] ?? unit, within = 0 } = {}) {
  const k = scaleOf(unit), x = a / k, y = b / k, d = clean(x - y); let n = least, ok = false;
  for (; n <= most; n++) if (whole(x, n) - whole(y, n) === whole(d, n) && (d === 0 || whole(x, n) !== whole(y, n))) { ok = true; break; }
  if (!ok) n = most; const gone = (whole(x, n) - whole(y, n)) / 10 ** n;
  return { a: figure(a, unit, n), b: figure(b, unit, n), apart: figure(Math.abs(gone) * k, apart, n), decimals: n, same: d === 0 ? "exactly" : Math.abs(d) * k <= within ? "nearly" : null, exact: ok };
}
/** adds([279.5e6, -347.4e6], { unit: "$M" }): parts and their total with the fewest decimals at which the parts shown add up to the total shown. */
export function adds(parts, { unit = "", least = 0, most = 2, total = parts.reduce((s, v) => s + v, 0) } = {}) {
  const k = scaleOf(unit), p = parts.map((v) => v / k), t = clean(total / k); let n = least, ok = false;
  for (; n <= most; n++) if (p.reduce((s, v) => s + whole(v, n), 0) === whole(t, n)) { ok = true; break; } if (!ok) n = most;
  return { parts: parts.map((v) => figure(v, unit, n)), total: figure(total, unit, n), decimals: n, exact: ok };
}
/** The fewest decimals at which values that differ look different. Give it to every one of them. */
export function apart(values, { unit = "", least = 0, most = 2 } = {}) {
  const v = [...new Set(values.filter((x) => typeof x === "number" && !Number.isNaN(x)))].map((x) => x / scaleOf(unit)); let n = least;
  while (n < most && new Set(v.map((x) => whole(x, n))).size < v.length) n++; return n;
}

/* ---------- the answer line ---------- */
/** A name in the color of its mark. */
export const who = (name, color) => ({ who: name, color });
/* One line set inside another keeps its own buttons, with what they do. Where the same line is already in use elsewhere it is copied, and a copied button presses the one it was copied from. */
const placed = new WeakSet(), buttons = (n) => (n instanceof Element ? [...(n.matches("button") ? [n] : []), ...n.querySelectorAll("button")] : []);
function carry(n) {
  if (!(n instanceof Node)) return n; if (!placed.has(n) && !n.parentNode) { placed.add(n); return n; }
  const c = n.cloneNode(true), from = buttons(n); buttons(c).forEach((b, i) => b.addEventListener("click", () => from[i].click())); return c;
}
/** A minus sign stays with its amount where a long value may wrap. */
const kept = (t) => (/[-\u2212]/.test(t) ? t.split(/((?<![^\s(])[-\u2212][^\s–]+)/).filter(Boolean).map((x) => (/^[-\u2212][^\s–]/.test(x) ? h("span", { class: "ev-minus" }, x) : x)) : t);
/** say`${who("Clover", c)}: ${figure(.2, "%")} of members.` Every value given stays on one line; the words between wrap. */
export function say(words, ...values) {
  const nodes = [], text = []; words.forEach((w, i) => {
    if (w) { nodes.push(w); text.push(w); } if (i >= values.length) return; let v = values[i]; if (v === null || v === undefined || v === false) return;
    for (const x of [v].flat()) {
      if (x.nodes) { nodes.push(...x.nodes.map(carry)); text.push(x.text); }
      else if (x.who !== undefined) { nodes.push(h("b", { class: "ev-who", style: { "--who": x.color ?? "currentColor" } }, x.who)); text.push(x.who); }
      else if (x instanceof Node) { nodes.push(x); text.push(x.textContent); }
      else { const t = x?.gap ? x.word : String(x); nodes.push(t.length > 32 ? t : h("span", { class: "ev-v" }, kept(t))); text.push(t); }
    }
  });
  return { nodes, text: text.join("") };
}
/** answer() -> { el, set(say`...`) }. Read out once it has been still for half a second, and not on the first call. */
export function answer({ small = false, quiet = false } = {}) {
  const el = h("p", { class: `ev-answer${small ? " ev-small" : ""}` }); let was = null, timer;
  return { el, get text() { return was ?? ""; }, set(line) {
    if (line.text === was) return; const first = was === null; was = line.text; el.replaceChildren(...line.nodes); clearTimeout(timer);
    if (!first && !quiet) timer = setTimeout(() => announce(was), 500);
  } };
}

/* ---------- no data for what was chosen ---------- */
/** The nearest of the values that have data; of two as near, the later. */
export const nearest = (have, want) => have.reduce((a, b) => { if (a === undefined) return b; const p = Math.abs(a - want), q = Math.abs(b - want); return q < p || (q === p && b > a) ? b : a; }, undefined);
/** unavailable({ what: "Overdose deaths", when: 2025, near: 2024, go: () => state.set({ year: 2024 }) }) -> element. small sets it in one line. word says it another way: "no inspection in the file". */
export function unavailable({ what, when, near, go, small = false, word = "unavailable" }) {
  const text = [when, word].filter((x) => x !== undefined && x !== null && x !== "").join(" "); announce(`${what}, ${text}`);
  return h("div", { class: `ev-gone${small ? " ev-small" : ""}` }, h("p", {}, h("b", {}, what), h("span", {}, text)), near !== undefined && near !== null && go ? h("button", { type: "button", class: "ev-act", onclick: go }, `View ${near}`) : null);
}

/* ---------- the key ---------- */
/**
 * key({ act, items: [{ id, mark, name, count, unit, says, still, first }], total, value, how, onchange }) -> { el, value, how, set(id, how), items(next, total) }
 * total: what all of it comes to, before the items: { count, unit, name } or a text. first: the count stands before the name, "4 of 30 with no update".
 * act: "highlight", "filter", "both" (highlight first, then a second press shows matches only), or nothing for a key that only names.
 */
export function key({ act, items, total = null, value = null, how, column = false, onchange }) {
  let id = value, mode = how ?? (act === "filter" ? "filter" : "highlight"); const buttons = new Map();
  const state = h("p", { class: "ev-state" }), says = (x) => x.says ?? x.name, none = (x) => /^0(\s|$)/.test(String(x.count ?? ""));
  const ul = h("ul", {}), whole = () => (total === null || total === undefined ? [] : [h("li", { class: "ev-total" }, h("span", { class: "ev-item" }, typeof total === "object" ? [h("span", { class: "ev-n" }, figure(total.count, total.unit ?? "")), total.name ? h("span", { class: "ev-name" }, total.name) : null] : h("span", { class: "ev-n" }, total)))]);
  const rows = () => { buttons.clear(); return [...whole(), ...items.map((x) => {
    const mark = typeof x.mark === "function" ? x.mark() : x.mark?.cloneNode(true), called = h("span", { class: "ev-name" }, x.name), n = x.count === undefined ? null : h("span", { class: "ev-n" }, figure(x.count, x.unit ?? "")), inside = [mark ? h("span", { class: "ev-mark", "aria-hidden": "true" }, mark) : null, ...(x.first ? [n, called] : [called, n])];
    if (!act || x.still || none(x)) return h("li", {}, h("span", { class: "ev-item" }, inside));
    const b = h("button", { type: "button", class: "ev-item", "aria-pressed": "false", onclick: () => go(id === x.id ? null : x.id, act === "both" ? "highlight" : mode) }, inside); buttons.set(x.id, b); return h("li", {}, b);
  })]; }; ul.append(...rows());
  const el = h("div", { class: `ev-key${column ? " ev-column" : ""}`, role: "group", "aria-label": "Key" }, act ? state : null, ul);
  const word = (text, run) => h("button", { type: "button", class: "ev-act", onclick: run }, text);
  function draw() {
    for (const [k, b] of buttons) b.setAttribute("aria-pressed", String(k === id)); if (!act) return; const x = items.find((i) => i.id === id), only = mode === "filter";
    const held = state.contains(document.activeElement);
    state.replaceChildren(...(!x ? [h("span", {}, act === "filter" ? "Show only" : "Highlight")] : [h("span", {}, `${only ? "Showing only" : "Highlighting"} ${says(x)}`), act === "both" && !only ? word("Show only these", () => go(id, "filter")) : null, word(only ? "Show all" : "Clear", () => (act === "both" && only ? go(id, "highlight") : go(null)))].filter(Boolean)));
    if (held) (state.querySelector("button") ?? buttons.values().next().value)?.focus({ preventScroll: true });
  }
  function go(next, as = mode) { set(next, as); const x = items.find((i) => i.id === id); announce(x ? `${mode === "filter" ? "Showing only" : "Highlighting"} ${says(x)}` : "Showing all, nothing highlighted"); onchange?.(id, mode); }
  function set(next, as) { id = items.some((i) => i.id === next && !i.still && !none(i)) ? next : null; mode = as ?? (act === "filter" ? "filter" : id === null ? "highlight" : mode); draw(); }
  /** New items or new counts; the choice stays if it is still there. */
  function refresh(next, all = total) { items = next; total = all; ul.replaceChildren(...rows()); set(id, mode); }
  draw(); return { el, set, items: refresh, get value() { return id; }, get how() { return mode; } };
}

/* ---------- the download ---------- */
export const SNAPSHOT = "December 24, 2026";
const HEAD = { what: "What", choices: "Choices", shown: "Rows", units: "Units", dates: "Dates", snapshot: "Snapshot", definitions: "Definitions", source: "Source" };
const quote = (v) => { const s = String(v ?? "").replace(/\s*[\r\n]+\s*/g, " "); return /[",#]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const safe = (s) => (/^[=+\-@\t]/.test(s) && !Number.isFinite(Number(s)) ? `'${s}` : s); // a spreadsheet must not run a title as a formula
const headOf = (c) => { const u = Array.isArray(c.unit) ? c.unit[1] : c.unit; return !u || u === "date" || c.head.toLowerCase().endsWith(u.toLowerCase()) ? c.head : `${c.head} (${MONEY[u] ? "$" : u === "×" ? "times" : u})`; };
/** The text of the file. Same arguments as download. */
export function csv({ columns, rows, snapshot = SNAPSHOT, ...about }) {
  for (const k of ["what", "dates", "source"]) if (!about[k]) throw new Error(`download: "${k}" is missing`);
  const line = (v) => v.map(quote).join(","), cols = columns.map((c) => { const all = rows.map((r) => c.value(r)); return { ...c, all, two: all.some(isBound) }; });
  const units = about.units ?? columns.filter((c) => c.unit && c.unit !== "date").map((c) => `${c.head}: ${MONEY[c.unit] ? "dollars" : c.unit === "×" ? "times" : c.unit === "%" ? "percent" : Array.isArray(c.unit) ? c.unit[1] : c.unit}`);
  const defs = [...(about.definitions ? [about.definitions].flat() : []), ...columns.filter((c) => c.means).map((c) => `${c.head}: ${c.means}`)], kinds = new Set(cols.flatMap((c) => c.all.filter(isGap).map((v) => asGap(v).word)));
  if (kinds.size) defs.push(`Not a figure, and not zero: ${[...kinds].join(", ")}`);
  const said = { ...about, snapshot, units, definitions: defs, choices: Array.isArray(about.choices) || typeof about.choices !== "object" ? about.choices : Object.entries(about.choices).map(([k, v]) => `${k}: ${v}`), shown: about.shown ?? form(0).format(rows.length) };
  const top = Object.entries(HEAD).flatMap(([k, name]) => [said[k]].flat().filter((v) => v !== undefined && v !== null && v !== "").map((v) => `# ${name},${quote(v)}`));
  const cell = (v) => (isGap(v) ? asGap(v).word : typeof v === "number" ? String(clean(v)) : safe(String(v)));
  const pair = (v) => (isBound(v) ? [cell(v.low), v.high === null ? "no upper limit given" : cell(v.high)] : [cell(v), cell(v)]);
  return [...top, line(cols.flatMap((c) => (c.two ? [`${headOf(c)}, lowest`, `${headOf(c)}, highest`] : [headOf(c)]))), ...rows.map((_, i) => line(cols.flatMap((c) => (c.two ? pair(c.all[i]) : [cell(c.all[i])]))))].join("\r\n") + "\r\n";
}
/** download({ file, what, choices, dates, snapshot, definitions, source, columns, rows }). Columns are the list's own; value(row) goes out unrounded. */
export function download({ file, ...o }) {
  const url = URL.createObjectURL(new Blob(["\ufeff", csv(o)], { type: "text/csv;charset=utf-8" })), a = h("a", { href: url, download: file.endsWith(".csv") ? file : `${file}.csv`, hidden: true }); layer().append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  announce(`Downloaded ${form(0).format(o.rows.length)} ${o.rows.length === 1 ? "row" : "rows"}`);
}

/* ---------- the list ---------- */
const plain = (s) => String(s).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’‘`]/g, "").replace(/[^a-z0-9.$%]+/g, " ").trim();
const collator = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
const still = matchMedia("(prefers-reduced-motion: reduce)"), fine = matchMedia("(pointer: fine)");
const ORDER = { number: ["smallest first", "largest first"], text: ["A to Z", "Z to A"], date: ["oldest first", "newest first"] };
let count = 0, shown = null; const parked = new Set(); // lists another list took the place of, which keep their search until the last one closes

/** Widths of text without touching the page, so that five thousand rows can be laid out before any is drawn. */
const pen = document.createElement("canvas").getContext("2d"), inked = new Map(); let family = "";
const HANDS = "button, a[href], input, select, textarea, [tabindex]";
const wide = (text, px, bold) => { const k = `${bold ? "b" : "r"}${px}${text}`; let w = inked.get(k); if (w === undefined) { pen.font = `${bold ? 600 : 400} ${px}px ${family}`; w = pen.measureText(text).width; if (inked.size > 60000) inked.clear(); inked.set(k, w); } return w; };
function linesOf(text, room, px, bold) {
  let n = 1, x = 0; const space = wide(" ", px, bold);
  for (const word of text.split(/\s+/)) word.split(/(?<=[-–])/).forEach((bit, i) => { const w = wide(bit, px, bold), lead = i || !x ? 0 : space; if (x && x + lead + w > room - .5) { n++; x = w; } else x += lead + w; while (x > room) { n++; x -= room; } });
  return n;
}
async function copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch { const t = h("textarea", { style: { position: "fixed", opacity: "0" } }), was = document.activeElement; t.value = text; layer().append(t); t.select(); const ok = document.execCommand("copy"); t.remove(); was?.focus?.({ preventScroll: true }); return ok; } }
/** An identifier with a control that copies it: copyId("NCT01000259"), copyId("37104759", "PMID"). One of up to 24 letters is never broken; a longer one breaks after a mark, "10.1016/". */
export function copyId(id, name) {
  const b = h("button", { type: "button", class: "ev-copy", "aria-label": `Copy ${name ? `${name} ` : ""}${id}` }, icon("copy", { size: 16 })); let timer;
  b.addEventListener("click", async (e) => { e.stopPropagation(); const ok = await copy(id); announce(ok ? `Copied ${id}` : "Could not be copied"); if (!ok) return; b.replaceChildren(icon("check", { size: 16 })); clearTimeout(timer); timer = setTimeout(() => b.replaceChildren(icon("copy", { size: 16 })), 1600); });
  const t = String(id), whole = t.length <= 24; return h("span", { class: `ev-id${whole ? " ev-whole" : ""}` }, name ? h("i", { class: "ev-of" }, `${name} `) : null, h("span", {}, whole ? t : t.split(/(?<=[/._-])/).flatMap((x, i) => (i ? [h("wbr"), x] : [x]))), b);
}

/**
 * list({ name, things, columns, sort, record, mark, search, needs, width, links, where, keep, keepSearch, onchoose, onpoint, onroom, onorder, onsearch }) -> { el, name, set, choose, point, fit, open, close, toggle, isOpen, rows, order, search, says }
 * See README.md. Rows are the page's own objects with an id each.
 */
export function list({ name, things = ["row", "rows"], columns, sort = [columns[0].id, "up"], record = () => ({}), mark, search, needs: least = 720, width: want = 0, links = [], keep = false, keepSearch = false, distinct, where, onchoose, onpoint, onroom, onorder, onsearch }) {
  const uid = `ev-list-${++count}`; let col = new Map(columns.map((c) => [c.id, c])), title = columns[0];
  let rows = [], total = null, only = null, lit = null, view = [], at = new Map(), hay = new WeakMap(), texts = new Map(), words = "", chosen = [], opened = null, pointed = null, focused = null, by = null, isOpen = false, full = false, mode = null;
  let fits = columns, tops = [0], tall = 0, card = null, cardTall = 0, face = { px: 16, small: 13, line: 21, pad: 9, gap: 14 }, frame = 0, moving = 0, hush = false, floor = null; const live = new Map(), fixes = new Map();

  /* the parts that stay */
  const line = find({ placeholder: `Find ${/^[aeiou]/i.test(things[0]) ? "an" : "a"} ${things[0]}`, "aria-label": `Find ${/^[aeiou]/i.test(things[0]) ? "an" : "a"} ${things[0]}`, "aria-controls": `${uid}-grid`, inputmode: "search", enterkeyhint: "search" });
  const size = h("button", { type: "button", class: "ev-tool", "aria-pressed": "false", onclick: () => { full = !full; room(); } }, icon("expand", { size: 18 })), shut = h("button", { type: "button", class: "ev-tool", "aria-label": "Close the list", onclick: () => api.close(true) }, icon("remove", { size: 18 }));
  const tally = h("p", { class: "ev-count" }), sorted = h("button", { type: "button", class: "k-word ev-sort", "aria-haspopup": "dialog", "aria-expanded": "false" }), notes = h("div", { class: "ev-notes" });
  const heads = h("div", { class: "ev-heads", role: "row", "aria-rowindex": "1" }), body = h("div", { class: "ev-body", role: "rowgroup" }), none = h("p", { class: "ev-none", hidden: true });
  const scroll = h("div", { class: "ev-scroll", id: `${uid}-grid`, role: "grid", "aria-label": name, "aria-multiselectable": "false" }, h("div", { class: "ev-top", role: "rowgroup" }, heads), body, none);
  const more = h("p", { class: "ev-more", hidden: true }), lead = (all) => { more.replaceChildren(...all.map((x) => (x instanceof Node ? x : link(x[0], x[1])))); more.hidden = !all.length; }; lead(links);
  const el = h("section", { class: "ev-list", "aria-label": name, tabindex: "-1", hidden: true }, h("div", { class: "ev-find" }, line.el, size, shut), h("div", { class: "ev-says" }, tally, sorted, notes), more, scroll);
  let returnView = null;
  const seek = (t) => { line.input.value = words = t; }, forget = () => { parked.delete(forget); if (!words || keepSearch) return; seek(""); arrange(); onsearch?.(""); };

  /* what a cell says */
  const value = (c, r) => c.value(r), isDate = (c) => c.unit === "date";
  const text = (c, r) => { let m = texts.get(c.id); if (!m) texts.set(c.id, (m = new WeakMap())); let t = m.get(r); if (t === undefined) { const v = value(c, r); t = isGap(v) ? asGap(v).word : c.show ? String(c.show(v, r)) : digits(v, c.unit, c.decimals) + (c.unit === "%" || c.unit === "×" ? c.unit : ""); if (!isGap(v) && !c.show && c.unit in MONEY) t = figure(v, c.unit, c.decimals); m.set(r, t); } return t; };
  const kindOf = (c) => { if (c.kind) return c.kind; if (isDate(c)) return "date"; for (const r of rows) { const v = value(c, r); if (!isGap(v)) return typeof v === "number" || isBound(v) ? "number" : "text"; } return "text"; };
  const kinds = new Map(), kind = (c) => { if (!kinds.has(c.id)) kinds.set(c.id, kindOf(c)); return kinds.get(c.id); };
  const orders = (c) => c.order ?? ORDER[kind(c)], said = (c, u) => (u && c.head.toLowerCase().endsWith(u.toLowerCase()) ? "" : u), unitWords = (c) => c.of ?? said(c, c.unit && c.unit !== "date" && !(c.unit in MONEY) ? (Array.isArray(c.unit) ? c.unit[1] : c.unit === "%" ? "percent" : c.unit === "×" ? "times" : c.unit) : IN[c.unit] ?? "");

  /* which rows, in which order */
  function arrange() {
    const c = col.get(sort[0]) ?? title, down = sort[1] === "down", ask = plain(words).split(" ").filter(Boolean), rank = { withheld: 1, unreported: 2, na: 3 };
    const straw = (r) => { let s = hay.get(r); if (s === undefined) { s = ` ${plain([...columns.map((k) => text(k, r)), ...[search?.(r) ?? []].flat()].join(" "))}`; hay.set(r, s); } return s; };
    const some = ask.length ? rows.filter((r) => { const s = straw(r); return ask.every((w) => s.includes(w)); }) : [...rows];
    const code = new Map(some.map((r) => { const v = value(c, r); const far = down && !c.low, hi = v?.high ?? Infinity; return [r, isGap(v) ? { no: rank[asGap(v).gap] } : isBound(v) ? { no: 0, v: far && v.high !== null ? v.high : v.low, w: far ? v.low : hi } : { no: 0, v, w: v }]; }));
    const names = new Map(some.map((r) => [r, text(title, r)]));
    some.sort((a, b) => { const x = code.get(a), y = code.get(b); if (x.no !== y.no) return x.no - y.no; let d = 0; if (!x.no) d = typeof x.v === "number" && typeof y.v === "number" ? x.v - y.v : isDate(c) ? (String(x.v) < String(y.v) ? -1 : String(x.v) > String(y.v) ? 1 : 0) : collator.compare(x.v, y.v); if (!d && typeof x.w === "number" && x.w !== y.w) d = x.w - y.w; return (down ? -d : d) || (c === title ? 0 : collator.compare(names.get(a), names.get(b))); });
    view = some; at = new Map(view.map((r, i) => [r.id, i])); const without = some.filter((r) => code.get(r).no), last = new Set(without.map((r) => asGap(value(c, r)).word));
    say2(c, down, without.length, last);
  }
  function say2(c, down, without, last) {
    const n = view.length, all = total ?? rows.length, f = (v) => form(0).format(v), noun = things[(all === 1) ? 0 : 1], bounds = view.some((r) => isBound(value(c, r))), end = bounds ? (down && !c.low ? ", by the high end" : ", by the low end") : "";
    const kept = distinct ? new Set(view.map(distinct.of)).size : 0;
    tally.textContent = (n === all ? `${f(n)} ${noun}` : `${f(n)} of ${f(all)} ${noun}`) + (distinct ? `, ${f(kept)} ${distinct.things[kept === 1 ? 0 : 1]}` : "");
    sorted.textContent = n && without === n ? c.head : `${c.head}, ${orders(c)[down ? 1 : 0]}${end}`; sorted.setAttribute("aria-label", `Sorted by ${sorted.textContent}. Change the order`);
    const extra = [], act = (t, run) => h("button", { type: "button", class: "ev-act", onclick: run }, t);
    if (without) extra.push(h("p", {}, `${f(without)} ${last.size === 1 ? [...last][0] : "without a figure"}, placed last`));
    if (only) extra.push(h("p", {}, `Showing only ${only.says}`, only.clear ? act("Show all", only.clear) : null));
    if (lit) extra.push(h("p", {}, `${f(view.filter(lit.has).length)} highlighted: ${lit.says}`));
    const lost = chosen.filter((id) => !at.has(id)); if (lost.length) { const r = rows.find((x) => x.id === lost[0]); if (r && words) extra.push(h("p", {}, `${text(title, r)} is chosen, and outside this search`, act("Show it", () => { seek(""); arrange(); lay(); bring(r.id); onsearch?.(""); }))); }
    notes.replaceChildren(...extra); none.hidden = n > 0; none.textContent = words ? `No ${things[0]} matches “${words.trim()}”` : `No ${things[1]}`;
  }

  /* where everything goes */
  function measure() {
    const s = getComputedStyle(el), px = parseFloat(getComputedStyle(document.documentElement).fontSize); family = s.fontFamily; const touch = !fine.matches || mode === "foot" && innerWidth < 700; face = { px, small: px * .8125, line: Math.round(px * 1.3125), pad: touch ? 11 : 8, gap: innerWidth < 700 ? 14 : 18, edge: innerWidth < 700 ? 20 : 24 }; face.mark = mark ? 16 + face.gap : 0; scroll.style.setProperty("--ev-gap", `${face.gap}px`);
    const has = scroll.clientWidth - face.edge * 2, need = (c, tight) => {
      const long = (t, p, b) => Math.max(...t.split(/\s+/).map((w) => wide(w, p, b))), some = (tight ? rows.filter((r) => !isGap(value(c, r))) : rows).map((r) => text(c, r)), top = [...new Set(some.map((t) => t.length))].sort((a, b) => b - a).slice(0, 2), most = Math.max(0, ...[...new Set(some.filter((t) => top.includes(t.length)))].slice(0, 200).map((t) => wide(t, px)));
      const gone = new Set(rows.map((r) => value(c, r)).filter(isGap).map((v) => asGap(v).word)), lost = Math.max(0, ...[...gone].map((w) => { const all = wide(w, face.small) + 20; if (!tight || all <= 140) return all; const one = Math.max(100, long(w, face.small) + 20); let some = one; while (some < 124 && linesOf(w, some - 20, face.small, false) > 3) some += 8; return linesOf(w, some - 20, face.small, false) > 3 ? one : some; })); return Math.ceil(Math.max(kind(c) === "text" ? Math.min(most, c.width ?? 150) : most, lost, two(c.head) + 13, long(unitWords(c) || "", face.small))) + 2;
    };
    /** The narrowest a heading can be in two lines. */
    function two(t) { const w = t.split(/\s+/).map((x) => wide(`${x} `, face.small, true)), all = w.reduce((a, b) => a + b, 0); let best = all, run = 0; for (const x of w) { run += x; best = Math.min(best, Math.max(run, all - run)); } return best; }
    const nameLeast = Math.min(innerWidth < 700 ? 132 : 170, has * .45);
    /** Which columns have room. led: the sorted one goes first. tight: a long reason for a missing value may take two or three lines. */
    const plan = (led, tight) => {
      const wants = columns.slice(1).map((c) => ({ c, w: need(c, tight) })), first = led ? wants.find((x) => x.c.id === sort[0]) : undefined, take = new Set(first ? [first.c] : []), must = wants.filter((x) => x.c.always && !x.c.record && x !== first); let { gap, mark: marked } = face;
      // Columns that must stand side by side take their room from the name, down to 88px, and on a phone from the gaps.
      const spare = (g) => has - (mark ? 16 + g : 0) - [...(first ? [first] : []), ...must].reduce((s, x) => s + x.w + g, 0); if (must.length && innerWidth < 700 && spare(gap) < nameLeast) { gap = 10; marked = mark ? 26 : 0; }
      const give = must.length ? nameLeast - Math.max(Math.min(88, nameLeast), Math.min(nameLeast, spare(gap))) : 0; let left = has - nameLeast + give - marked - (first ? first.w + gap : 0);
      for (const x of must) if (x.w + gap <= left) { take.add(x.c); left -= x.w + gap; } left -= give;
      for (const x of wants) { if (x === first || x.c.record || x.c.always) continue; if (x.w + gap <= left) { take.add(x.c); left -= x.w + gap; } else break; }
      return { wants, first, take, gap, marked, lost: must.filter((x) => !take.has(x.c)).length, out: wants.filter((x) => !x.c.record && !take.has(x.c)).length };
    };
    const roomy = (led) => {
      const one = plan(led, false);
      if (!one.out) return one;
      const two_ = plan(led, true);
      // On a phone a long reason for a missing value can push both tract names into a few letters per line.
      const crowded = title.keepName && innerWidth < 700 && one.first && two_.first.w < one.first.w
        && has - one.marked - one.first.w - one.gap < nameLeast;
      return two_.out < one.out || (two_.out === one.out && crowded) ? two_ : one;
    };
    let way = roomy(true); face.under = null;
    // Where the sorted column would push out one that must always be seen, its figure stands under the name instead.
    if (way.lost && !way.first?.c.always && way.first) { const other = roomy(false); if (other.lost < way.lost) { face.under = way.first.c; way = other; } }
    const { wants, take } = way; if (way.gap !== face.gap) { face.gap = way.gap; face.mark = way.marked; scroll.style.setProperty("--ev-gap", `${way.gap}px`); }
    fits = columns.filter((c) => c === title || take.has(c)); const used = wants.filter((x) => take.has(x.c)), rest = used.reduce((s, x) => s + x.w + face.gap, 0); face.name = has - rest - face.mark;
    if (face.name > 560 && used.length) { const spare = (face.name - 560) / used.length; for (const x of used) x.w += spare; face.name = 560; }
    face.widths = new Map(used.map((x) => [x.c.id, x.w])); scroll.style.setProperty("--ev-cols", `${mark ? "16px " : ""}minmax(0, 1fr) ${used.map((x) => `${x.w}px`).join(" ")}`); el.style.setProperty("--ev-bar", `${scroll.offsetWidth - scroll.clientWidth}px`); scroll.style.setProperty("--ev-pad", `${face.pad}px`);
    heads.replaceChildren(...(mark ? [h("span", { class: "ev-h", role: "presentation" })] : []), ...fits.map((c) => {
      const on = c.id === sort[0], u = unitWords(c), next = on ? (sort[1] === "up" ? "down" : "up") : c.first ?? (kind(c) === "text" ? "up" : "down");
      return h("span", { class: `ev-h${kind(c) === "text" ? "" : " ev-num"}`, role: "columnheader", "aria-sort": on ? (sort[1] === "up" ? "ascending" : "descending") : "none" }, h("button", { type: "button", "data-col": c.id, "data-next": next, title: `Sort: ${orders(c)[next === "down" ? 1 : 0]}` }, h("span", {}, c.head, on ? h("i", { class: `ev-way ev-${sort[1]}`, "aria-hidden": "true" }) : null), u ? h("span", { class: "ev-unit" }, u) : null));
    }));
    scroll.setAttribute("aria-colcount", String(fits.length)); fixes.clear(); for (const [, x] of live) x.remove(); live.clear(); card?.remove(); card = null;
  }
  const isLit = (r) => !!lit?.has(r), cramped = (c, r) => isGap(value(c, r)) && wide(text(c, r), face.small) + 20 > face.widths.get(c.id) + .5;
  /** The sorted figure as it stands under the name: with its unit, or after its heading. */
  const beneath = (r) => {
    const c = face.under, t = text(c, r), u = unitWords(c); if (kind(c) === "text") return t;
    if (isGap(value(c, r)) || !u || c.show || c.unit in MONEY || c.unit === "%" || c.unit === "×") return `${c.head}: ${t}`; return `${t} ${t === "1" && Array.isArray(c.unit) && !c.of ? c.unit[0] : u}`;
  };
  const heightOf = (r) => { if (fixes.has(r)) return fixes.get(r); let n = Math.min(3, linesOf(text(title, r), face.name, face.px, isLit(r))); for (const c of fits.slice(1)) { if (kind(c) === "text") n = Math.max(n, Math.min(3, linesOf(text(c, r), face.widths.get(c.id), face.px, false))); else if (cramped(c, r)) n = Math.max(n, Math.min(3, linesOf(text(c, r), face.widths.get(c.id) - 20, face.small, false))); } if (face.under) n += Math.min(2, linesOf(beneath(r), face.name, face.small, false)); return n * face.line + face.pad * 2; };
  function lay() { if (!isOpen) return; tops = new Array(view.length + 1); let y = 0; for (let i = 0; i < view.length; i++) { tops[i] = y; y += heightOf(view[i]) + (view[i].id === opened ? cardTall : 0); } tops[view.length] = y; body.style.height = `${y}px`; scroll.setAttribute("aria-rowcount", String(view.length + 1)); paint(); }
  const indexAt = (y) => { let a = 0, b = view.length; while (a < b) { const m = (a + b) >> 1; if (tops[m + 1] <= y) a = m + 1; else b = m; } return a; };

  /* only what is in sight is drawn */
  function draw(r) {
    const cells = fits.map((c, i) => { const v = value(c, r), t = text(c, r), g = isGap(v); return h("span", { class: `ev-c${kind(c) === "text" ? "" : " ev-num"}${g ? " ev-gap" : ""}${i && g && kind(c) !== "text" && cramped(c, r) ? " ev-long" : ""}`, role: i ? "gridcell" : "rowheader" }, g ? gapMark(asGap(v)) : null, h("span", {}, t), !i && face.under ? h("span", { class: "ev-under" }, beneath(r)) : null); });
    const e = h("div", { class: "ev-row", role: "row", tabindex: "-1", id: `${uid}-${CSS.escape(String(r.id))}` }, mark ? h("span", { class: "ev-mark", role: "presentation" }, mark(r)) : null, cells); e.row = r; return e;
  }
  function dress(e, i) { const r = e.row, on = chosen.includes(r.id), open = r.id === opened; e.style.transform = `translateY(${tops[i]}px)`; e.style.height = open ? "" : `${heightOf(r)}px`; e.setAttribute("aria-rowindex", String(i + 2)); e.setAttribute("aria-selected", String(on)); e.setAttribute("aria-expanded", String(open)); e.classList.toggle("is-on", on); e.classList.toggle("is-open", open); e.classList.toggle("is-lit", isLit(r)); e.classList.toggle("is-at", r.id === pointed); e.tabIndex = r.id === (focused ?? view[0]?.id) ? 0 : -1; }
  function paint() {
    if (!isOpen || mode === null) return; const top = scroll.scrollTop, a = Math.max(0, indexAt(top) - 6), b = Math.min(view.length, indexAt(top + scroll.clientHeight) + 7), want = []; for (let i = a; i < b; i++) want.push(i);
    if (!at.has(focused)) focused = null; for (const f of new Set([at.get(focused), card?.contains(document.activeElement) ? at.get(opened) : undefined])) if (f !== undefined && (f < a || f >= b)) want.push(f); want.sort((x, y) => x - y);
    const held = body.contains(document.activeElement) ? document.activeElement : null, ids = new Set(want.map((i) => view[i].id)); for (const [id, e] of live) if (!ids.has(id) || e.row !== view[at.get(id)]) { e.remove(); live.delete(id); }
    if (card && (card.of !== opened || !ids.has(card.of))) { card.remove(); card = null; } let next = body.firstChild;
    for (const i of want) { const r = view[i]; let e = live.get(r.id); if (!e) { e = draw(r); live.set(r.id, e); e.classList.add("is-new"); } dress(e, i); if (e === next) next = next.nextSibling; else body.insertBefore(e, next); if (r.id === opened) { if (!card || card.of !== r.id) { card?.remove(); card = draft(r); grown.disconnect(); grown.observe(card); } if (card === next) next = next.nextSibling; else body.insertBefore(card, next); card.style.transform = `translateY(${tops[i] + e.offsetHeight}px)`; } }
    if (held && document.activeElement !== held && held.isConnected) held.focus({ preventScroll: true });
    // the layout was worked out from letter widths: put right any row that came out taller, and the open one
    let off = false; for (const [id, e] of live) { if (id === opened) { const real = e.offsetHeight; if (Math.abs((fixes.get(e.row) ?? heightOf(e.row)) - real) > .5) { fixes.set(e.row, real); off = true; } } else if (e.classList.contains("is-new")) { const real = Math.max(...[...e.querySelectorAll(".ev-c")].map((c) => c.offsetHeight)) + face.pad * 2; if (real > heightOf(e.row) + 1) { fixes.set(e.row, real); off = true; } } e.classList.remove("is-new"); }
    if (card?.isConnected) { const real = card.offsetHeight; if (Math.abs(real - cardTall) > .5) { cardTall = real; off = true; } } if (off && ++depth < 5) lay(); depth = 0;
  }
  let depth = 0;
  /** A record that fills in late, or opens a part of itself, is measured again by itself. */
  const grown = new ResizeObserver(() => { if (isOpen && card?.isConnected && Math.abs(card.offsetHeight - cardTall) > .5) requestAnimationFrame(paint); });
  /** Runs what makes the rows anew and gives the keyboard its place back: the same row, heading or control in the open record. */
  function holding(run) {
    const a = document.activeElement, ring = !!a && el.contains(a) && a.matches(":focus-visible"), inCard = card?.contains(a), row = inCard ? opened : a?.closest?.(".ev-row")?.row?.id, col_ = heads.contains(a) ? a.dataset.col : null, inNotes = notes.contains(a), n = inCard ? [...card.querySelectorAll(HANDS)].indexOf(a) : -1;
    if (a === document.body || !el.contains(a) || (row === undefined && col_ === null && !inNotes)) return run();
    hush = true; run(); if (!el.contains(document.activeElement)) { const to = col_ !== null ? heads.querySelector(`[data-col="${CSS.escape(col_)}"]`) : inNotes ? notes.querySelector("button") ?? sorted : inCard && card?.of === row ? (a.isConnected ? a : [...card.querySelectorAll(HANDS)][n]) ?? live.get(row) : live.get(row); (to ?? el).focus({ preventScroll: true, focusVisible: ring }); } hush = false;
    if (pointed !== null && !at.has(pointed)) over(null);
  }
  /** The record: what the row has no room for, then its numbers and where it came from. */
  function draft(r) {
    const o = record(r) ?? {}, own = (o.facts ?? []).filter(Boolean), told = new Set(own.map((x) => plain(x[0]))), hidden = columns.filter((c) => !fits.includes(c) && c !== face.under && c.record !== false && !told.has(plain(c.head))).map((c) => [c.head, value(c, r), c.unit, c]), facts = [...hidden, ...own]; // a fact the page gives itself is not told twice
    const cell = ([, v, u, c]) => (isGap(v) ? [gapMark(asGap(v)), " ", asGap(v).word] : v instanceof Node ? v : c?.show ? c.show(v, r) : figure(v, u, typeof c === "number" ? c : c ? c.decimals : written(v, u)));
    const e = h("div", { class: "ev-record", role: "row", id: `${uid}-record` }, h("div", { role: "gridcell", "aria-colspan": fits.length }, o.ids?.length ? h("p", { class: "ev-ids" }, o.ids.map(([n, id, whose]) => copyId(id, whose ? `${whose}, ${n}` : n))) : null, facts.length ? h("dl", {}, facts.map((x) => h("div", {}, h("dt", {}, x[0]), h("dd", {}, cell(x))))) : null, o.more ?? null, o.links?.length ? h("p", { class: "ev-links" }, o.links.map(([t, url]) => h("a", { href: url, target: "_blank", rel: "noopener" }, t, icon("external", { size: 13 })))) : null));
    e.of = r.id; e.classList.toggle("is-bare", !e.firstChild.childElementCount); return e;
  }

  /* moving */
  function glide() { if (still.matches) return; clearTimeout(moving); el.classList.add("is-moving"); moving = setTimeout(() => el.classList.remove("is-moving"), 300); }
  function bring(id, soft) { const i = at.get(id); if (i === undefined) return; const top = tops[i], end = tops[i + 1], head = heads.offsetHeight, room = scroll.clientHeight - head; if (top >= scroll.scrollTop && Math.min(end, top + room) <= scroll.scrollTop + room) return; const to = end - top > room || top < scroll.scrollTop ? top : end - room; scroll.scrollTo({ top: Math.max(0, soft === "middle" ? top - room / 3 : to), behavior: "instant" }); paint(); }
  /** A page as tall as the window has nothing below it to scroll to, so the list along the foot would hide its lower part for good: the ground goes on under it. */
  function ground() {
    if (mode !== "foot" || full) { floor?.remove(); floor = null; return; } const root = document.documentElement, high = el.offsetHeight, end = scrollY + high + Math.max(document.body.getBoundingClientRect().bottom, ...[...document.body.children].filter((x) => x !== el && x !== floor && !/fixed|absolute/.test(getComputedStyle(x).position)).map((x) => x.getBoundingClientRect().bottom));
    if (!floor && end <= root.scrollHeight + 1) return; if (!floor) layer().append(floor = h("div", { class: "ev-floor", "aria-hidden": "true" })); floor.style.top = "0px"; floor.style.top = `${end - 1 - scrollY - floor.getBoundingClientRect().top}px`;
  }
  function reveal(id) { if (mode !== "foot" || full || !where) return; ground(); const m = where(id); if (!m) return; const b = m.getBoundingClientRect?.() ?? m, free = innerHeight - el.offsetHeight; if (b.top >= 12 && b.bottom <= free - 12) return; scrollBy({ top: b.bottom - b.top > free - 24 ? b.top - 12 : (b.top + b.bottom - free) / 2, behavior: still.matches ? "instant" : "smooth" }); }
  function press(id) { const off = opened === id, next = off && !keep ? null : id; opened = off ? null : id; chosen = next === null ? [] : [next]; focused = id; cardTall = 0; fixes.clear(); glide(); note(); lay(); bring(id); onchoose?.(next); if (next !== null) reveal(next); }
  function note() { const c = col.get(sort[0]) ?? title, gone = view.filter((r) => isGap(value(c, r))); say2(c, sort[1] === "down", gone.length, new Set(gone.map((r) => asGap(value(c, r)).word))); }
  function hint(id) { if (id === pointed) return; live.get(pointed)?.classList.remove("is-at"); pointed = id; live.get(id)?.classList.add("is-at"); }
  function order(id, way) {
    const held = heads.contains(document.activeElement); sort = [id, way]; focused = opened; arrange();
    if (!face.under && fits.some((c) => c.id === id)) reheads(); else measure();
    scroll.scrollTop = 0; glide(); lay(); if (opened !== null) bring(opened); if (held) heads.querySelector(`[data-col="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); announce(`Sorted by ${sorted.textContent}`); onorder?.([id, way]);
  }
  /** Only the headings change when the columns stay, so the rows can travel to their new places. */
  function reheads() { for (const b of heads.querySelectorAll("button")) { const c = col.get(b.dataset.col), on = c.id === sort[0], next = on ? (sort[1] === "up" ? "down" : "up") : c.first ?? (kind(c) === "text" ? "up" : "down"); b.dataset.next = next; b.title = `Sort: ${orders(c)[next === "down" ? 1 : 0]}`; b.parentElement.setAttribute("aria-sort", on ? (sort[1] === "up" ? "ascending" : "descending") : "none"); b.querySelector(".ev-way")?.remove(); if (on) b.firstElementChild.append(h("i", { class: `ev-way ev-${sort[1]}`, "aria-hidden": "true" })); } }

  /* hands */
  sorted.addEventListener("click", () => openSheet(sorted, h("div", { "aria-label": "Order", role: "dialog" }, columns.flatMap((c) => { const ways = c.first === "up" || (!c.first && kind(c) === "text") ? ["up", "down"] : ["down", "up"]; return ways.map((w) => h("button", { type: "button", class: "k-row", "aria-pressed": String(c.id === sort[0] && w === sort[1]), onclick: () => { closeSheet(true); order(c.id, w); } }, `${c.head}, ${orders(c)[w === "down" ? 1 : 0]}`)); }))));
  heads.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) order(b.dataset.col, b.dataset.next); });
  let wait; line.input.addEventListener("input", () => { words = line.input.value; focused = null; arrange(); scroll.scrollTop = 0; lay(); onsearch?.(words); clearTimeout(wait); wait = setTimeout(() => announce(view.length ? tally.textContent : none.textContent), 500); });
  line.input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (words && !returnView) { seek(""); arrange(); lay(); onsearch?.(""); } else api.close(true); } else if (e.key === "ArrowDown" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (view.length) step(0); } else if (e.key !== "Tab") e.stopPropagation(); });
  line.input.addEventListener("focus", () => { if (mode === "foot" && !fine.matches && !full) { full = true; room(); } });
  function step(i) { const r = view[Math.max(0, Math.min(view.length - 1, i))]; if (!r) return; focused = r.id; bring(r.id); paint(); live.get(r.id)?.focus({ preventScroll: true, focusVisible: true }); }
  body.addEventListener("click", (e) => { const r = e.target.closest(".ev-row"); if (!r || String(getSelection())) return; r.focus({ preventScroll: true, focusVisible: false }); press(r.row.id); });
  el.addEventListener("keydown", (e) => {
    // Keep keyboard navigation in the list while allowing pointer use of the drawing.
    if (returnView && e.key === "Tab" && !sheetOpen()) {
      const stops = [...el.querySelectorAll("button, input, select, textarea, a[href], [tabindex]")]
        .filter((node) => node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
      if (e.target === (e.shiftKey ? stops[0] : stops.at(-1))) {
        e.preventDefault();
        (e.shiftKey ? stops.at(-1) : stops[0]).focus();
      }
      return;
    }
    const row = e.target.closest?.(".ev-row"), i = row ? at.get(row.row.id) : -1, page = Math.max(1, Math.floor(scroll.clientHeight / 44) - 2);
    if (e.key === "Escape" && !sheetOpen()) { e.preventDefault(); e.stopPropagation(); if (e.target.closest?.(".ev-record")) { live.get(opened)?.focus(); return; } return api.close(true); }
    if (!row || e.altKey || e.ctrlKey || e.metaKey) return; const to = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + page, PageUp: Math.max(0, i - page), Home: 0, End: view.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); e.stopPropagation(); if (to < 0) line.input.focus(); else step(to); } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); press(row.row.id); }
  });
  const over = (id) => { hint(id); onpoint?.(id); };
  body.addEventListener("pointerover", (e) => { if (e.pointerType === "touch") return; const r = e.target.closest(".ev-row"); if (r && r.row.id !== pointed) over(r.row.id); }); body.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" && pointed !== null) over(null); });
  body.addEventListener("focusin", (e) => { const r = e.target.closest(".ev-row"); if (!r) return; focused = r.row.id; for (const [, x] of live) x.tabIndex = x === r ? 0 : -1; if (!hush && r.matches(":focus-visible")) over(r.row.id); }); body.addEventListener("focusout", (e) => { if (!hush && pointed !== null && !body.contains(e.relatedTarget)) over(null); });
  scroll.addEventListener("scroll", () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); }); }, { passive: true });

  /* beside the drawing where both have room, along the foot where they have not */
  function room() {
    const W = document.documentElement.clientWidth, H = innerHeight, usual = Math.round(Math.max(420, Math.min(560, W * .36))), w = Math.max(usual, Math.min(want, W - least)), root = document.documentElement, was = `${mode}|${el.style.width}|${el.style.height}|${full}`; mode = !isOpen ? null : W - usual >= least ? "beside" : "foot";
    root.classList.toggle("k-beside", mode === "beside"); root.classList.toggle("k-foot", mode === "foot"); el.dataset.mode = mode ?? ""; el.classList.toggle("is-full", full);
    const high = Math.round(H * (W < 700 ? .6 : .5)); el.style.width = mode === "beside" && !full ? `${w}px` : ""; el.style.height = mode === "foot" && !full ? `${high}px` : "";
    if (mode === "beside") root.style.setProperty("--k-list", `${w}px`); else root.style.removeProperty("--k-list"); if (mode === "foot") root.style.setProperty("--k-list-high", `${high}px`); else root.style.removeProperty("--k-list-high");
    size.setAttribute("aria-pressed", String(full)); const says = full ? "Show the drawing beside the list" : "Show the whole table"; size.setAttribute("aria-label", says); size.title = says;
    if (`${mode}|${el.style.width}|${el.style.height}|${full}` === was) return ground(); if (isOpen) holding(() => { const top = view[indexAt(scroll.scrollTop)]?.id; measure(); lay(); if (opened !== null) bring(opened); else if (scroll.scrollTop && top !== undefined) scroll.scrollTop = tops[at.get(top)] ?? 0; });
    ground(); onroom?.({ mode, width: mode === "beside" ? W - w : W, height: mode === "foot" ? H - high : H }); dispatchEvent(new Event("resize")); ground();
  }
  let own = false; addEventListener("resize", () => { if (own || !isOpen) return; own = true; const w = scroll.clientWidth; room(); if (scroll.clientWidth !== w || !fits.length) { holding(() => { measure(); lay(); }); } else paint(); own = false; });

  function put(o) {
    if (o.columns) { columns = o.columns; col = new Map(columns.map((c) => [c.id, c])); title = columns[0]; hay = new WeakMap(); texts = new Map(); kinds.clear(); fixes.clear(); if (!col.has(sort[0])) sort = [title.id, "up"]; }
    if (o.rows) { rows = o.rows; hay = new WeakMap(); texts = new Map(); kinds.clear(); fixes.clear(); const seen = new Set(); for (const r of rows) { if (r.id === undefined || seen.has(r.id)) throw new Error(`list: ${r.id === undefined ? "a row has no id" : `two rows are called "${r.id}"`}`); seen.add(r.id); } }
    if ("total" in o) total = o.total; if ("only" in o) only = o.only; if ("lit" in o) { lit = o.lit; fixes.clear(); } if (o.sort) sort = [...o.sort]; if ("search" in o && (o.search ?? "") !== words) seek(o.search ?? ""); if (o.links) lead(o.links); if ("chosen" in o) { chosen = [o.chosen ?? []].flat(); opened = chosen.at(-1) ?? null; cardTall = 0; }
    arrange(); if (isOpen) { measure(); lay(); if (opened !== null) bring(opened, "middle"); }
  }
  const api = {
    el, name, opener: null, get isOpen() { return isOpen; }, get rows() { return view; }, get order() { return [...sort]; }, get search() { return words; }, get says() { return `${tally.textContent}. ${sorted.textContent}`; },
    /** Any of rows, columns, total, only, lit, chosen, sort, search, links. What is left out stays, and so does the keyboard's place. */
    set(o) { holding(() => put(o)); },
    /** Measures an open record again at once. It is also done by itself when the record changes its height. */
    fit() { if (isOpen) paint(); },
    /** The record of this row has more to tell than when it was opened: it is made again where it stands. */
    redo(id) { if (isOpen && card?.of === id) holding(() => { card.remove(); card = null; paint(); }); },
    /** From the drawing: the row is chosen, opened and brought into view. Tells nobody. Several ids: all are marked, the last is open. */
    choose(id) { const next = [id ?? []].flat(), now = next.at(-1) ?? null; if (String(next) === String(chosen) && now === (opened ?? now)) return; chosen = next; if (now !== opened) { opened = now; cardTall = 0; fixes.clear(); } holding(() => { note(); if (isOpen) { glide(); lay(); if (now !== null) bring(now, "middle"); } }); },
    /** From the drawing: the row under the hand. It is tinted if it is in sight; the list does not scroll. */
    point(id) { hint(id ?? null); },
    open(from, { quiet = false, keyboardList = false } = {}) {
      if (!isOpen && keyboardList) returnView = { left: scrollX, top: scrollY, behavior: "instant" };
      if (shown && shown !== api) shown.close(false, true); parked.delete(forget); by = from ?? api.opener; if (isOpen) return; isOpen = true; shown = api; if (!el.isConnected) layer().append(el); el.hidden = false; by?.setAttribute("aria-expanded", "true"); arrange(); room();
      if (opened !== null) { bring(opened, "middle"); reveal(opened); } document.fonts?.ready.then(() => { if (isOpen) holding(() => { inked.clear(); measure(); lay(); if (opened !== null) bring(opened, "middle"); }); }); if (!quiet) (keyboardList || fine.matches ? line.input : el).focus({ preventScroll: true }); api.onopen?.(true);
    },
    close(back = false, replaced = false) { if (!isOpen) return;
      const opener = by, viewport = returnView;
      const inside = el.contains(document.activeElement); isOpen = false; if (replaced) parked.add(forget); else for (const f of [forget, ...parked]) f(); full = false; shown = null; closeSheet(); el.hidden = true; by?.setAttribute("aria-expanded", "false"); room(); hint(null);
      returnView = null;
      api.onopen?.(false);
      if (!replaced && (back || inside) && opener?.isConnected) {
        // The title hides its list button while open. Let the page restore it first.
        if (viewport) requestAnimationFrame(() => {
          if (shown) return;
          opener.focus({ preventScroll: true });
          window.scrollTo(viewport);
        });
        else opener.focus({ preventScroll: true });
      }
    },
    toggle(from) { isOpen ? api.close(true) : api.open(from); }, onopen: null,
  };
  return api;
}
