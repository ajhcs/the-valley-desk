// The squares. Each is one million dollars and keeps its own identity, so that every arrangement is the same money moved.
import { KINDS, net, bill } from "./data.js";
const ease = (t) => { let a = 0, b = 1; for (let i = 0; i < 18; i++) { const m = (a + b) / 2; if (.9 * (1 - m) ** 2 * m + .3 * (1 - m) * m * m + m ** 3 < t) a = m; else b = m; } const m = (a + b) / 2; return 3 * (1 - m) * m * m + m ** 3; };

/** Cuts the run from a to b, in millions, into the squares it lies on. A part of a million is a part of a square. */
function lay(out, id, a, b, place, look) {
  for (let i = Math.floor(a + 1e-9), n = 0; i < b - 1e-9; i++, n++) { const q = place(i), f = Math.max(0, a - i), t = Math.min(1, b - i); out.push({ id: `${id}|${n}`, x: q.x + f * q.w, y: q.y, w: (t - f) * q.w, h: q.h, edge: t === 1, ...look }); }
}
/** The same run on a column, where it has a flat top: the row it ends in is as thin as the part of a row it fills. Its height is the exact share. */
function stack(out, id, a, b, { n, x, base, cw, ch }, look) {
  for (let j = Math.floor(a / n + 1e-9), m = 0; j * n < b - 1e-9; j++) { const f = Math.max(0, a / n - j), t = Math.min(1, b / n - j); if (t - f > 1e-6) for (let i = 0; i < n; i++, m++) out.push({ id: `${id}|${m}`, x: x + i * cw, y: base - (j + t) * ch, w: cw, h: (t - f) * ch, edge: true, thin: cw < 1.4, seam: f > 1e-6 && look.c === look.on, ...look }); }
}
/** One column as squares: the kind being read at its foot, then the rest. area is one million dollars in square pixels. */
function build(out, c, kind, a = 1) {
  const n = Math.max(1, Math.round(c.w / Math.sqrt(c.area))), cw = c.w / n, ch = c.area / cw, spot = { n, x: c.x, base: c.base, cw, ch }, layers = []; let at = 0, below = null;
  const kinds = [...KINDS].sort((p, q) => (q.id === kind) - (p.id === kind)), size = Object.fromEntries(kinds.map((k) => [k.id, c.v[k.id] ?? 0]));
  // The top of a column is the filed total. A few returns have an amount below zero in it, or a total larger than its lines: the kinds not being read give way, or a last piece makes it up.
  let off = kinds.reduce((t, k) => t + size[k.id], 0) - c.v.total; if (Math.abs(off) < .01) off = 0;
  for (const k of [...kinds].reverse()) { if (off <= 0) break; if (k.id === kind) continue; const cut = Math.min(size[k.id], off); size[k.id] -= cut; off -= cut; }
  for (const k of kinds) {
    const v = size[k.id]; if (!v) continue; const look = kind === "total" ? (c.on ? "lit" : "pale") : k.id === kind ? "lit" : c.on ? "near" : "far";
    stack(out, `${c.id}|${k.id}`, at, at + v, spot, { c: look, on: below, a, rest: !c.on }); below = look;
    layers.push({ kind: k.id, from: c.base - (at / n) * ch, to: c.base - ((at + v) / n) * ch }); at += v;
  }
  if (off < 0) { stack(out, `${c.id}|rest`, at, at - off, spot, { c: kind === "total" ? (c.on ? "lit" : "pale") : c.on ? "near" : "far", on: below, a, rest: !c.on }); at -= off; }
  return { layers, y: c.base - (at / n) * ch };
}
/** Every return on one ground: as wide as the hospital spent, as high as the share it left unpaid. Equal areas are equal money. */
export function ground(rows, { kind, pair, box, gap, top }) {
  const spent = rows.reduce((n, r) => n + r.spent, 0) / 1e6, px = (box.w - gap * (rows.length - 1)) / spent, high = box.h / top, area = px * high * 100, base = box.y + box.h, out = [], cols = [], state = []; let x = box.x;
  for (const r of rows) {
    const w = (r.spent / 1e6) * px, c = { id: r.id, x, w, base, area, on: pair.includes(r.id), v: Object.fromEntries([...KINDS, { id: "total" }].map((k) => [k.id, Math.max(0, net(r, k.id) ?? 0) / 1e6])) };
    state.push(c); cols.push({ r, x, w, base, ...build(out, c, kind) }); x += w + gap;
  }
  return { out, cols, state, base, y: (pct) => base - pct * high };
}
/** The way from one ground to another for the same kind of benefit: columns move, widen and grow whole, so that each can be followed. */
export function between(from, to, kind) {
  const was = new Map(from.map((c) => [c.id, c])), mix = (a, b, e) => a + (b - a) * e, is = new Set(to.map((c) => c.id));
  return (e) => {
    const all = [...from.filter((c) => !is.has(c.id)).map((c) => [c, Math.max(0, 1 - 2 * e)]), ...to.map((c) => { const p = was.get(c.id); return p ? [{ ...c, x: mix(p.x, c.x, e), w: mix(p.w, c.w, e), base: mix(p.base, c.base, e), area: mix(p.area, c.area, e), on: e < .5 ? p.on : c.on, v: Object.fromEntries(Object.keys(c.v).map((k) => [k, mix(p.v[k], c.v[k], e)])) }, 1] : [c, Math.max(0, 2 * e - 1)]; })].sort((a, b) => a[0].on - b[0].on);
    const out = []; for (const [c, a] of all) build(out, c, kind, a * (c.on ? 1 : 1 - .35 * Math.sin(Math.PI * e))); return { out, state: all.map(([c]) => c) };
  };
}
/** Two hospitals facing each other, a line for each kind: solid is left to the hospital, open was paid by others. */
export function lines(two, { kind, rows, side, size, gap }) {
  const out = [];
  two.forEach((r, j) => r && rows.forEach((row) => {
    const b = bill(r, row.id), v = Math.max(0, b.net ?? 0) / 1e6, n = Math.floor(side[j].w / size), place = (i) => ({ x: side[j].x + (i % n) * size, y: row.y + Math.floor(i / n) * size, w: size, h: size });
    lay(out, `${r.id}|${row.id}`, 0, v, place, { c: kind === "total" || row.id === kind ? "lit" : "near" });
    lay(out, `${r.id}|${row.id}|by`, v, v + Math.max(0, b.paid ?? 0) / 1e6, place, { c: "open" });
  }));
  return { out };
}
export const deep = (r, id, size, width) => { if (!r) return 0; const b = bill(r, id), all = (Math.max(0, b.net ?? 0) + Math.max(0, b.paid ?? 0)) / 1e6; return Math.ceil(all / Math.floor(width / size) - 1e-9) * size; };

