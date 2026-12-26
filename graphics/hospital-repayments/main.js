import { q, createState, h, s, fmt, COUNTIES, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, download, gap, UNREPORTED } from "../shared/evidence.js";
import { show, short, rollup, matches, former, plain } from "../shared/names.js";
import { YEARS, layout, smaller, smallest, split, drawing, wide, box } from "./sheet.js";

const HUP = "facility:390111", COOPER = "facility:310014", FILE = "https://www.cms.gov/medicare/payment/prospective-payment-systems/hospital-outpatient/regulations-notices/cms-1793-f";
const state = createState({ hospital: HUP, with: COOPER, year: "", view: "all", county: "", system: "", list: "", of: "" }), main = document.querySelector("main"), still = matchMedia("(prefers-reduced-motion: reduce)");
const cents = (v) => (v == null ? "not reported" : fmt.usd(v, 2)), whole = (v) => (v == null ? "not reported" : fmt.usd(Math.round(v)));
/** Short money for the marks: the full figure stands in the rows. */
const brief = (v) => (v >= 1e6 ? `$${fmt.n(v / 1e6, 1)}M` : v >= 1e4 ? `$${fmt.n(v / 1e3)}K` : fmt.usd(v));
const total = (rows, k) => rows.reduce((t, r) => t + Math.round((r[k] ?? 0) * 100), 0) / 100;
let all, by, books, acts, table, art, places, systems, first = true, last = { view: "" };
/** The payments under a thirtieth of the money in view. They stand together on the sheet as one, and open into a sheet of their own. */
const others = () => smaller(inScope()), viewNow = () => (state.value.view === "smaller" && !others().length ? "all" : state.value.view);
const nameOf = (r) => (r.id === "rest" ? `${r.rows.length} ${viewNow() === "smaller" ? "smallest" : "smaller payments"}` : short(r.id));

/* ---------- the parts that stay ---------- */
const word = (id) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false" });
const wa = word("first"), wb = word("second"), ws = word("scope"), svg = s("svg", { id: "art", role: "listbox", tabindex: 0, "aria-label": "Payments, area in dollars" }), stage = h("div", { id: "stage" }, svg), rowsBox = h("div", { id: "rows" }), linesBox = h("div", { id: "lines" }), foot = h("div", { id: "foot" });
const views = h("div", { id: "views", role: "group", "aria-label": "Picture" });
const inScope = () => { const v = state.value; return v.system ? all.filter((r) => r.system === v.system) : v.county ? all.filter((r) => r.county === v.county) : all; };
const scopeName = () => (state.value.system ? show(state.value.system) : state.value.county ? `${COUNTIES[state.value.county]} County` : "Nine counties around Philadelphia");
const A = () => by.get(state.value.hospital), B = () => by.get(state.value.with), marks = () => [["a", A()], ["b", B()]];
/** The word a list was opened from. The page is drawn anew when the list takes its room, so the word is remembered by name. */
let came = null; const openFrom = () => { came = document.activeElement?.closest?.("#rows, #lines, #foot") ? document.activeElement.dataset.key ?? null : null; if (!table.isOpen) table.open(acts.list); };
const showList = (of) => { state.set({ list: "1", of }, { replace: true }); fillList(); openFrom(); };
const showOne = (id) => { state.set({ list: "1", of: "" }, { replace: true }); fillList(); openFrom(); table.choose(id); };
/** Medicare left children's hospitals out of the cut; its file still lists them, at $0. */
const exempt = (r) => r.lump === 0 && r.type === "childrens", CHILD = "Exempt: a children’s hospital";
const pickYear = (y) => state.set({ year: state.value.year === y ? "" : y });
const yearButton = (y, extra) => h("button", { type: "button", class: "year", "data-year": y, "data-key": `y${y}`, "aria-pressed": String(state.value.year === y), "aria-label": `${y}${y === "2022" ? ", January 1 to September 27" : ""}: ${state.value.year === y ? "marked on every payment" : "mark on every payment"}`, onclick: () => { pickYear(y); (extra ?? rowsBox).querySelector(`[data-year="${y}"]`)?.focus({ preventScroll: true }); } }, y);

