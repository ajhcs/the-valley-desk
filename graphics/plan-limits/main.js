// The ceiling on what a member pays, plan by plan, each as wide as its membership, and how far it is lifted for 2027.
import { q, createState, h, s, fmt, COUNTIES, announce, ready, fail } from "../shared/page.js";
import { corner, find, openSheet, closeSheet, link, links, mend } from "../shared/corner.js";
import { list as things, download, gapMark, gap, WITHHELD, figure } from "../shared/evidence.js";
import { matches } from "../shared/names.js";
import { astray, build, cut, members, middle, places, CHANGES, FIPS } from "./data.js";
import { lay, poles, TOP, setTop } from "./layout.js";

const HOME = { by: "", county: "", a: "independence", b: "aetna", plan: "", only: "", list: "", sort: "", find: "" }, state = createState(HOME);
const still = matchMedia("(prefers-reduced-motion: reduce)"), usd = (v) => `$${fmt.n(v)}`, more = (d) => (d > 0 ? `+${usd(d)}` : d < 0 ? `−${usd(-d)}` : "Same"), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const PBP = "https://www.cms.gov/data-research/statistics-trends-and-reports/medicare-advantagepart-d-contract-and-enrollment-data", CPSC = "https://www.cms.gov/files/zip/monthly-enrollment-cpsc-december-2026.zip", WALK = `${PBP}/plan-crosswalks/2027-part-cd-plan-crosswalk`;
const EXTRA = { new: "new for 2027", withheld: "with members withheld" }, SAYS = { fall: "with a lower limit in 2027", same: "with the same limit", u1: "up $1 to $499", u2: "up $500 to $999", u3: "up $1,000 or more", leave: "that leave the county", end: "that end after 2026", ...EXTRA };
const app = document.querySelector("#app");
let data, others, rows = [], byId = new Map(), L = null, now = new Map(), over = "", signs = [], phone = false, tight = false, W = 0, H = 0, box = {}, anim = 0;

/* ---------- the frame ---------- */
const word = (id, label) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": label });
const county = word("county"), wordA = word("a"), wordB = word("b"), table2 = h("div", { class: "figures", role: "table", "aria-label": "Companies compared" });
const pics = h("div", { id: "pics", role: "group", "aria-label": "Arrange by" }, [["", "By company"], ["change", "By change"]].map(([id, label]) => h("button", { type: "button", class: "pic", "data-by": id || "company", onclick: () => state.set({ by: id }) }, s("svg", { viewBox: "0 0 76 34", width: 76, height: 34, "aria-hidden": "true" }), h("span", {}, label))));
const fig = h("div", { id: "fig" }), svg = s("svg", { "aria-hidden": "true" }), flag = h("div", { id: "flag" }), flagName = h("button", { type: "button", id: "open", class: "ev-act" }), flagText = h("span", {}), hits = h("button", { type: "button", id: "plans" });
const ring = s("rect", { class: "ring" }), back = s("g"), stems = s("g", { class: "stems" }), marks = s("g"), front = s("g"), names = h("div", { id: "names" }), tags = h("div", { id: "tags" });
svg.append(back, marks, stems, front); flag.append(flagName, flagText); fig.append(svg, names, hits, tags, flag);
const foot = h("footer", {}), legend = h("div", { id: "key" });
app.append(h("header", {}, h("h1", {}, "Medicare Advantage limits for 2027"), h("p", { id: "of" }, "Most a member pays a year for in-network care, ", county), pics), h("div", { class: "mid" }, table2, legend), fig, foot);

