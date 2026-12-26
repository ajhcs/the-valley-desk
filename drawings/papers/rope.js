// The rope. Closed, its strands lie side by side. Open, they are combed out: each runs level under its own name, then
// gathers again at the two places. A strand keeps one width from end to end, so the key can measure it.
export const SUBJECTS = ["Biomedical and life sciences", "Neuroscience", "Public health", "Clinical care", "Disease research", "Medical imaging", "Research data", "Other science", "Rehabilitation and accessibility"];
export const mix = (a, b, t) => a + (b - a) * t;
const ctx = document.createElement("canvas").getContext("2d"), seen = new Map();
export const wide = (text, weight = 500, px = 13) => { const k = `${weight}${px}${text}`; if (!seen.has(k)) { ctx.font = `${weight} ${px}px "Desk Plex", "IBM Plex Sans", "Helvetica Neue", Arial, sans-serif`; seen.set(k, ctx.measureText(text).width); } return seen.get(k); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The axis of a closed rope, always read from left to right. */
export function axis(a, b, ra, rb) {
  if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) [a, b, ra, rb] = [b, a, rb, ra];
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  return { a, b, ra, rb, L, d: [dx / L, dy / L], turn: Math.atan2(dy, dx), bow: 0 };
}
/** How far a rope stands off its axis at t, 0 to 1. A rope with something in its way hangs around it, bow pixels at the middle. */
export const lies = (f, t) => 4 * f.bow * t * (1 - t);
/**
 * The bow that takes a rope clear of every place that is not one of its ends, so that it never seems to end at one it only passes.
 * others: [x, y, r, weight]; keep: boxes to stay out of; the straight way wins if it is free.
 */
export function around(f, w, others, keep, W, H) {
  const at = others.map(([x, y, r, k]) => { const p = x - f.a[0], q = y - f.a[1]; return [p * f.d[0] + q * f.d[1], q * f.d[0] - p * f.d[1], r, k]; }).filter(([x, y, r]) => x > -r && x < f.L + r && Math.abs(y) < f.L * .3 + r + 20), half = Math.min(w, 60) / 2;
  let best = 0, least = 1e12; const most = Math.min(190, f.L * .3);
  for (let b = 0; b <= most; b += 5) for (const bow of b ? [b, -b] : [0]) {
    let v = b * .5; const y = (x) => 4 * bow * (x / f.L) * (1 - x / f.L);
    for (const [X, Y, r, k] of at) { let d = 1e9; for (let i = -4; i <= 4; i++) { const x = Math.max(0, Math.min(f.L, X + r * i / 4)); d = Math.min(d, Math.hypot(x - X, y(x) - Y)); } const need = r + half + 5; if (d < need) v += k * (1 + (need - d) / need); if (v >= least) break; }
    if (v >= least) continue;
    for (let i = 1; i < 16; i++) { const t = i / 16, o = 4 * bow * t * (1 - t), x = f.a[0] + f.d[0] * f.L * t - f.d[1] * o, z = f.a[1] + f.d[1] * f.L * t + f.d[0] * o; if (x < 8 || x > W - 8 || z < 8 || z > H - 8) v += 60; for (const c of keep) if (x > c[0] && x < c[2] && z > c[1] && z < c[3]) v += 25; }
    if (v < least) { least = v; best = bow; }
  }
  return best;
}

/** A share as it is written: whole percents, and "<1%" for what would round to nothing. */
export const share = (n, of) => (!n ? "0%" : n / of < .005 ? "<1%" : n < of && n / of > .995 ? ">99%" : `${Math.round(100 * n / of)}%`);
/**
 * The rows of a comb: name on its strand, one under the other. total is the width of all strands together and stands for all papers of the pair,
 * so a strand is as thick as its share and two pairs can be laid over each other. was: the counts of the pair it is compared with, drawn as an outline.
 * lit: how many of each subject pass the filters. tight sets a long name on two lines.
 */
