import { createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, link, links, mend, openSheet, closeSheet, find as line } from "../shared/corner.js";
import { list, download, gap } from "../shared/evidence.js";
import { matches } from "../shared/names.js";
import { load, stand, inForce, num, iso, day, ASOF, OPEN, T0, T1, DAY, COMPANIES, company } from "./data.js";

/*
 * Each line is one pharmacy, as long as its contract: it starts on the day the contract began and is torn off on the day it ended.
 * After its store was reported closed, a contract still in the register is drawn as dashes.
 * Lines with the same days stand together as one piece of paper. The height of paper that a date line crosses is the number under contract that day.
 */
const $ = (x) => document.querySelector(x), page = $("#page"), plot = $("#plot"), still = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), many = (n, a = "pharmacy", b = "pharmacies") => `${n.toLocaleString("en-US")} ${n === 1 ? a : b}`, n0 = (n) => n.toLocaleString("en-US");
const START = { hospital: "facility:390174", with: "facility:390027" }, SAYS = { kept: "under contract on both dates", ended: "ended between the dates", began: "began between the dates", between: "began and ended between the dates", before: "ended before the first date", after: "began after the second date" };
let data, state, table, acts, G, C = {}, hot = null, dragging = false, tween = 0, shown = null; const L = {};
const holder = (k) => data.H.get(state.value[k === "a" ? "hospital" : "with"]), F = () => num(state.value.from), T = () => num(state.value.to);

/* ---- counts ---- */
function count() {
  for (const k of ["a", "b"]) {
    const o = holder(k), zero = () => ({ from: 0, to: 0, kept: 0, ended: 0, began: 0, between: 0, before: 0, after: 0 }), all = zero(), by = {}, at = new Map(); const f = F(), t = T();
    for (const [c] of COMPANIES) { const n = by[c] = zero(); for (const l of o.rows[c]) { const w = stand(l, f, t); at.set(l.id, w); n[w]++; all[w]++; } n.from = n.kept + n.ended; n.to = n.kept + n.began; all.from += n.from; all.to += n.to; }
    C[k] = { o, all, by, at };
  }
}
/* What is picked: side.what.company, such as a.ended.all or ab.any.riteaid. */
const picked = () => { const [side, what, co] = state.value.pick.split("."); return side ? { side, what, co } : null; };
const listed = (l, d) => l.p.shut && l.p.shut <= d && inForce(l, d); // under contract that day, though its store is reported closed
const isIn = (p, k, l) => !p || (p.side.includes(k) && (p.co === "all" || p.co === l.p.co) && (p.what === "any" || p.what === C[k].at.get(l.id) || (p.what === "from" && inForce(l, F())) || (p.what === "to" && inForce(l, T()))));
const pick = (code) => { const same = state.value.pick === code; hot = null; state.set({ pick: same ? "" : code, pharmacy: "" }); if (!same && !table.isOpen) table.open(acts.list); };