/* ---------- figures ---------- */
const co = (id) => data.cos.get(id), has = (only, r) => { const [c, k] = only.split("."); return (!c || r.co === c) && (!k || (k === "withheld" ? r.change !== "new" && r.n === null : r.change === k)); };
const show = (only) => { state.set({ only, plan: "", list: "1" }); if (!table.isOpen) table.open(acts.list); reveal(); };
/** With the list along the foot, the drawing it is about stands above it. */
const reveal = () => requestAnimationFrame(() => { if (document.documentElement.classList.contains("k-foot")) { const first = phone && L.blocks.find((b) => has(state.value.only, b.r)); scrollTo({ top: scrollY + fig.getBoundingClientRect().top - 8 + (first ? Math.max(0, box.t + first.u - 110) : 0), behavior: still.matches ? "auto" : "smooth" }); } });
const opens = (only, label, ...inside) => h("button", { type: "button", class: "count", "data-only": only, "aria-pressed": "false", "aria-label": label, onclick: () => show(only) }, inside);
const brand = (id) => data.plans.find((p) => p.co === id).short; // the word itself; the drawing adds the parent
const pct = (n, of) => (n && n / of < .001 ? "<0.1%" : `${fmt.n(100 * n / of, 1)}%`);
function figures(v) {
  const head = (t, c = "") => h("span", { class: `head ${c}`, role: "columnheader" }, t), line = (id, name) => {
    const mine = rows.filter((r) => (!id || r.co === id) && r.change !== "new"), n = members(mine), at = (k) => members(mine.filter((r) => r.change === k)), who = id ? co(id).name : "All companies", num = (...x) => h("span", { class: "num", role: "cell" }, x), kin = id && co(co(id).kin), lost = (t) => h("span", { class: "gone", role: "cell" }, t);
    const cells = [h("span", { class: "who", role: "rowheader" }, name)];
    if (!n) { // sold here under the other name of the same parent
      const there = kin ? members(rows.filter((r) => r.co === kin.id)) : 0, spot = COUNTIES[v.county] ?? "2026";
      cells.push(lost(mine.length ? "Members withheld" : there ? [`No plan in ${spot}. Same parent: `, h("button", { type: "button", class: "count", "data-kin": kin.id, onclick: () => state.set(kin.id === v.a || kin.id === v.b ? { plan: "", only: "" } : { [id === v.a ? "a" : "b"]: kin.id }) }, `${brand(kin.id)}, ${fmt.n(there)} members`)] : `No plan in ${spot}`));
    }
    else {
      const a = middle(mine, "a"), b = middle(mine, "b"), share = (k) => (at(k) ? opens(`${id}.${k}`, `${who}: ${fmt.n(at(k))} members in plans ${SAYS[k]}`, h("b", {}, fmt.n(at(k))), h("i", {}, pct(at(k), n))) : h("b", {}, "0"));
      cells.push(num(opens(`${id}.`, `${who}: ${fmt.n(n)} members, every plan`, fmt.n(n), phone ? " members" : "")), a === null ? h("span", { class: "none", role: "cell" }, "no plan goes on") : [num(usd(a)), h("span", { class: `num later${b > a ? " up" : ""}`, role: "cell" }, usd(b))], num(share("u3")), num(share("end")));
    }
    return h("div", { class: "row", role: "row", "data-row": id || "all" }, cells);
  };
  const held = [wordA, wordB].find((w) => w === document.activeElement), ringed = held?.matches(":focus-visible");
  table2.replaceChildren(h("div", { class: "row heads", role: "row" }, phone ? "" : head(["Members,", h("br"), "December 2026"], "first"), h("span", { class: "head pair", role: "columnheader" }, h("span", {}, phone || app.classList.contains("close") ? ["Median limit,", h("br"), "continuing plans"] : "Median limit, continuing plans"), h("span", {}, "2026"), h("span", {}, "2027")), head(["Limit up", h("br"), "$1,000 or more"]), head(["Plan ends", h("br"), "after 2026"])), line(v.a, wordA), line(v.b, wordB), line("", "All companies")); held?.focus({ preventScroll: true, focusVisible: ringed });
}
/** Rows to choose from, and a line to type into: any letter goes there, wherever the focus is. */
const pick = (button, l, now, choose, say) => {
  const row = ([id, name, n, note, _, by = ""]) => h("button", { type: "button", class: "k-row", "aria-pressed": String(id === now), onclick: () => { closeSheet(true); choose(id); } }, h("span", { class: "who" }, name, by ? h("span", { class: "by" }, by) : ""), h("span", { class: "n" }, note ?? fmt.n(n)));
  const box = h("div", {}), full = new Map(l.map((x, i) => [`choice-row-${i}`, x])), line = find({ placeholder: say, "aria-label": say, oninput: () => fillRows() });
  const fillRows = () => { const got = matches(line.input.value, [...full.keys()], { words: (id) => [full.get(id)[1], ...(full.get(id)[4] ?? [])] }); box.replaceChildren(...(got.length ? got.map((m) => { const x = full.get(m.id); return row([...x.slice(0, 4), null, m.by && !x[1].includes(m.by) ? m.by : ""]); }) : [h("p", { class: "nil" }, "No match")])); };
  fillRows(); const el = h("div", { class: "pick" }, say ? line.el : "", box);
  if (say) el.addEventListener("keydown", (e) => { if (e.target !== line.input && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) line.input.focus(); });
  openSheet(button, el);
};
county.onclick = () => pick(county, [["", "Philadelphia and 8 counties", members(cut(data, ""))], ...FIPS.map((f) => [f, `${COUNTIES[f]}, ${f < "4" ? "NJ" : "PA"}`, members(cut(data, f))])].map(([a, b, n]) => [a, b, n, `${fmt.n(n)} members`, a ? [COUNTIES[a], `${COUNTIES[a]} County`] : ["Nine counties", "All"]]), state.value.county, (id) => state.set({ county: id }), "Find a county");
for (const [b, k, other] of [[wordA, "a", "b"], [wordB, "b", "a"]]) b.onclick = () => pick(b, [...data.cos.values()].map((c) => { const mine = rows.filter((r) => r.co === c.id && r.change !== "new"), n = members(mine); return [c.id, c.name, n, n ? `${fmt.n(n)} members` : mine.length ? "withheld" : "no 2026 plan here", [c.short, ...new Set(data.plans.filter((p) => p.co === c.id).flatMap((p) => [p.org, p.sold, p.parent, p.parent_raw]).filter(Boolean))]]; }).sort((x, y) => y[2] - x[2]), state.value[k], (id) => state.set(id === state.value[other] ? { [k]: id, [other]: state.value[k] } : { [k]: id }), "Find a company");

