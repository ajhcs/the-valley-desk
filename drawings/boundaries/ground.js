// The ground: tracts, the streets and water between them, and where the words sit. Census TIGER/Line, 2020. One unit is 111 meters.
import FILES from "files:data";
import lengths from "./lengths.json" with { type: "json" };
import { get } from "../shared/page.js";
import { numbers, lines as unpacked } from "./unpack.js";

const Q = 50, MM_PER_MILE = 1_609_344;
/** What the map file says a stretch of line is: road, water's edge, stream, railway, or nothing mapped. */
const FOLLOWS = ["road", "water", "water", "rail", "none"];
const file = (f) => get(`/_directory-assets/${FILES[f]}`);
const pen = (path, pts) => { for (let i = 0; i < pts.length; i++) i ? path.lineTo(pts[i][0], pts[i][1]) : path.moveTo(pts[i][0], pts[i][1]); };
const NONE = () => [Infinity, Infinity, -Infinity, -Infinity];
const boxOf = (pts, b = NONE()) => { for (const [x, y] of pts) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; } return b; };
/** Does a box come within r of a point? */
export const meets = (b, x, y, r) => b[0] < x + r && b[2] > x - r && b[1] < y + r && b[3] > y - r;
function inside(rings, x, y) { let r = false; for (const g of rings) for (let i = 0, k = g.length - 1; i < g.length; k = i++) if ((g[i][1] > y) !== (g[k][1] > y) && x < ((g[k][0] - g[i][0]) * (y - g[i][1])) / (g[k][1] - g[i][1]) + g[i][0]) r = !r; return r; }
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
/** Joins lines end to end. */
function join(lines) {
  const left = [...lines], out = [];
  while (left.length) {
    let line = left.pop(), more = true;
    while (more) {
      more = false;
      for (let i = 0; i < left.length; i++) {
        const l = left[i];
        if (same(line.at(-1), l[0])) line = [...line, ...l.slice(1)]; else if (same(line.at(-1), l.at(-1))) line = [...line, ...l.slice(0, -1).reverse()];
        else if (same(line[0], l.at(-1))) line = [...l.slice(0, -1), ...line]; else if (same(line[0], l[0])) line = [...l.slice(1).reverse(), ...line]; else continue;
        left.splice(i, 1); more = true; break;
      }
    }
    out.push(line);
  }
  return out;
}
const lengthOf = (l) => { let s = 0; for (let i = 1; i < l.length; i++) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return s; };
const longest = (ls) => ls.reduce((a, b) => (lengthOf(b) > lengthOf(a) ? b : a));
function along(l, s) { if (s <= 0) return l[0]; for (let i = 1; i < l.length; i++) { const dx = l[i][0] - l[i - 1][0], dy = l[i][1] - l[i - 1][1], d = Math.hypot(dx, dy); if (s <= d) return [l[i - 1][0] + (dx * s) / (d || 1), l[i - 1][1] + (dy * s) / (d || 1)]; s -= d; } return l.at(-1); }
const lean = (l, s, e) => { const a = along(l, s - e), b = along(l, s + e); return Math.atan2(b[1] - a[1], b[0] - a[0]); };
const dense = (l, gap) => { const L = lengthOf(l), n = Math.max(1, Math.ceil(L / gap)); return Array.from({ length: n + 1 }, (_, i) => along(l, (L * i) / n)); };

/**
 * The ground comes in two parts. near is Philadelphia and all that a view of one of its boundaries can show; whole() brings the other counties when the reader first goes to them.
 * Tracts keep their numbers through both, and what stood before the second part stays the same object after it.
 */