/* ---- lay out ---- */
function size() {
  const W = Math.max(300, page.clientWidth), H = innerHeight, phone = W < 700, mid = !phone && W < 1180, low = !phone && H < 760; page.classList.toggle("phone", phone); page.classList.toggle("mid", mid); page.classList.toggle("low", low);
  const m = parseFloat(getComputedStyle(page).getPropertyValue("--m")), label = phone ? 0 : mid ? 96 : 116, between = phone ? 14 : mid ? 28 : 56, nums = phone ? 0 : mid ? 78 : 98, pw = (W - 2 * m - label - between) / 2;
  const x = { a: m + label, b: m + label + pw + between }; page.style.setProperty("--k-margin", `${m}px`);
  return { W, H, phone, mid, low, m, label, nums, pw, xw: pw - nums, x };
}
function lay() {
  const g = size(); heads(g);
  const headH = Math.max(L.a.head.offsetHeight, L.b.head.offsetHeight, dragging && G ? G.headH : 0), flags = headH + (g.phone ? 12 : g.low ? 8 : 14), y0 = flags + (g.phone ? 84 : g.low ? 48 : 52);
  const need = Object.fromEntries(COMPANIES.map(([c]) => [c, Math.max(holder("a").rows[c].length, holder("b").rows[c].length)])), use = COMPANIES.filter(([c]) => need[c]), total = use.reduce((q, [c]) => q + need[c], 0), top = g.phone ? 24 : 0, gapY = g.phone ? 8 : g.low ? 5 : 7, least = g.phone ? 0 : g.low ? 20 : 22;
  const extra = dragging && G ? G.extra : {}, X = (d) => (clamp(d, T0, T1) - T0) / (T1 - T0) * g.xw; let out;
  for (let turn = 0; turn < 4; turn++) {
    const room = Math.max(g.phone ? 400 : 300, g.H - plot.offsetTop - y0 - 54) - use.reduce((q, [c]) => q + gapY + top + (extra[c] ?? 0), 0), fit = (p) => use.reduce((q, [c]) => q + Math.max(least, need[c] * p), 0);
    let pitch = 8; while (pitch > (total > 420 || g.low || g.mid ? .75 : g.phone ? 1.25 : 1) && fit(pitch) > room) pitch -= .125;
    const y = {}, tall = {}; let at = y0; for (const [c] of use) { y[c] = at + top; tall[c] = Math.max(least, need[c] * pitch); at += top + tall[c] + gapY + (extra[c] ?? 0); }
    out = { ...g, headH, flags, y0, y, tall, pitch, extra, bottom: at, use, X }; if (dragging) break;
    let short = false; out.tags = { a: [], b: [] }; for (const [c] of use) for (const k of ["a", "b"]) { const { tags, lost } = place(out, k, c); out.tags[k].push(...tags); if (lost && turn < 3) { extra[c] = Math.max(extra[c] ?? 0, 0) + 9; short = true; } }
    if (!short) break;
  }
  return out;
}
/* What ended between the two dates is written at its torn ends: the number, and the day when at least BUSY of them ended together. */
const BUSY = 5, pen = document.createElement("canvas").getContext("2d"), TALL = 15;
const wide = (words) => { pen.font = '600 13px "IBM Plex Sans"'; return Math.ceil(pen.measureText(words).width); };
function ends(k, c, what) {
  const all = C[k].o.rows[c].map((l, i) => ({ l, i, run: l.runs.findLast(([, z]) => z > F() && z <= T()) })).filter(({ l }) => C[k].at.get(l.id) === what); if (!all.length) return null;
  const by = new Map(); for (const e of all) by.set(e.run[1], [...(by.get(e.run[1]) ?? []), e]); const [z, most] = [...by].sort((p, q) => q[1].length - p[1].length || q[0] - p[0])[0], big = most.length >= BUSY;
  return { all, n: all.length, day: big ? day(iso(z)) : "", long: big ? day(iso(z), "long") : "", most: big ? most.length : 0, near: big ? most : all };
}
function place(g, k, c) {
  const rows = C[k].o.rows[c], y0 = g.y[c], p = g.pitch, xf = g.X(F()), tags = [], floor = y0 + g.tall[c] + (g.extra[c] ?? 0) + 5; let lost = false;
  for (const what of ["ended", "between"]) {
    const e = ends(k, c, what); if (!e) continue; const whole = e.most === e.n, verb = what === "ended" ? "ended" : "began, then ended";
    const tall = g.phone && what === "between" ? 30 : TALL;
    const words = tall === 30 ? [`${n0(e.n)} began,\nthen ended`] : !e.day ? [`${n0(e.n)} ${verb}`] : whole ? [...new Set([`${n0(e.n)} ${verb} ${e.day}`, `${n0(e.n)} ${verb}`])] : [`${n0(e.n)} ${verb}, ${n0(e.most)} on ${e.day}`, `${n0(e.n)} ${verb}`];
    const mine = new Set(e.all.map((q) => q.l)), spots = e.near.map(({ i, run: [a, z] }) => ({ x0: g.X(a), x1: g.X(z), y0: y0 + i * p, y1: y0 + (i + 1) * p })), tips = [...new Set(spots.map((q) => q.x1))].slice(0, 12), start = Math.min(...spots.map((q) => q.x0));
    let best = null;
    for (const [turn, text] of words.entries()) {
      const w = Math.max(...text.split("\n").map(word => wide(word))) + 2;
      for (const x of [xf - 7 - w, xf + 7, start - 8 - w, ...tips.flatMap((q) => [q + 7, q - w - 11, q - w])]) {
        if (x < (g.phone ? -6 : 0) || x + w > g.xw - 5) continue; const cross = x < xf + 4 && x + w > xf - 4;
        for (let y = y0 - 2; y + tall <= floor; y += 1) {
          if (tags.some((q) => q.x < x + w + 6 && q.x + q.w + 6 > x && q.y < y + tall && q.y + tall > y)) continue;
          let free = true, inside = true; for (let i = Math.max(0, Math.floor((y + 2 - y0) / p)), z = Math.min(rows.length - 1, Math.ceil((y + tall - 2 - y0) / p) - 1), full = y >= y0 && y + tall <= y0 + rows.length * p; i <= z || !full; i++) { if (!full) inside = false; if (i > z) break; const over = rows[i].runs.filter(([a, q]) => q > T0 && g.X(a) < x + w + 3 && g.X(q) > x - 3); if (over.length) free = false; if (!mine.has(rows[i]) || !over.some(([a, q]) => g.X(a) <= x - 3 && g.X(q) >= x + w + 8)) inside = false; if (!free && !inside) break; }
          if (!free && !inside) continue;
          let far = 1e9, to = null, gap = 0; if (inside) far = 0; else for (const q of spots) { const dx = Math.max(0, x - q.x1, q.x0 - x - w), dy = Math.max(0, y + 2 - q.y1, q.y0 - y - tall + 2), d = dx + dy * 1.5 + Math.max(0, q.x1 - x - w - 12) * .4; if (d < far) { far = d; to = q; gap = Math.hypot(dx, dy); } }
          const mid = inside ? Math.abs(y + tall / 2 - (spots[0].y0 + spots.at(-1).y1) / 2) * .1 : 0, cost = far + mid + (cross ? 120 : 0) + (inside ? 0 : 6) + turn * 60; if (!best || cost < best.cost) best = { cost, x, y, w, text, tall, inside, gap, to };
        }
      }
    }
    if (best) tags.push({ ...best, key: `${k}-${what}-${c}`, code: `${k}.${what}.${c}`, what, c, n: e.n, dy: best.y - y0, says: `${company[c]}, ${C[k].o.name}: ${many(e.n)} ${SAYS[what]}${e.day ? `, ${whole ? "all" : n0(e.most)} on ${e.long}` : ""}` }); else lost = true;
    if (best && best.cost > 60 && (g.extra[c] ?? 0) < 18) lost = true;
  }
  return { tags, lost };
}