/* ---------- three rows of figures ---------- */
const stubMark = () => s("svg", { class: "mark", width: 20, height: 14, viewBox: "0 0 20 14", "aria-hidden": "true" }, s("path", { class: "stub", d: "M1 1L4 4L1 7L4 10L1 13H19V1Z" }));
const payMark = (w = 26, hh = 14) => s("svg", { class: "mark", width: w, height: hh, viewBox: `0 0 ${w} ${hh}`, "aria-hidden": "true" }, s("rect", { class: "part", width: w, height: hh }), s("rect", { class: `edge ${Math.min(w, hh) < 24 ? "fine" : ""}`, width: w, height: hh }));
let ghost = null;
function drawRows(phone, W, cut = W < 840 ? 2 : 0) {
  const v = state.value, scope = inScope(), paid = scope.filter((r) => r.lump > 0), b = B(), away = (r) => !scope.includes(r), at = (r) => (away(r) ? `not in ${scopeName()}` : COUNTIES[r.county]), longer = wide(show(A().id), 16) > wide(show(b.id), 16) ? A() : b, name = (r) => (!phone && !(cut === 2 || (cut === 1 && r === longer)) ? show(r.id) : short(r.id));
  const cols = phone ? (v.year ? [v.year] : []) : YEARS, cell = (n, cls) => h("td", { class: cls }, whole(n)), part = viewNow() === "smaller" ? others() : scope, sum = { lump: total(part, "lump"), back: total(part, "back") }; for (const y of YEARS) sum[`y${y}`] = total(part, `y${y}`);
  wa.textContent = name(A()); wb.textContent = name(B()); ws.textContent = W < 1080 && !v.county && !v.system ? "Nine counties" : scopeName();
  wa.setAttribute("aria-label", `${show(v.hospital)}. First hospital`); wb.setAttribute("aria-label", `${show(v.with)}. Second hospital`);
  const line = (cls, head, r, where) => [phone ? h("tr", { class: `${cls} own` }, h("th", { scope: "rowgroup", colspan: cols.length + 4 }, head, h("span", { class: "at" }, where))) : null, h("tr", { class: cls }, phone ? h("td") : h("th", { scope: "row" }, head, h("span", { class: "at" }, where)), cell(r.lump, "pay"), exempt(r) ? h("td", { class: "exempt", colspan: cols.length + 2 }, CHILD) : [cols.map((y) => cell(r[`y${y}`], v.year === y ? "on" : "")), h("td", { class: "gap" }), h("td", { class: "back" }, whole(r.back))])];
  rowsBox.replaceChildren(...[h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, h("span", { class: "sr-only" }, "Hospital")), h("th", { class: "pay", scope: "col" }, payMark(), h("span", {}, "Total due")), cols.map((y) => h("th", { scope: "col", class: v.year === y ? "on" : "" }, phone ? `for ${y}` : yearButton(y))), h("td", { class: "gap" }), h("th", { class: "back", scope: "col" }, stubMark(), h("span", {}, "Already paid in 2022")))),
    h("tbody", {}, ...line("s", ws, sum, h("button", { type: "button", class: "ev-act", id: "paid", "data-key": "paid", onclick: () => showList(part === scope ? "paid" : "smaller") }, `${part === scope ? paid.length : part.length} of ${scope.length} Medicare numbers`)), ...line("a", wa, A(), at(A())), ...line("b", wb, b, at(b)), phone ? null : ghost ? line("ghost", h("span", { class: "try" }, show(ghost.id)), ghost, at(ghost))[1] : h("tr", { class: "room", "aria-hidden": "true" }, h("td", { colspan: 9 })))),
    phone ? h("div", { class: "years", role: "group", "aria-label": "Year of the drugs" }, h("span", {}, "Drugs in"), YEARS.map((y) => yearButton(y))) : null].filter(Boolean));
  if (!phone && cut < 2 && rowsBox.firstChild.offsetWidth > W + 1) return drawRows(phone, W, cut + 1); // the longer name gives way first
  const tried = rowsBox.querySelector(".try"), cell_ = tried?.parentElement; if (cell_ && cell_.scrollWidth > cell_.clientWidth) tried.textContent = short(ghost.id);
}

/* ---------- words on the payments ---------- */
const fit = (t, w, sizes) => sizes.find((px) => wide(t, px) <= w);
/** A name on one line, or on two where it does not fit on one. */
function lines(n, w, hh) { const one = fit(n, w, w > 270 ? [22, 16, 13] : [16, 13]); if (one) return [one, [n]]; const parts = n.split(" "); for (let i = parts.length - 1; i > 0 && hh > 52; i--) { const two = [parts.slice(0, i).join(" "), parts.slice(i).join(" ")]; if (two.every((x) => wide(x, 13) <= w)) return [13, two]; } return parts.length === 3 && hh > 84 && parts.every((x) => wide(x, 13) <= w) ? [13, parts] : null; }
/** Whether a payment can carry its name and amount, and in what lines. */
function way(r, w, hh) {
  const pad = w > 190 ? 14 : 7, got = hh > 24 ? lines(nameOf(r), w - pad * 2, hh) : null, money = wide(brief(r.lump), 13, 400);
  if (got) { const last = pad + got[0] * .72 + (got[1].length - 1) * 16; if (hh - last > 24 || (got[1].length === 1 && w - pad * 2 - wide(got[1][0], got[0]) > money + 10)) return got; }
  return null;
}
const cutYear = (k) => `’${k.slice(2)}`;
/** The years a payment has room to name along its foot. */
const yearsOn = (P, w, hh) => (w < 84 || hh < 118 ? [] : YEARS.slice(0, 4).map((k, i) => [k, P[i][2] >= 40 ? k : P[i][2] >= 24 ? cutYear(k) : ""]).filter(([, t]) => t));
const share = (n, of) => fmt.pct((100 * n) / of);
/** An amount is written in one of four sizes, by its share of the largest payment shown, and never larger than one that stands for more money. said: the name and the amount are both there. */
function label(P, r, cap, whole_) {
  const [, , w, hh] = box(P), out = [], text = (x, y, px, t, cls = "", end) => out.push(s("text", { x, y, "font-size": px, class: cls, "text-anchor": end ? "end" : null }, t)), v = state.value, pad = w > 190 ? 14 : 7, chosen = "ab".includes(kindOf(r));
  const got = way(r, w, hh), money = brief(r.lump); let used = cap;
  if (got) {
    const [np, words] = got; let y = pad + np * .72; words.forEach((n, i) => { if (i) y += 16; text(pad, y, np, n, r.id === "rest" ? "name opens" : "name"); }); const room = hh - y, mp = fit(money, w - pad * 2 - 16, [64, 38, 22, 16].filter((px) => px <= cap && px * 1.12 + 24 < room));
    if (room > 60 && w > 84 && mp) {
      used = mp; y += 9; out.push(s("path", { class: "payee", d: `M${pad} ${y}H${w - pad}` })); const mw = wide(money, mp) + 16, bh = Math.round(mp * 1.12 + 6), by0 = y + Math.max(7, Math.min(mp * .4, (hh - y - bh - 40) / 2)), low = by0 + bh; out.push(s("rect", { class: "amount", x: w - pad - mw, y: by0, width: mw, height: bh })); text(w - pad - 8, by0 + bh / 2 + mp * .355, mp, money, "money", true);
      const years = yearsOn(P, w, hh), x0 = box(P)[0], free = hh - low - (years.length ? 66 : 8);
      if (chosen && free > 18) { const p = share(r.lump, whole_), says = [[`${p} of ${scopeOf()} total`, 16], [`${p} of ${scopeOf()} total`, 13], [`${p} of total`, 13]].find(([t, px]) => wide(t, px, 400) <= w - pad * 2); if (says) text(w - pad, low + 12 + says[1] * .8, says[1], says[0], "small", true); }
      else if (chosen) { const p = share(r.lump, whole_), says = [`${p} of ${scopeOf()} total`, `${p} of total`].find((t) => wide(t, 13, 400) + 12 <= w - pad * 2 - mw); if (says) text(w - pad - mw - 12, by0 + bh / 2 + 4.5, 13, says, "small", true); }
      if (hh - low > 30) {
        for (const [k, t] of years) { const q = P[YEARS.indexOf(k)], in_ = Math.min(7, (q[2] - wide(t, 13, 400)) / 2); text(q[0] - x0 + in_, hh - 9, 13, t, `yr${v.year === k ? " on" : ""}`); }
        if (chosen && years.length && r.y2022 > 0 && hh - low > 62) { const up_ = P[3][2] < 44 ? 13 : 0; text(w - 9, hh - 27 - up_, 13, "2022", `yr${v.year === "2022" ? " on" : ""}`, true); out.push(s("path", { class: "payee last", d: `M${w - 7} ${hh - 31 - up_}h7` })); }
        const i = YEARS.indexOf(v.year); if (i >= 0 && i < 4 && hh - low > 68) { const t = share(r[`y${v.year}`], r.lump), q = P[i], px = [16, 13].find((n) => wide(t, n) + 4 <= q[2]); if (px) text(q[0] - x0 + Math.min(7, (q[2] - wide(t, px)) / 2), hh - 46, px, t, "yr on"); }
      }
    } else if (room > 24) text(pad, y + 17, 13, money, "small"); else text(w - pad, y, 13, money, "small", true);
  }
  return { out, used, said: !!got };
}
const scopeOf = () => (state.value.county || state.value.system ? `${scopeName()}’s` : "the nine-county");