export async function loadGround() {
  const G = await file("near"), ground = { ids: G.ids, borders: [], byKey: new Map(), water: [], counties: new Map(), all: false, sides: G.ids.map(() => []), rims: new Map() };
  // The Census Bureau numbers parks, airports, bases and yards from 9800 up. Nobody's neighborhood, so none of them is a side of a wall.
  ground.tracts = G.ids.map((id, i) => { let path, rings; const apart = id[5] === "9" && id[6] === "8"; return { i, id, county: id.slice(0, 5), town: G.towns[i], apart, park: apart && /Park$/.test(G.towns[i]) && G.towns[i] !== "Hunting Park", box: NONE(), get rings() { return (rings ??= join(ground.sides[i])); }, get path() { if (!path) { path = new Path2D(); for (const r of this.rings) { pen(path, r); path.closePath(); } } return path; } }; });
  add(ground, G); return ground;
}
let rest_ = null;
export const whole = (ground) => (ground.all ? Promise.resolve() : (rest_ ??= file("far").then((G) => { add(ground, G); ground.all = true; }).catch((e) => { rest_ = null; throw e; })));
function add(ground, G) {
  const { tracts, ids, sides: side, rims } = ground, pairs = new Map(), county = (i) => (i < 0 ? "" : ids[i].slice(0, 5)), ends = numbers(G.sides), runs = numbers(G.runs), towns = tracts.map((t) => t.town); let a = 0, b = 0, r = 0;
  for (const [n, pts] of unpacked(G.lines, Q).entries()) {
    a += ends[2 * n]; b += ends[2 * n + 1]; const follow = []; for (let k = runs[r++], last = 0; k; k--, r += 3) follow.push([G.names[runs[r]], runs[r + 1], (last += runs[r + 2])]);
    if (a >= 0) side[a].push(pts); if (b >= 0) side[b].push(pts);
    if (county(a) !== county(b)) for (const c of [county(a), county(b)]) if (c) (rims.get(c) ?? rims.set(c, []).get(c)).push(pts);
    if (a < 0 || b < 0) continue;
    const key = [ids[a], ids[b]].sort().join("-"), e = pairs.get(key) ?? pairs.set(key, { key, a: Math.min(a, b), b: Math.max(a, b), parts: [], named: {}, kinds: {} }).get(key); e.parts.push(pts);
    for (const [j, [n, kind, from]] of follow.entries()) { const piece = pts.slice(from, (follow[j + 1]?.[2] ?? pts.length - 1) + 1), x = (e.named[n] ??= { n, len: 0, pieces: [] }); const long = lengthOf(piece), f = FOLLOWS[kind] ?? "none"; x.len += long; x.pieces.push(piece); e.kinds[f] = (e.kinds[f] ?? 0) + long; }
  }
  // A tract is drawn once all of its sides are here.
  let own = 0; for (const step of numbers(G.own)) { own += step; side[own].reduce((q, l) => boxOf(l, q), tracts[own].box); }
  roads.main.push(...tiles(unpacked(G.main, Q), 24)); const beside = new Map(), by_ = numbers(G.beside); for (let j = 0; j < by_.length; j += 3) beside.set(`${by_[j]}-${by_[j + 1]}`, G.names[by_[j + 2]]);
  const borders = [...pairs.values()].map((e) => {
    // Simplified lines locate and name a border. Only the full 2020 shared
    // segments measured by scripts/drawings/boundaries-lengths.py set its miles.
    const mm = lengths[e.key];
    if (!Number.isSafeInteger(mm) || mm <= 0) throw new Error(`Missing boundary length for ${e.key}`);
    const all = Object.values(e.named), len = all.reduce((s, x) => s + x.len, 0), best = all.filter((x) => x.n).sort((x, y) => y.len - x.len)[0], ca = county(e.a), cb = county(e.b); let path;
    // The two banks of the Delaware are half a mile and more apart. Nobody lives across the street from the other state.
    // A border is called by the street or water that most of it follows, or the one right beside it. Where there is neither it may still be the edge of a town.
    const known = best && best.len > len * .3, edge = ca !== cb ? (ca === "42101" || cb === "42101" ? "City line" : "County line") : towns[e.a] !== towns[e.b] && ca !== "42101" ? "Municipal line" : "", by = beside.get(`${e.a}-${e.b}`) ?? beside.get(`${e.b}-${e.a}`), name = known ? best.n : by ? `Beside ${by}` : edge;
    // A kind is given only where more than half of the length follows it in the map file. The town names outside Philadelphia are cities, boroughs and townships, so a change of name there is a municipal line.
    const [main, most] = Object.entries(e.kinds).sort((x, y) => y[1] - x[1])[0], kind = most > len * .5 && main !== "none" ? main : edge && most > len * .5 ? "line" : "other";
    return { key: e.key, a: e.a, b: e.b, ca, cb, parts: e.parts, apart: tracts[e.a].apart || tracts[e.b].apart || ca.slice(0, 2) !== cb.slice(0, 2) || (known && best.n === "Delaware River"), miles: mm / MM_PER_MILE, kind, municipal: !!edge, box: e.parts.reduce((b, l) => boxOf(l, b), NONE()), name, on: known ? best.pieces : e.parts, get path() { if (!path) { path = new Path2D(); for (const l of join(this.parts)) pen(path, l); } return path; } };
  });
  const shape = (rings) => { const path = new Path2D(); for (const r of rings) { pen(path, r); path.closePath(); } return { rings, path, box: rings.reduce((b, l) => boxOf(l, b), NONE()) }; };
  ground.borders.push(...borders); for (const x of borders) ground.byKey.set(x.key, x); const wet = unpacked(G.water, Q); let w = 0; for (const n of numbers(G.rings)) ground.water.push(shape(wet.slice(w, (w += n))));
  for (const [c, ls] of rims) if (!ground.counties.has(c) && (c === "42101" || !G.ids)) ground.counties.set(c, shape(join(ls)));
}

