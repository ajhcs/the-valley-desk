import { q, createState, h, s, announce, ready, fail, COUNTIES, commons } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, download, gap } from "../shared/evidence.js";
import * as N from "../shared/names.js";
import { lay, next, wide, wrap, MONTHS } from "./lay.js";

/* The day of the copy. The hand starts here and never goes before it. */
const NOW = "2026-12-24", LAST = "2027-12-31";
const START = { by: NOW, a: "jefferson-health", b: "penn-medicine", county: "", open: "", item: "", list: false, sort: "due.up" };
const state = createState(START), $ = (x) => document.querySelector(x), main = $("main"), svg = $("#year"), box = $("#open");
const day = (d) => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8)}, ${d.slice(0, 4)}`, fast = (d) => day(d).replaceAll(" ", "\u00a0"), brief = (d) => `${MONTHS[+d.slice(5, 7) - 1]}\u00a0${+d.slice(8)}`;
const lists = (n) => `${n} ${n === 1 ? "list" : "lists"}`, apart = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), add = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const yearOn = (d) => new Date(Date.UTC(+d.slice(0, 4) + 1, +d.slice(5, 7) - 1, +d.slice(8))).toISOString().slice(0, 10);
/** A company's hospitals go by the first word they share, if they share one: "Haven 2". */
const groupName = (k, some) => { const w = new Set(some.map((l) => l.short.split(" ")[0])); return N.entity(k).kind === "company" && w.size === 1 ? [...w][0] : N.short(k); };
const region = () => (state.value.county ? `${COUNTIES[state.value.county]} County` : "nine counties");
let all = [], groups = new Map(), months = [], G, here = [], dated = [], undated = [], piles = new Map(), drag = false, looked = null;

/* ---------- who a list belongs to ---------- */
/** The health system by the reviewed names; for a hospital outside one, the company that owns it. */
function systemOf(id, publisher) {
  const up = N.rollup(id, "publishing"); if (N.entity(up).kind === "health system") return up;
  const owner = N.related(up, "owned by").find((r) => N.entity(r.to)?.kind === "company"); if (owner) return owner.to;
  const p = N.find(publisher); return p && N.entity(p).kind === "health system" ? p : up;
}
function read(rows) {
  return rows.map((r) => {
    const places = JSON.parse(r.places), id = N.find(places[0].location), marked = /notice page/.test(r.basis ?? ""), updated = r.updated, part = places[0].location.match(/—\s*(.+)$/)?.[1];
    const others = places.slice(1).map((p) => N.find(p.location)).filter((x) => x && x !== id), rest = places.slice(1).filter((p) => !N.find(p.location)).map((p) => p.location);
    return { id: r.id, hospital: id, part, name: N.show(id) + (part ? `, ${part.toLowerCase().replace("mri", "MRI")}` : ""), short: /County$/.test(N.short(id)) ? N.show(id) : N.short(id), system: systemOf(id, r.publisher), counties: [...new Set(places.map((p) => String(p.county_fips)))], updated, marked, month: r.month, named: r.basis?.match(/file name says \D*(\d{4})/)?.[1], due: updated && yearOn(updated), first: r.read, refused: r.refused, read: r.basis?.match(/read (\d{4}-\d\d-\d\d)/)?.[1] ?? r.read, file: r.file, page: places[0].source_page || r.page, others: [...new Set(others)], rest };
  });
}

/* ---------- what is shown ---------- */
const side = (l) => (l.system === state.value.a ? "a" : l.system === state.value.b ? "b" : "");
const isDue = (l) => !!l.due && l.due <= state.value.by;
/** On how many dates a compared system has a single list. */
const alone = (k) => [...piles.values()].filter((g) => g.lists.filter((l) => l.side === k).length === 1).length;
function gather() {
  const v = state.value; here = all.filter((l) => !v.county || l.counties.includes(v.county)); dated = here.filter((l) => l.due); undated = here.filter((l) => !l.due).sort((x, y) => (side(x) || "c").localeCompare(side(y) || "c")); for (const l of here) l.side = side(l); piles = new Map();
  for (const l of dated) { if (!piles.has(l.due)) piles.set(l.due, { lists: [] }); piles.get(l.due).lists.push(l); }
  for (const g of piles.values()) {
    const by = new Map(); for (const l of g.lists) by.set(l.system, [...(by.get(l.system) ?? []), l]);
    const rank = (k) => (k === v.a ? 0 : k === v.b ? 1 : 2), order = [...by].sort((x, y) => rank(x[0]) - rank(y[0]) || y[1].length - x[1].length || N.short(x[0]).localeCompare(N.short(y[0])));
    g.lists = order.flatMap(([, x]) => x.sort((p, r) => p.name.localeCompare(r.name))); g.who = order.map(([k, x]) => ({ side: side(x[0]), t: x.length > 1 ? `${groupName(k, x)}\u00a0${x.length}` : x[0].short, whole: N.short(k), n: x.length }));
    const some = g.who.length > 3 || (g.who.length === 3 && g.who.at(-1).n === 1 && g.lists.length > 4) ? g.who.slice(0, 2) : g.who, more = g.lists.length - some.reduce((t, x) => t + x.n, 0);
    g.parts = some.map((x, i) => ({ t: (x.side && x.n === 1 && x.whole.split(" ")[0] !== x.t.split(" ")[0] && !(main.clientWidth < 640 && alone(x.side) > 3) ? `${x.whole}: ` : "") + x.t + (i < some.length - 1 || more ? ", " : ""), side: x.side, strong: !!x.side })); if (more) g.parts.push({ t: `${more} more`, side: "" });
  }
}

/* ---------- the run of twelve months ---------- */
const layers = {}; for (const k of ["run", "prints", "feet", "sheets", "ties", "tags", "touch"]) layers[k] = svg.appendChild(s("g", { class: `c-${k}` }));
const nodes = new Map(), tags = new Map(), touches = new Map(), feet = new Map(), axis = new Map();
const f1 = (v) => v.toFixed(1), move = (n, x, y) => { n.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`; };
function keep(map, key, make, layer) { let n = map.get(key), fresh = false; if (!n) { n = make(); n.classList.add("is-new"); layer.append(n); map.set(key, n); fresh = true; } n.stay = true; return [n, fresh]; }
function sweep(map) { for (const [k, n] of map) { if (n.stay) { n.stay = false; continue; } map.delete(k); n.classList.add("is-gone"); setTimeout(() => n.remove(), 260); } }
/** A mark appears where it belongs; only what was there before travels. */
function settle(n) { n.style.transition = "none"; n.getBoundingClientRect(); n.style.transition = ""; n.classList.remove("is-new"); }
/** One sheet of paper, w by h, with its corner turned. The corner is drawn at its full, aged size; a new sheet shows less of it. */
const leaf = () => s("g", { class: "c-leaf" }, s("path", { class: "c-face" }), s("g", { class: "c-corner" }, s("path", { class: "c-cut" }), s("path", { class: "c-ear" })));
function shape(n, w, h) { const g = n.querySelector(".c-leaf"), [face, corner] = g.children, c = Math.min(w, h) * .62; face.setAttribute("d", `M0 0H${f1(w)}V${f1(h)}H0Z`); corner.children[0].setAttribute("d", `M${f1(w - c)} -1H${f1(w + 1)}V${f1(c)}H${f1(w)}Z`); corner.children[1].setAttribute("d", `M${f1(w - c)} 0V${f1(c)}H${f1(w)}Z`); corner.style.transformOrigin = `${f1(w)}px 0px`; g.style.transformOrigin = `${f1(w / 2)}px ${f1(h)}px`; }
const rule = layers.run.appendChild(s("line", { class: "c-rule" })), past = layers.run.appendChild(s("line", { class: "c-past" })), line = svg.appendChild(s("path", { class: "c-line" }));
const hand = s("g", { class: "c-hand", tabindex: "0", role: "slider", "aria-label": "Show lists a year old by", "aria-valuemin": "0" }, s("rect", { class: "c-reach", x: -22, y: -22, width: 44, height: 44 }), s("rect", { class: "c-face", x: -9, y: -11, width: 18, height: 22, rx: 1 }), s("path", { class: "c-groove", d: "M-2.5 -5V5M2.5 -5V5" }));
svg.append(hand);
const labels = { a: $("#label-a"), b: $("#label-b") };