const HEAD = 26;
export function comb(counts, total, big, print, tight, air = 7, was = null, lit = null, least = 0, kinds = SUBJECTS, over = "") {
  const live = kinds.map((s) => ({ s, n: counts[s] ?? 0, m: was?.[s] ?? 0 })).filter((r) => r.n || r.m), sum = live.reduce((t, r) => t + r.n, 0), old = live.reduce((t, r) => t + r.m, 0), top = Math.max(...live.map((r) => r.n));
  const small = 13, col = (f) => Math.max(0, ...live.map(f)), size = (r) => (r.n === top && live.length > 1 ? big : small);
  for (const r of live) { r.px = size(r); r.num = lit ? `${print(lit[r.s] ?? 0)} of ${print(r.n)}` : print(r.n); r.pct = share(r.n, sum); r.old = was ? (old ? share(r.m, old) : "none") : ""; r.lit = lit ? (lit[r.s] ?? 0) / Math.max(1, r.n) : null; }
  const c2 = lit ? 0 : was ? col((r) => wide(r.old, 600, r.px)) + 14 : 0, c1 = lit ? 0 : col((r) => wide(r.pct, 600, r.px)) + 12;
  let y = over ? HEAD : 0, off = -total / 2, flat = wide(over, 600);
  for (const r of live) {
    r.w = total * r.n / sum; r.v = was && old ? total * r.m / old : 0; r.draw = r.n ? Math.max(1, r.w) : 0; r.band = Math.max(r.draw, r.v ? Math.max(2.5, r.v) : 0); r.off = off + r.w / 2; off += r.w; r.cols = [c2 + c1, c2, 0];
    r.lines = tight && r.s.length > 18 && r.s.includes(" and ") ? [r.s.slice(0, r.s.indexOf(" and ") + 4), r.s.slice(r.s.indexOf(" and ") + 5)] : [r.s];
    r.top = y; y += r.px * (r.lines.length > 1 ? 2.1 : 1) + 5; r.y = y + r.band / 2; y = Math.max(y + r.band + air, r.top + least); r.end = y;
    flat = Math.max(flat, wide(r.lines.at(-1), 500, r.px) + 16 + wide(r.num, 600, r.px) + c1 + c2, wide(r.lines[0], 500, r.px));
  }
  const two = tight || least > 0, foot = two ? 35 : 17; if (!two) flat = Math.max(flat, 30 + wide("1 study, 100%") + 16 + wide("One subject each")); y += foot; for (const r of live) { r.y -= y / 2; r.top -= y / 2; r.end -= y / 2; }
  return { rows: live, total, sum, height: y, foot: y / 2 - (two ? 22 : 4), two, flat: Math.max(tight ? 128 : 150, Math.ceil(flat)) };
}

/**
 * One side of a strand, from the center of a place to the end of its level part; flip mirrors it for the right side.
 * A place clear of the names sends its strands straight in. One over or under them sends them out and around.
 */
function side(p, e, off, flip, give = 1) {
  const f = flip ? -1 : 1, gap = (e[0] - p[0]) * f, dy = e[1] - p[1], tall = Math.abs(dy), turn = clamp((118 - gap) / 190, 0, 1), th = turn * Math.PI * Math.sign(dy || 1), c = Math.cos(th), s = Math.sin(th), k = Math.min(1, turn * 2), far = Math.max(0, turn * 2 - 1);
  const out = mix(mix(gap * .52, tall * .5, k), Math.max(0, -gap) * 1.1 + 34 + tall * .24, far), back = mix(mix(gap * .52, Math.max(30, tall * .42), k), 34 + tall * .42, far);
  const q = [p[0] - s * off * f, p[1] + c * off];
  return [q, [q[0] + c * out * f * give, q[1] + s * out], [e[0] - back * f * give, e[1]], e];
}
/** How far the strands draw together to go into a place smaller than the rope is thick. */
const gather = (radius, total) => Math.min(1, radius * 1.7 / total);
/** The points of an open strand. box is { x, y, flat, total }. */
export const opened = (f, box, r) => { const l = [box.x - box.flat / 2, box.y + r.y], e = [box.x + box.flat / 2, box.y + r.y]; return [...side(f.a, l, r.off * gather(f.ra, box.total), false, box.give?.[0]), ...side(f.b, e, r.off * gather(f.rb, box.total), true, box.give?.[1]).reverse()]; };
const AT = [0, .13, .26, .39, .61, .74, .87, 1];
/** The same points when the rope is closed: along its own lie, off to one side of the axis. */
export const closed = (f, off) => {
  const c = f.bow, y = AT.map((t) => 4 * c * t * (1 - t)); for (const [i, j] of [[0, 3], [4, 7]]) { const m = (y[i] + 2 * c * (1 - 2 * AT[i]) * (AT[j] - AT[i])); y[i + 1] = y[i] + (m - y[i]) * 2 / 3; y[i + 2] = y[j] + (m - y[j]) * 2 / 3; }
  return AT.map((t, i) => [f.a[0] + f.d[0] * f.L * t - f.d[1] * (off + y[i]), f.a[1] + f.d[1] * f.L * t + f.d[0] * (off + y[i])]);
};
export const blend = (p, q, u) => p.map((a, i) => [mix(a[0], q[i][0], u), mix(a[1], q[i][1], u)]);
const n = (v) => v.toFixed(1);
export const path = (p) => `M${n(p[0][0])} ${n(p[0][1])}C${p.slice(1, 4).map((x) => `${n(x[0])} ${n(x[1])}`).join(" ")}L${n(p[4][0])} ${n(p[4][1])}C${p.slice(5, 8).map((x) => `${n(x[0])} ${n(x[1])}`).join(" ")}`;
const cubic = (p, i, t) => { const m = 1 - t, a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t; return [a * p[i][0] + b * p[i + 1][0] + c * p[i + 2][0] + d * p[i + 3][0], a * p[i][1] + b * p[i + 1][1] + c * p[i + 2][1] + d * p[i + 3][1]]; };
export const dots = (p, k = 18) => { const out = []; for (let i = 0; i <= k; i++) out.push(cubic(p, 0, i / k)); for (let i = 0; i <= k; i++) out.push(cubic(p, 4, i / k)); return out; };

