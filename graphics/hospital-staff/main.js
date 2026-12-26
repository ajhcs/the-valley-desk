import { graphicPath } from "../shared/edition.js";
import { q, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as typing, link, links, mend } from "../shared/corner.js";
import { list as listOf, download, answer, say, who, gap, figure } from "../shared/evidence.js";
import { find, rollup, above, short, matches } from "../shared/names.js";
import { returns, read, connect, alike, systemName } from "./people.js";
import { wide, tall, all, month, inOrder } from "./layout.js";

const $ = (x) => document.querySelector(x), page = $("#page"), stage = $("#stage"), FIRST = "231352174", LATEST = "2025";
const state = createState({ filer: FIRST, year: LATEST, view: "one", who: "", show: "all", list: false });
const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], ABB = MON.map((x) => x.slice(0, 3));
const inWords = (d, brief) => { const [y, m, x] = d.split("-").map(Number), n = (brief ? ABB : MON)[m - 1]; return x ? `${n} ${x}, ${y}` : `${n} ${y}`; }, ofMonth = (k, brief) => `${(brief ? ABB : MON)[k % 12]} ${Math.floor(k / 12)}`;
const plural = (n, a, b = `${a}s`) => `${n} ${n === 1 ? a : b}`, BLUE = "var(--viz-1)", RUST = "var(--viz-2)", UNDATED = gap("unreported", "no date given");
const SHOW = [["all", "Everyone listed", () => true], ["board", "Board members", (p) => p.board], ["staff", "Not on the board", (p) => !p.board]];
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let filed, orgs, order, people, events, sources, table, acts, now, line, pointed = null; // filed: every return, by filer and year; orgs: the returns of the chosen year, by filer; order: those of hospitals, which may stand side by side

const WITHOUT = "without a date"; // finds those on the return itself; the ones no longer listed have no date either

/* ---------- the years ---------- */
const joined = new Set(); let loaded = "";
/** Reads the dates of one year's returns, once, beside the returns of the years before and after. */
function joinYear(y) { if (joined.has(y)) return; joined.add(y); const at = (d) => (ein) => filed.get(`${ein}|${+y + d}`)?.rows2 ?? null; connect([...filed.values()].filter((o) => o.year === y).flatMap((o) => o.rows2), at(-1), at(1)); }
function loadYear(y) {
  if (loaded === y) return; loaded = y; joinYear(String(+y - 1)); joinYear(y); orgs = new Map([...filed.values()].filter((o) => o.year === y).map((o) => [o.ein, o])); people = [...orgs.values()].flatMap((o) => o.rows2); events = people.flatMap((p) => p.events); pointed = null;
  const its = (o) => events.filter((e) => e.ein === o.ein); order = [...orgs.values()].filter((o) => o.own).sort((a, b) => peak(its(b), "in").n - peak(its(a), "in").n || !!b.owner - !!a.owner || its(b).length - its(a).length || a.name.localeCompare(b.name));
}

/* ---------- letters ---------- */
const pen = document.createElement("canvas").getContext("2d"), widths = new Map();
const wideOf = (t, px, w) => { const k = `${px}${w}${t}`; if (!widths.has(k)) { pen.font = `${w} ${px}px "IBM Plex Sans"`; widths.set(k, pen.measureText(t).width * 1.012); } return widths.get(k); };
function wrap(t, px, w, room) { const out = []; let row = ""; for (const x of t.split(" ").flatMap((x) => (wideOf(x, px, w) > room ? x.split(/(?<=\w-)(?=\w)/) : x))) { const next = row ? `${row}${row.endsWith("-") ? "" : " "}${x}` : x; if (row && wideOf(next, px, w) > room) { out.push(row); row = x; } else row = next; } out.push(row); return out; }

/* ---------- the subject ---------- */
const org = () => orgs.get(state.value.filer) ?? filed.get(`${state.value.filer}|${nearYear(state.value.filer, state.value.year)}`), seen = (p) => SHOW.find((x) => x[0] === state.value.show)[2](p);
const eventsOf = (ein) => events.filter((e) => e.ein === ein && seen(e.p)).sort(inOrder), chosen = () => (state.value.who ? events.find((e) => e.id === state.value.who) ?? null : null);
const count = (l, k) => new Set(l.filter((e) => e.kind === k).map((e) => e.p.id)).size;
/** The month in which most people took up (or gave up) a role: { k, n }. */
function peak(l, kind) { const by = new Map(); for (const e of l) if (e.kind === kind) by.set(month(e.date), (by.get(month(e.date)) ?? 0) + 1); return [...by].map(([k, n]) => ({ k, n })).sort((a, b) => b.n - a.n || a.k - b.k)[0] ?? { k: 0, n: 0 }; }
const sameRole = (e) => (e.office && !/^Board member/.test(e.office) ? events.filter((x) => x.ein === e.ein && x.office === e.office && x.kind !== e.kind && x.p !== e.p) : []);
const nearYear = (ein, y) => { const l = yearsOf(ein); return l.includes(y) ? y : l.sort((a, b) => Math.abs(a - y) - Math.abs(b - y) || b - a)[0]; };
const lastYear = (o) => filed.get(`${o.ein}|${+o.year - 1}`), yearsOf = (ein) => [...filed.values()].filter((o) => o.ein === ein).map((o) => o.year).sort();
/** What a heading says of people of one kind who passed in one month. */
function headingOf(e, n, group = [e]) {
  const its = orgs.get(e.ein); if (e.how === "paid") return `${n} already paid here in ${e.p.payyear}`; if (e.how === "role") return e.kind === "in" ? `${n} already held another role here` : `${n} kept another role here`;
  if (e.how === "last") return `${n} already on its ${+its.year - 1} return`; if (e.how === "none") return n === "" ? "on none of the other returns" : `${n} on none of the ${orgs.size - 1} other returns`; return `${n} same name on ${group.every((x) => x.p.others.some((q) => orgs.get(q.ein).system === its.system)) ? systemName(its.system) : "other"} returns`.replace(/^\d+ same/, (x) => x.replace(" ", " with the "));
}
function heads(room) {
  return (sides) => { const out = new Map(); for (const l of [sides.up, sides.down]) { const by = new Map(); for (const e of l) { const k = `${month(e.date)}${e.kind}`; by.set(k, [...(by.get(k) ?? []), e]); }
    for (const g of by.values()) for (const how of ["else", "none", "last", "paid", "role"]) { const some = g.filter((e) => e.how === how); if (!some.length || (g.length < 4 && how !== "paid" && how !== "role" && how !== "last")) continue; const t = headingOf(some[0], some.length, some), rows = room ? wrap(t, 13, 600, room) : [t]; out.set((room || l === sides.up ? some[0] : some.at(-1)).id, { t, rows, w: wideOf(t, 13, 600), h: rows.length * 17 + 14, kind: some[0].kind, how }); } } return out; };
}

/* ---------- marks ---------- */
/** A person: a head over shoulders, standing on the middle of the row. */
const person = (cls) => [s("path", { class: `shoulders ${cls}`, d: "M-6.4 7.6V5.4A5.6 5 0 0 1 -.8 .4H.8A5.6 5 0 0 1 6.4 5.4V7.6Z" }), s("circle", { class: `crown ${cls}`, cx: 0, cy: -4.2, r: 3.5 })];
const chip = (cls) => s("svg", { class: "pal", width: 16, height: 18, viewBox: "-8 -9 16 18", "aria-hidden": "true" }, person(cls));