/** A day and what turns a year old on it, for a pile that is named: two short lines. */
function tagOf(d, full) {
  const g = piles.get(d); if (d === "none") return [`${lists(undated.length)} with no update date`, undated.map((l) => l.short).join(", ")];
  return [`${g.lists.length} on ${d < NOW || full ? day(d) : brief(d)}`, g.who.length === 1 ? g.who[0].n > 1 ? g.who[0].t.replace(/\u00a0\d+$/, "") : g.who[0].t : full ? g.who.map((x) => x.t).join(", ") : g.parts.map((p) => p.t).join("")];
}
const LONG = 330, fold = ([a, b], max = LONG) => [a, ...wrap(b, max, 13, 400)], sizeOf = (t) => ({ w: Math.max(wide(t[0], 16, 600), ...t.slice(1).map((x) => wide(x, 13, 400))) + 2, h: 20 + (t.length - 1) * 17 });

function draw() {
  const v = state.value, W = main.clientWidth, phone = W < 640; main.style.setProperty("--m", `${phone ? 16 : W < 1000 ? 40 : Math.round(Math.min(W * .06, 190))}px`); main.classList.toggle("is-phone", phone);
  const under = $("header").offsetHeight, room = phone ? innerHeight - under - $("#hand").offsetHeight + 40 : innerHeight - under - 118 - (innerHeight < 760 ? 40 : 90);
  // The two systems first. Then the tall piles; where there are few piles, every one.
  const both = ["a", "b"].map((k) => { const e = labels[k], ds = [...new Set(here.filter((l) => l.side === k).map((l) => l.due ?? "none"))]; e.style.width = ""; return { side: k, piles: ds, w: Math.ceil(e.offsetWidth), h: Math.ceil(e.offsetHeight) }; }), own = new Set(both.map((l) => l.piles.map((d) => [d, d === "none" ? 0 : piles.get(d).lists.length]).sort((x, y) => y[1] - x[1])[0]?.[0]));
  const said = new Map([...piles].filter(([d, g]) => !own.has(d) && (g.lists.length > 4 || d < NOW || piles.size < 9)).sort((x, y) => y[1].lists.length - x[1].lists.length).map(([d]) => [d, d < NOW ? [piles.get(d).who.map((x) => x.t).join(", ")] : fold(tagOf(d), phone ? 200 : 210)]));
  G = lay({ W, tall: room, from: NOW, to: LAST, piles, undated, open: v.open, names: (l) => l.name, heads, labels: both, tags: [...said].map(([d, t]) => ({ d, ...(d < NOW ? { w: wide(t[0], 13, 400) + 2, h: 16 } : sizeOf(t)) })) });
  const P = G.phone, at = (t, up) => (P ? [G.base + 8 + up, t] : [t, G.y - 10 - up]);
  svg.setAttribute("width", W); svg.setAttribute("height", G.H); $("#run").style.height = `${G.H}px`;
  /* the run, its months and the part behind the hand */
  const put = (n, a, b) => { const c = P ? [G.base, a, G.base, b] : [a, G.y, b, G.y]; ["x1", "y1", "x2", "y2"].forEach((k, i) => n.setAttribute(k, f1(c[i]))); }; put(rule, G.L, G.R); const H = G.hand(v.by); put(past, G.L, H.x);
  for (const m of months) {
    const a = `${m}-01`, x0 = Math.max(G.L, G.X(a)), x1 = Math.min(G.R, G.X(`${next(m)}-01`)), [n, fresh] = keep(axis, m, () => s("g", { "aria-hidden": "true" }, s("path", {}), s("text", {})), layers.run), t = MONTHS[+m.slice(5) - 1]; n.children[1].textContent = m === months[0] ? "" : `${t}${m.endsWith("-01") && !P ? ` ${m.slice(0, 4)}` : ""}`;
    n.children[0].setAttribute("d", a > NOW ? (P ? "M0 0h-6" : "M0 0v6") : ""); n.children[1].setAttribute("x", P ? 16 - G.base : (x1 - x0) / 2); n.children[1].setAttribute("y", P ? (x1 - x0) / 2 + 4.5 : 25); n.children[1].setAttribute("text-anchor", P ? "start" : "middle"); move(n, P ? G.base : x0, P ? x0 : G.y); if (fresh) settle(n);
  }
  for (const p of G.piles.filter((x) => x.out)) { const [n, fresh] = keep(axis, p.d, () => s("g", { "aria-hidden": "true" }, s("path", {}), s("text", {})), layers.run), t = p.d === "none" ? "No date" : `${MONTHS[+p.d.slice(5, 7) - 1]} ${p.d.slice(0, 4)}`; n.children[0].setAttribute("d", P ? `M0 -11V11` : `M${-Math.max(17, G.pitch / 2 + 4)} 0H${Math.max(17, G.pitch / 2 + 4)}`); n.children[1].replaceChildren(...(P ? t.split(" ").map((x, i) => s("tspan", { x: 16 - G.base, dy: i ? 14 : 0 }, x)) : [t])); n.children[1].setAttribute("x", 0); n.children[1].setAttribute("y", P ? -2 : 25); n.children[1].setAttribute("text-anchor", P ? "start" : "middle"); move(n, P ? G.base : p.at, P ? p.at : G.y); if (fresh) settle(n); }
  sweep(axis);
  /* a foot from each pile to its own day */
  for (const p of G.piles.filter((x) => !x.out)) { const [n, fresh] = keep(feet, p.d, () => s("path", { class: "c-foot" }), layers.feet), [x, y] = at(p.at, -1); n.setAttribute("d", P ? `M${f1(G.base)} ${f1(p.day)}L${f1(x)} ${f1(y)}` : `M${f1(p.day)} ${f1(G.y)}L${f1(x)} ${f1(y)}`); if (fresh) settle(n); } sweep(feet);
  layers.prints.replaceChildren(...G.prints.map((p) => s("rect", { x: p.x + .5, y: p.y + .5, width: p.w - 1, height: p.h - 1, class: p.side ? `is-${p.side}` : null })));
  /* the sheets */
  for (const l of here) {
    const p = G.sheets.get(l.id), [n, fresh] = keep(nodes, l.id, () => s("g", { "data-list": l.id }, leaf()), layers.sheets), due = isDue(l);
    n.setAttribute("class", `c-sheet${l.side ? ` is-${l.side}` : ""}${due ? " is-due" : ""}${l.due ? "" : " is-none"}${v.item === l.id ? " is-item" : ""}${p.page ? " is-page" : ""}${fresh ? " is-new" : ""}`);
    n.style.setProperty("--n", p.n); n.style.setProperty("--tilt", `${((p.n * 7 + l.id.length) % 5 - 2) * 1.6}deg`); shape(n, p.w, p.h); move(n, p.x, p.y); if (fresh) settle(n);
  }
  sweep(nodes);
  /* the names on the drawing */
  for (const k of ["a", "b"]) { const b = G.labels[k], e = labels[k], x = P ? G.base + 8 + b.low : b.a, y = P ? b.a : G.y - 10 - b.high; e.style.left = `${f1(x)}px`; e.style.top = `${f1(y)}px`; e.classList.toggle("is-right", !P && b.own && b.b - b.own.b < 3 && b.a < b.own.a - 3); }
  layers.ties.replaceChildren(...["a", "b"].flatMap((k) => (G.labels[k].ties ?? []).map((p) => s("path", { class: `is-${k}`, d: `M${f1(p.at)} ${f1(G.y - 10 - p.tall - 3)}V${f1(G.y - 10 - G.labels[k].low + 2)}` }))));
  for (const [d, t] of said) { const b = G.tags.get(d); if (!b) continue; const [n, fresh] = keep(tags, d, () => s("g", { class: "c-tag", "aria-hidden": "true" }), layers.tags); write(n, t, b, d < NOW); if (!P && b.low - b.own.tall > 24) n.append(s("path", { class: "c-foot", d: `M${f1(b.own.at - b.a)} ${f1(b.high - b.low + 1)}V${f1(b.high - b.own.tall - 3)}` })); if (fresh) settle(n); } sweep(tags);
  /* what can be pressed */
  const keys = [...piles.keys()].sort(); if (undated.length) keys.push("none"); const stop = keys.includes(v.open) ? v.open : keys.includes(looked) ? looked : keys[0];
  keys.forEach((d) => {
    const [n] = keep(touches, d, () => { const g = s("g", { role: "button", "data-day": d }, s("rect", {})); g.addEventListener("click", (e) => { e.stopPropagation(); press((e.detail && near(e)) || d); }); g.addEventListener("keydown", (e) => keysOn(e, d)); g.addEventListener("focus", () => look(d)); g.addEventListener("blur", () => look(null)); return g; }, layers.touch);
    const p = G.at.get(d), rect = n.firstChild; n.setAttribute("tabindex", d === stop ? "0" : "-1"); n.setAttribute("aria-expanded", String(v.open === d)); const [x, y] = at(p.a, P ? -8 : Math.max(24, p.tall) + 4), box = P ? [x, p.a, Math.max(28, p.tall) + 12, G.pitch] : [x, y, G.pitch, Math.max(24, p.tall) + 14]; ["x", "y", "width", "height"].forEach((k, i) => rect.setAttribute(k, f1(box[i])));
    if (d === "none") return n.setAttribute("aria-label", `${lists(undated.length)} with no update date found`); const g = piles.get(d);
    n.setAttribute("aria-label", `${day(d)}: ${lists(g.lists.length)}, a year old${isDue(g.lists[0]) ? "" : ` ${apart(NOW, d)} days after ${day(NOW)}`}. ${g.who.map((x) => x.t.replace("\u00a0", " ")).join(", ")}`);
  });
  sweep(touches);
  /* the hand */
  const over = P ? [] : [G.labels.a, G.labels.b, ...G.tags.values()].filter((b) => H.line > b.a - 6 && H.line < b.b + 6).map((b) => b.low - 5), top = Math.min(Math.max(...G.piles.map((p) => p.tall)) + 8, ...over); move(hand, P ? G.base : H.x, P ? H.x : G.y); hand.classList.toggle("is-side", P); line.setAttribute("d", P ? `M${G.base} ${f1(H.x)}L${G.base + 8} ${f1(H.line)}H${W - 12}` : `M${f1(H.x)} ${f1(G.y)}L${f1(H.line)} ${f1(G.y - 10)}V${f1(G.y - 10 - top)}`);
  { const e = $("#hand"); if (P) e.style.left = e.style.top = ""; else { e.style.top = `${f1(G.y + 42)}px`; e.style.left = `${f1(Math.max(G.M, Math.min(W - G.M - e.offsetWidth, H.x - 9)))}px`; } }
  hand.setAttribute("aria-valuemax", apart(NOW, LAST)); hand.setAttribute("aria-valuenow", apart(NOW, v.by)); hand.setAttribute("aria-orientation", P ? "vertical" : "horizontal"); hand.setAttribute("aria-valuetext", `${day(v.by)}, ${dated.filter(isDue).length} of ${dated.length} dated lists a year old`);
  band(); if (looking) look(looked);
}
/** Words over a pile: the count and the day, then who. */
function write(n, t, b, small) {
  const P = G.phone, x = P ? G.base + 8 + b.low : b.a, y = P ? b.a : G.y - 10 - b.high; let dy = small ? 12 : 15;
  n.replaceChildren(...t.map((w, i) => { const e = s("text", { x: 0, y: dy, class: i || small ? "" : "c-first" }, w); dy += 17; return e; })); move(n, x, y);
}
/** What stands over an open date: what it is, and the count it offers. */
function heads(d) {
  const some = d === "none" ? undated : piles.get(d).lists; if (d === "none") return [`${lists(some.length)} with no update date found`, ""];
  return [`${lists(some.length)} updated ${fast(some[0].updated)}`, d >= NOW && d !== state.value.by ? `Move to ${fast(d)}: ${dated.filter((l) => l.due <= d).length} of ${dated.length} a year old` : ""];
}
function band() {
  const o = G.open, v = state.value; svg.querySelector(".c-tie")?.remove(); box.hidden = !o; if (!o) { box.replaceChildren(); box.dataset.for = ""; return; }
  const some = here.filter((l) => o.at.some((a) => a.id === l.id)), [says, offer] = heads(o.d);
  const was = document.activeElement?.dataset?.item; const act = offer ? h("button", { type: "button", class: "ev-act", id: "setday", onclick: () => { state.set({ by: o.d }); touches.get(o.d)?.focus({ preventScroll: true, focusVisible: false }); } }, offer) : null;
  const what = h("p", {}, h("b", {}, says));
  box.style.cssText = `left:${o.x}px;top:${o.y + 14}px;width:${G.W - G.M - o.x}px`; const fresh = box.dataset.for !== o.d; box.dataset.for = o.d;
  box.replaceChildren(h("div", { class: "c-what" }, what, act), ...o.at.map((a) => { const l = some.find((x) => x.id === a.id); return h("button", { type: "button", class: `c-name${v.item === l.id ? " is-item" : ""}`, "data-item": l.id, "aria-pressed": String(v.item === l.id), style: { left: `${a.x - o.x}px`, top: `${a.y - o.y - 14}px`, width: `${a.w}px`, height: `${a.h}px` }, onclick: () => { inStep(() => { table.choose(l.id); table.open(acts.list); }); state.set({ item: l.id, list: true }); reveal(); } }, l.name); }));
  if (fresh) { box.classList.add("is-new"); box.getBoundingClientRect(); box.classList.remove("is-new"); } if (was) box.querySelector(`[data-item="${was}"]`)?.focus({ preventScroll: true });
}

