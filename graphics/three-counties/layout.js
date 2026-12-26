// Where everything stands for one state. Every number here is a resting place; main.js carries the marks from one set to the next.
import { ORDER, MEASURES, YEARS } from "./data.js";
import { COUNTIES } from "../shared/page.js";
import { figure } from "../shared/evidence.js";
const ctx = document.createElement("canvas").getContext("2d");
const known = new Map();
export function wide(text, px, weight = 400) { const k = `${weight}|${px}|${text}`; if (!known.has(k)) { ctx.font = `${weight} ${px}px "IBM Plex Sans", sans-serif`; known.set(k, ctx.measureText(text).width); } return known.get(k); }
export const forget = () => known.clear();

/** The fixed frame for the room there is. Between 560 and 780 high the drawing draws itself closer, so that all ten rows stay in view. */
export function frame(W, tall) {
  const phone = W < 860;
  if (phone) { const M = 20; return { phone, W, H: tall, M, X0: M, X1: W - M - 6, end: W - 8, top: 6, lane: 15, gap: 16, km: 1, name: 16, nameY: 26, year: { x: M, y: 62, x0: 134, x1: W - 34, ruler: 60, lab: 27, roof: 10, floor: 42 }, seat: [0, 1, 2].map((i) => M + (i * (W - 2 * M)) / 3 + (i ? 6 : 0)) }; }
  const H = Math.floor(Math.max(560, Math.min(960, tall))), t = Math.min(1, (H - 560) / 220), at = (a, b) => a + (b - a) * t;
  const M = W >= 1180 ? W * .1 : W >= 980 ? 24 + W * .035 : 28, col = Math.max(218, Math.min(314, W * .246)), X0 = M + col, X1 = W - M - 104, end = W - M;
  const tail = Math.min(250, (end - X0) * .34);
  return { phone, W, H, M, X0, X1, end, t, top: at(0, 4), gap: at(6, 15), foot: at(34, 58), lane: at(10, 13), rim: at(4, 7), name: at(24, 30), nameY: at(38, 39), six: at(46, 60), drop: at(26, 46), seat: [0, 1, 2].map((i) => X0 + (i * (end + 20 - X0)) / 3),
    year: { x: end - 12 - tail - 24, y: at(38, 60), x0: end - 12 - tail, x1: end - 12, ruler: at(44, 76), lab: at(22, 27), roof: at(5, 12), floor: at(33, 60) } };
}

/** Things in a row, each as near its own mark as the others allow. x is where its middle would like to be; rank is the order they stand in. */
function spread(items, lo, hi) {
  const a = [...items].sort((p, q) => p.rank - q.rank || ORDER.indexOf(p.c) - ORDER.indexOf(q.c)), off = [0];
  for (let i = 1; i < a.length; i++) off[i] = off[i - 1] + (a[i - 1].w + a[i].w) / 2;
  const blocks = []; a.forEach((o, i) => { blocks.push({ m: o.x - off[i], n: 1 }); while (blocks.length > 1 && blocks.at(-2).m > blocks.at(-1).m) { const b = blocks.pop(), p = blocks.at(-1); p.m = (p.m * p.n + b.m * b.n) / (p.n + b.n); p.n += b.n; } });
  const z = blocks.flatMap((b) => Array(b.n).fill(b.m)), first = lo + (a[0]?.w ?? 0) / 2, last = hi - (a.at(-1)?.w ?? 0) / 2 - (off.at(-1) ?? 0);
  return new Map(a.map((o, i) => [o.c, Math.max(first, Math.min(last, z[i])) + off[i]]));
}
/** Words broken into lines no wider than the room. */
export function lines(text, room, px, weight) { const out = [""]; for (const w of text.split(" ")) { const next = out.at(-1) ? `${out.at(-1)} ${w}` : w; if (out.at(-1) && wide(next, px, weight) > room) out.push(w); else out[out.length - 1] = next; } return out; }