/* ---------- drawing ---------- */
const glow = s("rect", { id: "glow" }), svg = s("svg", { id: "plan", role: "group" }), under = s("g"), walls = s("g"), titled = s("g", { id: "heads" }), marks = s("g", { id: "people" }), rowsG = s("g", { id: "rows" }), aside = s("g", { id: "aside" }); svg.append(glow, under, walls, rowsG, titled, marks, aside); stage.append(svg);
const nodes = { all: new Map(), has: (id) => nodes.all.has(id), get: (id) => nodes.all.get(id) ?? make(events.find((e) => e.id === id)), [Symbol.iterator]: () => nodes.all[Symbol.iterator](), values: () => nodes.all.values() }, wallNodes = new Map(), at = new Map(), wallAt = new Map();
function make(e) {
  const o = orgs.get(e.ein), path = s("path", { class: "way" }), body = s("g", { class: "body" }, person("")), name = s("text", { class: "name" }), hit = s("rect", { class: "hit" });
  const g = s("g", { class: `event ${e.kind}`, "data-id": e.id, "data-event": e.kind, "data-how": e.how, role: "button", style: "display:none", tabindex: "-1", "aria-label": `${e.p.name}, ${e.role}, ${e.kind === "in" ? "from" : "until"} ${inWords(e.date)}, ${o.name}. ${headingOf(e, "").trim()}` }, hit, path, body, name);
  g.addEventListener("click", () => pick(e.id === state.value.who ? "" : e.id)); g.addEventListener("pointerenter", (x) => { if (x.pointerType === "mouse") point(e.id); }); g.addEventListener("pointerleave", () => point(null)); g.addEventListener("focus", () => { if (g.matches(":focus-visible")) point(e.id); }); g.addEventListener("blur", () => point(null));
  g.addEventListener("keydown", (k) => { const dir = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[k.key]; if (k.key === "Enter" || k.key === " ") { k.preventDefault(); pick(e.id === state.value.who ? "" : e.id); } else if (dir) { k.preventDefault(); const l = eventsOf(state.value.filer), i = l.indexOf(e); nodes.get(l[(i + dir + l.length) % l.length].id).g.focus(); } });
  marks.append(g); const n = { g, path, body, name, hit, e }; nodes.all.set(e.id, n); return n;
}
function point(id) { if (now?.dir === "all") return; pointed = id; paintLit(); table?.point(id && rowOf(id)); }
const pick = (id) => { state.set({ who: id }); };
function paintLit() { const c = chosen(), pair = c ? sameRole(c).map((e) => e.id) : []; for (const [id, n] of nodes) { n.g.classList.toggle("is-on", id === state.value.who); n.g.classList.toggle("is-pair", pair.includes(id)); n.g.classList.toggle("is-at", id === pointed); n.g.setAttribute("aria-pressed", String(id === state.value.who)); } glow.style.display = "none"; const b = pointed && now?.dir !== "all" && now?.pos.get(pointed)?.box; if (b) { glow.style.display = ""; for (const [k, v] of Object.entries({ x: b[0], y: b[1], width: Math.max(1, b[2]), height: b[3] })) glow.setAttribute(k, f1(v)); } svg.classList.toggle("has-on", !!c && now?.dir !== "all"); }

const f1 = (v) => v.toFixed(1), mix = (a, b, t) => a + (b - a) * t;
function drawEvent(n, v) {
  const p = v.pts, bent = v.bent; n.g.style.opacity = v.o; n.path.setAttribute("d", bent > .5 ? `M${f1(p[0])} ${f1(p[1])}L${f1(p[2])} ${f1(p[3])}C${f1(p[2] + (p[4] - p[2]) * .6)} ${f1(p[3])} ${f1(p[2] + (p[4] - p[2]) * .4)} ${f1(p[5])} ${f1(p[4])} ${f1(p[5])}L${f1(p[6])} ${f1(p[7])}` : `M${f1(p[0])} ${f1(p[1])}L${f1(p[2])} ${f1(p[3])}L${f1(p[4])} ${f1(p[5])}L${f1(p[6])} ${f1(p[7])}`);
  n.path.style.strokeWidth = v.width; n.body.setAttribute("transform", `translate(${f1(v.mark[0])} ${f1(v.mark[1])}) scale(${v.scale.toFixed(3)})`);
  n.name.setAttribute("transform", `translate(${f1(v.label[0])} ${f1(v.label[1])})`); n.name.style.opacity = v.show;
}
const blend = (a, b, t) => ({ pts: a.pts.map((x, i) => mix(x, b.pts[i], t)), mark: a.mark.map((x, i) => mix(x, b.mark[i], t)), label: a.label.map((x, i) => mix(x, b.label[i], t)), scale: mix(a.scale, b.scale, t), show: b.show ? Math.max(a.show * (1 - t), (t - .45) / .55) : a.show * Math.max(0, 1 - t * 3), o: mix(a.o, b.o, t), width: mix(a.width, b.width, t), bent: b.bent });

/** The wall between its openings. The part after the new owner's day is solid. */
function drawWall(ein, w, o) {
  let n = wallNodes.get(ein); if (!n) { n = { g: s("g", { class: "wall", "data-wall": ein }), old: s("path", { class: "old" }), new: s("path", { class: "new" }), later: s("path", { class: "later" }), ticks: s("path", { class: "ticks" }), rule: s("path", { class: "rule" }), marks: s("path", { class: "brackets" }), names: s("g", { class: "months" }) }; n.g.append(n.old, n.new, n.later, n.ticks, n.rule, n.marks, n.names); walls.append(n.g); wallNodes.set(ein, n); }
  n.g.style.opacity = o; n.g.style.display = o < .01 ? "none" : ""; if (o < .01) return; const v = w.v, start = v ? w.y : w.x, len = (k) => start + (k - w.a) * w.sl, across = v ? w.x : w.y, parts = { old: "", new: "", later: "" };
  const at = (p, r) => (v ? `${f1(r)} ${f1(p)}` : `${f1(p)} ${f1(r)}`), rect = (p, r) => `M${at(p, across)}L${at(r, across)}L${at(r, across + w.th)}L${at(p, across + w.th)}Z`;
  const least = (k) => (k === "old" ? 4 : .5), slit = w.holes.map(([p, r]) => [len(p), len(r)]), cut = (p, r, k) => { let c = p; for (const [x, y] of slit) { if (y <= c || x >= r) continue; if (x > c + least(k)) parts[k] += rect(c, x); c = Math.max(c, y); } if (r > c + least(k)) parts[k] += rect(c, r); };
  const [f, g] = w.fy, c = w.change; if (c !== null && c > f && c < g) { cut(len(f), len(c), "old"); cut(len(c), len(g), "new"); } else cut(len(f), len(g), "old"); if (c !== null && c >= g) cut(len(c), len(w.b), "later");
  for (const k of ["old", "new", "later"]) n[k].setAttribute("d", parts[k]); n.g.style.setProperty("--thin", w.th < 12 ? "1.1px" : "1.5px"); n.names.style.opacity = n.rule.style.opacity = n.ticks.style.opacity = n.marks.style.opacity = w.name;
  if (w.name > .02) {
    const need = []; for (let k = f; k < g; k++) need.push(k); if (c !== null && c >= g) for (let k = c; k < w.b; k++) need.push(k); const own = need.length; need.push(...(w.lone ?? []));
    n.ticks.setAttribute("d", need.slice(1, own).filter((k) => k !== c && !slit.some(([p, r]) => p < len(k) + 1 && r > len(k) - 1)).map((k) => `M${at(len(k), across)}L${at(len(k), across + w.th)}`).join(""));
    /* across the page the months stand on a line of their own under the wall, so that nobody who passes through it can take a name away */
    n.rule.setAttribute("d", v ? "" : [...new Set(need.slice(0, own).flatMap((k) => [k, k + 1]))].filter((k) => !w.brackets.some((x) => !x.up && (x.k === k || x.k + 1 === k)) && !slit.some(([p, r]) => p < len(k) + 2 && r > len(k) - 2)).map((k) => `M${at(len(k), across + w.th + 5)}L${at(len(k), across + w.th + 11)}`).join(""));
    /* a month without a day: a bracket over the whole month, which all its people pass through */
    n.marks.setAttribute("d", w.brackets.map(({ k, up }) => { const far = v ? up : !up, e = far ? across + w.th : across, d = far ? 1 : -1, p = len(k) + 1.5, q = len(k + 1) - 1.5; return `M${at(p, e + d * 5)}L${at(p, e + d * 10)}L${at(q, e + d * 10)}L${at(q, e + d * 5)}`; }).join(""));
    if (n.names.childNodes.length !== need.length) n.names.replaceChildren(...need.map(() => s("text")));
    need.forEach((k, i) => { const t = n.names.childNodes[i], lone = i >= own, short = !v && w.sl < 32, spot = w.names.get(k), long = spot ? spot.long : !short, dx = spot ? spot.dx : v ? 15 : short ? 3.5 : 5, word = lone ? (Math.floor(k / 12) === Math.floor(f / 12) ? ABB[k % 12] : ofMonth(k, true)) : long ? ABB[k % 12] : ABB[k % 12][0]; if (t.textContent !== word) t.textContent = word; t.setAttribute("class", v && c !== null && k >= c && !lone ? (k >= g ? "on-later" : "on-new") : "");
      if (v) { t.setAttribute("x", f1(w.x + w.th / 2)); t.setAttribute("y", f1(len(k) + (lone ? 15 : dx))); t.setAttribute("text-anchor", "middle"); } else { t.setAttribute("x", f1(len(k) + (lone ? Math.min(...w.holes.map(([p]) => (p - k) * w.sl).filter((x) => x > -4 && x < w.sl), w.lead) - 5 : dx))); t.setAttribute("y", f1(w.y + w.th + 25)); t.setAttribute("text-anchor", lone ? "end" : "start"); } });
  }
}