/* ---------- touch ---------- */
let looking = false; const glance = svg.insertBefore(s("g", { class: "c-tag c-glance", "aria-hidden": "true" }), hand);
/** What is pointed at says its day and its names, where the tall piles say theirs. */
function look(d) {
  looking = !!d; looked = d ?? looked; for (const [id, n] of nodes) n.classList.toggle("is-look", !!d && G.sheets.get(id)?.d === d && !G.sheets.get(id).page); glance.replaceChildren(); const all = [...tags.values(), labels.a, labels.b, layers.ties]; for (const n of all) n.classList.remove("is-hush");
  const p = d && d !== state.value.open && G.at.get(d); if (!p) return; const t = fold(tagOf(d, true), G.phone ? 210 : LONG), z = sizeOf(t); let b;
  b = G.over(d, z.w, z.h);
  write(glance, t, b, false); const hits = (q) => q && q.b > b.a - 8 && q.a < b.b + 8 && q.high > b.low - 4 && q.low < b.high + 4;
  for (const [k, n] of tags) if (hits(G.tags.get(k))) n.classList.add("is-hush"); for (const k of ["a", "b"]) if (hits(G.labels[k])) { labels[k].classList.add("is-hush"); layers.ties.classList.add("is-hush"); }
}
const spot = (e) => { const b = svg.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; return G.phone ? [y, x - G.base - 8, x, y] : [x, G.y - 10 - y, x, y]; };
/** The nearest pile to a pointer, for marks smaller than a finger. */
function near(e) {
  const [t, up] = spot(e), reach = G.phone ? 22 : 16; if (up < (G.phone ? -4 : -4) || (G.foot && (G.phone ? t > G.foot : false))) return null;
  const p = G.piles.map((q) => [q, Math.max(0, q.a - t, t - q.b) + Math.max(0, up - Math.max(q.tall, 24) - 6)]).filter(([, far]) => far <= reach).sort((a, b) => a[1] - b[1] || Math.abs(a[0].at - t) - Math.abs(b[0].at - t))[0]; if (p) return p[0].d;
  for (const [d, b] of G.tags) if (t > b.a - 4 && t < b.b + 4 && up > b.low - 4 && up < b.high + 4) return d; return null;
}
/** What was opened is brought into the window, by the least that shows it all. */
function reveal(still = false) {
  const o = G.open; if (!o) return; const foot = table.isOpen && table.el.offsetWidth > innerWidth * .9 ? table.el.offsetHeight : 0, free = innerHeight - foot, from = svg.getBoundingClientRect().top, top = from + o.y - (G.phone ? 60 : 10), bottom = from + o.low + (foot ? 8 : 48), by = bottom - top > free ? top : bottom > free ? bottom - free : top < 0 ? top : 0;
  if (by) scrollBy({ top: by, behavior: still || matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
}
function press(d) { state.set({ open: state.value.open === d ? "" : d, item: "" }); reveal(); touches.get(d)?.focus({ preventScroll: true, focusVisible: false }); }
function dayAt(e) { const [t] = spot(e), d = add(NOW, Math.round((t - G.L) / G.k)); return d < NOW ? NOW : d > LAST ? LAST : d; }
svg.addEventListener("click", (e) => { if (hand.contains(e.target)) return; const d = near(e); if (d) return press(d); const [t, up] = spot(e); if (up < 8 && up > (G.phone ? -70 : -44) && t > G.L - 6 && t < G.R + 6) state.set({ by: dayAt(e) }); });
svg.addEventListener("pointermove", (e) => { if (!drag && e.pointerType === "mouse") { const d = hand.contains(e.target) ? null : near(e); look(d); svg.style.cursor = d ? "pointer" : ""; } });
svg.addEventListener("pointerleave", () => { if (!drag && !layers.touch.contains(document.activeElement)) look(null); });
let pushed = false, struck = 0; // one drag, or one run of keys, is one step for Back
hand.addEventListener("pointerdown", (e) => { e.preventDefault(); drag = true; look(null); hand.setPointerCapture(e.pointerId); hand.focus({ preventScroll: true, focusVisible: false }); pushed = false; svg.classList.add("is-drag"); });
hand.addEventListener("pointermove", (e) => { if (!drag) return; const d = dayAt(e); if (d && d !== state.value.by) { state.set({ by: d }, { replace: pushed }); pushed = true; } });
for (const k of ["pointerup", "pointercancel"]) hand.addEventListener(k, () => { drag = false; svg.classList.remove("is-drag"); });
hand.addEventListener("keydown", (e) => {
  const v = state.value.by, due = [...piles.keys()].filter((d) => d > NOW).sort(), to = { ArrowRight: add(v, 1), ArrowLeft: add(v, -1), ArrowDown: add(v, 30), ArrowUp: add(v, -30), PageDown: due.find((d) => d > v), PageUp: due.findLast((d) => d < v) ?? NOW, Home: NOW, End: LAST }[e.key]; if (!to) return; e.preventDefault(); const run = e.timeStamp - struck < 1200; struck = e.timeStamp; state.set({ by: to < NOW ? NOW : to > LAST ? LAST : to }, { replace: run });
});
function keysOn(e, d) {
  const keys = [...touches.keys()].sort((a, b) => (a === "none") - (b === "none") || (a < b ? -1 : 1)), i = keys.indexOf(d), to = { ArrowRight: keys[i + 1], ArrowDown: keys[i + 1], ArrowLeft: keys[i - 1], ArrowUp: keys[i - 1], Home: keys[0], End: keys.at(-1) }[e.key];
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(d); } else if (e.key === "Escape" && state.value.open) { state.set({ open: "", item: "" }); touches.get(d)?.focus({ preventScroll: true }); } else if (to) { e.preventDefault(); for (const [k, n] of touches) n.setAttribute("tabindex", k === to ? "0" : "-1"); touches.get(to).focus(); }
}

/* ---------- words ---------- */
const word = (id, text, cls, run) => h("button", { type: "button", class: `k-word ${cls}`, id, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => run(e.currentTarget) }, text);
/** When a system's lists are a year old: each date while there are few, else the first and the last. */
function when(some) {
  const by = new Map(); for (const l of some.filter((x) => x.due).sort((a, b) => (a.due < b.due ? -1 : 1))) by.set(l.due, (by.get(l.due) ?? 0) + 1); const d = [...by], none = some.filter((l) => !l.due).length, tail = none ? `${d.length ? `; ${none} more with ` : ""}no update date` : "";
  if (!some.length) return `no list in ${region()}`; if (!d.length) return tail; if (d.length === 1) return `${d[0][1] > 1 ? `all ${d[0][1]} ` : ""}on ${fast(d[0][0])}${tail}`;
  if (d.length > 3) return `${d.length} dates, ${fast(d[0][0])} to ${fast(d.at(-1)[0])}${tail}`; const same = new Set(d.map(([x]) => x.slice(0, 4))).size === 1;
  const each = d.map(([x, n], i) => `${n} on ${same && i < d.length - 1 ? brief(x) : fast(x)}`); return `${each.slice(0, -1).join(", ")} and ${each.at(-1)}${tail}`;
}
const pair = () => ["a", "b"].map((k) => ({ k, name: N.show(state.value[k]), some: here.filter((l) => l.system === state.value[k]) }));
const count = (some) => { const of = some.filter((l) => l.due).length; return of ? `${some.filter(isDue).length} of ${of}${of < some.length ? " dated" : ""} ${of === 1 ? "list" : "lists"}` : some.length ? `${lists(some.length)}, no date found` : "0 lists"; };
/** The days on which the lists shown were last looked up. */
const readOn = () => { const d = here.map((l) => l.read).sort(), a = d[0], z = d.at(-1); return a === z ? fast(a) : `${brief(a)} to ${a.slice(0, 7) === z.slice(0, 7) ? `${+z.slice(8)},\u00a0${z.slice(0, 4)}` : fast(z)}`; };
/** The same for the name on the drawing: short, with the year once. */
function tell(some) {
  const by = new Map(); for (const l of some.filter((x) => x.due).sort((a, b) => (a.due < b.due ? -1 : 1))) by.set(l.due, (by.get(l.due) ?? 0) + 1); const d = [...by], none = some.filter((l) => !l.due).length, tail = none ? `${d.length ? ", " : ""}${none} with no date` : "", phone = main.clientWidth < 1080;
  if (!some.length) return `No list in ${region()}`; if (!d.length) return tail; if (d.length === 1) return `${d[0][1] > 1 && !none ? "All " : ""}${d[0][1]} on ${fast(d[0][0])}${tail}`;
  if (d.length > 3) return `${lists(d.reduce((t, [, n]) => t + n, 0))}, ${brief(d[0][0])} to ${phone ? brief(d.at(-1)[0]) : fast(d.at(-1)[0])}${tail}`; return `${d.map(([x, n], i) => `${n} on ${!phone && i === d.length - 1 ? fast(x) : brief(x)}`).join(", ")}${tail}`;
}
const words = Object.fromEntries(["a", "b"].map((k) => { const name = word(`pick-${k}`, "", `is-${k}`, (b) => choose(b, k)), says = h("span", { class: "c-says" }); labels[k].append(name, says); return [k, { name, says }]; })), placeWord = word("place", "", "", places);
function figures() {
  const v = state.value, old = dated.filter(isDue).length; $("#by").textContent = day(v.by).replaceAll(" ", "\u00a0"); $("#by").setAttribute("aria-label", `${day(v.by)}. Change the date`);
  $("#count").textContent = dated.length ? `${old} of ${dated.length} dated ${dated.length === 1 ? "list" : "lists"} a year old unless updated` : `${lists(here.length)}, no date found`;
  for (const p of pair()) { words[p.k].name.textContent = p.name; words[p.k].says.textContent = tell(p.some); }
  placeWord.textContent = v.county ? region() : "nine counties"; if (!placeWord.isConnected) { const mark = s("svg", { width: 17, height: 21, "aria-hidden": "true" }, s("g", { class: "c-sheet", transform: "translate(1 1)" }, leaf())); shape(mark, 14, 18); $("#where").append(mark, h("span", { id: "total" }), placeWord, h("span", { id: "seen" })); }
  $("#total").textContent = `${lists(here.length)} · ${dated.length} dated + ${here.length - dated.length} undated · `; $("#seen").textContent = `${v.county ? "" : " around Philadelphia"}${here.length ? `, checked ${readOn()} · Dec 24, 2026 snapshot` : ""}`;
}
/** The answer as it can be cited, from the same lists as the drawing. */
function cite() {
  const v = state.value, plain = (t) => t.replaceAll("\u00a0", " "), where = v.county ? region() : "the nine counties around Philadelphia", g = piles.get(v.open);
  const each = pair().map((p) => { const w = when(p.some); return p.some.some((l) => l.due) ? `${p.name}, ${count(p.some)} (a year old: ${w})` : `${p.name}, ${p.some.length ? `${lists(p.some.length)} with no update date found` : "no list there"}`; });
  return plain([`By ${day(v.by)}, ${dated.filter(isDue).length} of ${dated.length} dated hospital price lists in ${where} ${v.by > NOW ? "will be" : dated.filter(isDue).length === 1 ? "is" : "are"} at least a year old unless updated since: ${each.join("; ")}.`,
    g && `${lists(g.lists.length)} updated ${day(g.lists[0].updated)} ${v.open < NOW ? (g.lists.length === 1 ? "was" : "were") : v.open > NOW ? "will be" : g.lists.length === 1 ? "is" : "are"} a year old on ${day(v.open)}: ${g.who.map((x) => x.t).join(", ")}.`,
    `Age is counted by Valley Desk from the update date each hospital states${here.some((l) => l.marked) ? ", for Kensington a mark on its price notice" : ""}.${undated.length ? ` Left out: ${undated.length} more ${undated.length === 1 ? "list" : "lists"} with no update date found.` : ""}`,
    here.length && `Lists posted by the hospitals, checked ${readOn()} · Dec 24, 2026 snapshot. The Valley Desk Data Commons, ${day(NOW)}.`].filter(Boolean).join(" "));
}
let speak; const say = () => { clearTimeout(speak); speak = setTimeout(() => announce(`A year old by ${day(state.value.by)}: ${[...pair().map((p) => `${p.name} ${count(p.some)}, ${when(p.some)}`), `All, ${count(here)}${undated.length ? `, ${undated.length} undated` : ""}`].join(". ")}`), 600); };

/* ---------- choices ---------- */
function choose(by, k) {
  const v = state.value, ask = find({ placeholder: "Find a health system or hospital", "aria-label": "Find a health system or hospital" }), rows = [...groups].sort((x, y) => y[1].length - x[1].length || N.show(x[0]).localeCompare(N.show(y[0]))).map(([id, some]) => { const n = some.length, taken = v[k === "a" ? "b" : "a"] === id; return h("button", { type: "button", class: "k-row", disabled: taken, "aria-pressed": String(v[k] === id), "data-pick": id, "data-words": `${N.show(id)} ${N.short(id)} ${some.map((l) => `${l.name} ${l.short}`).join(" ")}`.toLowerCase(), onclick: () => { state.set({ [k]: id }); closeSheet(true); } }, h("span", {}, N.show(id)), h("span", { class: "c-of" }, taken ? "already shown" : lists(n))); }), none = h("p", { class: "c-nobody", hidden: true }, "No match");
  ask.input.oninput = () => { const w = ask.input.value.toLowerCase().trim(); rows.forEach((r) => { r.hidden = !r.dataset.words.includes(w); }); none.hidden = rows.some((r) => !r.hidden); };
  openSheet(by, h("div", { class: `c-pick is-${k}`, role: "dialog", "aria-label": "Health system or hospital owner" }, ask.el, rows, none));
}
function places(by) { const v = state.value, n = (c) => all.filter((l) => !c || l.counties.includes(c)).length; openSheet(by, h("div", { role: "dialog", "aria-label": "County" }, [["", "All nine counties"], ...Object.entries(COUNTIES).sort((a, b) => a[1].localeCompare(b[1])).map(([c, t]) => [c, `${t} County`])].map(([c, t]) => h("button", { type: "button", class: "k-row", "data-county": c || "all", "aria-pressed": String(v.county === c), onclick: () => { state.set({ county: c, open: "", item: "" }); closeSheet(true); } }, h("span", {}, t), h("span", { class: "c-of" }, lists(n(c))))))); }
$("#by").onclick = (e) => {
  const v = state.value, field = h("input", { type: "date", min: NOW, max: LAST, value: v.by, "aria-label": "Any date", onchange: (x) => { const d = x.target.value; if (d >= NOW && d <= LAST) state.set({ by: d }); } }), due = [NOW, ...[...piles.keys()].filter((d) => d > NOW).sort()];
  openSheet(e.currentTarget, h("div", { class: "c-dates", role: "dialog", "aria-label": "Count lists a year old by" }, h("label", { class: "c-any" }, h("span", {}, "Any date"), field), due.map((d) => h("button", { type: "button", class: "k-row", "data-by": d, "aria-pressed": String(d === v.by), onclick: () => { state.set({ by: d }); closeSheet(true); } }, h("span", {}, day(d)), h("span", { class: "c-of" }, `${dated.filter((l) => l.due <= d).length} of ${dated.length} dated lists`)))));
};

/* ---------- the list, the source, the download ---------- */
const noDate = () => gap("unreported", "no update date"), found = (l) => [l.hospital, ...l.others].map(N.show).filter((x, i, a) => a.indexOf(x) === i).join("; ");
const columns = [
  { id: "name", head: "Price list", value: (l) => l.name },
  { id: "due", head: "A year old", unit: "date", value: (l) => l.due ?? noDate(), first: "up", means: "one year after the update date; calculated here, not set by a regulator" },
  { id: "updated", head: "Update date", unit: "date", value: (l) => l.updated ?? noDate(), means: "the date the hospital states for its list" },
  { id: "system", head: "Health system or owner", value: (l) => N.show(l.system) },
  { id: "county", head: "County", value: (l) => l.counties.map((c) => COUNTIES[c]).join(", "), means: "every county where the list names a location" },
  { id: "read", head: "Last looked up", unit: "date", value: (l) => l.read, record: true, means: "the last day the list or its update date was looked up; a newer one may have been posted since" },
];
const table = list({ name: "Price lists", things: ["price list", "price lists"], columns, sort: ["due", "up"], search: (l) => [l.short, l.id, ...l.others.map(N.show), ...l.rest, ...N.former(l.hospital).map((x) => x.name)],
  record: (l) => ({ ids: [["", l.id]], facts: [l.due ? ["A year old", apart(NOW, l.due) >= 0 ? `${day(l.due)}, ${apart(NOW, l.due)} days after ${day(NOW)}` : `${day(l.due)}, ${-apart(NOW, l.due)} days before ${day(NOW)}`] : ["A year old", "Not known, no update date found"], ...(l.first !== l.read ? [["First looked up", day(l.first)]] : []), ...(l.refused ? [["Why no date", `The hospital’s site refused the file on ${day(l.read)}`]] : []), ...(l.month ? [["Why no date", `The list states none. Its address is of ${MONTHS[+l.month.slice(5) - 1]} ${l.month.slice(0, 4)}${l.named ? `, its file name of ${l.named}` : ""}`]] : []), ...(l.marked ? [["Date from", "a mark on the hospital’s price notice; the list has no date"]] : []), ...(l.others.length ? [["Also covers", l.others.map(N.show).join(", ")]] : []), ...(l.rest.length ? [["Other places named in the list", l.rest.join(", ")]] : [])], links: [["Hospital’s price page", l.page], ...(l.file ? [["Price list file", l.file]] : [])] }),
  where: (id) => nodes.get(id), onchoose: (id) => { const l = all.find((x) => x.id === id); state.set({ item: id ?? "", ...(l ? { open: l.due ?? "none" } : {}) }); }, onpoint: (id) => { const l = all.find((x) => x.id === id); look(l ? l.due ?? "none" : null); }, onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }) });
