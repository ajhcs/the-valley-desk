// The drawing: the glass over the streets, the ring of walls around it, and the city it is held over.
import { layer } from "../shared/page.js";
import { meets, mainRoads, smallRoads } from "./ground.js";

/** The page's own column is this share of the width the drawing is laid out in; the rest is its two margins. */
export const COLUMN = .844;
/** Where the glass stands across a wide window, how large it is, and whether the words beside it still have room. It gives up a little size for them before the page is laid out for a narrow window. */
export const MID = .62;
export function glassFor(W, H) { const r = Math.min(H * (H < 700 ? .31 : .325), W * .212), fits = (W * MID - 146 - W * .078 - 215) / 1.36; return fits >= r * .85 ? { r: Math.min(r, fits), tight: false, x: W * MID } : { r, tight: true, x: W * .6 }; }
const TAU = Math.PI * 2, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), mix = (a, b, t) => a + (b - a) * t;
const STOPS = [0, 6, 15, 27, 44]; // one scale of blue for every measure and age, so a shade always means the same share

/** Places everything for a window. The ring's handle is at nine o'clock on a wide window, with the city below it, and at six on a phone, under the thumb.
 * way is the direction of the next bar along the ring: up from the handle, or to its right on a phone. pt is one point of jump, in pixels, on the ring; wall the same in the glass. */
export function layout(W, H, base, phone, V = W, x0 = 0, high = H) {
  if (phone) {
    const r = Math.min((W - 70) / 2, 250), top = base + 14, L = { x: W / 2, y: top + r }, pt = r * .0094;
    return { W, H, phone, r, L, pt, gap: 18, hand: Math.PI / 2, way: -1, step: (10.5 * Math.PI) / 180, sway: .19, bar: 11, wall: r * .0024, sizes: r > 200 ? [64, 38] : [38], less: [22, 13], small: 16, tag: 16, plan: { x: W / 2, w: W * .72, top: 0, bottom: 0 } };
  }
  const { r, tight, x: X } = glassFor(V, high), L = { x: x0 + X, y: tight ? Math.max(high * .48, base) : H * (H < 700 ? .465 : .47) }, x = x0 + V * (V < 1200 ? .175 : .17);
  return { W, H, phone, r, L, pt: r * .00822, gap: Math.round(r * .075) + 6, small13: V < 1100 || H < 640, tight, way: 1, hand: Math.PI, step: TAU / 24, sway: Math.PI / 12, bar: Math.max(8, r * .036), wall: r * .00198, sizes: r > 190 ? [64, 38] : [38], less: r > 160 ? [38, 16] : [22, 13], small: r > 190 ? 22 : 16, tag: 16, plan: { x, w: V * .2, top: L.y + Math.min(92, H * .13), bottom: H - 61 } };
}
/** Twelve bars or more close the ring. Fewer stand as a fan about the handle, and there the handle goes to the bar. */
export const spacing = (l, n) => { const round = n >= 12; return { round, step: round && !l.phone ? TAU / n : l.step }; };
const lean = (l, d) => (d.round || !d.list.length ? 0 : clamp((d.turn - (d.list.length - 1) / 2) * d.step, -l.sway, l.sway) * l.way);