/* ---------- the drawing ---------- */
const canvas = document.createElement("canvas").getContext("2d"), wide = (t, bold) => { canvas.font = `${bold ? 600 : 400} 13px "IBM Plex Sans"`; return canvas.measureText(t).width; };
const people = (n) => `${fmt.n(n)}`, chosen = () => { const v = state.value; return v.plan ? byId.get(v.plan) ?? byId.get(`${v.plan}.end`) ?? byId.get(v.plan.replace(/\.end$/, "")) ?? null : null; }, kept = (id) => id === state.value.a || id === state.value.b;
const count = (g, n = g.n) => `${people(n)}${state.value.by === "change" && !phone ? " members" : ""}`;
function rooms(g) { if (phone) return wide(g.label, true) > box.l - 12 ? 56 : 40; const words = /^(\d|Up )/.test(g.label) ? [g.label] : g.label.split(" "), one = wide(g.label, true); const two = words.length < 2 ? one : Math.min(...words.slice(1).map((_, i) => Math.max(wide(words.slice(0, i + 1).join(" "), true), wide(words.slice(i + 1).join(" "), true)))); return Math.max(two, wide(count(g, members(g.rows)))) + 3; }
/** From members and dollars to the page. Wide: along and up. Phone: down and across. */
const V = (v) => (phone ? box.l + v / TOP * box.v : box.t + box.v - v / TOP * box.v);
const rect = (u, w, lo, hi) => (phone ? { x: V(lo), y: box.t + u, width: V(hi) - V(lo), height: w } : { x: box.l + u, y: V(hi), width: w, height: V(lo) - V(hi) });
const put = (el, o) => { for (const k in o) el.setAttribute(k, Math.max(0, o[k]).toFixed(2)); };
const thin = (w) => (w > 5 ? 1 : w > 2.5 ? .5 : 0);
function part(id) { let m = marks.querySelector(`[data-id="${id}"]`); if (!m) { m = s("g", { "data-id": id, class: kept(byId.get(id)?.co) ? "" : "other" }, s("rect", { class: "base" }), s("rect", { class: "lift" })); marks.append(m); } return m; }
function paint(m, o) {
  const [base, lift] = m.children, end = o.b === null, w = o.w - thin(o.w); m.classList.toggle("hair", o.w < 3); m.classList.toggle("other", !kept(byId.get(m.dataset.id)?.co)); m.dataset.kind = end ? byId.get(m.dataset.id)?.change ?? "end" : o.b > o.a ? "up" : o.b < o.a ? "down" : "same";
  put(base, rect(o.u, w, 0, end ? o.a : Math.min(o.a, o.b))); if (end) { const c = Math.min(o.a, (o.w < 3 ? 3 : 1.6) * TOP / box.v); put(lift, rect(o.u, o.w, o.a - c, o.a)); } else put(lift, rect(o.u, w, Math.min(o.a, o.b), Math.max(o.a, o.b)));
}
function travel(jump, arrive) {
  cancelAnimationFrame(anim); const to = new Map(L.blocks.map((b) => [b.id, b])), from = now, gone = [...from.keys()].filter((id) => !to.has(id)); for (const id of gone) marks.querySelector(`[data-id="${id}"]`)?.remove();
  for (const b of L.blocks) marks.append(part(b.id)); now = new Map();
  const step = (t) => { const e = t < 1 ? (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2) : 1; for (const b of L.blocks) { const f = arrive ? { ...b, b: b.b === null ? null : b.a } : from.get(b.id) ?? { ...b, w: 0 }, o = { u: f.u + (b.u - f.u) * e, w: f.w + (b.w - f.w) * e, a: b.a, b: b.b === null || f.b === null ? b.b : f.b + (b.b - f.b) * e }; now.set(b.id, o); paint(part(b.id), o); } };
  if (jump || still.matches) { fig.classList.remove("moving"); step(1); return; }
  fig.classList.add("moving"); const t0 = performance.now(), T = arrive ? 800 : 620;
  const go = (t) => { const p = clamp((t - t0) / T, 0, 1); step(p); if (p < 1) anim = requestAnimationFrame(go); else fig.classList.remove("moving"); }; step(0); anim = requestAnimationFrame(go);
}
const HIGH = "Highest filed here for 2027";
function ground() {
  const T = (x, y, t, c = "", a = "start") => s("text", { x, y, class: c, "text-anchor": a }, t), out = [];
  for (const v of [0, 2500, 5000, 7500]) out.push(phone ? s("path", { class: v ? "grid" : "zero", d: `M${V(v)} ${box.t - 4}V${box.t + box.u}` }) : s("path", { class: v ? "grid" : "zero", d: `M${box.l} ${V(v)}H${box.l + box.u}` }), phone ? T(V(v), box.t - 10, v < 7500 ? usd(v) : "", "", v ? "middle" : "start") : T(box.l - 10, V(v) + 4, usd(v), "", "end"));
  out.push(s("path", { class: "top", d: phone ? `M${V(TOP)} ${box.t - 4}V${box.t + box.u}` : `M${box.l} ${V(TOP)}H${box.l + box.u}` }), phone ? T(V(TOP) + 1, box.t - 10, usd(TOP), "own", "end") : T(box.l - 10, V(TOP) + 4, usd(TOP), "own", "end"));
  if (!phone) out.push(T(box.l, V(TOP) - 10, HIGH, "own high")); back.replaceChildren(...out);
}
const bare = (p) => (p.sold && p.name.startsWith(`${p.sold} `) ? p.name.slice(p.sold.length + 1) : p.name), spots = (l) => (l.length > 2 ? `${l.length} counties` : l.map((f) => COUNTIES[f]).join(" and ")), turn = (r) => (r.change === "end" ? "plan ends" : r.b === null ? `leaves ${spots(r.at)}` : r.b === r.a ? "same limit" : more(r.b - r.a));
/** The plans the drawing names: those behind the figure that is open, or behind the two companies' rises of $1,000 or more. */
function named() {
  const v = state.value, l = L.blocks.filter((b) => (v.only ? has(v.only, b.r) : kept(b.r.co) && b.r.change === "u3")); if (l.length || v.only) return l.sort((x, y) => y.r.n - x.r.n).slice(0, 9);
  return [v.a, v.b].flatMap((id) => L.blocks.filter((b) => b.r.co === id).sort((x, y) => y.r.n - x.r.n).slice(0, 1));
}
const ROW = 19;
/** Poles too near one another to carry a name each are moved apart, and bend to their own plan under the top line. */
const APART = 9, apart = (xs) => { const order = xs.map((x, i) => i).sort((i, j) => xs[i] - xs[j]), out = [...xs]; for (let n = 0; n < 60; n++) { let still = true; for (let k = 1; k < order.length; k++) { const [i, j] = [order[k - 1], order[k]], short = APART - (out[j] - out[i]); if (short > .01) { out[i] -= short / 2; out[j] += short / 2; still = false; } } if (still) break; } return out.map((x) => clamp(x, 1, box.u - 1)); };
/** Names on poles, on a wide page: with members if there is room, then without, then only the largest plans. */
function plant(max) {
  let l = named(); const all = l, free = wide(HIGH, true) + 2;
  for (;;) { for (const full of [true, false]) { const told = /\.(end|leave)$/.test(state.value.only), say = (b) => { const mine = all.filter((x) => x.r.co === b.r.co), left = mine.filter((x) => !l.includes(x)).length, last = left && l.filter((x) => x.r.co === b.r.co).at(-1) === b; return [b.r.p.name, told ? (full ? `, ${fmt.n(b.r.n)} members` : "") : full ? `, ${fmt.n(b.r.n)} members, ` : ", ", told ? "" : turn(b.r), last && !state.value.only ? `, and ${left} smaller` : ""]; }, feet = apart(l.map((b) => b.u + (b.w > 40 ? 12 : b.w / 2))), items = l.map((b, i) => ({ x: feet[i], w: wide(say(b)[0], true) + wide(say(b)[1]) + wide(say(b)[2], true) + wide(say(b)[3]) + 12 })), got = poles(items, { W: box.u, max, free }); if (got) return { ...got, l: l.map((b, i) => ({ b, say: say(b), ...got.at[i] })) }; } l = l.slice(0, -1); }
}
function plantAll(jump) { // where the names stand; the room for them is set by draw
  signs = phone ? [] : plant(Math.floor((box.t - 21) / ROW) + 1); const l = phone ? [] : signs.l;
  tags.replaceChildren(...l.map((p) => h("button", { type: "button", "data-tag": p.b.id, class: p.b.r.b === null ? "end" : "", "aria-label": `${p.say.join("")}, ${co(p.b.r.co).name}`, style: { top: `${box.t - 24 - p.level * ROW}px`, left: `${box.l + p.x + (p.side === "start" ? 0 : -p.to + p.from)}px` }, "data-side": p.side, onclick: () => keep(p.b.id) }, h("b", {}, p.say[0]), p.say[1], h("b", { class: p.b.r.b > p.b.r.a ? "up" : "" }, p.say[2]), p.say[3])));
  stems.replaceChildren(...l.map((p) => s("path", { class: "pole", d: ((x, to, y) => (Math.abs(x - to) < .5 ? `M${x.toFixed(1)} ${box.t - 21 - p.level * ROW}V${y.toFixed(1)}` : `M${x.toFixed(1)} ${box.t - 21 - p.level * ROW}V${box.t - 5}L${to.toFixed(1)} ${Math.min(y, box.t + 9).toFixed(1)}V${y.toFixed(1)}`))(box.l + p.x, box.l + p.b.u + (p.b.w > 40 ? 12 : p.b.w / 2), V(high(p.b))) })));
}
const high = (b) => Math.max(b.a, b.b ?? 0);
/** Whose blocks stand side by side, by change: the company written on them, upright where they are narrow. */
function owners() {
  const runs = []; for (const b of L.blocks) { const z = runs.at(-1); if (z && z.g === b.g && z.co === b.r.co) z.w += b.w; else runs.push({ g: b.g, co: b.r.co, u: b.u, w: b.w, one: b.w }); }
  return runs.flatMap((z) => { const t = co(z.co).short, w = wide(t, true), c = `run${kept(z.co) ? " kept" : ""}`; if (phone) return z.w < 15 ? [] : s("text", { class: c, "data-co": z.co, "data-in": z.g.id, x: box.l + 7, y: box.t + z.u + (z.one >= 14 ? z.one : z.w) / 2 + 4.5 }, t);
    if (z.w > w + 14) return s("text", { class: c, "data-co": z.co, "data-in": z.g.id, x: box.l + z.u + 7, y: V(0) - 10 }, t); if (z.w < 16) return []; const x = box.l + z.u + (z.one >= 16 ? z.one : z.w) / 2 + 4.5, y = V(0) - 10; return s("text", { class: c, "data-co": z.co, "data-in": z.g.id, x, y, transform: `rotate(-90 ${x} ${y})` }, t); });
}
function letters() {
  const v = state.value, out = [], tagged = new Set((signs.l ?? []).map((p) => p.b.id)); if (v.by === "change") out.push(...owners());
  for (const b of L.blocks) { // the change, on the change, where there is room for it
    if (b.b === null || b.b === b.a || tagged.has(b.id)) continue; const t = more(b.b - b.a), r = rect(b.u, b.w, Math.min(b.a, b.b), Math.max(b.a, b.b));
    if (r.width > wide(t, true) + 6 && r.height > 14 && b.b > b.a) out.push(s("text", { class: "on", "data-of": b.id, x: r.x + r.width / 2, y: r.y + r.height / 2 + 4.5, "text-anchor": "middle" }, t));
  }
  if (phone && v.by !== "change") for (const b of named()) { // on a phone the name is written on the block itself
    const t = bare(b.r.p), room = V(Math.min(b.a, b.b ?? b.a)) - box.l - 12, fits = Math.max(1, Math.floor((b.w - 1) / 14)), lines = []; if (b.w < 9) continue;
    for (const w of t.split(" ")) { const z = lines.length ? `${lines.at(-1)} ${w}` : ""; if (z && wide(z, true) <= room) lines[lines.length - 1] = z; else lines.push(w); } if (lines.length > fits || lines.some((x) => wide(x, true) > room)) continue;
    const own = b.b > b.a && !out.some((x) => x.dataset.of === b.id) && lines.length < fits; if (own) lines.push(more(b.b - b.a)); const y = box.t + b.u + b.w / 2 - (lines.length - 1) * 7 + 4.5;
    lines.forEach((x, i) => out.push(s("text", { class: `in${own && i === lines.length - 1 ? "" : " name"}`, "data-of": b.id, x: box.l + 7, y: y + i * 14 }, x)));
  }
  front.replaceChildren(...out, ring);
  names.replaceChildren(...L.groups.map((g) => h("button", { type: "button", "data-group": g.id, class: v.a === g.id || v.b === g.id ? "kept" : "", "aria-label": `${v.by === "change" ? g.label : co(g.id)?.name ?? g.label}: ${fmt.n(g.n)} members`, onclick: () => (g.id === "small" ? smaller(g) : show(v.by === "change" ? `.${g.id}` : `${g.id}.`)), style: phone ? { left: "0", top: `${box.t + g.u}px`, width: `${box.l - 10}px` } : { left: `${box.l + g.u}px`, top: `${box.t + box.v + 14}px`, width: `${Math.max(g.slot, 24)}px` } }, h("b", {}, g.label), count(g) ? h("span", {}, count(g)) : "")));
}
const smaller = (g) => { const b = names.querySelector("[data-group=small]"); b.id = "small"; pick(b, g.cos.map((id) => { const n = members(rows.filter((r) => r.co === id)); return [id, co(id).name, n, `${fmt.n(n)} members`]; }), "", (id) => show(`${id}.`)); };
/** The plan pointed at, or the one kept: its name, two limits and members, on its pole. With neither, the plans behind the figures are named. */
function touch() {
  const v = state.value, r = byId.get(over) ?? chosen(), id = r?.id ?? "", b = L.blocks.find((x) => x.r === r), some = !!v.only && table.isOpen, off = (x) => some && x && !has(v.only, x), lone = (!r && !v.plan) || (some && !!over && !!signs.l?.some((p) => p.b.id === over)); /* a plan already named keeps its place among the others */ fig.dataset.lit = over; fig.classList.toggle("asked", !lone); app.classList.toggle("asked", phone && !lone && !table.isOpen);
  for (const m of marks.children) { m.classList.toggle("off", off(byId.get(m.dataset.id))); m.classList.toggle("asked-for", some && has(v.only, byId.get(m.dataset.id))); m.classList.toggle("lit", m.dataset.id === id); } for (const x of front.querySelectorAll("[data-of]")) x.classList.toggle("off", off(byId.get(x.dataset.of))); for (const x of front.querySelectorAll("[data-co]")) x.classList.toggle("off", some && !L.blocks.some((y) => y.r.co === x.dataset.co && y.g.id === x.dataset.in && has(v.only, y.r)));
  for (const x of app.querySelectorAll("[data-only]")) x.setAttribute("aria-pressed", String(some && x.dataset.only === v.only));
  hits.setAttribute("aria-label", r ? "" : `Plans, ${L.blocks.length} blocks. Arrow keys move between them.`);
  if (!r) { const p = data.plans.find((x) => x.id === v.plan.replace(/\.(end|new)$/, "")); flagName.textContent = p?.name ?? ""; flagName.onclick = null; flagText.textContent = p ? `Not sold in ${COUNTIES[v.county] ?? "these counties"}` : ""; flag.classList.toggle("bare", true); place(null); frame(null); return; }
  flagName.textContent = r.p.name; flagName.onclick = () => { if (v.only && !has(v.only, r)) state.set({ only: "" }); state.set({ plan: r.id }); if (!table.isOpen) table.open(acts.list); table.choose(r.id); };
  const limits = r.change === "new" ? `New for 2027, ${usd(r.b)}` : r.b === null ? `${usd(r.a)} in 2026, ${r.change === "end" ? "plan ends" : `leaves ${spots(r.at)}`}` : r.a === r.b ? `${usd(r.a)}, same in 2027` : `${usd(r.a)} to ${usd(r.b)}`, into = r.p.to && r.b !== null ? ` in ${r.p.to.name}` : "";
  flagText.textContent = `${limits}${into}${r.change === "new" ? "" : r.n === null ? ", members withheld" : `, ${fmt.n(r.n)} members`}`; flag.classList.toggle("bare", !b); place(b); frame(b);
  hits.setAttribute("aria-label", `${r.p.name}, ${r.p.short}, ${flagText.textContent}. Arrow keys move between plans.`);
}
/** The outline goes with the name: round the plan pointed at, then back to the one kept. */
function frame(b) { ring.style.display = b ? "" : "none"; if (!b) return; const r = rect(b.u, b.w, 0, Math.max(b.a, b.b ?? 0)), g = thin(b.w); put(ring, { x: r.x - 1, y: r.y - 1, width: Math.max(3, r.width - (phone ? 0 : g) + 2), height: Math.max(3, r.height - (phone ? g : 0) + 2) }); }
function place(b) {
  if (phone) { flag.style.left = flag.style.top = ""; return; } const w = flag.offsetWidth, x = b ? box.l + b.u + (b.w > 40 ? 12 : b.w / 2) : box.l, left = clamp(x, box.l, Math.max(box.l, W - w)), word = back.querySelector(".high"), own = wide(HIGH, true), up = box.t - 70;
  flag.style.left = `${left}px`; flag.style.top = `${up}px`; flag.style.setProperty("--stem", `${x - left}px`); flag.style.setProperty("--drop", `${b ? V(high(b)) - up : 0}px`); flag.dataset.side = x - left > 4 ? "end" : "start";
  if (word) word.setAttribute("x", fig.classList.contains("asked") ? (b && x > W - own - 8 ? box.l : W - own) : box.l + (signs.free ?? 0));
}
const near = (e) => { const r = fig.getBoundingClientRect(), u = phone ? e.clientY - r.top - box.t : e.clientX - r.left - box.l; let best = null, d = 1e9; if (!phone && e.clientY - r.top < box.t - 4) return null; if (e.pointerType === "touch") return L.blocks.find(b => u >= b.u && u < b.u + b.w) ?? L.blocks.filter((b) => u > b.u - 9 && u < b.u + b.w + 9).sort((x, y) => Math.abs(x.u + x.w / 2 - u) - Math.abs(y.u + y.w / 2 - u))[0] ?? null; for (const b of L.blocks) { const x = u < b.u ? b.u - u : u > b.u + b.w ? u - b.u - b.w : 0; if (x < d) { d = x; best = b; } } return d < 22 ? best : null; };
const point = (id) => { if (over === id) return; over = id; touch(); table.point(id || null); };
hits.onpointermove = (e) => { if (e.pointerType !== "touch" && !fig.classList.contains("moving")) point(near(e)?.id ?? ""); }; hits.onpointerleave = () => point("");
hits.onclick = (e) => { if (!e.detail) { flagName.click(); return; } const b = near(e); if (b) keep(b.id === state.value.plan ? "" : b.id); else if (state.value.plan) keep(""); };
const keep = (id) => { over = ""; if (id && table.isOpen && state.value.only && !has(state.value.only, byId.get(id))) state.set({ only: "" }); state.set({ plan: id }); };
hits.onfocus = () => { if (hits.matches(":focus-visible") && !chosen()) point(L.blocks[0]?.id ?? ""); }; hits.onblur = () => point("");
hits.onkeydown = (e) => { if (e.key === "Escape" && state.value.plan) { keep(""); return; } const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], i = Math.max(0, L.blocks.findIndex((b) => b.r === (chosen() ?? byId.get(over)))), to = d ? clamp(i + d, 0, L.blocks.length - 1) : e.key === "Home" ? 0 : e.key === "End" ? L.blocks.length - 1 : null; if (to === null || !L.blocks[to]) return; e.preventDefault(); keep(L.blocks[to].id); announce(`${flagName.textContent}, ${flagText.textContent}`); };