/* ---------- the two pictures ---------- */
let placed = [], unit = null;
const kindOf = (r) => (r.id === state.value.hospital ? "a" : r.id === state.value.with ? "b" : r.id === "rest" ? "rest" : "o");
function drawAll(W, H, phone, move) {
  // Of a few ways to lay the same areas, the one that names the largest payments first, then the most money.
  const tries = [1.8, 1.45, 1.2, 2.2, 2.6, 1, 3.2, .8, .6].map((ratio) => layout(inScope(), W, H, [state.value.hospital, state.value.with], { ratio, phone, only: viewNow() === "smaller" })), named = (t) => { let all = 0, front = 0, unbroken = true; for (const l of [...t.leaves].sort((p, q) => q.r.lump - p.r.lump)) { if (l.r.id === "rest") continue; const got = way(l.r, l.w, l.h), n = got ? l.r.lump : 0; all += n; if (unbroken && got) front += l.r.lump; else unbroken = false; } return front * 4 + all; };
  const { leaves, per } = tries.reduce((a, b) => (named(b) > named(a) * 1.002 ? b : a));
  const top = Math.max(...leaves.filter((l) => l.r.id !== "rest").map((l) => l.r.lump)), size = (v) => (v > top * .6 ? 64 : v > top * .15 ? 38 : v > top * .04 ? 22 : 16), sum = total(inScope(), "lump"), order = [...leaves].sort((p, q) => q.r.lump - p.r.lump), goal = new Map(), words = new Map();
  const was = viewNow() === "smaller" && last.view === "all" ? placed.find((l) => l.r.id === "rest") : null, nest = was ? [was.x, was.y, was.w, was.h] : null; // the smaller payments open out of the one that held them
  for (const l of leaves) { const P = split(l.r, l.x, l.y, l.w, l.h), b = box(P); goal.set(l.r.id, { P, down: false, from: nest && !art.have.has(l.r.id) ? P.map(([x, y, w, h_]) => [nest[0] + (x * nest[2]) / W, nest[1] + (y * nest[3]) / H, (w * nest[2]) / W, (h_ * nest[3]) / H]) : null, cut: yearsOn(P, b[2], b[3]).length ? 34 / l.h : 0, kind: kindOf(l.r) }); }
  let cap = 64; const calls = [];
  for (const l of order) { const o = label(goal.get(l.r.id).P, l.r, Math.min(cap, size(l.r.lump)), sum); cap = Math.min(cap, o.used); words.set(l.r.id, o.out); if (!o.said && "ab".includes(kindOf(l.r))) calls.push(l); }
  const tall = H + (calls.length ? 8 + calls.length * 20 : 0); placed = leaves; svg.setAttribute("viewBox", `0 0 ${W} ${tall}`); svg.setAttribute("width", W); svg.setAttribute("height", tall); art.fans.replaceChildren();
  art.set(goal, move, () => { for (const l of leaves) { const o = art.have.get(l.r.id); o.text.replaceChildren(...words.get(l.r.id)); o.g.setAttribute("role", "option"); o.g.id = `p-${l.r.id.split(":").pop()}`; o.g.setAttribute("aria-selected", String(["a", "b"].includes(kindOf(l.r)))); o.g.setAttribute("aria-label", l.r.id === "rest" ? `${nameOf(l.r)}, ${whole(l.r.lump)} together` : `${show(l.r.id)}, ${whole(l.r.lump)}`); } callOut(calls, W, H); });
  unit = [1e8, 1e7, 1e6, 1e5, 1e4, 1e3, 100, 10].map((d) => [d, Math.sqrt(d * per)]).find(([, side]) => side <= 56) ?? null;
}
/** A chosen payment with no room for its name is named under the sheet, on a line down from it. */
function callOut(calls, W, H) {
  const all = calls.map((l) => ({ l, k: kindOf(l.r), x: l.x + l.w / 2, y: l.y + l.h / 2, small: Math.min(l.w, l.h) < 14, t: `${short(l.r.id)} ${brief(l.r.lump)}` })).sort((a, b) => a.x - b.x);
  art.fans.replaceChildren(); svg.querySelector(".calls")?.remove(); if (!all.length) return;
  svg.append(s("g", { class: "calls" }, all.map((c, i) => { const y = H + 20 + i * 20, w = wide(c.t, 13), end = c.x - 8 - w >= 0; return s("g", { class: `call ${c.k}` }, c.small ? s("circle", { class: "ring", cx: c.x, cy: c.y, r: 10 }) : s("circle", { class: "pin", cx: c.x, cy: c.y, r: 2.5 }), s("path", { d: `M${c.x} ${c.y + (c.small ? 10 : 0)}V${y - 4}${end ? "h-5" : "h5"}` }), s("text", { x: c.x + (end ? -8 : 8), y, "font-size": 13, "text-anchor": end ? "end" : null }, c.t)); })));
}
const lineNo = (r) => /line (\d+)/.exec(r.place ?? "")?.[1];
function drawLines(W, phone, move, Hroom) {
  const v = state.value, goal = new Map(), pieces = [], fans = [], most = Math.max(...marks().map(([, r]) => r.lump)) || 1; let y = 0; svg.querySelector(".calls")?.remove();
  const lead = (k, i, d) => fans.push(s("path", { class: `lead ${k}${v.year === YEARS[i] ? " on" : ""}`, d }));
  for (const [k, r] of marks()) {
    const book = books.find((b) => b.id === r.id), none = r.lump === 0, nameEl = k === "a" ? wa : wb, where = h("span", { class: "at" }, COUNTIES[r.county]);
    const said = book ? h("a", { href: book.url, class: "book", target: "_blank", rel: "noopener" }, `${book.name === "The Cooper Health System" ? "Its 2023 audit" : phone ? "Penn’s system, 2024" : "Penn’s whole system, 2024"}: $${fmt.n(book.amount / 1e6, book.amount % 1e6 ? 3 : 0)}M`) : null;
    nameEl.textContent = !phone && wide(show(r.id), 22) + wide(COUNTIES[r.county], 13, 400) + 30 + (said ? wide(said.textContent, 13) + 24 : 0) < W ? show(r.id) : short(r.id);
    const more = h("button", { type: "button", class: "ev-act", "data-key": `line-${k}`, onclick: () => showOne(r.id) }, `Line ${lineNo(r)} of Medicare’s file`), due = h("b", { id: `pay-${k}`, "data-v": `${k}-sum` }, cents(r.lump)), vals = YEARS.map((c) => [c, r[`y${c}`]]).concat([["back", r.back]]), withheld = h("span", {}, "Withheld in 2022 ", h("span", { class: "n", "data-v": `${k}-withheld` }, cents(r.withheld)));
    const cap = (c) => (c === "back" ? h("span", { class: "lab" }, "Already paid ", h("span", {}, "in 2022")) : yearButton(c, linesBox)), head = h("div", { class: `head ${k}`, style: { left: "0", top: `${y}px`, width: `${W}px` } }, h("div", { class: "who" }, nameEl, phone ? null : where), phone ? due : said, phone ? h("div", { class: "under" }, where, said, more) : null); pieces.push(head);
    if (none) { const at = y + (phone ? 84 : 42), tall = phone ? 90 : 96; pieces.push(h("p", { class: "zero", style: { left: "0", top: `${at}px`, height: `${tall}px`, width: `${W}px` } }, exempt(r) ? CHILD : "$0, no payment due")); if (!phone) pieces.push(h("div", { class: `add due none ${k}`, style: { left: "0", top: `${at + tall + 8}px` } }, h("span", {}, "Total due"), due, more)); y = at + tall + (phone ? 40 : 84); continue; }
    if (!phone) {
      const apart = 26, col = (W - apart) / 6, X = (i) => col * i + (i === 5 ? apart : 0), top = y + 42, hc = Math.max(44, Math.min(150, (Hroom - 376) / 2)), hf = Math.max(26, Math.min(46, (Hroom - 330) / 7)), P = split(r, 0, top, ((W - 14) * (r.lump)) / most, hc), foot_ = top + hc, base = foot_ + hf;
      goal.set(r.id, { P, down: false, cut: 1, kind: k }); P.forEach((p, i) => { if (vals[i][1]) { const cx = p[0] + p[2] / 2; lead(k, i, `M${cx} ${foot_ + 3}v5L${X(i) + 17} ${base - 5}v5`); } });
      vals.forEach(([c, n], i) => pieces.push(h("div", { class: `val ${k}${v.year === c ? " on" : ""}${col < 150 ? " snug" : ""}`, style: { left: `${X(i)}px`, top: `${base + 3}px`, width: `${col - 10}px` } }, cap(c), h("span", { class: "n", "data-v": `${k}-${c}` }, cents(n)))));
      const low = base + 58; pieces.push(h("div", { class: `add due ${k}`, style: { left: "0", top: `${low}px`, width: `${col * 5 - 14}px` } }, h("span", {}, "Total due"), due, more), h("div", { class: "add right", style: { left: `${col * 4}px`, top: `${low + 7}px`, width: `${col * 2 + apart}px` } }, withheld));
      y = low + 34 + (k === "a" ? Math.max(22, Math.min(44, (Hroom - 400) / 6)) : 0);
    } else {
      const top = y + 84, tall = 252, rowH = tall / 6, len = ((tall - 8) * (r.lump)) / most, P = split(r, 0, top, 70, len, { down: true });
      goal.set(r.id, { P, down: true, cut: 1, kind: k }); P.forEach((p, i) => { if (vals[i][1]) lead(k, i, `M73 ${p[1] + p[3] / 2}h5L122 ${top + rowH * (i + .5)}h6`); });
      vals.forEach(([c, n], i) => pieces.push(h("div", { class: `val phone ${k}${v.year === c ? " on" : ""}`, style: { left: "136px", top: `${top + rowH * i}px`, width: `${W - 136}px`, height: `${rowH}px` } }, cap(c), h("span", { class: "n", "data-v": `${k}-${c}` }, cents(n)))));
      pieces.push(h("div", { class: "add phone", style: { left: "136px", top: `${top + tall + 4}px`, width: `${W - 136}px` } }, h("span", {}, "Withheld in 2022"), withheld.lastChild));
      y = top + tall + 60;
    }
  }
  linesBox.replaceChildren(...pieces); svg.setAttribute("viewBox", `0 0 ${W} ${y}`); svg.setAttribute("width", W); svg.setAttribute("height", y); art.fans.replaceChildren(...fans); linesBox.style.height = `${y}px`;
  for (const [id, o] of art.have) if (goal.has(id)) o.text.replaceChildren();
  art.set(goal, move, () => { for (const o of art.have.values()) { o.text.replaceChildren(); o.g.removeAttribute("role"); } }); placed = []; unit = null;
}
function drawViews() {
  const mini = (k) => { const v = s("svg", { width: 46, height: 28, viewBox: "0 0 46 28", "aria-hidden": "true" }); if (k !== "lines") for (const l of layout(inScope(), 46, 28, [state.value.hospital, state.value.with], { ratio: 1.6, only: k === "smaller" }).leaves) v.append(s("rect", { class: kindOf(l.r), x: l.x + .5, y: l.y + .5, width: Math.max(.5, l.w - 1), height: Math.max(.5, l.h - 1) })); else { const top = Math.max(...marks().map(([, r]) => r.lump)) || 1; marks().forEach(([c, r], i) => v.append(s("rect", { class: c, x: 0, y: i * 15 + .5, width: Math.max(1, (46 * r.lump) / top), height: 6 }), s("path", { class: `t ${c}`, d: `M0 ${i * 15 + 10.5}h6m2 0h6m2 0h6m2 0h6m2 0h6m2 0h6` }))); } return v; };
  views.replaceChildren(...[["all", "All payments"], others().length ? ["smaller", `${others().length} smaller`] : null, ["lines", "Line by line"]].filter(Boolean).map(([k, t]) => h("button", { type: "button", id: `v-${k}`, "aria-pressed": String(k === viewNow()), onclick: () => { if (state.value.view !== k) state.set({ view: k }); document.querySelector(`#v-${k}`).focus({ preventScroll: true }); } }, mini(k), t)));
}
function draw(move) {
  const v = state.value, W0 = main.clientWidth; if (W0 < 240) return; const phone = W0 < 780, lines = v.view === "lines"; main.classList.toggle("phone", phone); main.classList.toggle("narrow", W0 < 1100); main.classList.toggle("is-lines", lines); main.classList.toggle("tight", stage.clientWidth < 1200); main.classList.toggle("slim", !phone && stage.clientWidth < 840); const held = document.activeElement; main.classList.toggle("has-year", !!v.year); main.dataset.year = v.year; ghost = null;
  const W = stage.clientWidth, turn = (last.view === "lines") !== lines; drawViews(); rowsBox.hidden = lines; linesBox.hidden = !lines;
  if (lines) { rowsBox.replaceChildren(); drawLines(W, phone, move, Math.max(430, innerHeight - stage.getBoundingClientRect().top - scrollY - 74)); } else { linesBox.replaceChildren(); drawRows(phone, W); drawAll(W, phone ? 400 : Math.max(290, Math.min(640, innerHeight - (stage.getBoundingClientRect().top + scrollY) - 84)), phone, move); }
  svg.setAttribute("role", lines ? "img" : "listbox"); svg.setAttribute("tabindex", lines ? "-1" : "0"); svg.removeAttribute("aria-activedescendant"); svg.setAttribute("aria-label", lines ? `${show(v.hospital)} and ${show(v.with)}, each payment cut by year, length in dollars` : "Payments, area in dollars");
  const few = viewNow() === "smaller" && placed.find((l) => l.r.id === "rest")?.r, zero = inScope().filter((r) => r.lump === 0 && !exempt(r)).length, out = inScope().filter(exempt).length, act = (id, mark, text, of) => h("button", { type: "button", class: "ev-act", id, "data-key": id, onclick: () => showList(of) }, mark, text), blank = () => s("svg", { width: 26, height: 14, "aria-hidden": "true" }, s("rect", { class: "none", x: .75, y: .75, width: 24.5, height: 12.5 }));
  foot.replaceChildren(...[unit ? h("span", { class: "unit" }, payMark(Math.round(unit[1] * 10) / 10, Math.round(unit[1] * 10) / 10), `${unit[0] >= 1e6 ? `$${unit[0] / 1e6} million` : fmt.usd(unit[0])}`) : null, few ? act("small", payMark(14, 14), `${few.rows.length} smallest: ${brief(few.lump)}`, "small") : null, zero && !lines ? act("zeros", blank(), `${zero} hospital${zero === 1 ? "" : "s"}: $0`, "zero") : null, out && !lines ? act("exempt", s("svg", { width: 14, height: 14, "aria-hidden": "true" }, s("path", { class: "none", d: "M1 7h12" })), `${out} children’s: exempt`, "exempt") : null].filter(Boolean));
  if (move && turn) for (const e of lines ? [linesBox, art.fans] : [rowsBox]) e.animate([{ opacity: 0 }, { opacity: 0, offset: .55 }, { opacity: 1 }], { duration: 720 }); else if (move && lines && last.pair !== v.hospital + v.with) for (const e of [linesBox, art.fans]) e.animate([{ opacity: .1 }, { opacity: .1, offset: .5 }, { opacity: 1 }], { duration: 720 });
  const next = held?.isConnected ? held : held?.dataset?.key && document.querySelector(`main [data-key="${held.dataset.key}"]`); if (next && next !== document.activeElement && next !== document.body) next.focus({ preventScroll: true }); // the same words stand in both pictures
  acts.changed(!state.isDefault()); last = { view: viewNow(), pair: v.hospital + v.with };
}

