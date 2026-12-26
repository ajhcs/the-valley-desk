// Where everything stands for one choice, as flat numbers, so that any two choices can be blended: a pull of the clamp and a jump to another year are the same movement.
import { became } from "./filers.js";

const TICKS = [40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 150, 200, 250, 300, 400, 500];
export const blend = (a, b, t) => { const out = {}; for (const k in b) { const p = a[k], q = b[k]; out[k] = q === null || p === null || p === undefined ? q : p + (q - p) * t; } return out; };

/** Sets things that want a height as near to it as they can be without touching. */
export function stack(items, top, bottom) {
  const s = [...items].sort((p, q) => p.y - q.y); let y = top;
  for (const i of s) { i.at = Math.max(y, i.y - i.h * i.mid); y = i.at + i.h + (i.gap ?? 8); }
  y = bottom; for (const i of s.reverse()) { i.at = Math.min(i.at, y - i.h); y = i.at - (i.gap ?? 8); }
}

export function scene(L, all, { start, a, b, years, end }, sizes) {
  const g = { cx: L.x(start) }, A = all.get(a), B = all.get(b), later = years.filter((y) => y >= start), v = (f, y) => became(f, start, y);
  const rest = [...all.values()].filter((f) => f !== A && f !== B), seen = [], mine = [];
  for (const f of all.values()) for (const y of later) { const n = v(f, y); if (n) seen.push(n); }
  for (const f of [A, B]) for (const y of years) { const n = v(f, y); if (n) mine.push(n); }
  const lo = Math.min(Math.max(48, Math.min(...seen, 92) * .95), Math.min(...mine, 100) * .95), hi = Math.max(...seen, ...mine, 112) * 1.04;
  const Y = (n) => L.top + (Math.log(hi) - Math.log(n)) / (Math.log(hi) - Math.log(lo)) * L.plot;
  g.zero = Y(100);
  let shown = [100]; for (const t of [200, 50, 300, 150, 400, 75, 250, ...TICKS]) if (t > lo && t < hi && shown.every((o) => Math.abs(Y(o) - Y(t)) > 30)) shown.push(t);
  for (const t of new Set([...TICKS, 75])) { g[`t${t}`] = Y(t); g[`to${t}`] = shown.includes(t) ? 1 : 0; }
  for (const f of all.values()) { g[`o${f.ein}`] = f.by.has(start) ? 1 : 0; for (const y of f.years) { const n = v(f, y); g[`s${f.ein}.${y}`] = n === null ? null : Y(n); } }
  for (const y of years) { const p = v(A, y), q = v(B, y), on = p && q; g[`ra${y}`] = on ? Y(p) : null; g[`rb${y}`] = on ? Y(q) : null; }
  const ends = rest.map((f) => ({ f, n: v(f, end) })).filter((x) => x.n).sort((p, q) => q.n - p.n), top = ends[0], low = ends.at(-1);
  const items = ["a", "b"].map((k) => { const n = v(k === "a" ? A : B, end); return { k, y: n ? Y(n) : g.zero, h: sizes[k], mid: L.short ? .5 : .3, gap: 14 }; });
  const room = L.plot + L.above - items.reduce((s, i) => s + i.h + 14, 0);
  if (!L.phone && top && low && top !== low && room > 44) items.push({ k: "hi", y: Y(top.n), h: 18, mid: .5 }, { k: "lo", y: Y(low.n), h: 18, mid: .5 });
  stack(items, L.top - L.above, L.top + L.plot + (L.phone ? 0 : 4));
  for (const k of ["a", "b", "hi", "lo"]) { const i = items.find((x) => x.k === k); g[`e${k}`] = i ? i.at : null; g[`h${k}`] = i ? i.y : null; }
  // from each starting year: how far ahead the first is (up) or the second (down)
  const leads = years.slice(0, -1).map((y) => { const p = became(A, y, end), q = became(B, y, end); return p && q ? p - q : null; }), up = Math.max(0, ...leads), down = Math.max(0, ...leads.map((n) => -n)), k = L.bars / Math.max(up + down, 6);
  g.line = L.strip + up * k + (L.bars - (up + down) * k) / 2;
  leads.forEach((n, i) => { g[`l${years[i]}`] = n === null ? null : n * k; });
  return { g, top: top?.f, low: low?.f, room: items.length > 2 };
}
