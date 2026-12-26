/* The people: one mark each, on one canvas. Every mark has a place; when the picture changes it travels to its next one. */
const curve = (p) => { let a = 0, b = 1, t = p; for (let i = 0; i < 18; i++) { t = (a + b) / 2; const x = 3 * (1 - t) ** 2 * t * .3 + 3 * (1 - t) * t * t * .1 + t ** 3; if (x < p) a = t; else b = t; } return 3 * (1 - t) * t * t + t ** 3; }; // the same ease as --m-ease
const mix = (a, b, t) => a + (b - a) * t;
/** A person, drawn round 0,0 in a cell k wide: a head and shoulders. */
export function person(x, k) {
  x.beginPath();
  x.arc(0, -k * .215, k * .18, 0, 7); x.fill();
  x.beginPath(); x.moveTo(-k * .34, k * .38); x.bezierCurveTo(-k * .34, -k * .05, k * .34, -k * .05, k * .34, k * .38); x.closePath(); x.fill();
}

export function field(canvas) {
  const x = canvas.getContext("2d"), groups = new Map(), sprites = new Map();
  let W = 0, H = 0, dpr = 1, ink = {}, frame = 0, run = null;

  const sprite = (color, k) => {
    const size = Math.max(1, Math.round(k * dpr * 2) / 2), id = `${color}|${size}`; if (sprites.has(id)) return sprites.get(id);
    const c = document.createElement("canvas"), n = Math.ceil(size) + 2; c.width = c.height = n; const y = c.getContext("2d"); y.translate(n / 2, n / 2); y.fillStyle = ink[color];
    person(y, size);
    if (sprites.size > 600) sprites.clear(); sprites.set(id, c); return c;
  };
  function paint() {
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, canvas.width, canvas.height);
    const all = [...groups.values()].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    for (const g of all) {
      if (g.a <= .01) continue;
      const pic = sprite(g.color, g.k), more = g.over < g.n ? sprite("ink", g.k) : pic, half = pic.width / 2, r = Math.max(.55, g.k * .085) * dpr; x.fillStyle = ink[`${g.color}-gone`];
      const on = g.n;
      if (g.k >= 3) { x.globalAlpha = g.a; x.beginPath(); for (let i = Math.floor(on); i < g.cells; i++) { const X = g.x[i] * dpr, Y = g.y[i] * dpr; x.moveTo(X + r, Y); x.arc(X, Y, r, 0, 6.3); } x.fill(); }
      else { x.globalAlpha = g.a * .55; const q = Math.max(1, dpr * .6); for (let i = Math.floor(on); i < g.cells; i++) x.fillRect(g.x[i] * dpr - q / 2, g.y[i] * dpr - q / 2, q, q); }
      x.globalAlpha = g.a; const full = Math.floor(on); for (let i = 0; i < full; i++) x.drawImage(i < g.over ? pic : more, g.x[i] * dpr - half, g.y[i] * dpr - half);
      if (on > full && full < g.cells) { x.globalAlpha = g.a * (on - full); x.drawImage(full < g.over ? pic : more, g.x[full] * dpr - half, g.y[full] * dpr - half); }
    }
    x.globalAlpha = 1;
  }
  function step(now) {
    const p = Math.min(1, (now - run.t0) / run.ms), whole = curve(p);
    for (const g of groups.values()) { const m = g.move; if (!m) continue; const e = m.when ? curve(Math.max(0, Math.min(1, (p - m.when[0]) / (m.when[1] - m.when[0])))) : whole; for (let i = 0; i < g.cells; i++) { g.x[i] = mix(m.x0[i], m.x1[i], e); g.y[i] = mix(m.y0[i], m.y1[i], e); } g.k = mix(m.k0, m.k1, e); g.a = mix(m.a0, m.a1, e); g.n = mix(m.n0, m.n1, e); }
    paint(); if (p < 1) frame = requestAnimationFrame(step); else settle();
  }
  function settle() { cancelAnimationFrame(frame); for (const [id, g] of groups) { if (g.last) { groups.delete(id); continue; } const m = g.move; if (m) { g.x.set(m.x1); g.y.set(m.y1); g.k = m.k1; g.a = m.a1; g.n = m.n1; g.move = null; } } run = null; canvas.dataset.moving = ""; paint(); }

  return {
    size(w, h) { const d = Math.min(3, devicePixelRatio || 1); if (w === W && h === H && d === dpr) return; W = w; H = h; dpr = d; canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; sprites.clear(); },
    ink(colors) { ink = colors; sprites.clear(); if (!run) paint(); },
    /** want: Map of id → { n, cells, at(i) → [x, y], k, a, color, over: the first of those drawn in ink, z, from: id of the group it takes over from, rise: the line it comes up from, when: [start, end] as parts of the whole move }; drops(id): a leaving group whose people were taken over; the rest fade, within `leave`. */
    set(want, ms, drops = () => false, leave = null) {
      cancelAnimationFrame(frame);
      const old = new Map(groups), next = new Map();
      for (const [id, t] of want) {
        const g = old.get(id) ?? old.get(t.from), X = new Float32Array(t.cells), Y = new Float32Array(t.cells), x1 = new Float32Array(t.cells), y1 = new Float32Array(t.cells);
        for (let i = 0; i < t.cells; i++) { const [a, b] = t.at(i); x1[i] = a; y1[i] = b; if (g && i < g.cells) { X[i] = g.x[i]; Y[i] = g.y[i]; } else { X[i] = a; Y[i] = t.rise ?? b; } }
        next.set(id, { cells: t.cells, x: X, y: Y, k: g?.k ?? t.k, a: g?.a ?? 0, n: old.has(id) ? g.n : t.n, color: t.color, over: t.over ?? Infinity, z: t.z, move: { x0: X.slice(), y0: Y.slice(), x1, y1, when: t.when, k0: g?.k ?? t.k, k1: t.k, a0: g?.a ?? 0, a1: t.a, n0: old.has(id) ? g.n : t.n, n1: t.n } });
      }
      for (const [id, g] of old) {
        if (want.has(id) || g.last || drops(id)) continue; const x0 = g.x.slice(), y0 = g.y.slice();
        next.set(id, { ...g, last: true, z: -1, move: { when: leave, x0, y0, x1: x0, y1: y0, k0: g.k, k1: g.k, a0: g.a, a1: 0, n0: g.n, n1: g.n } });
      }
      groups.clear(); for (const [id, g] of next) groups.set(id, g);
      if (!ms) { run = null; settle(); return; }
      canvas.dataset.moving = "1"; run = { t0: performance.now(), ms }; frame = requestAnimationFrame((t) => { run.t0 = t; step(t); });
    },
    get moving() { return !!run; },
  };
}
