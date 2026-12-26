// The drawing: one line from every census tract to its ward. On the map a line runs home to ward; side by side the same lines are straightened and start together.
import { s } from "../shared/page.js";
import * as D from "./data.js";
export const MOVE = 640;
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), mix = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), K = Math.cos(40 * Math.PI / 180);
export { clamp };
const each = (f, go) => { for (const p of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) for (const r of p) go(r); };

/** A pram: a bowl, a hood and two wheels. Filled while the ward is open. */
export const pram = (open = true, size = 24) => s("svg", { class: `pram${open ? "" : " shut"}`, viewBox: "-12 -12 24 24", width: size, height: size, "aria-hidden": "true" },
  s("path", { d: "M-9,0H9A9,7.4 0 0 1 -9,0Z" }), s("path", { d: "M-9,-1.8A9,8.6 0 0 1 -.6,-10.2V-1.8Z" }), s("path", { class: "bar", d: "M9,0L11.2,-4.6" }), s("circle", { cx: -5, cy: 9.4, r: 1.9 }), s("circle", { cx: 5, cy: 9.4, r: 1.9 }));

export function scene(canvas) {
  const g = canvas.getContext("2d"), L = new Map(); let G = null, C = {}, look = null, was = null, frame = 0, began = 0, long = 0, cb = () => {}, W = 0, H = 0;
  const probe = document.body.appendChild(Object.assign(document.createElement("i"), { hidden: true }));
  const paint = () => { for (const [k, v] of Object.entries({ blue: "--viz-1", rust: "--viz-2", pale: "--map-2", ink: "--text", paper: "--paper", land: "--surface", line: "--field", grid: "--viz-grid" })) { probe.style.color = `var(${v})`; C[k] = getComputedStyle(probe).color; } };
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { paint(); draw(1); });

  /** Where everything stands for this place, stage, limit and arrangement. */
  function plan(v, rows, room) {
    W = room.W; H = room.H; const { left, phone } = room, feats = D.outlines.filter((f) => v.county === "all" || f.properties.county === v.county);
    const b = [1e9, 1e9, -1e9, -1e9], take = (x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }; for (const f of feats) each(f, (r) => r.forEach(([x, y]) => take(x, y)));
    if (v.county !== "all") for (const id of room.near) { const w = D.ward.get(id); take(w.lon, w.lat); }
    const pad = phone ? { l: 26, r: 26, t: 22, b: 30 } : { l: left + 34, r: 64, t: 46, b: 74 }, bw = W - pad.l - pad.r, bh = H - pad.t - pad.b, z = Math.min(bw / ((b[2] - b[0]) * K), bh / (b[3] - b[1]));
    const ax = z * K, bx = pad.l + (bw - (b[2] - b[0]) * ax) / 2 - b[0] * ax, cy = -z, dy = pad.t + (bh - (b[3] - b[1]) * z) / 2 + b[3] * z;
    const P = { ax, bx, cy, dy, mile: z / 69.1 }, at = (p) => [ax * p.lon + bx, cy * p.lat + dy];
    // Side by side: across is miles, down is women. Nothing is cut: the scale ends past the longest line now or in 2022.
    const total = rows.reduce((a, r) => a + r.t.w, 0), far = Math.max(v.miles * 1.08, ...rows.map((r) => Math.max(r.now, r.then))), F = { x0: phone ? 20 : left + 60, x1: W - (phone ? 20 : room.margin + 96), y0: phone ? 64 : 104, y1: H - (phone ? 44 : 118) };
    F.names = !phone && F.x1 - F.x0 > 560; F.px = (F.x1 - F.x0 - (F.names ? 196 : 0)) / far; // room for a name at the end of the longest line
    F.h = (F.y1 - F.y0) / total; F.far = far; F.total = total;
    const mean = total / Math.max(1, rows.filter((r) => r.t.w).length), thick = clamp(P.mile * (rows.length > 700 ? .11 : .075), .8, 3.4) / mean, sorted = [...rows].sort((p, q) => q.now - p.now || q.then - p.then || p.id.localeCompare(q.id)); let y = F.y0;
    G = { v, P, F, at, rows: sorted, far: null, room }; const seen = new Set();
    for (const r of sorted) {
      let l = L.get(r.id); const fresh = !l; if (fresh) L.set(r.id, (l = { id: r.id, cur: null })); seen.add(r.id); l.r = r; const tall = r.t.w * F.h, [hx, hy] = at(r.t), [wx, wy] = at(D.ward.get(r.to));
      l.row = [y, y + tall]; const m = y + tall / 2; y += tall;
      l.to = v.view === "map" ? { hx, hy, wx, wy, w: Math.max(.9, r.t.w * thick) } : { hx: F.x0, hy: m, wx: F.x0 + r.now * F.px, wy: m, w: rows.length > 700 ? Math.max(1, tall) : Math.max(Math.min(tall, .6), tall - (tall > 2.6 ? .8 : 0)) };
      Object.assign(l.to, { more: r.more / (r.now || 1), a: r.t.w ? 1 : 0, dot: v.view === "map" ? (rows.length > 700 ? 1.1 : 2.6) : Math.min(2.4, tall / 2) }); l.dim = 0;
      if (fresh || !l.cur) l.cur = { ...l.to, a: 0 }; l.home = v.view === "map" ? [l.to.hx, l.to.hy] : [l.to.wx, m];
    }
    for (const l of L.values()) if (!seen.has(l.id)) { const t = D.tract.get(l.id), [hx, hy] = at(t); l.to = v.view === "map" ? { ...l.cur, hx, hy, a: 0 } : { ...l.cur, a: 0 }; if (v.view === "map") { const [wx, wy] = at(D.ward.get(l.r.to)); l.to.wx = wx; l.to.wy = wy; } l.gone = true; } else l.gone = false;
    let sum = 0; for (const l of G.rows.map((r) => L.get(r.id))) if (l.r.now > v.miles) sum = l.row[1]; G.cut = sum || F.y0;
    const dpr = Math.min(2.5, devicePixelRatio || 1); if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); } G.dpr = dpr;
    look = { ...P, map: v.view === "map" ? 1 : 0, open: Object.fromEntries(D.wards.map((w) => [w.id, D.isOpen(w.id, v.when, v.off) ? 1 : 0])), miles: v.miles, x: F.x0 + v.miles * F.px, cut: G.cut };
    return G;
  }
  /** Moves from what is on the screen to what was planned. */
  function go(ms, each = () => {}) {
    cb = each; if (!C.blue) paint(); was = was ? { ...now(), open: { ...now().open } } : { ...look, open: { ...look.open } }; for (const l of L.values()) l.from = { ...l.cur };
    cancelAnimationFrame(frame); long = ms; if (!ms) return draw(1); began = performance.now(); const tick = (t) => { const p = clamp((t - began) / long, 0, 1); draw(p); if (p < 1) frame = requestAnimationFrame(tick); }; frame = requestAnimationFrame(tick); draw(0);
  }
  let shown = null; const now = () => shown ?? look;
  function draw(p) {
    if (!G) return; const e = ease(p), v = G.v; const c = shown = { open: {} }; for (const k of ["ax", "bx", "cy", "dy", "mile", "map", "miles", "x", "cut"]) c[k] = mix(was[k], look[k], e); for (const k in look.open) c.open[k] = mix(was.open[k] ?? look.open[k], look.open[k], e);
    if (p >= 1) was = { ...look, open: { ...look.open } };
    g.setTransform(G.dpr, 0, 0, G.dpr, 0, 0); g.clearRect(0, 0, W, H); const x = (n) => c.ax * n + c.bx, y = (n) => c.cy * n + c.dy;
    const shape = (f) => { g.beginPath(); each(f, (r) => { r.forEach(([a, b], i) => (i ? g.lineTo(x(a), y(b)) : g.moveTo(x(a), y(b)))); g.closePath(); }); };
    if (c.map > .01) {
      g.lineJoin = "round"; const mineF = D.outlines.filter((f) => v.county === "all" || f.properties.county === v.county);
      // Ground within the limit is solid; past it the ground is bare.
      g.save(); g.beginPath(); for (const f of mineF) each(f, (r) => { r.forEach(([a, b], i) => (i ? g.lineTo(x(a), y(b)) : g.moveTo(x(a), y(b)))); g.closePath(); }); g.clip("evenodd"); const R = c.miles * c.mile, on = D.wards.filter((w) => c.open[w.id] > .01);
      g.globalAlpha = c.map; g.strokeStyle = C.ink; g.lineWidth = 3; for (const w of on) { g.beginPath(); g.arc(x(w.lon), y(w.lat), R * c.open[w.id], 0, 7); g.stroke(); } g.globalAlpha = 1; g.fillStyle = C.land; for (const w of on) { g.beginPath(); g.arc(x(w.lon), y(w.lat), R * c.open[w.id], 0, 7); g.fill(); }
      g.restore(); g.globalAlpha = c.map * .75; g.strokeStyle = C.line; g.lineWidth = .8; for (const f of D.outlines) { shape(f); g.stroke(); }
      g.globalAlpha = c.map * (v.county === "all" ? .4 : 1); g.strokeStyle = C.ink; g.lineWidth = v.county === "all" ? .9 : 1.6; for (const f of mineF) { shape(f); g.stroke(); }
      if (G.room.left && !G.room.phone) { const a = G.room.left - 20, fade = g.createLinearGradient(a, 0, a + 70, 0); fade.addColorStop(0, "#000"); fade.addColorStop(1, "transparent"); g.globalAlpha = 1; g.globalCompositeOperation = "destination-out"; g.fillStyle = fade; g.fillRect(0, 0, a + 70, H); g.globalCompositeOperation = "source-over"; }
    }
    if (c.map < .99) { // a rule for each mile
      const { F } = G; g.globalAlpha = 1 - c.map; g.strokeStyle = C.grid; g.lineWidth = 1; for (const m of G.ticks ?? []) { const X = Math.round(F.x0 + m * F.px) + .5; g.beginPath(); g.moveTo(X, F.y0 - 6); g.lineTo(X, F.y1 + 6); g.stroke(); }
    }
    g.lineCap = "butt"; const lit = G.lit; const lines = [...L.values()];
    for (const l of lines) { const a = l.from, b = l.to, q = l.cur = {}; for (const k in b) q[k] = mix(a[k] ?? b[k], b[k], e); }
    const seg = (q, a, b, color, w, al) => { g.globalAlpha = al; g.strokeStyle = color; g.lineWidth = w; g.beginPath(); g.moveTo(mix(q.wx, q.hx, a), mix(q.wy, q.hy, a)); g.lineTo(mix(q.wx, q.hx, b), mix(q.wy, q.hy, b)); g.stroke(); };
    const each1 = (l) => { if (c.map > .99 && l.r.id !== G.one) return; const q = l.r.id === G.one ? { ...l.cur, w: Math.max(4, l.cur.w) } : l.cur; if (q.a < .01) return; const quiet = lit && !lit(l.r), al = q.a * (quiet ? .13 : mix(1, .86, c.map)), up = Math.max(0, q.more);
      // The blue part starts at the home: that many miles were enough on January 1, 2022. The rust part goes on to the ward that is nearest now.
      if (q.more < -.01) seg(q, c.map, mix(q.more, 1 - q.more, c.map), C.pale, q.w * mix(1, .6, c.map), al); seg(q, up, 1, C.blue, q.w, al); if (up > .002) seg(q, 0, up, C.rust, q.w, al); };
    for (const l of lines) if (!lit || !lit(l.r)) each1(l); if (lit) for (const l of lines) if (lit(l.r)) each1(l);
    for (const l of lines) { const q = l.cur; if (q.a < .01 || q.dot < 1) continue; const newlyPast = l.r.then <= v.miles && l.r.now > v.miles, quiet = lit && !lit(l.r), col = (c.map > .5 ? newlyPast : l.r.diff > 0) ? C.rust : C.blue, open = D.inDoubt(l.r, v.miles); g.globalAlpha = q.a * (quiet ? .2 : c.map > .5 && !newlyPast && l.r.id !== G.one ? .55 : 1); g.beginPath(); g.arc(mix(q.wx, q.hx, c.map), mix(q.wy, q.hy, c.map), l.r.id === G.one ? 5 : open ? q.dot + .2 : q.dot, 0, 7); g.fillStyle = open ? C.paper : col; if (c.map > .5 || open) g.fill(); if (open) { g.strokeStyle = col; g.lineWidth = q.dot > 1.5 ? 1.3 : .7; g.stroke(); } }
    if (G.old && c.map > .5) { const { a, b } = G.old; g.globalAlpha = c.map; g.strokeStyle = C.ink; g.lineWidth = 1.5; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(x(a.lon), y(a.lat)); g.lineTo(x(b.lon), y(b.lat)); g.stroke(); g.setLineDash([]); }
    if (c.map < .99) { // the limit, and a bracket as tall as the women past it
      const { F } = G, X = c.x; g.globalAlpha = 1 - c.map; g.strokeStyle = C.paper; g.lineWidth = 5; g.beginPath(); g.moveTo(X, F.y0 - 6); g.lineTo(X, F.y1 + 6); g.stroke(); g.strokeStyle = C.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(X, F.y0 - 14); g.lineTo(X, F.y1 + 6); g.stroke();
      if (c.cut > F.y0 + .5) { const bx = F.x1 + (G.room.phone ? 6 : 14); g.lineWidth = 1.5; g.beginPath(); g.moveTo(bx - 6, F.y0); g.lineTo(bx, F.y0); g.lineTo(bx, c.cut); g.lineTo(bx - 6, c.cut); g.stroke(); g.lineWidth = 1; g.setLineDash([1, 4]); g.beginPath(); g.moveTo(X, c.cut); g.lineTo(bx - 8, c.cut); g.stroke(); g.setLineDash([]); }
    }
    g.globalAlpha = 1; cb(c, p);
  }
  /** The tract under a point: the nearest home on the map, the row side by side. */
  const hit = (px, py, touch) => { if (!G) return null; if (G.v.view !== "map") { const { F } = G; if (py < F.y0 - 2 || py > F.y1 + 2 || px < F.x0 - 10 || px > F.x1 + 30 && !touch) return null; return G.rows.find((r) => { const q = L.get(r.id).row; return py < q[1]; })?.id ?? null; } let best = null, d = touch ? 26 : 16; for (const r of G.rows) if (r.t.w) { const h = L.get(r.id).home, k = Math.hypot(h[0] - px, h[1] - py); if (k < d) { d = k; best = r.id; } } return best; };
  return { plan, go, hit, home: (id) => L.get(id)?.home, row: (id) => L.get(id)?.row, light(fn, old, one, hold) { if (!G) return; G.lit = fn; G.old = old; G.one = one; if (!hold && was && performance.now() - began > long) draw(1); }, get G() { return G; } };
}