const LAW = ["45 CFR 180.50", "https://www.ecfr.gov/current/title-45/subtitle-A/subchapter-E/part-180/subpart-B/section-180.50"];
const source = () => ({
  cite: cite(),
  from: [["The price list each hospital posts, ", link("in the Commons", commons("?view=prices")), ", December 24, 2026"]],
  counted: [["Each posted list is counted once, so one hospital can have several. A hospital must update its list at least once a year and state the date: ", link(...LAW), "."], "The day a list is a year old is our count from that date. No regulator sets it."],
  marks: [`${all.filter((l) => l.due).length} of ${all.length} lists have an update date. Kensington’s is a mark on its price notice. Eagleville’s list has only an upload month in its address, so it counts as undated. ${all.filter((l) => l.refused).length} lists could not be opened.`],
});
const acts = corner({ reset: () => { table.set({ sort: START.sort.split("."), search: "" }); state.reset(); }, source, list: table, download: () => {
  const v = state.value; download({ file: `hospital-price-lists-a-year-old-by-${v.by}`, what: "Hospital price lists and the date each is one year old", choices: { "A year old by": day(v.by), Compared: `${N.show(v.a)} and ${N.show(v.b)} (highlighted, not filtered)`, Counties: v.county ? region() : "All nine counties around Philadelphia" }, shown: table.says, dates: `Update dates ${day(dated.map((l) => l.updated).sort()[0] ?? NOW)} to ${day(dated.map((l) => l.updated).sort().at(-1) ?? NOW)}`, definitions: ["A year old is one year after the update date a hospital states for its list. It is calculated here and is not a deadline set by a regulator.", "A list may have been updated after the day it was last looked up.", "Health system or owner follows the reviewed names; hospitals outside a system are under the company that owns them, or stand alone."], source: ["Price lists posted by each hospital, in the Valley Desk Data Commons", commons("?view=prices")],
    columns: [...columns, { id: "isdue", head: `A year old by ${day(v.by)}`, value: (l) => (l.due ? (isDue(l) ? "yes" : "no") : noDate()) }, { id: "covers", head: "Hospitals covered", value: found }, { id: "id", head: "Record", value: (l) => l.id }, { id: "page", head: "Price page", value: (l) => l.page }, { id: "file", head: "Price list file", value: (l) => l.file ?? "" }], rows: table.rows });
} });
main.append(acts.el);