/* ---- paper ---- */
const FADE = 13, f1 = (v) => v.toFixed(2);
function strip(x0, x1, y, hh, torn, tooth) {
  if (!torn || hh < 3) return `M${f1(x0)} ${f1(y)}H${f1(x1)}v${f1(hh)}H${f1(x0)}z`;
  const n = Math.max(1, Math.round(hh / 6)), e = hh / n, d = Math.min(tooth, (x1 - x0) * .6); let p = `M${f1(x0)} ${f1(y)}H${f1(x1)}`; for (let i = 0; i < n; i++) p += `L${f1(x1 - d)} ${f1(y + (i + .5) * e)}L${f1(x1)} ${f1(y + (i + 1) * e)}`; return `${p}H${f1(x0)}z`;
}
const mark = (cls, torn) => s("svg", { width: 22, height: 12, "aria-hidden": "true" }, s("path", { class: cls, d: strip(0, 21, .5, 11, torn, 4) }), s("path", { class: "print", "stroke-width": .8, d: "M0 4H22M0 8H22" }), cls === "between" ? s("path", { class: "edge", d: "M19 .5L15.500 3.2L19 6L15.500 8.700L19 11.500" }) : null);
function paint(g, k) {
  const { o, at } = C[k], me = L[k], P = picked(), d = {}, add = (c, v) => { d[c] = (d[c] ?? "") + v; }; let print = "", edge = "", edgeOff = "";
  for (const [c] of g.use) {
    const ls = o.rows[c]; let i = 0;
    while (i < ls.length) {
      const l = ls[i], w = at.get(l.id), on = isIn(P, k, l), sig = `${l.runs.join(";")}${l.p.shut}`; let j = i + 1; while (j < ls.length && `${ls[j].runs.join(";")}${ls[j].p.shut}` === sig && isIn(P, k, ls[j]) === on) j++;
      const y = g.y[c] + i * g.pitch, hh = (j - i) * g.pitch;
      for (const [a, z] of l.runs) { if (z <= T0) continue; const x0 = a < T0 ? -FADE : g.X(a), x1 = Math.max(x0 + 1, g.X(z)), torn = z <= T1; const w1 = z <= F() ? "before" : a > T() ? "after" : w; const cut = l.p.shut && a < l.p.shut && z > l.p.shut ? g.X(l.p.shut) : x1; add(on ? w1 : `${w1} off`, strip(x0, cut, y, hh, torn && cut === x1, g.phone ? 3 : 6)); if (cut < x1) add(on ? "shut" : "shut off", strip(cut, x1, y, hh, torn, g.phone ? 3 : 6)); for (let q = i; q <= j; q++) print += `M${f1(x0)} ${f1(g.y[c] + q * g.pitch)}H${f1(x1)}`; if (w1 === "between" && torn) { const e = `M${f1(x1 - 1.5)} ${f1(y)}v${f1(hh)}`; if (on) edge += e; else edgeOff += e; } }
      i = j;
    }
  }
  stamps(g, k, P);
  me.bands.replaceChildren(...Object.entries(d).map(([c, v]) => s("path", { class: c, d: v })), s("path", { class: "edge", d: edge }), s("path", { class: "edge off", d: edgeOff }), g.pitch >= 1.1 ? s("path", { class: "print", "stroke-width": Math.min(1, g.pitch * .22), d: print }) : "");
}
function stamps(g, k, P) {
  const live = new Set(), leads = [];
  for (const q of g.tags?.[k] ?? []) {
    if (P && !(P.side.includes(k) && (P.co === "all" || P.co === q.c) && [q.what, "any", ...(q.what === "ended" ? ["from"] : [])].includes(P.what))) continue;
    let b = L.tags.get(q.key); if (!b) { b = h("button", { type: "button", "data-key": q.key }); L.tags.set(q.key, b); plot.append(b); } live.add(q.key);
    b.className = `n stamp${q.inside ? " in" : ""}`; b.dataset.side = k; b.textContent = q.text; b.style.whiteSpace = "pre"; b.style.height = q.tall + "px"; b.setAttribute("aria-label", q.says); b.setAttribute("aria-pressed", String(state.value.pick === q.code)); b.onclick = () => pick(q.code);
    b.style.left = `${g.x[k] + q.x - (q.inside ? 5 : 0)}px`; b.style.top = `${g.y[q.c] + q.dy}px`; b.style.width = `${q.w + (q.inside ? 10 : 0)}px`;
    if (!q.inside && q.gap > 9) { const x = clamp(q.to.x1 - 1, q.x + 2, q.x + q.w - 2), y = g.y[q.c] + q.dy, down = q.y > q.to.y1; leads.push(`M${f1(q.to.x1 - 1)} ${f1(down ? q.to.y1 : q.to.y0)}L${f1(x)} ${f1(down ? y + 1 : y + q.tall)}`); }
  }
  for (const [key, b] of L.tags) if (b.dataset.side === k && !live.has(key)) { L.tags.delete(key); b.remove(); }
  L[k].leads.setAttribute("d", leads.join(""));
}
function frame(g, k) {
  const me = L[k], o = C[k].o, x = g.x[k], bits = []; me.svg.style.left = `${x}px`; const up = g.y0 - 26, tall = g.bottom - up; me.svg.style.top = `${up}px`; me.svg.setAttribute("width", g.xw); me.fade.setAttribute("y", g.y0 - 2); me.fade.setAttribute("height", Math.max(0, g.bottom - g.y0 + 2)); me.svg.setAttribute("height", tall); me.svg.setAttribute("viewBox", `0 ${up} ${g.xw} ${tall}`);
  const year = g.xw / 10, step = year >= 20 ? 1 : 2;
  for (let i = 2017; i <= 2026; i++) { const a = g.X(num(`${i}-01-01`)), z = i === 2026 ? g.xw : g.X(num(`${i + 1}-01-01`)); bits.push(s("line", { class: "grid", x1: a, x2: a, y1: g.y0 - 8, y2: g.bottom })); if ((i - 2017) % step === 0) bits.push(s("text", { x: (a + z) / 2, y: g.y0 - 12, "text-anchor": "middle" }, year >= 37 ? i : `’${String(i).slice(2)}`)); }
  // time for which the file has no registration of the hospital
  if (o.reg && g.bottom) { let from = T0; const holes = []; for (const [a, z] of [...o.reg, [T1 + 1, Infinity]]) { if (a > from + 1) holes.push([from, Math.min(a, T1)]); from = Math.max(from, z); if (from > T1) break; } me.holes = holes.filter(([a, z]) => z > a); for (const [a, z] of me.holes) bits.push(s("rect", { class: "noreg", x: g.X(a), width: g.X(z) - g.X(a), y: g.y0 - 4, height: g.bottom - g.y0 })); } else me.holes = [];
  me.frame.replaceChildren(...bits);
  me.none.hidden = o.lines.length > 0; me.none.style.left = `${x + 8}px`; me.none.style.top = `${g.y0 + 30}px`;
}
function numbers(g) {
  const P = picked(); L.reg.hidden = g.phone; L.reg.style.left = `${g.m}px`; L.reg.style.top = `${g.y0 - 27}px`;
  const button = (key, n, cls, code, says) => { let b = L.cells.get(key); if (!b) { b = h("button", { type: "button", "data-key": key }); L.cells.set(key, b); } b.className = `n ${cls}`; b.textContent = n0(n); b.disabled = !n; b.setAttribute("aria-label", says); b.setAttribute("aria-pressed", String(state.value.pick === code)); b.onclick = () => pick(code); return b; };
  for (const [c, name] of COMPANIES) {
    const has = g.y[c] !== undefined; let el = L.co[c]; if (!el) { el = L.co[c] = h("button", { type: "button", class: "n co", "data-key": `co-${c}`, onclick: () => pick(`ab.any.${c}`) }, name); plot.append(el); }
    el.style.position = "absolute"; el.hidden = !has; if (has) { el.style.left = `${g.m}px`; el.style.top = `${g.y[c] - (g.phone ? 25 : 2)}px`; el.setAttribute("aria-pressed", String(state.value.pick === `ab.any.${c}`)); el.setAttribute("aria-label", `${name}, both sides, all pharmacies since 2017`); el.classList.toggle("dim", !!P && P.co !== "all" && P.co !== c); }
    for (const k of ["a", "b"]) { const key = `${k}-${c}`; let e = L.pair[key]; if (!e) { e = L.pair[key] = h("div", { class: "pair" }); plot.append(e); } e.hidden = !has || !C[k].o.rows[c].length; if (e.hidden) continue; const n = C[k].by[c], o = C[k].o;
      if (!e.firstChild) e.append(button(`${key}-f`, 0, "", "", ""), h("span", { "aria-hidden": "true" }, "→"), button(`${key}-t`, 0, "to", "", ""));
      button(`${key}-f`, n.from, "", `${k}.from.${c}`, `${name}, ${o.name}: ${many(n.from)} on ${day(state.value.from)}`); button(`${key}-t`, n.to, "to", `${k}.to.${c}`, `${name}, ${o.name}: ${many(n.to)} on ${day(state.value.to)}`);
      e.style.top = `${g.y[c] - (g.phone ? 25 : 2)}px`; e.style.left = `${g.x[k] + g.xw + g.nums}px`; e.classList.toggle("dim", !!P && ((P.co !== "all" && P.co !== c) || !P.side.includes(k))); }
  }
}
function heads(g) {
  for (const k of ["a", "b"]) {
    const me = L[k], { o, all } = C[k]; me.head.style.left = `${k === "a" ? g.m : g.x.b}px`; me.head.style.width = `${k === "a" ? g.pw + g.label : g.pw}px`;
    me.word.textContent = o.name; if (!g.phone && me.word.offsetWidth > (k === "a" ? g.pw + g.label : g.pw)) me.word.textContent = o.short; me.word.setAttribute("aria-label", `${o.name}, change the ${k === "a" ? "first" : "second"} hospital`);
    const part = (what, n, text, says) => { const b = me.part[what]; b.lastChild.replaceChildren(h("b", {}, n0(n)), ` ${text}`); b.hidden = !n && what === "between"; b.disabled = !n; b.setAttribute("aria-pressed", String(state.value.pick === `${k}.${what}.all`)); b.setAttribute("aria-label", `${o.name}: ${many(n)} ${says}`); };
    for (const w of ["from", "to"]) { const b = me[w]; b.textContent = n0(all[w]); b.disabled = !all[w]; b.setAttribute("aria-pressed", String(state.value.pick === `${k}.${w}.all`)); b.setAttribute("aria-label", `${o.name}: ${many(all[w])} on ${day(state.value[w])}`); }
    part("kept", all.kept, "both dates", SAYS.kept); part("ended", all.ended, "ended", SAYS.ended); part("began", all.began, "began", SAYS.began); part("between", all.between, "began, then ended", SAYS.between);
  }
}
function cuts(g) {
  let fromEnd = 0; for (const k of ["a", "b"]) for (const w of ["from", "to"]) { const e = L[k][w === "from" ? "cutF" : "cutT"], d = num(state.value[w]), x = g.X(d); e.style.left = `${g.x[k] + x}px`; const up = g.phone && w === "to" ? 28 : 0; e.style.top = `${g.flags + up}px`; e.style.height = `${g.bottom - g.flags - up - 4}px`; const b = e.firstChild, t = day(state.value[w]); if (b.textContent !== t) b.textContent = t; const wide = b.offsetWidth, min = g.phone ? 0 : k === "a" ? -g.label : g.mid ? -26 : -50, max = g.xw + g.nums; if (w === "from") fromEnd = Math.max(min, x - wide) + wide; const at0 = w === "from" ? fromEnd - wide : Math.min(max - wide, Math.max(x, g.phone ? 0 : fromEnd + 2)); b.style.left = `${at0 - x - (at0 === x ? .75 : 0) + (w === "from" && fromEnd === x ? .75 : 0)}px`;
    if (k === "a") { e.setAttribute("aria-valuemin", T0); e.setAttribute("aria-valuemax", T1); e.setAttribute("aria-valuenow", d); e.setAttribute("aria-valuetext", `${day(state.value[w], "long")}, ${C.a.o.short} ${C.a.all[w]}, ${C.b.o.short} ${C.b.all[w]}`); } }
}
function render(g) { for (const k of ["a", "b"]) { frame(g, k); paint(g, k); } numbers(g); cuts(g); plot.style.height = `${g.bottom}px`; L.pin(); }
/** changed: the sides whose hospital is new. Their paper runs out from the left; the other side slides to its new height. */
function draw(changed = [], soft = false) {
  cancelAnimationFrame(tween); count(); words(); const old = G, g = lay(); G = g; const move = !still.matches && !soft && old && old.W === g.W && (changed.length || old.pitch !== g.pitch);
  plot.classList.toggle("glide", !still.matches && !soft && !!old && !dragging); if (!move) { for (const k of ["a", "b"]) L[k].roll.setAttribute("width", 5000); render(g); return; }
  const t0 = performance.now(), go = (now) => {
    const t = clamp((now - t0) / 560, 0, 1), e = 1 - (1 - t) ** 3, mix = (a, b) => a + (b - a) * e, y = {}; for (const c in g.y) y[c] = old.y[c] === undefined ? g.y[c] : mix(old.y[c], g.y[c]);
    render({ ...g, tags: t < 1 ? null : g.tags, y, pitch: mix(old.pitch, g.pitch), bottom: Math.max(g.bottom, t < 1 ? mix(old.bottom, g.bottom) : 0) }); for (const k of ["a", "b"]) L[k].roll.setAttribute("width", changed.includes(k) && t < 1 ? 20 + e * (g.xw + 20) : 5000); if (t < 1) tween = requestAnimationFrame(go);
  }; go(t0);
}