/**
 * Where the comb goes: as near the rope as it can be with no strand across a name, off the page or behind a place,
 * and over as few other places as possible. others: [x, y, r, weight]; keep: boxes to stay out of. Either place may take either side.
 */
export function settle(f0, c, W, H, others, keep, tags) {
  const hw = c.flat / 2, hh = c.height / 2, step = W < 700 ? 7 : 14, edge = W < 700 ? 6 : 34, f1 = { ...f0, a: f0.b, b: f0.a, ra: f0.rb, rb: f0.ra, d: [-f0.d[0], -f0.d[1]], turn: f0.turn + Math.PI, bow: -f0.bow, flip: true };
  const mx = (f0.a[0] + f0.b[0] + f0.d[0] * (f0.ra - f0.rb)) / 2, my = (f0.a[1] + f0.b[1] + f0.d[1] * (f0.ra - f0.rb)) / 2, thick = Math.max(...c.rows.map((r) => r.w)), test = [...new Set([c.rows[0], c.rows.find((r) => r.w === thick), c.rows.at(-1)])].filter((r) => r.n);
  let best = { x: W / 2, y: H / 2, f: f0 }, least = 1e12; const over = (x, y, X, Y, r) => Math.abs(X - x) < hw + r && Math.abs(Y - y) < hh + r;
  const look = (x, y, all) => {
    const near = Math.hypot(x - mx, y - my) * .6; if (near >= least || over(x, y, ...f0.a, f0.ra + 12) || over(x, y, ...f0.b, f0.rb + 12)) return;
    let base = near; for (const [X, Y, r, w] of others) if (over(x, y, X, Y, r + 4)) base += w;
    for (const b of keep) { const ox = Math.min(x + hw + 8, b[2]) - Math.max(x - hw - 8, b[0]), oy = Math.min(y + hh + 8, b[3]) - Math.max(y - hh - 8, b[1]); if (ox > 0 && oy > 0) base += 2000 + ox * oy; }
    for (const t of tags) if (t.every((b) => x + hw + 4 > b[0] && x - hw - 4 < b[2] && y + hh + 4 > b[1] && y - hh - 4 < b[3])) base += 700;
    for (const f of [f0, f1]) {
      let v = base; if (v >= least) continue;
      for (const [p, e, s] of [[f.a, x - hw, 1], [f.b, x + hw, -1]]) { const gap = (e - p[0]) * s; v += clamp((118 - gap) / 190, 0, 1) * 110 + (gap < -8 ? 220 : 0) + Math.max(0, gap - 260) * .3; } // a strand that has to double back is the last resort
      if (v >= least) continue;
      for (const r of all ? c.rows.filter((r) => r.n) : test) {
        const d = dots(opened(f, { x, y, flat: c.flat, total: c.total }, r), 14), m = r.w / 2;
        for (let i = 0; i < d.length; i++) {
          const [X, Y] = d[i], own = i <= 14 ? f.a : f.b, rr = i <= 14 ? f.ra : f.rb, not = i <= 14 ? f.b : f.a, rn = i <= 14 ? f.rb : f.ra; if (Math.hypot(X - own[0], Y - own[1]) < rr) continue;
          if (X < edge + m || X > W - edge - m || Y < edge + m || Y > H - edge - m) v += 320;
          if (i !== 14 && i !== 15 && Math.abs(X - x) < hw + 2 && Y > y - hh - m - 4 && Y < y + hh + m + 5) v += 500;
          if (Math.hypot(X - not[0], Y - not[1]) < rn + m) v += 160;
          for (const b of keep) if (X > b[0] && X < b[2] && Y > b[1] && Y < b[3]) v += 200;
          for (const [ox, oy, or] of others) if (or > 14 && Math.hypot(X - ox, Y - oy) < or + m + 3) v += 40;
        }
      }
      if (v < least) { least = v; best = { x, y, f }; }
    }
  };
  for (let x = hw + edge; x <= W - hw - edge; x += step * 2) for (let y = hh + edge; y <= H - hh - edge; y += step * 2) look(x, y);
  const { x: X, y: Y } = best; least = 1e12; for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) look(clamp(X + i * step / 2, hw + edge, Math.max(hw + edge, W - hw - edge)), clamp(Y + j * step / 2, hh + edge, Math.max(hh + edge, H - hh - edge)), true);
  // Where the page is too narrow for a full turn, all strands of that side turn tighter together.
  const box = { ...best, flat: c.flat, total: c.total, height: c.height, cost: least, give: [1, 1] };
  for (const s of [0, 1]) while (box.give[s] > .4 && c.rows.some((r) => dots(opened(best.f, box, r), 14).slice(s * 15, s * 15 + 15).some(([X]) => X < 4 + r.w / 2 || X > W - 4 - r.w / 2))) box.give[s] -= .05;
  return box;
}