/* ---------- start ---------- */
let old = "", stepping = false; /** The list follows the address, without writing to it. */
function inStep(f) { const was = stepping; stepping = true; try { f(); } finally { stepping = was; } }
function render() {
  const v = state.value; gather(); figures(); draw(); say(); acts.changed(!state.isDefault());
  inStep(() => { if (v.list !== table.isOpen) { if (v.list) table.open(acts.list, { quiet: true }); else table.close(); } table.choose(v.item || null); });
  const k = v.county; if (k !== old) { old = k; table.set({ rows: here, total: all.length, only: k ? { says: `lists with a place in ${region()}`, clear: () => state.set({ county: "" }) } : null }); }
}
try {
  const rows = await q("lists"); await Promise.all([400, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`)));
  all = read(rows); for (const l of all) groups.set(l.system, [...(groups.get(l.system) ?? []), l]);
  const run = []; for (let m = "2026-12"; m <= LAST.slice(0, 7); m = next(m)) run.push(m); months = run;
  mend(state, (v) => ({ sort: columns.some((c) => [`${c.id}.up`, `${c.id}.down`].includes(v.sort)) ? v.sort : START.sort, by: /^\d{4}-\d\d-\d\d$/.test(v.by) && !Number.isNaN(Date.parse(v.by)) && add(v.by, 0) === v.by ? (v.by < NOW ? NOW : v.by > LAST ? LAST : v.by) : NOW, a: groups.has(v.a) ? v.a : START.a, b: groups.has(v.b) && v.b !== v.a ? v.b : v.a === START.b ? START.a : START.b, county: COUNTIES[v.county] ? v.county : "", open: all.some((l) => (l.due ?? "none") === v.open && (!COUNTIES[v.county] || l.counties.includes(v.county))) ? v.open : "", item: all.some((l) => l.id === v.item && (!v.county || l.counties.includes(v.county))) ? v.item : "" }));
  table.set({ rows: all, sort: state.value.sort.split(".") }); svg.classList.add("is-still"); state.subscribe(render); render();
  table.onopen = (is) => { if (!stepping) { state.set({ list: is }); reveal(); } };
  let was = [0, 0]; const fit = () => { const now = [main.clientWidth, innerHeight]; if (now.join() === was.join()) return; was = now; gather(); figures(); draw(); }; addEventListener("resize", fit); new ResizeObserver(fit).observe(main); fit(); requestAnimationFrame(() => requestAnimationFrame(() => svg.classList.remove("is-still"))); ready(); reveal(true);
} catch (e) { fail(e); }