/* ---- words ---- */
function words() {
  const ids = [state.value.hospital, state.value.with], to = ids.includes("clinics") ? "Philadelphia-area hospitals and clinics" : "Philadelphia-area hospitals"; $("#what").textContent = `Pharmacies under contract with ${to}${page.clientWidth < 700 ? ", by registered name" : ""}`;
  const reg = ["a", "b"].some((k) => { const o = C[k].o; return o.reg && (!o.reg.length || o.reg[0][0] > T0 + 1 || o.reg.some(([, z]) => z <= T1)); });
  $("#key").replaceChildren(h("span", {}, s("svg", { width: 22, height: 12, "aria-hidden": "true" }, s("rect", { class: "kept", y: 5, width: 22, height: 2.5 })), "One line, one pharmacy"), h("span", {}, mark("before"), T() < T1 ? "Outside the two dates" : `Ended by ${day(state.value.from)}`), ["a", "b"].some((k) => C[k].o.lines.some((l) => listed(l, T1))) ? h("span", {}, s("svg", { width: 22, height: 12, "aria-hidden": "true" }, s("path", { class: "dashmark", d: "M1 2V10M5 2V10M9 2V10M13 2V10M17 2V10M21 2V10" })), "Still listed, store reported closed") : "", reg ? h("span", {}, s("svg", { width: 22, height: 12, "aria-hidden": "true" }, s("path", { class: "hatchmark", d: "M0 12L12 0M5 12L17 0M10 12L22 0M0 7L7 0M15 12L22 5" })), "No 340B registration on file") : "");
}
const span = (l) => `${l.runs.map(([a, z]) => (z === Infinity ? `since ${day(iso(a))}` : `${day(iso(a))} to ${day(iso(z))}`)).join(", then ")}${listed(l, T1) ? `; store reported closed ${day(iso(l.p.shut))}` : ""}`;
function tell() {
  const l = hot ?? shown, el = $("#read"); page.classList.toggle("asked", !!l); el.hidden = !l; if (l) el.replaceChildren(h("b", {}, l.p.name), `, ${l.p.street}, ${l.p.town}. ${C[side(l)].o.name}: ${span(l)}`);
}
const side = (l) => (l.holder === state.value.hospital ? "a" : "b");
L.pin = () => { for (const k of ["a", "b"]) { const l = hot ?? shown, me = L[k]; if (!l || side(l) !== k || G.y[l.p.co] === undefined) { me.pin.replaceChildren(); continue; } const i = C[k].o.rows[l.p.co].indexOf(l), t = Math.max(3, G.pitch), y = G.y[l.p.co] + (i + .5) * G.pitch - t / 2; me.pin.replaceChildren(...l.runs.filter(([, z]) => z > T0).flatMap(([a, z]) => { const x = G.X(a), w = Math.max(3, G.X(z) - x); return [s("rect", { class: "halo", x: x - 2, y: y - 2, width: w + 4, height: t + 4 }), s("rect", { class: "hot", id: `line-${k}`, x, y, width: w, height: t })]; })); } };
const point = (l, from) => { if (dragging || hot === l) return; hot = l; tell(); L.pin(); if (from !== "list") table.point(l?.id ?? null); };
const choose = (l) => { hot = null; const on = l && l.id !== state.value.pharmacy; state.set({ pharmacy: on ? l.id : "", ...(on && !isIn(picked(), side(l), l) ? { pick: "" } : {}) }); if (on && !table.isOpen) table.open(acts.list); };