/* ---------- foot ---------- */
const swatch = (c) => s("svg", { width: 16, height: 16, "aria-hidden": "true" }, s("rect", { class: c, x: 1, y: 1, width: 14, height: 14 }));
function key(v) {
  const fresh = rows.filter((r) => r.change === "new").length, hid = rows.filter((r) => r.change !== "new" && r.n === null).length, out = others.filter((o) => !v.county || o.county === v.county).reduce((t, o) => t + o.members, 0), size = 10000, w = size * L.k, small = w > 90 ? 1000 : size;
  const left = members(rows.filter((r) => r.change === "leave")), ended = (c) => s("svg", { width: 16, height: 16, "aria-hidden": "true" }, s("path", { class: c, d: "M1.5 1.5H14.5V14.5H1.5z" }), s("path", { class: "cap", d: "M1 2H15" }));
  const still = (m, ...t) => h("span", { class: "still" }, m, h("span", {}, t)), ruler = small * L.k, aside = phone || !tight && table2.scrollWidth + 220 < table2.parentElement.clientWidth;
  const items = [still(s("svg", { width: 16, height: 16, "aria-hidden": "true" }, s("path", { class: "k0", d: "M1 1H8V15H1z" }), s("path", { class: "k4", d: "M8 1H15V15H8z" })), "2026 limit"), still(swatch("k1"), "Added for 2027"), L.blocks.some((b) => b.r.change === "fall" && b.w > 4 && (b.a - b.b) / TOP * box.v > 3) ? still(swatch("k2"), "Cut for 2027") : "", left ? h("span", { class: "still" }, ended("k5"), h("button", { type: "button", id: "leave", class: "count", "data-only": ".leave", onclick: () => show(".leave") }, `Leaves county, ${fmt.n(left)} members`)) : "", L.blocks.some((b) => b.r.change === "end") ? still(ended("k3"), "Plan ends") : "",
    still(s("svg", { width: phone ? 10 : ruler + 2, height: phone ? ruler + 2 : 12, "aria-hidden": "true" }, s("path", { class: "brace", d: phone ? `M1 1H9M5 1V${ruler + 1}M1 ${ruler + 1}H9` : `M1 1V11M1 6H${ruler + 1}M${ruler + 1} 1V11` })), `${phone ? "Height" : "Width"}: ${fmt.n(small)} members`)].filter(Boolean);
  legend.replaceChildren(...(aside ? items : [])); foot.replaceChildren(...(aside ? [] : [h("div", { class: "items" }, items)]), h("div", { class: "items", id: "left" }, h("span", { class: "still" }, "Not drawn:"),
    fresh ? h("button", { type: "button", id: "fresh", class: "count", "data-only": ".new", onclick: () => show(".new") }, `${fresh} new ${fresh === 1 ? "plan" : "plans"}`) : "", hid ? h("button", { type: "button", id: "hid", class: "count", "data-only": ".withheld", onclick: () => show(".withheld") }, `${hid} ${hid === 1 ? "plan" : "plans"} with members withheld`) : "",
    h("span", { class: "still" }, `${fmt.n(out)} members in employer, special needs and PACE plans`)));
}

