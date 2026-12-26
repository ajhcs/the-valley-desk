import { q, createState, h, s, COUNTIES, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, links, mend } from "../shared/corner.js";
import { list, gap, download, SNAPSHOT } from "../shared/evidence.js";
import * as names from "../shared/names.js";
import { MEASURES, M, SUBJECTS, url, title, row } from "./measures.js";
import { read, leftOut, contest, both, leads, period } from "./model.js";
import { cover, settle } from "./ground.js";

const $ = (x) => document.querySelector(x), main = $("#page"), art = $("#art"), side = $("#side"), still = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), plural = (n, one, many = `${one}s`) => (n === 1 ? one : many), and = (l) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);
const MONTH = (d) => new Date(`${d}T12:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
const state = createState({ x: "back-hf", y: "died-hf", hospital: "facility:390111", with: "facility:390223", county: "", out: [], show: "", list: false });
const pen = document.createElement("canvas").getContext("2d"), wide = (t, px, w = 600) => { pen.font = `${w} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };

try {
  const [hospitals, figures, leftout] = await Promise.all([q("hospitals"), q("figures"), q("leftout"), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('400 16px "IBM Plex Sans"')]);
  const D = read({ hospitals, figures }), H = new Map(D.all.map((x) => [x.id, x])), OUT = leftOut(leftout, new Set(D.all.map((x) => names.find(x.full, { id: x.id }))));
  mend(state, (v) => { const x = M.has(v.x) ? v.x : "back-hf", y = M.has(v.y) && v.y !== x ? v.y : MEASURES.find((m) => m.id !== x && m.id.startsWith("died")).id, is = (id) => (H.has(id) ? id : ""); return { x, y, hospital: v.hospital && !H.has(v.hospital) ? "facility:390111" : v.hospital, with: v.with === v.hospital ? "" : is(v.with), county: COUNTIES[v.county] ? v.county : "", out: v.out.filter((id) => H.has(id)), show: v.show === "unbeaten" ? "front" : ["front", "ahead", "behind", "missing", "placed"].includes(v.show) ? v.show : "" }; });

  /* ---------- the figures as words ---------- */
  const digits = (m, v) => v.toFixed(m.d), fig = (m, x) => (x.f[m.id].v === null ? x.f[m.id].gone.word : `${digits(m, x.f[m.id].v)}${m.unit}`);
  const diff = (m, a, b) => { const d = +(b.f[m.id].v - a.f[m.id].v).toFixed(m.d); return d ? `${d < 0 ? "−" : "+"}${digits(m, Math.abs(d))}` : "same"; }, unitOf = (m) => (m.unit === "%" ? "points" : m.unit === "×" ? "×" : "min");
  const change = (k, a, b) => { const t = diff(k, a, b), u = unitOf(k); return t === "same" ? t : u === "×" ? `${t}×` : `${t} ${/^[−+]1$/.test(t) ? u.replace("points", "point") : u}`; };
  const subject = (v) => SUBJECTS.find((t) => t.x === v.x && t.y === v.y), axisName = (m) => (subject(state.value) ? m.name : m.full);
  /** Ahead, in the words of the two measures. */
  const how = (X, Y) => (X.low && Y.low ? "lower" : !X.low && !Y.low ? "higher" : "better"), up = (t) => t[0].toUpperCase() + t.slice(1);
  /** What a hospital is best at among those compared, one measure at a time: an end of the edge leads on one alone. */
  const lead = (m, x) => (m.set.length < 2 || !m.ins.has(x.id) ? [] : [m.X, m.Y].flatMap((k) => { const best = Math[k.low ? "min" : "max"](...m.set.map((o) => o.f[k.id].v)), n = m.set.filter((o) => o.f[k.id].v === best).length; return x.f[k.id].v !== best || n === m.set.length ? [] : [`${k.best}${m.X.best === m.Y.best ? `, ${k.about}` : ""}${n > 1 ? ", tied" : ""}`]; }));
  const /** What the open corner is called: its words, in lines that fit the room there. */
  zone = (m) => {
    if (G.phone) return { lines: [], w: 0, me: false }; // the axis words say which way is lower
    const { X, Y, me } = m, w = up(how(X, Y)), is = me && m.ins.has(me.id), t = is ? [`${w} than`, me.short, "on both"] : [`${w} on both`], room = G.R - (is ? scale.x.at(me.f[X.id].v) : G.m) - 34, one = t.join(" ");
    const deep = is ? scale.y.at(me.f[Y.id].v) - G.T - 12 : Infinity, fit = (l) => l.every((x) => wide(x, 13) <= room) && 10 + l.length * 17 <= deep, lines = [[one], [`${t[0]} ${t[1]}`, t[2]], t, [w, "on both"]].find((l) => l.every(Boolean) && fit(l)) ?? [];
    return { lines, w: Math.max(0, ...lines.map((x) => wide(x, 13))), me: is };
  };

  function model(v = state.value) {
    const X = M.get(v.x), Y = M.get(v.y), here = D.all.filter((x) => !v.county || x.county === v.county), out = new Set(v.out), full = contest(here, X, Y), tried = v.out.length ? contest(here.filter((x) => !out.has(x.id)), X, Y) : full, only = tried.set.length === 1 ? tried.set[0] : null, c = only ? contest([], X, Y) : tried; // one hospital is no contest
    const me = H.get(v.hospital) ?? null, other = H.get(v.with) ?? null, placed = D.all.filter((x) => both(x, X, Y)), ins = new Set(c.set.map((x) => x.id));
    return { v, X, Y, here, out, ...c, only, full, me, other, placed, ins, missing: here.filter((x) => !both(x, X, Y)), shut: D.closed.filter((x) => both(x, X, Y) && (!v.county || x.county === v.county)).map((x) => ({ x, over: c.front.filter((f) => leads(x, f, X, Y)) })).filter((s) => s.over.length), risen: c.front.filter((x) => full.over.get(x.id).length), ahead: me && ins.has(me.id) ? c.over.get(me.id) : [], behind: me && ins.has(me.id) ? c.under.get(me.id) : [], where: v.county ? (v.county === "42101" ? "Philadelphia" : `${COUNTIES[v.county]} County`) : "" };
  }

  /* ---------- the drawing ---------- */
  const part = (tag, id, ...kids) => s(tag, { id }, ...kids), gGround = s("path", { id: "ground" }), gZone = s("rect", { id: "zone" }), gEdge = s("path", { id: "edge" }), gAxes = part("g", "axes"), gWindow = s("path", { id: "window" }), gLook = s("path", { id: "look" }), gCorner = part("g", "corner"), gDots = part("g", "dots"), seat = s("circle", { id: "seat" }), gShut = part("g", "shut"), gNames = part("g", "names"), gValues = part("g", "values");
  const clipRect = s("rect", {}); art.append(s("defs", {}, s("clipPath", { id: "field" }, clipRect)), s("g", { "clip-path": "url(#field)" }, gGround, gZone, gEdge), gAxes, gCorner, gLook, gWindow, gShut, gDots, seat, gNames, gValues);
  const dots = new Map(D.all.map((x) => { const g = s("g", { class: "dot", role: "button", tabindex: "-1", "data-h": x.ccn }, s("circle", { class: "reach", r: 14 }), s("circle", { class: "ring" }), s("circle", { class: "face" })); g.of = x.id; gDots.append(g); return [x.id, g]; }));
  const labels = new Map(); let G, scale, now = new Map(), glass = null, run = 0, hovered = null, last = null, held = null, seated = null;

  function frame() {
    const W = main.clientWidth, foot = document.documentElement.classList.contains("k-foot"), Hh = innerHeight, phone = W < 640, stack = W < 780, low = Hh < 760 || W < 1100, m = phone ? 16 : W < 1100 ? 36 : Math.round(W * .062), col = W >= 1200 ? 330 : W >= 1000 ? 300 : 264, tick = phone ? 52 : 54;
    main.className = [stack && "stack", phone && "phone", (low || W < 1000) && "low"].filter(Boolean).join(" "); main.style.setProperty("--m", `${m}px`); main.style.setProperty("--k-margin", `${m}px`); main.style.setProperty("--col", `${col}px`);
    const R = stack ? W - m - tick + 6 : W - m - col - tick - (W < 1000 ? 24 : 44); return { W, Hh, phone, stack, low, m, col, tick, R, foot };
  }
  function measure(model_) {
    G = { ...frame() }; const head = $("header").offsetHeight; $("#xname").style.top = $("#yname").style.top = `${head + (G.low ? 12 : 30)}px`; $("#xname").style.left = `${G.m}px`; $("#yname").style.right = `${G.W - G.R - G.tick}px`; $("#yname").style.maxWidth = $("#xname").style.maxWidth = `${(G.R + G.tick - G.m) / 2 - 8}px`;
    G.T = head + (G.low ? 12 : 30) + Math.max($("#xname").offsetHeight, $("#yname").offsetHeight) + 30;
    if (G.stack) { G.B = G.T + (G.phone ? Math.min(400, Math.max(320, G.Hh * .46)) : 430); side.style.top = `${G.B + 18}px`; side.style.minHeight = ""; main.style.height = `${G.B + 18 + side.offsetHeight + 64}px`; }
    else { const top = head + (G.low ? 10 : 26); side.style.top = `${top}px`; side.style.minHeight = `${G.Hh - top - 76}px`; G.B = Math.max(G.Hh, side.offsetTop + side.scrollHeight + 76); main.style.height = `${G.B}px`; }
    const { X, Y, placed } = model_, ends = (m) => { const all = placed.map((x) => x.f[m.id].v), a = Math.min(...all), b = Math.max(...all); return m.low ? [b, a] : [a, b]; }, line = ([a, b], p, r) => { const k = b === a ? 0 : (r - p) / (b - a); return { at: (v) => p + (v - a) * k, a, b, k }; };
    const r = G.phone ? 5 : G.low ? 5.5 : 6.5; scale = { r, x: line(ends(X), G.m + r + 2, G.R - (G.phone ? 26 : G.R * .118)), y: line(ends(Y), G.B - (G.stack ? 18 : 40), G.T + (G.phone ? 50 : 44)) };
    art.setAttribute("width", G.W); art.setAttribute("height", G.B); art.style.height = `${G.B}px`; clipRect.setAttribute("width", G.R); clipRect.setAttribute("y", G.T); clipRect.setAttribute("height", G.B - G.T);
  }
  /** Round values for an axis, few enough to read. */
  function ticks(l, m, least) { const span = Math.abs(l.b - l.a), px = Math.abs(l.k), steps = [.05, .1, .2, .5, 1, 2, 5, 10, 20, 50, 100, 200].filter((t) => t >= 10 ** -m.d - 1e-9), st = steps.find((t) => t * px >= least) ?? span, lo = Math.min(l.a, l.b), hi = Math.max(l.a, l.b), out = []; for (let i = Math.ceil((lo - span) / st); i * st <= hi + span; i++) if (i * st >= 0) out.push(+(i * st).toFixed(2)); return { at: out, d: Math.max(0, st < .1 - 1e-9 ? 2 : st < 1 ? 1 : 0) }; }

  /** Where each hospital stands. Hospitals with the same two figures stand side by side, touching. c is the corner of what it covers: drawn back to nothing when it is not in the contest. */
  function places(m) {
    const spots = new Map(), out = new Map(), gone = [-20, G.B + 20];
    for (const x of m.placed) { const k = `${x.f[m.X.id].v}|${x.f[m.Y.id].v}`; if (!spots.has(k)) spots.set(k, []); spots.get(k).push(x); }
    for (const all of spots.values()) all.forEach((x, i) => { const px = scale.x.at(x.f[m.X.id].v), py = scale.y.at(x.f[m.Y.id].v), step = scale.r * 2 + 1; out.set(x.id, { x: px + (i - (all.length - 1) / 2) * step, y: py, px, py, cx: m.ins.has(x.id) ? px : gone[0], cy: m.ins.has(x.id) ? py : gone[1], o: 1 }); });
    for (const x of D.all) if (!out.has(x.id)) { const p = now.get(x.id); out.set(x.id, { x: p?.x ?? 0, y: p?.y ?? G.B, px: p?.px ?? 0, py: p?.py ?? G.B, cx: gone[0], cy: gone[1], o: 0 }); }
    return out;
  }
  const bracket = (p) => `M${p.px.toFixed(1)} ${G.T}V${p.py.toFixed(1)}H${G.R}`;
  function paint(P) {
    const edge = cover([...P.values()].map((p) => [p.cx, p.cy]), -10, G.B + 10); gGround.setAttribute("d", edge); gEdge.setAttribute("d", edge);
    for (const [id, p] of P) { const e = dots.get(id); e.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`); e.style.opacity = p.o; const t = labels.get(id); if (t) t.setAttribute("transform", `translate(${(p.x + t.at.dx).toFixed(1)} ${(p.y + t.at.dy).toFixed(1)})`); }
    if (main.classList.contains("moving")) { // the edge passes through every black mark, also on the way
      const now_ = [...P]; for (const [id, p] of now_) dots.get(id).classList.toggle("free", p.o > .5 && Math.abs(p.cx - p.px) < .6 && Math.abs(p.cy - p.py) < .6 && last.ins.has(id) && !now_.some(([, b]) => b.cx > p.cx + .01 && b.cy < p.cy - .01));
    }
    if (glass) { seat.setAttribute("cx", glass.x.toFixed(1)); seat.setAttribute("cy", glass.py.toFixed(1)); }
    gWindow.setAttribute("d", glass ? bracket(glass) : "M0 0"); for (const [k, v] of Object.entries(glass ? { x: glass.px, y: G.T, width: Math.max(0, G.R - glass.px), height: Math.max(0, glass.py - G.T) } : { width: 0, height: 0 })) gZone.setAttribute(k, v.toFixed(1)); if (glass) { gValues.querySelector(".me.vx")?.setAttribute("x", clamp(glass.px, G.m + 22, G.R - 8).toFixed(1)); gValues.querySelector(".me.vy")?.setAttribute("y", (glass.py + 5.5).toFixed(1)); }
  }
  function travel(m, ms) {
    cancelAnimationFrame(run); const was = seated; seated = m.me?.id; const to = places(m), from = new Map([...to].map(([id, t]) => { const f = now.get(id); return [id, f && (f.o || t.o) ? (f.o ? f : { ...t, cx: f.cx, cy: f.cy, o: 0 }) : t]; })), me = m.me && both(m.me, m.X, m.Y) ? to.get(m.me.id) : null, swap = !!me && was !== m.me.id, g0 = glass ?? me, t0 = performance.now(), keys = ["x", "y", "px", "py", "cx", "cy", "o"];
    if (!ms || still.matches || !now.size) { now = to; main.classList.remove("moving"); glass = me ? { x: me.x, px: me.px, py: me.py } : null; paint(now); dress(m); return; }
    main.classList.add("moving"); main.classList.toggle("swap", swap); const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    const tick = (t) => { const u = clamp((t - t0) / ms, 0, 1), e = ease(u), mix = (a, b) => a + (b - a) * e; now = new Map([...to].map(([id, b]) => { const a = from.get(id); return [id, Object.fromEntries(keys.map((k) => [k, mix(a[k], b[k])]))]; })); glass = me ? { x: mix(g0.x, me.x), px: mix(g0.px, me.px), py: mix(g0.py, me.py) } : null; paint(now); if (u < 1) run = requestAnimationFrame(tick); else { main.classList.remove("moving"); dress(m); } };
    run = requestAnimationFrame(tick);
  }
  const text = (x, y, t, cls, anchor) => s("text", { x, y, class: cls, "text-anchor": anchor }, t);
  function axes(m) {
    const tx = ticks(scale.x, m.X, G.phone ? 44 : 74), ty = ticks(scale.y, m.Y, 60), look = hovered && H.get(hovered), marked = [m.me, look].filter((x, i, l) => x && both(x, m.X, m.Y) && l.indexOf(x) === i), put = [], kids = [], vals = [], T = G.T, u = (k) => (k.unit === "%" ? "%" : k.unit === "×" ? "×" : "");
    const chips = (get, near) => { const got = []; for (const x of marked) { const at = get(x); if (!got.some((g) => Math.abs(g.at - at) < near)) got.push({ x, at }); } return got; }, cx = chips((x) => scale.x.at(x.f[m.X.id].v), G.phone ? 58 : 66), cy = chips((x) => scale.y.at(x.f[m.Y.id].v), 24);
    for (const v of tx.at) { const p = scale.x.at(v); if (p < G.m + 8 || p > G.R - 2) continue; kids.push(s("path", { class: "tick", d: `M${p} ${T}v-6` })); if (!cx.some((c) => Math.abs(clamp(c.at, G.m + 22, G.R - 8) - p) < Math.max(G.phone ? 42 : 54, (wide(fig(m.X, c.x), 16) + wide(`${v.toFixed(tx.d)}${u(m.X)}`, 13)) / 2 + 6)) && p < G.R - 14) kids.push(text(p, T - 11, `${v.toFixed(tx.d)}${u(m.X)}`, "num", "middle")); }
    for (const v of ty.at) { const p = scale.y.at(v); if (p < T + 4 || p > G.B - 12) continue; kids.push(s("path", { class: "tick", d: `M${G.R} ${p}h6` })); if (!cy.some((c) => Math.abs(c.at - p) < 19)) kids.push(text(G.R + 10, p + 4.5, `${v.toFixed(ty.d)}${u(m.Y)}`, "num")); }
    kids.push(s("path", { class: "rule", d: `M${G.m} ${T}H${G.R}V${G.B}` })); gAxes.replaceChildren(...kids);
    for (const c of cx) vals.push(text(clamp(c.at, G.m + 22, G.R - 8), T - 11, fig(m.X, c.x), `val vx${c.x === m.me ? " me" : ""}`, "middle")); for (const c of cy) vals.push(text(G.R + 10, c.at + 5.5, fig(m.Y, c.x), `val vy${c.x === m.me ? " me" : ""}`)); gValues.replaceChildren(...vals);
    const z = zone(m); gCorner.setAttribute("class", z.me ? "me" : ""); gCorner.replaceChildren(...z.lines.map((l, i) => text(G.R - 13, T + 23 + i * 17, l, "", "end")), z.lines.length ? s("path", { d: `M${G.R - 16} ${T + 6}H${G.R - 6}V${T + 16}` }) : "");
    gLook.setAttribute("d", look && look !== m.me && both(look, m.X, m.Y) ? bracket(now.get(look.id)) : "M0 0");
  }
  /** Named: those with none ahead, the one chosen, the one it is compared with, those ahead of it while they are few, and the one under the hand. */
  function name(m) {
    const few = m.ahead.length <= (G.phone ? 2 : 6) ? m.ahead : [], want = [...new Set([m.me, m.only, m.other, ...few, ...m.risen, ...m.front].filter((x) => x && both(x, m.X, m.Y)))], P = new Map([...places(m), ...m.shut.map(({ x }) => { const a = scale.x.at(x.f[m.X.id].v), b = scale.y.at(x.f[m.Y.id].v); return [x.id, { x: a, y: b, px: a, py: b }]; })]), px = G.phone ? 13 : 16, small = 13, rest = G.phone || G.stack ? [] : m.set.filter((x) => !want.includes(x)).sort((a, b) => m.over.get(a.id).length - m.over.get(b.id).length);
    const box = (x) => { const big = x === m.me || !m.over.get(x.id)?.length, quiet = rest.includes(x), z = quiet ? 13 : big || G.phone ? px : 14, note = quiet ? [] : x.gone_ ? [x.gone_] : x === m.only ? ["the only one here"] : [...(lead(m, x).length ? lead(m, x) : m.risen.includes(x) ? ["now none ahead"] : []), x.veterans ? "veterans only" : ""].filter(Boolean); const parts = x.short.split(" "), shape = (lines, note = []) => ({ lines, note, w: Math.max(...lines.map((l) => wide(l, z, quiet ? 400 : 600)), ...note.map((t) => wide(t, small, 400))), h: lines.length * z * 1.15 + note.length * 15 }), one = note.length ? [note.join(", ")] : [], apart = note.flatMap((t) => t.split(", ")), shapes = [shape([x.short], one)];
      if (apart.length > 1) shapes.push(shape([x.short], apart)); if (parts.length > 1 && !quiet) { const two = parts.slice(1).map((_, i) => [parts.slice(0, i + 1).join(" "), parts.slice(i + 1).join(" ")]).sort((a, b) => Math.max(...a.map((l) => wide(l, z))) - Math.max(...b.map((l) => wide(l, z))))[0]; shapes.push(shape(two, one)); if (apart.length > 1) shapes.push(shape(two, apart)); } return { x, z, quiet, shapes, end: !x.gone_ && lead(m, x).length > 0 }; };
    const under = hovered && H.get(hovered), lost = m.shut.map(({ x }) => ({ ...x, short: x.full.replace(/ Hospital$/, ""), gone_: `closed ${MONTH(x.closed).replace(/^(...)\S*/, "$1")}` })), ends = want.slice(1).filter((x) => lead(m, x).length), all = [...want.slice(0, 1), ...ends, ...lost, ...want.slice(1).filter((x) => !ends.includes(x)), ...rest].map(box), marks = [...m.placed, ...m.shut.map((t) => t.x)].map((x) => ({ id: x.id, x: P.get(x.id).x, y: P.get(x.id).y, r: sizeOf(m, x) + 1, big: x === m.me || !m.over.get(x.id)?.length })), lines = [];
    if (m.me && both(m.me, m.X, m.Y)) { const p = P.get(m.me.id); lines.push({ x: p.px - 1.5, y: G.T, w: 3, h: p.py - G.T, cost: 130 }, { x: p.px, y: p.py - 1.5, w: G.R - p.px, h: 3, cost: 130 }); }
    { m.front.forEach((x, i) => { const p = P.get(x.id), next = m.front[i + 1] && P.get(m.front[i + 1].id); lines.push({ x: p.px - 1, y: p.py, w: 2, h: Math.abs((m.front[i - 1] ? P.get(m.front[i - 1].id).py : G.B) - p.py), cost: 75 }, { x: next ? next.px : 0, y: p.py - 1, w: p.px - (next ? next.px : 0), h: 2, cost: 75 });}); }
    const z = zone(m); if (z.lines.length) lines.push({ x: G.R - 14 - z.w, y: G.T + 6, w: z.w + 10, h: 4 + 17 * z.lines.length, cost: 400 });
    for (const b of all) if (b.x.gone_) { const p = P.get(b.x.id), { w, h } = b.shapes[0]; lines.push({ x: p.x - w / 2, y: p.y - sizeOf(m, b.x) - 6 - h, w, h, cost: 260, own: b.x.id }); } // room for the closed one
    const seats = () => settle(all.map((b) => ({ id: b.x.id, x: P.get(b.x.id).x, y: P.get(b.x.id).y, shapes: b.shapes, quiet: b.quiet, r: sizeOf(m, b.x), bear: b.last || b.x.gone_ || b.end || b.x === m.me || b.x === m.other ? 600 : b.quiet ? 12 : m.ahead.length === 1 && m.ahead[0] === b.x ? 200 : 88 })), marks, lines, { x: 6, y: G.T + 4, w: G.R - 12, h: G.B - G.T - 8 }); let at = seats();
    if (under && both(under, m.X, m.Y) && !at.has(hovered)) { const i = all.findIndex((b) => b.x === under), b = i < 0 ? box(under) : all.splice(i, 1)[0]; b.last = true; all.push(b); at = seats(); } // the others stay where they are
    for (const [id, e] of labels) if (!at.has(id)) { e.remove(); labels.delete(id); }
    for (const b of all) { const spot = at.get(b.x.id); if (!spot) continue; let e = labels.get(b.x.id); if (!e) { e = s("g", {}); gNames.append(e); labels.set(b.x.id, e); } e.at = spot; if (b.x.gone_) e.setAttribute("transform", `translate(${(P.get(b.x.id).x + spot.dx).toFixed(1)} ${(P.get(b.x.id).y + spot.dy).toFixed(1)})`); const right = spot.dx + spot.w / 2 < 0, ax = right ? spot.w : 0, to = right ? "end" : "start", rows = b.shapes[spot.shape].lines; { const cx = P.get(b.x.id).x + spot.dx + spot.w / 2, cy = P.get(b.x.id).y + spot.dy + spot.h / 2, c = m.me && m.ins.has(m.me.id) && P.get(m.me.id); e.style.setProperty("--halo", c && cx > c.px && cy < c.py ? "var(--zone)" : m.front.some((f) => cx < P.get(f.id).px && cy > P.get(f.id).py) ? "var(--ground)" : "var(--paper)"); } e.setAttribute("class", b.x === m.me ? "me" : b.quiet ? `quiet${b.x === under ? " at" : ""}` : ""); e.replaceChildren(spot.t ? s("path", { class: "lead", d: `M${spot.t[0].toFixed(1)} ${spot.t[1].toFixed(1)}L${spot.t[2].toFixed(1)} ${spot.t[3].toFixed(1)}` }) : "", ...rows.map((l, i) => s("text", { x: ax, y: b.z * (.9 + 1.15 * i), "text-anchor": to, style: { "font-size": `${b.z}px` } }, i < rows.length - 1 ? `${l} ` : l)), ...b.shapes[spot.shape].note.map((t, i) => s("text", { x: ax, y: b.z * (.9 + 1.15 * (rows.length - 1)) + 15 * (i + 1), class: "note", "text-anchor": to }, t)));
      const q = hovered && hovered !== m.v.hospital && both(H.get(hovered), m.X, m.Y) && b.x.id !== hovered && P.get(hovered), bx = P.get(b.x.id).x + spot.dx, by = P.get(b.x.id).y + spot.dy; // a name under the hand's own lines steps aside
      e.style.visibility = q && (q.px > bx - 3 && q.px < bx + spot.w + 3 && by < q.py || q.py > by - 3 && q.py < by + spot.h + 3 && bx + spot.w > q.px) ? "hidden" : ""; }
  }
  /** A closed hospital is never compared. One that would be ahead of a hospital with none ahead stands where it would, with a broken edge. */
  const lay = (m) => gShut.replaceChildren(...m.shut.map(({ x, over }) => s("circle", { r: scale.r + 1, cx: scale.x.at(x.f[m.X.id].v).toFixed(1), cy: scale.y.at(x.f[m.Y.id].v).toFixed(1), role: "img", "aria-label": `${x.full}, closed ${MONTH(x.closed)}, not compared. It would be ahead of ${and(over.map((o) => o.short))} on both.` })));
  const sizeOf = (m, x) => { const r = scale.r; return x === m.me ? r + 2 : m.ins.has(x.id) && !m.over.get(x.id).length ? r + 1.5 : m.ahead.includes(x) || x === m.other || x === m.only ? r : r - 1.8; };
  const ahead_ = (n) => (n ? `${n} ${plural(n, "hospital")} ahead on both` : "No hospital ahead on both");
  function dress(m) {
    lay(m);
    seat.setAttribute("class", m.me && both(m.me, m.X, m.Y) ? "" : "none"); seat.setAttribute("r", scale.r + 2); const start = m.me && both(m.me, m.X, m.Y) ? m.me : m.front[0] ?? m.placed[0];
    for (const [id, e] of dots) {
      const x = H.get(id), is = both(x, m.X, m.Y), inside = m.ins.has(id), free = inside && !m.over.get(id).length, r = is ? sizeOf(m, x) : 3;
      e.setAttribute("class", ["dot", !is && "none", is && !inside && x !== m.only && "aside", free && "free", x === m.me && "me", m.ahead.includes(x) && "ahead", x === m.other && "other"].filter(Boolean).join(" ")); e.children[2].style.r = `${r}px`; e.children[1].style.r = `${r + 4}px`; e.tabIndex = x === start ? 0 : -1;
      e.setAttribute("aria-pressed", String(x === m.me)); if (is) e.setAttribute("aria-label", `${x.full}. ${axisName(m.X)} ${fig(m.X, x)}, ${axisName(m.Y)} ${fig(m.Y, x)}. ${!inside ? (m.out.has(id) ? "Taken out" : m.only === x ? "Nothing to compare it with" : `Outside ${m.where}`) : `${ahead_(m.over.get(id).length)}${lead(m, x).map((t) => `, ${t}`).join("")}`}.`);
    }
    for (const x of [...m.ahead, ...m.front, m.other, m.me]) if (x) gDots.append(dots.get(x.id));
    art.setAttribute("aria-label", `${m.placed.length} hospitals by ${axisName(m.X).toLowerCase()} and ${axisName(m.Y).toLowerCase()}. Arrow keys move between them, Enter chooses one.`);
  }

  /* ---------- hands ---------- */
  let drop = 0;
  const nearest = (e, reach) => { const b = art.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, m = last; let best = null, d = reach; for (const p of m.placed) { const at = now.get(p.id), n = Math.hypot(at.x - x, at.y - y); if (n < d) { d = n; best = p.id; } } return best; };
  function point(id, from) { if (id === hovered) return; hovered = id; name(last); axes(last); paint(now); for (const [k, e] of dots) e.classList.toggle("at", k === id); if (from !== "list") hosp.point(id); }
  art.addEventListener("pointermove", (e) => { if (e.pointerType === "touch" || main.classList.contains("moving")) return; if (held && !held.on && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 5) { held.on = true; try { art.setPointerCapture(e.pointerId); } catch {} } const id = nearest(e, held?.on ? Infinity : 26); art.style.cursor = id ? "pointer" : ""; point(id); }); art.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") point(null); });
  /* Pulled across the drawing, the nearest hospital answers at once and is chosen on letting go. */
  art.addEventListener("pointerdown", (e) => { held = e.pointerType !== "touch" && e.button === 0 && !main.classList.contains("moving") ? { x: e.clientX, y: e.clientY, on: false } : null; });
  art.addEventListener("pointerup", (e) => { const was = held; held = null; if (!was?.on) return; const id = nearest(e, Infinity); drop = performance.now(); if (id) choose(id); }); art.addEventListener("pointercancel", () => { held = null; point(null); }); addEventListener("keydown", (e) => { if (e.key === "Escape" && held) { held = null; point(null); drop = performance.now() + 4000; } });
  art.addEventListener("click", (e) => { if (performance.now() - drop < 60) { drop = 0; return; } const id = nearest(e, e.pointerType === "touch" || G.phone ? 34 : 26); if (id) choose(id); });
  const choose = (id) => { hovered = null; for (const e of dots.values()) e.classList.remove("at"); if (id !== state.value.hospital) state.set({ hospital: id, with: state.value.with === id ? "" : state.value.with, show: ["ahead", "behind"].includes(state.value.show) ? "" : state.value.show }); };
  gDots.addEventListener("focusin", (e) => { const d = e.target.closest(".dot"); if (d?.matches(":focus-visible")) point(d.of); }); gDots.addEventListener("focusout", () => point(null));
  gDots.addEventListener("keydown", (e) => {
    const d = e.target.closest(".dot"); if (!d) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(d.of); return; }
    const way = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!way) return; e.preventDefault(); const a = now.get(d.of); let best = null, low = Infinity;
    for (const p of last.placed) { const b = now.get(p.id), dx = b.x - a.x, dy = b.y - a.y, on = dx * way[0] + dy * way[1], off = Math.abs(dx * way[1] + dy * way[0]); if (p.id === d.of || on <= .5) continue; const c = on + off * 2.2; if (c < low) { low = c; best = p.id; } }
    if (best) { d.tabIndex = -1; const n = dots.get(best); n.tabIndex = 0; n.focus({ preventScroll: false }); }
  });

  /* ---------- the choosers ---------- */
  const word = (id, t, run, label) => h("button", { type: "button", class: "k-word", id, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": label, onclick: run }, t), act = (t, run, id, label) => h("button", { type: "button", class: "ev-act", id, "aria-label": label, onclick: run }, t);
  const told = (X, Y, v = state.value) => { const m = model({ ...v, x: X, y: Y, out: v.out }); return m.only ? "only one hospital" : m.set.length ? `${m.front.length} of ${m.set.length} with none ahead` : "no hospital"; };
  const pick = (on, name_, note, run, cls = "") => h("button", { type: "button", class: `k-row two ${cls}`, "aria-pressed": on === null ? null : String(on), onclick: () => { closeSheet(true); run(); } }, h("span", {}, name_), note ? h("span", { class: "aside" }, note) : null);
  $("#on").onclick = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "Two measures at once" }, SUBJECTS.map((t) => pick(t === subject(state.value), t.name[0].toUpperCase() + t.name.slice(1), told(t.x, t.y), () => state.set({ x: t.x, y: t.y })))));
  const measures = (axis) => (e) => { const v = state.value, off = v[axis === "x" ? "y" : "x"]; let group; openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": axis === "x" ? "Measure across" : "Measure up" }, MEASURES.flatMap((m) => { const r = pick(m.id === v[axis], m.pick, m.id === off ? "on the other axis" : axis === "x" ? told(m.id, off) : told(off, m.id), () => state.set({ [axis]: m.id })); r.disabled = m.id === off; const head = group !== m.group ? [h("p", { class: "group" }, m.group)] : []; group = m.group; return [...head, r]; })), { align: axis === "x" ? "start" : "end" }); };
  /** Why a row is there, when its name does not say so. */
  const reason = (r) => (r.by && r.how !== "number" ? ({ former: "formerly ", holds: "includes ", word: "in ", "part of": "part of " }[r.how] ?? "also called ") + r.by.replaceAll("'", "’") + (r.how === "word" ? " County" : "") : "");
  const standing = (m, x) => (!both(x, m.X, m.Y) ? "no figure" : m.out.has(x.id) ? "taken out" : !m.ins.has(x.id) ? COUNTIES[x.county] : m.over.get(x.id).length ? `${m.over.get(x.id).length} ahead on both` : "none ahead on both");
  const named = (full, why) => (why ? [full, h("small", {}, why)] : full);
  /** Finds the hospitals left out too, so that one of them never leads to another hospital instead. */
  const found = (t, ids) => { if (!t.trim()) return names.matches("", ids); const all = names.matches(t, [...ids, ...OUT.keys()], { words: (id) => (H.has(id) ? [H.get(id).place] : []) }); return OUT.has(all[0]?.id) ? all.filter((r) => OUT.has(r.id) || !r.by) : all; };
  const hospitalsIn = (key) => (e) => {
    const m = model(), by = e.currentTarget, rows = h("div", {}), ids = D.all.map((x) => x.id), fill = (t = "") => { rows.replaceChildren(...(key === "with" && m.other && !t ? [pick(null, "No comparison", "", () => state.set({ with: "" }), "k-act")] : []), ...found(t, ids).filter((r) => key !== "with" || r.id !== m.v.hospital).map((r) => { const o = OUT.get(r.id), why = reason(r); if (o) return h("p", { class: "two left" }, named(o.full, why), h("span", { class: "aside" }, `${o.why}, not compared`)); const x = H.get(r.id); return pick(m.v[key] === x.id, named(x.full, why), standing(m, x), () => (key === "hospital" ? choose(x.id) : state.set({ with: x.id }))); })); if (!rows.childElementCount) rows.append(h("p", { class: "left" }, "No hospital by that name")); };
    const f = find({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: (ev) => fill(ev.target.value) }); fill(); openSheet(by, h("div", { role: "dialog", "aria-label": "Hospitals", class: "long" }, f.el, rows), { focus: f.input, align: G.stack ? "start" : "end" });
  };
  const counties = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "Place" }, [["", "Nine counties around Philadelphia"], ...Object.entries(COUNTIES).sort((a, b) => a[1].localeCompare(b[1])).map(([k, n]) => [k, `${n} County`])].map(([k, n]) => { const m = model({ ...state.value, county: k }), r = pick(k === state.value.county, n, m.only ? "only one hospital" : m.set.length ? `${m.front.length} of ${m.set.length} with none ahead` : "no hospital", () => state.set({ county: k, show: "" })); r.disabled = !m.set.length && k !== state.value.county; return r; })));

  /* ---------- the words ---------- */
  /** The end of the axis the named side lies at. */
  const way = (a) => s("svg", { width: 15, height: 12, viewBox: "0 0 15 12", class: "way", role: "img", "aria-label": a === "x" ? "to the right" : "at the top" }, s("path", { d: a === "x" ? "M4 6.5H14M10.5 3L14 6.5L10.5 10" : "M9 12V2M5.5 5.5L9 2L12.5 5.5" }));
  let openShow = (k) => { state.set({ show: k, list: true }); };
  const number = (n, k, label) => (n ? act(String(n), () => openShow(k), `n-${k}`, label) : String(n));
  function tell(m) {
    const t = subject(m.v), { X, Y, me } = m, alike = X.line.join() === Y.line.join(); $("#on").textContent = t ? t.name : "two measures"; document.title = `No hospital ahead on both: ${t ? t.name : `${X.full.toLowerCase()} and ${Y.full.toLowerCase()}`}`;
    for (const [el, k, a] of [["#xname", X, "x"], ["#yname", Y, "y"]]) $(el).replaceChildren(word(`${a}-word`, axisName(k), measures(a)), h("p", {}, ...(alike ? [] : [...k.line.map((t) => [h("span", {}, t), " "]).flat(), h("br", { class: "turn" })]), h("span", {}, period(D.dates[k.id]), ", ", h("b", {}, k.low ? "lower" : "higher", way(a)))));
    const n = m.front.length, all = m.set.length, taken = m.v.out.map((id) => H.get(id)), anywhere = () => act("Compare all nine counties", () => state.set({ county: "" }), "nine");
    /* One line under the title: how many of whom, where, and without whom. */
    $("#scope").replaceChildren(...(all ? ["True of ", number(n, "front", `${n}, list them`), " of ", number(all, "placed", `${all}, list them`), " open hospitals, "] : m.only ? ["1 open hospital, "] : ["No open hospital with both figures, "]), word("place", m.v.county ? `${COUNTIES[m.v.county]} County` : "nine counties around Philadelphia", counties), alike ? `, ${X.line.join(" ")}` : "", ...(taken.length ? [`, without ${and(taken.map((x) => x.short))} `, act("Put back", () => { state.set({ out: [] }); $("#take")?.focus(); }, "back")] : []));
    if (me && m.other && m.ins.has(me.id) && m.ins.has(m.other.id)) {
      const values = x => `${x.short} ${fig(X, x)} and ${fig(Y, x)}`;
      $("#scope").prepend(h("b", {}, values(me) + " · " + values(m.other)), h("br"));
    }
    $("#scope").append(". Reported differences may reflect chance.");
    const block = h("div", { id: "one" }), chosen = word("hospital", me ? me.short : "Choose a hospital", hospitalsIn("hospital"), me ? `${me.full}. Change the hospital` : null); block.append(h("h2", {}, chosen), me && me.full !== me.short ? h("p", { class: "full" }, me.full) : "");
    const inIt = me && m.ins.has(me.id), rows = [];
    if (me) {
      const outside = both(me, X, Y) && !inIt && !m.out.has(me.id) && m.only !== me;
      const under = (k, x, a) => { const f = x.f[k.id]; return f.v === null ? null : a ? (k.range && f.lo !== null ? `${digits(k, f.lo)}–${digits(k, f.hi)}×` : k.of ? (f.n !== null ? `${f.n.toLocaleString("en-US")} ${k.of}` : null) : null) : both(me, X, Y) ? change(k, me, x) : null; };
      /* How it stands, at the head of its own figures. In a narrow table "on both" is said once, under the two counts. */
      const f0 = frame(), space = (f0.stack ? f0.W - 2 * f0.m : f0.col) - 34 - [X, Y].reduce((n, k) => n + Math.max(wide(fig(k, me), 22), wide(under(k, me, true) ?? "", 13, 400), wide(X.head === Y.head ? k.pick : k.head, 13)), 0), brief = wide(m.ahead.length ? `${m.behind.length || "none"} behind on both` : "None ahead on both", 16) > space;
      const stands = inIt ? [h("span", {}, m.ahead.length ? number(m.ahead.length, "ahead", `${m.ahead.length}, list them`) : "None", brief ? " ahead" : " ahead on both"), " ", h("span", {}, m.behind.length ? number(m.behind.length, "behind", `${m.behind.length}, list them`) : "none", brief ? " behind" : " behind on both"), brief ? [" ", h("span", {}, "on both")] : ""].flat()
        : [h("span", {}, !both(me, X, Y) ? "Not compared" : m.out.has(me.id) ? "Taken out" : m.only === me ? "Nothing to compare" : `Outside ${m.where}`)];
      const line = (x, kind) => { const a = kind === "me"; return h("tr", { class: a ? "me" : kind, "data-row": x.ccn }, h("th", { scope: "row" }, a ? h("span", { id: "stands", role: "status" }, stands) : h("button", { type: "button", onclick: () => choose(x.id), "aria-label": `Choose ${x.full}` }, x.short.replace("/", "/\u200b"))), [X, Y].map((k) => h("td", {}, h("span", { class: x.f[k.id].v === null ? "gone" : null }, fig(k, x)), under(k, x, a) ? h("small", {}, under(k, x, a)) : null))); };
      const group = (t) => h("tr", { class: "group" }, h("th", { colspan: 3, scope: "colgroup" }, t)), room = G?.stack ? 6 : clamp(Math.floor((innerHeight - 610) / 50) - (m.other ? 1 : 0), 1, 6);
      rows.push(line(me, "me"));
      if (m.other) rows.push(group(both(me, X, Y) && both(m.other, X, Y) ? versus(m) : "Compared"), line(m.other, "other"));
      if (inIt) {
        const near = m.ahead.length ? [...m.ahead].sort((a, b) => m.over.get(a.id).length - m.over.get(b.id).length || (X.low ? 1 : -1) * (a.f[X.id].v - b.f[X.id].v)) : (() => { const i = m.front.indexOf(me); return [m.front[i - 1], m.front[i + 1]].filter(Boolean); })(), some = near.filter((x) => x !== m.other), top = some.slice(0, m.ahead.length ? room : 2);
        if (top.length) rows.push(group(m.ahead.length ? `Ahead of ${me.short} on both` : "Next along the edge"), ...top.map((x) => line(x, "ahead")));
        if (some.length > top.length) rows.push(h("tr", { class: "more" }, h("td", { colspan: 3 }, act(`${some.length - top.length} more`, () => openShow("ahead"), "more"))));
      }
      block.append(h("table", {}, h("thead", {}, h("tr", {}, h("td", { id: "margin" }, X.range || Y.range ? "" : "No margin of error given"), [X, Y].map((k) => h("th", { scope: "col" }, X.head === Y.head ? k.pick : k.head, X.range || Y.range ? h("small", {}, k.range ? "and its range" : "no margin of error") : null)))), h("tbody", {}, rows)),
        h("div", { class: "acts" }, word("compare", m.other ? `Compared with ${m.other.short}` : "Compare with another", hospitalsIn("with")), outside || m.only === me && m.v.county ? anywhere() : "", inIt && !m.ahead.length ? act(`Compare without ${me.short}`, () => { state.set({ out: [...m.v.out, me.id] }); $("#back")?.focus(); }, "take") : ""));
    }
    const ghost = m.placed.length > all, dot = (cls, r = 5) => s("svg", { width: 18, height: 16, viewBox: "-9 -8 18 16", class: "km", "aria-hidden": "true" }, s("g", { class: `dot ${cls}` }, s("circle", { class: "face", r })));
    /* The hollow mark on the blue is one entry: both say that a hospital is ahead. The corner is named in the drawing where there is room. */
    const tile = (cls, ...kids) => s("svg", { width: 24, height: 18, viewBox: "-12 -9 24 18", class: "km", "aria-hidden": "true" }, s("rect", { class: cls, x: -12, y: -9, width: 24, height: 18 }), ...kids);
    const keys = h("ul", { id: "key" }, all ? h("li", {}, dot("free", 6.5), "no hospital ahead on both") : null, all ? h("li", {}, tile("ground", s("g", { class: "dot" }, s("circle", { class: "face", r: 4.5 }))), "one or more ahead on both") : null, inIt ? h("li", { id: "k-zone" }, tile("zone"), `${how(X, Y)} than ${me.short} on both`) : null, ghost ? h("li", {}, dot("aside", 4.5), "not compared") : null, m.shut.length ? h("li", {}, dot("shut", 5.5), "closed, not compared") : null, m.missing.length ? h("li", {}, h("span", {}, act(String(m.missing.length), () => openShow("missing"), "n-missing", `${m.missing.length} without both figures, list them`), " without both figures")) : null);
    side.replaceChildren(block, keys);
  }
  /** What the pair is to each other. */
  function versus(m) { const { me, other, X, Y } = m, [a, b] = [X, Y].map((k) => Math.sign((k.low ? 1 : -1) * (me.f[k.id].v - other.f[k.id].v))), say = (n) => (n > 0 ? "ahead" : "behind"); return !a && !b ? "Same on both" : a === b ? `${up(say(a))}${a > 0 ? " of" : ""} ${me.short} on both` : a && b ? "Ahead on one, behind on the other" : `Same on one, ${say(a || b)} on the other`; }

  /* ---------- the list, the source, the download ---------- */
  const no = gap("na", "not compared"), aside = gap("na", "not compared"), tally = (k) => (r) => { const m = last; return !both(r.x, m.X, m.Y) ? no : !m.ins.has(r.id) ? aside : m[k].get(r.id).length; };
  const cell = (a) => (r) => { const f = r.x.f[last[a].id]; return f.v ?? f.gone; }, shown = (a) => (v) => `${digits(last[a], v)}${last[a].unit === " min" ? "" : last[a].unit}`;
  const columns = () => [
    { id: "name", head: "Hospital", value: (r) => r.x.full },
    { id: "x", head: last.X.head === last.Y.head ? last.X.pick : last.X.head, of: last.X.unit === " min" ? "minutes" : last.X.unit === "×" ? "times expected" : "percent", kind: "number", first: last.X.low ? "up" : "down", value: cell("X"), show: shown("X"), always: true, means: `${last.X.who}, ${last.X.adj}, ${period(D.dates[last.X.id])}` },
    { id: "y", head: last.X.head === last.Y.head ? last.Y.pick : last.Y.head, of: last.Y.unit === " min" ? "minutes" : last.Y.unit === "×" ? "times expected" : "percent", kind: "number", first: last.Y.low ? "up" : "down", value: cell("Y"), show: shown("Y"), always: true, means: `${last.Y.who}, ${last.Y.adj}, ${period(D.dates[last.Y.id])}` },
    { id: "by", head: "Ahead on both", unit: ["hospital ahead", "hospitals ahead"], first: "up", value: tally("over"), means: `hospitals ${how(last.X, last.Y)} on both` },
    { id: "behind", head: "Behind on both", unit: ["hospital behind", "hospitals behind"], value: tally("under"), means: `hospitals it is ${how(last.X, last.Y)} than on both` },
    { id: "county", head: "County", value: (r) => r.x.place, record: true }, { id: "parent", head: "Health system", value: (r) => r.x.parent ?? gap("na", "none recorded"), record: true },
  ];
  const counted = (k, x) => (k.n ? [`${axisName(k)}: ${k.n}`, x.f[k.id].v === null ? x.f[k.id].gone : x.f[k.id].n ?? gap("unreported", "not in the file")] : null);
  const ranged = (k, x) => (k.range && x.f[k.id].lo !== null ? [`${axisName(k)}: Medicare’s range`, `${digits(k, x.f[k.id].lo)}× to ${digits(k, x.f[k.id].hi)}×`] : null);
  const hosp = list({ name: "Hospitals", things: ["hospital", "hospitals"], needs: 500, sort: ["by", "up"], keep: true, columns: [{ id: "name", head: "Hospital", value: (r) => r.x.full }, { id: "by", head: "Ahead on both", value: () => 0 }],
    search: (r) => [r.x.short, r.x.ccn, ...r.x.former], where: (id) => dots.get(id), onchoose: (id) => { if (id) choose(id); }, onpoint: (id) => point(id && both(H.get(id), last.X, last.Y) ? id : null, "list"),
    record: (r) => ({ ids: [["Medicare number", r.x.ccn]], facts: [ranged(last.X, r.x), ranged(last.Y, r.x), counted(last.X, r.x), counted(last.Y, r.x), [`${axisName(last.X)}: dates`, period(D.dates[last.X.id])], [`${axisName(last.Y)}: dates`, period(D.dates[last.Y.id])], r.x.veterans ? ["Patients", "veterans only"] : null], links: [["Medicare’s page for this hospital", `https://www.medicare.gov/care-compare/details/hospital/${r.x.ccn}`], [`${last.X.head} row at Medicare, as data`, row(last.X, r.x.ccn)], [`${last.Y.head} row at Medicare, as data`, row(last.Y, r.x.ccn)]] }) });
  const FILTER = { front: (m) => ["hospitals with none ahead on both", m.front], placed: (m) => ["hospitals compared", m.set], ahead: (m) => [`hospitals ahead of ${m.me?.short} on both`, m.ahead], behind: (m) => [`hospitals behind ${m.me?.short} on both`, m.behind], missing: (m) => ["hospitals without both figures", m.missing] };
  function fill(m) {
    const f = m.v.show && FILTER[m.v.show](m), rows = (f ? f[1] : m.here).map((x) => ({ id: x.id, x }));
    hosp.set({ columns: columns(), rows, total: D.all.length, only: f ? { says: `${f[0]}${m.where ? `, ${m.where}` : ""}`, clear: () => state.set({ show: "" }) } : m.where ? { says: m.where, clear: () => state.set({ county: "" }) } : null, chosen: rows.some((r) => r.id === m.v.hospital) ? m.v.hospital : null });
  }
  /** A closed hospital that would be ahead of one with none ahead. */
  function shutLines(m) { return m.shut.map(({ x, over }) => `${x.full}, closed ${MONTH(x.closed)}, would be ahead of ${and(over.map((o) => o.short))} on both.`); }
  const RULE = () => `Ahead on both: ${how(last.X, last.Y)} on each of the two, on the figures as Medicare publishes them. A hospital level on either is not ahead.`;
  /** What is known about margins, for the present two. */
  const NORANGE = () => [...new Set([last.X, last.Y].filter((k) => !k.range).map((k) => (k.set === "death" || k.set === "readm" ? "Medicare’s files read Not Available where a margin for the readmission, death or complication rate would be." : `Medicare’s file has no margin for ${k.full.toLowerCase()}.`)))];
  const WHO = () => `Compared: ${last.set.length} open general and veterans hospitals${last.where ? ` in ${last.where}` : " in nine counties around Philadelphia"} with both figures. A Medicare number can cover more than one campus. Closed, children’s, cancer, psychiatric, rehabilitation and long-term hospitals are left out, and so are hospitals with no Medicare number.`;
  /** The figures to cite, from the state of the page. */
  function citation() {
    const m = last, { X, Y, me, other } = m, all = m.set.length, n = m.front.length, taken = m.v.out.map((id) => H.get(id)), where = m.where || "nine counties around Philadelphia";
    const figs = (x) => [X, Y].map((k) => { const f = x.f[k.id], more = f.v === null ? "" : k.range && f.lo !== null ? ` (range ${digits(k, f.lo)}× to ${digits(k, f.hi)}×)` : f.n !== null && k.of ? ` (${f.n.toLocaleString("en-US")} ${k.of})` : ""; return `${axisName(k).toLowerCase()} ${fig(k, x)}${more}`; }).join(", ");
    const near = m.ahead.length && m.ahead.length <= 5 ? `, ${m.ahead.map((x) => `${x.full}${m.ahead.length < 3 ? ` (${fig(X, x)} and ${fig(Y, x)})` : ""}`).join("; ")},` : "";
    return [
      `${title_()}: ${all ? `${n} of ${all} open hospitals in ${where}${taken.length ? `, without ${and(taken.map((x) => x.full))},` : ""} ${plural(n, "has", "have")} no other hospital ${how(X, Y)} on both: ${and(m.front.map((x) => `${x.full}${lead(m, x).length ? ` (${and(lead(m, x))})` : ""}`))}.` : m.only ? `only ${m.only.full} in ${where} has both figures, so nothing is compared.` : `no open hospital in ${where} has both figures.`}`,
      me ? `${me.full}: ${figs(me)}${m.ins.has(me.id) ? `; ${m.ahead.length || "none"} ahead on both${near || ","} ${m.behind.length || "none"} behind on both` : m.out.has(me.id) ? "; taken out" : both(me, X, Y) && m.only !== me ? `; outside ${m.where}, not compared` : "; not compared"}.` : "",
      other ? `${other.full}: ${figs(other)}.` : "",
      ...[X, Y].map((k) => `${axisName(k)}: ${k.who.startsWith("Medicare") ? k.who : k.who[0].toLowerCase() + k.who.slice(1)}${/(not )?risk-adjusted/.test(k.adj) ? `, ${k.adj.match(/(not )?risk-adjusted/)[0]}` : ""}, ${period(D.dates[k.id])}.`),
      all ? "Any gap counts, with no test of whether it is real." : "", ...shutLines(m),
      `${m.missing.length ? `Left out: ${m.missing.length} open hospitals without both figures, and closed,` : "Left out: closed,"} children’s, cancer, psychiatric, rehabilitation and long-term hospitals, and those with no Medicare number. Centers for Medicare & Medicaid Services, ${and([...new Set([X.set, Y.set])].map(title))}, released November 12, 2026; comparison by The Valley Desk.`,
    ].filter(Boolean).join(" ");
  }
  const title_ = () => { const t = subject(last.v); return t ? t.name[0].toUpperCase() + t.name.slice(1) : `${last.X.full} and ${last.Y.full.toLowerCase()}`; };
  const source = () => { const sets = [...new Set([last.X.set, last.Y.set])]; return { cite: citation(), from: [links(sets.map((k) => [title(k), url(k)])), `Centers for Medicare & Medicaid Services, released November 12, 2026. Snapshot ${SNAPSHOT}.`], counted: [`${last.X.who}.`, `${last.Y.who}.`, RULE(), ...NORANGE(), WHO()], credit: "Data: Centers for Medicare & Medicaid Services." }; };
  function save() {
    const m = last, sets = [...new Set([m.X.set, m.Y.set])], n = (k) => ({ head: `${k.full}: ${k.n ?? "number counted"}`, value: (r) => (r.x.f[k.id].v === null ? r.x.f[k.id].gone : r.x.f[k.id].n ?? gap("unreported", k.n ? "not in the file" : "not published")) }), cols = columns().map((c) => (c.id === "x" ? { ...c, head: `${m.X.full} (${c.of})` } : c.id === "y" ? { ...c, head: `${m.Y.full} (${c.of})` } : c));
    download({ file: `no-hospital-ahead-${m.X.id}-${m.Y.id}`, what: `Hospitals compared on ${m.X.full.toLowerCase()} and ${m.Y.full.toLowerCase()}`, choices: { Place: m.v.county ? `${COUNTIES[m.v.county]} County` : "Nine counties around Philadelphia", "Chosen hospital": m.me?.full ?? "none", "Compared with": m.other?.full ?? "none", "Taken out": m.v.out.length ? and(m.v.out.map((id) => H.get(id).full)) : "none" }, shown: hosp.says, dates: `${m.X.full}, ${period(D.dates[m.X.id])}; ${m.Y.full}, ${period(D.dates[m.Y.id])}`, definitions: [RULE(), WHO(), ...shutLines(m), ...NORANGE()], source: ["Centers for Medicare & Medicaid Services, released November 12, 2026", ...sets.map(url)], columns: [...cols, { head: "Medicare number", value: (r) => r.x.ccn }, { head: "Patients", value: (r) => (r.x.veterans ? "veterans only" : "general") }, n(m.X), n(m.Y), ...[m.X, m.Y].filter((k) => k.range).flatMap((k) => [["lo", "lower"], ["hi", "upper"]].map(([e, w]) => ({ head: `${k.full}: ${w} end of range`, value: (r) => r.x.f[k.id][e] ?? gap("unreported") })))], rows: hosp.rows });
  }
  const acts = corner({ reset: () => state.reset(), source, download: save, list: hosp }); main.append(acts.el);
  hosp.onopen = (is) => { if (state.value.list !== is) state.set(is ? { list: true } : { list: false, show: "" }, { replace: true }); };

  /* ---------- all together ---------- */
  function render(ms = 560) {
    const m = (last = model()); frame(); G ??= frame(); tell(m); measure(m); { const k = $("#k-zone"), named_ = zone(m).lines.length > 0; if (k && named_) { k.remove(); measure(m); } } hovered = null; dress(m); name(m); axes(m); travel(m, ms); fill(m); acts.changed(!state.isDefault());
  }
  state.subscribe((v, changed) => { if (changed && changed.every((k) => k === "list")) { acts.changed(!state.isDefault()); if (v.list !== hosp.isOpen) v.list ? hosp.open(acts.list) : hosp.close(); return; } render(); if (v.list && !hosp.isOpen) hosp.open(acts.list); else if (!v.list && hosp.isOpen) hosp.close(); });
  let W0 = main.clientWidth, H0 = innerHeight; const size = () => { if (main.clientWidth < 200 || main.clientWidth === W0 && innerHeight === H0) return; W0 = main.clientWidth; H0 = innerHeight; render(0); }; new ResizeObserver(size).observe(main); addEventListener("resize", size);
  render(0); if (state.value.list) hosp.open(acts.list, { quiet: true }); render(0); ready();
} catch (e) { fail(e); }