let frame = 0, started = false;
function lay(L, animate) {
  cancelAnimationFrame(frame); const was = now; now = L; const single = L.dir !== "all", goal = new Map(), wallGoal = new Map();
  svg.setAttribute("width", stage.clientWidth); svg.setAttribute("height", Math.round(L.height)); stage.style.height = `${Math.round(L.height)}px`;
  if (single) wallGoal.set(state.value.filer, L.wall); else for (const r of L.rows) wallGoal.set(r.ein, r.wall);
  for (const [k, w] of wallGoal) wallGoal.set(k, { ...w, lone: w.name ? [...new Set(eventsOf(k).map((e) => month(e.date)).filter((m) => m < w.fy[0] || m >= w.fy[1]))] : [], v: L.dir === "v" });
  for (const [id, p] of L.pos) goal.set(id, { pts: p.pts, mark: p.mark, label: p.label, scale: p.scale, show: p.show, o: 1, width: p.width, bent: +(L.dir === "v") });
  /* names and places that do not move are set at once */
  for (const id of L.pos.keys()) nodes.get(id);
  for (const n of nodes.values()) { const p = L.pos.get(n.e.id); n.g.setAttribute("tabindex", p && single ? "0" : "-1"); n.g.style.pointerEvents = p && single ? "" : "none"; if (p && single) { nameIn(n, p, L); const [x, y, w, d] = p.box; for (const [k, v] of Object.entries({ x, y, width: Math.max(1, w), height: d })) n.hit.setAttribute(k, f1(v)); } }
  if (single) for (const e of eventsOf(state.value.filer)) marks.append(nodes.get(e.id).g);
  const from = new Map(), sameWay = was && (was.dir === "v") === (L.dir === "v");
  for (const [id, g] of goal) { const a = at.get(id); from.set(id, a && a.o > .05 && sameWay ? { ...a } : bud(g, L)); }
  for (const [id, a] of at) if (!goal.has(id)) { goal.set(id, { ...a, o: 0, show: 0 }); from.set(id, { ...a }); }
  const wallFrom = new Map(), swap = single && was && was.dir === L.dir && !wallAt.has(state.value.filer) && [...wallAt].find(([, a]) => a.o > .3);
  if (swap) { drawWall(swap[0], swap[1].w, 0); wallAt.clear(); wallAt.set(state.value.filer, { w: { ...wallGoal.get(state.value.filer), x: swap[1].w.x, y: swap[1].w.y, sl: swap[1].w.sl, th: swap[1].w.th }, o: 1 }); } // one time bar, which moves; the old people are gone before the new ones come
  for (const [k, g] of wallGoal) { const a = wallAt.get(k); wallFrom.set(k, a && a.o > .05 && sameWay && a.w.v === g.v ? a : { w: g, o: was ? 0 : 1 }); } for (const [k, a] of wallAt) if (!wallGoal.has(k)) { wallGoal.set(k, null); wallFrom.set(k, a); }
  const paint = (t, k = t) => {
    for (const [id, g] of goal) { const a = from.get(id), gone = g.o === 0, fresh = a.o < .05 && !gone, late = fresh ? Math.max(0, (t - .55) / .45) : t, v = t >= 1 ? g : gone ? { ...a, o: a.o * Math.max(0, 1 - k * 5), show: a.show * Math.max(0, 1 - k * 7) } : blend(a, g, late), n = nodes.get(id); drawEvent(n, v); n.g.style.display = v.o < .01 ? "none" : ""; if (t >= 1 && gone) at.delete(id); else at.set(id, v); }
    for (const [id, g] of wallGoal) { const a = wallFrom.get(id), end = g ?? a.w, e = { ...end }; for (const p of ["x", "y", "sl", "th", "name", "a"]) e[p] = mix(a.w[p], end[p], t); const o = mix(a.o, g ? 1 : 0, t); drawWall(id, e, o); if (t >= 1 && !g) wallAt.delete(id); else wallAt.set(id, { w: e, o }); }
    for (const n of [titled, aside, rowsG]) n.style.opacity = Math.max(0, (t - .7) / .3);
  };
  aroundIt(L); paintLit();
  if (!animate || still()) { paint(1); return; }
  const span = started ? 620 : 850, t0 = performance.now(); started = true; const step = (t) => { const k = Math.min(1, Math.max(0, (t - t0) / span)); paint(k >= 1 ? 1 : 1 - (1 - k) ** 3, k); if (k < 1) frame = requestAnimationFrame(step); }; paint(0); frame = requestAnimationFrame(step);
}
/** Someone new on the page starts at the wall and walks out from it. */
const bud = (g, L) => { const p = g.pts, x = p[2], y = p[3]; return { ...g, pts: [p[0], p[1], x, y, x, y, x, y], mark: [x, y], label: L.dir === "v" ? [x, y] : [x + 14, y], scale: g.scale * .4, show: 0, o: 0 }; };
function nameIn(n, p, L) {
  const e = n.e, name = s("tspan", { class: "who" }, e.p.brief); n.name.setAttribute("text-anchor", p.end ? "end" : "start");
  if (L.dir === "h") return n.name.replaceChildren(name, e.day ? s("tspan", { class: "day", dx: "9" }, inWords(e.date, true).split(",")[0]) : "", s("tspan", { class: "role", dx: "9" }, e.role)), name.setAttribute("dy", "5.4"), undefined;
  const lines = [...wrap(e.p.brief, 16, 600, p.end ? sideRoom().out : sideRoom().in).map((t) => ["who", t, 19]), ...wrap(sayRole(e), 13, 400, p.end ? sideRoom().out : sideRoom().in).map((t) => ["role", t, 16])]; n.name.replaceChildren(...lines.map(([c, t, d], i) => s("tspan", { class: c, x: 0, dy: i ? d : 5.4 }, t)));
}
const sayRole = (e) => (e.day ? `${inWords(e.date, true).split(",")[0]}, ${/^[A-Z][a-z]/.test(e.role) ? e.role.charAt(0).toLowerCase() + e.role.slice(1) : e.role}` : e.role);
const sideRoom = () => { const W = stage.clientWidth, x = Math.round(W * .44); return { in: W - (x + 32 + 42 + 13) - 10, out: x - 42 - 13 - 8 }; };