/* ---------- the list ---------- */
const ENDS = gap("na", "plan ends"), LEAVES = gap("na", "leaves county"), none27 = (r) => (r.change === "end" ? ENDS : LEAVES), then = (r) => r.p.to ?? r.p, NEW = gap("na", "new for 2027"), ded = (v, none) => (none ?? (v === null ? gap("unreported", "not reported") : v));
const columns = [
  { id: "name", head: "Plan", value: (r) => r.p.name },
  { id: "change", head: "Change", unit: "$", decimals: 0, always: true, value: (r) => (r.change === "new" ? NEW : r.b === null ? none27(r) : r.b - r.a), show: (v, r) => (r.b === null ? none27(r).word : r.change === "new" ? NEW.word : v ? more(v) : "$0"), means: "2027 limit less 2026 limit, for a plan that goes on in the county, under its own number or the one Medicare moves its members to" },
  { id: "b", head: "2027 limit", unit: "$", decimals: 0, value: (r) => r.b ?? none27(r), means: "most a member pays in a year for covered in-network medical care, without premiums or drugs from a pharmacy" },
  { id: "a", head: "2026 limit", unit: "$", decimals: 0, value: (r) => r.a ?? NEW, means: "the same limit for 2026" },
  { id: "n", head: "Members", unit: ["member", "members"], decimals: 0, value: (r) => (r.change === "new" ? NEW : r.n ?? WITHHELD), means: "enrolled in December 2026 in the counties named; county counts of 10 or fewer, including none, are withheld and not added" },
  { id: "company", head: "Company", width: 130, value: (r) => co(r.co).short }, { id: "number", head: "Plan number", record: true, value: (r) => r.p.number, means: "contract, plan and, where there are several versions, segment" }, { id: "next", head: "2027 plan number", record: true, value: (r) => (r.b === null ? none27(r) : then(r).number), means: "another number where Medicare’s crosswalk moves the plan’s members to it" }, { id: "type", head: "Type", record: true, value: (r) => r.p.type },
  { id: "at", head: "Counties", record: true, value: (r) => r.at.map((f) => COUNTIES[f]).join("; ") }, { id: "hid", head: "Counties withheld", record: true, value: (r) => r.hid.map((f) => COUNTIES[f]).join("; ") || gap("na", "none") },
  { id: "wide1", head: "2027 limit with out-of-network care", unit: "$", decimals: 0, record: true, value: (r) => (r.b === null ? none27(r) : then(r).wide1 ?? gap("na", "none filed")) }, { id: "wide0", head: "2026 limit with out-of-network care", unit: "$", decimals: 0, record: true, value: (r) => (r.a === null ? NEW : r.p.wide0 ?? gap("na", "none filed")) },
  { id: "ded1", head: "2027 deductible", unit: "$", decimals: 0, record: true, value: (r) => ded(then(r).ded1, r.b === null ? none27(r) : undefined) }, { id: "ded0", head: "2026 deductible", unit: "$", decimals: 0, record: true, value: (r) => ded(r.p.ded0, r.a === null ? NEW : undefined) },
];
/** New plans have one figure, their 2027 limit; plans that end or leave have no change to show. */
const shown = (only) => { const k = only.split(".")[1], drop = { new: ["change", "a", "n"], end: ["change", "b"], leave: ["change", "b"] }[k] ?? []; return columns.filter((c) => !drop.includes(c.id)).map((c) => (c.id === "change" ? c : { ...c, always: (k === "new" && c.id === "b") || ((k === "end" || k === "leave") && c.id === "a") || undefined })); };
const record = (r) => ({ ids: [["Plan", r.p.number]], facts: [...(r.change === "new" ? [] : r.change === "end" ? [["2027", "Plan ends, with no plan named to follow it"]] : r.b === null ? [["2027", `Leaves ${places(r.at)}${r.p.k1.length ? `; still sold in ${places(r.p.k1)}` : ""}`]] : r.p.to ? [["2027", `Goes on as ${r.p.to.name}, ${r.p.to.number}`]] : []), ...(r.p.was && r.p.was !== r.p.name && r.b !== null ? [["2026 name", r.p.was]] : []), ...(r.p.parent && r.p.parent !== co(r.co).name ? [["Parent", r.p.parent]] : []), ...(r.p.own1 === null && r.p.own0 === null ? [["Limit covers", "care in and out of network"]] : [])], links: [["Medicare’s plan files", PBP], ["Medicare’s 2027 plan crosswalk", WALK], ["Enrollment, December 2026 (zip)", CPSC]] });
const where = (id) => { const b = L?.blocks.find((x) => x.id === id); if (!b) return null; const t = fig.getBoundingClientRect().top, r = rect(b.u, b.w, 0, Math.max(b.a, b.b ?? 0)); return { top: t + r.y, bottom: t + r.y + r.height }; };
const table = things({ name: "Plans", things: ["row", "rows"], distinct: { of: (r) => r.p.id, things: ["plan", "plans"] }, columns, sort: ["n", "down"], needs: 760, record, where, search: (r) => `${r.p.id} ${r.p.number} ${r.p.to ? `${r.p.to.number} ${r.p.to.name}` : ""} ${r.p.was ?? ""} ${co(r.co).name} ${r.p.parent ?? ""} ${r.p.org}`,
  onpoint: (id) => { over = id && byId.has(id) ? id : ""; touch(); }, onchoose: (id) => state.set({ plan: id ?? "" }) });
