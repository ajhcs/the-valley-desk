import { unavailableSelection } from "../pricing/selection.js";
import { drugsFor } from "../pricing/lookup.js";
import { q, createState, h, s, fmt, ready, fail, announce, COUNTIES } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as findLine, link, mend } from "../shared/corner.js";
import { list, key, answer, say, who, gap, download, copyId } from "../shared/evidence.js";
import { build, LINES, UNCLEAR, insurerShort, insurerName, filedName } from "./data.js";
import { plan, heights, runs, wide, soft, lines, cut } from "./plan.js";

const app = document.querySelector("#app"), HOME = { hospitals: ["facility:390027", "facility:390111", "facility:390174", "facility:310014"], line: "medicare_advantage", insurer: "", look: "", all: "", out: "", list: "" }, MOST = 5, LEAST = 2;
const state = createState(HOME), calm = matchMedia("(prefers-reduced-motion: reduce)");
const NOTFOUND = gap("na", "not found"), NODATE = gap("unreported", "no date given");
let away = "", B, st, V, L, drawn = false, acts, rest0 = new Map(), every = false;
const WORDS = ["none", "one", "two", "three", "four", "five"], and = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`), ccn = (id) => id.replace("facility:", "");
/** Names in a sentence, each kept whole and free to break between. */
const series = (a) => a.reduce((t, x, i) => (i ? (i === a.length - 1 ? say`${t} and ${x}` : say`${t}, ${x}`) : say`${x}`), "");
const ins = (n) => `${n} ${n === 1 ? "insurer" : "insurers"}`, hos = (n) => `${n} ${n === 1 ? "hospital" : "hospitals"}`, call = (p) => insurerShort(p, st.line);
/** "Apr 13 to Nov 8, 2026": the year once when both ends share it. */
const span = (a, b) => (a === b ? say`${fmt.date(a)}` : say`${a.slice(0, 4) === b.slice(0, 4) ? fmt.date(a).replace(/, \d+$/, "") : fmt.date(a)} to ${fmt.date(b)}`);
/** The dates of the files compared, and any file that gives none. */
function datesOf(some) { const d = some.flatMap((x) => [x.first, x.last]).filter(Boolean).sort(), no = some.filter((x) => !x.last).map((x) => x.short); return !d.length ? "no file date given" : no.length ? say`files dated ${span(d[0], d.at(-1))}, no date given for ${series(no)}` : say`files dated ${span(d[0], d.at(-1))}`; }
const day = (x) => (x.last ? (x.first === x.last ? fmt.date(x.last) : `${fmt.date(x.first)} to ${fmt.date(x.last)}`) : "no date given");

/* ---------- what is true of the present choice ---------- */
function view() {
  const line = st.line, four = st.hospitals.map((id) => B.H.get(ccn(id))), can = four.filter((x) => x.reads), all = [...B.H.values()].filter((x) => x.reads);
  const row = (p) => { const on = four.map((x) => B.has(x.ccn, line, p)), k = on.filter(Boolean).length; return { p, on, k, total: all.filter((x) => B.has(x.ccn, line, p)).length, shared: p !== UNCLEAR && can.length > 1 && k === can.length, name: insurerShort(p, line) }; };
  const pattern = (r) => r.on.map((x) => (x ? "0" : "1")).join("");
  const rows = B.insurers(line).map(row).sort((a, b) => b.k - a.k || pattern(a).localeCompare(pattern(b)) || b.total - a.total || a.name.localeCompare(b.name));
  if (all.some((x) => B.has(x.ccn, line, UNCLEAR))) rows.push(row(UNCLEAR));
  const shared = rows.filter((r) => r.shared), count = (x) => B.named(x.ccn, line).length;
  const without = four.map((x) => { const left = can.filter((y) => y !== x); return x.reads && left.length > 1 ? rows.filter((r) => r.p !== UNCLEAR && left.every((y) => B.has(y.ccn, line, r.p))).length : null; });
  const others = all.filter((x) => !four.includes(x)), size = {}; for (const x of others) { x.band = !count(x) ? "No rates" : x.group || "Others"; size[x.band] = x.band === "No rates" ? -1 : x.band === "Others" ? 0 : (size[x.band] ?? 0) + 1; }
  others.sort((a, b) => size[b.band] - size[a.band] || a.band.localeCompare(b.band) || count(b) - count(a) || a.name.localeCompare(b.name));
  /** The insurers that would be in common with this hospital left out. */
  const would = (k) => rows.filter((r) => r.p !== UNCLEAR && can.every((y) => y.ccn === k || B.has(y.ccn, line, r.p)));
  return { line, four, can, all, rows, shared, without, others, count, would, blind: [...B.H.values()].filter((x) => !x.reads) };
}

/* ---------- the parts that stay ---------- */
const lineWord = h("button", { type: "button", class: "k-word", id: "line", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => lineSheet() });
const title = h("h1", {}, lineWord, " insurers in hospital price files"), line = answer(), ask = h("div", { id: "answer" }, line.el), sheets = h("div", { id: "sheets" }), heads = h("div", { id: "heads" }), field = h("div", { id: "rows", role: "group", "aria-label": "Insurers" }), foot = h("div", { id: "foot" }), others = h("div", { id: "others" }), keys = h("div", { id: "key" }), legend = key({ items: [] });
const plus = h("button", { type: "button", id: "add", "aria-label": "Add a hospital", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => hospitalSheet(plus, null) }, s("svg", { width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true" }, s("path", { d: "M8 2v12M2 8h12", stroke: "currentColor", "stroke-width": 1.75, fill: "none" })));
keys.append(legend.el);
const basis = h("p", { class: "basis" });
ask.append(basis);
function classification() {
  const hup = V.can.find(x => x.ccn === "390111");
  return (hup ? `HUP names payers for ${hup.named} of ${hup.drugs} drugs across plan types. ` : "")
    + "We leave out names that do not establish coverage. Network status is unknown.";
}
const sheetOf = new Map(), headOf = new Map(), footOf = new Map(), rowOf = new Map(), px = (v) => `${Math.round(v * 100) / 100}px`;
const put = (el, o) => { for (const [k, v] of Object.entries(o)) el.style[k] = typeof v === "number" ? px(v) : v; return el; };
/** Set the starting place, then let the style's transition carry it to the new one. */
const from = (el, a, b) => { if (drawn && !calm.matches && a) { el.classList.add("still"); put(el, a); void el.offsetWidth; el.classList.remove("still"); } put(el, b); };
const leave = (el, to) => { if (!drawn || calm.matches) return el.remove(); el.classList.add("gone"); if (to) put(el, to); setTimeout(() => el.remove(), 560); };

function draw(move = true) {
  V = view(); away = ccn(st.out); const held = document.activeElement?.dataset?.out; app.classList.toggle("still", !move || !drawn);
  L = plan({ W: app.clientWidth, H: innerHeight, n: V.four.length, others: V.others, more: V.four.length < MOST, all: !!st.all }); app.classList.toggle("wide", L.rest);
  app.classList.toggle("phone", L.phone); line.el.classList.add("ev-small"); app.style.setProperty("--k-margin", px(L.M));
  lineWord.textContent = LINES[st.line]; document.title = `${LINES[st.line]} insurers in hospital price files`;
  basis.textContent = classification();
  tell(); put(title, { left: L.M, top: L.title, maxWidth: L.W - 2 * L.M });
  put(ask, { left: L.M, top: L.title + title.offsetHeight + (L.phone ? 10 : 14), width: L.W - 2 * L.M });
  const above = Math.max(L.title + title.offsetHeight, ask.offsetTop + ask.offsetHeight) + (L.phone ? 20 : 24);

  /* hospitals: a posted price file each, its name at the top */
  const was = rest0, H = new Map(), trio = V.can.length > 2; let headTall = 0, named = 0; heads.classList.toggle("trio", trio);
  V.four.forEach((x, i) => { let el = headOf.get(x.ccn); if (!el) { el = headFor(x); headOf.set(x.ccn, el); heads.append(el); } put(el, { width: L.cw }); el.style.removeProperty("--named"); named = Math.max(named, el.firstChild.offsetHeight); H.set(x.ccn, i); });
  if (L.phone) for (const el of headOf.values()) headTall = Math.max(headTall, el.offsetHeight); else { headTall = 12 + named + 10 + (trio ? 96 : L.rest ? 80 : 60) + 4; heads.style.setProperty("--named", px(named)); }
  const y0 = above + headTall + 8, open = openRow(), tops = []; heights(L, y0, V.rows, open, tallest()); let y = y0; const gapAfter = (r, n) => (n && (n.p === UNCLEAR || (r.shared && !n.shared)) ? 8 : 0);
  V.rows.forEach((r, i) => { const tall = r.p === st.insurer ? open : r.shared ? L.big : L.small; tops.push([y, tall]); y += tall + gapAfter(r, V.rows[i + 1]); }); const end = y + 8;
  V.four.forEach((x, i) => {
    const X = L.x[i], old = was.get(x.ccn), place = { left: X, top: above, width: L.cw, height: end - above }; let el = sheetOf.get(x.ccn);
    if (!el) { el = h("div", { class: `sheet${x.reads ? "" : " blind"}` }, s("svg", { width: 14, height: 14, "aria-hidden": "true" }, s("path", { class: "back", d: "M0 0H14V14Z" }), s("path", { class: "fold", d: "M0 0V14H14Z" }))); sheetOf.set(x.ccn, el); sheets.append(el); from(el, old !== undefined ? { ...place, left: old, width: L.pitch } : null, place); } else put(el, place);
    const hd = headOf.get(x.ccn), start = old !== undefined && !hd.style.left ? old : null; if (hd.style.left || start === null) put(hd, { left: X, top: above }); else from(hd, { left: start, top: above, opacity: "0" }, { left: X, top: above, opacity: "1" }); const figures = [h("b", {}, x.reads ? String(V.count(x)) : "–"), trio ? (V.without[i] === null ? h("b", {}, "–") : outButton(x, V.without[i])) : ""];
    if (!L.phone) { const old = footOf.get(x.ccn); if (old) { old.remove(); footOf.delete(x.ccn); } hd.lastChild.replaceChildren(...figures); return; } hd.lastChild.replaceChildren();
    let f = footOf.get(x.ccn); if (!f) { f = h("div", { class: "under", "data-under": x.ccn }); footOf.set(x.ccn, f); foot.append(f); f.classList.add("still"); put(f, { left: X, top: end + 6 }); void f.offsetWidth; f.classList.remove("still"); } put(f, { left: X, top: end + 6, width: L.cw });
    f.replaceChildren(...figures, h("span", { class: "read" }, readOf(x).replace(" drugs", "")));
  });
  for (const m of [sheetOf, headOf, footOf]) for (const [k, el] of m) if (!H.has(k)) { m.delete(k); m === sheetOf ? leave(el, L.rest && L.at.has(k) ? { left: L.at.get(k), width: L.pitch } : null) : el.remove(); }
  labels(end, above, headTall, named); reasons(y0);

  /* insurers: one card each, laid across the files that name it */
  const live = new Set(), passing = drawn && move && !calm.matches ? movers([...rowOf.keys()].filter((p) => V.rows.some((r) => r.p === p)).sort((a, b) => parseFloat(rowOf.get(a).el.style.top) - parseFloat(rowOf.get(b).el.style.top)), V.rows.map((r) => r.p)) : new Set();
  V.rows.forEach((r, i) => {
    live.add(r.p); let R = rowOf.get(r.p); const [top, tall] = tops[i];
    if (!R) { R = rowFor(r.p); rowOf.set(r.p, R); field.append(R.el); put(R.el, { top }); R.el.classList.add("still"); void R.el.offsetWidth; R.el.classList.remove("still"); }
    const is = r.p === st.insurer; put(R.el, { top, height: tall }); R.el.style.zIndex = is ? 3 : passing.has(r.p) ? 0 : r.shared ? 2 : 1; R.el.className = `row${r.shared ? " shared" : r.k ? "" : " nobody"}${is ? " open" : ""}${r.p === UNCLEAR ? " unclear" : ""}${passing.has(r.p) ? " passing" : ""}`; R.name.textContent = r.name; R.total.textContent = L.within ? `${r.total} of ${V.all.length}` : r.total;
    put(R.name, L.phone ? { left: 6, width: L.W - 2 * L.M - 90, top: 3 } : { left: 0, width: L.name - 16, top: is ? 9 : (tall - 21) / 2 }); put(R.total, { left: L.count - L.M - (L.within ? 96 : 90), top: L.phone ? 3 : is ? 9 : (tall - 21) / 2 });
    const cy = L.phone ? 26 : r.shared && tall > 30 ? 2 : 3, ch = L.phone ? 16 : tall - 2 * cy - (r.p !== st.insurer ? 0 : 32), spans = runs(r.on, L, r.p === UNCLEAR);
    for (const [k, c] of R.cells) if (!H.has(k)) { R.cells.delete(k); leave(c, L.rest && L.at.has(k) ? { left: L.at.get(k) - L.M, width: L.pitch - 2 } : null); }
    V.four.forEach((x, j) => {
      let c = R.cells.get(x.ccn); const sp = spans[j]; if (!sp) { if (c) { R.cells.delete(x.ccn); leave(c); } return; }
      const place = { left: sp.x - L.M, width: sp.w, top: cy, height: ch }; if (!c) { c = h("div", { class: "card" }); c.dataset.hospital = x.ccn; R.cells.set(x.ccn, c); R.el.append(c); const old = was.get(x.ccn); from(c, old !== undefined ? { ...place, left: old - L.M, width: Math.max(2, L.pitch - 2) } : null, place); } else put(c, place);
      c.classList.toggle("first", sp.first); c.classList.toggle("last", sp.last); written(c, x, r, sp, ch, is);
    });
    R.ticks.setAttribute("d", L.rest ? V.others.filter((x) => B.has(x.ccn, st.line, r.p)).map((x) => `M${(L.at.get(x.ccn) - L.M).toFixed(1)} 0h${(L.pitch - 2).toFixed(1)}v60h-${(L.pitch - 2).toFixed(1)}z`).join("") : "");
    put(R.svg, { top: 3 + (is ? 6 : 0), height: is ? 18 : tall - 6 });
    put(R.hit, { width: L.phone ? L.W - 2 * L.M : L.x.at(-1) + L.cw - L.M, height: is ? (L.phone ? 60 : 38) : tall });
    R.hit.setAttribute("aria-expanded", is); R.hit.setAttribute("aria-label", `${r.p === UNCLEAR ? "Insurer or coverage unclear" : r.name}: ${r.k ? `drug rates at ${and(V.four.filter((_, j) => r.on[j]).map((x) => x.short))}` : "no drug rates at these"}; ${r.total} of ${V.all.length} hospitals`);
    R.hit.tabIndex = r.p === (st.insurer || V.rows[0]?.p) ? 0 : -1; R.more.hidden = !is; R.filed?.remove(); if (is) { R.more.replaceChildren(...moreFor(r)); put(R.more, { left: L.phone ? 0 : L.x[0] - L.M, top: tall - (L.phone ? 34 : 30) }); if (L.phone) R.el.append(R.filed = put(filedLines(r), { top: 48, width: L.W - 2 * L.M })); }
  });
  for (const [p, R] of rowOf) if (!live.has(p)) { rowOf.delete(p); leave(R.el); }
  clearTimeout(sorting); if (calm.matches || !move || !drawn) inOrder(); else sorting = setTimeout(inOrder, 640); clearTimeout(passed); if (passing.size) passed = setTimeout(() => { for (const R of rowOf.values()) R.el.classList.remove("passing"); }, 470); still = pointer;
  if (L.more) put(plus, { left: L.x.at(-1) + L.cw + 8, top: above, width: L.plus, height: 40 }); plus.hidden = !L.more;
  columns(above, y0, end); explain(); leftOut(ccn(st.out)); if (held) app.querySelector(`[data-out="${held}"]`)?.focus({ preventScroll: true });
  rest0 = new Map(V.others.map((x) => [x.ccn, L.rest ? L.at.get(x.ccn) : undefined]).filter((x) => x[1] !== undefined)); drawn = true;
}
/** The number under a hospital: how many insurers the others have in common. Pointing at it shows them on the bars, pressing it keeps them. */
const outButton = (x, n) => h("button", { type: "button", class: `out${n > V.shared.length ? " gain" : ""}`, "data-out": x.ccn, "aria-pressed": String(st.out === x.id), "aria-label": `${n} in common if ${x.short} is left out`, onclick: () => state.set({ out: st.out === x.id ? "" : x.id, insurer: "" }), ...points(() => leftOut(x.ccn)), onpointerleave: () => leftOut(ccn(st.out)), onfocus: (e) => e.target.matches(":focus-visible") && leftOut(x.ccn), onblur: () => leftOut(ccn(st.out)) }, h("span", {}, String(n)));
function leftOut(k) {
  away = k; const now = k ? new Set(V.would(k).map((r) => r.p)) : null;
  for (const m of [sheetOf, headOf]) for (const [c, el] of m) el.classList.toggle("away", c === k);
  for (const [p, R] of rowOf) { R.el.classList.toggle("would", !!now?.has(p)); for (const [c, el] of R.cells) el.classList.toggle("away", c === k); }
  tell(); explain();
}
/** The rows are read in the order they are seen. A row that is moved in the page would lose its motion, so this waits for it to end. */
let sorting, passed;
/** The rows that have to pass others on the way to their new place. Their words are away while they do, so no two names cross. */
function movers(was, now) {
  const at = now.filter((p) => was.includes(p)).map((p) => [p, was.indexOf(p)]), best = []; at.forEach(([, v], i) => { let b = [1, -1]; for (let j = 0; j < i; j++) if (at[j][1] < v && best[j][0] + 1 > b[0]) b = [best[j][0] + 1, j]; best.push(b); });
  let k = best.reduce((m, b, i) => (m < 0 || b[0] > best[m][0] ? i : m), -1); const stay = new Set(); while (k >= 0) { stay.add(at[k][0]); k = best[k][1]; } return new Set(at.map((x) => x[0]).filter((p) => !stay.has(p)));
}
/** A mark that slides under a pointer at rest is not being pointed at. */
let pointer = "", still = null; const where = (e) => `${e.clientX},${e.clientY}`; addEventListener("pointermove", (e) => { pointer = where(e); if (pointer !== still) still = null; }, true);
const points = (run) => { const go = (e) => { if (e.pointerType !== "touch" && where(e) !== still) run(); }; return { onpointerenter: go, onpointermove: go }; };
function inOrder() {
  const want = V.rows.map((r) => rowOf.get(r.p).el); if (want.every((el, i) => field.children[i] === el)) return; const at = document.activeElement; app.classList.add("still"); field.append(...want); if (field.contains(at)) at.focus({ preventScroll: true, focusVisible: at.matches(":focus-visible") }); void app.offsetWidth; requestAnimationFrame(() => app.classList.remove("still"));
}
/** On a phone the columns are too narrow to read a filed name in, so the open insurer lists them, a hospital to a line. */
const filedLines = (r) => h("dl", { class: "filed" }, V.four.filter((x, j) => r.on[j]).map((x) => { const all = B.at(x.ccn, st.line, r.p); const same = all[0].name === all[1]?.name; return h("div", {}, h("dt", {}, x.short), h("dd", {}, all.slice(0, 2).map((n) => h("p", {}, `${filedName(n.name)}, ${same ? `${filedName(n.plan)}, ` : ""}`, h("b", {}, `${n.drugs} ${n.drugs === 1 ? "drug" : "drugs"}`))), all.length > 2 ? h("p", {}, `and ${all.length - 2} more`) : null)); }));
/** How tall the open insurer has to be: its filed names, measured where they will stand. */
function openRow() {
  const r = V.rows.find((x) => x.p === st.insurer); if (!r) return 0; const spans = runs(r.on, L, r.p === UNCLEAR);
  const tall = Math.max(0, ...V.four.map((x, j) => { if (!spans[j]) return 0; const box = h("div", { class: "card probe", style: { width: px(spans[j].w) } }, h("div", { class: "written full" }, fullNames(x, r))); app.append(box); const t = box.firstChild.offsetHeight; box.remove(); return t; }));
  if (L.phone) { const box = filedLines(r); put(box, { width: L.W - 2 * L.M }); app.append(box); const t = box.offsetHeight; box.remove(); return 48 + t + 40; }
  return 6 + Math.max(tall + 14, 34) + 34;
}
/** The name in the file, with the plan's own name only where the first alone would read the same twice. */
const fullNames = (x, r) => { const all = B.at(x.ccn, st.line, r.p), few = all.slice(0, 2), same = few.length === 2 && few[0].name === few[1].name; return [few.map((n) => h("p", {}, h("span", {}, soft(filedName(n.name) + (same ? `, ${filedName(n.plan)}` : ""))), h("b", {}, `${n.drugs} ${n.drugs === 1 ? "drug" : "drugs"}`))), all.length > 2 ? h("p", {}, `and ${all.length - 2} more ${all.length === 3 ? "name" : "names"}`) : null]; };
/** What the longest name on a shared card needs: two lines, or three. */
const nameOn = (x, r, w, n) => { const names = [...new Set(B.at(x.ccn, st.line, r.p).map((m) => filedName(m.name)))]; return names.find((t) => wide(t, 13) <= w) ?? names.find((t) => lines(t, w) <= n) ?? cut(names[0], w, n); };
const tallest = () => (Math.max(1, ...V.rows.filter((r) => r.shared && r.p !== st.insurer).flatMap((r) => { const sp = runs(r.on, L); return V.four.map((x, j) => (sp[j] ? lines(nameOn(x, r, sp[j].text, 3), sp[j].text) : 1)); })) > 2 ? 51 : 40);
function written(c, x, r, sp, tall, is) {
  if (is && !L.phone) return c.replaceChildren(h("div", { class: "written full" }, fullNames(x, r)));
  if (!r.shared || tall < 15 || L.phone) return c.replaceChildren(); c.replaceChildren(h("div", { class: `written${tall < 33 ? " tight" : ""}` }, h("span", {}, soft(nameOn(x, r, sp.text, Math.max(1, Math.floor(tall < 33 ? tall / 14 : (tall - 1) / 15)))))));
}
function moreFor(r) {
  const n = V.four.reduce((t, x) => t + (B.at(x.ccn, st.line, r.p)?.length ?? 0), 0);
  return [n ? h("button", { type: "button", class: "ev-act", id: "to-names", onclick: () => showList("names") }, `${n} filed ${n === 1 ? "name" : "names"}`) : null, h("button", { type: "button", class: "ev-act", id: "to-hospitals", onclick: () => showList("hospitals") }, `${r.total} of ${hos(V.all.length)}`)].filter(Boolean);
}
/** For the most used drugs the data names the insurer; for the rest it holds one combined rate, so this share limits every count below it. */
const readOf = (x) => (x.drugs ? `${x.named} of ${x.drugs} drugs` : "–");
function headFor(x) {
  const b = h("button", { type: "button", class: "k-word", "data-hospital": x.ccn, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `${x.name}. Change`, onclick: () => hospitalSheet(b, x) }, soft(x.short));
  return h("div", { class: "head" }, b, h("p", {}, x.last ? fmt.date(x.last) : x.fs.length ? "no date given" : "no file"), h("p", { class: "read" }, readOf(x)), h("div", { class: "figures", "data-under": x.ccn }));
}
function rowFor(p) {
  const name = h("span", { class: "name" }), total = h("span", { class: "total", "data-total": p }), ticks = s("path"), svg = s("svg", { class: "ticks", preserveAspectRatio: "none", "aria-hidden": "true" }, ticks), more = h("div", { class: "more", hidden: true });
  const hit = h("button", { type: "button", class: "hit", "data-insurer": p, onclick: () => state.set({ insurer: st.insurer === p ? "" : p, look: "", out: "" }), ...points(() => rowOf.get(p)?.el.classList.contains("at") || lit(p)), onpointerleave: () => lit(null), onfocus: () => hit.matches(":focus-visible") && lit(p), onblur: () => lit(null),
    onkeydown: (e) => { const all = V.rows.map((r) => r.p), i = all.indexOf(p), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (to === undefined || !all[to]) return; e.preventDefault(); rowOf.get(all[to]).hit.focus(); } });
  const el = h("div", { class: "row" }, name, total, svg, hit, more); return { el, name, total, svg, ticks, hit, more, cells: new Map() };
}
function lit(p, quiet) { for (const [k, R] of rowOf) R.el.classList.toggle("at", k === p); if (!quiet && lists.insurers) lists.insurers.point(p); }

/* the figures under each file, named at the left */
const labelA = h("p", { class: "label" }), labelB = h("p", { class: "label" }), labelC = h("p", { class: "label" }), allWord = h("button", { type: "button", class: "k-word", id: "all", onclick: () => state.set({ all: st.all ? "" : "1", look: "" }) }), labelD = h("p", { class: "label" }, "Insurers named for"), dated = h("p", { class: "label", id: "dated" }, "Price file dated"); heads.append(dated, labelD, labelA, labelB, labelC);
function labels(end, above, headTall, named) {
  const trio = V.can.length > 2; labelA.textContent = "Insurers with rates"; labelB.textContent = "In common if left out"; labelB.hidden = !trio;
  if (L.phone) { put(labelA, { left: L.M, top: end + 8, width: 200 }); put(labelB, { left: L.M, top: end + 50, width: 220 }); put(labelD, { left: L.M, top: end + (trio ? 104 : 50), width: 220 }); }
  else [dated, labelD, labelA, labelB].forEach((el, i) => put(el, { left: L.M, top: above + 12 + named + 10 + i * 20 + (i > 2 ? 9 : i > 1 ? 2 : 0), width: L.name - 16 }));
  foot.classList.toggle("trio", trio); L.foot = end + (L.phone ? (trio ? 148 : 96) : 0);
  dated.hidden = L.phone; labelC.hidden = L.within; labelC.replaceChildren(...(L.phone ? ["Hospitals", h("br"), `of ${V.all.length}`] : ["Hospitals", h("br"), "naming it", h("br"), L.wide ? allWord : `of all ${V.all.length}`])); allWord.textContent = `of all ${V.all.length}`; allWord.setAttribute("aria-expanded", String(L.rest)); allWord.setAttribute("aria-label", `${L.rest ? "Hide" : "Show"} the other ${V.others.length} of ${V.all.length} hospitals`); labelC.classList.add("count"); put(labelC, { left: L.count - 76, top: above + headTall - (L.phone ? 38 : 62), width: 76 });
}

/** A hospital whose insurers the data does not name says so on its own empty sheet. */
function reasons(y0) { for (const x of V.four) { if (x.reads) continue; const el = sheetOf.get(x.ccn); let p = el.querySelector("p"); if (!p) { p = h("p", {}, x.why); el.append(p); } p.hidden = L.phone; put(p, { top: y0 - parseFloat(el.style.top) + 4 }); } }

/* the other hospitals: one thin column each */
const cols = h("div", { id: "cols", role: "group", "aria-label": "Other hospitals" }), colHead = h("div", { id: "colhead" }), groups = s("svg", { id: "groups", "aria-hidden": "true" }); others.append(cols, groups, colHead);
let colOf = new Map();
function columns(above, y0, end) {
  others.hidden = !L.rest; if (!L.rest) return;
  const keep = colOf; colOf = new Map();
  V.others.forEach((x, i) => {
    const b = keep.get(x.ccn) ?? h("button", { type: "button", class: "col", "data-look": x.ccn, onclick: () => state.set({ look: st.look === x.id ? "" : x.id, insurer: "" }), ...points(() => over(x.ccn)), onpointerleave: () => over(null), onfocus: () => b.matches(":focus-visible") && over(x.ccn), onblur: () => over(null), onkeydown: (e) => { const all = V.others.map((o) => o.ccn), n = all.indexOf(x.ccn), to = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: all.length - 1 }[e.key]; if (to === undefined || !all[to]) return; e.preventDefault(); colOf.get(all[to]).focus(); } });
    keep.delete(x.ccn); colOf.set(x.ccn, b); b.classList.toggle("on", st.look === x.id); b.setAttribute("aria-pressed", st.look === x.id); b.setAttribute("aria-label", `${x.name}: ${about(x)}`); b.tabIndex = (st.look ? st.look === x.id : !i) ? 0 : -1;
    put(b, { left: L.at.get(x.ccn) - 1, top: y0 - 6, width: L.pitch, height: end - y0 + 6 }); if (!b.isConnected) cols.append(b);
  });
  for (const b of keep.values()) b.remove();
  const g = []; for (const x of V.others) { const last = g.at(-1), X = L.at.get(x.ccn); if (last?.name === x.band) last.b = X + L.pitch - 2; else g.push({ name: x.band, a: X, b: X + L.pitch - 2 }); }
  // every system is named at every width: the names stand aslant, each over its own group
  put(groups, { left: L.rx, top: y0 - 84, width: L.count - L.rx, height: 78 }); const mid = g.map((v) => Math.min((v.a + v.b) / 2 - L.rx + 2, L.count - L.rx - wide("Hospitals", 13) - 28)); for (let i = mid.length - 2; i >= 0; i--) mid[i] = Math.min(mid[i], mid[i + 1] - 22); // two names never touch
  groups.replaceChildren(...g.flatMap((v, i) => [s("path", { d: `M${(v.a - L.rx).toFixed(1)} 74.5H${(v.b - L.rx).toFixed(1)}` }), s("text", { transform: `translate(${mid[i].toFixed(1)} 68) rotate(-62)` }, v.name)]));
  put(colHead, { left: L.rx, top: above, width: L.count - L.rx }); over(null);
}
let saidOf = "";
const both = (x) => V.shared.filter((r) => B.has(x.ccn, st.line, r.p)), about = (x) => (V.count(x) ? `${ins(V.count(x))}${V.shared.length ? `, ${both(x).length} of the ${V.shared.length} in common` : ""}` : `no ${LINES[st.line]} rates`);
/** The space above the thin columns names them, or the one being looked at. */
function over(k) {
  const x = B.H.get(k ?? ccn(st.look)); for (const [id, b] of colOf) b.classList.toggle("at", id === k);
  const now = `${x?.ccn}|${k}|${V.four.map((y) => y.ccn)}|${st.line}`; if (now === saidOf) return; saidOf = now;
  if (!x || !L.rest) return colHead.replaceChildren(h("p", { class: "who" }, `${V.others.length} others in the nine counties`), h("p", {}, `${V.blind.filter((y) => !V.four.includes(y)).length} more with no insurer’s drug rates found`));
  const full = V.four.length >= MOST;
  colHead.replaceChildren(h("p", { class: "who" }, wide(x.name, 16, true) < L.count - L.rx - 50 ? x.name : x.short, !k && !full ? h("button", { type: "button", class: "ev-act", id: "bring", "aria-label": `Add ${x.short}`, onclick: () => add(x) }, "Add") : ""), h("p", {}, `${x.place}, ${about(x)}`));
}
/** A hospital that joins stands where it breaks the fewest cards; at the end when nothing is gained. The others keep their order. */
const broken = (ids) => [...B.insurers(st.line), UNCLEAR].reduce((n, p) => { const on = ids.map((id) => B.has(ccn(id), st.line, p)); return n + Math.max(0, on.filter((x, i) => x && !on[i - 1]).length - 1); }, 0);
const joined = (id) => { let best = null; for (let i = st.hospitals.length; i >= 0; i--) { const ids = st.hospitals.toSpliced(i, 0, id), n = broken(ids); if (!best || n < best.n) best = { ids, n }; } return best.ids; };
const add = (x) => { if (st.hospitals.length < MOST) state.set({ hospitals: joined(x.id), look: "", out: "" }); };

/* ---------- what it says ---------- */
/** Which hospitals an insurer has to be at to be in common, in words. */
const every4 = () => (V.can.length < V.four.length ? `the other ${WORDS[V.can.length]}` : V.can.length === 2 ? "both" : `all ${WORDS[V.can.length]}`);
const unclear = () => V.four.reduce((n, x) => n + (B.at(x.ccn, st.line, UNCLEAR)?.length ?? 0), 0);
/** One line under the title: what is counted, or the insurer that is open. */
function tell() {
  if (away && B.H.get(away)) { const n = V.would(away).length; return line.set(say`${n ? h("button", { type: "button", class: "ev-act count", onclick: () => showList("insurers") }, ins(n)) : who("No insurer", "var(--viz-1)")} named with drug rates in the other ${WORDS[V.can.length - 1]} files, ${B.H.get(away).short} left out`); }
  const r = V.rows.find((x) => x.p === st.insurer), look = !L.rest && B.H.get(ccn(st.look)), blue = (t) => who(t, "var(--viz-1)"), n = V.shared.length;
  if (r?.p === UNCLEAR) return line.set(say`${say([`Insurer or coverage unclear, not counted: ${unclear() || "no"} filed ${unclear() === 1 ? "name" : "names"}`])}`);
  if (r) return line.set(say`${r.shared ? blue(insurerName(r.p, st.line)) : who(insurerName(r.p, st.line), "var(--text)")}: drug rates in the price files of ${say([`${r.k} of ${hos(V.can.length)}`.replace(/ (?=of|hosp)/g, "\u00a0")])}`);
  if (V.can.length < 2) return line.set(say`${say([V.can.length ? `Only ${V.can[0].short} posts insurers’ drug rates` : "None of these hospitals posts insurers’ drug rates"])}`);
  if (look) return line.set(say`${say([`${look.short}: ${about(look)}`])}`);
  const open = h("button", { type: "button", class: "ev-act count", "aria-label": `${ins(n)}, open the list`, onclick: () => showList("insurers") }, ins(n));
  line.set(say`${n ? open : blue("No insurer")} named with drug rates in ${every4()} files`);
}
/** The answer as it can be cited, from the same rows as the drawing. */
function cite() {
  const r = V.rows.find((x) => x.p === st.insurer), l = LINES[st.line], n = V.shared.length, full = (p) => insurerName(p, st.line).replace(/, (a .+)$/, " ($1)"), look = B.H.get(ccn(st.look)), blind = V.four.filter((x) => !x.reads), dated = (x) => `${x.name} (${x.last ? `${x.fs.length > 1 ? "files" : "file"} dated ${day(x)}` : "no file date given"})`, un = unclear();
  const main = V.can.length < 2 ? `${V.can.length ? `Only ${dated(V.can[0])} posts` : "None of the hospitals compared posts"} drug rates by insurer.`
    : `${n || "No"} ${l} ${n === 1 ? "insurer has" : "insurers have"} posted drug rates in the price files of ${V.can.length === 2 ? "both" : `all ${WORDS[V.can.length]} of`} ${and(V.can.map(dated))}${n ? `: ${and(V.shared.map((x) => full(x.p)))}` : ""}.`;
  const gains = V.four.flatMap((x, i) => (V.without[i] > n ? [`${V.without[i]} without ${x.short}`] : []));
  return [main, classification(), V.can.length > 2 && gains.length && `Leaving one hospital out, the number in common is ${and(gains)}.`,
    r && r.p !== UNCLEAR && `${full(r.p)}: rates at ${r.k ? and(V.four.filter((_, j) => r.on[j]).map((x) => x.short)) : "none of these"}, and at ${r.total} of the ${V.all.length} hospitals with an insurer’s drug rates.`,
    look && `${look.name}: ${about(look)}.`,
    blind.length && `Not compared: ${blind.map((x) => `${x.name}, ${x.why}`).join("; ")}.`,
    un && `Not counted: ${un} filed ${un === 1 ? "name" : "names"} with the insurer or coverage unclear.`,
    `${(() => { const some = V.can.filter((x) => x.named < x.drugs); return some.length ? `The data names payers for ${and(some.map((x) => `${x.named} of ${x.drugs} drugs at ${x.short}`))}. ` : ""; })()}Posted rates do not show which insurers are in network. ${V.all.length} of ${B.H.size} open hospitals in the nine counties around Philadelphia have an insurer’s drug rates in the data. Price files posted by each hospital, collected by the Valley Desk Data Commons, December 24, 2026.`].filter(Boolean).join(" ");
}
function explain() {
  const box = (cls) => h("i", { class: cls }), blind = V.four.some((x) => !x.reads), all = away ? `the other ${WORDS[V.can.length - 1]}` : V.can.length === 2 ? "both" : `all ${WORDS[V.can.length] ?? ""}`;
  legend.items([...(V.shared.length || (away && V.would(away).length) ? [{ id: "all", name: `In common: drug rates in ${all} files`, mark: box("shared") }] : []), { id: "some", name: V.can.length < 2 ? "Drug rates" : V.can.length === 2 ? "Rates in one" : "Rates in some", mark: box("some") }, { id: "none", name: "No drug rate found", mark: box("none") }, ...(blind ? [{ id: "blind", name: "No insurer named in the data", mark: box("blind") }] : [])]);
  put(keys, { left: L.M, top: L.foot + (L.phone ? 12 : 10), width: L.phone ? L.W - 2 * L.M : L.W - 2 * L.M - 190 }); const y = keys.offsetTop + keys.offsetHeight; app.style.height = px(Math.max(innerHeight, y + (L.phone ? 60 : 20)));
}

/* ---------- choices ---------- */
const pick = (patch) => { closeSheet(true); state.set(patch); };
function lineSheet() {
  const n = (l) => { const can = V.can; return B.insurers(l).filter((p) => can.every((x) => B.has(x.ccn, l, p))).length; };
  openSheet(lineWord, h("div", { class: "lines", role: "dialog", "aria-label": "Kind of coverage" }, Object.entries(LINES).map(([l, t]) => h("button", { type: "button", class: "k-row", "data-line": l, "aria-pressed": String(l === st.line), onclick: () => pick({ line: l, insurer: "" }) }, h("span", {}, t), h("span", {}, `${n(l)} in common`)))));
}
const norm = (t) => t.normalize("NFKD").toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ");
/** Change one hospital, or add one. Each row says what the choice would leave in common. */
function hospitalSheet(by, x) {
  const keep = V.can.filter((y) => y !== x), after = (y) => V.rows.filter((r) => r.p !== UNCLEAR && [...keep, y].every((z) => B.has(z.ccn, st.line, r.p))).length;
  const all = [...B.H.values()].filter((y) => y === x || !V.four.includes(y)).sort((a, b) => b.reads - a.reads || a.name.localeCompare(b.name)), hay = new Map(all.map((y) => [y, norm([y.name, y.short, y.name === y.short ? "" : y.former.join(" "), y.systemName, y.place, y.ccn].join(" "))]));
  const body = h("div", {}), line = findLine({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => fillRows(), onkeydown: (e) => { if (e.key !== "Enter" || !line.input.value.trim()) return; e.preventDefault(); body.querySelector(".k-row")?.click(); } });
  const choose = (y) => pick({ hospitals: x ? st.hospitals.map((id) => (id === x.id ? y.id : id)) : joined(y.id), look: "", out: "" });
  let take = null; const fillRows = () => { const typed = !!line.input.value.trim(); if (take) take.hidden = typed; const w = norm(line.input.value).trim().split(" ").filter(Boolean), whole = ` ${w.join(" ")}`, first = (y) => (` ${hay.get(y)}`.includes(whole) ? 0 : 1), some = all.filter((y) => w.every((t) => hay.get(y).includes(t))).sort((a, b) => first(a) - first(b)); // what was typed, as typed, comes first
    body.replaceChildren(...some.map((y, i) => h("button", { type: "button", class: `k-row${y.reads ? "" : " no"}${typed && !i ? " k-at" : ""}`, "data-pick": y.ccn, "aria-pressed": String(y === x), onclick: () => (y === x ? closeSheet(true) : choose(y)) }, h("span", {}, y.name, h("small", {}, y.place)), h("span", {}, y.reads ? `${after(y)} in common` : y.why))), some.length ? "" : h("p", { class: "none" }, "No hospital matches")); };
  take = x && V.four.length > LEAST ? h("button", { type: "button", class: "k-row take", id: "take", onclick: () => { closeSheet(); state.set({ hospitals: st.hospitals.filter((id) => id !== x.id), out: "" }); headOf.get(ccn(st.hospitals[0]))?.querySelector("button").focus({ focusVisible: false }); } }, h("span", {}, `Take out ${x.short}`), h("span", {}, V.can.length > 2 && x.reads ? `${V.without[V.four.indexOf(x)]} in common` : "")) : null;
  fillRows(); openSheet(by, h("div", { class: "hospitals", role: "dialog", "aria-label": x ? `Change ${x.name}` : "Add a hospital" }, line.el, take, body), { focus: matchMedia("(pointer: fine)").matches ? line.input : undefined });
}

/* ---------- lists: the same things as the drawing, down to one filed name ---------- */
const NEED = 860, lists = {};
const fileLinks = (x) => x.fs.filter((f) => f.url).map((f) => [x.fs.length > 1 ? `Price file, ${f.name.replace(/^.*?[-—–] ?/, "")}` : "Price file", f.url]);
function drugsOf(r) { // the records under one filed name: each drug and its rate
  const box = h("div", { class: "drugs" }, h("p", {}, "Loading")); drugsFor(r).then((rows) => { const x2 = (v) => `${v.toFixed(2)}×`; box.replaceChildren(h("table", {}, h("caption", {}, `${rows.length} ${rows.length === 1 ? "drug" : "drugs"}, median rate as a multiple of Medicare’s payment limit`), h("tbody", {}, rows.map((d) => h("tr", {}, h("th", { scope: "row" }, d.name ?? d.code), h("td", {}, d.code), h("td", {}, d.low === null ? "not reported" : x2(d.low) === x2(d.high) ? x2(d.low) : `${x2(d.low)} to ${x2(d.high)}`)))))); lists.names.fit(); }).catch(() => box.replaceChildren(h("p", {}, "The rates could not be loaded"))); return box;
}
function makeLists() {
  lists.insurers = list({ name: "Insurers", things: ["insurer", "insurers"], needs: NEED, sort: ["k", "down"], columns: [{ id: "name", head: "Insurer", value: (r) => r.full }, { id: "k", head: "Compared", of: "hospitals with its rates", value: (r) => r.k, always: true, means: "how many of the compared hospitals post drug rates for the insurer" }, { id: "total", head: "All", of: "hospitals with its rates", value: (r) => r.total, always: true }],
    record: (r) => ({ facts: V.four.map((x) => [x.short, !x.reads ? x.why : B.at(x.ccn, st.line, r.id)?.map((n) => `${filedName(n.name)}, ${n.drugs} drugs`).slice(0, 4).join("; ") ?? "not found"]) }), search: (r) => V.all.flatMap((x) => B.at(x.ccn, st.line, r.id)?.map((n) => n.name) ?? []), where: (id) => rowOf.get(id)?.hit, onchoose: (id) => state.set({ insurer: id ?? "", look: "", out: "" }), onpoint: (id) => lit(id, true) });
  lists.hospitals = list({ name: "Hospitals", things: ["hospital", "hospitals"], needs: NEED, sort: ["n", "down"], columns: [{ id: "name", head: "Hospital", value: (x) => x.name }, { id: "n", head: "Insurers", of: "with rates", value: (x) => (x.reads ? V.count(x) : gap("unreported", "not named")), always: true }, { id: "c", head: "In common", of: "of those above", value: (x) => (x.reads ? both(x).length : gap("unreported", "not named")) }, { id: "date", head: "File dated", unit: "date", value: (x) => x.last ?? NODATE }, { id: "place", head: "County", value: (x) => x.place }],
    search: (x) => [x.short, x.ccn, x.systemName, ...x.former, ...x.fs.map((f) => f.name)].join(" "), record: (x) => ({ ids: x.medicare ? [["Medicare number", x.medicare]] : [], facts: [["Insurers with rates", x.reads ? and(B.named(x.ccn, st.line).map(call).sort()) || "none for this coverage" : x.why], ["Insurers named for", readOf(x)], ["Health system", x.systemName || "none recorded"], ["Price files", String(x.fs.length)], ["Files dated", day(x)]], links: fileLinks(x).slice(0, 6), more: V.four.includes(x) || V.four.length >= MOST ? null : h("button", { type: "button", class: "ev-act", onclick: () => add(x) }, "Add to the comparison") }),
    onchoose: () => {}, onpoint: (id) => over(colOf.has(id) ? id : null), where: (id) => colOf.get(id) ?? headOf.get(id) });
  lists.names = list({ name: "Filed names", things: ["filed name", "filed names"], needs: NEED, sort: ["hospital", "up"], columns: [{ id: "name", head: "Name as filed", value: (r) => r.name }, { id: "hospital", head: "Hospital", value: (r) => B.H.get(r.ccn).short, always: true, width: 118 }, { id: "drugs", head: "Drugs", of: "with a rate", value: (r) => r.drugs, always: true }, { id: "date", head: "File dated", unit: "date", value: (r) => fileDate(r) ?? NODATE }, { id: "p", head: "Insurer", value: (r) => call(r.p) }, { id: "plan", head: "Plan as filed", value: (r) => r.plan }],
    record: (r) => { const x = B.H.get(r.ccn), f = B.fileOf.get(r.files[0]); return { facts: [["Hospital", x.name], ["Coverage", r.p === UNCLEAR ? "Unclear" : "Mapped"], ["Network status", "Unknown"], ["Filed in", r.files.length === 1 ? "1 price file" : `${r.files.length} of ${x.fs.length} price files`], ["File read", f?.checked ? fmt.date(f.checked) : "not recorded"]], links: f?.url ? [["Original price file", f.url]] : [], more: h("div", {}, drugsOf(r), h("p", {}, copyId(r.files[0], "Price file ID"))) }; } });
  for (const t of Object.values(lists)) t.onopen = () => queueMicrotask(noted);
}
/** Opening, changing and closing a list are each one step that Back can undo. */
function noted() { const now = Object.keys(lists).find((k) => lists[k].isOpen) ?? ""; if (now !== state.value.list) state.set({ list: now }); taking(); }
const fileDate = (r) => r.files.map((f) => B.fileOf.get(f)?.updated).filter(Boolean).sort().at(-1) ?? null;
function showList(k) { every = false; fill(); if (!lists[k].isOpen) { for (const t of Object.values(lists)) if (t.isOpen) t.close(); lists[k].open(acts.list); } }
function fill() {
  const r = V.rows.find((x) => x.p === st.insurer), hs = [...B.H.values()].map((x) => Object.assign({}, x, { id: x.ccn, facility: x.id })), all = () => { every = true; fill(); }, here = `${LINES[st.line]}; compared: ${and(V.four.map((x) => x.short))}`;
  const rows = r && !every ? hs.filter((x) => B.has(x.ccn, st.line, r.p)) : hs;
  lists.insurers.set({ rows: V.rows.filter((x) => x.p !== UNCLEAR).map((x) => ({ ...x, id: x.p, full: insurerName(x.p, st.line) })), chosen: st.insurer && st.insurer !== UNCLEAR ? st.insurer : null, lit: st.out ? { says: `in common without ${B.H.get(ccn(st.out)).short}`, has: (x) => V.would(ccn(st.out)).some((z) => z.p === x.p) } : V.shared.length ? { says: "in common", has: (x) => x.shared } : null, links: [h("span", {}, here)] });
  lists.hospitals.set({ rows, total: hs.length, only: r && !every ? { says: r.p === UNCLEAR ? "hospitals with a name that matches no insurer" : `hospitals with ${r.name} rates`, clear: all } : null, chosen: null, links: [h("span", {}, here)] });
  const inLine = B.rows.filter((x) => x.line === st.line), four = new Set(V.four.map((x) => x.ccn)); lists.names.set({ rows: every ? inLine : inLine.filter((x) => four.has(x.ccn) && (!r || x.p === r.p)), total: inLine.length, only: every ? null : { says: `${r ? `${r.name} at ` : ""}the hospitals compared`, clear: all }, chosen: null, links: [h("span", {}, LINES[st.line])] });
  taking();
}

/* ---------- to take away ---------- */
/** With one insurer's filed names open, the download is what they hold: each drug and its rate. The button says so. */
const rated = () => state.value.list === "names" && !every && !!st.insurer;
const selectedNames = () => V.four.flatMap((x) => B.at(x.ccn, st.line, st.insurer) ?? []);
function taking() {
  if (!acts || !V) return;
  const rates = rated(), empty = rates && !selectedNames().length;
  const label = empty ? "No filed names to download for this insurer at the selected hospitals" :
    rates ? "Download the drug rates" : "Download the insurer comparison";
  const corner = acts.el.querySelector("[data-act=download]");
  const links = [corner, document.querySelector("#graphic-nav .graphic-csv"), lists.names.el.querySelector(".ev-download")];
  for (const button of links) {
    if (!button) continue;
    button.disabled = empty;
    button.setAttribute("aria-label", label);
    if (button === corner) button.dataset.tip = label;
    else button.title = label;
  }
}
const compared = () => { const d = datesOf(V.can); return `Files compared: ${(typeof d === "string" ? d : d.text).replace(/^files /, "")}`; }, CAME = ["Price files posted by each hospital, collected by the Valley Desk Data Commons", "https://thevalleydesk.org/discover/data?view=drug-prices"];
async function saveRates() {
  const names = selectedNames(), v = V, l = st.line, p = st.insurer;
  if (!names.length) { announce("No filed names for this insurer at the selected hospitals."); return; }
  try {
    const sets = await Promise.all(names.map((r) => drugsFor(r))), rows = names.flatMap((r, i) => sets[i].map((d) => ({ r, d, x: B.H.get(r.ccn) })));
    download({ file: `${p}-${l.replaceAll("_", "-")}-drug-rates`, what: `${insurerName(p, l)}, ${LINES[l]}: posted drug rates by name as filed`, choices: { Insurer: insurerName(p, l), Coverage: LINES[l], "Hospitals compared": and(v.four.map((x) => x.name)) }, dates: compared(), shown: `${rows.length} rows: every drug with a rate under ${names.length} filed ${names.length === 1 ? "name" : "names"}`,
      definitions: ["Rate: the median posted rate for the drug under that name, divided by Medicare’s payment limit. 1 is the limit. Where the name is in several files, the lowest and highest are given.", "Posted rates, not amounts paid, and not a network list."], source: CAME, rows,
      columns: [{ id: "h", head: "Hospital", value: (o) => o.x.name }, { id: "basis", head: "Classification", value: (o) => o.r.p === UNCLEAR ? "Unclear" : "Mapped" }, { id: "ccn", head: "Medicare number", value: (o) => o.x.ccn }, { id: "n", head: "Name as filed", value: (o) => o.r.name }, { id: "pl", head: "Plan as filed", value: (o) => o.r.plan }, { id: "c", head: "Drug code", value: (o) => o.d.code }, { id: "d", head: "Drug", value: (o) => o.d.name ?? gap("unreported", "no name on record") }, { id: "lo", head: "Median rate, lowest file", unit: "×", value: (o) => o.d.low }, { id: "hi", head: "Median rate, highest file", unit: "×", value: (o) => o.d.high }, { id: "dt", head: "File date", unit: "date", value: (o) => fileDate(o.r) ?? NODATE }, { id: "f", head: "Price file", value: (o) => o.r.files.map((f) => B.fileOf.get(f)?.url).filter(Boolean).join(" ") || gap("unreported", "none on record") }] });
  } catch { announce("The rates could not be loaded"); }
}
function save() {
  if (rated()) return saveRates();
  const rows = V.rows.flatMap((r) => [...V.four, ...V.others, ...V.blind.filter((x) => !V.four.includes(x))].map((x) => ({ r, x, names: B.at(x.ccn, st.line, r.p) ?? [] })));
  const dates = V.all.flatMap((x) => [x.first, x.last]).filter(Boolean).sort();
  download({ file: `${st.line.replaceAll("_", "-")}-insurers-in-common`, what: `${LINES[st.line]} insurers with drug rates in hospital price files`, choices: { Coverage: LINES[st.line], "Hospitals compared": and(V.four.map((x) => x.name)), "Evidence": classification(), "In common": V.shared.map((r) => r.name).join("; ") || "none", ...(st.out ? { [`In common without ${B.H.get(ccn(st.out)).name}`]: V.would(ccn(st.out)).map((r) => r.name).join("; ") || "none" } : {}), ...(st.insurer ? { Insurer: call(st.insurer) } : {}) }, dates: [compared(), `Files of all ${V.all.length} hospitals: dated ${fmt.date(dates[0])} to ${fmt.date(dates.at(-1))}; no date for ${V.all.filter((x) => !x.last).length}`], shown: `${rows.length} rows: every insurer at each of ${B.H.size} open hospitals`,
    definitions: ["Drug rates, yes: the hospital’s price file gives a negotiated drug rate under a name matched to the insurer. It is not a list of who is in network.", "Not found: no rate for a drug is held from this file under a name matched to the insurer. The data names insurers only for the most used drugs at some hospitals; Drugs with payer names gives how many. Rates for a whole case or a day are not drug rates and are not counted.", "We leave out names without a supported coverage type. If only the insurer is unclear, we show the filed label separately and do not count it.", "A brand can offer several products. A name alone cannot establish Medicare Advantage coverage."], source: CAME, rows,
    columns: [{ id: "i", head: "Insurer", value: (v) => insurerName(v.r.p, st.line) }, { id: "h", head: "Hospital", value: (v) => v.x.name }, { id: "ccn", head: "Medicare number", value: (v) => v.x.medicare ?? gap("na", "none") }, { id: "co", head: "County", value: (v) => v.x.place }, { id: "in", head: "Compared on the page", value: (v) => (V.four.includes(v.x) ? "yes" : "no") }, { id: "n", head: "Drug rates", value: (v) => (v.names.length ? "yes" : v.x.reads ? "not found" : v.x.why) }, { id: "a", head: "Names as filed", value: (v) => v.names.map((n) => `${n.name} / ${n.plan} (${n.drugs} drugs)`).join("; ") || (v.x.reads ? "not found" : "not named") }, { id: "r", head: "Drugs with payer names", value: (v) => (v.x.drugs ? readOf(v.x) : v.x.why) }, { id: "d", head: "Latest file date", unit: "date", value: (v) => v.x.last ?? NODATE }, { id: "u", head: "Price file", value: (v) => v.x.fs.map((f) => f.url).filter(Boolean).join(" ") || gap("unreported", "none on record") }] });
}
const source = () => ({
  cite: cite(),
  from: [["Price files each hospital posts, read for the ", link("Data Commons drug prices", "https://thevalleydesk.org/discover/data?view=drug-prices"), "."], h("ul", {}, V.four.flatMap((x) => x.fs.slice(0, 1).map((f) => h("li", {}, f.url ? link(x.name, f.url) : x.name, `, ${day(x)}${x.fs.length > 1 ? `, ${x.fs.length} files` : ""}`))))],
  counted: [`An insurer counts once at a hospital with a matching drug rate. We exclude rates for military, VA and other federal programs and do not count embassy arrangements as an insurer. ${V.all.length} of ${B.H.size} open hospitals have an insurer’s drug rates in the data; the rest have no price file here, a file that cannot be reused here, or none of these rates. Hospitals are counted by Medicare number; five that have none are counted by site.`, "For the most used drugs the data names each insurer. For the rest it holds one combined rate for each type of plan, so an insurer with rates only for those is missed.", "A card carries the name as filed, with capitals lowered.", "A brand can offer several products. A name alone cannot establish Medicare Advantage coverage.", "Rates for a whole case or a day are not drug rates and are left out, as are rental networks, workers’ compensation, military and elder-care (PACE) plans. An HMO or PPO label alone does not tell us the type of coverage. Here we can show a filed name even if its state is unclear. The insurer price filter also requires a usable mapping or a known product without public enrollment."] });

/* ---------- opening ---------- */
function missing(v) {
  if (!v.insurer) return false;
  return !Object.hasOwn(LINES, v.line) || !B.rows.some(r => r.line === v.line && r.p === v.insurer);
}

async function start() {
  const [filed, hospitals, files] = await Promise.all([q("filed"), q("hospitals"), q("files"), ...["400", "600"].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`))]);
  B = build(filed, hospitals, files);
  if (missing(state.value)) return unavailableSelection(
    "No filed name in this review supports the requested insurer and coverage together. This does not establish whether a hospital accepts a plan.",
    "Compare all insurers for these hospitals",
    { insurer: null, line: Object.hasOwn(LINES, state.value.line) ? state.value.line : null },
  );
  makeLists();
  acts = corner({ reset: () => { for (const t of Object.values(lists)) if (t.isOpen) t.close(); state.reset(); }, source, download: save, list: [lists.insurers, lists.hospitals, lists.names] });
  app.append(title, ask, sheets, others, field, heads, plus, foot, keys, acts.el);
  mend(state, (v) => { const hs = [...new Set(v.hospitals)].filter((id) => B.H.has(ccn(id))).slice(0, MOST), l = v.line in LINES ? v.line : HOME.line, good = hs.length >= LEAST ? hs : HOME.hospitals; return { hospitals: good, line: l, insurer: v.insurer === UNCLEAR || B.insurers(l).includes(v.insurer) ? v.insurer : "", look: B.H.get(ccn(v.look))?.reads && !good.includes(v.look) ? v.look : "", list: v.list in lists ? v.list : "" }; });
  mend(state, (v) => ({ ...v, all: v.all || v.look ? "1" : "", out: v.hospitals.includes(v.out) && v.hospitals.filter((id) => B.H.get(ccn(id)).reads).length > 2 && B.H.get(ccn(v.out)).reads && !v.insurer ? v.out : "" }));
  st = state.value; draw(false); fill(); acts.changed(!state.isDefault());
  state.subscribe((v, changed) => { if (!changed && missing(v)) return location.reload(); st = v; acts.changed(!state.isDefault()); if (changed?.length === 1 && changed[0] === "list") return taking(); every = false; draw(); fill(); const l = v.list; if (!changed) { for (const [k, t] of Object.entries(lists)) if (t.isOpen && k !== l) t.close(); if (l && !lists[l].isOpen) lists[l].open(acts.list, { quiet: true }); } });
  let size = `${app.clientWidth}x${innerHeight}`; const fit = () => { const now = `${app.clientWidth}x${innerHeight}`; if (now !== size) { size = now; draw(false); } }; addEventListener("resize", fit); new ResizeObserver(fit).observe(app);
  if (st.list) lists[st.list].open(acts.list, { quiet: true }); taking();
  ready();
}
try { await start(); } catch (e) { fail(e); }
