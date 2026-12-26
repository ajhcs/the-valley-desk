// Distances, outline centers and a small fitted map. Straight lines on a sphere, no roads.
import { s } from "../shared/page.js";
const R = Math.PI / 180;
export const miles = (a, b) => 2 * 3958.7613 * Math.asin(Math.sqrt(Math.sin((a.lat - b.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((a.lon - b.lon) * R / 2) ** 2));
const polys = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
/** Area-weighted center of an outline, holes taken out. */
export function center(g) {
  let A = 0, X = 0, Y = 0;
  for (const p of polys(g)) p.forEach((r, i) => {
    const [x0, y0] = r[0]; let a = 0, sx = 0, sy = 0;
    for (let j = 0; j + 1 < r.length; j++) { const x1 = r[j][0] - x0, y1 = r[j][1] - y0, x2 = r[j + 1][0] - x0, y2 = r[j + 1][1] - y0, k = x1 * y2 - x2 * y1; a += k; sx += (x1 + x2) * k; sy += (y1 + y2) * k; }
    const f = Math.sign(a) * (i ? -1 : 1); A += f * a / 2; X += f * (sx / 6 + x0 * a / 2); Y += f * (sy / 6 + y0 * a / 2);
  });
  return { lon: X / A, lat: Y / A };
}
export function inside(pt, g) {
  return polys(g).some((p) => p.reduce((hit, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if (yi > pt.lat !== yj > pt.lat && pt.lon < (xj - xi) * (pt.lat - yi) / (yj - yi) + xi) c = !c; } return c ? !hit : hit; }, false));
}
const K = Math.cos(40 * R);
export const boxOf = (feats) => { let b = [1e9, 1e9, -1e9, -1e9]; for (const f of feats) for (const p of polys(f.geometry)) for (const [x, y] of p[0]) b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)]; return b; };
/** Fits a longitude and latitude box into W by H. */
export function fit(box, W, H, pad = 10) {
  const w = (box[2] - box[0]) * K, h = box[3] - box[1], z = Math.min((W - 2 * pad) / w, (H - 2 * pad) / h), ox = (W - z * w) / 2, oy = (H - z * h) / 2;
  const x = (lon) => ox + z * (lon - box[0]) * K, y = (lat) => H - oy - z * (lat - box[1]);
  const path = (g) => polys(g).map((p) => p.map((r) => "M" + r.map(([a, b]) => `${x(a).toFixed(1)},${y(b).toFixed(1)}`).join("L") + "Z").join("")).join("");
  return { x, y, path, mile: z / 69.1, invert: (px, py) => ({ lon: (px - ox) / z / K + box[0], lat: (H - oy - py) / z + box[1] }) };
}
/** Text that skips itself when it would cover text already drawn. */
export function labeller(W, H) {
  const used = [], put = (svg, x, y, text, cls = "", gap = 8) => {
    const w = text.length * 6.6 + 4, h = 14;
    for (const [a, dx, dy] of [["start", gap, 4], ["end", -gap, 4], ["middle", 0, -gap - 2], ["middle", 0, gap + 11]]) {
      const l = a === "start" ? x + dx : a === "end" ? x + dx - w : x - w / 2, t = y + dy - 11, b = [l, t, l + w, t + h];
      if (l < 2 || l + w > W - 2 || t < 2 || t + h > H - 2 || used.some((u) => u[0] < b[2] && u[2] > b[0] && u[1] < b[3] && u[3] > b[1])) continue;
      used.push(b); svg.append(s("text", { x: x + dx, y: y + dy, "text-anchor": a, class: `lab ${cls}` }, text)); return true;
    }
    return false;
  };
  /** Keeps labels off a mark. */
  put.reserve = (x, y, r = 7) => used.push([x - r, y - r, x + r, y + r]);
  return put;
}