/* ---------- touching the sheet ---------- */
let point = null;
function light(l) {
  const id = l?.r.id ?? null; if (id === point) return; point = id; for (const [k, o] of art.have) o.g.classList.toggle("point", k === id); svg.classList.toggle("press", !!id);
  const g = l && l.r.id !== "rest" && !"ab".includes(kindOf(l.r)) ? l.r : null; if (g !== ghost) { ghost = g; if (!main.classList.contains("phone")) drawRows(false, stage.clientWidth); }
}
const under = (e) => { const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, d = (l) => Math.hypot(Math.max(l.x - x, 0, x - l.x - l.w), Math.max(l.y - y, 0, y - l.y - l.h)); const near = placed.filter((l) => d(l) < 12 && Math.min(l.w, l.h) < 24).sort((a, b) => d(a) - d(b))[0]; return near ?? placed.find((l) => d(l) === 0) ?? null; };
function press(l) { if (!l) return; const k = kindOf(l.r); light(null); if (k === "rest") return viewNow() === "smaller" ? showList("small") : state.set({ view: "smaller" }); if (k === "a" || k === "b") return state.set({ view: "lines" }); state.set({ with: l.r.id }); }
svg.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && state.value.view !== "lines") light(under(e)); }); svg.addEventListener("pointerleave", () => light(null));
let began = null; svg.addEventListener("pointerdown", (e) => { began = under(e)?.r.id ?? null; });
svg.addEventListener("click", (e) => { const l = under(e); if (state.value.view !== "lines" && l && l.r.id === began) press(l); }); // a press that slid here from another payment chooses nothing
svg.addEventListener("blur", () => { light(null); svg.removeAttribute("aria-activedescendant"); });
svg.addEventListener("keydown", (e) => {
  if (state.value.view === "lines" || !placed.length) return; const at = placed.findIndex((l) => l.r.id === point), go = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (go || e.key === "Home" || e.key === "End") { e.preventDefault(); const l = placed[e.key === "Home" ? 0 : e.key === "End" ? placed.length - 1 : at < 0 ? 0 : (at + go + placed.length) % placed.length]; light(l); svg.setAttribute("aria-activedescendant", `p-${l.r.id.split(":").pop()}`); }
  else if ((e.key === "Enter" || e.key === " ") && at >= 0) { e.preventDefault(); press(placed[at]); } else if (e.key === "Escape") light(null);
});

