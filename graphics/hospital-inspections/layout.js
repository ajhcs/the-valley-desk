// Where every square goes, in each arrangement. Pure geometry: no page, no clock.
// V is every inspection and sets the scale; shown is the part that is drawn, so a choice never changes the size of a square.
// A square is one inspection. By year its area is the number of rules cited; by hospital every inspection is one equal square; by subject it breaks into its citations.
export const HOLLOW = 0, BLUE = 1, RUST = 2;
export const FIRST = 2010, LAST = 2026;
/** What an inspection without a published rule came to, in the order they stand. */
export const OUTCOMES = ["found", "unclear", "none"];
const GAP = 5;

/** n equal shares that fill a box exactly, first at the ground: [along, up, width, height] in parts of the square's side. tall is the box's height in the same parts. */
export function tile(n, tall = 1) {
  const k = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * tall)))), out = []; let done = 0;
  for (let r = 0; r < k; r++) { const c = Math.floor(n / k) + (r < n % k ? 1 : 0); for (let i = 0; i < c; i++) out.push([i / c, done / n * tall, 1 / c, c / n * tall]); done += c; }
  return out;
}
/** k of a square's n citations are the chosen kind. They stand at the ground: side by side while they are few, then as a level that fills it. The rest fill the square behind them, so every visible area stays exact. */
const memo = new Map();
function shares(n, k) {
  const key = `${n}/${k}`; if (memo.has(key)) return memo.get(key); const u = 1 / Math.sqrt(n);
  const chosen = k === n ? tile(n) : k * u >= .999 ? tile(k, k / n) : Array.from({ length: k }, (_, i) => [i * u, 0, u, u]), out = [...chosen, ...(k < n ? tile(n - k) : [])];
  memo.set(key, out); return out;
}
/** The mortar beside a square grows a little with the square, so small ones do not float apart and large ones do not fuse. */
const mortar = (s) => 2 + s * .05;
/** Masonry inside one year's lot: each as low as it will go, then as near its date as it can. Of many orders the lowest wall is kept. */
function pack(list, unit, wide, dpr, tries) {
  const jobs = list.map((v) => ({ v, s: Math.round(unit * Math.sqrt(v.cites.length) * dpr) / dpr, when: ((+v.d.slice(5, 7) - 1 + (+v.d.slice(8) - 1) / 31) / 12) })).sort((p, r) => r.s - p.s || (p.v.d < r.v.d ? -1 : 1));
  let seed = 7, best = null; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let t = 0; t < tries; t++) { const p = once(t ? jobs.map((j) => ({ j, w: j.s * (1 + (rnd() - .5) * .5) })).sort((x, y) => y.w - x.w).map((x) => x.j) : jobs, wide); if (!best || p.score < best.score) best = p; }
  return best;
}
function once(jobs, wide) {
  const put = [], at = new Map(); let lift = 0;
  for (const { v, s, when } of jobs) {
    const c = s + mortar(s), want = when * (wide - s), tries = [0, wide - s]; let best = null; for (const p of put) tries.push(p.x + p.c, p.x - c);
    for (const x of tries) {
      if (x < -.01 || x + s > wide + .01) continue; const near = []; for (const p of put) if (p.x < x + c - .01 && p.x + p.c - .01 > x) near.push(p); near.sort((p, r) => p.y - r.y);
      let y = 0; for (const p of near) { if (p.y >= y + c - .01) break; y = Math.max(y, p.y + p.c); }
      const cost = y + Math.abs(x - want) * .05; if (!best || cost < best.cost) best = { cost, x, y, s, c };
    }
    put.push(best); at.set(v, best); lift += best.y * s * s;
  }
  const top = Math.max(0, ...put.map((p) => p.y + p.s)), area = put.reduce((n, p) => n + p.s * p.s, 0) || 1; return { at, top, score: top + lift / area * .2 };
}
/** Equal citations must stand equally high. A tighter year is let out to the common measure, a little in every joint; nothing is ever squeezed. */
const LOOSE = 1.39;
function level(p, l, unit, wide) {
  const want = l.reduce((n, v) => n + v.cites.length, 0) * unit * unit * LOOSE / wide, f = Math.max(1, Math.min(1.07, want / p.top));
  for (const b of p.at.values()) b.y *= f; p.top = Math.max(0, ...[...p.at.values()].map((b) => b.y + b.s)); return p;
}
const cache = new Map(), scales = new Map();
const years = (V) => Array.from({ length: LAST - FIRST + 1 }, (_, i) => V.filter((v) => v.y === FIRST + i && v.cites.length));
const build = (V, unit, wide, dpr, n) => years(V).map((l) => level(pack(l, unit, wide, dpr, n), l, unit, wide));
function wall(V, shown, lot, tall, dpr) {
  const key = `${lot}/${Math.round(tall)}/${dpr}`, wide = lot - GAP;
  if (!scales.has(key)) {
    const most = Math.sqrt(Math.max(...V.map((v) => v.cites.length))), fits = (P) => Math.max(...P.map((p) => p.top)) <= tall;
    let unit = Math.floor(Math.min(wide / most, 12) * 4) / 4; const cap = unit; while (unit > 2 && !fits(build(V, unit, wide, dpr, 1))) unit -= .25;
    let P = null; for (let u = Math.min(cap, unit + .5); u >= unit; u -= .25) { P = build(V, u, wide, dpr, 40); if (fits(P) || u === unit) { unit = u; break; } }
    scales.set(key, unit); cache.set(`${key}/${V.map((v) => v.i)}`, P);
  }
  const unit = scales.get(key), mine = `${key}/${shown.map((v) => v.i)}`; if (!cache.has(mine)) { if (cache.size > 60) cache.clear(); cache.set(mine, build(shown, unit, wide, dpr, 40)); }
  return { unit, P: cache.get(mine) };
}