table.onopen = (is) => { if ((state.value.list === "1") !== !!is) state.set(is ? { list: "1" } : { list: "", only: "" }, { replace: true }); touch(); }; table.onorder = ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }); table.onsearch = (t) => state.set({ find: t }, { replace: true });
const about = (only) => { const [c, k] = only.split("."); return [c ? `${co(c).name} plans` : "plans", k ? SAYS[k] : ""].filter(Boolean).join(" "); };
function fill(v) { table.set({ columns: shown(v.only), rows: v.only ? rows.filter((r) => has(v.only, r)) : rows, total: v.only ? rows.length : null, only: v.only ? { says: about(v.only), clear: () => state.set({ only: "" }) } : null }); }

/* ---------- corner ---------- */
const area = (v) => (v.county ? `${COUNTIES[v.county]} County` : "Philadelphia and eight nearby counties (Bucks, Chester, Delaware and Montgomery in Pennsylvania; Burlington, Camden, Gloucester and Mercer in New Jersey)");
function cite(v) {
  const one = (id) => { const mine = rows.filter((r) => r.co === id && r.change !== "new"), n = members(mine), a = middle(mine, "a"), kin = co(co(id).kin), there = kin ? members(rows.filter((r) => r.co === kin.id)) : 0, up = mine.filter((r) => r.change === "u3" && r.n), of = (l) => (!members(l) ? "none" : `${fmt.n(members(l))} (${pct(members(l), n)})`);
    if (!mine.length) return `${co(id).name}: no plan sold in ${area(v)} in 2026${there ? `, where ${brand(kin.id)}, of the same parent, has ${fmt.n(there)} members` : ""}`; if (!n) return `${co(id).name}: members withheld by Medicare`;
    return `${co(id).name}, ${fmt.n(n)} members: ${a === null ? "no plan goes on in 2027" : `the median member’s limit goes from ${usd(a)} to ${usd(middle(mine, "b"))} in plans that go on in 2027`}; ${of(up)} are in plans whose limit rises $1,000 or more${up.length ? ` (${up.sort((x, y) => y.n - x.n).map((r) => `${r.p.name}, ${usd(r.a)} to ${usd(r.b)}, ${fmt.n(r.n)} members`).join("; ")})` : ""}; ${of(mine.filter((r) => r.change === "end"))} are in plans that end after 2026${mine.some((r) => r.change === "leave" && r.n) ? `; ${of(mine.filter((r) => r.change === "leave"))} are in plans that leave their county` : ""}`; };
  const selected = chosen();
  const plan = selected ? `${selected.p.name} (${selected.p.number}) in ${places(selected.at)}. ${selected.change === "end" ? "The plan ends after 2026." : selected.change === "leave" ? "The plan leaves this area for 2027." : selected.change === "new" ? `New for 2027 with a ${usd(selected.b)} limit.` : `The limit goes from ${usd(selected.a)} to ${usd(selected.b)}.`} ` : "";
  return `${plan}Yearly limits on what members pay for in-network medical care in Medicare Advantage plans open to anyone in ${area(v)}, 2026 to 2027. ${one(v.a)}. ${one(v.b)}. Members as of December 2026, with county counts of 10 or fewer left out; employer, special needs and PACE plans are not included. The Valley Desk, from Medicare’s Plan Benefit Package files for 2026 and 2027, its 2027 plan crosswalk and its December 2026 enrollment file, as held on December 24, 2026. ${PBP}`;
}
/** Which plans end, leave a county or go on under another number, from the crosswalk and the counties filed. */
const moves = () => { const to = rows.filter((r) => r.p.to && r.b !== null); return `Medicare’s crosswalk says which plans end after 2026 and which go on. A plan that goes on may still leave a county.${to.length ? ` ${to.map((r) => `${r.p.name} (${r.p.number}) goes on as ${r.p.to.name} (${r.p.to.number})`).join("; ")}, and is compared with that plan’s 2027 limit.` : ""}`; };
const source = () => ({ cite: cite(state.value), from: [links([["Plan Benefit Package files, 2026 and 2027", PBP, "Medicare"], ["2027 plan crosswalk, October 1, 2026", WALK, "Medicare"], ["Enrollment by contract, plan and county, December 2026", CPSC, "Medicare"]])],
  counted: ["The limit is the most a member pays in a year for covered in-network medical care. Premiums and pharmacy drugs are not in it. Humana Gold Choice plans file a single limit for all care.", moves(), `The median member’s limit: half the members have that limit or a lower one, among those whose plan goes on in 2027. ${fmt.n(astray(data, state.value.county))} people enrolled where their plan is not sold are left out.`],
  marks: [{ mark: gapMark(WITHHELD, 14), text: "County counts of 10 or fewer, including none, withheld by Medicare" }] });
