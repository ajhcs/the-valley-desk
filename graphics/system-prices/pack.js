/* Beads in a capsule. Half a capsule is filled from the seam outward, and is as long as its beads need, so length is a count. */
const memo = new Map();
/** n beads, rows across, one pitch apart: { len, at: [[distance from the seam, across], ...] } in pitches, nearest the seam first.
 * The first `inner` of them end their own column, short if need be, so that the next group starts on a new one. */
export function half(n, rows, inner = 0) {
  if (inner >= n) inner = 0; const key = `${n}|${rows}|${inner}`; if (memo.has(key)) return memo.get(key); const r = rows / 2 + 0.12, all = (len) => {
    const out = [], rx = Math.min(r, len), edge = 0.44;
    for (let i = 0, u = 0.56; u < len - 0.4; i++, u += 0.866) for (let v = -(rows - 1) / 2 + (i % 2 ? 0.5 : 0); v <= (rows - 1) / 2 + 1e-6 - (i % 2 ? 0.5 : 0); v++) {
      const c = len - rx, x = u <= c ? 0 : (u - c) / Math.max(0.01, rx - edge); if (x * x + (v / (r - edge)) ** 2 <= 1.0001) out.push([u, v]);
    } return out; };
  const middle = (col, k) => [...col].sort((a, b) => Math.abs(a[1]) - Math.abs(b[1])).slice(0, k), take = (cols, k) => { const out = []; while (k > 0 && cols.length) { const c = middle(cols.shift(), k); out.push(...c); k -= c.length; } return k > 0 ? null : out; };
  const lay = (len) => { const cols = [...Map.groupBy(all(len), ([u]) => u).entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c), a = take(cols, inner), b = a && take(cols, n - inner); return b && [...a, ...b]; };
  let len = n ? 1 : 0.5, at = []; if (n) while (!(at = lay(len))) len += 0.05;
  at.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const out = { len, r, at }; memo.set(key, out); return out;
}
/** The beads that are the same price stand on the seam, between the halves. */
export function band(n, rows) { if (!n) return { wide: 0, at: [] }; const cols = Math.ceil(n / rows), at = []; for (let i = 0; i < n; i++) { const c = Math.floor(i / rows), here = Math.min(rows, n - c * rows); at.push([(c - (cols - 1) / 2) * 0.98, (i % rows) - (here - 1) / 2]); } return { wide: cols * 0.98 + 0.12, at }; }
/** left, same and right as rows already in order from the seam outward -> places in pitches with 0 at the seam's middle. */
export function capsule(left, same, right, rows) {
  const open = (rs) => rs.filter((r) => !r.every).length, L = half(left.length, rows, open(left)), R = half(right.length, rows, open(right)), S = band(same.length, rows), g = S.wide / 2, out = [];
  L.at.forEach(([u, v], i) => out.push([left[i], -g - u, v])); S.at.forEach(([u, v], i) => out.push([same[i], u, v])); R.at.forEach(([u, v], i) => out.push([right[i], g + u, v]));
  return { beads: out, from: -g - L.len, to: g + R.len, g, r: L.r, lenL: L.len, lenR: R.len };
}