export function squares(canvas) {
  let now = [], raf = 0; const g = canvas.getContext("2d");
  const colors = () => { const st = getComputedStyle(canvas); return Object.fromEntries(["lit", "pale", "near", "far", "open"].map((k) => { canvas.style.color = `var(--${k})`; const c = st.color; canvas.style.color = ""; return [k, c]; })); };
  const paint = (list, W, H, col) => {
    const d = devicePixelRatio || 1; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
    for (const p of list) { if (p.a <= .01) continue; const cut = p.seam ? -.3 : Math.min(1.1, p.h * .3, p.w * .16), side = Math.min(1.1, p.w * .16), w = p.thin ? 1.4 : Math.max(.35, p.edge ? p.w - side : p.w), h = Math.max(.35, p.h - cut); g.globalAlpha = p.a;
      if (p.c === "open") { g.strokeStyle = col.open; g.lineWidth = .9; if (w > 1.4) g.strokeRect(p.x + .45, p.y + .45, w - .9, h - .9); } else { g.fillStyle = col[p.c]; g.fillRect(p.x, p.y, w, h); } }
    g.globalAlpha = 1;
  };
  return {
    /** Every square goes to its place at once, in the same time. The two compared travel on top, and the rest go quiet until they arrive. */
    set(next, W, H, move, lead = [], way = null) {
      cancelAnimationFrame(raf); const d = devicePixelRatio || 1; if (canvas.width !== Math.round(W * d) || canvas.height !== Math.round(H * d)) { canvas.width = Math.round(W * d); canvas.height = Math.round(H * d); canvas.style.width = `${W}px`; canvas.style.height = `${H}px`; }
      const col = colors(), was = new Map(now.map((p) => [p.id, p])), goal = next.map((p) => { const f = was.get(p.id); was.delete(p.id); return { ...p, a: 1, f: f ?? { ...p, a: 0 } }; }), gone = [...was.values()].map((p) => ({ ...p, f: p, a: 0 })), rest = (p) => p.id.split("|")[0] !== lead[0] && p.id.split("|")[0] !== lead[1];
      if (!move) { now = goal.map(({ f, ...p }) => p); return paint(now, W, H, col); }
      if (way) { const t1 = performance.now(), go = (t) => { const u = Math.min(1, Math.max(0, (t - t1) / move)); now = u < 1 ? way(ease(u)) : goal.map(({ f, ...p }) => p); paint(now, W, H, col); if (u < 1) raf = requestAnimationFrame(go); }; raf = requestAnimationFrame(go); return; }
      const both = [...gone, ...goal].map((p) => ((p.rest = rest(p)), p)).sort((a, b) => b.rest - a.rest);
      const t0 = performance.now(), step = (t) => {
        const u = Math.min(1, Math.max(0, (t - t0) / move)), e = ease(u);
        const quiet = 1 - .7 * Math.sin(Math.PI * e);
        now = both.map((p) => { const f = p.f, m = (k) => f[k] + (p[k] - f[k]) * e; return { id: p.id, edge: p.edge, seam: p.seam, thin: p.thin, c: e < .5 && f.c !== "open" && p.c !== "open" ? f.c : p.c, x: m("x"), y: m("y"), w: m("w"), h: m("h"), a: m("a") * (p.rest ? quiet : 1) }; });
        if (u === 1) now = now.filter((p) => p.a > 0); paint(now, W, H, col); if (u < 1) raf = requestAnimationFrame(step);
      }; raf = requestAnimationFrame(step);
    },
  };
}
