// Where everything stands. A closed year is two plain columns as tall as their rates, in bands of the three kinds of case.
// The chosen year opens inside the same row, on the same scale: each block as tall as its rate and as wide as its hours worked, so every case has a mark of one size.
import { YEARS, PARTS, rateOf } from "./model.js";

const nice = (max, n) => { const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };
const scaleFor = (max, room, want) => { const step = nice(max, want), ticks = []; for (let v = 0; v <= max + 1e-9; v += step) ticks.push(v); return { k: room / max, ticks }; };
const BIG = 26, EMPTY = 116; // the largest a mark may be, and the room kept for a year with no rate

/** v: { view, year, a, b, part }, data: { count(r), kinds(r), group(year), drawn(year) }, box: the drawing in px. */
export const lay = (v, data, box) => (v.view === "all" ? every : box.phone ? stacked : years)(v, data, box);

const bandsUp = (parts, x, foot, w, h) => { const n = parts.reduce((t, p) => t + p, 0); let y = foot; return parts.map((p) => { const t = n ? (h * p) / n : 0; y -= t; return [x, y, w, t]; }); };
const top = (v, { count, group }) => Math.max(1, ...[v.a, v.b].flatMap((x) => YEARS.map((y) => x.by[y])).filter((r) => r && !r.doubt).flatMap((r) => [rateOf(count(r), r.hours), r.jump ? rateOf(count(r), r.before.hours) : 0]), ...YEARS.map((y) => group(y).rate ?? 0));