/* ---------- choosing ---------- */
function chooseHospital(w, me) {
  const other = me === "hospital" ? "with" : "hospital", line = find({ placeholder: "Find a hospital", "aria-label": "Find a hospital" }), box = h("div"), ids = all.map((r) => r.id);
  const fill = () => { const hits = matches(line.input.value, ids, { words: (id) => [`${COUNTIES[by.get(id).county]} County`, show(by.get(id).system), ...by.get(id).sites] }); box.replaceChildren(...hits.map(({ id, by: why }) => h("button", { type: "button", class: "k-row", "data-id": id, "aria-pressed": String(id === state.value[me]), onclick: () => { closeSheet(true); if (id !== state.value[me]) state.set(id === state.value[other] ? { [me]: id, [other]: state.value[me] } : { [me]: id }); } }, h("span", { class: "grow" }, show(id), why ? h("small", {}, why) : null), h("span", { class: "fig" }, brief(by.get(id).lump))))); if (!hits.length) box.append(h("p", { class: "none" }, `No hospital in Medicare’s list here is called “${line.input.value}”`)); };
  line.input.oninput = fill; fill(); openSheet(w, h("div", { role: "dialog", "aria-label": "Hospital", class: "choose" }, line.el, box), { focus: line.input });
}
function chooseScope() {
  const v = state.value, row = (next, name, rows) => h("button", { type: "button", class: "k-row", "data-scope": next.county || next.system || "all", "aria-pressed": String(v.county === next.county && v.system === next.system), onclick: () => { closeSheet(true); state.set(next); } }, h("span", { class: "grow" }, name), h("span", { class: "fig" }, brief(total(rows, "lump"))));
  openSheet(ws, h("div", { role: "dialog", "aria-label": "Place or health system", class: "choose" }, row({ county: "", system: "" }, "Nine counties around Philadelphia", all), h("h3", {}, "County of the hospital"), places.map(([c, rows]) => row({ county: c, system: "" }, COUNTIES[c], rows)), h("h3", {}, "Health system, today’s owner"), systems.map(([k, rows]) => row({ county: "", system: k }, show(k), rows))));
}
wa.onclick = () => chooseHospital(wa, "hospital"); wb.onclick = () => chooseHospital(wb, "with"); ws.onclick = chooseScope;