/* ---------- what stands beside the wall ---------- */
const parentOf = (o) => (o.owner ? { name: o.owner.name, says: `owner from ${inWords(o.owner.date, true)}` } : o.parent ? { name: o.parent, says: "parent organization" } : null);
const nbsp = (t) => t.replaceAll(" ", "\u00a0"), words = (x, y, cls, t, anchor = "start") => s("text", { x: f1(x), y: f1(y), class: cls, "text-anchor": anchor }, t);
function aroundIt(L) {
  titled.replaceChildren(...(L.titles ?? []).map((t) => s("text", { class: `head ${t.kind}`, "data-how": t.how, x: f1(t.x), y: f1(t.y + 4.6), "data-n": t.t }, L.dir === "v" ? t.rows.map((r, i) => s("tspan", { x: f1(t.x), dy: i ? 17 : -(t.rows.length - 1) * 17 }, r)) : t.t)));
  under.replaceChildren(); aside.replaceChildren(); rowsG.replaceChildren(); if (L.dir === "all") return allRows(L);
  const o = org(), w = L.wall, blank = blanks(), gone = offList(), end = (k) => (L.dir === "v" ? w.y : w.x) + (k - w.a) * w.sl, l = eventsOf(o.ein), parent = parentOf(o), near = Math.min(w.fy[0], ...l.map((e) => month(e.date)).filter((m) => m > w.fy[0] - 3)), y0 = Math.floor(w.fy[0] / 12), y1 = Math.floor((Math.max(w.b, w.fy[1]) - 1) / 12);
  if (L.dir === "h") {
    const mid = w.y + w.th / 2 + 4.6, right = end(Math.max(w.b, w.fy[1])) + 9; if (near >= w.fy[0] || y1 > y0) aside.append(words(end(near) - (near < w.fy[0] && w.sl < 58 ? 22 : 9), mid, "edge", String(y0), "end")); if (y1 > y0 || near < w.fy[0]) aside.append(words(right, mid, "edge", String(y1)));
    aside.append(words(L.m, w.y - 9, "side", "Listed role here"), words(L.m, w.y + w.th + 51.4, "side", "No listed role here"));
    if (parent) aside.append(s("g", { class: "owner" }, words(right, w.y - 23, "big", parent.name), words(right, w.y - 6, "edge", parent.says)));
    if (blank.length || gone.length) { const b = L.block, few = blank.filter((p) => p.was === false).length, rows = Math.ceil(blank.length / b.cols), g0 = Math.ceil(gone.length / b.cols), below = gone.length ? 24 + g0 * b.tall : 0, top = b.y - below - (few ? 18 : 0) - rows * b.tall;
      const crowd = (n, y, cls) => Array.from({ length: n }, (_, i) => s("g", { transform: `translate(${f1(b.x + 5 + (i % b.cols) * b.step)} ${f1(y + Math.floor(i / b.cols) * b.tall)}) scale(.7)` }, person(cls(i)))), part = (id, label, find, y, high, ...its) => { const g = s("g", { id, class: "part", role: "button", tabindex: "0", "aria-label": `${label}. Open the list` }, s("rect", { class: "hit", x: b.x - 6, y, width: Math.max(166, b.cols * b.step + 12), height: high }), ...its); press(g, () => openPart(find)); aside.append(g); };
      if (blank.length) part("undated", unsaid(blank.length, l).join(", "), WITHOUT, top - 46, rows * b.tall + 48, unsaid(blank.length, l).map((t, i) => words(b.x, top - 27 + i * 17, i ? "edge" : "big", t)), crowd(blank.length, top + 6, (i) => (i < blank.length - few ? "open" : "open fresh")));
      if (few) part("fresh", isNew(few, o), "Newly listed", top + rows * b.tall - 1, 19, words(b.x, top + rows * b.tall + 13, "tag in", isNew(few, o)));
      if (gone.length) part("gone", isGone(gone.length, o), "No longer listed", b.y - below + 2, below, words(b.x, b.y - below + 17, "tag out", isGone(gone.length, o)), crowd(gone.length, b.y - g0 * b.tall + 5, () => "open lost")); }
  } else {
    const x = w.x + w.th, r = sideRoom(), over = (px, t, room, anchor) => wrap(t, 13, 600, room).forEach((q, i, all) => aside.append(words(px, w.y - 24 - (all.length - 1 - i) * 17 - 16, "side", q, anchor))); over(x + 55, "Listed role here", r.in); over(w.x - 55, "No listed role here", r.out, "end"); const early = l.some((e) => month(e.date) < w.fy[0]); if (!early) aside.append(words(w.x + w.th / 2, w.y - 10, "edge", String(y0), "middle"));
    const low = Math.max(end(w.b), ...l.filter((e) => !e.up).map((e) => { const b = L.pos.get(e.id).box; return b[1] + b[3]; })), crowded = l.some((e) => { const b = !e.up && L.pos.get(e.id).box; return b && b[1] < end(w.b) + 26 && b[1] + b[3] > end(w.b) + 2; }), y = crowded ? low + 4 : end(w.b) + 24;
    if (y1 > y0 || early) aside.append(words(w.x + w.th / 2, end(w.b) + 18, "edge", String(y1), "middle")); if (parent) aside.append(s("g", { class: "owner" }, words(x, y + 22, "big", wideOf(parent.name, 16, 600) > x - 12 ? systemShort(o.owner ?? { name: short(o.parentId) }) : parent.name, "end"), words(x, y + 39, "edge", parent.says, "end")));
  }
}
/** The people the return gives no date for. They may have changed too. */
const unsaid = (n, l) => [`${n}${l.length ? " more" : ""} ${n === 1 ? "person" : "people"}`, "no date given"];
const press = (g, run) => { g.addEventListener("click", run); g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); run(); } }); };
/** Those the filer's return of the year before does not have stand last. */
const blanks = () => org().rows2.filter((p) => !p.events.length && seen(p)).sort((a, b) => (a.was === false) - (b.was === false));
/** On the filer's return of the year before, with no last day there, and not on this one. */
const offList = () => (lastYear(org())?.rows2 ?? []).filter((p) => p.stays === false && seen(p) && !p.events.some((e) => e.kind === "out"));
const isNew = (n, o) => `${n} not on the ${+o.year - 1} return`, isGone = (n, o) => `${n} undated, on the ${+o.year - 1} return only`;
function openPart(search) { if (!table.isOpen) table.open(acts.list); table.set({ sort: ["role", "up"], search }); /* nobody here has a date, so the role stands beside the name */ announce(table.says); }
function allRows(L) {
  L.most = Math.max(...order.map((o) => peak(eventsOf(o.ein), "in").n)); const { a, b, x0, sl, y } = L.months; for (let k = a; k <= b; k++) if (k % 12 === 0 || k % 12 === 6) { const x = x0 + (k - a) * sl; under.append(s("line", { class: "grid", x1: f1(x), x2: f1(x), y1: f1(y + 4), y2: f1(L.foot) })); if (!L.phone) aside.append(words(x, y - 2, "edge", ofMonth(k, true), "middle")); else if ((k === a || k % 12 === 0) && x + 58 < stage.clientWidth) aside.append(words(x + (k === a ? 0 : -1), y - 2, "edge", k === a ? ofMonth(k, true) : `Jan ${Math.floor(k / 12)}`, "start")); }
  if (!L.phone) { const r = L.rows[0].right; aside.append(words(L.m, y - 2, "edge", L.rows[0].named > 200 ? "Most arrivals in a month first" : ""), words(r - 82, y - 2, "tally in", "came", "end"), words(r, y - 2, "tally out", "left", "end")); }
  for (const r of L.rows) { const o = orgs.get(r.ein), l = eventsOf(r.ein), c = count(l, "in"), g0 = count(l, "out"), out = month(o.fy0) - 1, off = l.filter((e) => month(e.date) < out), on = r.ein === state.value.filer, mid = r.wall.y + r.wall.th / 2 + 5, end = r.wall.x + (r.wall.b - r.wall.a) * r.wall.sl;
    const g = s("g", { class: `org${on ? " is-on" : ""}`, "data-org": r.ein, role: "button", tabindex: "0", "aria-label": `${o.name}: ${tallied(c, g0)}${o.owner ? `, new owner ${o.owner.name} from ${inWords(o.owner.date)}` : ""}` }, s("rect", { class: "hit", x: f1(r.m - 8), y: f1(r.y), width: f1(r.right - r.m + 16), height: f1(r.h) }));
    if (L.phone) g.append(words(r.m, r.y + 19, "name", o.short), s("text", { x: f1(r.right), y: f1(r.y + 19), "text-anchor": "end", class: "tally" }, c ? s("tspan", { class: "in" }, `${c} came`) : null, g0 ? s("tspan", { class: "out", dx: c ? 10 : 0 }, `${g0} left`) : null, c || g0 ? null : s("tspan", { class: "none" }, "none dated")));
    else g.append(words(r.m, mid, "name", o.short), c ? words(r.right - 82, mid, "tally in", String(c), "end") : words(r.right - 82, mid, "none", "none dated", "end"), g0 ? words(r.right, mid, "tally out", String(g0), "end") : words(r.right, mid, "none", "none dated", "end"), ...(o.owner ? [words(end + 9, mid - 8, "new-owner", systemShort(o.owner)), words(end + 9, mid + 7, "new-owner", `from ${inWords(o.owner.date, true)}`)] : []));
    const top = peak(l, "in"); if (top.n > 1 && (top.n > 3 || top.n === L.most)) { // beside its marks, over the bar, where nobody else stands
      const says = `${top.n} in ${ABB[top.k % 12]}`, w = wideOf(says, 13, 600), at0 = (e) => L.pos.get(e.id).pts[0], its = l.filter((e) => e.kind === "in" && month(e.date) === top.k).map(at0), rest = l.filter((e) => e.up).map(at0).filter((x) => !its.includes(x)), clear = (x) => x > r.m + r.named && x + w < (o.owner ? end : r.right) && !rest.some((p) => p > x - 5 && p < x + w + 5);
      const x = [Math.max(...its) + 5, Math.min(...its) - 5 - w].find(clear); if (x !== undefined) g.append(words(x, r.wall.y - 4, "crowd", says)); }
    if (off.length) { const says = ofMonth(month(off.at(-1).date), true), w = wideOf(says, 13, 600), at0 = off.map((e) => L.pos.get(e.id).pts[0]), right = Math.max(...at0) + 7, left = Math.min(...at0) - 7, bar = r.wall.x + (month(o.fy0) - r.wall.a) * r.wall.sl - 6; if (right + w < bar) g.append(words(right, mid, "off", says)); else if (left - w > r.m + (L.phone ? 0 : r.named)) g.append(words(left, mid, "off", says, "end")); }
    press(g, () => state.set({ filer: r.ein, view: "one", who: "" })); rowsG.append(g); }
  if (L.tail.length) { rowsG.append(words(L.m, L.foot + 30, "side", "None dated")); for (const t of L.tail) { const o = orgs.get(t.ein), g = s("g", { class: `org${t.ein === state.value.filer ? " is-on" : ""}`, "data-org": t.ein, role: "button", tabindex: "0", "aria-label": `${o.name}: none dated` }, s("rect", { class: "hit", x: f1(t.x - 6), y: f1(L.foot + t.y - 20), width: f1(t.w + 12), height: 28 }), words(t.x, L.foot + t.y, "name", o.short)); press(g, () => state.set({ filer: t.ein, view: "one", who: "" })); rowsG.append(g); } }
}
/** Hospitals whose return dates nobody have no wall to compare: their names stand under the others. */
function tailOf(list, W, m) { let x = m, y = 54; const out = []; for (const o of list) { const w = wideOf(o.short, 16, 600); if (x > m && x + w > W - m) { x = m; y += 32; } out.push({ ein: o.ein, x, y, w }); x += w + 26; } return out; }
/** In words, so that nobody dated never reads as nobody. */
const tallied = (c, g) => (c || g ? `${c ? `${c} came` : "none dated as coming"}, ${g ? `${g} left` : "none dated as leaving"}` : "none dated");
const systemShort = (o) => (o.system === "st-lukes" ? "St. Luke’s" : o.name);