let ink = null;
/** Reads the page's own colors, so that light and dark come from one place. */
export function colors() {
  const probe = Object.assign(document.createElement("i"), { style: "transition: none !important" }), c = document.createElement("canvas").getContext("2d", { willReadFrequently: true }); layer().append(probe);
  const rgb = (v) => { probe.style.color = `var(--${v})`; c.clearRect(0, 0, 1, 1); c.fillStyle = getComputedStyle(probe).color; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); }, css = (a) => `rgb(${a})`;
  const map = [0, 1, 2, 3, 4].map((i) => rgb(`map-${i}`)), paper = rgb("paper"), text = rgb("text"), wall = rgb("alternate-4"), brick = rgb("alternate-3");
  ink = { map, paper: css(paper), text: css(text), textRgb: text, paperRgb: paper, land: css(rgb("land")), deep: css(rgb("land-2")), water: css(rgb("water")), park: css(rgb("park")), wallRgb: wall, brickRgb: brick, wall: css(wall), brick: css(brick), blue: rgb("viz-3") }; probe.remove(); hatch = null; return ink;
}
export function shade(p) { let i = 0; while (i < 3 && p > STOPS[i + 1]) i++; const t = clamp((p - STOPS[i]) / (STOPS[i + 1] - STOPS[i]), 0, 1); return ink.map[i].map((v, k) => Math.round(mix(v, ink.map[i + 1][k], t))); }
const light = (c) => { const [r, g, b] = c.map((v) => ((v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b + .05; };
/** The word color that reads best on a share's own blue, by contrast ratio. */
export const over = (p) => { const g = light(shade(p)), of = (c) => { const v = light(c); return Math.max(v, g) / Math.min(v, g); }; return of(ink.paperRgb) > of(ink.textRgb) ? "var(--paper)" : "var(--text)"; };

let hatch = null;
/** Not known: the paper of the page with the faintest lines. */
function hatching(g) { if (hatch) return hatch; const c = document.createElement("canvas"); c.width = c.height = 16; const h = c.getContext("2d"); h.fillStyle = `rgb(${ink.map[0]})`; h.fillRect(0, 0, 16, 16); h.strokeStyle = `rgba(${ink.blue},.2)`; h.lineWidth = 1.4; h.beginPath(); for (const o of [-16, 0, 16]) { h.moveTo(o - 2, 18); h.lineTo(o + 18, -2); } h.stroke(); return (hatch = g.createPattern(c, "repeat")); }

/* ---------- what stands where at this instant ----------
 * S: { l, ground, cam: { x, y, w }, rest: the width the glass comes down to, plan: { x, y, k, px, py }, atlas: 0 to 1, how far the city has opened out to the nine counties,
 *      to: { all, list, county, step, round, turn, base }, was: what was on screen when the last change began, t: how far the page has gone from was to to }
 */
const slot = (d, i, turn = d.turn) => { let k = i - turn; if (d.round) { const n = d.list.length; k = ((k % n) + n * 1.5) % n - n / 2; } return k; };
/** The bars. Every place on the ring keeps its seat through a change of measure, age or county: its wall grows or sinks to the new height, open walls fill, and nothing passes anything. */
export function seats({ l, to, was, t }) {
  const step = t < 1 && was.seats.length ? mix(was.step, to.step, t) : to.step, turned = tilt({ l, to, was, t }), out = new Map();
  to.list.forEach((x, i) => { const at = Math.round(slot(to, i, to.base)); out.set(at, { key: x.key, i, a: slot(to, i) * step * l.way + turned, near: Math.abs(slot(to, i)), d: x.d, sure: x.sure > 0 ? 1 : 0, test: x.test, rank: x.rank }); });
  if (t < 1) { const old = new Map(was.seats.map((x) => [x.at, x])); for (const [at, x] of out) { const o = old.get(at); x.d = mix(o?.d ?? 0, x.d, t); if (o) x.sure = mix(o.sure, x.sure, t); old.delete(at); } for (const [at, o] of old) out.set(at, { ...o, key: "", i: -1, rank: 0, a: at * step * l.way + turned, near: Math.abs(at), d: o.d * (1 - t) }); }
  return [...out].map(([at, x]) => ({ ...x, at }));
}
/** The walls on the ground: the same heights, each on its own street. */
export function stand({ to, was, t }) {
  const out = new Map(), on = to.list[nearest(to)]?.key; for (const x of to.list) out.set(x.key, { b: x.b, key: x.key, d: x.d * (t < 1 ? t : 1), sure: x.sure > 0 ? 1 : 0, on: x.key === on });
  if (t < 1) for (const x of was.walls) { const n = out.get(x.key); if (n) { n.d += x.d * (1 - t); n.sure = mix(x.sure, n.sure, t); } else out.set(x.key, { ...x, on: false, d: x.d * (1 - t) }); }
  return [...out.values()];
}
export const nearest = (d) => { const n = d.list.length; return n ? ((Math.round(d.turn) % n) + n) % n : -1; };
/** The share of one tract now, between the old measure and the new. */
export const share = ({ to, was, t }, i) => { const A = was.all[i], B = to.all[i]; return t < 1 && A.ok && B.ok ? mix(A.p, B.p, t) : (B.ok ? B : A).p; };
/** How far the handle stands from its own place, in a fan. */
export const tilt = ({ l, to, was, t }) => (t < 1 ? mix(was.tilt, lean(l, to), t) : lean(l, to));
/** Holds what is on screen, so that the next change starts from there. */
export const freeze = (S) => ({ step: S.to.step, tilt: tilt(S), seats: seats(S).map((x) => ({ at: x.i < 0 ? x.at : Math.round(slot(S.to, x.i)), d: x.d, sure: x.sure, test: x.test })), walls: stand(S), county: S.to.county, jump: S.jump ?? 0, all: S.t >= 1 ? S.to.all : S.to.all.map((B, i) => ({ ok: S.t < .5 ? S.was.all[i].ok : B.ok, p: share(S, i) })) });

/** Draws all of it. tags are the words now on the ground: the small streets stop short of them, as on any map. */
export function draw(g, S, dpr, tags) {
  const { l } = S; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, l.W, l.H); const walls = stand(S); city(g, S, walls); ring(g, S); glass(g, S, walls, tags);
}
function ring(g, S) {
  const { l, hover } = S, r0 = l.r + l.gap;
  // The bars stand on a rim of their own, clear of the ground: they are an order, not places on the map.
  if (S.to.round) { g.save(); g.strokeStyle = `rgb(${ink.brickRgb})`; g.lineWidth = 1.25; g.beginPath(); if (l.phone) g.arc(l.L.x, l.L.y, r0 - 1, Math.PI * .1, Math.PI * .9); else g.arc(l.L.x, l.L.y, r0 - 1, 0, TAU); g.stroke(); g.restore(); }
  for (const b of seats(S)) {
    if (Math.abs(b.a) > Math.PI + .01) continue; const close = clamp(1 - b.near, 0, 1), w = l.bar * (1 + close * .8), a = l.hand + b.a, lit = Math.max(close, hover && hover === b.key ? 1 : 0), none = b.test === "none", h = none ? w : b.d * l.pt; if (h < .4 && !b.rank) continue;
    // On a phone a wall is let go before the edge of the screen would cut it.
    const reach = l.phone ? clamp((l.W / 2 - 14 - Math.abs(Math.cos(a)) * (r0 + h) - w / 2) / 14, 0, 1) * clamp((Math.sin(a) - .25) * 6, 0, 1) : 1; if (!reach) continue;
    g.save(); g.globalAlpha = reach; g.translate(l.L.x, l.L.y); g.rotate(a); const color = `rgb(${ink.brickRgb.map((v, k) => Math.round(mix(v, ink.wallRgb[k], lit)))})`; if (none) unknown(g, r0, -w / 2, w, color); else wallAt(g, r0, -w / 2, h, w, b.sure, color, 1.75 + close * .75, b.test === "within"); g.restore();
    // Each bar says its place in the order. The chosen one says it on the handle.
    // Where the handle would cover the number, it stands beside its bar, on the side away from the handle, at the first place that is clear.
    const G = S.grasp, clear = ([x, y]) => !G || Math.abs(x - G.x) > G.hw + 11 || Math.abs(y - G.y) > G.hh + 10, off = (b.a > 0 ? 1 : -1) * (w / 2 + 11), spot = (out, side) => [l.L.x + Math.cos(a) * out - Math.sin(a) * side, l.L.y + Math.sin(a) * out + Math.cos(a) * side], first = b.rank === 1, tip = r0 + h + (Math.abs(Math.cos(a)) > .5 ? 13 + (first ? 16 : 0) : 11), [X, Y] = [spot(tip, 0), ...[-6, -16, -28, -42, -58].map((d) => spot(Math.max(r0 + 6, r0 + h + d), off))].find(clear) ?? spot(r0 + 6, off); if (b.rank && close < .9) { g.save(); g.globalAlpha = reach * (1 - close); g.fillStyle = ink.text; g.font = `${lit ? 600 : 400} 13px "Desk Plex", sans-serif`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(first && !l.phone ? "Rank 1" : b.rank, X, Y + 1); g.restore(); }
  }
}
/** A sure jump is a solid wall. One that may be chance is only its outline. */
/** No reliable rate on one side, so no height either: the hatching of the ground, at the foot of the bar. */
function unknown(g, x, y, w, color) { g.fillStyle = ink.paper; g.fillRect(x, y, w, w); g.strokeStyle = color; g.lineWidth = 1.25; g.strokeRect(x + .6, y + .6, w - 1.2, w - 1.2); g.beginPath(); g.moveTo(x, y + w); g.lineTo(x + w, y); g.stroke(); }
function wallAt(g, x, y, w, h, sure, color, line, loose) { if (loose && w > 8) { g.strokeStyle = color; g.lineWidth = 1.25; g.setLineDash([3, 3]); g.strokeRect(x + .6, y + .6, Math.max(0, w - 1.2), h - 1.2); g.setLineDash([]); return; } g.fillStyle = color; g.fillRect(x, y, w, h); if (sure < 1 && w > line * 2) { g.globalAlpha *= 1 - sure; g.fillStyle = ink.paper; g.fillRect(x + line, y + line, w - 2 * line, h - 2 * line); } }
function city(g, S, walls) {
  const { l, ground, plan, to, was, t, cam, atlas } = S, k = plan.k; g.save(); g.translate(plan.px, plan.py); g.scale(k, k); g.translate(-plan.x, -plan.y); g.lineJoin = "round";
  // Counties that join come in once the city has drawn back enough to make room, and those that leave are gone before it comes close.
  const seen = new Map(), late = (v) => clamp((v - .4) / .6, 0, 1); for (const f of ground.counties.keys()) { const A = !was.county || f === was.county, B = !to.county || f === to.county, a = Math.max(t >= 1 ? +B : A && B ? 1 : B ? late(t) : A ? late(1 - t) : 0, late(atlas)); if (a > 0) seen.set(f, a); }
  for (const [f, a] of seen) {
    const v = ground.counties.get(f); g.globalAlpha = a; g.fillStyle = atlas > 0 && (S.point === f || (atlas > .5 && to.county === f)) ? ink.deep : ink.land; g.fill(v.path, "evenodd"); g.save(); g.clip(v.path, "evenodd"); g.fillStyle = ink.water; for (const w of ground.water) if (((w.box[2] - w.box[0]) * k > 5 || (w.box[3] - w.box[1]) * k > 5) && w.box[0] < v.box[2] && w.box[2] > v.box[0] && w.box[1] < v.box[3] && w.box[3] > v.box[1]) g.fill(w.path); g.restore();
  }
  g.strokeStyle = ink.paper; g.lineWidth = 1.5 / k; if (seen.size > 1) for (const [f, a] of seen) { g.globalAlpha = a; g.stroke(ground.counties.get(f).path); }
  g.lineCap = "round"; for (const b of walls) { const lit = S.hover === b.key; if (b.on && t >= 1) continue; g.globalAlpha = clamp(b.d / 3, 0, 1) * (1 - .55 * atlas); g.strokeStyle = lit ? ink.wall : ink.brick; g.lineWidth = (lit ? 4.5 : 2.5) / k; g.stroke(b.b.path); } g.globalAlpha = 1;
  const on = walls.find((b) => b.on), plain = 1; if (S.hover && !walls.some((b) => b.key === S.hover)) { const b = ground.byKey.get(S.hover); if (b) { g.strokeStyle = ink.wall; g.lineWidth = 4.5 / k; g.stroke(b.path); } } if (on) { g.strokeStyle = ink.wall; g.lineWidth = 4 / k; g.stroke(on.b.path); } if (S.start) { g.globalAlpha = 1; g.fillStyle = ink.text; g.beginPath(); g.arc(S.start.x, S.start.y, 4.5 / k, 0, TAU); g.fill(); } g.restore(); if (!on) return;
  // The small circle is the glass itself, at the size of the city, and the thread is what holds it.
  const x = plan.px + (cam.x - plan.x) * k, y = plan.py + (cam.y - plan.y) * k, r = Math.max(10, (cam.w / 2) * k); g.strokeStyle = ink.text; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke();
  if (S.stem && S.stem.to > S.stem.y + 1) { g.lineWidth = 2; g.beginPath(); g.moveTo(S.stem.x, S.stem.y); g.lineTo(S.stem.x, S.stem.to); g.stroke(); g.globalAlpha = 1; }
  const T = S.thread; if (!T || atlas >= 1) return; const d = Math.hypot(T.x - x, T.y - y); if (d <= r + 4) return; g.lineWidth = 1; g.globalAlpha = 1 - atlas; g.beginPath();
  // The thread passes behind the words beside the glass, and there is none while the map is open.
  if (S.words) { g.save(); for (const q of S.words) { g.beginPath(); g.rect(0, 0, l.W, l.H); g.rect(...q); g.clip("evenodd"); } g.beginPath(); } g.moveTo(x + ((T.x - x) / d) * r, y + ((T.y - y) / d) * r); g.lineTo(T.x, T.y); g.stroke(); if (S.words) g.restore(); g.globalAlpha = 1;
}
function glass(g, S, walls, tags) {
  const { l, ground, cam, to, was, t } = S, k = (2 * l.r) / cam.w, w = cam.w / 2; g.save(); g.beginPath(); g.arc(l.L.x, l.L.y, l.r, 0, TAU); g.clip(); g.fillStyle = ink.land; g.fillRect(l.L.x - l.r, l.L.y - l.r, 2 * l.r, 2 * l.r);
  g.translate(l.L.x, l.L.y); g.scale(k, k); g.translate(-cam.x, -cam.y); const seen = (b) => meets(b, cam.x, cam.y, w), pat = hatching(g); pat.setTransform(new DOMMatrix().scale(.75 / k)); g.lineJoin = "round";
  for (const q of ground.tracts) {
    if (!seen(q.box)) continue; if (q.apart) { g.fillStyle = q.park ? ink.park : ink.land; g.fill(q.path, "evenodd"); continue; } const A = was.all[q.i], B = to.all[q.i];
    if (t >= 1 || (A.ok && B.ok)) { g.fillStyle = B.ok ? `rgb(${shade(t >= 1 ? B.p : mix(A.p, B.p, t))})` : pat; g.fill(q.path, "evenodd"); }
    else { g.fillStyle = A.ok ? `rgb(${shade(A.p)})` : pat; g.fill(q.path, "evenodd"); if (A.ok !== B.ok) { g.globalAlpha = t; g.fillStyle = B.ok ? `rgb(${shade(B.p)})` : pat; g.fill(q.path, "evenodd"); g.globalAlpha = 1; } }
  }
  g.strokeStyle = ink.water; g.fillStyle = ink.water; g.lineWidth = .8 / k; for (const q of ground.water) if (seen(q.box)) { g.fill(q.path); g.stroke(q.path); }
  // Main roads always, over the rivers they cross; small streets only once the glass is down among them.
  const fine = clamp((24 - cam.w) / 8, 0, 1); let fresh = false; g.strokeStyle = ink.paper; g.lineCap = "round";
  if (fine) for (const c of smallRoads()) { const up = clamp((performance.now() - c.at) / 350, 0, 1); if (up < 1) fresh = true; g.globalAlpha = .6 * fine * up; g.lineWidth = clamp(.045 * k, .7, 4) / k; for (const q of c.tiles) if (seen(q.box)) g.stroke(q.path); }
  // Small streets stop short of the words. A main road runs on past them, and stops only where the words must stand on it.
  const clear = (list) => { for (const m of list) { g.save(); g.globalAlpha = m.show; g.fillStyle = m.on < 0 ? ink.water : !to.all[m.on].ok ? pat : `rgb(${shade(share(S, m.on))})`; g.translate(m.x, m.y); g.rotate(m.a ?? 0); g.beginPath(); g.roundRect(-m.w, -m.h, 2 * m.w, 2 * m.h, 4 / k); g.fill(); g.restore(); } };
  clear(tags.filter((m) => !m.cross)); g.globalAlpha = .9 * clamp((150 - cam.w) / 60, .3, 1); g.lineWidth = clamp(.11 * k, .8, 8) / k; for (const q of mainRoads()) if (seen(q.box)) g.stroke(q.path); g.globalAlpha = 1;
  clear(tags.filter((m) => m.cross));
  // Every tract has its outline. The two in hand have theirs in ink, so that what each share covers is plain.
  g.lineJoin = "round"; g.strokeStyle = ink.text; g.globalAlpha = .3 * clamp((60 - cam.w) / 30, 0, 1); g.lineWidth = 1 / k; if (g.globalAlpha) for (const q of ground.tracts) if (seen(q.box)) g.stroke(q.path);
  const pair = to.list[nearest(to)]; if (pair) { g.globalAlpha = clamp(1 - 2.4 * Math.abs(to.turn - Math.round(to.turn)), 0, 1) * (t < 1 ? t : 1); g.lineWidth = 2.5 / k; for (const i of [pair.b.a, pair.b.b]) g.stroke(ground.tracts[i].path); } g.globalAlpha = 1;
  // The walls: as thick as the jump, solid or open as on the ring, all on one scale. They sink only while the glass is high.
  g.lineCap = "butt"; g.lineJoin = "miter"; g.miterLimit = 3; const grow = clamp((S.rest / cam.w) * 1.15, .3, 1);
  for (const b of walls.filter((x) => seen(x.b.box)).sort((x, y) => x.on - y.on)) {
    const lit = b.on || S.hover === b.key, full = Math.max(b.d < 1 ? 0 : 1.6, b.d * l.wall * grow); if (!full) continue; g.strokeStyle = lit ? ink.wall : ink.brick; g.lineWidth = full / k; g.stroke(b.b.path);
    if (b.sure < 1 && full > 4) { g.globalAlpha = 1 - b.sure; g.strokeStyle = ink.paper; g.lineWidth = (full - (b.on ? 4 : 3)) / k; g.stroke(b.b.path); g.globalAlpha = 1; }
  }
  const near = clamp((70 - cam.w) / 25, 0, 1); if (near) for (const q of S.sites ?? []) if (Math.hypot(q.x - cam.x, q.y - cam.y) < w) clinic(g, q.x, q.y, 1 / k, near);
  if (S.start && Math.hypot(S.start.x - cam.x, S.start.y - cam.y) < w) { g.fillStyle = ink.text; g.strokeStyle = ink.paper; g.lineWidth = 2 / k; g.beginPath(); g.arc(S.start.x, S.start.y, 6 / k, 0, TAU); g.fill(); g.stroke(); }
  g.restore(); g.strokeStyle = ink.text; g.lineWidth = 2; g.beginPath(); g.arc(l.L.x, l.L.y, l.r, 0, TAU); g.stroke(); S.fresh = fresh;
}
/** A health center: a cross on a small square of paper, the same size at any height. */
function clinic(g, x, y, u, a) { g.save(); g.globalAlpha = a; g.translate(x, y); g.scale(u, u); g.fillStyle = ink.text; g.fillRect(-8, -8, 16, 16); g.fillStyle = ink.paper; g.fillRect(-1.75, -5, 3.5, 10); g.fillRect(-5, -1.75, 10, 3.5); g.restore(); }
/** The straightest way over a map for the eye: out, across and in, as van Wijk and Nuij worked it out. Returns the path and its length. */
export function fly(p, q) {
  const R = 1.3, dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy;
  if (d2 < 1e-6) { const s = Math.log(q.w / p.w) / R; return { len: Math.abs(s), at: (t) => ({ x: q.x, y: q.y, w: p.w * Math.exp(R * t * s) }) }; }
  const d = Math.sqrt(d2), f = (w0, w1, s) => { const b = (w1 * w1 - w0 * w0 + s * R ** 4 * d2) / (2 * (s > 0 ? w0 : w1) * R * R * d); return Math.log(Math.sqrt(b * b + 1) - b); }, r0 = f(p.w, q.w, 1), r1 = f(p.w, q.w, -1), len = (r1 - r0) / R;
  return { len, at: (t) => { const s = t * len, c = Math.cosh(r0), u = (p.w / (R * R * d)) * (c * Math.tanh(R * s + r0) - Math.sinh(r0)); return { x: p.x + u * dx, y: p.y + u * dy, w: (p.w * c) / Math.cosh(R * s + r0) }; } };
}
