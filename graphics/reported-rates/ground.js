// The ground: where at least one hospital is ahead on both. Every hospital covers all that lies behind it, to the left of it and below it.
/** corners: [x, y] of each hospital in the contest, better to the right and up. Returns the outline of all they cover, one closed path. */
export function cover(corners, left, bottom) {
  let out = "", top = bottom;
  for (const [x, y] of corners.filter(([x, y]) => x > left && y < bottom).sort((a, b) => b[0] - a[0] || b[1] - a[1])) if (y < top) { out += out ? `H${x.toFixed(1)}V${y.toFixed(1)}` : `M${x.toFixed(1)} ${bottom}V${y.toFixed(1)}`; top = y; }
  return out ? `${out}H${left}V${bottom}Z` : "M0 0";
}

const hit = (a, b, p = 0) => a.x < b.x + b.w + p && a.x + a.w + p > b.x && a.y < b.y + b.h + p && a.y + a.h + p > b.y;
/** The line that ties a name to its mark, from the edge of the mark to the nearest point of the name. Null when the name stands beside it. */
export function tie(b, at) { const x = Math.max(at.x, Math.min(b.x, at.x + at.w)) - b.x, y = Math.max(at.y + 2, Math.min(b.y, at.y + at.h)) - b.y, d = Math.hypot(x, y); return d < b.r + 14 ? null : [b.x + (x / d) * (b.r + 2), b.y + (y / d) * (b.r + 2), b.x + x * (1 - 3 / d), b.y + y * (1 - 3 / d)]; }
const crosses = (t, a, p) => { const n = Math.ceil(Math.hypot(t[2] - t[0], t[3] - t[1]) / 3); for (let i = 0; i <= n; i++) if (hit({ x: t[0] + (t[2] - t[0]) * i / n, y: t[1] + (t[3] - t[1]) * i / n, w: 0, h: 0 }, a, p)) return true; return false; };
/** Puts names beside their marks, where they cover no mark, no line and no other name. A name that would have to go far is left out.
 *  lines: { x, y, w, h, cost }, with own where it is room kept for one name.
 *  boxes, the most important first: { id, x, y, r, bear, shapes: [{ w, h }] }, where bear is how bad a place the name may still take. */
export function settle(boxes, marks, lines, field) {
  const done = [], ties = [], out = new Map();
  for (const b of boxes) {
    let best = null, low = Infinity;
    b.shapes.forEach(({ w, h }, shape) => {
      const g = b.r + 7, spots = [[g, -h - 1], [g, -h / 2], [-w / 2, -h - g + 2], [g, 2], [-w - g, -h / 2], [-w - g, -h - 1], [-w - g, 2], [-w - g, -h - 5], [-w - g, 6], [-w / 2, g - 2], [-w * .8, -h - g + 2], [-w * .2, g - 2], [-w * .2, -h - g + 2], [-w * .8, g - 2], [-w - 5, g + 2]], near = spots.length;
      const flush = field.x + field.w - w - b.x; if (flush < g) spots.unshift([flush, -h - g + 2], [flush, g - 2]);
      for (const far of b.bear >= 600 ? [22, 34, 46, 60, 76] : [22, 34, 46]) spots.push([-w / 2, -h - far], [-w / 2, far], [-w - far, -h / 2], [far, -h / 2], [far * .7, -h - far * .7], [-w - far * .7, far * .7], [-w - far * .7, -h - far * .7], [far * .7, far * .7]);
      spots.forEach(([dx, dy], i) => {
        const at = { x: b.x + dx, y: b.y + dy, w, h }, t = tie(b, at); let cost = Math.min(i, near) * .6 + shape * 6 + (t ? 14 + Math.hypot(t[2] - t[0], t[3] - t[1]) * .5 : 0);
        if (at.x < field.x || at.x + w > field.x + field.w || at.y < field.y || at.y + h > field.y + field.h) return;
        for (const m of marks) if (m.id !== b.id) { const own = { x: m.x - m.r, y: m.y - m.r, w: 2 * m.r, h: 2 * m.r }; if (hit(at, own, 1)) cost += m.big ? 220 : 180; else { const k = b.quiet ? 24 : 9; if (hit(at, { x: m.x - m.r - k, y: m.y - 3, w: 2 * (m.r + k), h: 6 })) cost += 26; } if (t && crosses(t, own, 2)) cost += 90; }
        // nearer to its own mark than to another that carries a name
        const far = (p) => Math.hypot(Math.max(at.x - p.x, 0, p.x - at.x - w), Math.max(at.y - p.y, 0, p.y - at.y - h)), own = far(b); for (const m of marks) if ((m.big || b.quiet) && m.id !== b.id && far(m) < own + 3) cost += 60;
        for (const l of lines) if (l.own !== b.id) { if (hit(at, l, 3)) cost += (l.cost ?? 40) * (b.bear >= 600 ? .5 : 1); if (t && crosses(t, l, 0)) cost += 30; }
        for (const d of done) { if (hit(at, d, 4)) cost += 700; if (t && crosses(t, d, 2)) cost += 300; } for (const o of ties) if (crosses(o, at, 2)) cost += 300;
        if (cost < low) { low = cost; best = { ...at, shape, t }; }
      });
    });
    if (best && low < b.bear) { done.push(best); if (best.t) ties.push(best.t); out.set(b.id, { dx: best.x - b.x, dy: best.y - b.y, shape: best.shape, w: best.w, h: best.h, t: best.t && [best.t[0] - best.x, best.t[1] - best.y, best.t[2] - best.x, best.t[3] - best.y] }); }
  }
  return out;
}
