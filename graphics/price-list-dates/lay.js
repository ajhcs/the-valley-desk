/* Where everything stands. No drawing here: numbers only.
   One run of twelve months, one sheet for each list, piled on the day it is a year old. On a phone the same run is turned on its side. */
const ctx = document.createElement("canvas").getContext("2d"), seen = new Map();
export const wide = (t, z = 13, w = 400) => { const k = `${z}|${w}|${t}`; if (!seen.has(k)) { ctx.font = `${w} ${z}px "IBM Plex Sans"`; seen.set(k, ctx.measureText(t).width); } return seen.get(k); };
export function wrap(t, max, z = 16, w = 400) { const out = [""]; for (const x of t.split(" ")) { const n = `${out.at(-1)} ${x}`.trim(); if (wide(n, z, w) <= max || !out.at(-1)) out[out.length - 1] = n; else out.push(x); } return out; }
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 864e5, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Piles whose days are too near for their width stand beside each other; the taller a pile, the less it gives way. Each keeps a foot on its own day. */
function spread(run, pitch, a, b) {
  const blocks = []; run.forEach((p, i) => { const w = p.n * (p.side ? 6 : 1); blocks.push({ s: (p.day - i * pitch) * w, w, of: [p] }); while (blocks.length > 1 && blocks.at(-2).s / blocks.at(-2).w > blocks.at(-1).s / blocks.at(-1).w) { const z = blocks.pop(), y = blocks.at(-1); y.s += z.s; y.w += z.w; y.of.push(...z.of); } });
  let i = 0; for (const k of blocks) for (const p of k.of) p.at = k.s / k.w + pitch * i++;
  run.forEach((p, n) => { p.at = Math.max(p.at, a + pitch / 2 + n * pitch); }); for (let n = run.length - 1, end = b - pitch / 2; n >= 0; n--, end = run[n + 1]?.at - pitch) run[n].at = Math.min(run[n].at, end);
}