/* ---- choosing ---- */
function choices(by, key) {
  const v = state.value, other = key === "hospital" ? "with" : "hospital", f = F(), t = T();
  const rows = [...data.H.values()].map((o) => { let a = 0, b = 0, e = 0, n = 0; for (const l of o.lines) { const w = stand(l, f, t); if (w === "kept") a++, b++; else if (w === "ended") a++, e++; else if (w === "began") b++, n++; } return { o, a, b, e, n }; }).sort((x, y) => !!y.o.group - !!x.o.group || y.b - x.b || y.a - x.a || x.o.name.localeCompare(y.o.name));
  const go = (id) => { closeSheet(true); if (id === v[other]) state.set({ [other]: v[key], [key]: id, pick: "", pharmacy: "" }); else if (id !== v[key]) state.set({ [key]: id, pick: "", pharmacy: "" }); };
  const box = h("div", {}), put = (text) => { const ids = text ? matches(text, rows.filter((r) => !r.o.group).map((r) => r.o.id)).map((m) => [m.id, m.by]) : null, low = text.toLowerCase(), see = ids ? [...rows.filter((r) => r.o.group && r.o.name.toLowerCase().includes(low)).map((r) => [r, ""]), ...ids.map(([id, why]) => [rows.find((r) => r.o.id === id), typeof why === "string" ? why : ""])] : rows.map((r) => [r, ""]);
    box.replaceChildren(...see.map(([r, why]) => h("button", { type: "button", class: "k-row", "data-id": r.o.id, "aria-pressed": String(r.o.id === v[key]), "aria-label": `${r.o.name}, ${r.o.county}: ${r.a} to ${r.b} pharmacies, ${r.e} ended, ${r.n} began`, onclick: () => go(r.o.id) }, h("span", {}, r.o.name, h("small", {}, why ? `${why}, ${r.o.county}` : r.o.county)), h("span", {}, r.a || r.b ? `${n0(r.a)} → ${n0(r.b)}` : "none"), h("span", {}, r.e ? n0(r.e) : "0"), h("span", {}, r.n ? n0(r.n) : "0"))), see.length ? "" : h("p", { style: { padding: "8px 20px" } }, "No match")); };
  const seek = line({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => put(seek.input.value.trim()) }); put("");
  openSheet(by, h("div", { class: "pick" }, seek.el, h("p", { class: "cols" }, h("span", {}, "Under contract"), h("span", {}, `${shortDay(v.from)} → ${shortDay(v.to)}`), h("span", {}, "Ended"), h("span", {}, "Began")), box), { focus: seek.input });
}
const shortDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });
/* A held date stops at month ends and at the days on which many contracts ended together. The arrow keys go to any day. */
const ENDS = [], stops_ = () => { for (let y = 2016, m = 12; ;) { const d = Date.UTC(y, m, 0) / 864e5; if (d >= T1) break; ENDS.push(d); if (++m > 12) { m = 1; y++; } } ENDS.push(T1); };
const busy = () => { const by = new Map(); for (const k of ["a", "b"]) for (const l of C[k].o.lines) for (const [, z] of l.runs) { if (z > T0 && z < T1) by.set(z, (by.get(z) ?? 0) + 1); } return [...by].filter(([, n]) => n >= BUSY).sort((p, q) => q[1] - p[1]).slice(0, 4); };
const later = (d, years) => { const x = new Date(d * DAY), m = x.getUTCMonth(); x.setUTCFullYear(x.getUTCFullYear() + years); if (x.getUTCMonth() !== m) x.setUTCDate(0); return Math.round(x / DAY); };
const setDate = (w, d, live) => { d = iso(w === "from" ? clamp(d, T0, T() - 1) : clamp(d, F() + 1, T1)); if (d !== state.value[w]) state.set({ [w]: d }, { replace: live }); };
function hold(e, k, w) {
  let from = null, moved = false, begun = "", stops = ENDS;
  e.addEventListener("pointerdown", (ev) => { if (ev.button) return; ev.preventDefault(); e.setPointerCapture(ev.pointerId); from = ev.clientX - (plot.getBoundingClientRect().left + parseFloat(e.style.left)); moved = false; begun = state.value[w]; stops = [...ENDS, ...busy().map(([d]) => d)]; L.a[w === "from" ? "cutF" : "cutT"].focus({ preventScroll: true, focusVisible: false }); });
  e.addEventListener("pointermove", (ev) => { if (from === null) return; const x = ev.clientX - from - plot.getBoundingClientRect().left - G.x[k]; if (!moved && Math.abs(x - G.X(num(state.value[w]))) < 4) return; if (!moved) { moved = dragging = true; hot = null; e.classList.add("held"); } const d = T0 + x / G.xw * (T1 - T0); setDate(w, stops.reduce((p, q) => (Math.abs(q - d) < Math.abs(p - d) ? q : p)), true); });
  const stop = () => { if (from === null) return; from = null; e.classList.remove("held"); if (moved) { dragging = false; const end = state.value[w]; if (end !== begun) { state.set({ [w]: begun }, { replace: true }); state.set({ [w]: end }); } draw(); feed(); say(); } else years(L.a[w === "from" ? "cutF" : "cutT"], e, w); };
  e.addEventListener("pointerup", stop); e.addEventListener("pointercancel", stop);
  if (k === "a") e.addEventListener("keydown", (ev) => { const i = num(state.value[w]), to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, PageUp: later(i, 1), PageDown: later(i, -1), Home: T0, End: T1 }[ev.key]; if (to !== undefined) { ev.preventDefault(); setDate(w, to, ev.repeat); say(); } else if (["Enter", " "].includes(ev.key)) { ev.preventDefault(); years(e, e, w); } });
}
function years(by, below, w) {
  const many_ = new Map(busy()), all = [...new Set([...ENDS.filter((d) => iso(d).endsWith("12-31") || d === T1), ...many_.keys()])].filter((d) => (w === "from" ? d < T() : d > F())).sort((p, q) => q - p);
  openSheet(by, h("div", { class: "days" }, all.map((d) => h("button", { type: "button", class: "k-row", "data-date": iso(d), "aria-pressed": String(iso(d) === state.value[w]), onclick: () => { closeSheet(true); setDate(w, d); say(); } }, h("span", {}, day(iso(d))), many_.has(d) ? h("span", { class: "gone" }, `${n0(many_.get(d))} ended`) : null))), { below: below.firstChild });
}
const say = () => announce(["a", "b"].map((k) => { const { o, all } = C[k]; return `${o.name}: ${all.from} to ${all.to} pharmacies, ${all.ended} ended, ${all.began} began`; }).join(". "));

