// Things with numbers that travel together: put() says where each belongs, move() takes them all there on one clock.
const curve = (t) => { let a = 0, b = 1; for (let i = 0; i < 18; i++) { const m = (a + b) / 2, x = 3 * (1 - m) * (1 - m) * m * .3 + 3 * (1 - m) * m * m * .1 + m ** 3; if (x < t) a = m; else b = m; } const m = (a + b) / 2; return 3 * (1 - m) * m * m + m ** 3; };
const still = matchMedia("(prefers-reduced-motion: reduce)");
export function stage() {
  const all = new Map(); let frame = 0;
  const paint = (t) => { for (const i of all.values()) { for (const p in i.to) i.now[p] = i.from[p] + (i.to[p] - i.from[p]) * t; i.draw(i.now); } };
  return {
    put(key, to, draw) { const i = all.get(key); if (i) { i.to = to; i.draw = draw; } else all.set(key, { to, draw, now: { ...to } }); },
    drop: (key) => all.delete(key),
    move(ms = 620) {
      cancelAnimationFrame(frame); for (const i of all.values()) i.from = { ...i.now };
      if (still.matches || !ms) return paint(1);
      const t0 = performance.now(), go = (n) => { const t = Math.min(1, Math.max(0, (n - t0) / ms)); paint(t === 1 ? 1 : curve(t)); if (t < 1) frame = requestAnimationFrame(go); }; frame = requestAnimationFrame(go);
    },
  };
}