/** piles: Map(date -> { lists, who }), undated: [list], from and to: the days the run begins and ends, labels: the two systems [{ side, piles: [date], w, h }], tags: names of other piles [{ d, w, h }]. */
export function lay({ W, tall, from, to, piles, undated, open, names, heads, labels, tags }) {
  const phone = W < 640, M = phone ? 16 : W < 1000 ? 40 : Math.round(Math.min(W * .06, 190)), days = (Date.parse(to) - Date.parse(from)) / DAY;
  const all = [...piles.keys()].sort(), early = all.filter((d) => d < from), later = all.filter((d) => d >= from), size = (d) => (d === "none" ? undated : piles.get(d).lists).length, most = Math.max(6, ...later.map(size), undated.length);
  const G = { W, M, phone, sheets: new Map(), prints: [], piles: [], at: new Map(), open: null, tags: new Map(), labels: {}, days };
  const attempt = (u) => {
    G.u = u; G.sheets.clear(); G.prints = []; G.piles = []; G.at.clear(); G.tags.clear(); G.labels = {};
    G.w = phone ? u - 2 : Math.round((u - 2) * .7 * 2) / 2; G.h = phone ? 12 : u - 2; G.pitch = phone ? 13.5 : G.w + 1.5;
    const slot = phone ? 34 : 78, L = phone ? 26 + early.length * slot : M + (early.length ? early.length * slot : 0), long = phone ? clamp(tall - 40 - (undated.length ? 40 : 0), 620, 760) : W - M - (undated.length ? 66 : 0) - L, R = L + long, k = long / days, X = (d) => L + ((Date.parse(d) - Date.parse(from)) / DAY) * k;
    Object.assign(G, { L, R, k, X, base: phone ? 62 : 0 });
    early.forEach((d, i) => G.piles.push({ d, n: size(d), at: L - (early.length - i) * slot + G.pitch / 2 + (phone ? 4 : 0), out: true }));
    const run = later.map((d) => ({ d, n: size(d), day: X(d), at: X(d), side: piles.get(d).lists.some((l) => l.side) })); spread(run, G.pitch, L - G.pitch / 2, R + G.pitch / 2); G.piles.push(...run);
    if (undated.length) G.piles.push({ d: "none", n: undated.length, at: phone ? R + 40 : W - M - 24, out: true });
    for (const p of G.piles) { p.a = p.at - G.pitch / 2; p.b = p.at + G.pitch / 2; p.tall = p.n * u; G.at.set(p.d, p); }
    // The names: first the two systems, then the tall piles. Each takes the lowest free place that touches its pile.
    const boxes = [], ways = (own, w, h, taken, small) => (phone ? [beside(own, w, h, taken)] : above(own, w, h, taken, small)), named = tags.map((t) => G.at.get(t.d)).filter(Boolean);
    const seats = (l, taken) => { const own = l.piles.map((d) => G.at.get(d)).filter(Boolean), n = Math.max(0, ...own.map((p) => p.n)), spots = own.filter((p) => p.n === n); return (spots.length ? spots : [null]).flatMap((p) => ways(p, l.w, l.h, taken).map((b) => ({ ...b, own: p, cost: b.cost + (phone ? 0 : 60 * named.filter((q) => q.at > b.a - 4 && q.at < b.b + 4 && q !== p).length) }))); };
    // Both systems are seated together, so that neither pushes the other off its pile.
    let best = null; const [one, two] = labels; for (const a of seats(one, [])) for (const b of seats(two, [a])) if (!best || a.cost + b.cost < best.cost) best = { a, b, cost: a.cost + b.cost }; for (const b of phone ? [] : seats(two, [])) for (const a of seats(one, [b])) if (a.cost + b.cost < best.cost) best = { a, b, cost: a.cost + b.cost };
    [[one, best.a], [two, best.b]].forEach(([l, box]) => { boxes.push(box); G.labels[l.side] = { ...box, d: box.own?.d, ties: phone || l.piles.length > 3 ? [] : l.piles.map((d) => G.at.get(d)).filter((p) => p && p.at > box.a - 2 && p.at < box.b + 2 && box.low - p.tall > 14) }; });
    for (const t of tags) { const own = G.at.get(t.d), box = ways(own, t.w, t.h, boxes, true).filter((b) => !b.bad && (phone || !boxes.some((q) => q.low < b.low && q.a < own.at + 4 && q.b > own.at - 4 && q.high > own.tall))).sort((x, y) => x.cost - y.cost)[0]; if (box) { boxes.push(box); G.tags.set(t.d, { ...box, own }); } }
    return Math.max(...G.piles.map((p) => p.tall + 6), ...boxes.map((b) => b.high));
  };
  /** Over a pile, or over it and its neighbours, by the lowest place that is free. */
  function above(own, w, h, boxes, small) {
    const a0 = own?.a ?? G.L + 16, b0 = own?.b ?? G.L + 36, ways = [a0, b0 - w, (a0 + b0 - w) / 2, W - M - w, M].map((a) => clamp(a, M, W - M - w)), out = [];
    ways.forEach((a, i) => { if (own && (a > own.at || a + w < own.at)) return; const b = a + w; let low = Math.max(4, ...G.piles.filter((p) => p.b > a - 4 && p.a < b + 4).map((p) => p.tall)) + (small ? 7 : 10); for (let go = true; go;) { go = false; for (const q of boxes) if (q.b > a - 14 && q.a < b + 14 && q.high > low - 8 && q.low < low + h + 8) { low = q.high + 10; go = true; } } out.push({ a, b, low, high: low + h, cost: low + i * 4 }); }); return out;
  }
  /** On its side: after the end of its pile, or in the clear just before or after it. */
  function beside(own, w, h, boxes) {
    const mid = own?.at ?? G.L + 40, room = W - 12; let best = null;
    for (let off = -170; off <= 170; off += 4) { const a = mid - h / 2 + off, b = a + h; if (a < 0) continue; const low = Math.max(8, ...G.piles.filter((p) => p.b > a - 1 && p.a < b + 1).map((p) => p.tall + 8)); if (G.base + low + w > room) continue; if (boxes.some((q) => q.b > a - 3 && q.a < b + 3 && q.high > low - 8 && q.low < low + w + 8)) continue; const cost = Math.abs(off) + (off > 0 ? 6 : 0) + (own && a < own.b && b > own.a ? 0 : 4); if (!best || cost < best.cost) best = { a, b, low, high: low + w, cost }; }
    return best ?? { a: mid - h / 2, b: mid + h / 2, low: 8, high: 8 + w, bad: true, cost: 1e9 };
  }
  let u = phone ? Math.floor(clamp((W - 62 - 14) / most, 12, 21)) : clamp((tall - 60) / most, 13, most > 9 ? clamp(W / 57.6, 25, 34) : 36), top = attempt(u); for (let i = 0; !phone && i < 6 && top > tall && u > 13; i++) { u = Math.max(13, u - (top - tall) / most); top = attempt(u); }
  G.up = phone ? 0 : Math.max(top + 4, Math.min(tall, 330)); G.y = phone ? 0 : G.up + 10;                       // the line of the run; the piles stand 10 over it, on feet that reach their day
  if (phone) G.y = 0;
  const jog = (id) => ([...id].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 997, 7) % 5 - 2) * .4;
  for (const p of G.piles) (p.d === "none" ? undated : piles.get(p.d).lists).forEach((l, n) => { const x = phone ? G.base + 8 + n * u : p.at - G.w / 2 + jog(l.id), y = phone ? p.at - G.h / 2 + jog(l.id) : G.y - 10 - (n + 1) * u + 2, s = { x, y, w: G.w, h: G.h, d: p.d, n }; if (p.d === open) G.prints.push({ ...s, side: l.side }); G.sheets.set(l.id, s); });
  const foot = phone ? Math.max(...G.piles.map((p) => p.b), G.R) + 10 : G.y + 88; G.foot = foot;
  if (open && G.at.has(open)) band(open, foot);
  G.H = G.open ? G.open.low + 40 : foot + (phone ? 60 : 8);
  /** An opened pile: its sheets lie beside their names, under the run. */
  function band(d, y) {
    const some = d === "none" ? undated : piles.get(d).lists, texts = some.map(names), left = M, room = W - 2 * M, need = Math.max(...texts.map((t) => wide(t, 16, 400))) + 42, cols = Math.max(1, Math.min(4, Math.floor(room / Math.min(room, need)), Math.ceil(some.length / 3))), cw = Math.min(room / cols, need + 20), per = Math.ceil(some.length / cols), height = phone ? 40 : 28;
    const say = heads(d), a = wide(say[0], 16, 600), b = say[1] ? wide(say[1], 16, 600) : 0, width = Math.min(room, Math.max(cols * cw, a + (b ? 24 + b : 0))), x = p_(d), bx = phone ? left : clamp(x - 60, left, left + room - width), lines = !b || a + 24 + b <= W - M - bx ? 1 : 2, top = y + 14 + lines * 25 + 4, at = []; let low = top;
    for (let c = 0; c < cols; c++) { let yy = top; for (let i = c * per; i < Math.min(some.length, (c + 1) * per); i++) { const n = wrap(texts[i], cw - 34).length, hh = Math.max(height, n * 20 + 8); at.push({ id: some[i].id, x: bx + c * cw, y: yy, w: cw - 6, h: hh }); yy += hh; } low = Math.max(low, yy); }
    for (const q of at) G.sheets.set(q.id, { x: q.x, y: q.y + (q.h - 18) / 2, w: 14, h: 18, d, page: true, n: 0 }); G.open = { d, x: bx, y, width, at, stem: phone ? null : [x, y - 2, y + 10], low: low + 4 };
  }
  function p_(d) { return G.at.get(d).at; }
  G.over = (d, w, h) => (phone ? [beside(G.at.get(d), w, h, [])] : above(G.at.get(d), w, h, [], true)).sort((x, y) => x.cost - y.cost)[0];
  /** Where the hand stands: its foot on the day, its line between the sheets that are a year old and those that are not. */
  G.hand = (by) => { const x = G.X(by), run = G.piles.filter((p) => !p.out), old = run.filter((p) => p.d <= by).at(-1), next = run.find((p) => p.d > by); return { x, line: Math.min(Math.max(x, old ? old.b : -1e9), next ? Math.max(next.a, old?.b ?? -1e9) : 1e9) }; };
  return G;
}
export const next = (m) => (m.slice(5) === "12" ? `${+m.slice(0, 4) + 1}-01` : `${m.slice(0, 5)}${String(+m.slice(5) + 1).padStart(2, "0")}`);