/* ---------- words ---------- */
function headline() {
  const every = state.value.view === "all", o = org(), b = h("button", { type: "button", class: "k-word", id: "filer", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `Hospital: ${every ? "all" : o.name}. Change` }, every ? `${order.length} hospital organizations` : o.name);
  b.onclick = () => { const el = chooser(); openSheet(b, el, { keys: false, focus: matchMedia("(pointer: fine)").matches ? el.querySelector("input") : undefined }); }; $("#title").replaceChildren(h("span", {}, "Who ", h("b", { class: "in" }, "came"), " into and ", h("b", { class: "out" }, "left"), " roles at"), " ", b); document.title = `Who came and who left: ${every ? "every hospital" : o.name}`;
}
function chooser() {
  const box = h("div", { role: "group", "aria-label": "Hospitals" }), f = typing({ placeholder: "Find a hospital", "aria-label": "Find a hospital" }), pickOne = (ein) => { const y = nearYear(ein, state.value.year); closeSheet(true); state.set({ filer: ein, year: y, view: "one", who: "" }); };
  const row = (o, by) => { const here = o.year === state.value.year, l = here ? eventsOf(o.ein) : [], note = by || (here ? (o.owner ? `${o.owner.name} from ${inWords(o.owner.date, true)}` : "") : `last return ${o.year}`); return h("button", { type: "button", class: "k-row pick", "data-org": o.ein, "aria-pressed": String(state.value.view === "one" && o.ein === state.value.filer), onclick: () => pickOne(o.ein) }, h("span", {}, o.name, note ? h("small", {}, note) : null), ...(l.length ? [h("span", { class: "in" }, count(l, "in") ? `${count(l, "in")} came` : ""), h("span", { class: "out" }, count(l, "out") ? `${count(l, "out")} left` : "")] : [h("span", { class: "undated" }, here ? "none dated" : "")])); };
  const newest = new Map(); for (const o of filed.values()) if (!newest.has(o.ein) || o.year > newest.get(o.ein).year) newest.set(o.ein, o); const every = [...newest.values()].map((o) => orgs.get(o.ein) ?? o), rest = every.filter((o) => !order.includes(o)).sort((a, b) => b.own - a.own || a.name.localeCompare(b.name)), mine = [...order, ...rest.filter((o) => o.own)], wider = rest.filter((o) => !o.own);
  const fill = () => { const t = f.input.value.trim(); if (!t) return box.replaceChildren(...mine.map((o) => row(o)), h("p", { class: "sort" }, "Parents and wider organizations"), ...wider.map((o) => row(o))); const found = matches(t, [...mine, ...wider].map((o) => o.ein)), byKin = (x) => x.by && wider.some((o) => o.ein === x.id), hits = [...found.filter((x) => !byKin(x)), ...found.filter(byKin)]; box.replaceChildren(...(hits.length ? hits.map((x) => row([...mine, ...wider].find((o) => o.ein === x.id), x.by)) : [h("p", { class: "none" }, "No hospital here matches that name")])); }; f.input.addEventListener("input", fill); fill();
  const el = h("div", { id: "hospitals", role: "dialog", "aria-label": "Choose a hospital" }, f.el, box); el.addEventListener("keydown", (e) => { if (e.target === f.input && e.key === "Enter") { e.preventDefault(); if (f.input.value.trim()) box.querySelector("button")?.click(); return; } if (e.target !== f.input && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) return f.input.focus(); const dir = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!dir) return; e.preventDefault(); const r = [...box.querySelectorAll("button")], i = r.indexOf(document.activeElement); (r[i + dir] ?? (dir < 0 ? f.input : r.at(-1)))?.focus(); }); return el;
}
/** The years this hospital's returns are here for, or every year, with how many each dates. */
function years() {
  const v = state.value, every = v.view === "all", b = h("button", { type: "button", class: "k-word", id: "year", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `Return year: ${every ? v.year : inWords(org().fy1)}. Change` }, every ? v.year : nbsp(inWords(org().fy1)));
  b.onclick = () => { const list = every ? [...new Set([...filed.values()].map((o) => o.year))].sort().reverse() : yearsOf(v.filer).reverse(); openSheet(b, h("div", { id: "years", role: "group", "aria-label": "Return years" }, list.map((y) => { const its = every ? [...filed.values()].filter((o) => o.year === y && o.own) : [filed.get(`${v.filer}|${y}`)]; joinYear(y); const n = (k) => its.reduce((t, o) => t + count(o.rows2.filter(seen).flatMap((p) => p.events), k), 0), c = n("in"), g = n("out");
    return h("button", { type: "button", class: "k-row pick", "data-year": y, "aria-pressed": String(y === v.year), onclick: () => { closeSheet(true); state.set({ year: y, who: "" }); } }, h("span", {}, every ? y : inWords(its[0].fy1), every ? h("small", {}, plural(its.length, "hospital organization")) : null), ...(every ? [] : c || g ? [h("span", { class: "in" }, c ? `${c} came` : ""), h("span", { class: "out" }, g ? `${g} left` : "")] : [h("span", { class: "undated" }, "none dated")])); }))); };
  return b;
}
const listed = (names) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
function answerFor() {
  const v = state.value, kind = v.show === "all" ? "" : v.show === "board" ? "Board members: " : "Not on the board: ";
  if (v.view === "all") {
    const tops = order.map((o) => ({ o, ...peak(eventsOf(o.ein), "in") })), n = Math.max(...tops.map((x) => x.n)), first = tops.filter((x) => x.n === n), has = first.filter((x) => x.o.owner), not = first.filter((x) => !x.o.owner), part = (x) => `${x.o.name}, ${ofMonth(x.k)}`, same = new Set(not.map((x) => x.k)).size === 1;
    return say`${kind}The most people dated as taking up a role in one month is ${who(String(n), BLUE)}: ${has.map((x) => `${part(x)}, the month ${x.o.owner.name} became owner`).join("; ")}${has.length && not.length ? "; " : ""}${not.length ? `${same ? `${listed(not.map((x) => x.o.name))}, ${ofMonth(not[0].k)}` : not.map(part).join("; ")}, with no new owner` : ""}.`;
  }
  const o = org(), l = eventsOf(o.ein), c = count(l, "in"), g = count(l, "out"), up = peak(l, "in"), p2 = peak(l, "out");
  const listedHere = plural(o.rows2.filter(seen).length, "person", "people"); if (!l.length) return say`${kind}None of the ${listedHere} on this return has a date.${o.owner && o.owner.at >= month(o.fy1) + 1 ? say` The return ends ${inWords(o.fy1)}, the day before ${words1(o.owner.name)} became owner.` : ""}`;
  const span = (kind1) => { const m = l.filter((e) => e.kind === kind1).map((e) => month(e.date)), p = Math.min(...m), q = Math.max(...m); return p === q ? say` in ${ofMonth(p)}` : say`, ${Math.floor(p / 12) === Math.floor(q / 12) ? MON[p % 12] : ofMonth(p)} to ${ofMonth(q)}`; };
  const roles = (n, kind1) => { const all = l.filter((e) => e.kind === kind1).length; return all > n ? `${all} roles` : "a role"; }, crowd = (top, n) => (top.n > 3 && top.n < n ? say`, ${top.n} of them in ${ofMonth(top.k)}` : "");
  const came = !c ? say`No one is dated as taking up a role.` : o.owner && o.owner.at === up.k ? say`${who(tied(up.n, "person", "people"), BLUE)} took up a role in ${ofMonth(up.k)}, the month ${o.owner.name} became owner${c > up.n ? say`, of ${c} in all` : ""}.` : say`${who(tied(c, "person", "people"), BLUE)} took up ${roles(c, "in")}${span("in")}${crowd(up, c)}.`;
  const left = !g ? say` No one is dated as giving up a role.` : say` ${who(c ? String(g) : plural(g, "person", "people"), RUST)} gave up ${roles(g, "out")}${span("out")}${crowd(p2, g)}.`;
  return say`${kind}${came}${left}`;
}
/** What is counted, whose, and when. */
function under1() { const o = org(); return state.value.view === "all" ? ["Delaware Valley, tax years ending in ", years()] : [`${plainly(o.org) === plainly(o.name) || o.org.split(" ").length > 5 ? "Roles dated on its" : o.org} tax return, ${inWords(o.fy0, true)} to `, years()]; }
const plainly = (t) => t.toLowerCase().replace(/[^a-z]+/g, " ").replace(/\b(the|inc)\b/g, "").trim();
/** How many took up a role and how many gave one up, and when. The people nobody dated stand beside the bar. */
function figures() {
  const v = state.value, l = eventsOf(v.filer); if (v.view === "all" || !l.length) return [];
  const those = (n) => (v.show === "all" ? (n === 1 ? "person" : "people") : v.show === "board" ? `board member${n === 1 ? "" : "s"}` : `${n === 1 ? "person" : "people"} not on the board`);
  return ["in", "out"].map((k) => { const mine = l.filter((e) => e.kind === k), n = count(l, k), did = k === "in" ? "took up" : "gave up", m = mine.map((e) => month(e.date)), a = Math.min(...m), b = Math.max(...m);
    return h("p", { class: `fig ${k}` }, h("b", {}, n ? String(n) : "none dated"), " ", h("span", {}, n ? `${k === "in" || !count(l, "in") ? `${those(n)} ` : ""}${did} ${mine.length > n ? `${mine.length} roles` : "a role"}` : `as ${k === "in" ? "taking" : "giving"} up a role`), " ", n ? h("span", { class: "when" }, a === b ? `${ofMonth(a)}${mine.every(e => !e.day) ? " · day unknown" : ""}` : `${Math.floor(a / 12) === Math.floor(b / 12) ? ABB[a % 12] : ofMonth(a, true)} to ${ofMonth(b, true)}`) : null); });
}
/** The sentence to cite. */
function cite() {
  const v = state.value, every = v.view === "all", o = org(), l = eventsOf(o.ein), c = chosen(), bare = every ? [] : blanks(), n = bare.length, few = bare.filter((p) => p.was === false).length, lost = every ? 0 : offList().length, ins = l.filter((e) => e.kind === "in"), how = every ? [] : ["else", "none", "last", "paid", "role"].map((k) => ins.filter((e) => e.how === k)).filter((x) => x.length).map((x) => headingOf(x[0], x.length, x).replace(/\bhere\b/g, "there"));
  const told = answerFor().text.replaceAll("\u00a0", " "), dates = every ? `Internal Revenue Service, Form 990, Part VII, one return for each of ${order.length} hospital organizations in the Delaware Valley, tax years ending in ${v.year}` : `Internal Revenue Service, Form 990, Part VII, return of ${o.org} for ${inWords(o.fy0)} to ${inWords(o.fy1)}`;
  const everyone = every ? order.map((x) => eventsOf(x.ein)) : [];
  return [every ? `${order.length} hospital organizations in the Delaware Valley.` : `${o.name}.`, told, every ? `In all, ${everyone.reduce((s, x) => s + count(x, "in"), 0)} came into a role and ${everyone.reduce((s, x) => s + count(x, "out"), 0)} left one, each hospital counted by itself.` : "", how.length ? `Of the ${plural(ins.length, "role")} taken up: ${listed(how)}.` : "", c && !every ? `${c.p.name}: ${c.role} ${c.kind === "in" ? "from" : "until"} ${inWords(c.date)}.` : "",
    !every && n && l.length ? `${n} more ${v.show === "board" ? (n === 1 ? "board member" : "board members") : n === 1 ? "person" : "people"} on the return ${n === 1 ? "has" : "have"} no date and may also have changed${few ? `; ${few === n ? (n === 1 ? "this one is" : "they are") : `${few} of them ${few === 1 ? "is" : "are"}`} not on its ${+o.year - 1} return` : ""}.` : every ? "People with no date are left out." : "", lost && l.length ? `${plural(lost, "person", "people")} on its ${+o.year - 1} return, with no last day given there, ${lost === 1 ? "is" : "are"} not on this one.` : "", "Dates are the ones the filer typed beside a name or title; they date a role, not a job.", o.owner && !every ? "New owner from Medicare’s hospital owner file, November 2026." : "", `${dates}, as of December 24, 2026.`].filter(Boolean).join(" ");
}
/** A long name may break across lines. */
const words1 = (t) => ({ nodes: [t], text: t });
const tied = (...a) => plural(...a).replace(" ", "\u00a0");
const usd = (v) => (v ? figure(v, "$") : "$0");
function cardFor(e) {
  const p = e.p, o = orgs.get(e.ein), pair = sameRole(e), rows = [];
  if (p.others.length) rows.push([`Also on`, h("div", {}, p.others.map((x) => h("p", {}, `${orgs.get(x.ein).name}: ${x.role}`)))]);
  if (e.how === "role") rows.push([e.kind === "in" ? "Before" : "After", "Another role here, with no date"]);
  const near = [e.kind === "in" ? lastYear(o) : filed.get(`${o.ein}|${+o.year + 1}`)].filter(Boolean)[0], then = near?.rows2.find((x) => alike(x, p)); if (near) rows.push([`${near.year} return`, then ? plainRole(then) : "Not listed"]);
  for (const x of pair) { const gapOf = e.kind === "in" ? month(e.date) - month(x.date) : month(x.date) - month(e.date); rows.push(["Same role", h("button", { type: "button", class: "ev-act", onclick: () => pick(x.id) }, x.p.brief), `${x.kind === "in" ? "from" : "until"} ${inWords(x.date)}`, gapOf > 1 ? `${plural(gapOf - 1, "full month")} between them` : gapOf < 0 ? "both listed for a time" : null]); }
  rows.push([`${p.payyear} pay`, `${usd(p.own)} from this hospital, ${usd(p.related)} from related organizations`], ["As filed", `${p.person}, ${p.title}`]);
  return [h("h2", {}, chip(e.kind), p.name), h("p", { class: "fact" }, `${e.role} ${e.kind === "in" ? "from" : "until"} ${inWords(e.date)}`), h("dl", {}, rows.map(([t, ...d]) => h("div", {}, h("dt", {}, t), h("dd", {}, d.filter(Boolean).map((x, i) => (i ? [x instanceof Node ? null : ", ", x] : x)))))), h("p", { class: "acts" }, h("button", { type: "button", class: "ev-act", "data-act": "record", onclick: () => { table.open(acts.list); table.choose(rowOf(e.id)); } }, "Record"), h("button", { type: "button", class: "ev-act", "data-act": "clear", onclick: () => pick("") }, "Show everyone"))];
}

