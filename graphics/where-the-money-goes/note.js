// The $100 note: its border and seal, and the clock everything on the page moves by.
import { s } from "../shared/page.js";

/** The printed border of one whole note, w wide and h high: two rules with cut-in corners. Pieces show their own slice of it, so only the ends of the note are closed, and a piece from the middle is open where it was cut. */
export function border(id, w, h, small) {
  const f = (v) => v.toFixed(1), ring = (o, c) => `M${f(o + c)} ${o}H${f(w - o - c)}A${c} ${c} 0 0 0 ${f(w - o)} ${f(o + c)}V${f(h - o - c)}A${c} ${c} 0 0 0 ${f(w - o - c)} ${f(h - o)}H${f(o + c)}A${c} ${c} 0 0 0 ${o} ${f(h - o - c)}V${f(o + c)}A${c} ${c} 0 0 0 ${f(o + c)} ${o}Z`;
  return s("g", { id }, s("path", { class: "frame", d: small ? ring(2.5, 7) : ring(5, 9) }), s("path", { class: "frame thin", d: ring(8.5, 9) }));
}
/** The note's one ornament: a dollar sign in a scalloped frame, on the first piece. */
export function seal() {
  let d = ""; const n = 26; for (let i = 0; i < n; i++) { const p = (k) => { const a = (2 * Math.PI * k) / n; return `${(27 * Math.cos(a)).toFixed(1)} ${(23 * Math.sin(a)).toFixed(1)}`; }; d += `${i ? "" : `M${p(0)}`}A4 4 0 0 1 ${p(i + 1)}`; }
  return s("g", { class: "seal" }, s("path", { d: `${d}Z` }), s("ellipse", { rx: 21, ry: 17 }), s("text", { y: 8, "text-anchor": "middle" }, "$"));
}

const ease = (t) => { let a = 0, b = 1; for (let i = 0; i < 18; i++) { const m = (a + b) / 2, x = 3 * (1 - m) * (1 - m) * m * .3 + 3 * (1 - m) * m * m * .1 + m ** 3; if (x < t) a = m; else b = m; } const m = (a + b) / 2; return 3 * (1 - m) * m * m + m ** 3; };
const still = matchMedia("(prefers-reduced-motion: reduce)");
/** Things with numbers. put() says where each should be; move() takes all of them there together. What is no longer put fades and goes, and words that go far are out of sight on the way. */
export function stage() {
  const all = new Map(); let seen = new Set(), frame = 0, done = null, after = () => {};
  const paint = (t) => { for (const [k, i] of all) { for (const p in i.to) i.now[p] = i.from[p] + (i.to[p] - i.from[p]) * t; if (t < 1 && i.gone) i.now.o = i.from.o * Math.max(0, 1 - 2.5 * t); else if (t < 1 && i.from.o < i.to.o) i.now.o = i.from.o + (i.to.o - i.from.o) * Math.max(0, (t - .86) / .14); i.draw(i.far && t < 1 ? { ...i.now, o: i.now.o * (t < .15 ? 1 - t / .15 : t > .88 ? (t - .88) / .12 : 0) } : i.now, i.el); if (t === 1 && i.gone) { i.el.remove(); all.delete(k); } } after(); };
  return {
    after: (f) => { after = f; }, get: (k) => all.get(k), clear: (start) => { for (const [k, i] of all) if (k.startsWith(start)) { i.el.remove(); all.delete(k); } },
    put(key, layer, make, to, draw, from, words = false) {
      let i = all.get(key); if (!i) { const start = { ...to, o: 0, ...from }; i = { el: make(), now: start }; all.set(key, i); layer.append(i.el); }
      for (const p in to) if (i.now[p] === undefined) i.now[p] = to[p]; i.to = { ...to }; i.draw = draw; i.gone = false; i.words = words; seen.add(key); return i.el;
    },
    move(ms = 560) {
      for (const [k, i] of all) { i.from = { ...i.now }; if (!seen.has(k)) { i.gone = true; i.to = { ...i.now, o: 0 }; } i.far = i.words && !i.gone && i.from.o > 0 && Math.hypot(i.to.x - i.from.x, i.to.y - i.from.y) > 24; } seen = new Set(); cancelAnimationFrame(frame); done?.(); done = null;
      if (still.matches || !ms) { paint(1); return Promise.resolve(); }
      return new Promise((ok) => { done = ok; const t0 = performance.now(), go = (n) => { const t = Math.min(1, Math.max(0, (n - t0) / ms)); paint(t === 1 ? 1 : ease(t)); if (t < 1) frame = requestAnimationFrame(go); else { done = null; ok(); } }; frame = requestAnimationFrame(go); });
    },
  };
}
