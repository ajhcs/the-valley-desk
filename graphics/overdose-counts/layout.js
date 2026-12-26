// Where everything stands, in both pictures. No drawing here: only numbers.
export const Y0 = 2010, YL = 2025, ROLL = 2026, YEARS = Array.from({ length: ROLL - Y0 + 1 }, (_, i) => Y0 + i);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), APART = 2.7, SPAN = YL - Y0 + APART;
/** A period along the years, in steps. The twelve months to May 2026 are not a calendar year, so they stand clear of the years. */
export const along = (y) => (y <= YL ? y - Y0 : YL - Y0 + (y - YL) * APART);
export const yearAt = (u) => (u <= YL - Y0 ? u + Y0 : YL + (u - (YL - Y0)) / APART);

/** The columns: on a wide page the five counts stand at the left and the drawing at the right; on a narrow one the drawing comes first and the counts are under it. */
export function columns(W) {
  const wide = W >= 860, M = W < 700 ? 20 : W < 860 ? 48 : W < 1100 ? 56 : W < 1200 ? 72 : Math.max(96, W * .07, (W - 1400) / 2), w = W - 2 * M;
  const col = wide ? clamp(w * .29, 276, 336) : w, gap = wide ? clamp(w * .05, 36, 64) : 0;
  return { W, wide, phone: !wide, snug: !wide || w - col - gap < 600, M, w, col, gap, rx: wide ? M + col + gap : M, rw: wide ? w - col - gap : w };
}

/**
 * The rest, once the words have been measured. head, rows and say are heights in pixels.
 * max is the highest count in any year here, most the highest in any place: a stroke is one person and has the same size everywhere.
 */
export function plan(C, view, { max, most, head, rows, say, key }) {
  const { wide, rx, rw } = C, tall = view > 850, low = view < 700, block = wide ? 16 : 9;
  const title = !wide ? 22 : tall ? 58 : low ? 26 : 34, top = title + head + (!wide ? 20 : tall ? 50 : 32), sayY = wide ? top - 4 : top, tT = sayY + say + (wide ? (tall ? 28 : 18) : 16);
  const per = rw >= 560 ? 150 : 100, lines = Math.ceil(max / per), full = Math.ceil(most / per), gate = (rw - (per / 50 - 1) * block) / (per / 5), sp = gate * .185, foot = low ? 108 : 118;
  const H0 = wide ? Math.max(view, top + rows + key + 60, tT + full * 17 + 44 + 24 + foot) : 0, least = tall ? 62 : 44;
  const pitch = wide ? Math.min(46, (H0 - foot - least - 38 - tT) / full) : 17, h = Math.min(pitch * .72, gate * 1.05), end = tT + lines * pitch;
  // where the people take less room, their years have more
  const high0 = wide ? clamp(H0 - foot - end - 90, least, 250) : clamp(250 - lines * pitch, 50, 170), base = wide ? H0 - foot : end + 36 + high0, lid0 = base - high0 - 24;
  const rowsY = wide ? top : base + 76, H = wide ? H0 : rowsY + rows + 22 + key + 62, axis = wide ? 44 : 38, step = (rw - axis - (wide ? 40 : 34)) / SPAN;
  const chart = [{ x0: rx + axis, step, base, high: high0 }, { x0: rx + axis, step, base, high: base - (!wide ? top + 62 : C.snug ? top + 72 : top - 4) }];
  return { ...C, H, title, top, sayY, tT, rowsY, per, block, lines, gate, sp, pitch, h, chart, lid: [lid0, top - 12], line: clamp(sp * .3, .9, 2.4), max, most, keyY: wide ? H - 28 - key : rowsY + rows + 22 };
}

/** Stroke i, counted from 1: two ends of a line. Every fifth lies across the four before it, and every fifty stand together. */
const left = (L, g) => L.rx + g * L.gate + Math.floor(g / 10) * L.block + L.sp * .9;
export function stroke(L, i, out, at) {
  const j = (i - 1) % L.per, r = Math.floor((i - 1) / L.per), g = Math.floor(j / 5), s = j % 5, x = left(L, g), y = L.tT + r * L.pitch;
  const a = wobble(i), b = wobble(i + 7000), c = wobble(i + 3000), k = L.sp * .13;
  if (s < 4) { out[at] = x + s * L.sp + a * k; out[at + 1] = y + b * k * 1.6; out[at + 2] = x + s * L.sp + c * k; out[at + 3] = y + L.h + a * k * 1.6; }
  else { out[at] = x + L.sp * 3.85 + c * k; out[at + 1] = y + L.h * .15 + a * k * 1.6; out[at + 2] = x - L.sp * .85 + a * k; out[at + 3] = y + L.h * .85 + b * k * 1.6; }
}
const wobble = (i) => { const x = Math.sin(i * 127.1) * 43758.5; return (x - Math.floor(x)) * 2 - 1; };

/**
 * Names set beside the last point of each line, clear of every line and of each other.
 * ends: { k, x, y, forms: [{ lines, w, h }] }; paths: lists of [x, y] along each line; box: the room there is.
 */
export function endNames(ends, paths, box) {
  const every = paths.flatMap((p) => p.flatMap(([x, y], i) => { if (!i) return [[x, y]]; const [a, b] = p[i - 1], n = Math.max(1, Math.ceil(Math.hypot(x - a, y - b) / 5)); return Array.from({ length: n }, (_, j) => [a + (x - a) * (j + 1) / n, b + (y - b) * (j + 1) / n]); })), grid = [...new Map(every.map((d) => [`${Math.round(d[0] / 6)}|${Math.round(d[1] / 6)}`, d])).values()], put = {}, taken = [];
  for (const e of ends) {
    let best = null, least = Infinity; const far9 = Math.max(...e.forms.map((f) => f.w)) + 80, dots = grid.filter(([a, b]) => Math.abs(a - e.x) < far9 && Math.abs(b - e.y) < 150);
    for (const [n, f] of e.forms.entries()) for (let x = e.x - f.w - 60; x <= e.x + 70; x += 6) for (let y = e.y - f.h - 64; y <= e.y + 64; y += 5) {
      if (x < box.x || y < box.y || x + f.w > box.x + box.w || y + f.h > box.y + box.h) continue;
      const nx = clamp(e.x, x, x + f.w), ny = clamp(e.y, y + 4, y + f.h - 4), far = Math.hypot(nx - e.x, ny - e.y); let cost = Math.max(0, far - 9) * 1.4 + (far < 8 ? 300 : 0) + n * 9 + (x < e.x ? 7 : 0);
      if (cost >= least) continue; for (const t of taken) if (x < t.x + t.w + 8 && t.x < x + f.w + 8 && y < t.y + t.h + 2 && t.y < y + f.h + 2) cost += 900;
      if (cost < least && far > 14) for (let u = .2; u < .95; u += .1) for (const [a, b] of dots) if (Math.abs(a - mixed(e.x, nx, u)) < 3 && Math.abs(b - mixed(e.y, ny, u)) < 3) cost += 25;
      if (cost < least) for (const [a, b] of dots) if (a > x - 5 && a < x + f.w + 5 && b > y - 1 && b < y + f.h + 1) { cost += 34; if (cost >= least) break; }
      if (cost < least) { least = cost; best = { x, y, w: f.w, h: f.h, lines: f.lines, nx, ny, far }; }
    }
    if (best) { taken.push(best); put[e.k] = best; }
  }
  return put;
}
const mixed = (a, b, u) => a + (b - a) * u;