/* ---- list, source, download ---- */
const NOW = gap("na", "in force");
/* The period that counts at the two dates: the one that ended, began or did both between them. All periods stand in the opened record. */
const period = (l) => { const f = F(), t = T(), w = C[side(l)].at.get(l.id), on = (d) => l.runs.find(([a, z]) => a <= d && z > d); return w === "kept" ? [on(f)[0], on(t)[1]] : w === "ended" ? on(f) : w === "began" ? on(t) : w === "between" ? l.runs.findLast(([a, z]) => a > f && z <= t) : w === "before" ? l.runs.findLast(([, z]) => z <= f) : l.runs.find(([a]) => a > t); };
const columns = [
  { id: "name", head: "Pharmacy", width: 150, value: (l) => l.p.name, show: (v, l) => `${v}, ${l.p.town}` },
  { id: "ended", head: "Ended", unit: "date", always: true, value: (l) => { const z = period(l)[1]; return z === Infinity ? NOW : iso(z); }, means: "first day without a contract, for the period that counts at the two dates; in force on the day of the register’s export if none" },
  { id: "holder", head: "Hospital", get width() { const w = document.documentElement.clientWidth; return w >= 700 && w < 1280 ? 280 : 86; }, always: true, value: (l) => data.H.get(l.holder).name },
  { id: "began", head: "Began", unit: "date", value: (l) => iso(period(l)[0]), means: "first day of the period that counts at the two dates; earlier periods are under Periods in force" },
  { id: "town", head: "Town", record: true, value: (l) => l.p.town }, { id: "co", head: "Company", value: (l) => company[l.p.co], means: "from the pharmacy’s name and trade name in the register" },
  { id: "stand", head: "At the two dates", width: 150, value: (l) => SAYS[C[side(l)].at.get(l.id)] },
  { id: "street", head: "Address", record: true, value: (l) => `${l.p.street}, ${l.p.town} ${l.p.zip}` }, { id: "raw", head: "Name in the register", record: true, value: (l) => [l.p.raw, l.p.trade].filter(Boolean).join("; ") }, { id: "k", head: "HRSA pharmacy number", record: true, value: (l) => l.p.k },
  { id: "owner", head: "Owner", record: true, value: (l) => l.p.owner ?? gap("na", "not identified"), means: "parent company now, or the last one, matched by name to the subsidiaries it lists in federal filings; the legal entity of each store was not checked" },
  { id: "store", head: "Store", record: true, value: (l) => (listed(l, T1) ? `reported closed ${day(iso(l.p.shut))}` : gap("na", "not checked")), means: "from press reports, checked only for contracts in force under Rite Aid, Eckerd and Thrift Drug names" },
  { id: "registrations", head: "340B ID and contract", record: true, value: (l) => l.all.map(r => `${r.i} / ${r.c}`).join(", ") },
  { id: "runs", head: "Periods in force", record: true, value: (l) => l.runs.map(([a, z]) => `${iso(a)} to ${z === Infinity ? ASOF + " (active)" : iso(z)}`).join("; ") },
];
const record = (l) => ({ ids: [["HRSA pharmacy", l.p.k]], links: [["HRSA register", data.source[0].url]], more: h("div", { class: "trail" }, h("h3", {}, "Contracts"), h("ul", {}, [...l.all].map((r) => h("li", {}, `${day(r.b)} to ${r.x ? day(r.x) : day(ASOF) + " (active)"}, `, link(`contract ${r.c}, ${r.i}`, "/api/data/v1/records?id=" + encodeURIComponent(r.rid)))))) });
const says = (p) => { const who = p.side === "ab" ? "" : `${C[p.side].o.name}, `, co = p.co === "all" ? "" : `${company[p.co]}, `; return `${who}${co}${p.what === "any" ? "since 2017" : p.what === "from" || p.what === "to" ? `under contract ${day(state.value[p.what])}` : SAYS[p.what]}`; };
let shape = "two"; function feed() {
  if (!table) return; const P = picked(), all = ["a", "b"].flatMap((k) => C[k].o.lines), rows = P ? ["a", "b"].flatMap((k) => C[k].o.lines.filter((l) => isIn(P, k, l))) : all;
  const one = P && P.side !== "ab", form = !one ? "two" : ["began", "to"].includes(P.what) ? "began" : "one"; if (form !== shape) { shape = form; table.set({ columns: one ? columns.map((c) => (c.id === "holder" ? { ...c, always: false, record: true } : c.id === "began" ? { ...c, always: form === "began" } : c.id === "ended" ? { ...c, always: form !== "began" } : c)) : columns }); }
  table.set({ rows, total: all.length, chosen: shown && rows.includes(shown) ? shown.id : null, only: P ? { says: says(P), clear: () => state.set({ pick: "" }) } : null });
}
const RULES = ["340B is the federal program under which drug makers sell outpatient drugs to some hospitals and clinics at a discount. A contract lets a pharmacy dispense them for the holder.", "A pharmacy is one HRSA pharmacy number, counted once for each holder, wherever it is. Mail-order and specialty pharmacies are included.", "Contracts that ended on or before their first day, or begin after the day of the export, are left out. An end day is not counted as under contract."];
const who = (k) => { const { o, all } = C[k], [f, t] = [day(state.value.from, "long"), day(state.value.to, "long")]; return `${o.group ? `${o.name} in the nine-county Philadelphia area` : o.name} had ${many(all.from)} under 340B contract on ${f} and ${n0(all.to)} on ${t}: ${n0(all.ended)} ended, ${n0(all.began)} began and ${n0(all.kept)} had a contract on both dates${all.between ? `; ${n0(all.between)} more began and ended in between` : ""}.${shutAt(k)}`; };
const shutAt = (k) => { const l = C[k].o.lines.filter((x) => listed(x, T())); return l.length ? ` Of the ${n0(C[k].all.to)}, ${n0(l.length)} ${l.length === 1 ? "is a Rite Aid store" : "are Rite Aid stores"} that the press reported closed by ${day(iso(Math.max(...l.map((x) => x.p.shut))), "long")}.` : ""; };
/* The days on which many ended together, for the citation. */
const peaks = (k) => { const all = COMPANIES.flatMap(([c, name]) => ["ended", "between"].map((what) => ({ what, name: c === "other" ? "pharmacies under other names" : `${name} pharmacies`, e: ends(k, c, what) }))).filter((q) => q.e?.most).sort((p, q) => q.e.most - p.e.most).slice(0, 3); return all.length ? ` Largest endings on a single day: ${all.map((q) => `${n0(q.e.most)} ${q.name} on ${q.e.long}${q.what === "between" ? ", which had begun after the first date" : ""}`).join("; ")}.` : ""; };
const source = () => { const P = picked(), co = P && P.co !== "all" ? ` ${company[P.co]}: ${["a", "b"].map((k) => `${n0(C[k].by[P.co].from)} to ${n0(C[k].by[P.co].to)} at ${C[k].o.name}`).join(", ")}.` : ""; return {
  cite: `${who("a")}${peaks("a")} ${who("b")}${peaks("b")}${co} Pharmacies are counted by HRSA number, wherever they are; contracts canceled before they began are left out. Source: Health Resources and Services Administration, 340B OPAIS daily export of ${day(ASOF, "long")}.`,
  from: [links(data.source.map((r, i) => [i ? "340B health center, clinic and grantee contract pharmacies" : "340B hospital contract pharmacies", r.url, `HRSA, ${day(ASOF, "long")}`]))],
  counted: ["A pharmacy counts once for each holder, starting on the first contract day and excluding the listed end day. Same-owner names, such as CVS and Caremark, stay apart as registered; each record names the owner where a federal filing does.", "The register gives no prescriptions, dollars or reasons, and can list a store that has closed."],
  marks: ["A date line crosses one line for each pharmacy under contract that day. Contracts that ended before October 2016 are not in the file.", "Hatched: the file has no registration of the hospital for that time. It keeps only the latest start of a registration."], credit: data.source[0].attribution }; };