/** The figure as it is shown. d: decimals, where the difference between two needs one more. */
export const say = (m, x, d = m.least) => (x?.v == null ? "withheld" : m.f(x.v, d));
/** What stands behind the figure: the deaths, the jobs, the dollars. */
export const behind = (m, x) => (x?.modeled ? "modeled rate" : x?.n == null ? "" : figure(x.n, m.count));
/** The same beside the figure, where dollars have to say that they are a total. */
export const stands = (m, x) => (m.count === "$B" && x?.n != null ? `${behind(m, x)} in all` : behind(m, x));
/** At the end of a bar: the figure, and the word when it is modeled. */
export const ending = (m, x) => (x?.modeled ? `${say(m, x)} modeled` : say(m, x));
export const countyToggle = only => only ? "All nine counties" : "Only these three";
/** The lines under the name of the open row. */
export function under(m, v, get, room) {
  if (!m.years.includes(v.year)) return []; const apart = v.gap ? [`${v.gap.apart} highest to lowest`] : [], no = ORDER.filter((c) => get(m.id, c, v.year)?.v == null); if (!no.length) return apart;
  const full = `${9 - no.length} reporting, ${no.map((c) => COUNTIES[c]).join(", ")} withheld`; return [...apart, wide(full, 16) <= room ? full : `${9 - no.length} of 9 reporting`];
}
export const POST = (c) => (c.startsWith("42") ? "PA" : "NJ");
const BESIDE = 13;

/**
 * One row is open: there the three counties stand at their size on the land, over the scale, each tied to its own mark.
 * On every other row they are three bars from zero, the longest on top, and the county of the longest stands at its end.
 * held: the year is in the hand, so the other six leave their names off.
 * order: on a phone the nine keep this order while the year is in the hand.
 */
