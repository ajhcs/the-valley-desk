// Where every block stands. u runs along the members, v up the dollars; the page turns them for a phone.
import { CHANGES, members } from "./data.js";
export let TOP = 9850; // the highest limit filed, set from the records
export const setTop = (v) => { TOP = v; };
const HAIR = 3, high = (r) => Math.max(r.a, r.b ?? 0);

/** groups: [{ id, label, rows }] in order, each with at least the room its name needs; one scale for all. */
export function lay(rows, { by, cos, keep, U, gap, room, few = 500, fill = .7, lead = false }) {
  const drawn = rows.filter((r) => r.n), order = [...cos.values()].map((c) => ({ ...c, n: members(drawn.filter((r) => r.co === c.id)) })).filter((c) => c.n).sort((x, y) => (lead && by !== "change" ? keep.includes(y.id) - keep.includes(x.id) : 0) || y.n - x.n); // on a phone the two compared come first
  for (const c of [...order]) if (c.kin) { const i = order.findIndex((x) => x.id === c.kin); if (i >= 0 && i < order.indexOf(c)) { order.splice(order.indexOf(c), 1); order.splice(i + 1, 0, c); } } // one parent, side by side
  const rank = new Map(order.map((c, i) => [c.id, i])), stay = (c) => keep.includes(c.id) || keep.includes(c.kin); let groups, k;
  if (by === "change") groups = CHANGES.map(([id, label]) => ({ id, label, rows: drawn.filter((r) => r.change === id) })).filter((g) => g.rows.length);
  else {
    const last = [...order].sort((x, y) => y.n - x.n); let small = order.filter((c) => c.n < few && !stay(c)).map((c) => c.id); if (small.length < 2) small = [];
    for (;;) {
      groups = order.filter((c) => !small.includes(c.id)).map((c) => ({ id: c.id, label: c.short, rows: drawn.filter((r) => r.co === c.id) }));
      if (small.length) groups.push({ id: "small", label: `${small.length} smaller`, rows: drawn.filter((r) => small.includes(r.co)), cos: small });
      k = scale(groups); const next = last.filter((c) => !small.includes(c.id) && !stay(c)).at(-1);
      if (k * members(drawn) >= U * fill || !next || groups.length < 6) break;
      small = [...small, next.id, ...(small.length ? [] : last.filter((c) => c.id !== next.id && !stay(c)).slice(-1).map((c) => c.id))];
    }
  }
  k = scale(groups);
  function scale(gs) {
    const want = (k) => gs.reduce((t, g) => t + Math.max(members(g.rows) * k, room(g)), 0) + gap * (gs.length - 1); let lo = 0, hi = U / Math.max(1, members(drawn)) * 1.01;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (want(m) > U) hi = m; else lo = m; } return lo;
  }
  // the largest first; plans too narrow to tell apart come last and step down together, not at random
  const thin = (r) => r.n * k < HAIR, last = (r) => (r.change === "end" ? 2 : r.change === "leave" ? 1 : 0), within = (g) => (x, y) => last(x) - last(y) || (by === "change" ? rank.get(x.co) - rank.get(y.co) : 0) || (g.id === "small" ? 0 : thin(x) - thin(y)) || (g.id === "small" || thin(x) ? high(y) - high(x) : 0) || y.n - x.n || (x.id < y.id ? -1 : 1);
  let u = 0; const blocks = [];
  for (const g of groups) {
    g.n = members(g.rows); g.u = u; g.w = g.n * k; g.slot = Math.max(g.w, room(g)); let at = u;
    for (const r of g.rows.toSorted(within(g))) { blocks.push({ id: r.id, r, g, u: at, w: r.n * k, a: r.a, b: r.b }); at += r.n * k; }
    u += g.slot + gap;
  }
  return { groups, blocks, k };
}

/** Names on poles above the blocks: items [{ x, w }] get { level, side }, no pole through a name, in at most `max` rows. free is the width of the words that share the lowest row. */
export function poles(items, { W, max, free }) {
  const l = items.map((it, i) => ({ ...it, i })).sort((a, b) => b.x - a.x), pad = 8; let tries = 0;
  const clash = (p, q) => { if (p.level === q.level) return p.to + pad > q.from && q.to + pad > p.from; const [lo, hi] = p.level < q.level ? [p, q] : [q, p]; return hi.x !== null && hi.x > lo.from - 5 && hi.x < lo.to + 5; };
  const words = [W - free, 0, ...l.map((it) => it.x + pad)].filter((x) => x >= 0 && x + free <= W + 1).map((x) => ({ level: 0, x: null, from: x, to: x + free }));
  for (let rows = 1; rows <= max; rows++) for (const free of words) {
    tries = 0; const set = [free], go = (n) => {
      if (n === l.length) return true; const it = l[n];
      for (let level = 0; level < rows; level++) for (const side of ["start", "end"]) {
        const p = { i: it.i, level, side, x: it.x, from: side === "start" ? it.x : it.x - it.w, to: side === "start" ? it.x + it.w : it.x }; if (p.from < -2 || p.to > W + 2 || set.some((q) => clash(p, q))) continue;
        if (++tries > 4000) return false; set.push(p); if (go(n + 1)) return true; set.pop();
      }
      return false;
    };
    if (go(0)) return { rows, free: set[0].from, at: set.slice(1).sort((a, b) => a.i - b.i) };
  }
  return null;
}