/** The role of someone on another year's return, read when it is asked for. */
const plainRole = (p) => { joinYear(p.fy1.slice(0, 4)); return p.role; };

/* ---------- foot ---------- */
const threeWalls = () => s("svg", { width: 46, height: 26, viewBox: "0 0 46 26", "aria-hidden": "true" }, order.slice(0, 3).map((o, i) => { const l = eventsOf(o.ein), y = 5 + i * 8, R = [month(o.fy0), month(o.fy1) + 1]; return s("g", {}, s("path", { d: `M1 ${y}H45`, class: "mini" }), l.filter((e) => month(e.date) >= R[0] && month(e.date) < R[1]).map((e, j) => s("path", { class: e.kind, d: `M${f1(1 + (month(e.date) - R[0] + .3 + (j % 3) * .25) * 44 / 12)} ${y}v${e.up ? -4 : 4}` }))); }));
function footer() {
  const v = state.value, o = org(), every = v.view === "all", all0 = h("button", { type: "button", id: "all", onclick: () => state.set(every ? { view: "one", who: "", year: nearYear(v.filer, v.year) } : { view: "all", who: "" }) }, every ? s("svg", { width: 46, height: 26, viewBox: "0 0 46 26", "aria-hidden": "true" }, s("rect", { class: "mini-wall", x: 1, y: 10, width: 24, height: 7 }), s("rect", { class: "mini-wall solid", x: 33, y: 10, width: 12, height: 7 }), s("path", { class: "in", d: "M27 22V3M29.5 22V6M32 22V9" })) : threeWalls(), h("span", {}, every ? `Back to ${o.short}` : `All ${order.length} side by side`));
  const base = every ? people.filter((p) => orgs.get(p.ein).own) : o.rows2, off = every ? 0 : offList().length, some = base.filter(seen), entries = some.reduce((k, p) => k + Math.max(1, p.events.length), 0), filter = h("button", { type: "button", class: "k-word", id: "show", "aria-haspopup": "dialog", "aria-expanded": "false" }, SHOW.find((x) => x[0] === v.show)[1]);
  filter.onclick = () => openSheet(filter, h("div", { role: "group", "aria-label": "Who is shown" }, SHOW.map(([id, t, has]) => h("button", { type: "button", class: "k-row", "data-show": id, "aria-pressed": String(id === v.show), onclick: () => { closeSheet(true); state.set({ show: id, who: "" }); } }, h("span", { class: "grow" }, t), h("span", {}, String(every ? new Set(base.filter(has).map((p) => p.key)).size : base.filter(has).length))))));
  const between = h("a", { id: "between", href: graphicPath("hospital-leaders") }, s("svg", { width: 38, height: 26, viewBox: "0 0 38 26", "aria-hidden": "true" }, s("path", { class: "mini", d: "M1 5H37M1 21H37", "stroke-width": 3 }), s("path", { class: "out", d: "M11 5C17 5 16 13 19 13" }), s("path", { class: "in", d: "M19 13C22 13 21 21 27 21" })), h("span", {}, "5 leaders who changed systems"));
  $("#foot").replaceChildren(all0, between, h("div", { class: "shown" }, filter, h("span", {}, every ? `${entries.toLocaleString("en-US")} entries, ${new Set(some.map((p) => p.key)).size.toLocaleString("en-US")} people` : `${plural(some.length, "person", "people")}${off ? `, plus ${off} from the ${+o.year - 1} return` : ""}`)));
}

