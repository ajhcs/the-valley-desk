/** Every mark has a place, and travels to its next one. Nothing blinks out and comes back elsewhere. */
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), out = (t) => 1 - (1 - t) ** 3;
export function stage() {
  const all = new Map(); let frame = 0, wanted;
  const step = (now) => {
    frame = 0; let busy = false;
    for (const [key, m] of all) {
      if (!m.run) continue; const t = Math.min(1, (now - m.t0) / m.ms), e = m.ms < 300 ? out(t) : ease(t);
      for (const k in m.to) m.now[k] = m.from[k] + (m.to[k] - m.from[k]) * e;
      m.draw(m.now, m.el); if (t < 1) busy = true; else { m.run = false; if (m.leaving) { m.el.remove(); all.delete(key); } }
    }
    if (busy) frame = requestAnimationFrame(step);
  };
  return {
    /** begin(ms), then put() everything that is on the page, then end(): what was not put leaves by its own way out. */
    begin(ms) { wanted = { ms: calm.matches ? 0 : ms, keys: new Set() }; },
    put(key, { make, to, from, leave, draw }) {
      let m = all.get(key); wanted.keys.add(key); if (m && !m.el.isConnected) m = undefined; // its group left before it did
      if (!m) { m = { el: make(), now: { ...(wanted.ms && from ? from : to) }, draw }; all.set(key, m); draw(m.now, m.el); }
      m.leaving = false; m.leave = leave; m.draw = draw; go(m, to); return m.el;
    },
    end() {
      for (const [key, m] of all) if (!wanted.keys.has(key) && !m.leaving) { if (!wanted.ms || !m.leave) { m.el.remove(); all.delete(key); } else { m.leaving = true; go(m, m.leave); if (!m.run) { m.el.remove(); all.delete(key); } } }
      if (!frame) frame = requestAnimationFrame(step);
    },
    settled: () => ![...all.values()].some((m) => m.run),
  };
  function go(m, to) {
    if (!wanted.ms) { m.now = { ...to }; m.to = to; m.run = false; m.draw(m.now, m.el); return; }
    if (m.run && m.to && Object.keys(to).every((k) => m.to[k] === to[k])) return;
    if (!m.run && Object.keys(to).every((k) => m.now[k] === to[k])) { m.to = to; return; }
    m.from = { ...m.now }; m.to = to; m.t0 = performance.now(); m.ms = wanted.ms; m.run = true;
  }
}