/** The two columns of a closed year. */
function closed(v, { count, kinds }, y, x0, slot, foot, up, blocks, none) {
  const air = slot > 40 ? 5 : 2, w = (slot - 2 * air - 2) / 2;
  [v.a, v.b].forEach((h, j) => {
    const r = h.by[y], role = j ? "b" : "a", x = x0 + air + j * (w + 2); if (!r || r.doubt) { none.push({ role, year: y, r, x: x + w / 2, y: foot - 10 }); return; }
    const tall = rateOf(count(r), r.hours) * up; blocks.push({ key: r.key, role, r, year: y, up: true, box: [x, foot - tall, w, tall], bands: bandsUp(kinds(r), x, foot, w, tall), was: r.jump && count(r) ? rateOf(count(r), r.before.hours) * up : null });
  });
}
/** The two blocks of the open year. Where the hours changed by a fifth or more, the same cases over the hours of the report before stand beside or above. */
function opened(v, { count, kinds }, x0, wide, foot, up, blocks, none, still = false) {
  const pair = [v.a, v.b].map((h) => h.by[v.year]), ok = pair.map((r) => r && !r.doubt), least = still ? 60 : 84, gap = still ? 14 : 30;
  const span = (r) => (r.jump && count(r) ? Math.max(r.hours, r.before.hours) : r.hours), rest = ok.reduce((t, g) => t + (g ? 0 : EMPTY), 0);
  let kw = Math.min((wide - gap - rest) / Math.max(1, pair.reduce((t, r, i) => t + (ok[i] ? span(r) : 0), 0)), BIG ** 2 / (2e5 * up));
  const need = () => pair.reduce((t, r, i) => t + (ok[i] ? Math.max(least, span(r) * kw) : EMPTY), gap); for (let n = 0; n < 40 && need() > wide + .5; n++) kw *= Math.max(.5, wide / need());
  let x = x0;
  pair.forEach((r, j) => {
    const role = j ? "b" : "a"; if (!ok[j]) { none.push({ role, year: v.year, r, x: x + (j ? EMPTY - 14 : 14), y: foot - 16, open: true, left: x }); x += EMPTY + gap; return; }
    const all = Math.max(least, span(r) * kw), w = r.hours * kw, tall = rateOf(count(r), r.hours) * up, was = r.jump && count(r) ? { w: r.before.hours * kw, h: rateOf(count(r), r.before.hours) * up } : null, own = Math.max(w, was?.w ?? 0);
    const left = j ? x : x + own - w, n = count(r), side = Math.sqrt(2e5 * kw * up), cols = Math.max(1, Math.round(w / side)), row = n >= 3 * cols ? tall / (n / cols) : side; // three rows or more fill the block exactly; fewer keep the size of the other block's marks
    blocks.push({ key: r.key, role, r, year: v.year, up: true, open: true, left: x, own, box: [left, foot - tall, w, tall], bands: bandsUp(kinds(r), left, foot, w, tall), cols, n, row, legible: side >= 5.5, top: foot - Math.ceil(n / cols) * row, was: was ? { x: j ? x : x + own - was.w, ...was } : null });
    x += all + gap;
  });
  return kw;
}
function years(v, data, { W, H, snug }) {
  const L = 34, T = snug ? 88 : 80, foot = H - 132, slot = W < 760 ? 38 : W < 1000 ? 42 : 56, wide = W - L - 9 * slot, { k: up, ticks } = scaleFor(top(v, data) * 1.01, foot - T, 5), blocks = [], none = [];
  const left = (y) => L + (y - YEARS[0]) * slot + (y > v.year ? wide - slot : 0), pad = W < 760 ? 10 : 20;
  for (const y of YEARS) if (y !== v.year) closed(v, data, y, left(y), slot, foot, up, blocks, none);
  opened(v, data, left(v.year) + pad, wide - 2 * pad, foot, up, blocks, none);
  const room = (y) => (y === v.year ? wide : slot);
  return { view: "years", blocks, none, ticks: ticks.map((t) => ({ t, at: foot - t * up })), foot, L: L, R: 0, T, W, H, slot, wide, left, room, at: (y) => left(y) + room(y) / 2, rate: (n) => foot - n * up };
}
/** On a phone the ten years stand over the year that is open. */
function stacked(v, data, { W, H, under = 110 }) {
  const L = 20, T = 78, foot = T + 128, slot = (W - L) / 10, { k: up, ticks } = scaleFor(top(v, data) * 1.01, foot - T, 3), blocks = [], none = [], left = (y) => L + (y - YEARS[0]) * slot;
  for (const y of YEARS) closed(v, data, y, left(y), slot, foot, up, blocks, none);
  const base = H - under - 28, over = foot + 116, mine = [v.a, v.b].map((x) => x.by[v.year]).filter((r) => r && !r.doubt), most = Math.max(1, ...mine.flatMap((r) => [rateOf(data.count(r), r.hours), r.jump ? rateOf(data.count(r), r.before.hours) : 0])), big = Math.min((base - over) / most, (base - over) / 5);
  for (const b of blocks) if (b.year === v.year) b.id = `${b.key}~`; opened(v, data, 0, W, base, big, blocks, none, true);
  return { view: "years", blocks, none, ticks: ticks.map((t) => ({ t, at: foot - t * up })), foot, base, over, L, R: 0, T, W, H, slot, left, room: () => slot, at: (y) => left(y) + slot / 2, rate: (n) => foot - n * up };
}
function every(v, { count, kinds, group, drawn }, { W, H, phone, snug }) {
  const L = phone ? 146 : 226, R = phone ? 8 : snug ? 16 : 300, T = 66, B = phone ? (W < 332 ? 310 : 274) : 92, foot = H - B, first = phone ? 20 : 34, slot = (W - first) / 10, at = (y) => first + (y - YEARS[0] + .5) * slot;
  const list = drawn(v.year).sort((p, q) => count(q) / q.hours - count(p) / p.hours || q.hours - p.hours), hours = list.reduce((t, r) => t + r.hours, 0), gap = list.length > 30 ? 2 : 5;
  const { k: along, ticks } = scaleFor(Math.max(1, ...list.map((r) => rateOf(count(r), r.hours)), ...list.filter((r) => (r.site === v.a || r.site === v.b) && r.jump).map((r) => rateOf(count(r), r.before.hours)), group(v.year).rate ?? 0), W - L - R, phone ? 4 : 6), thick = Math.min((foot - T - gap * list.length) / hours, 130 / Math.max(1, ...list.map((r) => r.hours)));
  let y = T; const blocks = list.map((r) => { const t = r.hours * thick, n = count(r), long = rateOf(n, r.hours) * along; let x = L; const b = { key: r.key, role: r.site === v.a ? "a" : r.site === v.b ? "b" : "", r, year: v.year, up: false, box: [L, y, long, t], bands: kinds(r).map((p) => { const w = n ? (long * p) / n : 0; x += w; return [x - w, y, w, t]; }), was: r.jump && n ? Math.min(W - 4, L + rateOf(n, r.before.hours) * along) : null }; y += t + gap; return b; });
  return { view: "all", blocks, none: [], ticks: ticks.map((t) => ({ t, at: L + t * along })), foot: Math.max(T + 40, y), L, R, T, W, H, at, slot, left: (n) => at(n) - slot / 2, room: () => slot, rate: (n) => L + n * along };
}
/** What each mark of an open block stands for, from the ground up. */
export const cells = (parts) => PARTS.flatMap((_, p) => Array(parts[p]).fill(p));