/* ---------- list ---------- */
const rowOf = (id) => id && rows0.find((r) => r.id === id)?.id;
let rows0 = [];
const columns = [
  { id: "name", head: "Person", value: (r) => r.p.name },
  { id: "when", head: "Date", unit: "date", kind: "date", value: (r) => r.e?.date ?? UNDATED, show: (v) => inWords(v, true), means: "month, or day where the return gives one" },
  { id: "role", head: "Role", value: (r) => r.e?.role ?? r.p.role, width: 170 },
  { id: "change", head: "Change", value: (r) => (r.e ? (r.e.kind === "in" ? "Took up" : "Gave up") : r.gone ? "No longer listed" : r.p.was === false ? "Newly listed" : gap("na", "none dated")), width: 90, means: "Newly listed and No longer listed have no date: the name is on only one of the filer’s two returns" },
  { id: "before", head: "On the returns", width: 170, value: (r) => (r.e ? headingOf(r.e, "").trim().replace(/^./, (c) => c.toUpperCase()) : gap("na", "none dated")), means: "where else the same name, a payment or a second role appears on the returns of that year" },
  { id: "was", head: "Year before", width: 170, value: (r) => { const y = +r.p.fy1.slice(0, 4) - 1; return r.gone ? `On the ${y + 1} return only` : r.p.was === null ? gap("na", `no ${y} return here`) : `${r.p.was ? "On" : "Not on"} the ${y} return`; }, means: "whether the same filer’s return of the year before lists the name" },
  { id: "org", head: "Hospital", value: (r) => orgs.get(r.p.ein).name, width: 170 },
  { id: "own", head: "Pay from hospital", unit: "$", of: "dollars in the pay year", value: (r) => r.p.own, means: "reportable pay from the filing organization in the pay year" },
  { id: "related", head: "Pay from related", unit: "$", of: "dollars in the pay year", value: (r) => r.p.related, means: "reportable pay from related organizations in the pay year" },
  { id: "payyear", head: "Pay year", value: (r) => String(r.p.payyear), width: 80, means: "calendar year of the pay" },
];
const record = (r) => { const p = r.p, o = orgs.get(p.ein); return { ids: [["Return", p.object]], facts: [["Name as filed", p.person], ["Title as filed", p.title ?? "none"], ["Filed by", `${o.org}, EIN ${p.ein.slice(0, 2)}-${p.ein.slice(2)}`], ["Return year", `${inWords(p.fy0)} to ${inWords(p.fy1)}`], ...p.others.map((x) => ["Also on", `${orgs.get(x.ein).name}: ${x.role}`])], links: [[p.url.endsWith(".zip") ? "IRS archive that holds this return" : "This return, as filed", p.url]] }; };
function listNow() {
  const every = state.value.view === "all", some = every ? people.filter((p) => orgs.get(p.ein).own) : org().rows2, off = every ? [] : offList(); rows0 = [...some.filter(seen).flatMap((p) => (p.events.length ? p.events.map((e) => ({ id: e.id, p, e })) : [{ id: `${p.id.replace(":part-vii:", ".")}`, p, e: null }])), ...off.map((p) => ({ id: `off.${p.id}`, p, e: null, gone: true }))];
  const f = SHOW.find((x) => x[0] === state.value.show); table.set({ rows: rows0, total: some.reduce((n, p) => n + Math.max(1, p.events.length), 0) + off.length, only: f[0] === "all" ? null : { says: f[1].toLowerCase(), clear: () => state.set({ show: "all" }) }, chosen: state.value.who ? rowOf(state.value.who) : null });
}
const save = () => { const every = state.value.view === "all", o = org(); download({ file: `who-came-and-left-${every ? "hospital-returns" : o.short.toLowerCase().replace(/[^a-z]+/g, "-")}-${o.year}`, what: "People listed on hospital tax returns, and the dates typed beside their names or titles", rows: table.rows, shown: table.says, choices: { Hospital: every ? `all ${order.length} hospital organizations` : `${o.name} (filed by ${o.org}, EIN ${o.ein})`, Shown: SHOW.find((x) => x[0] === state.value.show)[1], ...(o.owner && !every ? { "New owner": `${o.owner.name}, ${o.owner.date}` } : {}) },
  dates: every ? `Return years ending in ${o.year}` : `Return year ${o.fy0} to ${o.fy1}; pay for calendar ${o.payyear}`, definitions: ["Took up and Gave up refer to a role, not to employment. The dates are the ones the filer typed into a name or a title.", "A person with no date given may also have changed.", "The same name on another return means the same last name and the same start of a first name; the returns carry no personal number.", "Already paid here means pay from the filing organization in the pay year and a role that began in the year after.", "No longer listed means the name is on the filer’s return of the year before, with no last day, and not on this one. Returns list directors, officers and the best paid, so a name can drop off without a departure."],
  source: ["Internal Revenue Service, Form 990, Part VII", sources["irs-form-990-compensation"].url], columns: [...columns, { id: "asname", head: "Name as filed", value: (r) => r.p.person }, { id: "astitle", head: "Title as filed", value: (r) => r.p.title }, { id: "ein", head: "EIN", value: (r) => r.p.ein }, { id: "object", head: "Return ID", value: (r) => r.p.object }, { id: "link", head: "Link", value: (r) => r.p.url }] }); };
function source() {
  const a = sources["irs-form-990-compensation"], b = sources["cms-hospital-organizational-owners"], o = org();
  return { cite: cite(), from: [links([[`Form 990, Part VII, returns of ${new Set([...filed.values()].map((x) => x.ein)).size} filers, tax years ending 2019 to ${LATEST}`, a.url, "Internal Revenue Service"], ["Hospital owners, November 2026", b.url, "Medicare"]])],
    counted: ["Dates that filers typed beside a name or title, such as “AS OF 4/25”. They date a role, not a job. Someone with no date may also have changed.", "Returns list directors, officers and the best paid, so a name can drop off without a departure.", "The same last name, give or take a letter, and start of a first name on two returns is read as one person.", ...(o.owner && state.value.view === "one" ? [[`Medicare lists ${o.owner.listed === o.owner.name ? o.owner.name : `${o.owner.legal} (${o.owner.name})`} as ${o.owner.code === "34" ? "direct" : "indirect"} owner of ${o.owner.pct}% from ${inWords(o.owner.date)}. `, link("Owner file", o.owner.url)]] : [])],
    credit: a.attribution };
}