const acts = corner({ reset: () => { table.close?.(); state.reset(); }, source, list: table, download: () => { const v = state.value; download({ file: `medicare-advantage-limits-2027${v.county ? `-${COUNTIES[v.county].toLowerCase()}` : ""}`, what: "Medicare Advantage yearly limits, 2026 and 2027, by plan", choices: { Counties: v.county ? COUNTIES[v.county] : FIPS.map((f) => COUNTIES[f]).join(", "), "Companies compared": `${co(v.a).name} and ${co(v.b).name}`, Plans: v.only ? about(v.only) : "every plan open to anyone" }, shown: table.says, dates: "Plan years 2026 and 2027; members in December 2026", definitions: ["Employer, special needs and PACE plans are left out", "Plan ends: Medicare’s 2027 plan crosswalk ends the plan and names none to follow it", "Leaves county: the plan goes on in 2027, but not in the counties named", "A plan whose members Medicare moves to another number is compared with that number’s 2027 limit", "A plan that goes on in some counties and not in others has two rows"], source: ["Medicare, Plan Benefit Package files 2026 and 2027, 2027 Plan Crosswalk (October 1, 2026), and Monthly Enrollment by Contract, Plan, State and County, December 2026", PBP], columns, rows: table.rows }); } });
app.append(acts.el);

