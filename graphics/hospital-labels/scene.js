// One clock for everything that moves. put() says where a thing belongs; run() takes all of them there together from wherever they are.
// What leaves fades at the start, what is new and not a pair shows from halfway. A thing with slow: 1 fades over the whole way.
const items = new Map(), still = matchMedia("(prefers-reduced-motion: reduce)");
let frame = 0, first = true;
/* cubic-bezier(.3, 0, .1, 1), the shared curve */
function ease(p) { if (p <= 0) return 0; if (p >= 1) return 1; let a = 0, b = 1, t = p; for (let i = 0; i < 18; i++) { const x = 3 * (1 - t) ** 2 * t * .3 + 3 * (1 - t) * t * t * .1 + t ** 3; if (x < p) a = t; else b = t; t = (a + b) / 2; } return 3 * (1 - t) * t * t + t ** 3; }
/** put(key, make, to, from): make() -> { el, set(now) } the first time. from: where it comes from when it is new. */
export function put(key, make, to, from = {}) {
  let it = items.get(key); if (!it) { it = { ...make(), now: { ...to, o: 0, ...from } }; items.set(key, it); } it.to = { o: 1, ...to }; it.live = true; return it.el;
}
export const get = (key) => items.get(key);
export const each = (fn) => items.forEach((it, k) => fn(k, it));
export function run({ ms = 640, instant = false } = {}) {
  cancelAnimationFrame(frame); const all = [...items];
  for (const [, it] of all) { if (!it.live) it.to = { ...it.now, o: 0 }; it.was = { ...it.now }; it.gone = !it.live || it.to.gone; it.live = false; }
  const step = (p) => { const e = ease(p), out = Math.min(1, p / .22), into = Math.min(1, Math.max(0, (p - .45) / .4)); for (const [, it] of all) { for (const k in it.to) { const a = it.was[k] ?? it.to[k], b = it.to[k], f = k !== "o" || it.to.slow ? e : b < a ? out : a < .02 ? into : e; it.now[k] = typeof b === "number" ? a + (b - a) * f : b; } it.set(it.now); } };
  const end = () => { for (const [k, it] of all) if (it.gone && items.get(k) === it) { it.el.remove(); items.delete(k); } };
  if (instant || first || still.matches) { first = false; step(1); end(); return; }
  const t0 = performance.now(); step(0); const tick = (t) => { const p = Math.max(0, Math.min(1, (t - t0) / ms)); step(p); if (p < 1) frame = requestAnimationFrame(tick); else end(); }; frame = requestAnimationFrame(tick);
}