/* ---------- streets, cut into tiles so that only what is under the glass is drawn ---------- */
const roads = { main: [], small: new Map() };
function tiles(list, size) { const m = new Map(); for (const p of list) { const b = boxOf(p), k = `${Math.floor((b[0] + b[2]) / 2 / size)},${Math.floor((b[1] + b[3]) / 2 / size)}`, t = m.get(k) ?? m.set(k, { path: new Path2D(), box: NONE() }).get(k); pen(t.path, p); boxOf(p, t.box); } return [...m.values()]; }
/** Loads one county's small streets once, then calls back. */
export function streets(county, then) { if (roads.small.has(county)) return; roads.small.set(county, null); file(`streets-${county}`).then((text) => { roads.small.set(county, { tiles: tiles(unpacked(text, Q), 8), at: performance.now() }); then(); }).catch(() => roads.small.delete(county)); }
export const mainRoads = () => roads.main, smallRoads = () => [...roads.small.values()].filter(Boolean);

/* ---------- where the glass comes to rest over a border, and where the words go ---------- */
const kept = new Map(), CELL = 4, sheets = {};
/** One sheet of ground around the glass, cut out with the page's own shapes, so a place can be tested exactly as it will be drawn. */
function sheet(name, n) { const s = (sheets[name] ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })); if (s.canvas.width !== n) s.canvas.width = s.canvas.height = n; s.globalCompositeOperation = "source-over"; s.setTransform(1, 0, 0, 1, 0, 0); s.clearRect(0, 0, n, n); return s; }
/** Running sums over a sheet: how much of any box is covered, in one step. */
function sums(g, n) { const d = g.getImageData(0, 0, n, n).data, s = new Int32Array((n + 1) * (n + 1)); for (let y = 0; y < n; y++) { let row = 0; for (let x = 0; x < n; x++) { row += d[(y * n + x) * 4 + 3] > 250 ? 1 : 0; s[(y + 1) * (n + 1) + x + 1] = s[y * (n + 1) + x + 1] + row; } } return (x0, y0, x1, y1) => { x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(n, Math.ceil(x1)); y1 = Math.min(n, Math.ceil(y1)); return s[y1 * (n + 1) + x1] - s[y0 * (n + 1) + x1] - s[y1 * (n + 1) + x0] + s[y0 * (n + 1) + x0]; }; }
const full = (at, x, y, w, hh) => { const x0 = Math.floor(x - w), y0 = Math.floor(y - hh), x1 = Math.ceil(x + w), y1 = Math.ceil(y + hh); return at(x0, y0, x1, y1) === (x1 - x0) * (y1 - y0); };
/**
 * rest(border, ground, { r, sizes, less, tag, words(tract, big) -> { num: [w, h], name: [w, h] }, plate(border) -> width })
 *   -> { x, y, w, big, at: { [tract]: [x, y] }, box: { [tract]: [half width, half height] }, plate: { x, y, a, on } }, in units of the ground.
 * It tries views from close to far and to each side of the wall, and takes the nearest to the plain one where both shares and both names
 * lie wholly inside their own tract: on land, off the main roads, clear of the wall, the tract's edge and the rim. In a tract too small for that the words are set smaller.
 */