/* ---------- drawing it all ---------- */
const clean = (v) => { const ok = (x) => data.cos.has(x), a = ok(v.a) ? v.a : HOME.a; let b = ok(v.b) ? v.b : HOME.b; if (a === b) b = a === HOME.b ? HOME.a : HOME.b; const [c, k] = v.only.split("."), p = v.plan.replace(/\.(end|new)$/, ""); return { by: v.by === "change" ? "change" : "", county: FIPS.includes(v.county) ? v.county : "", a, b, plan: data.plans.some((x) => x.id === p) ? v.plan : "", only: v.list === "1" && v.only && k !== undefined && (!c || ok(c)) && (!k || SAYS[k]) ? v.only : "", list: v.list === "1" ? "1" : "", sort: columns.some((x) => x.id === v.sort.split(".")[0]) && /\.(up|down)$/.test(v.sort) ? v.sort : "", find: v.find }; };
function thumbs() {
  const gone = (g) => g.id === "end" || g.id === "leave";
  for (const b of pics.children) { const by = b.dataset.by === "change" ? "change" : "", v = state.value, t = lay(rows, { by, cos: data.cos, keep: [], U: 76, gap: 2, room: () => 2 }), y = (x) => 34 - x / TOP * 32, mean = (g, k) => { const l = g.rows.filter((r) => r.b !== null); return l.length ? l.reduce((z, r) => z + r[k] * r.n, 0) / members(l) : 0; }, d = (f) => t.groups.map((g) => f(g, y(mean(g, "a")), y(mean(g, "b")))).join("");
    b.setAttribute("aria-pressed", String(v.by === by)); b.firstChild.replaceChildren(s("path", { class: "base", d: d((g, a, z) => (gone(g) ? "" : `M${g.u} 34V${Math.max(a, z)}h${g.w}V34z`)) }), s("path", { class: "lift", d: d((g, a, z) => (!gone(g) && z < a ? `M${g.u} ${a}V${z}h${g.w}V${a}z` : "")) }), s("path", { class: "open", d: t.groups.filter(gone).map((g) => `M${g.u} 34V9h${g.w}V34z`).join("") })); }
}
const short = () => innerHeight < 760;
function draw(jump, arrive) {
  const v = state.value; rows = cut(data, v.county); byId = new Map(rows.map((r) => [r.id, r])); over = "";
  const M = app.clientWidth, was = phone; phone = M < 700; tight = !phone && M < 1060; app.classList.toggle("phone", phone); app.classList.toggle("tight", tight); app.classList.toggle("close", tight && M < 960);
  county.textContent = v.county ? `${COUNTIES[v.county]} County` : "Philadelphia and 8 counties"; for (const [w, id] of [[wordA, v.a], [wordB, v.b]]) { w.textContent = brand(id); w.setAttribute("aria-label", co(id).name); }
  figures(v); thumbs();
  const measure = () => { W = fig.clientWidth; H = fig.clientHeight; const room = Math.max(0, ...(phone ? [] : names.dataset.h ? [+names.dataset.h] : [])), t = phone ? 34 : box.t ?? 80; box = phone ? { l: 112, t, v: W - 112 - 1, u: H - t - 4 } : { l: 58, t, v: H - t - room - 17, u: W - 58 }; L = lay(rows, { by: v.by, cos: data.cos, keep: [v.a, v.b], U: box.u, gap: phone ? 8 : tight ? 9 : 14, room: rooms, fill: phone ? .78 : .7, lead: phone }); };
  names.dataset.h = 40; measure(); if (!phone) { const max = short() ? 4 : 6, got = plant(max); box.t = Math.max(72, 23 + (got.rows - 1) * ROW); } key(v); measure(); if (was !== phone) { now = new Map(); jump = true; }
  if (!phone) { letters(); names.dataset.h = Math.max(36, ...[...names.children].map((x) => x.scrollHeight)); measure(); Object.assign(hits.style, { left: "-6px", right: "-6px", top: `${box.t - 22}px`, height: `${box.v + 29}px` }); } else hits.style.cssText = "";
  plantAll();
  ground(); letters(); touch(); travel(jump, arrive); fill(v); touch(); acts.changed(!state.isDefault()); document.title = `Medicare Advantage limits for 2027, ${v.county ? COUNTIES[v.county] : "Philadelphia and 8 counties"}`;
}
try {
  const [p, o] = await Promise.all([q("plans"), q("others")]); data = build(p); setTop(Math.max(...data.plans.flatMap((x) => [x.a ?? 0, x.b ?? 0]))); others = o.map((x) => ({ ...x, county: String(x.county) })); mend(state, clean); await document.fonts.ready; const v = state.value;
  draw(still.matches || !!v.list, true); if (/^\w+\.(up|down)$/.test(v.sort)) table.set({ sort: v.sort.split(".") }); if (v.find) table.set({ search: v.find }); if (v.plan) table.choose(chosen()?.id ?? null); if (v.list) table.open(acts.list, { quiet: true });
  state.subscribe((v, ch) => { if (!ch) { if (v.list && !table.isOpen) table.open(acts.list, { quiet: true }); else if (!v.list && table.isOpen) table.close?.(); draw(); table.choose(chosen()?.id ?? null); return; } if (ch.every((k) => ["list", "sort", "find", "only", "plan"].includes(k))) { if (ch.includes("only")) { fill(v); plantAll(); letters(); } if (ch.includes("plan")) table.choose(chosen()?.id ?? null); touch(); acts.changed(!state.isDefault()); } else draw(); });
  new ResizeObserver(() => requestAnimationFrame(() => { if (fig.clientWidth !== W || fig.clientHeight !== H) draw(true); })).observe(fig);
  const settled = () => (fig.classList.contains("moving") ? requestAnimationFrame(settled) : setTimeout(ready, 180)); settled(); // ready once the blocks have risen
} catch (e) { fail(e); }