const save = () => download({ file: "340b-pharmacy-contracts", what: "Pharmacies under 340B contract", choices: { "First holder": C.a.o.name, "Second holder": C.b.o.name, "First date": day(state.value.from, "long"), "Second date": day(state.value.to, "long"), ...(picked() ? { "Only these": says(picked()) } : {}) }, shown: table.says, dates: `Contracts from ${day(OPEN, "long")} to ${day(ASOF, "long")}`, definitions: RULES, source: [[C.a.o.id, C.b.o.id].includes("clinics") ? data.source.map((r) => r.title).join("; ") : data.source[0].title, data.source[0].url], columns, rows: table.rows });

/* ---- start ---- */
function build() {
  plot.append(s("svg", { width: 0, height: 0, "aria-hidden": "true" }, s("defs", {}, s("pattern", { id: "dash", width: 4, height: 4, patternUnits: "userSpaceOnUse" }, s("path", { d: "M1 0V4" })), s("pattern", { id: "hatch", width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0 0V7" })), s("linearGradient", { id: "fade" }, s("stop", { offset: 0 }), s("stop", { offset: 1, "stop-opacity": 0 }))))); L.cells = new Map(); L.tags = new Map(); L.reg = h("span", { class: "reg" }, "Registered as"); plot.append(L.reg); L.co = {}; L.pair = {};
  for (const k of ["a", "b"]) {
    const me = L[k] = { part: {} }, key = k === "a" ? "hospital" : "with", b = (w, ...c) => h("button", { type: "button", class: "n", id: `${k}-${w}`, onclick: () => pick(`${k}.${w}.all`) }, ...c);
    me.word = h("button", { type: "button", class: "k-word", id: `word-${k}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => choices(me.word, key) }); me.from = b("from"); me.to = b("to");
    for (const w of ["kept", "ended", "began", "between"]) me.part[w] = b(w, mark(w, w === "ended"), h("span", {}));
    me.head = h("div", { class: "head", id: `head-${k}` }, me.word, h("div", { class: "sum" }, me.from, h("i", { "aria-hidden": "true" }, "→"), me.to, h("span", {}, "pharmacies")), h("div", { class: "parts" }, Object.values(me.part)));
    me.frame = s("g", { "aria-hidden": "true" }); me.bands = s("g", { class: "bands", "clip-path": `url(#roll-${k})` }); me.leads = s("path", { class: "lead" }); me.pin = s("g", {}); me.roll = s("rect", { x: -16, y: 0, width: 5000, height: 5000 });
    me.svg = s("svg", { class: "sheet", id: `sheet-${k}`, tabindex: 0, role: "group", "aria-roledescription": "drawing" }, s("clipPath", { id: `roll-${k}` }, me.roll), me.frame, me.bands, me.fade = s("rect", { class: "fade", x: -FADE - 1, width: FADE + 1 }), me.leads, me.pin); me.none = h("div", { class: "none", hidden: true }, h("b", {}, "No contract pharmacies since 2017"));
    const cut = (w) => h("div", { class: `cut ${w}${k === "b" ? " twin" : ""}`, ...(k === "a" ? { id: `date-${w}`, role: "slider", tabindex: 0, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": w === "from" ? "First date" : "Second date" } : { "aria-hidden": "true" }) }, h("b", {})); me.cutF = cut("from"); me.cutT = cut("to");
    plot.append(me.head, me.svg, me.none, me.cutF, me.cutT); hold(me.cutF, k, "from"); hold(me.cutT, k, "to");
    const near = (e) => { const box = plot.getBoundingClientRect(), y = e.clientY - box.top, x = e.clientX - box.left - G.x[k]; let best = null, m = 14; for (const c in G.y) { const ls = C[k].o.rows[c], i0 = Math.max(0, Math.floor((y - 14 - G.y[c]) / G.pitch)), i1 = Math.min(ls.length - 1, Math.ceil((y + 14 - G.y[c]) / G.pitch)); for (let i = i0; i <= i1; i++) { const dy = Math.max(0, Math.abs(G.y[c] + (i + .5) * G.pitch - y) - G.pitch / 2); if (dy >= m) continue; for (const [a, z] of ls[i].runs) { if (z <= T0) continue; const x0 = a < T0 ? -FADE : G.X(a), d = Math.hypot(dy, Math.max(0, x0 - x, x - Math.max(x0 + 1, G.X(z)))); if (d < m) { m = d; best = ls[i]; } } } } return best; };
    let spot = ""; me.svg.addEventListener("pointermove", (e) => { const p = `${e.clientX} ${e.clientY}`; if (e.pointerType !== "touch" && p !== spot) { spot = p; point(near(e)); } }); me.svg.addEventListener("pointerleave", () => point(null)); me.svg.addEventListener("click", (e) => choose(near(e) ?? shown)); me.svg.addEventListener("blur", () => point(null));
    me.svg.addEventListener("keydown", (e) => { const ls = C[k].o.lines, i = ls.indexOf(hot ?? shown), to = { ArrowDown: i + 1, ArrowUp: i < 0 ? 0 : i - 1, PageDown: i + 10, PageUp: i - 10, Home: 0, End: ls.length - 1 }[e.key]; if (to !== undefined && ls.length) { e.preventDefault(); point(ls[clamp(to, 0, ls.length - 1)]); announce($("#read").textContent); } else if (["Enter", " "].includes(e.key) && hot) { e.preventDefault(); choose(hot); } else if (e.key === "Escape") { if (hot) point(null); else if (shown) choose(shown); } });
  }
}
try {
  data = await load(); stops_(); await document.fonts.ready; await Promise.all([400, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`)));
  state = createState({ ...START, from: "2024-12-31", to: ASOF, pick: "", pharmacy: "", list: "" });
  mend(state, (v) => { const a = data.H.has(v.hospital) ? v.hospital : START.hospital; let b = data.H.has(v.with) ? v.with : START.with; if (a === b) b = a === START.with ? START.hospital : START.with; const near = (d, or) => (/^20\d\d-\d\d-\d\d$/.test(d) && Number.isFinite(num(d)) && iso(num(d)) === d ? iso(clamp(num(d), T0, T1)) : or); let from = near(v.from, "2024-12-31"), to = near(v.to, ASOF); if (from >= to) { from = "2024-12-31"; to = ASOF; } const [s1, w, c] = v.pick.split("."); return { hospital: a, with: b, from, to, pick: ["a", "b", "ab"].includes(s1) && [...Object.keys(SAYS), "from", "to", "any"].includes(w) && (c === "all" || company[c]) ? v.pick : "", pharmacy: [a, b].some((id) => data.H.get(id).lines.some((l) => l.id === v.pharmacy)) ? v.pharmacy : "", list: v.list === "1" ? "1" : "" }; });
  build(); table = list({ name: "Pharmacies", things: ["line", "lines"], columns, sort: ["name", "up"], record, needs: 860, distinct: { of: (l) => l.p.k, things: ["pharmacy", "pharmacies"] }, search: (l) => [l.p.raw, l.p.trade, l.p.k, l.p.street, l.p.zip, data.H.get(l.holder).name], where: (id) => document.getElementById(`line-${id.startsWith(`${state.value.hospital}~`) ? "a" : "b"}`), onchoose: (id) => { hot = null; state.set({ pharmacy: id ?? "" }); }, onpoint: (id) => point(id ? ["a", "b"].flatMap((k) => C[k].o.lines).find((l) => l.id === id) : null, "list") });
  acts = corner({ reset: () => { hot = null; state.reset(); }, source, download: save, list: table }); $("#foot").append(acts.el); table.el.querySelector("input").placeholder = "Find a pharmacy"; table.onopen = (is) => state.set({ list: is ? "1" : "" }, { replace: true });
  let was = { ...state.value }; const settle = () => { count(); shown = ["a", "b"].flatMap((k) => C[k].o.lines).find((l) => l.id === state.value.pharmacy) ?? null; };
  settle(); draw(); feed(); tell();
  state.subscribe((v, changed) => { if (!changed && !!v.list !== table.isOpen) { if (v.list) table.open(acts.list, { quiet: true }); else table.close(); } const new_ = ["hospital", "with"].filter((k) => v[k] !== was[k]).map((k) => (k === "hospital" ? "a" : "b")), only = Object.keys(v).filter((k) => v[k] !== was[k]); was = { ...v }; if (new_.length) hot = null; settle(); if (only.some((k) => k !== "list" && k !== "pharmacy")) draw(new_, dragging); else L.pin(); if (!dragging) feed(); tell(); acts.changed(!state.isDefault()); if (new_.length) say(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented && table.isOpen && !hot) table.close(true); }); addEventListener("resize", () => draw([], true)); acts.changed(!state.isDefault()); if (state.value.list) table.open(acts.list, { quiet: true }); ready();
} catch (e) { fail(e); }
