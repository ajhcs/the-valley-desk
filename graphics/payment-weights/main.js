import { h, s, createState, ready, fail, announce } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, key, download } from "../shared/evidence.js";
import { load, look, YEARS, SYSTEMS } from "./data.js";
import { pin, layout, wide, wrap, hits, text, forget } from "./stems.js";

const $ = (id) => document.getElementById(id), page = $("page"), svg = $("stems"), still = matchMedia("(prefers-reduced-motion: reduce)");
const state = createState({ stay: "291", with: "871", year: 2027, lit: "", only: false, part: "", list: false, sort: "", find: "" });
/* What is added, in percent of the payment with no CC or MCC. A rise too small for a whole percent gets a decimal, so that it never looks like none. */
const more = (v) => { const d = (v - 1) * 100; return v === 1 ? "0%" : `${d < 0 ? "\u2212" : "+"}${Math.abs(d) < 1 ? Math.abs(d).toFixed(1) : Math.round(Math.abs(d)).toLocaleString("en-US")}%`; }, w2 = (v) => `${v.toFixed(2)}×`;
const mini = (kind, p, r) => { const g = s("svg", { width: 30, height: 38, viewBox: "0 0 30 38" }); g.append(s("path", { class: "k-pin", d: pin({ x: 0, w: 30, y: 36, p, r, apart: 1, kind }) })); return g; };
const KINDS = { 3: ["Both add, major more", () => mini("3", 12, 27), "stays where both CC and MCC raise the weight, MCC more"], m: ["Only major adds", () => mini("m", 0, 27), "stays where only an MCC adds"], e: ["Both add the same", () => mini("e", 27, 27), "stays where CC and MCC raise the weight equally"], 1: ["Nothing added", () => mini("1", 0, 0), "stays where no CC or MCC adds anything"] };