/* ---------- list, source, download ---------- */
const gapped = (r, k) => (exempt(r) ? gap("na", "exempt") : r[k] ?? UNREPORTED);
const difference = r => Math.round(100 * r.lump) - YEARS.reduce((sum, key) => sum + Math.round(100 * r[`y${key}`]), 0);
const columns = [{ id: "name", head: "Hospital", value: (r) => show(r.id) }, { id: "lump", head: "Total due", unit: "$", decimals: 2, always: true, means: "one-time payment set in the November 2023 rule", value: (r) => gapped(r, "lump") }, { id: "county", head: "County", width: 110, value: (r) => COUNTIES[r.county] }, ...YEARS.map((y) => ({ id: `y${y}`, head: y === "2022" ? "For 2022, to Sep 27" : `For ${y}`, unit: "$", decimals: 2, means: `part of the payment for drugs in ${y}${y === "2022" ? ", January 1 to September 27" : ""}`, value: (r) => gapped(r, `y${y}`) })), { id: "back", head: "Already paid in 2022", unit: "$", decimals: 2, means: "paid during 2022, before and apart from the one-time payment", value: (r) => gapped(r, "back") }, { id: "withheld", head: "Withheld in 2022", unit: "$", decimals: 2, means: "withheld January 1 to September 27, 2022", value: (r) => gapped(r, "withheld") }, { id: "difference", head: "Total due less annual sum", unit: "cents", decimals: 0, record: true, value: difference }];
/** The joined payment that holds this one, when it has no place of its own. */
const held = (id) => (placed.find((l) => l.r.id === "rest")?.r.rows.some((r) => r.id === id) ? art.have.get("rest") : null);
const clean = (t) => t.toLowerCase().replace(/[^a-z]/g, "");
function fillList() {
  const v = state.value, scope = inScope(), small = smallest(scope, [v.hospital, v.with]), part = { paid: scope.filter((r) => r.lump > 0), zero: scope.filter((r) => r.lump === 0 && !exempt(r)), exempt: scope.filter(exempt), small, smaller: others() }[v.of], says = { paid: "hospitals with a payment", zero: "hospitals with $0", exempt: "children’s hospitals, exempt", small: "the smallest payments", smaller: "the smaller payments" }[v.of], place = v.county || v.system ? scopeName() : "";
  table.set({ rows: part ?? scope, total: part || place ? all.length : null, only: part || place ? { says: [place, says].filter(Boolean).join(", "), clear: () => state.set({ of: "", county: "", system: "" }) } : null, chosen: null });
}
const TEXT = "“340 Remedy Payment FR (Section 508 text)”";
function source() {
  const v = state.value, a = A(), b = B(), one = (r) => `${plain(r.id)} (${COUNTIES[r.county]} County, line ${lineNo(r)}), ${exempt(r) ? "$0, exempt as a children’s hospital" : `${cents(r.lump)}${r.lump ? ` (${v.year ? `${cents(r[`y${v.year}`])} of it for ${v.year}` : YEARS.map((y) => `${y}: ${cents(r[`y${y}`])}`).join("; ")})` : ""}, apart from ${cents(r.back)} already paid in 2022`}`, scope = inScope(), n = (f) => scope.filter(f).length;
  return { cite: [`One-time Medicare payments set in the final rule of November 8, 2023, to repay the cut in its rates for 340B outpatient drugs from January 1, 2018 to September 27, 2022: ${one(a)}; ${one(b)}.`, `${scopeName()}: ${cents(total(scope, "lump"))} for ${n((r) => r.lump > 0)} of ${scope.length} Medicare numbers. Amounts are those set in the rule, not proof of receipt. Centers for Medicare & Medicaid Services, CMS-1793-F, Addendum AAA, ${TEXT}, ${FILE}. The Valley Desk, copy of December 24, 2026.`],
    from: [[link("CMS-1793-F, Addendum AAA", FILE), `, Centers for Medicare & Medicaid Services, November 2023. Line numbers are those of its file ${TEXT}.`], ...books.filter((x, i) => books.findIndex((y) => y.url === x.url) === i).map((x) => [link(x.name === "The Cooper Health System" ? "The Cooper Health System, 2023 audited statements" : "University of Pennsylvania, 2024 annual report", x.url)])],
    counted: ["From January 1, 2018 to September 27, 2022, Medicare paid most hospitals the average sales price less 22.5% for drugs they bought at the 340B discount. The Supreme Court ruled against the cut on June 15, 2022. The rule of November 8, 2023 set these payments. On ten lines the annual amounts add to one cent above or below the published payment. Area follows the published payment.", "One row is one Medicare number, which can cover several campuses. The county is the reporting hospital’s.", "Medicare also exempted rural sole community hospitals and certain cancer hospitals. Its file shows them at $0 and does not mark them.", "The published amounts of one hospital can differ by a cent when added. Medicare allowed later corrections, and publishes no claims behind a yearly amount."],
    marks: [{ mark: payMark(), text: "Total due, the one-time payment: area in dollars, cut by the year of the drugs." }, { mark: stubMark(), text: "Already paid during 2022, before the one-time payment and not part of it." }], credit: "Health systems follow the December 2026 directory. Ownership may have differed in 2018–2022." };
}
const save = () => { const v = state.value; download({ file: "medicare-340b-repayment", what: "One-time Medicare 340B payments by hospital", choices: { Compared: `${show(v.hospital)} and ${show(v.with)}`, Place: scopeName(), ...(v.year ? { "Year marked": v.year } : {}) }, ...(table.isOpen ? { shown: table.says } : {}), dates: "Drugs from January 1, 2018 to September 27, 2022; payments set November 8, 2023", definitions: ["The payment repays the cut in Medicare’s rates for 340B outpatient drugs, January 1, 2018 to September 27, 2022.", "The payment is the published amount; the five yearly amounts can differ from it by a cent.", "Already paid in 2022 is separate from the total due.", "Exempt: a children’s hospital, which Medicare left out of the cut and lists at $0. Rural sole community and certain cancer hospitals were also exempt; the file does not mark them.", `The line is that of the file ${TEXT} in Addendum AAA.`], source: ["Centers for Medicare & Medicaid Services, CMS-1793-F, Addendum AAA", FILE], columns: [{ id: "ccn", head: "Medicare number", value: (r) => r.id.slice(9) }, ...columns, { id: "line", head: "Line in Medicare’s file", value: (r) => Number(lineNo(r)) }, { id: "system", head: "Health system in December 2026", value: (r) => show(r.system) }, { id: "chosen", head: "Compared on the page", value: (r) => (r === A() || r === B() ? "yes" : "no") }], rows: table.isOpen ? table.rows : [...inScope()].sort((a, b) => b.lump - a.lump) }); };

