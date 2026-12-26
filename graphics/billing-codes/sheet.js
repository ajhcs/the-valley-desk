/* The sheet of codes: every code is one short printed line. It travels when a service is opened, and turns into its number once there is room to print it. */
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), still = matchMedia("(prefers-reduced-motion: reduce)");
/** How dark a code on n lists prints: black at the limit and above, and below it the paler the fewer lists. */
export const shade = (n, need, pale = 1) => (n >= need ? 1 : (.12 + .25 * n / need) * pale);
export function ink(canvas, C) {
  const N = C.length, now = new Float32Array(N * 5), from = new Float32Array(N * 5), to = new Float32Array(N * 5), g = canvas.getContext("2d"); let W = 0, H = 0, need = 38, colors = {}, raf = 0, pins = [], hot = -1, first = true, t0 = 0, done = null, each = null, stems = 1, tall = 0; const order = C.map((o) => o.i).sort((a, b) => C[a].n - C[b].n);
  const tone = (n) => shade(n, need, colors.pale);
  function paint() {
    const r = Math.min(3, devicePixelRatio || 1); if (canvas.width !== Math.round(W * r) || canvas.height !== Math.round(H * r)) { canvas.width = Math.round(W * r); canvas.height = Math.round(H * r); canvas.style.width = `${W}px`; canvas.style.height = `${H}px`; }
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, W, H);
    g.fillStyle = colors.ink; let last = -1;
    for (const i of order) { const k = i * 5, a = now[k + 4]; if (a < .02 || now[k + 1] > H) continue; const al = Math.round(a * tone(C[i].n) * 250) / 250; if (al !== last) { g.globalAlpha = al; last = al; } g.fillRect(now[k], now[k + 1], now[k + 2], now[k + 3]); }
    g.globalAlpha = 1; numbers();
    if (hot >= 0 && !pins.some((p) => p.i === hot && p.top !== null && !p.cell) && now[hot * 5 + 4] > .5) { const k = hot * 5, w = Math.max(9, now[k + 2] + 4), h = Math.max(9, now[k + 3] + 4), x = now[k] + now[k + 2] / 2, y = now[k + 1] + now[k + 3] / 2; g.strokeStyle = colors.paper; g.lineWidth = 4; g.strokeRect(x - w / 2, y - h / 2, w, h); g.strokeStyle = colors.ink; g.lineWidth = 1.5; g.strokeRect(x - w / 2, y - h / 2, w, h); }
    /* A held code is one mark, in its color inside a ring, and a thin line leads up to its number. With room for its number it colors its own cell. */
    for (const p of pins) { const k = p.i * 5, a = now[k + 4]; if (a < .02) continue; const x = now[k], y = now[k + 1], w = now[k + 2], h = now[k + 3], tick = p.top !== null, cx = tick && !p.cell ? Math.max(7, x + w / 2) : x + w / 2, cy = y + h / 2; g.globalAlpha = a;
      if (tick && stems && p.cell) { g.fillStyle = colors[p.who]; g.fillRect(cx - .75, p.top, 1.5, y - p.top); g.fillRect(x, y, w, h); }
      else if (tick) { /* two that must stand side by side go without their rings */ const near = pins.some((q) => q !== p && q.top !== null && Math.abs(now[q.i * 5] - x) < 14 && Math.abs(now[q.i * 5 + 1] - y) < 14), R = near ? 2 : 5; if (stems && cy - R - 1 > p.top) { g.globalAlpha = a * stems; g.fillStyle = colors.paper; g.fillRect(cx - 2, Math.max(p.top, p.band - 1), 4, Math.max(0, cy - R - p.band)); g.fillStyle = colors[p.who]; const far = p.lead > cx + 12, y0 = far ? p.top + 3 : p.top; g.fillRect(cx - .75, y0, 1.5, cy - R - y0); if (far) { g.fillRect(cx - .75, y0, p.lead - cx + 1.5, 1.5); g.fillRect(p.lead - .75, p.top - 1, 1.5, 4); } g.globalAlpha = a; } g.fillStyle = colors.paper; if (!near) g.fillRect(cx - R - 2, cy - R - 2, 2 * R + 4, 2 * R + 4); g.strokeStyle = g.fillStyle = colors[p.who]; g.lineWidth = 1.5; if (!near) g.strokeRect(cx - R, cy - R, 2 * R, 2 * R); const W1 = Math.max(4, Math.min(6, w)), H1 = Math.max(3, Math.min(6, h)); g.fillRect(cx - W1 / 2, cy - H1 / 2, W1, H1); }
      else { g.fillStyle = colors[p.who]; g.fillRect(x, y, w, h); }
      if (stems && w >= 38 && h >= 16.5) { g.fillStyle = colors.paper; g.font = '600 12px "IBM Plex Sans", sans-serif'; g.fillText(C[p.i].code, x + w / 2, y + h / 2 + .5); } g.globalAlpha = 1; }
  }
  /* A mark with room for it carries its number. */
  function numbers() {
    g.textAlign = "center"; g.textBaseline = "middle"; if (!stems) return; g.textAlign = "center"; g.textBaseline = "middle"; for (const yes of [true, false]) { g.font = `${yes ? 600 : 500} 12px "IBM Plex Sans", sans-serif`; g.fillStyle = yes ? colors.paper : colors.ink;
      for (let i = 0; i < N; i++) { const k = i * 5, w = now[k + 2], h = now[k + 3], a = now[k + 4]; if (w < 38 || h < 16.5 || a < .3 || now[k + 1] > H || (C[i].n >= need) !== yes) continue; g.globalAlpha = a * stems; g.fillText(C[i].code, now[k] + w / 2, now[k + 1] + h / 2 + .5); } }
    g.globalAlpha = 1;
  }
  function step(t) { const p = Math.min(1, (t - t0) / 560), e = ease(p), gone = Math.min(1, p * 2.4); for (let i = 0; i < now.length; i += 5) { for (let j = 0; j < 4; j++) now[i + j] = from[i + j] + (to[i + j] - from[i + j]) * e; now[i + 4] = from[i + 4] + (to[i + 4] - from[i + 4]) * (to[i + 4] ? e : gone); } stems = Math.max(0, p * 5 - 4); if (p === 1) H = tall; paint(); each?.(e, stems); if (p < 1) raf = requestAnimationFrame(step); else { raf = 0; const d = done; done = null; d?.(); } }
  return {
    get moving() { return !!raf; },
    look(c) { colors = c; }, need(n) { need = n; }, pins(p) { pins = p; }, paint, hot(i) { if (i !== hot) { hot = i; if (!raf) paint(); } },
    size(w, h) { W = w; tall = h; H = Math.max(H, h); },
    /** put(i, x, y, w, h) for every code in view; the rest fade where they stand. */
    set(place, { jump = false, then = null, step: on = null } = {}) {
      cancelAnimationFrame(raf); raf = 0; each = on; from.set(now); for (let i = 0; i < N; i++) to[i * 5 + 4] = 0;
      place((i, x, y, w, h) => { const k = i * 5; to[k] = x; to[k + 1] = y; to[k + 2] = w; to[k + 3] = h; to[k + 4] = 1; if (from[k + 4] < .02) { from[k] = x; from[k + 1] = y; from[k + 2] = w; from[k + 3] = h; } });
      for (let i = 0; i < N; i++) { const k = i * 5; if (!to[k + 4]) for (let j = 0; j < 4; j++) to[k + j] = from[k + j]; }
      done = then; if (jump || first || still.matches) { first = false; now.set(to); H = tall; stems = 1; paint(); each?.(1, 1); done = null; then?.(); return; }
      each?.(0, 0);
      t0 = performance.now(); raf = requestAnimationFrame(step);
    },
    from: (i) => (from[i * 5 + 4] > .02 ? from[i * 5 + 1] : null),
    at: (i) => [to[i * 5], to[i * 5 + 1], to[i * 5 + 2], to[i * 5 + 3]],
  };
}

