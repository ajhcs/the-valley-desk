/* Where everything stands. A cell is one person; every county on a picture has cells of the same size, so more people is more ground. */
import { read } from "./data.js";

/** The places of one county's people, filled from the base up (or, on a phone, from the left on). */
function places({ x, y, lines, cell, high, top, n, W, flat }) {
  const cells = Math.max(n, W), up = (u) => (u <= n && n ? (u * high) / n : high + ((u - n) * (top - high)) / Math.max(1, W - n));
  return { cells, at: (i) => { const u = Math.min(cells, (Math.floor(i / lines) + .5) * lines), a = up(u), b = (i % lines + .5) * cell; return flat ? [x + a, y + b] : [x + b, y - a]; } };
}
/** The largest cell with which every block fits, with its name under it and any words beside it. */
function largest(room, blocks, gap, across, label, beside = () => 0) {
  for (let cell = 18; cell > 1; cell -= .05) { const w = blocks.map((b) => across(b, cell) * cell); if (w.reduce((s, v, i) => s + Math.max(v + beside(blocks[i]), label(blocks[i])), 0) + gap * (blocks.length - 1) <= room) return cell; }
  return 1;
}
const nice = (v) => { const step = v > 60 ? 20 : v > 24 ? 10 : 5; return { max: Math.ceil(v / step) * step, step }; };

export function scales(set, v, H) {
  const all = [...set.counties.values()];
  if (v.by === "rate") { const most = Math.max(0, ...all.flatMap((c) => [c.topRate ?? 0, ...Object.values(c.rate).filter(Number.isFinite)])), n = nice(most || 10); const ticks = []; for (let t = 0; t <= n.max; t += n.step) ticks.push([t, (t / n.max) * H, `${t}`]); return { ticks, h: (r) => (r.v / n.max) * H, top: (r) => (r.high / n.max) * H }; }
  const over = Math.max(1, ...all.flatMap((c) => set.periods.map((p) => (c.deaths[p.id] ?? 0) / c.top)));
  return { ticks: [0, 50, 100].map((t) => [t, (t / 100 / over) * H, `${t}%`]), h: (r) => (r.v / r.high / over) * H, top: () => H / over };
}
const pitch = (r, sc) => sc.top(r) / r.k.top; // length along the scale for one person, times the cells across

/** Every county, one block each. */
export function counties(set, v, year, box) {
  const flat = box.flat, sc = scales(set, v, flat ? box.w : box.h), rows = set.order.map((c) => read(set, c, year, v.by)).map((r) => ({ ...r, id: r.k.id }));
  const across = (r, cell) => Math.max(1, Math.round(cell / pitch(r, sc))), label = (r) => (flat ? 0 : box.label(r)), gap = box.gap, beside = (r) => (flat ? 0 : box.beside(r)), over = (r) => (flat ? box.over(r) : 0);
  const cell = flat ? Math.min(12, largest(box.h - rows.reduce((s, r) => s + over(r), 0), rows, gap, across, label)) : largest(box.w - box.spare, rows, gap, across, label, beside);
  const out = []; let at = flat ? box.y + box.head : box.x;
  for (const r of rows) {
    at += over(r); const lines = across(r, cell), w = lines * cell, slot = Math.max(w + beside(r), label(r)), n = r.v === null ? 0 : r.k.deaths[year], high = r.v === null ? 0 : sc.h(r), top = sc.top(r), k = Math.min(cell, Math.abs(top / Math.ceil(r.k.top / lines)));
    const X = flat ? box.x : Math.round(at); // whole pixels, or a hairline shows beside the figures
    const ref = read(set, r.id, set.lastYear.id, v.by), level = ref?.v === null ? null : sc.h(ref);
    out.push({ id: r.id, r, w, lines, slot, over: over(r), high, top, level, n, k, x: X, y: flat ? at : box.y + box.h, ...places({ x: X, y: flat ? at : box.y + box.h, lines, cell, high, top, n, W: r.k.top, flat }) });
    at += slot + gap;
  }
  return { blocks: out, sc, end: at - gap, cell };
}

/** The two chosen counties in every period, on the time line, side by side in the order they have in the other picture, so neither passes through the other on the way. */
export function years(set, v, pair, box, span) {
  const sc = scales(set, v, box.h), here = set.order.filter((c) => pair.includes(c)), one = Math.min(...set.periods.map((p) => span(p)[1] - span(p)[0]));
  const top = here.map((c) => read(set, c, set.latest.id, v.by)), inner = here.length > 1 ? Math.max(3, one * .05) : 0;
  const across = (r, cell) => Math.max(1, Math.round(cell / pitch(r, sc))), base = top.map((r) => ({ ...r })), cell = largest(one, base, inner, across, () => 0);
  const out = [];
  for (const p of set.periods) {
    let x = span(p)[0];
    here.forEach((c, i) => {
      const r = read(set, c, p.id, v.by), lines = across(base[i], cell), w = lines * cell, n = r.v === null ? 0 : r.k.deaths[p.id], high = r.v === null ? 0 : sc.h(r), t = sc.top(r);
      out.push({ id: `${c}|${p.id}`, c, p, r, w, high, top: t, n, x, k: Math.min(cell, t / Math.ceil(r.k.top / lines)), ...places({ x, y: box.y + box.h, lines, cell, high, top: t, n, W: r.k.top, flat: false }) });
      x += w + inner;
    });
  }
  return { cols: out, sc, one, cell };
}