const tickPitch = (lot) => (lot > 60 ? 5 : 4);
/** The ground under one year: a tick for nothing cited, a block two ticks wide for the other two outcomes, blocks first. [v, place along, row, places taken] */
function under(list, across) {
  let at = 0, row = 0; return [...list].sort((p, r) => OUTCOMES.indexOf(p.out) - OUTCOMES.indexOf(r.out)).map((v) => { const n = v.out === "none" ? 1 : 2; if (at + n > across) { at = 0; row++; } const put = [v, at, row, n]; at += n; return put; });
}
/** head: on a phone, how tall everything above the drawing is. titled, scoped: how wide the title is, and the line of choices under it. */
export function layout(by, V, shown, M, G, { hit, subjects, only = false, also = null, head: above0 = 0, titled = 640, scoped = 0, acted = 0, text = (s) => s.length * 7 }) {
  const { W, H, phone, mid, X0, X1, dpr } = G, snap = (n) => Math.round(n * dpr + 1e-6) / dpr, marks = new Array(M.length), T = { marks, H };
  const cell = (x, y, w, h) => { const l = snap(x), t = snap(y); return [l, t, snap(x + w) - l, snap(y + h) - t]; };
  const set = (m, [x, y, w, h], r) => { marks[m.i] = { x, y, w, h, c: m.c ? (r ? RUST : BLUE) : HOLLOW, r: r ? 1 : 0 }; };
  const grid = (n) => Math.floor(n * dpr + .01) / dpr, lots = LAST - FIRST + 1;
  T.title = { x: X0 - 2, y: Math.round(H * (mid ? .055 : .08)) };
  const head = phone ? above0 : T.title.y + 42; T.scope = { x: X0, y: head + 16 }; T.act = { x: X0, y: head + 58 }; T.aside = { x: X0, y: head + 88 };
  // The ticks under the years need more ground when the years are narrow, and so does the key when it takes another line.
  const deep = by !== "year" || phone ? 0 : (() => { const lot = grid((X1 - X0 + GAP) / lots), across = Math.floor((lot - GAP + tickPitch(lot) - 2) / tickPitch(lot)), rows = Array.from({ length: lots }, (_, i) => (under(shown.filter((v) => v.y === FIRST + i && !v.cites.length), across).at(-1)?.[2] ?? -1) + 1); return Math.max(0, Math.max(...rows) - 4) * 13; })();
  const B = H - (by === "hospital" ? 108 : by === "subject" ? 150 : 156) - deep - (mid && W < 940 ? 26 : 0);   // the ground: under it stand the years and their ticks, or only the key
  T.sky = { x: Math.round(X0 + (X1 - X0) * (mid ? .54 : .628)), y: 0, w: 0, h: 0 }; T.sky.y = T.title.x + titled > T.sky.x - 24 ? head + 18 : T.title.y + 4; if (X0 + scoped > T.sky.x - 24) T.sky.y = T.scope.y + 44; if (X0 + acted > T.sky.x - 24) T.sky.y = T.act.y + 30; T.sky.w = X1 - T.sky.x + (mid ? 20 : 0);
  T.foot = { x: X0, y: B + (by === "hospital" ? 22 : 92 + deep) };
  /** A word above the wall stands clear of everything beneath its own width. */
  const above = (x, w, tops, at, step) => { const a = Math.max(0, Math.floor((x - at) / step)), b = Math.min(tops.length - 1, Math.floor((x + w - at) / step)); return Math.max(0, ...tops.slice(a, b + 1)); };
  const low = T.aside.y + 28;   // the highest the drawing may stand under the line that names what is pointed at

  if (by === "year") {
    T.box = new Array(V.length);
    const base = phone ? X0 + (W < 600 ? 96 : 152) : B, start = phone ? head + 8 : X0, lot = phone ? 62 : grid((X1 - X0 + GAP) / lots), tall = phone ? X1 - base : B - head - 106, { unit, P } = wall(V, shown, lot, tall, dpr);
    const place = (al, up, w, h) => (phone ? cell(base + up, start + al, h, w) : cell(start + al, base - up - h, w, h));
    // An inspection without a published rule has no area. It hangs under the ground beyond the years.
    const long = phone ? 9 : 10, thick = 2, pitch = phone ? 5 : tickPitch(lot), gap = phone ? 14 : 38, across = Math.floor((lot - GAP + pitch - thick) / pitch);
    for (let i = 0; i < lots; i++) for (const [v, at, row, n] of under(shown.filter((x) => x.y === FIRST + i && !x.cites.length), across)) { const x = i * lot + at * pitch, d = gap + row * (long + 3), w = (n - 1) * pitch + thick, b = phone ? cell(base - d - long, start + x, long, w) : cell(start + x, base + d, w, long); set(v.marks[0], b, false); T.box[v.i] = box(b); }
    for (const v of shown) {
      if (!v.cites.length) continue; const o = (v.y - FIRST) * lot, i = v.y - FIRST;
      const p = P[i].at.get(v), list = [...v.marks].sort((q, r) => hit(r) - hit(q)), S = shares(list.length, list.filter((m) => hit(m)).length), outer = place(o + p.x, p.y, p.s, p.s); T.box[v.i] = box(outer);
      list.forEach((m, j) => { const [a, u, w, h] = S[j]; set(m, place(o + p.x + a * p.s, p.y + u * p.s, w * p.s, h * p.s), hit(m)); });
    }
    T.figure = shown.reduce((a, v) => (v.cites.length > (a?.cites.length ?? 27) ? v : a), null); T.unit = unit;
    const two = 2 * lot - GAP, dep = 2 * (long + 3) - 3;
    if (phone) {
      T.unknown = only ? null : { x: base - gap - dep - 12, y: start, w: dep + 12, h: two, turn: true };
      T.axis = Array.from({ length: lots }, (_, i) => ({ year: FIRST + i, x: X0, y: snap(start + i * lot + 1) })); T.tops = T.axis.map((x) => ({ year: x.year, n: shown.reduce((n, v) => n + (v.y === x.year ? v.cites.length : 0), 0), x: x.x, y: x.y + 19 })).filter((x) => x.n); T.H = start + lots * lot + 72;
    } else {
      T.unknown = only ? null : { x: start, y: base + gap, w: two, h: dep };
      T.axis = Array.from({ length: lots }, (_, i) => ({ year: FIRST + i, x: Math.round(start + i * lot), y: base + 11 }));
      const tops = P.map((p) => p.top);
      const sums = T.axis.map((x) => shown.reduce((n, v) => n + (v.y === x.year ? v.cites.length : 0), 0)), high = tops.indexOf(Math.max(...tops)); // the tallest carries the unit, since nothing stands beside it
      T.tops = T.axis.flatMap((x, i) => (sums[i] ? [{ year: x.year, n: sums[i], unit: i === high && !(tops[high] - (tops[i + 1] ?? 0) < 20) && !(x.x + 112 > T.sky.x && base - tops[i] - 21 > T.sky.y - 20), x: x.x, y: Math.round(base - tops[i] - 21) }] : []));
      if (mid) { T.sky.x = Math.round(start + 10 * lot) + 10; T.sky.w = X1 + 40 - T.sky.x; }
      T.sky.h = base - above(T.sky.x, T.sky.w, tops, start, lot) - T.sky.y - 32; // clear of the totals
    }
  }

  if (by === "hospital") {
    T.box = new Array(V.length); T.column = new Map(); const group = (list) => { const o = new Map(); for (const v of list) (o.get(v.place) ?? o.set(v.place, []).get(v.place)).push(v); return [...o.values()].sort((p, r) => r.length - p.length || p[0].short.localeCompare(r[0].short)); };
    const rank = (v) => (v.marks.some((m) => hit(m)) ? 0 : v.cites.length ? 1 : 2 + OUTCOMES.indexOf(v.out)), all = group(V), cols = group(shown), here = cols[0]?.length ?? 0;
    // Every square is one inspection, so its size says nothing: fewer hospitals stand larger, several squares abreast while there are few, and clear of the sky.
    const wide = cols.length <= 12 ? T.sky.x - X0 - 24 : X1 - X0 + 2, lane = (k) => (k > 1 ? k + .7 : 1), room = (k) => Math.min(26, wide / Math.max(1, cols.length) / lane(k), (B - 32 - low) / Math.max(1, Math.ceil(here / k))), across = phone ? 1 : [1, 2, 3, 4, 5].reduce((a, k) => (room(k) > room(a) + .5 ? k : a), 1);
    const top = head + 6, two = (n) => Math.ceil(n / 2), p = grid(phone ? Math.min(14, ...all.map((c) => (X1 - X0 - 12 - text(`${c[0].short} 0 of ${c.length}`, 13, 600)) / two(c.length))) : room(across)), s = grid(p - (p > 11 ? 2 : p > 7.9 ? 1.5 : 1)), row = 40; // on a phone a hospital is a row two squares high
    cols.forEach((list, i) => {
      list.sort((q, r) => rank(q) - rank(r) || (q.d < r.d ? -1 : 1));
      list.forEach((v, j) => { const b = phone ? cell(X0 + (j >> 1) * p, top + i * row + (row - p - s) / 2 + (j & 1) * p, s, s) : cell(X0 + i * lane(across) * p + (j % across) * p, B - (Math.floor(j / across) + 1) * p + (p - s), s, s), red = rank(v) === 0; T.box[v.i] = box(b); shares(v.marks.length, v.marks.length).forEach(([a, u, w, h], k) => { const x = snap(b[0] + a * b[2]), y = snap(b[1] + b[3] - (u + h) * b[3]); set(v.marks[k], [x, y, snap(b[0] + (a + w) * b[2]) - x, snap(b[1] + b[3] - u * b[3]) - y], red); }); });
      T.column.set(list[0].place, { place: list[0].place, short: list[0].short, i, n: list.length, hits: list.filter((v) => rank(v) === 0).length, x: X0 + i * lane(across) * p, top: B - Math.ceil(list.length / across) * p + (p - s) });
    });
    if (phone) { T.steps = [...T.column.values()].map((c) => ({ ...c, x: snap(X0 + two(c.n) * p + 9), y: top + c.i * row + 13 })); T.H = Math.max(top + cols.length * row + 72, H); }
    else {
      const roof = Math.round(B - Math.ceil(here / across) * p - 26), step = lane(across) * p; T.names = (held) => names([...T.column.values()], held, text, X1 + 60, roof); T.steps = T.names(also);
      const beyond = cols[Math.min(cols.length - 1, Math.max(0, Math.floor((T.sky.x - X0) / step)))]?.length ?? 0; T.sky.h = B - (T.sky.x > X0 + cols.length * step ? 0 : Math.ceil(beyond / across) * p) - T.sky.y - 30;
    }
  }

  if (by === "subject") {
    const order = Object.keys(subjects), split = (list) => { const g = Object.fromEntries(order.map((k) => [k, []])); for (const v of list) for (const m of v.marks) if (m.c && (!only || list === V || hit(m))) g[m.c.rule.s].push(m); return g; }, full = split(V), group = split(shown);
    for (const v of shown) for (const m of v.marks) if (!m.c) marks[m.i] = { x: snap(X0 + (v.y - FIRST + .5) / lots * (X1 - X0)), y: phone ? head + 10 : B, w: 0, h: 0, c: HOLLOW, r: 0 };
    order.sort((p, r) => full[r].length - full[p].length); for (const k of order) group[k].sort((p, r) => hit(r) - hit(p) || r.c.rule.n - p.c.rule.n || p.c.rule.name.localeCompare(r.c.rule.name) || (p.v.d < r.v.d ? -1 : 1));
    T.towers = []; const size = (k) => full[k].length;
    if (phone || (X1 - X0 + 14) / order.length < 76) { // the same towers lying down, their names beside or above them
      const left = phone ? X0 : X0 + 170, rows = phone ? 8 : 5, most = Math.ceil(size(order[0]) / rows), top = phone ? head + 8 : T.aside.y + 34, line = phone ? 0 : (B + 72 - top) / order.length, p = grid(Math.min((X1 - left) / most, phone ? 9 : (line - 5) / rows)), s = grid(p - 1 / (dpr > 1 && p < 6 ? 1.5 : 1)), pitch = phone ? 30 + rows * p + 18 : line, row = (k) => top + order.indexOf(k) * pitch, end = (k) => left + Math.ceil(size(k) / rows) * p;
      order.forEach((k) => { group[k].forEach((m, j) => set(m, cell(left + Math.floor(j / rows) * p, row(k) + (phone ? 30 : 0) + (j % rows) * p, s, s), hit(m))); T.towers.push(phone ? { s: k, x: X0, y: row(k) + 4, cls: "two" } : { s: k, x: left - 14, y: Math.round(row(k) + rows * p / 2 - 8), cls: "end" }); });
      if (phone) T.H = top + order.length * pitch + 72; else { T.sky = { x: Math.round(end(order[2]) + 40), y: Math.round(top + 2 * pitch + 4), h: B + 60 - top - 2 * pitch }; T.sky.w = X1 + 20 - T.sky.x; }
    } else {
      const wide = (X1 - X0 + 14) / order.length, across = 9, p = grid(Math.min((wide - 12) / across, (B - low - 6) / Math.ceil(size(order[0]) / across))), s = grid(p - 1), tops = order.map((k) => Math.ceil(group[k].length / across) * p);
      order.forEach((k, i) => { const x = X0 + i * wide; group[k].forEach((m, j) => set(m, cell(x + (j % across) * p, B - (Math.floor(j / across) + 1) * p + 1, s, s), hit(m))); T.towers.push({ s: k, x: Math.round(x), y: B + 11, w: Math.floor(wide - 2), cls: "" }); });
      T.sky.h = B - above(T.sky.x, T.sky.w, tops, X0, wide) - 24 - T.sky.y;
    }
  }
  return T;
}
const box = ([x, y, w, h]) => ({ x, y, w, h });
/** Names stand on their own columns. The chosen hospital first, then whoever stands out for what is chosen, then the most inspected; the rest answer to touch. */
function names(cols, held, text, right, ceiling) {
  if (!cols.length) return [];
  const few = cols.length <= 12, usual = held ? names(cols, null, text, right, ceiling) : []; // pointing at a hospital adds its name
  const LINE = held && !few ? 19 : 24, LIFT = few ? 400 : held ? 40 : 14, out = [], most = Math.max(...cols.map((c) => c.hits)), wide = (c) => text(`${c.short} ${c.hits} of ${c.n}${c.i ? "" : " inspections"}`, 16, 600) + 8;
  const seat = (list) => { // from the ground up, each a little higher where the next name is too close
    const done = []; for (const c of [...list].sort((p, r) => r.i - p.i)) { const w = wide(c), x = c.y ? c.x : Math.min(c.x + 3, right - w), rest = c.y ?? c.top - 19; let y = rest; for (const o of done) if (o.x < x + w + 10 && o.x + o.w > x && y > o.y - LINE && y < o.y + LINE) y = o.y - LINE; if (rest - y > LIFT || y < ceiling - 3) return null; done.push({ ...c, x, y: Math.round(y), w }); } return done;
  };
  const own = cols.find((c) => c.place === held), add = (c) => { if (out.includes(c) || (!few && out.length > 9)) return; const t = seat([...out, c]); if (t) out.push(c); };
  if (own) { // where there is no room for all, the nearest neighbor gives way
    if (usual.some((c) => c.place === held)) return usual; const list = [own, ...[...usual].sort((p, r) => Math.abs(p.i - own.i) - Math.abs(r.i - own.i))]; let t; while (!(t = seat(list)) && list.length > 1) list.splice(1, 1); return t ?? [{ ...own, x: own.x + 3, y: Math.round(own.top - 19) }];
  }
  for (const c of cols.filter((c) => c.hits > 2 && c.hits >= most * .6).sort((p, r) => r.hits - p.hits || p.i - r.i).slice(0, 3)) add(c);
  add(cols[0]); for (const c of cols) if (few || c.n >= 12) add(c);
  return seat(out) ?? [];
}