/**
 * Lays the parts of a service out as bands of one width: each holds all its codes, one mark each, most lists first, top to bottom and then across.
 * Where the numbers can all be printed on about one screen, they are. Otherwise a band is as tall as it has codes; and where that would leave most bands a hairline, the small ones are printed and the largest keep small marks.
 */
export function bands(groups, { W, room, pad, least, phone }) {
  const per = Math.floor(W / 42), lines = groups.map((g) => Math.ceil(g.codes.length / per)), sum = (f) => groups.reduce((t, g, i) => t + f(g, i), 0), printed = (h) => (g, i) => Math.max(least(g, true), lines[i] * h + pad(g, true));
  const far = Math.max(room, phone ? 1100 : 900), all = sum(printed(18)) <= far, T = all ? [23, 20, 18].find((h) => sum(printed(h)) <= room) ?? 18 : 18;
  /* One height for a code, k, that fills the room left by the bands that are printed. */
  const fill = (is, space) => { let lo = 0, hi = 500 / W; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; sum((g, j) => (is[j] ? printed(18)(g, j) : Math.max(least(g, false), g.codes.length * m + pad(g, false)))) > space ? (hi = m) : (lo = m); } return lo; };
  let is = groups.map(() => all), k = all ? 1 : phone ? Math.min(8.5 / W, 1100 / sum((g) => g.codes.length)) : fill(is, room);
  if (!all) {
    const tall = groups.map((g) => g.codes.length * k).sort((a, b) => a - b);
    if (tall[Math.floor((tall.length - 1) / 2)] < 12) for (const R of [...new Set(lines)].sort((a, b) => b - a).slice(1)) { const some = lines.map((n) => n <= R), rest = groups.filter((_, i) => !some[i]), low = Math.min(...rest.map((g) => g.codes.length)), at = fill(some, far); if (at * low < R * 18) continue; is = some; k = Math.max(fill(some, room), R * 18 / low); break; }
  }
  const area = Math.max(k * W, 5.5), small = Math.max(3, Math.min(16, Math.round(Math.sqrt(area / 1.6)))); let y = 0;
  const out = groups.map((g, i) => { const n = g.codes.length, ch = is[i] ? T : small, rows = is[i] ? lines[i] : Math.max(1, Math.round(n * area / W / ch)), cols = Math.ceil(n / rows), h = rows * ch, H = Math.max(least(g, is[i]), h + pad(g, is[i])), b = { g, rows, cols, cw: W / cols, ch, h, y, H, print: is[i] }; y += H; return b; });
  return { bands: out, height: y };
}
