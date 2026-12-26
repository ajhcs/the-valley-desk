// Where the companies float. Across the river is the data. Up and down is each company's own berth, the same in every
// view, so a new county moves a company sideways and changes its size. Only what touches gives way, and only along the river.

/** Berths, as a part of the river's length, found once by trying every pair of counties (see manifest). */
export const BERTHS = {
  across: {"aetna": 0.707, "independence": 0.505, "unitedhealthcare": 0.183, "humana": 0.38, "healthspring": 0.786, "jefferson-health-plans": 0.097, "clover": 0.315, "elevance": 0.92, "horizon": 0.864, "devoted": 0.274, "wellcare": 0.839, "highmark": 0.893, "upmc": 0.157, "trinity-life": 0.96, "innovage-life": 0.822, "provider-partners": 0.704, "blue-cross-blue-shield-of-michigan": 0.075, "geisinger": 0.744, "capital-health-life": 0.6, "longevity": 0.213, "capital-blue-cross": 0.202, "inspira-life": 0.057, "perennial": 0.152},
  down: {"aetna": 0.804, "independence": 0.413, "unitedhealthcare": 0.193, "humana": 0.529, "healthspring": 0.1, "jefferson-health-plans": 0.658, "clover": 0.5, "elevance": 0.348, "horizon": 0.767, "devoted": 0.898, "wellcare": 0.942, "highmark": 0.755, "upmc": 0.172, "trinity-life": 0.222, "innovage-life": 0.969, "provider-partners": 0.03, "blue-cross-blue-shield-of-michigan": 0.601, "geisinger": 0.824, "capital-health-life": 0.059, "longevity": 0.391, "capital-blue-cross": 0.13, "inspira-life": 0.351, "perennial": 0.233},
};

/** nodes: { id, r, s, t }, with s its berth. Returns each place along the river. A plain function of size and place, so every moment of a move is as clear as its end. */
export function berth(nodes, { S, edge, pad }) {
  const live = nodes.filter((n) => n.r > .2).map((n) => ({ ...n })).sort((a, b) => a.s - b.s || (a.id < b.id ? -1 : 1));
  for (let k = 0; k < 90; k++) {
    let moved = 0;
    for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j], gap = a.r + b.r + pad * Math.min(1, Math.min(a.r, b.r) / 8), dt = a.t - b.t;
      if (Math.abs(dt) >= gap) continue;
      const need = Math.sqrt(gap * gap - dt * dt) - (b.s - a.s); if (need <= .01) continue;
      const share = b.r ** 2 / (a.r ** 2 + b.r ** 2); a.s -= need * share; b.s += need * (1 - share); moved = Math.max(moved, need);
    }
    for (const n of live) n.s = Math.max(edge + n.r, Math.min(S - edge - n.r, n.s));
    if (moved < .05) break;
  }
  return new Map(live.map((n) => [n.id, n.s]));
}

const ROW = { 16: 20, 13: 16 };
/** A name as one line, or two where it has a natural break. */
export const lines = (name) => { const w = name.replace(/([a-z])([A-Z])/g, "$1​$2").split(/[ ​]/), out = [[name]]; for (let i = 1; i < w.length; i++) out.push([w.slice(0, i).join(" "), w.slice(i).join(" ")]); return out.sort((a, b) => a.length - b.length || Math.max(...a.map((x) => x.length)) - Math.max(...b.map((x) => x.length))); };

/** Names, in order of size, the chosen company first. Inside its circle if it fits, else in the clearest place beside it. On a phone a name is 16 where it fits and 13 where it does not. */
export function names(items, { width, phone, circles, solid, cost, bounds }) {
  const out = new Map(), taken = [...solid], side = phone ? 7 : 14, apart = phone ? 8 : 3, sizes = phone ? [16, 13] : [16], free = (b, me, over) => b.x0 > bounds.x0 && b.x1 < bounds.x1 && b.y0 > bounds.y0 && b.y1 < bounds.y1 && (over || !circles.some((c) => c.id !== me && touch(c, b, 3))) && !taken.some((o) => o.x0 < b.x1 + side && o.x1 > b.x0 - side && o.y0 < b.y1 + apart && o.y1 > b.y0 - apart);
  /** A name that lies closer to another circle than to its own would be read as that one's. */
  const off = (c, b) => Math.hypot(Math.max(b.x0 - c.x, 0, c.x - b.x1), Math.max(b.y0 - c.y, 0, c.y - b.y1)) - c.r, astray = (b, n) => { const own = off(n, b); return circles.some((c) => c.id !== n.id && c.r > 4 && off(c, b) < own + 2) ? (n.must ? 1e7 : 70) : 0; };
  const meet = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0; let lead = null; // the chosen company's name, which nothing may run into
  for (const n of items) {
    let best = null; const forms = sizes.flatMap((px) => (n.forms ?? lines(n.name)).map((t, i) => ({ t, i, px })));
    const box = (dx, dy, { t, px }) => { const w = Math.max(...t.map((x, i) => width(x, n.must && !/members$/.test(x), px))) / 2, h = t.length * ROW[px] / 2; return { x0: n.x + dx - w, x1: n.x + dx + w, y0: n.y + dy - h, y1: n.y + dy + h, w, h }; };
    if (!n.forms) for (const f of forms) if (!(lead && meet(lead, box(0, 0, f))) && f.t.every((x) => Math.hypot(width(x, false, f.px) / 2 + 3, ROW[f.px] * (f.t.length > 1 ? .9 : .4)) < n.r)) { best = { dx: 0, dy: 0, lines: f.t, inside: true, big: f.px === 16, b: box(0, 0, f) }; break; }
    for (const over of n.must ? [false, true] : [false]) if (!best) for (const f of forms) {
      const { w, h } = box(0, 0, f), gap = n.r < 6 ? 6 : 8, at = [];
      // Beside it first, right before left, then around it, then a little farther off.
      for (const far of n.must ? [0, 7, 14, 26, 40] : [0, 7, 14]) for (let k = 0; k < 24; k++) {
        const u = Math.cos(k * Math.PI / 12), v = Math.sin(k * Math.PI / 12); let d = n.r; while (Math.hypot(Math.max(0, Math.abs(d * u) - w), Math.max(0, Math.abs(d * v) - h + 3)) < n.r + gap * (.45 + .55 * Math.abs(u)) + far) d += 1;
        at.push([d * u, d * v, (u < 0 ? 1 : 0) + Math.abs(v) * 4 + far * 1.2]);
      }
      for (const p of n.rail ?? []) at.push([p.x + p.side * (w + p.gap), p.y, p.dear]);
      for (const [dx, dy, dear] of at) { const b = box(dx, dy, f); if (!free(b, n.id, over)) continue; const c = dear + astray(b, n) + (over ? circles.reduce((t, c) => t + (c.id === n.id ? 0 : Math.max(0, -off(c, b))), 0) * 3 : 0) + (f.i ? 7 + (f.i - 1) * 9 : 0) + (f.px === sizes[0] ? 0 : 9) + cost(b, n); if (!best || c < best.c) best = { dx, dy, lines: f.t, inside: false, big: f.px === 16, b, c, over: c >= 20 }; }
    }
    if (best && (best.inside || best.c < (n.must ? 1e6 : 100))) { out.set(n.id, best); taken.push(best.b); if (n.must) lead = best.b; }
  }
  return out;
}
export const touch = (c, b, pad = 0) => { const dx = Math.max(b.x0 - c.x, 0, c.x - b.x1), dy = Math.max(b.y0 - c.y, 0, c.y - b.y1); return dx * dx + dy * dy < (c.r + pad) ** 2; };