export function layout({ G, v, get, shapes, held = false, order = null }) {
  const cell = (m, c) => get(m.id, c, v.year), N = MEASURES.length, on = MEASURES.map((m) => m.years.includes(v.year)), open = MEASURES.findIndex((m) => m.id === v.open), M = MEASURES[open], six = ORDER.filter((c) => !v.trio.includes(c)), f = G.phone;
  /* rows without that year fold into one: the open one, or else the first of them */
  const fold = on[open] ? on.indexOf(false) : open, shown = MEASURES.map((_, i) => on[i] || i === fold);
  const px = (m, val, o) => G.X0 + ((G.X1 - G.X0) * val) / (o ? m.max : m.group), size = (c, k) => { const s = shapes.all[c]; return { w: s.w * k, h: s.h * k, fx: (s.w / 2 + s.foot[0]) * k, fy: (s.h / 2 + s.foot[1]) * k }; };
  const S = { rows: [], lane: [[], [], []], flag: [[], [], []], tick: [], fan: [], block: [], thread: [], shape: [], front: [0, 1, 2].map((i) => +(i === v.front)), map: +v.map, year: YEARS.indexOf(+v.year), open, fanO: 1, fold: { o: fold >= 0 ? 1 : 0 } };
  const tallest = Math.max(...v.trio.map((c) => shapes.all[c].h)), byValue = (m, list) => [...list].sort((a, b) => (cell(m, b)?.v ?? -1) - (cell(m, a)?.v ?? -1) || list.indexOf(a) - list.indexOf(b));

  /* how high each row is */
  const closed = shown.filter((s, i) => s && i !== open && i !== fold).length, foldH = 40, gaps = MEASURES.filter((m, i) => shown[i] && MEASURES.slice(0, i).some((q, j) => shown[j] && q.g !== m.g) && (i === 0 || MEASURES[i - 1].g !== m.g)).length;
  let lane = G.lane, pitch, stage;
  if (f) pitch = 3 * lane;
  else { const free = G.H - G.foot - G.top - gaps * G.gap - (fold >= 0 && fold !== open ? foldH : 0); while (lane < 15 && free - closed * (3 * (lane + .5) + G.rim) > 325) lane += .5; pitch = 3 * lane + G.rim; stage = Math.min(on[open] ? 325 : 250, free - closed * pitch); }
  const trioOrder = byValue(M, v.trio), sixOrder = byValue(M, six), PH = 78, RUNG = 36; if (order) { trioOrder.sort((a, b) => order.indexOf(a) - order.indexOf(b)); sixOrder.sort((a, b) => order.indexOf(a) - order.indexOf(b)); } S.order = [...trioOrder, ...sixOrder];
  let y = G.top, seen = null, unit = "";
  MEASURES.forEach((m, i) => {
    const o = i === open, end = o ? m.ending(m.max) + (f && m.own ? ", this row only" : "") : m.ending(m.group), room = f ? G.W - 2 * G.M - (on[i] ? wide(end, 13) + 14 : 0) : G.X0 - G.M - 8, name = lines(m.name, room, 16, o ? 600 : 400);
    if (shown[i] && seen !== null && seen !== m.g) { y += G.gap; unit = ""; } if (shown[i]) seen = m.g;
    const available = f ? G.W - 2 * G.M : room;
    const more = o ? under(m, v, get, available) : [];
    // Keep the toggle on the last line only when it clears the summary and its tap target.
    const toggleBelow = f && o && on[i] && more.length > 0 &&
      wide(more.at(-1), 16) + wide(countyToggle(v.only), 16, 600) + 16 > available;
    const top = y; let h, c, ly;
    if (!shown[i]) { h = 0; c = top; ly = top; }
    else if (f) {
      const nh = name.length * 20; ly = top + 20; c = o ? top + nh + 8 + more.length * 21 + (toggleBelow ? 37 : 0) : top + nh + 8 + pitch / 2;
      h = i === fold && !o ? 50 : o ? (on[i] ? c - top + 3 * PH + 38 + 12 + (v.only ? 0 : 6 * RUNG + 10) : c - top + 3 * PH + 80) : nh + 8 + pitch + 18;
    } else if (o) { h = stage; c = top + h - G.six; ly = c - 8 - 20 * (name.length - 1) - (more.length > 1 ? 14 : 0); if (!on[i]) ly = c + 5.5; }
    else if (i === fold) { h = foldH; c = top + h / 2; ly = c + 5.5; }
    else { h = pitch; c = top + h / 2; ly = c + 5.5 - 9.5 * (name.length - 1); }
    y += h; const label = !on[i] ? "" : o || end !== unit ? end : ""; if (on[i]) unit = end;
    S.rows.push({ top, h, c, ly, open: +o, on: +on[i], show: +shown[i], max: o ? m.max : m.group }); (S.said ??= []).push({ name, more, toggleBelow, end: label, step: o ? 20 : 19 });
  });
  S.floor = y; const R = S.rows[open];

  /* three bars on every closed row, the longest on top. On the open one only their ends are left, on the scale itself */
  MEASURES.forEach((m, i) => {
    const r = S.rows[i], o = i === open, rank = o && f ? trioOrder : byValue(m, v.trio), row = [];
    v.trio.forEach((c, s) => {
      const d = cell(m, c), has = on[i] && d?.v != null, k = rank.indexOf(c), front = s === v.front, x = has ? px(m, d.v, o) : G.X0;
      const L = o ? { x, y: f ? r.c + phoneTop(k) + 62 : r.c, h: f ? 7 : 0, r: f ? 7.5 : 9 + 2.5 * +front, k: +has, w: 0, o: 0 } : { x, y: r.c + (k - 1) * lane, h: lane * .66, r: lane * .47, k: +has, w: +(on[i] && !has), o: +on[i] }; if (!on[i] && !o) L.y = r.c;
      S.lane[s].push(L); if (has) row.push({ s, L, end: x + BESIDE + wide(ending(m, d), 13, front ? 600 : 400), text: say(m, d) });
    });
    if (o && !f) { const q = [...row].sort((a, b) => a.L.x - b.L.x || a.s - b.s); q.forEach((p, k) => { const n = q[k + 1]; if (n && n.L.x - p.L.x < 6) { p.L.y -= 7; n.L.y += 7; } }); }
    /* whose bar is longest: its outline stands at the end. Two that show the same figure both do */
    const best = row.length > 1 && !o ? byValue(m, v.trio).map((c) => row.find((q) => q.s === v.trio.indexOf(c))).filter(Boolean) : [], kf = Math.min(.72, (pitch - 6) / 56); let fx = Math.max(0, ...row.map((q) => q.end)) + 11;
    v.trio.forEach((c, s) => { const is = best.some((q) => q.s === s && q.text === best[0].text), z = size(c, kf), at = is ? fx + z.w / 2 : (S.lane[s][i].x + 40); if (is) fx += z.w + 6; S.flag[s].push({ x: at, y: r.c, s: is ? kf : .05, o: +is }); });
    if (best.length && !S.high && !f && fx + 8 + wide("Highest of the three", 13) < G.X1) S.high = { x: fx + 6, y: r.c + 4.5, o: 1 };
    S.tick.push(ORDER.map((c) => { const d = cell(m, c), has = on[i] && d?.v != null; return { x: has ? px(m, d.v, o) : G.X0, k: +has, six: +(o && six.includes(c) && !v.only) }; }));
  });
  S.high ??= { x: G.X1, y: S.rows[open].c, o: 0 };

  /* the three counties */
  function phoneTop(k) { return k * PH + (k > trioOrder.indexOf(v.trio[v.front]) ? 38 : 0); }
  const values = v.trio.map((c) => (on[open] ? say(M, cell(M, c), v.places) : "")), counts = v.trio.map((c) => (on[open] ? stands(M, cell(M, c)) : "")), acts = (s) => (s === v.front ? wide(`Replace ${COUNTIES[v.trio[s]]}`, 16) + 6 : 0);
  if (f) v.trio.forEach((c, s) => { const k = trioOrder.indexOf(c), z = size(c, G.km), t = R.c + phoneTop(k), tx = 82; S.block.push({ x: G.M, y: t + 18, tx, vy: 25, vs: 22, cx: wide(values[s], 22, 600) + 8, cy: 25, ax: 0, ay: 73, ns: 16, k: G.km, sx: 34, sy: t + 28, z }); });
  else {
    const zone = R.c - G.drop - (R.top + G.nameY + 8), most = Math.min(2.4, zone / tallest), lo = G.X0 - 2, hi = G.end + 30;
    const tries = [[38, G.name, 1], [34, 28, .9], [30, 25, .82], [28, 24, .72], [26, 22, .62], [24, 21, .54], [22, 20, .48]].map(([vs, ns, k]) => ({ vs, ns: Math.min(ns, G.name), k: most * k })), room = zone > 128 ? tries : tries.slice(1);
    const measure = (q) => v.trio.map((c, s) => { const z = size(c, q.k), held = values[s] === "withheld", vs = held ? 22 : q.vs, head = wide(COUNTIES[c], q.ns, s === v.front ? 600 : 400) + 8 + wide(POST(c), 13), tx = z.w + 13, w = Math.max(head, tx + Math.max(wide(values[s], vs, 600), wide(counts[s], 13), acts(s))) + 22; return { ...q, vs, c, z, tx, w }; });
    let set, q; for (q of room) { set = measure(q); if (set.reduce((t, b) => t + b.w, 0) <= hi - lo) break; }
    const at = spread(set.map((b, s) => { const d = cell(M, b.c), has = on[open] && d?.v != null; return { c: b.c, w: b.w, rank: on[open] ? (has ? d.v : -1) : s, x: on[open] ? (has ? px(M, d.v, true) - b.z.fx : G.X0) + b.w / 2 : G.seat[s] + b.w / 2 }; }), lo, hi);
    set.forEach((b) => { const x = at.get(b.c) - b.w / 2, foot = R.c - G.drop, top = R.top + G.nameY + 8; S.block.push({ x, y: R.top + G.nameY, tx: b.tx, vy: 6 + q.vs, vs: b.vs, cx: 0, cy: 6 + q.vs + 18, ax: b.tx, ay: 6 + q.vs + 18 + (zone > 118 ? 27 : 22), as: zone > 118 ? 29 : 23, ns: b.ns, k: b.k, sx: b.z.w / 2, sy: Math.min(foot - b.z.h / 2, Math.max(top + b.z.h / 2, foot - b.z.h / 2)), z: b.z }); });
  }
  S.block.forEach((b, s) => { b.o = +on[open]; if (v.map) Object.assign(b, { x: G.seat[s], y: G.nameY, ns: G.name, o: 0 }); });
  v.trio.forEach((c, s) => { const b = S.block[s], L = S.lane[s][open], x0 = b.x + b.z.fx, y0 = b.sy - b.z.h / 2 + b.z.fy - 2; S.thread.push({ x0: f ? b.x : x0, y0: f ? L.y : y0, x1: f ? b.x : L.x, y1: L.y, o: +(!f && on[open] && L.k && !v.map) }); });

  /* all nine on the open row: the three beside their outlines, the other six under the scale, or on a phone down it */
  const others = six.map((c) => { const d = cell(M, c), says = on[open] ? say(M, d, v.places) + (d?.modeled && !f ? " modeled" : "") : ""; return { c, d, rank: d?.v ?? -1, x: d?.v == null ? G.X0 : px(M, d.v, true), says, w: Math.max(wide(COUNTIES[c], 13), wide(says, 13)) + 13 } });
  const slots = f ? null : spread(others, G.X0 - 4, G.end + 14), tight = !f && others.reduce((t, q) => t + q.w, 0) > G.end + 18 - G.X0;
  S.fan = ORDER.map((c) => {
    const s = v.trio.indexOf(c); if (s >= 0) { const b = S.block[s], w = Math.max(wide(values[s], b.vs, 600), 40), wc = wide(counts[s], 13); return { x: b.x + b.tx, vy: b.y + b.vy, vs: b.vs, cx: b.x + b.tx + b.cx, cy: b.y + b.cy, bx: b.x + b.tx - 6, by: b.y + b.vy - b.vs * .86, bw: (f ? w + 8 + wc : Math.max(w, wc)) + 12, bh: f ? 30 : b.cy - b.vy + b.vs * .86 + 6, o: b.o, tx: 0, ty: 0, nx: 0, ny: 0 }; }
    const q = others.find((z) => z.c === c), has = q.d?.v != null, o = +(on[open] && !v.only && !held && !v.map && (!tight || !has));
    if (!f) { const x = slots.get(c); return { x, vy: R.c + G.six - 6 - (G.t < .5 ? 1 : 0), vs: 13, cx: x, cy: R.c + G.six - 6 - 32, nx: x, ny: R.c + G.six - 21, bx: x - q.w / 2, by: R.c + G.six - 37, bw: q.w, bh: 37, tx: has ? q.x : x, ty: R.c, o }; }
    const Y = R.c + phoneTop(3) + 10 + RUNG * (sixOrder.indexOf(c) + .5), nw = wide(COUNTIES[c], 16), vw = wide(q.says, 16), right = q.x + 12 + nw + 8 + vw < G.end, x = !has ? G.X0 + 8 : right ? q.x + 12 : q.x - 12 - nw - 8 - vw; return { x: x + nw + 8, vy: Y + 5.5, vs: 16, cx: x + nw + 16 + vw, cy: Y + 5, nx: x, ny: Y + 5.5, bx: 8, by: Y - RUNG / 2, bw: G.W - 16, bh: RUNG, tx: q.x, ty: Y, o: +(on[open] && !v.only && !v.map), stop: right || !has ? q.x : x - 7 };
  });
  S.held = +held;

  /* the open measure through its years, over the year line. A year without a figure lends its neighbour's height, unseen, so that a line can grow into it. */
  { const Y = G.year; S.past = v.trio.map((id) => YEARS.map((y) => { const has = get(M.id, id, y)?.v != null, near = has ? y : M.years.filter((q) => get(M.id, id, q)?.v != null).reduce((a, b) => (a == null || Math.abs(b - y) < Math.abs(a - y) ? b : a), null), d = near == null ? null : get(M.id, id, near).v; return { y: d == null ? Y.floor : Y.floor - ((Y.floor - Y.roof) * d) / M.max, k: +has, q: +!!(has && get(M.id, id, y).modeled) }; })); }

  /* nine shapes: three stand on the open row, the rest are folded into their marks; or all nine stand together as the region */
  const floor = f ? Math.max(560, G.H - 104) : G.H - 56, up = f ? 206 : G.nameY + 26, box = f ? { x: G.W / 2, y: (up + floor) / 2 - 28, w: G.W - 16, h: floor - up - 56 } : { x: (G.X0 + 40 + G.end) / 2, y: (up + floor) / 2, w: G.end - G.X0 - 40, h: floor - up }, big = Math.min(box.w / shapes.w, box.h / shapes.h);
  S.shape = ORDER.map((c, j) => { const sh = shapes.all[c], s = v.trio.indexOf(c), b = S.block[s]; if (v.map) return { x: box.x + (sh.cx - shapes.cx) * big, y: box.y + (sh.cy - shapes.cy) * big, s: big, o: 1 }; if (s >= 0) return { x: b.x + b.sx, y: b.sy, s: b.k, o: 1 }; return { x: S.fan[j].tx, y: S.fan[j].ty, s: .06, o: 0 }; });
  const F = S.rows[Math.max(0, fold)]; S.fold = { o: fold >= 0 ? 1 : 0, x: G.X0, y: f ? (fold === open ? R.c + 3 * PH + 38 + 20 : F.top + 42) : F.c + 5.5 };
  S.tall = f ? (v.map ? floor : y + 14) : G.H - G.foot + 10;
  return S;
}

/** Everything part of the way from one state to another. */
export function between(a, b, t) {
  if (typeof b === "number") return typeof a === "number" ? a + (b - a) * t : b;
  if (Array.isArray(b)) return b.map((x, i) => between(a?.[i], x, t));
  if (b && typeof b === "object") { const o = {}; for (const k in b) o[k] = between(a?.[k], b[k], t); return o; }
  return b;
}
