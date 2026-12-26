// What an order settles. Pure arithmetic, no page: used by main.js and by the test in the scratch folder.
/** Every weighting that keeps the order is a blend of "the first alone", "the first two equally", "the first three equally" and so on.
 * So a county is known by its average at each of those steps, and one that is level or ahead at every step is ahead under every such weighting. */
export const steps = (points) => { let t = 0; return points.map((p, i) => (t += p) / (i + 1)); };
const EPS = 1e-9;

/** The most that the worst row of M can be made, over all blends of its columns: a matrix game, solved by the simplex method with Bland's rule. */
export function best(M) {
  if (!M.length) return Infinity;
  const n = M[0].length, m = M.length, K = 1 - Math.min(...M.flat());
  const T = Array.from({ length: n }, (_, j) => [...M.map((r) => r[j] + K), ...Array.from({ length: n }, (_, k) => +(k === j)), 1]), z = [...Array(m).fill(-1), ...Array(n).fill(0), 0], base = T.map((_, j) => m + j);
  for (let guard = 0; guard < 500; guard++) {
    const e = z.findIndex((x, i) => i < m + n && x < -1e-12); if (e < 0) break;
    let out = -1, q = Infinity; T.forEach((r, i) => { if (r[e] > 1e-12) { const x = r.at(-1) / r[e]; if (x < q - 1e-13 || (Math.abs(x - q) <= 1e-13 && base[i] < base[out])) { q = x; out = i; } } });
    if (out < 0) break; const p = T[out][e]; T[out] = T[out].map((x) => x / p); base[out] = e;
    for (const r of [...T.filter((_, i) => i !== out), z]) { const f = r[e]; if (f) T[out].forEach((x, i) => { r[i] -= f * x; }); }
  }
  return 1 / z.at(-1) - K;
}
const subsets = (a) => a.reduce((all, x) => all.concat(all.map((y) => [...y, x])), [[]]).sort((x, y) => y.length - x.length);

/** V: { county: [average at each step] }, L and H the same at the low and high end of the published ranges. */
export function settle(V, L, H) {
  const ids = Object.keys(V), less = (a, b) => V[a].map((x, i) => x - V[b][i]), rel = {};
  for (const a of ids) for (const b of ids) if (a !== b) { const d = less(a, b); if (d.every((x) => x >= -EPS) && d.some((x) => x > EPS)) rel[`${a}>${b}`] = L[a].every((x, i) => x >= H[b][i] - EPS) ? "firm" : "ranges"; }
  const ahead = (a, b) => !!rel[`${a}>${b}`], above = Object.fromEntries(ids.map((c) => [c, ids.filter((x) => ahead(x, c))])), below = Object.fromEntries(ids.map((c) => [c, ids.filter((x) => ahead(c, x))]));
  const places = Object.fromEntries(ids.map((c) => {
    const open = ids.filter((x) => x !== c && !ahead(x, c) && !ahead(c, x)), sets = subsets(open);
    // the certain ones may tie at a corner; a county is given the place it has where they do not
    const hi = sets.find((s) => best(s.map((x) => less(c, x))) >= -EPS), lo = sets.find((s) => !s.length || best(s.map((x) => less(x, c))) > 1e-7);
    return [c, [1 + above[c].length + open.length - hi.length, 1 + above[c].length + lo.length]];
  }));
  const near = Object.keys(rel).map((k) => k.split(">")).filter(([a, b]) => !ids.some((m) => ahead(a, m) && ahead(m, b)));
  return { ids, rel, ahead, above, below, places, near, settled: Object.keys(rel).length, pairs: (ids.length * (ids.length - 1)) / 2 };
}