/* ---------- everything together ---------- */
let drawn = 0;
function room(animate) {
  const W = drawn = stage.clientWidth, v = state.value, H = Math.max(560, innerHeight), phone = W < 640, head = $("#head"); page.classList.toggle("phone", phone); page.classList.toggle("low", H < 720); page.classList.toggle("every", v.view === "all"); head.style.maxWidth = "";
  const o = org(), list = eventsOf(o.ein), top = page.getBoundingClientRect().top, box = (n) => { const r = n.getBoundingClientRect(), k = page.getBoundingClientRect(); return { r: r.right - k.left, b: r.bottom - top }; };
  page.style.setProperty("--page", `${W}px`); page.style.setProperty("--m", `${phone ? 16 : W < 1000 ? 28 : Math.min(72, W * .05)}px`);
  if (v.view === "all") { const walls = order.filter((x) => x.owner || eventsOf(x.ein).length); return lay(all({ tail: tailOf(order.filter((x) => !walls.includes(x)), W, phone ? 16 : W < 1000 ? 28 : Math.min(72, W * .05)), orgs: walls, lists: new Map(order.map((x) => [x.ein, eventsOf(x.ein)])), W, H, top: phone ? 8 : box(head).b + 22 }), animate); }
  if (phone) { const r = sideRoom(), rows = (e) => { const w = e.up ? r.in : r.out; return Math.max(44, wrap(e.p.brief, 16, 600, w).length * 19 + wrap(sayRole(e), 13, 400, w).length * 16 + 13); }, blank = blanks(), gone = offList(), few = blank.filter((p) => p.was === false).length, across = Math.floor((W - 34) / 11); document.querySelectorAll(".bareRow").forEach((x) => x.remove());
    const some = (n, cls) => s("svg", { width: across * 11 + 2, height: Math.ceil(n / across) * 14, "aria-hidden": "true" }, Array.from({ length: n }, (_, i) => s("g", { transform: `translate(${6 + (i % across) * 11} ${7 + Math.floor(i / across) * 14}) scale(.62)` }, person(cls(i))))), row = (id, find, ...its) => head.append(h("button", { type: "button", id, class: "bareRow", onclick: () => openPart(find) }, ...its));
    if (blank.length) row("undatedRow", WITHOUT, h("span", {}, unsaid(blank.length, list).join(", ")), some(blank.length, (i) => (i < blank.length - few ? "open" : "open fresh")), few ? h("span", { class: "tag in" }, isNew(few, o)) : null);
    if (gone.length) row("goneRow", "No longer listed", h("span", { class: "tag out" }, isGone(gone.length, o)), some(gone.length, () => "open lost"));
    lay(tall({ org: o, list, W, top: 4, rows, heads: heads(r.in) }), animate); return dock(true); }
  document.querySelectorAll(".bareRow").forEach((x) => x.remove()); const text = (e) => 14 + wideOf(e.p.brief, 16, 600) + 9 + (e.day ? wideOf(inWords(e.date, true).split(",")[0], 13, 600) + 9 : 0) + wideOf(e.role, 13, 400), title = { ...box($("#filed")) }, par = parentOf(o), c = chosen();
  const flank = par ? Math.max(wideOf(par.name, 16, 600), wideOf(par.says, 13, 500), 40) + 16 : 50, plan = (a) => wide({ org: o, list, W, H, text, heads: heads(0), undated: blanks().length, fresh: blanks().some((p) => p.was === false), gone: offList().length, flank, head: { title: { r: Math.max(title.r, ...[...$("#title").children].map((x) => box(x).r)), b: title.b }, answer: box(a), keep: title.b + (list.length ? 332 : 40) } });
  page.classList.remove("docked"); let L = plan($("#answer")), far = false; if (c) { $("#card").hidden = false; $("#answer").hidden = true; $("#card").style.width = ""; const k = box($("#card")); if (k.b + 12 > L.block.top || [...L.pos.values(), ...L.titles.map((t) => ({ label: [t.x, t.y] }))].some((p) => p.label[0] < k.r + 24 && p.label[1] < k.b + 16)) L = plan($("#card")); }
  if (c && L.pos.get(c.id)?.mark[1] > innerHeight - 30) { far = true; $("#answer").hidden = false; L = plan($("#answer")); } // the person and the answer about them stay on one screen
  dock(far); lay(L, animate);
}
/** The chosen person's facts stand along the foot of the window when the drawing is taller than it. */
let footed = false;
function dock(on) {
  const c = $("#card"), has = !!chosen() && state.value.view === "one"; on = on && has; page.classList.toggle("docked", on); c.hidden = !has || on && footed; if (on) $("#answer").hidden = false; c.style.width = on ? `${stage.clientWidth}px` : ""; document.body.style.paddingBottom = on && !c.hidden ? `${c.offsetHeight}px` : "";
}
/** Brings the chosen person into the part of the window that is free. */
function bring() {
  const c = chosen(), p = c && now?.dir !== "all" && now?.pos.get(c.id); if (!p || footed) return; const card = $("#card"), free = innerHeight - (page.classList.contains("docked") ? card.offsetHeight : 0), y = stage.getBoundingClientRect().top + p.mark[1]; if (y < 40 || y > free - 40) scrollBy({ top: y - free * .5, behavior: still() || !started ? "auto" : "smooth" });
}
function render(changed, animate = true) {
  const v = state.value; loadYear(v.year); const c = chosen(); headline(); footer(); acts.changed(!(v.filer === FIRST && v.year === LATEST && v.view === "one" && !v.who && v.show === "all")); line.set(answerFor()); $("#filed").replaceChildren(...under1(), ...(v.view === "one" && eventsOf(v.filer).some((e) => !e.day) ? [h("span", { id: "monthkey" }, s("svg", { width: 26, height: 9, viewBox: "0 0 26 9", "aria-hidden": "true" }, s("path", { class: "brackets", d: "M1 8V2H25V8" })), "Month known, day not given")] : [])); $("#answer").replaceChildren(...figures());
  const card = $("#card"), on = c && v.view === "one"; card.hidden = !on; $("#answer").hidden = !!on; if (on) card.replaceChildren(...cardFor(c)); if (on && changed) announce(`${c.p.name}, ${c.role} ${c.kind === "in" ? "from" : "until"} ${inWords(c.date)}`);
  svg.setAttribute("aria-label", v.view === "all" ? "Every hospital’s wall, with who came above it and who left below" : `The wall of ${org().name} by month. Those who came stand above it, those who left below`);
  listNow(); room(animate); if (on && (!changed || changed.includes("who"))) bring(); if (table.isOpen !== v.list) v.list ? table.open(acts.list, { quiet: true }) : table.close();
}
try {
  const [rows, own, src] = await Promise.all([q("people"), q("owners"), q("sources"), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('400 13px "IBM Plex Sans"')]); sources = Object.fromEntries(src.map((x) => [x.id, x]));
  filed = returns(rows); for (const o of filed.values()) { o.rows2 = read(o.rows); o.owner = null;
    /* A change of hands in the return year or the month after it: Medicare's owner file and the names record give the same day. */
    const joined = o.own && o.entity && above(o.entity).find((r) => r.from?.length === 10), close = joined && month(joined.from) >= month(o.fy0) && month(joined.from) <= month(o.fy1) + 1, hit = close && own.find((w) => { const its = find(w.facility); return its && w.date === joined.from && find(w.owner) !== o.entity && above(its).some((x) => x.to === joined.to && x.from === joined.from); });
    if (hit) o.owner = { ...hit, at: month(hit.date), name: systemName(joined.to), system: joined.to, legal: hit.owner.toLowerCase().replace(/\b(?!of\b|the\b)[a-z]/g, (c) => c.toUpperCase()), listed: hit.owner };
    const top = o.entity ? rollup(o.entity, "ownership", { on: o.fy1 }) : null; o.parentId = top; o.parent = !o.owner && top && top !== o.entity ? systemName(top) : null; }
  mend(state, (v) => { const at = [...filed.values()].find((o) => v.who && o.object === v.who.split(".")[0]), f = yearsOf(v.filer).length ? v.filer : FIRST, y = at ? at.year : /^20(19|2[0-5])$/.test(v.year) ? v.view === "all" ? v.year : nearYear(f, v.year) : nearYear(f, LATEST); loadYear(y); const e = events.find((x) => x.id === v.who); return { filer: e ? e.ein : f, year: y, who: e ? e.id : "", view: v.view === "all" && !e ? "all" : "one", show: SHOW.some((x) => x[0] === v.show) && !e ? v.show : "all" }; });
  line = answer();
  table = listOf({ name: "People on the return", things: ["entry", "entries"], columns, sort: ["when", "up"], record, needs: 800, mark: (r) => chip(r.e?.kind ?? "open"), distinct: { of: (r) => r.p.key, things: ["person", "people"] }, search: (r) => [r.p.person, r.p.title ?? "", r.e || r.gone ? "" : WITHOUT], where: (id) => (events.some((e) => e.id === id) ? nodes.get(id).g : null), onchoose: (id) => { const e = events.find((x) => x.id === id); if (e) state.set({ who: e.id, filer: e.ein, view: "one" }); else if (state.value.who) state.set({ who: "" }); }, onpoint: (id) => { pointed = id; paintLit(); },
    onroom: ({ mode, height }) => { footed = mode === "foot"; dock(page.classList.contains("docked") || page.classList.contains("phone")); if (footed && !page.classList.contains("phone") && now?.dir === "h" && !chosen()) requestAnimationFrame(() => { const low = stage.getBoundingClientRect().top + now.wall.y + now.wall.th + 40; if (low > height) scrollBy({ top: low - height, behavior: "auto" }); }); } });
  acts = corner({ list: table, source, download: save, reset: () => { state.set({ filer: FIRST, year: LATEST, view: "one", who: "", show: "all" }); announce("Reset"); } }); table.onopen = (is) => { page.classList.toggle("listed", table.isOpen); if (is !== state.value.list) state.set({ list: is }, { replace: true }); }; page.append(acts.el);
  state.subscribe((v, changed) => { if (changed?.length === 1 && changed[0] === "list") return; render(changed ?? ["all"]); }); render(null, false);
  let tallest = innerHeight; if (stage.clientWidth !== drawn) room(false);
  new ResizeObserver(() => { if (stage.clientWidth !== drawn) room(true); }).observe(page);
  addEventListener("resize", () => { if (stage.clientWidth === drawn && innerHeight === tallest) return; const narrow = innerWidth < 700 && stage.clientWidth === drawn; tallest = innerHeight; if (!narrow) { room(true); bring(); } });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && state.value.who && !e.defaultPrevented && !e.target.closest?.(".ev-list, .k-sheet")) pick(""); });
  ready();
} catch (e) { fail(e); }