export function rest(b, ground, o) {
  const id = `${b.key}|${Math.round(o.r)}|${o.whole ? 1 : ""}`; if (kept.has(id)) return kept.get(id);
  const line = longest(b.on), len = lengthOf(line), mid = along(line, len / 2), size = Math.hypot(b.box[2] - b.box[0], b.box[3] - b.box[1]), ideal = Math.max(4.6, Math.min(44, size * 1.7)), r = o.r / CELL, N = Math.ceil(r * 4), c = N / 2, nm = normal(b, ground, b.a), wet = ground.water.filter((w) => meets(w.box, mid[0], mid[1], ideal * 4)); let best = null;
  const lay = (g, k) => g.setTransform(k, 0, 0, k, c - mid[0] * k, c - mid[1] * k);
  // First with room for the street's name beside the wall, then without, then as close as the eye allows.
  // Before that, the view that holds both tracts whole, so that each share is seen to belong to all of its tract and to nothing else.
  const both = [b.a, b.b].flatMap((i) => ground.tracts[i].rings.flat()), hull = boxOf(both), ctr = [(hull[0] + hull[2]) / 2, (hull[1] + hull[3]) / 2], whole = Math.max(...both.map((p) => Math.hypot(p[0] - ctr[0], p[1] - ctr[1]))) * 2 * 1.05;
  const roomy = o.r * .04 + o.tag * 1.24 + 9, plain = Math.max(14, o.r * .105); let gives = 0;
  for (const [clear, edge, fs, less = 0] of o.whole ? [[plain, 8, [0]], [Math.max(10, o.r * .06), 5, [0], 1], [8, 2, [0], 1], [5, 1, [0], 2], [2, 0, [0], 2]] : [...(b.name && roomy > plain ? [[roomy, 8, [0]]] : []), [plain, 8, [0]], [Math.max(10, o.r * .06), 5, [0], 1], ...(b.name && roomy > plain ? [[roomy, 11, [1, .84, 1.2, .7, 1.45, .58, 1.75, .47]]] : []), [plain, 11, [1, .84, 1.2, .7, 1.45, .58, 1.75, .47, .38, .3, .23, .17]], [Math.max(10, o.r * .07), 4, [.7, .5, .36, .26, .19, .14, .1, 1, 1.4, 1.8, 2.4]], [9, 1, [.8, .6, .45, .33, .24, .17, .12, .08, 1.2, 2.1, 3, 4]], [9, 3, [1, .8, .6, .45, .33, .24, .17, .12, 1.3, 1.8, 2.4, 3.2, 4.2], 1], [7, 0, [1, .8, .6, .45, .33, .24, .17, .12, 1.3, 1.8, 2.4, 3.2, 4.2, 5.5, 7, 9, 12], 1]]) { if (best) break; if (fs[0]) gives++;
  for (const f of fs) {
    const w = f ? ideal * f : whole; if (w < .8 || (f && (w > (gives < 6 ? 60 : 110) || (gives < 3 && w > 7 && w > size * 3.1)))) continue; const zoom = !f ? 0 : f < 1 ? -Math.log(f) * 1.15 : Math.log(f) * 1.5; if (best && zoom >= best.cost) continue;
    const k = (2 * r) / w, span = ((N / 2) * 1.42) / k, land = [b.a, b.b].map((i) => { const g = sheet("land", N); lay(g, k); g.fill(ground.tracts[i].path, "evenodd"); g.globalCompositeOperation = "destination-out"; g.lineJoin = "round"; for (const s of wet) g.fill(s.path); g.lineWidth = (2 * edge) / CELL / k; g.stroke(ground.tracts[i].path); g.lineWidth = (2 * clear) / CELL / k; g.stroke(b.path); return sums(g, N); });
    const [road, onIt] = [6, 0].map((more) => { const g = sheet("road", N); lay(g, k); g.lineWidth = Math.max(1, (Math.min(8, Math.max(.8, .11 * k * CELL)) + more) / CELL) / k; for (const q of roads.main) if (meets(q.box, mid[0], mid[1], span)) g.stroke(q.path); return sums(g, N); });
    for (const [bi, big] of (less ? [less === 2 ? 22 : o.less] : o.sizes).entries()) {
      const price = zoom + bi * .8; if (best && price >= best.cost) continue; const W = [o.words(b.a, big, less), o.words(b.b, big, less)];
      // Every place on each side where the words fit, once; then the view that takes one from each at the least cost.
      const spots = W.map(({ num, name }, s) => {
        const hh = (num[1] + name[1]) / 2 / CELL, nw = num[0] / 2 / CELL, tw = name[0] / 2 / CELL, list = [], care = o.care.map((q) => [c + (q.x - mid[0]) * k, c + (q.y - mid[1]) * k]).filter((q) => q[0] > 0 && q[1] > 0 && q[0] < N && q[1] < N), on = 10 / CELL; for (let y = Math.ceil(hh) + 1; y < N - hh - 1; y += 2) for (let x = Math.ceil(Math.max(nw, tw)) + 1; x < N - tw - 1; x += 2) {
          const ny = y - hh + num[1] / 2 / CELL, ty = y + hh - name[1] / 2 / CELL; if (!full(land[s], x, ny, nw, num[1] / 2 / CELL) || !full(land[s], x, ty, tw, name[1] / 2 / CELL)) continue;
          list.push([x - c, y - c, (care.some((q) => Math.abs(q[0] - x) < Math.max(nw, tw) + on && Math.abs(q[1] - y) < hh + on) ? (o.whole ? 6 : 1.4) : 0) + (!road(x - Math.max(nw, tw), y - hh, x + Math.max(nw, tw), y + hh) ? 0 : onIt(x - nw, y - hh, x + nw, ny + num[1] / 2 / CELL) || onIt(x - tw, ty - name[1] / 2 / CELL, x + tw, y + hh) ? 1.5 : 1.3), Math.max(nw, tw), hh]);
        } return list;
      }); if (!spots[0].length || !spots[1].length) continue;
      const tx = -nm[1], ty = nm[0]; for (const u of f ? [0, .22, -.22, .44, -.44, .62, -.62] : [0]) for (const v of !f ? [0] : gives < 3 ? [0, .25, -.25, .5, -.5] : [0, .25, -.25, .5, -.5, .75, -.75, 1, -1, 1.25, -1.25]) {
        const ox = f ? (nm[0] * u + tx * v) * r : (ctr[0] - mid[0]) * k, oy = f ? (nm[1] * u + ty * v) * r : (ctr[1] - mid[1]) * k, off = Math.hypot(u, v); if (off > (gives < 3 ? .7 : 1.4)) continue; const base = price + off * .75; if (best && base >= best.cost) continue;
        const take = spots.map((list) => { let m = null; for (const [x, y, road, hw, hh] of list) { const dx = x - ox, dy = y - oy; if (Math.hypot(Math.abs(dx) + hw, Math.abs(dy) + hh) > r - 2.5) continue; const cost = (Math.abs(Math.hypot(dx, dy) - r * .5) / r) * .7 + road; if (!m || cost < m.cost) m = { cost, x, y }; } return m; });
        if (!take[0] || !take[1]) continue; const cost = base + take[0].cost + take[1].cost; if (best && cost >= best.cost) continue;
        const P = (p) => [mid[0] + p.x / k, mid[1] + p.y / k]; best = { cost, x: mid[0] + ox / k, y: mid[1] + oy / k, w, big, less, whole: !f, at: { [b.a]: P(take[0]), [b.b]: P(take[1]) }, box: Object.fromEntries([b.a, b.b].map((i, s) => [i, [Math.max(W[s].num[0], W[s].name[0]) / 2 / CELL / k, (W[s].num[1] + W[s].name[1]) / 2 / CELL / k]])) };
      }
    }
  }
  }
  if (!best) { // a sliver: each share stands off its own side of the wall
    const w = o.whole ? whole : Math.max(3, ideal * .5), k = (2 * o.r) / w, less = o.whole ? 2 : 0, big = less ? 22 : o.sizes.at(-1), W = [b.a, b.b].map((i) => { const t = o.words(i, big, less); return [Math.max(t.num[0], t.name[0]) / 2, (t.num[1] + t.name[1]) / 2]; }), off = W.map(([x, y]) => (Math.abs(nm[0]) * x + Math.abs(nm[1]) * y + 30) / k);
    best = { x: o.whole ? ctr[0] : mid[0], y: o.whole ? ctr[1] : mid[1], w, big, less, tight: true, at: { [b.a]: [mid[0] + nm[0] * off[0], mid[1] + nm[1] * off[0]], [b.b]: [mid[0] - nm[0] * off[1], mid[1] - nm[1] * off[1]] }, box: { [b.a]: W[0].map((v) => v / k), [b.b]: W[1].map((v) => v / k) } };
    // They stay wholly under the glass, off the wall and off each other, as near to that place as can be.
    const wall = b.parts.flat(), done = []; for (const i of [b.a, b.b]) {
      const [X, Y] = best.at[i], [hw, hh] = best.box[i], R = w / 2 - 6 / k, step = w / 60, mine = ground.tracts[i].rings, other = ground.tracts[i === b.a ? b.b : b.a].rings; let m = null; // words on the other tract would give it the wrong share
      for (let x = best.x - R; x <= best.x + R; x += step) for (let y = best.y - R; y <= best.y + R; y += step) { if (Math.hypot(Math.abs(x - best.x) + hw, Math.abs(y - best.y) + hh) > R) continue; const cost = Math.hypot(x - X, y - Y) + (wall.some((p) => Math.abs(p[0] - x) < hw + 8 / k && Math.abs(p[1] - y) < hh + 8 / k) ? w : 0) + (done.some((q) => Math.abs(q[0] - x) < q[2] + hw + 6 / k && Math.abs(q[1] - y) < q[3] + hh + 6 / k) ? w * 2 : 0) + (o.care.some((q) => Math.abs(q.x - x) < hw + 10 / k && Math.abs(q.y - y) < hh + 10 / k) ? w * .12 : 0) + (inside(other, x, y) ? w : inside(mine, x, y) ? 0 : w * .3); if (!m || cost < m[0]) m = [cost, x, y]; }
      if (m) best.at[i] = [m[1], m[2]]; done.push([...best.at[i], hw, hh]);
      const [cx, cy] = best.at[i], g = ground.tracts[i], e = w / 80; let q = null; if (inside(g.rings, cx, cy)) continue; // else a line runs from the words to the middle of the tract
      for (let x = best.x - R; x <= best.x + R; x += e) for (let y = best.y - R; y <= best.y + R; y += e) if (Math.hypot(x - best.x, y - best.y) < R && inside(g.rings, x, y)) { q ??= [0, 0, 0]; q[0] += x; q[1] += y; q[2]++; }
      if (q) { q = [q[0] / q[2], q[1] / q[2]]; if (inside(g.rings, ...q)) (best.lead ??= {})[i] = q; }
    }
  }
  // Which words stand on a main road: only there does the road stop for them.
  { const k = (2 * r) / best.w, g = sheet("road", N); lay(g, k); g.lineWidth = Math.min(8, Math.max(.8, .11 * k * CELL)) / CELL / k; for (const q of roads.main) if (meets(q.box, best.x, best.y, best.w)) g.stroke(q.path); const d = g.getImageData(0, 0, N, N).data; best.cross = {};
    for (const i of [b.a, b.b]) { const t = o.words(i, best.big, best.less), hh = (t.num[1] + t.name[1]) / 2 / CELL, x = c + (best.at[i][0] - mid[0]) * k, y = c + (best.at[i][1] - mid[1]) * k, hit = (w, y0, y1) => { for (let v = Math.round(y0); v <= y1; v++) for (let u = Math.ceil(x - w + .6); u < x + w - .6; u++) if (d[(v * N + u) * 4 + 3] > 60) return true; return false; }; best.cross[i] = hit(t.num[0] / 2 / CELL, y - hh, y - hh + t.num[1] / CELL) || hit(t.name[0] / 2 / CELL, y + hh - t.name[1] / CELL, y + hh); } }
  // Seen whole, a short wall may have no room for its name; the words beside it give it.
  best.plate = b.name ? beside(b, ground, o, best, wet) : null; if (o.whole && best.plate?.on === null) best.plate = null; best.creek = o.whole ? null : creek(b, ground, o, best, wet); kept.set(id, best); return best;
}
/** The name of the water that crosses the view, where there is room beside it: the longest stretch that is not the boundary in hand. */
function creek(b, ground, o, v, wet) {
  const seen = (x) => x.parts.reduce((n, l) => n + dense(l, v.w / 40).filter((p) => Math.hypot(p[0] - v.x, p[1] - v.y) < v.w * .45).length, 0), wide = (x) => ({ x, n: seen(x) });
  const all = ground.borders.filter((x) => x !== b && x.kind === "water" && x.name && x.name !== b.name && !x.name.startsWith("Beside ") && meets(x.box, v.x, v.y, v.w / 2)).map(wide).filter((q) => q.n > 6).sort((p, q) => q.n - p.n);
  for (const { x } of all) { const P = beside(x, ground, { ...o, tag: 13, plate: () => o.water(x) }, v, wet, b); if (P?.on !== null) return { ...P, name: x.name }; } return null;
}
/** The street's name lies along the wall, as on a map: in the water or on one side, where the wall runs straightest, touching neither the wall nor the shares. */
function beside(b, ground, o, v, wet, main = null) {
  const k = (2 * o.r) / v.w, r = o.r, half = o.plate(b) / 2, tall = o.tag * .62;
  let best = null;
  const inTract = (p) => [b.a, b.b].find((i) => inside(ground.tracts[i].rings, p[0], p[1])), inWater = (p) => wet.some((s) => meets(s.box, p[0], p[1], 0) && inside(s.rings, p[0], p[1]));
  const P = main && v.plate, sign = P ? Array.from({ length: 13 }, (_, i) => (i / 6 - 1) * (o.main(main) / 2 / k)).flatMap((s) => [-6, 6].map((f) => [P.x + Math.cos(P.a) * s - (Math.sin(P.a) * f) / k, P.y + Math.sin(P.a) * s + (Math.cos(P.a) * f) / k])) : [], wall = [...b.parts, ...(main?.parts ?? [])].flatMap((l) => dense(l, 3 / k)).concat(sign).filter((p) => Math.hypot(p[0] - v.x, p[1] - v.y) * k < r * 1.1), N = Math.ceil(r), mk = N / r / 2, rg = sheet("road", N); rg.setTransform(k * mk, 0, 0, k * mk, N / 2 - v.x * k * mk, N / 2 - v.y * k * mk); rg.lineWidth = Math.max(1, (.11 * k + 6) * mk) / (k * mk); for (const q of roads.main) if (meets(q.box, v.x, v.y, v.w / 2)) rg.stroke(q.path); const road = rg.getImageData(0, 0, N, N).data, onRoad = (z) => road[(Math.round((z[1] - v.y) * k * mk + N / 2) * N + Math.round((z[0] - v.x) * k * mk + N / 2)) * 4 + 3] > 0;
  const boxes = (main ? [main.a, main.b] : [b.a, b.b]).map((i) => [v.at[i][0], v.at[i][1], v.box[i][0] + 8 / k, v.box[i][1] + 6 / k]);
  // Never on the next wall up or down the river. Clear of the main roads along the wall, then closer to it, then level beside it, far enough from a share not to be read as its place. Only then over a road.
  const next = wet.length ? ground.borders.filter((x) => x !== b && !x.apart && meets(x.box, v.x, v.y, v.w / 2)).flatMap((x) => x.parts.flatMap((l) => dense(l, 3 / k))).filter((p) => Math.hypot(p[0] - v.x, p[1] - v.y) * k < r && inWater(p)) : [];
  for (const [level, tight, clear] of [[0, 1, 1], [0, .45, 1], [1, 1, 1], [0, 1, 0], [0, .45, 0], [1, 1, 0], [1, .45, 0]]) { if (best) break;
  for (const l of join(b.on)) {
    const L = lengthOf(l), n = Math.max(1, Math.min(48, Math.ceil((L * k) / 9)));
    for (let i = 0; i <= n; i++) {
      const s = (L * i) / n, p = along(l, s); if (Math.hypot(p[0] - v.x, p[1] - v.y) * k > r * .8) continue; const a = along(l, s - half / k), c = along(l, s + half / k); let t = Math.atan2(c[1] - a[1], c[0] - a[0]); if (a === c || Math.hypot(c[0] - a[0], c[1] - a[1]) < 1e-6) continue;
      if (t > Math.PI / 2 + .02) t -= Math.PI; if (t <= -Math.PI / 2 + .02) t += Math.PI; const nx = -Math.sin(t), ny = Math.cos(t); if (level) t = 0; const ux = Math.cos(t), uy = Math.sin(t), stand = level ? Math.abs(nx) * half + Math.abs(ny) * tall + (r * .04 + 3) * tight : tall + (r * .04 + 3) * tight;
      for (const side of [1, -1]) for (const more of [0, 7, 15, 26]) {
        const x = p[0] + (nx * side * (stand + more)) / k, y = p[1] + (ny * side * (stand + more)) / k, far = Math.hypot(x - v.x, y - v.y) * k, cost = far * .5 + more * 3; if (best && cost >= best.cost) continue;
        const q = []; for (const e of [-1, -.6, -.2, .2, .6, 1]) for (const f of [-1, 0, 1]) q.push([x + (ux * e * half - uy * f * tall) / k, y + (uy * e * half + ux * f * tall) / k]);
        if (q.some((z) => Math.hypot(z[0] - v.x, z[1] - v.y) * k > r - 10 || boxes.some((m) => Math.abs(z[0] - m[0]) < m[2] - (8 * (1 - tight)) / k && Math.abs(z[1] - m[1]) < m[3] + (level ? 12 : -6 * (1 - tight)) / k))) continue;
        if (wall.some((z) => { const dx = (z[0] - x) * k, dy = (z[1] - y) * k; return Math.abs(dx * ux + dy * uy) < half + 5 && Math.abs(dy * ux - dx * uy) < tall + r * .036 * tight; })) continue;
        const wetAt = q.map(inWater), on = wetAt.every(Boolean) ? -1 : wetAt.some(Boolean) ? null : q.map(inTract).reduce((m, i) => (m === i ? m : undefined)); if (on === null || on === undefined) continue; if (next.some((z) => { const dx = (z[0] - x) * k, dy = (z[1] - y) * k; return Math.abs(dx * ux + dy * uy) < half && Math.abs(dy * ux - dx * uy) < tall + r * .036; })) continue; const over = q.some(onRoad); if (over && clear) continue; const real = cost + (over ? 45 : 0) + (o.care.some((e) => { const dx = (e.x - x) * k, dy = (e.y - y) * k; return Math.abs(dx * ux + dy * uy) < half + 9 && Math.abs(dy * ux - dx * uy) < tall + 9; }) ? 60 : 0); if (!best || real < best.cost) best = { cost: real, x, y, a: t, on, nx: nx * side, ny: ny * side, over };
      }
    }
  } }
  if (best) return best;
  return inWall(b, half / k);
}
/** No room on either side: the name takes a break in the wall itself. half is half the length of the name. */
export function inWall(b, half) {
  const l = longest(b.on), n = lengthOf(l), m = along(l, n / 2); let t = lean(l, n / 2, Math.min(n / 2, half)); if (t > Math.PI / 2 + .02) t -= Math.PI; if (t <= -Math.PI / 2 + .02) t += Math.PI; return { x: m[0], y: m[1], a: t, on: null };
}
/** What can be seen under the glass at rest, for the key: ground with no reliable rate, ground left out, water, roads and health centers. unsure(i) says whether a tract has no reliable rate. */
export function under(v, ground, unsure, care) {
  const N = 180, k = N / v.w, out = new Set(), show = (id, paint, least = 24) => { const g = sheet("under", N); g.save(); g.beginPath(); g.arc(N / 2, N / 2, N / 2 - 2, 0, Math.PI * 2); g.clip(); g.setTransform(k, 0, 0, k, N / 2 - v.x * k, N / 2 - v.y * k); paint(g); g.restore(); const d = g.getImageData(0, 0, N, N).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 90) n++; if (n > least) out.add(id); }, near = (q) => meets(q.box, v.x, v.y, v.w / 2);
  const land = ground.tracts.filter(near); show("none", (g) => { for (const q of land) if (!q.apart && unsure(q.i)) g.fill(q.path, "evenodd"); }); show("left", (g) => { for (const q of land) if (q.apart) g.fill(q.path, "evenodd"); }); show("water", (g) => { for (const q of ground.water) if (near(q)) g.fill(q.path); });
  show("road", (g) => { g.lineWidth = Math.max(.11, 1.2 / k); for (const q of roads.main) if (near(q)) g.stroke(q.path); }); if (v.w < 70 && care.some((q) => Math.hypot(q.x - v.x, q.y - v.y) < v.w / 2)) out.add("clinic"); return out;
}
/** How far a point lies from a border, in units of the ground. */
export function gapTo(b, x, y) { let m = Infinity; for (const l of b.parts) for (let i = 1; i < l.length; i++) { const [ax, ay] = l[i - 1], dx = l[i][0] - ax, dy = l[i][1] - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); m = Math.min(m, Math.hypot(ax + dx * t - x, ay + dy * t - y)); } return m; }
/** The county a point lies in. */
export const countyAt = (ground, x, y) => [...ground.counties].find(([, c]) => meets(c.box, x, y, 0) && inside(c.rings, x, y))?.[0] ?? null;
/** Points from the middle of a border into one of its two tracts. */
function normal(b, ground, i) { const l = longest(b.on), s = lengthOf(l) / 2, m = along(l, s), t = lean(l, s, Math.min(.5, s)), n = [-Math.sin(t), Math.cos(t)]; for (const e of [.06, .2, .5]) { const a = inside(ground.tracts[i].rings, m[0] + n[0] * e, m[1] + n[1] * e), c = inside(ground.tracts[i].rings, m[0] - n[0] * e, m[1] - n[1] * e); if (a !== c) return a ? n : [-n[0], -n[1]]; } return n; }