try {
  [all, books] = await Promise.all([q("payments"), q("books"), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('400 16px "IBM Plex Sans"')]);
  for (const r of all) { r.sites = JSON.parse(r.sites || "[]"); r.system = rollup(r.id, "ownership"); }
  by = new Map(all.map((r) => [r.id, r])); const groups = (key) => [...d3.group(all, (r) => r[key])].map(([k, rows]) => [k, rows]).sort((a, b) => total(b[1], "lump") - total(a[1], "lump"));
  places = groups("county").filter(([, rows]) => total(rows, "lump") > 0); systems = groups("system").filter(([, rows]) => rows.length > 1 && total(rows, "lump") > 0);
  mend(state, (v) => { const a = by.has(v.hospital) ? v.hospital : HUP, system = systems.some(([k]) => k === v.system) ? v.system : ""; return { hospital: a, with: by.has(v.with) && v.with !== a ? v.with : a === COOPER ? HUP : COOPER, year: YEARS.includes(v.year) ? v.year : "", view: ["lines", "smaller"].includes(v.view) ? v.view : "all", system, county: !system && places.some(([k]) => k === v.county) ? v.county : "", list: v.list === "1" ? "1" : "", of: v.list === "1" && ["paid", "zero", "exempt", "small", "smaller"].includes(v.of) ? v.of : "" }; });
  main.append(h("header", {}, h("div", {}, h("h1", {}, "Medicare’s 340B repayment"), h("p", { id: "sub" }, "Set November 2023 to repay Medicare’s cut in 340B outpatient drug rates, 2018 to September 2022")), views), rowsBox, h("div", { id: "wrap" }, stage), foot); stage.append(linesBox); art = drawing(svg);
  table = list({ name: "Hospitals", things: ["hospital", "hospitals"], columns, sort: ["lump", "down"], needs: 860, width: 600, search: (r) => [short(r.id), r.id.slice(9), show(r.system), ...former(r.id).map((x) => x.name), ...r.sites],
    record: (r) => { const own = r.sites.filter((x) => clean(x) !== clean(show(r.id))), book = books.find((x) => x.id === r.id); return { ids: [["Medicare number", r.id.slice(9)]], facts: [["Total due", gapped(r, "lump"), "$", 2], ...YEARS.map((y) => [y === "2022" ? "For 2022, to Sep 27" : `For ${y}`, gapped(r, `y${y}`), "$", 2]), ["Total due less annual sum", difference(r), "cents", 0], ["Already paid in 2022", gapped(r, "back"), "$", 2], ["Withheld in 2022", gapped(r, "withheld"), "$", 2], ["Health system in December 2026", show(r.system)], ...(lineNo(r) ? [["Line in Medicare’s file", lineNo(r)], ["The file, in Addendum AAA", TEXT]] : []), ...(own.length && r.sites.length > 1 ? [["Campuses under this number", String(r.sites.length)]] : [])], links: [["Medicare’s rule and Addendum AAA", r.url], ...(book ? [[book.name === "The Cooper Health System" ? "Cooper’s 2023 audit" : "Penn’s 2024 annual report", book.url]] : [])], more: h("button", { type: "button", class: "ev-act", "data-put": r.id, onclick: () => { if (r !== A() && r !== B()) state.set({ with: r.id, view: "lines" }); else state.set({ view: "lines" }); } }, r === A() || r === B() ? "Show line by line" : `Show beside ${short(state.value.hospital)}`) }; },
    where: (id) => (art.have.get(id) ?? held(id))?.g ?? null, onpoint: (id) => { const at = art.have.get(id) ?? held(id); for (const o of art.have.values()) o.g.classList.toggle("point", o === at); } });
  acts = corner({ reset: () => state.reset(), source, download: save, list: table }); main.append(acts.el);
  table.onopen = (is) => { state.set(is ? { list: "1" } : { list: "", of: "" }, { replace: true }); if (is || !came) return; const key = came; came = null; const back = () => { const now = document.activeElement; if (now === acts.list || now === document.body) document.querySelector(`main [data-key="${key}"]`)?.focus({ preventScroll: true }); }; setTimeout(back); setTimeout(back, 160); };
  const move = () => !still.matches && !first;
  state.subscribe((v, changed) => { if (changed && changed.every((k) => ["list", "of"].includes(k))) { acts.changed(!state.isDefault()); if (table.isOpen) fillList(); return; } draw(move()); if (table.isOpen !== (v.list === "1")) { if (v.list) table.open(acts.list, { quiet: true }); else table.close(true); } fillList(); announce(`${show(v.hospital)}: ${whole(A().lump)}. ${show(v.with)}: ${whole(B().lump)}.${v.year ? ` For ${v.year}: ${whole(A()[`y${v.year}`])} and ${whole(B()[`y${v.year}`])}.` : ""}`); });
  let wait, was = main.clientWidth, high = innerHeight; addEventListener("resize", () => { clearTimeout(wait); wait = setTimeout(() => { if (main.clientWidth === was && (main.clientWidth < 700 || innerHeight === high)) return; was = main.clientWidth; high = innerHeight; draw(false); }, 60); });
  draw(false); fillList(); if (state.value.list) table.open(acts.list, { quiet: true }); first = false;
  ready();
} catch (e) { fail(e); }