const all = await load().catch(fail);
if (all) start();
function start() {
  const set = () => all[state.value.year], get = (id) => set().byId.get(id) ?? null, known = (id) => Object.values(all).some((y) => y.byId.has(id));
  /** A kind that this year does not have keeps its name from the nearest year that does. */
  const near = (id) => Object.keys(all).map(Number).filter((y) => all[y].byId.has(id)).sort((a, b) => Math.abs(a - state.value.year) - Math.abs(b - state.value.year) || b - a)[0];
  const who = (id) => get(id) ?? all[near(id)].byId.get(id);
  /* Any of a stay's group numbers finds it: 065 is the stroke that 064 begins. */
  const home = (code) => (known(code) ? code : [all[state.value.year] ?? all[2027], ...Object.values(all)].flatMap((y) => y.kinds).find((k) => k.codes.some((c) => c.code === code))?.id);
  mend(state, (v) => ({ year: all[v.year] ? v.year : 2027, ...((a, b) => ({ stay: a, with: b && b !== a ? b : a === "871" ? "291" : "871" }))(home(v.stay) ?? "291", home(v.with)), ...((ok, old) => ({ lit: ok ? v.lit : "", only: ok && v.only, part: old ? v.lit.slice(1) : Object.hasOwn(SYSTEMS, v.part) ? v.part : "" }))(Object.hasOwn(KINDS, v.lit), v.lit[0] === "s" && Object.hasOwn(SYSTEMS, v.lit.slice(1))), sort: /^(name|r|p|add|none|cc|mcc|sys)\.(up|down)$/.test(v.sort) ? v.sort : "" }));
  /* One height for every year, so that a change of year changes the beats and not the scale. */
  const tall = new Map(); for (const y of Object.values(all)) for (const k of y.kinds) tall.set(k.id, Math.max(tall.get(k.id) ?? 1, k.r));
  const inLit = (k, lit = state.value.lit) => !lit || k.kind === lit, litSays = (lit) => KINDS[lit][2], partSays = (id) => SYSTEMS[id][0].toLowerCase().replace("hiv", "HIV");

  /* ---------- the words and the two rows of figures ---------- */
  const yearWord = h("button", { type: "button", class: "k-word", id: "year", "aria-haspopup": "dialog", "aria-expanded": "false" }); const count = h("span", {});
  $("scope").append("National inpatient weights, ", count, ", ", yearWord);
  yearWord.onclick = () => openSheet(yearWord, h("div", { role: "dialog", "aria-label": "Fiscal year" }, Object.entries(YEARS).reverse().map(([y, o]) => h("button", { type: "button", class: "k-row x-year", "aria-pressed": String(+y === state.value.year), onclick: () => { closeSheet(true); state.set({ year: +y }); } }, h("b", {}, `Fiscal year ${y}`), h("span", {}, o.span)))));
  function choose(slot, id) { const other = slot === "stay" ? "with" : "stay", v = state.value; state.set(v[other] === id ? { [slot]: id, [other]: v[slot] } : { [slot]: id }); }
  function pick(slot, by) {
    const box = h("div", { class: "x-rows" }), none = h("p", { class: "x-none", hidden: true }, "No kind of stay by that name");
    const fill = (t) => { const r = look(set().kinds, t); none.hidden = !!r.length; box.replaceChildren(...r.map((k) => h("button", { type: "button", class: "k-row x-stay", "data-pick": k.id, "aria-pressed": String(k.id === state.value[slot]), onclick: () => { closeSheet(true); choose(slot, k.id); } }, h("span", {}, k.name), h("i", {}, more(k.r))))); };
    const f = find({ placeholder: "Find a kind of stay", "aria-label": "Find a kind of stay", oninput: (e) => fill(e.target.value) }); fill("");
    openSheet(by, h("div", { class: `x-sheet is-${slot}`, role: "dialog", "aria-label": "Kind of stay" }, f.el, h("p", { class: "x-cap" }, "Added by an MCC"), box, none), { focus: matchMedia("(pointer: fine)").matches ? f.input : undefined, dock: true });
  }
  const LEVELS = [["none", "None"], ["cc", "CC"], ["mcc", "MCC"]];
  /** Neighboring levels that one payment group covers stand as one figure, as wide as the levels it covers. */
  const cover = (k) => LEVELS.reduce((a, [l], i) => { const last = a.at(-1); if (last && last.code === k.at[l].code) last.to = i; else a.push({ l, code: k.at[l].code, w: k[l], from: i, to: i }); return a; }, []);
  const spoken = (c) => LEVELS.slice(c.from, c.to + 1).map((x) => (x[0] === "none" ? "no CC or MCC" : x[1])).join(" or ");
  /* The two stays stand side by side on one line. The block is the payment with no CC or MCC; what a complication adds stands on it as a pin, its foot on the block
     and its head at the payment, which is written in it. One payment for two levels is one block or one pin. */
  const duo = s("svg", { "aria-hidden": "true" }), lines = s("g", {}), blocks = s("g", {}), shapes = s("g", {}), pair = $("pair"), HEAD = 26; duo.append(blocks, lines, shapes); let P = null, seen = null, run = 0;
  const pinsOf = (k, w) => (k.kind === "3" ? [["cc", w < 170 ? .22 : .25, "S"], ["mcc", w < 170 ? .74 : .69, "L"]] : k.kind === "1" ? [] : [["mcc", .5, "L"]]);
  function measurePair(W, high) {
    const v = state.value, phone = W < 440, left = 30, gap = phone ? 14 : 24, w = (W - left - gap) / 2, R = { S: w < 180 ? 26 : 30, L: w < 150 ? 31 : w < 180 ? 35 : 42 }, ks = [get(v.stay), get(v.with)], most = Math.max(1, ...ks.filter(Boolean).map((k) => k.mcc)), base = high, room = base - HEAD - R.L - 46;
    return { W, left, gap, w, R, base, u: room / most, most, stays: ["stay", "with"].map((slot, i) => { const k = ks[i], x = left + i * (w + gap); return { slot, id: v[slot], k, x, none: k?.none ?? 0, pins: k ? pinsOf(k, w).map(([l, q, z]) => ({ l, x: x + w * q, v: k[l], r: R[z], z })) : [] }; }) };
  }
  const Y = (q, v) => q.base - v * q.u, cy = (q, p) => Math.min(Y(q, p.v), q.base - p.r); // a head never hangs below the line
  /** Payments named on the scale, those that fit; the base rate itself always. */
  const ticksOf = (q) => { const step = q.most <= 3 ? 1 : q.most <= 8 ? 2 : q.most <= 16 ? 5 : 10; return [1, ...d3range(step, 40, step)].filter((v, i, a) => a.indexOf(v) === i && v * q.u < q.base - HEAD - 8 && (v === 1 || (v - 1) * q.u > 16)); };
  /** The figure in a block stands in the middle, or as near to it as keeps it off the lines of the scale. */
  const inBlock = (q, o) => { const top = Y(q, o.none), mid = (top + q.base) / 2, ys = ticksOf(q).map((v) => Y(q, v)); for (let d = 0; d < 90; d += 3) for (const c of [mid + d, mid - d]) if (c - 26 > top && c + 24 < q.base && ys.every((y) => y < c - 24 || y > c + 23)) return c; return mid; };
  function shape(q) {
    const there = q.stays.filter((o) => o.none > 0); blocks.replaceChildren(...there.map((o) => s("rect", { class: `d-block is-${o.slot}`, x: o.x, y: Y(q, o.none), width: q.w, height: q.base - Y(q, o.none) })));
    shapes.replaceChildren(...there.flatMap((o) => o.pins.flatMap((n) => { const t = n.z === "S" ? 4 : 7, y = cy(q, n), foot = Y(q, o.none); return [s("rect", { class: `d-stem is-${o.slot}`, "data-pin": `${o.slot}-${n.l}`, x: n.x - t, y: Math.min(y, foot), width: 2 * t, height: Math.max(0, foot - y) }), s("circle", { class: `d-head is-${o.slot}`, cx: n.x, cy: y, r: n.r }), ...(o.k?.kind === "e" ? [s("circle", { class: "d-ring", cx: n.x, cy: y, r: n.r - 5 })] : [])]; })));
    lines.replaceChildren(...ticksOf(q).flatMap((v) => [s("line", { class: `d-tick${v === 1 ? " is-one" : ""}`, x1: q.left, x2: q.W, y1: Y(q, v), y2: Y(q, v) }), text(q.left - 6, Y(q, v) + 4.5, `${v}×`, "", "end")]), s("line", { class: "d-base", x1: q.left, x2: q.W, y1: q.base, y2: q.base }));
  }
  const d3range = (a, b, c) => { const o = []; for (let v = a; v <= b; v += c) o.push(v); return o; };
  function figures(W, high, move) {
    const v = state.value, q = measurePair(W, high), put = (o, x, y, w, ...kids) => { o.style.cssText = `left:${x - w / 2}px;top:${y}px;width:${w}px`; o.append(...kids); return o; }, box = (c) => h("div", { class: c }), out = [h("p", { class: "d-unit" }, "Times the hospital’s Medicare base rate")], low = q.stays.some((o) => o.k && (o.none * q.u < 56 || o.pins.some((p) => cy(q, p) + p.r > (Y(q, o.none) + q.base) / 2 - 26)));
    for (const o of q.stays) {
      const n = who(o.id), k = o.k, word = h("button", { type: "button", class: "k-word", id: `w-${o.slot}`, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": n.name, onclick: () => pick(o.slot, word) }, n.name), under = h("div", { class: `d-name is-${o.slot}`, style: `left:${o.x}px;width:${q.w}px;top:${q.base + 10}px` });
      if (!k) { out.push(put(box(`p-gone is-${o.slot}`), o.x + q.w / 2, q.base - 74, q.w, h("span", {}, `No such group in ${v.year}`), h("button", { type: "button", class: "ev-act", onclick: () => state.set({ year: near(o.id) }) }, `View ${near(o.id)}`))); under.append(word); out.push(under); continue; }
      const fig = (l, c) => h("button", { type: "button", class: `p-n ${c}`, "data-fig": `${o.slot}-${l}`, "aria-label": `${n.name}, ${spoken(cover(k).find((x) => x.code === k.at[l].code) ?? { from: 0, to: 0 })}, ${k[l].toFixed(2)} times the hospital’s Medicare base rate${l === "none" ? "" : `, ${more(k[l] / k.none)}`}, open the record`, onclick: () => record(o.id) }, w2(k[l]));
      const says = k.kind === "1" ? "any CC or MCC status" : k.kind === "m" ? "without MCC" : "no CC or MCC", mid = inBlock(q, o);
      if (low) under.append(h("p", { class: `d-foot is-${o.slot}` }, fig("none", ""), h("span", {}, ` ${says}`))); else out.push(put(box(`d-in is-${o.slot}`), o.x + q.w / 2, mid - 24, q.w, fig("none", "is-big"), h("span", {}, says)));
      for (const p of o.pins) { const top = cy(q, p) - p.r; out.push(put(box("d-head-n"), p.x, top, 2 * p.r, fig(p.l, p.z === "L" && !(p.v >= 10 && p.r < 40) ? "is-big" : "")), put(box(`d-more is-${o.slot} is-${p.z}`), p.x, top - 42, k.kind === "3" ? q.w * (p.z === "S" ? .5 : .62) : q.w, h("b", { "data-add": `${o.slot}-${p.l}` }, more(p.v / k.none)), h("span", {}, p.l === "cc" ? "CC" : k.kind === "e" ? "CC or MCC" : "MCC"))); }
      under.append(word, ...k.also.map((a) => h("p", { class: `p-also is-${a.level}` }, `${w2(k[a.level])} also covers ${a.text}`))); out.push(under);
    }
    pair.setAttribute("role", "group"); pair.setAttribute("aria-label", "Two kinds of stay, Medicare weights by CC or MCC status"); pair.replaceChildren(duo, ...out);
    const names = [...pair.querySelectorAll(".d-name")], tallName = Math.max(...names.map((e) => e.offsetHeight)); pair.style.height = `${q.base + 10 + tallName}px`; duo.setAttribute("width", W); duo.setAttribute("height", q.base + 4);
    const from = seen, same = [v.stay, v.with, v.year, W, high].join(); if (same === P) move = false; P = same; cancelAnimationFrame(run); if (!move || still.matches || !from) { pair.classList.remove("is-moving"); seen = q; shape(q); return; }
    pair.classList.add("is-moving"); const t0 = performance.now(), mixed = (a, b, z) => a + (b - a) * z;
    const step = (t) => { const z = Math.max(0, Math.min(1, (t - t0) / 560)), e = z < .5 ? 4 * z ** 3 : 1 - (-2 * z + 2) ** 3 / 2;
      // A pin the last stay did not have grows out of the block; a payment moves in pixels, so the scale and the figures arrive together.
      const now1 = z === 1 ? q : { ...q, u: mixed(from.u, q.u, e), stays: q.stays.map((o, i) => { const a = from.stays[i], px = (x, y) => mixed(x * from.u, y * q.u, e) / mixed(from.u, q.u, e), none = px(a.none, o.none); return { ...o, none, pins: o.pins.map((p) => { const b = a.pins.find((x) => x.l === p.l) ?? { v: a.none, x: p.x, r: 2 }; return { ...p, v: px(b.v, p.v), x: mixed(b.x, p.x, e), r: mixed(b.r, p.r, e) }; }) }; }) }; seen = now1; shape(now1); if (z < 1) run = requestAnimationFrame(step); else pair.classList.remove("is-moving"); };
    step(t0);
  }

  /* ---------- all the stays ---------- */
  const grid = s("g", { class: "t-grid", "aria-hidden": "true" }), beats = s("g", {}), front = s("g", {}), words = s("g", { class: "t-words" }), hand = s("g", { class: "t-hand", "aria-hidden": "true" }), sys = s("g", { class: "t-sys" });
  svg.append(grid, beats, front, words, sys, hand);
  const M = new Map(); let L, now = new Map(), frame = 0, at = null, focus = null;
  const mark = (id) => { if (!M.has(id)) { const g = s("path", { class: "t-stay", "data-stay": id, role: "button", tabindex: "-1" }); M.set(id, g); } return M.get(id); };
  /** Everything on the strip is drawn from where the beats are at this moment, so that axis, brackets and names travel with them. */
  const paint = () => {
    for (const [id, b] of now) mark(id).setAttribute("d", pin(b));
    L.rows.forEach((r, i) => { const dy = now.get(r.groups[0].first).y - r.y; grid.children[i].setAttribute("transform", `translate(0 ${dy.toFixed(1)})`); });
    for (const g of sys.children) { const a = now.get(g.dataset.first), z = now.get(g.dataset.last); g.setAttribute("transform", `translate(${((a.x + z.x + z.w) / 2 - g.dataset.mid).toFixed(1)} ${(a.y - g.dataset.y).toFixed(1)})`); }
  };
  const slotOf = (id) => (id === state.value.stay ? "stay" : id === state.value.with ? "with" : null);

  /** On a wide page the pair stands beside all the others; on a phone above them. The scales come from the window, not from what is chosen. */
  function size() { const W = page.clientWidth, m = W < 600 ? 20 : Math.round(Math.max(28, Math.min(116, W * .07))); page.style.setProperty("--m", `${m}px`); page.dataset.size = W < 600 ? "phone" : W < 1080 ? "mid" : "wide"; return W - 2 * m; }
  function draw(move) {
    const v = state.value, inner = size(), D = set(), phone = page.dataset.size === "phone"; count.textContent = `${D.kinds.length} kinds of hospital stay`; yearWord.textContent = `fiscal year ${v.year}`;
    const codes = [v.stay, v.with].map(get).filter(Boolean).map(k => k.codes.map(c => c.code).join(", "));
    $("group-source").replaceChildren(`MS-DRGs ${codes.join(" and ")} · `, link(`CMS Table 5, FY ${v.year}`, YEARS[v.year].url));
    const top = $("pair").getBoundingClientRect().top + scrollY - (page.getBoundingClientRect().top + scrollY), pw = $("pair").clientWidth, high = phone ? 372 : Math.max(330, Math.min(600, innerHeight - top - 116));
    figures(pw, high, move);
    const W = phone ? inner : svg.parentElement.clientWidth, shown = v.only && v.lit ? D.kinds.filter((k) => inLit(k)) : D.kinds, over = svg.getBoundingClientRect().top - page.getBoundingClientRect().top;
    L = layout({ kinds: shown, tall, W, H: phone ? 0 : innerHeight - over - 70, part: v.part }); if (now.size && move) svg.setAttribute("height", Math.max(L.H, +svg.getAttribute("height"))); else svg.setAttribute("height", L.H); svg.setAttribute("width", W); svg.removeAttribute("viewBox");
    back(); letters();
    svg.setAttribute("height", L.H); const next = L.at, held = document.activeElement?.dataset?.stay; for (const [id, g] of M) if (!next.has(id)) g.remove();
    for (const k of shown) { const g = mark(k.id), slot = slotOf(k.id); (slot ? front : beats).append(g); g.setAttribute("class", `t-stay${slot ? ` is-${slot}` : ""}${inLit(k) ? "" : " is-out"}${v.lit && inLit(k) ? " is-lit" : ""}${v.part === k.sys ? " is-open" : ""}`); g.setAttribute("aria-label", `${k.name}: ${facts(k)}${slot ? "" : ". Compare"}`); }
    if (focus === null || !next.has(focus)) focus = next.has(v.stay) ? v.stay : shown[0].id; for (const [id, g] of M) g.setAttribute("tabindex", id === focus ? "0" : "-1");
    if (held && next.has(held)) M.get(held).focus({ preventScroll: true }); cancelAnimationFrame(frame); point(null);
    if (!move || still.matches || !now.size) { now = new Map(next); paint(); svg.classList.remove("is-moving"); return; }
    const from = new Map([...next].map(([id, b]) => [id, now.get(id) ?? { ...b, p: 0, r: 0 }])), t0 = performance.now(), T = 560; svg.classList.add("is-moving"); const at0 = (a, b, q) => a + (b - a) * q;
    const step = (t) => { const z = Math.min(1, (t - t0) / T), q = z < .5 ? 4 * z ** 3 : 1 - (-2 * z + 2) ** 3 / 2; now = new Map(); for (const [id, b] of next) { const a = from.get(id); now.set(id, z === 1 ? b : { ...b, x: at0(a.x, b.x, q), w: at0(a.w, b.w, q), y: at0(a.y, b.y, q), p: at0(a.p, b.p, q), r: at0(a.r, b.r, q), apart: at0(a.apart, b.apart, q) }); } paint(); if (z < 1) frame = requestAnimationFrame(step); else svg.classList.remove("is-moving"); };
    step(t0);
  }
  const facts = (k) => (k.kind === "1" ? "same weight at each level" : `${k.p === 1 ? "nothing added" : more(k.p)} with a CC, ${more(k.r)} with a major one`);
  function back() {
    grid.replaceChildren(...L.rows.map((r) => { const g = s("g", {}); if (r.wide) g.append(s("rect", { class: "t-field", x: 0, y: r.from + 2, width: L.W, height: r.y - r.from + 40 })); for (let v = 0; v <= Math.floor(r.top + .02); v++) { const y = r.y - v * r.u; g.append(s("path", { class: v ? "t-rule" : "t-line", d: `M${L.left} ${y}H${r.wide || v ? L.W : r.end}` })); g.append(text(L.left - 8, y + 4.5, v ? `+${v}00%` : "0%", "t-tick", "end")); } return g; }));
  }
  /** Everything written among the stays: the highest of all, and the parts of the body. */
  function letters() {
    const v = state.value, D = set(), out = [], taken = [];
    // the highest of all has its name, unless it is one of the two
    const k = [...D.kinds].sort((a, b) => b.r - a.r)[0];
    if (!slotOf(k.id) && L.at.has(k.id)) {
      const b = L.at.get(k.id), c = b.x + b.w / 2, y = b.y - b.r + 5, name = `${k.short} `, big = more(k.r), w = wide(name, 13) + wide(big, 13, 600) + 4;
      const clear = (bx) => bx.x >= L.left && bx.x + bx.w <= L.W && ![...L.at].some(([id, q]) => id !== k.id && q.row === b.row && q.x + q.w > bx.x - 2 && q.x < bx.x + bx.w + 2 && q.y - q.r - 4 < bx.y + bx.h + 1);
      const box = [{ x: c + 9, y: y - 11, w, h: 14 }, { x: c - 9 - w, y: y - 11, w, h: 14 }, { x: Math.max(L.left, Math.min(L.W - w, c - w / 2)), y: y - 27, w, h: 14 }].find(clear);
      if (box) { const tx = text(box.x, box.y + 11, name, "t-top"); tx.append(s("tspan", { class: "t-strong" }, big)); tx.dataset.top = k.id; out.push(tx); }
    }
    words.replaceChildren(...out);
    const groups = new Map(L.rows.flatMap((r) => r.groups).map((g) => [g.id, g]));
    sys.replaceChildren(...L.names.map((n) => { const on = v.part === n.id, G = groups.get(n.id), y = L.rows[n.row].y, go = () => { state.set({ part: on ? "" : n.id }); };
      return s("g", { class: `t-part${on ? " is-on" : ""}`, role: "button", tabindex: "0", "aria-pressed": String(on), "data-key": `s${n.id}`, "data-first": G.first, "data-last": G.last, "data-mid": n.mid, "data-y": y, "aria-label": `${on ? "Close" : "Open"} ${SYSTEMS[n.id][0]}`, onclick: (e) => { e.stopPropagation(); go(); }, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); go(); sys.querySelector(`[data-key="s${n.id}"]`)?.focus(); } } }, s("title", {}, SYSTEMS[n.id][0]), s("rect", { x: n.x - 5, y: n.y - 4, width: n.w + (n.open ? 34 : 10), height: 24, class: "t-hit" }), n.lead !== null ? s("path", { class: "t-lead", d: `M${n.lead} ${y + 4}V${n.y - 1}` }) : null, n.open ? text(n.x, n.y + 14, n.name, "t-open") : text(n.x, n.y + 11, n.name), n.open ? s("path", { class: "t-shut", d: `M${n.x + n.w + 12} ${n.y + 4}l9 9m0 -9l-9 9` }) : null); }));
  }

  /* ---------- the hand ---------- */
  function point(id) {
    if (at) M.get(at)?.classList.remove("is-at"); at = id; hand.replaceChildren(); for (const t of words.querySelectorAll(".is-under")) t.classList.remove("is-under"); svg.classList.toggle("is-pointing", !!id && !slotOf(id)); if (!id || !L.at.has(id)) return; const k = get(id), b = L.at.get(id), g = M.get(id); g.classList.add("is-at"); const over = s("path", { class: `t-over${slotOf(id) ? ` is-${slotOf(id)}` : ""}`, d: g.getAttribute("d") });
    const lines = [...wrap(k.name, Math.min(290, L.W - 24), 13, 600).map((t) => [t, "t-strong"]), [k.kind === "1" ? "Nothing added" : k.kind === "m" ? `MCC ${more(k.r)}` : k.kind === "e" ? `CC or MCC ${more(k.r)}` : `CC ${more(k.p)}, MCC ${more(k.r)}`, ""]];
    const w = Math.max(...lines.map(([t, c]) => wide(t, 13, c ? 600 : 400))) + 16, high = lines.length * 17 + 9, x = Math.max(0, Math.min(L.W - w, b.x + b.w / 2 - w / 2)), y = Math.max(0, b.y - b.r - high - 9);
    for (const t of words.querySelectorAll("text")) { const q = t.getBBox(); if (hits({ x: q.x, y: q.y, w: q.width, h: q.height }, { x, y, w, h: high }, 2)) t.classList.add("is-under"); }
    hand.append(over, s("rect", { x, y, width: w, height: high, class: "t-paper" }), ...lines.map(([t, c], i) => text(x + 8, y + 17 + i * 17, t, c)));
  }
  function ring(id) { const b = L.at.get(id); hand.append(s("rect", { class: "t-ring", x: b.x - 2, y: b.y - Math.max(b.p, b.r) - 8, width: b.w + 4, height: Math.max(b.p, b.r) + 14 })); }
  const nearest = (e) => { const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * L.W / r.width, y = (e.clientY - r.top) * L.H / r.height, i = L.rows.findIndex((o) => y >= o.from && y < o.to); if (i < 0 || x < L.left - 12 || y > L.rows[i].y + 8) return null; let best = null, far = 1e9; for (const [id, b] of L.at) { if (b.row !== i) continue; const d = x < b.x ? b.x - x : x > b.x + b.w ? x - b.x - b.w : 0; if (d < far) { far = d; best = id; } } return far < 14 ? best : null; };
  /* A drag among the stays reads what it passes; only a press chooses. */
  let down = null, dragged = false; const far = (e) => down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 7;
  svg.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; dragged = false; });
  addEventListener("pointerup", (e) => { if (far(e)) dragged = true; down = null; }); addEventListener("pointercancel", () => { down = null; });
  svg.addEventListener("pointermove", (e) => { if (far(e)) dragged = true; if (e.pointerType === "touch" && !dragged) return; const id = !dragged && e.target.closest(".t-part") ? null : nearest(e); if (id !== at) { point(id); table.point(id); } svg.style.cursor = id ? "pointer" : ""; });
  svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "touch") return; point(null); table.point(null); });
  svg.addEventListener("click", (e) => { if (dragged) { dragged = false; return; } const id = nearest(e); if (id) press(id); });
  const press = (id) => { focus = id; if (slotOf(id)) record(id); else choose("with", id); };
  /* Firefox brings the whole drawing into view and not the part of it that the keyboard reached. */
  svg.addEventListener("focusin", (e) => { if (down) return; const r = e.target.getBoundingClientRect(); if (r.top < 8 || r.bottom > innerHeight - 8) scrollBy(0, r.top - innerHeight * .4); });
  svg.addEventListener("focusin", (e) => { const id = e.target.dataset?.stay; if (id && e.target.matches(":focus-visible")) { focus = id; point(id); ring(id); } });
  svg.addEventListener("focusout", (e) => { if (e.target.dataset?.stay) point(null); });
  svg.addEventListener("keydown", (e) => {
    const id = e.target.dataset?.stay; if (!id) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(id); M.get(id).focus({ preventScroll: true }); return; }
    const ids = set().kinds.map((k) => k.id), i = ids.indexOf(id), to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ids.length - 1 }[e.key]; let next = ids[to];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { const b = L.at.get(id), row = b.row + (e.key === "ArrowDown" ? 1 : -1); next = [...L.at].filter(([, o]) => o.row === row).sort((a, c) => Math.abs(a[1].x - b.x) - Math.abs(c[1].x - b.x))[0]?.[0]; } else if (to === undefined) return;
    e.preventDefault(); if (!next) return; M.get(id).setAttribute("tabindex", "-1"); M.get(next).setAttribute("tabindex", "0"); M.get(next).focus({ preventScroll: true, focusVisible: true }); point(next); ring(next); focus = next;
  });

  /* ---------- the list, the record, the download ---------- */
  const years = (k) => h("table", { class: "x-years" }, h("thead", {}, h("tr", {}, ["Times base rate", "None", "Complication", "Major"].map((x) => h("th", { scope: "col" }, x)))), h("tbody", {}, Object.keys(YEARS).reverse().map((y) => { const o = all[y].byId.get(k.id); return h("tr", { class: +y === state.value.year ? "is-now" : "" }, h("th", { scope: "row" }, `Fiscal ${y}`), ...(o ? cover(o).map((c) => h("td", { colspan: c.to - c.from + 1, class: c.to > c.from ? "is-wide" : null }, h("span", {}, c.w.toFixed(4)))) : [h("td", { colspan: 3 }, "no such group")])); })));
  const COLS = [
    { id: "name", head: "Kind of stay", value: (k) => k.name, search: (k) => k.words },
    { id: "r", head: "MCC adds", unit: "%", of: "over none", show: (v) => more(v / 100 + 1), value: (k) => (k.r - 1) * 100, always: true, means: "weight with an MCC, percent more than the weight with none listed" },
    { id: "p", head: "CC adds", unit: "%", of: "over none", show: (v) => more(v / 100 + 1), value: (k) => (k.p - 1) * 100, always: true, means: "weight with a CC, percent more than the weight with none listed" },
    { id: "add", head: "Added by MCC", unit: "×", of: "base rate", decimals: 2, value: (k) => k.mcc - k.none, means: "payment weight with an MCC, less the weight with none listed" },
    { id: "none", head: "No CC or MCC", unit: "×", of: "base rate", record: false, decimals: 4, value: (k) => k.none, means: "Medicare's payment weight with no CC or MCC listed: times the hospital's base rate" },
    { id: "cc", head: "CC", unit: "×", of: "base rate", record: false, decimals: 4, value: (k) => k.cc, means: "payment weight with a CC listed" },
    { id: "mcc", head: "MCC", unit: "×", of: "base rate", record: false, decimals: 4, value: (k) => k.mcc, means: "payment weight with an MCC listed" },
    { id: "sys", head: "Part of the body", value: (k) => SYSTEMS[k.sys][0] }];
  const table = list({ name: "Kinds of stay", things: ["kind of stay", "kinds of stay"], columns: COLS, sort: ["r", "down"], search: (k) => k.words,
    record: (k) => ({ ids: k.codes.map((c) => ["MS-DRG", c.code]), facts: [...k.codes.map((c) => [`Title, ${c.code}`, c.title.toLowerCase().replace(/\b(mcc|cc|hiv|mv|o\.r\.|cns|ecmo|tpa|ptca|ami|aicd|uri|d&c|c\.d\.e\.)\b\.?/g, (m) => m.toUpperCase())]), ["Stays that rise more", `${set().kinds.filter((o) => o.r > k.r).length} of ${set().kinds.length}`], ["Listed by local hospital price files", `${k.codes.map((c) => `${c.code} in ${c.files}`).join(", ")}, of 75`]], links: [[`Medicare, Table 5, fiscal year ${state.value.year}`, YEARS[state.value.year].url]], more: years(k) }),
    where: (id) => M.get(id), onchoose: (id) => { if (id && !slotOf(id)) choose("with", id); }, onpoint: (id) => point(id),
    onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (t) => state.set({ find: t }, { replace: true }) });
  /* The two chosen rows keep their colors in the list, whichever of them is open. */
  const tint = h("style", {}); document.head.append(tint);
  function both(second) { const v = state.value; tint.textContent = [["stay", "--a"], ["with", "--b"]].map(([x, c]) => `.ev-row[id$="-${CSS.escape(v[x]).replace(/\\/g, "\\\\")}"] > [role="rowheader"] { color: var(${c}); font-weight: 600; }`).join("\n"); table.choose(second ? [v.stay, v.with] : [v.with, v.stay]); }
  const record = (id) => { table.choose(id); table.open(acts.list); table.choose(id); };
  const pairNames = () => `${who(state.value.stay).name} and ${who(state.value.with).name}`;
  function cite() {
    const v = state.value, times = (a, b) => (a === b ? "the same" : `${more(a / b).replace(/^\+/, "")} more`), one = (id) => {
      const k = get(id); if (!k) return `${who(id).name} had no group of its own that year.`; const n = `${k.name} (MS-DRG ${k.codes.map((c) => c.code).join(", ")})`; if (k.kind === "1") return `${n}: ${k.none.toFixed(4)}, at every CC or MCC level.`;
      const also = (l) => { const a = k.also.find((o) => o.level === l); return a ? `; this group also covers ${a.text}` : ""; };
      return `${n}: ${k.none.toFixed(4)} with no CC or MCC, ${k.cc.toFixed(4)} with a CC (${times(k.cc, k.none)}${also("cc")}) and ${k.mcc.toFixed(4)} with an MCC (${times(k.mcc, k.none)}${also("mcc")}).`; };
    return `Medicare’s national MS-DRG weights, in times a hospital’s base rate, fiscal year ${v.year} (${YEARS[v.year].span}). ${one(v.stay)} ${one(v.with)} Hospital dollar rates and add-on payments are left out; percentages are The Valley Desk’s. Centers for Medicare & Medicaid Services, MS-DRG version ${YEARS[v.year].v}, Table 5, ${YEARS[v.year].url}`;
  }
  const source = () => ({ cite: cite(), from: [["Centers for Medicare & Medicaid Services, ", link(`Table 5, hospital inpatient payment rule, fiscal year ${state.value.year}`, YEARS[state.value.year].url), `; version ${YEARS[state.value.year].v} of its payment groups.`]],
    counted: ["Medicare pays a hospital its own base rate in dollars times a national weight: 1.27× is 1.27 times that rate. Extra payments are left out.", "Medicare classifies certain secondary diagnoses as complications or comorbidities. Some are present at admission. One block or one pin for two levels represents a single billing group or two groups with the same weight.", `${set().codes} payment groups make ${set().kinds.length} kinds of stay, each one pin however common it is. Left out: defibrillator implant with cardiac catheterization, which has a group only for MCCs.`, "Newborn groups use “major problems” in place of these levels."] });
  const acts = corner({ reset: () => state.reset(), source, list: table, download: () => { const v = state.value; download({ file: `medicare-complications-fiscal-${v.year}`, what: "Medicare MS-DRG weights by kind of hospital stay and CC or MCC status", choices: { Compared: pairNames(), ...(v.lit ? { [v.only ? "Showing only" : "Highlighted"]: litSays(v.lit) } : {}), ...(v.part ? { "Part of the body opened": SYSTEMS[v.part][0] } : {}), ...(table.search ? { Search: table.search } : {}) }, shown: table.says, dates: `Fiscal year ${v.year}, ${YEARS[v.year].span}`, definitions: ["Weights are national and relative; a hospital's dollar rate is not included", "CC and MCC are qualifying complications or comorbidities, including those present at admission", "Where two levels have the same MS-DRG, Medicare pays them as one group"], source: ["Centers for Medicare & Medicaid Services, Table 5, hospital inpatient payment rule", YEARS[v.year].url], columns: [...COLS, ...LEVELS.map(([l, n]) => ({ id: `code-${l}`, head: `MS-DRG, ${n.toLowerCase()}`, value: (k) => k.at[l].code })), { id: "also", head: "Also covers", value: (k) => k.also.map((a) => `${a.code}: ${a.text}`).join("; ") || "nothing else named" }], rows: table.rows }); } });
  const kinds = key({ act: "both", items: [], value: state.value.lit, how: state.value.only ? "filter" : "highlight", onchange: (id, how) => state.set({ lit: id ?? "", only: how === "filter" }) });
  const part = h("p", { class: "f-part" }); $("kinds").append(kinds.el); $("bar").append(h("span", { class: "f-axis" }, "Increase over the weight without CC or MCC"), part); page.append(acts.el);
  function rest() {
    const v = state.value, D = set(), tally = (k) => D.kinds.filter((o) => o.kind === k).length;
    kinds.items(["3", "m", "e", "1"].map((id) => ({ id, mark: KINDS[id][1], name: KINDS[id][0], count: tally(id), says: KINDS[id][2] }))); kinds.set(v.lit || null, v.only ? "filter" : "highlight");
    const some = D.kinds.filter((k) => inLit(k)).length;
    const act = (x, patch) => h("button", { type: "button", class: "ev-act", onclick: () => { state.set(patch); (part.querySelector("button") ?? svg.querySelector('[tabindex="0"]'))?.focus({ preventScroll: true }); } }, x);
    part.replaceChildren(...(v.lit ? [h("span", {}, `${v.only ? "Showing only" : "Highlighting"} ${some} ${some === 1 ? "kind" : "kinds"}`, h("span", { class: "f-which" }, `, ${KINDS[v.lit][0].toLowerCase()}`)), v.only ? act("Show all", { lit: "", only: false }) : act("Show only these", { only: true }), v.only ? null : act("Clear", { lit: "" })].filter(Boolean) : []));
    const only = v.lit && v.only; table.set({ rows: only ? D.kinds.filter((k) => inLit(k)) : D.kinds, total: only ? D.kinds.length : null, only: only ? { says: litSays(v.lit), clear: () => state.set({ lit: "", only: false }) } : null, lit: v.lit && !v.only ? { says: litSays(v.lit), has: (k) => inLit(k) } : v.part ? { says: partSays(v.part), has: (k) => k.sys === v.part } : null });
    acts.changed(!state.isDefault());
  }
  const says = () => ["stay", "with"].map((x) => { const k = get(state.value[x]); return k ? `${k.name}: ${facts(k)}` : `${who(state.value[x]).name}: no such group in ${state.value.year}`; }).join(". ");
  let was = page.clientWidth, tallest = innerHeight;
  addEventListener("resize", () => { if (page.clientWidth === was && innerHeight === tallest) return; was = page.clientWidth; tallest = innerHeight; draw(false); });
  state.subscribe((v, changed) => {
    if (!v.list && table.isOpen && (!changed || changed.includes("list"))) table.close(); if (v.list && !table.isOpen) table.open(acts.list, { quiet: true });
    if (changed && changed.every((k) => ["list", "sort", "find"].includes(k))) return acts.changed(!state.isDefault());
    if (!known(v.stay) || !known(v.with)) return; rest(); if (!changed) table.set({ sort: v.sort ? v.sort.split(".") : ["r", "down"], search: v.find });
    both(changed?.includes("with") && !changed.includes("stay")); draw(true); if (!changed || changed.some((k) => ["stay", "with", "year"].includes(k))) announce(says());
  });
  table.set({ sort: state.value.sort ? state.value.sort.split(".") : ["r", "down"], search: state.value.find }); rest(); both();
  table.onopen = (is) => { if (state.value.list !== is) state.set({ list: is }, { replace: true }); };
  document.fonts.load('600 13px "IBM Plex Sans"').then(() => document.fonts.ready).then(() => { forget(); if (state.value.list) table.open(acts.list, { quiet: true }); draw(false); ready(); });
}
