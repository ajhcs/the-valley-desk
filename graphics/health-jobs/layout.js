// Where everything stands. A cross-section of the valley: a county is as wide as its economy and as high as its health jobs per unit of it, so its area is the jobs.
import { ORDER, BANKS, PARTS, KINDS, BASES, sum } from "./data.js";
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** Labels in a row, each near its own place, none touching. */
export function spread(items, lo, hi, gap = 12) {
  const a = items.map((i) => ({ ...i, x: i.at })); for (let n = 0; n < 60; n++) {
    let moved = false; for (let i = 1; i < a.length; i++) { const o = a[i - 1].x + a[i - 1].w / 2 + gap + a[i].w / 2 - a[i].x; if (o > .2) { a[i - 1].x -= o / 2; a[i].x += o / 2; moved = true; } }
    for (const i of a) { const x = clamp(i.x, lo + i.w / 2, hi - i.w / 2); if (Math.abs(x - i.x) > .2) { i.x = x; moved = true; } } if (!moved) break;
  } return a;
}
export function frame(W, H, top, change) {
  const phone = W < 700, tight = W < 1000, mar = phone ? 16 : W >= 1240 ? Math.round(W * .05) : 28, gut = phone ? 92 : tight ? 164 : 172;
  if (phone) return { phone, tight, W, mar, x0: mar + gut, x1: W - mar - (change ? 136 : 122), y0: top + (change ? 46 : 78), y1: top + (change ? 46 : 78) + 490, river: 26 };
  const foot = 158, h = Math.max(H, 630); return { phone, tight, W, mar, gut, x0: mar + gut, x1: W - mar, y0: top, y1: h - foot, river: tight ? 30 : 44, h };
}
/** along: the direction the counties stand in; up: the direction of the jobs. On a phone the section is turned on its side. */
export function layout(D, v, F, wide) {
  const parts = KINDS[v.kind].parts, along0 = F.phone ? F.y0 : F.x0, along1 = F.phone ? F.y1 : F.x1, blocks = {}, counties = {}, A = D.against(v.kind, v.by, v.year), change = v.view === "change";
  const len = (c, k, y) => D.job(c, k, y), box = (a, w, lo, hi) => (F.phone ? { x: lo, y: a, w: hi - lo, h: w } : { x: a, y: lo, w, h: hi - lo }), out = { A, blocks, counties, change, ticks: [] };
  const inset = (w) => Math.min(1.5, w * .1);
  if (!change) {
    const all = sum(ORDER.map((c) => D.base(v.by, c, v.year))), k = (along1 - along0 - F.river) / all, per = BASES[v.by].per, ghost = (c) => A.at[c].n == null ? D.most(v.kind, c, v.year) : null;
    const max = Math.max(A.level * 1.12, ...ORDER.map((c) => A.at[c].rate ?? (ghost(c) / A.at[c].m) * per)), head = F.mini ? 0 : F.phone ? 0 : 52, size = (F.phone ? F.x1 - F.x0 - 8 : F.y1 - F.y0 - head) / max, U = (r) => (F.phone ? F.x0 + r * size : F.y1 - r * size);
    let at = along0; for (const c of ORDER) {
      if (c === BANKS.nj[0]) { out.river = at; at += F.river; } const m = A.at[c].m, w = m * k, i = inset(w); let r = 0; const g = D.held(c, [v.year]), mine = g.filter((p) => parts.includes(p)), whole = mine.length === g.length;
      for (const p of PARTS) {
        const m0 = mine[0] === p, n = m0 ? D.rest(c, v.year) : parts.includes(p) ? len(c, p, v.year) ?? 0 : 0, held = m0 && !whole;
        const a = U(r), b = U(r + (n / m) * per); r += (n / m) * per; blocks[`${c}|${p}`] = { ...box(at + i, w - 2 * i, Math.min(a, b), Math.max(a, b)), on: n > 0 ? 1 : 0, mix: m0 && whole, held, g };
      }
      counties[c] = { at, w, mid: at + w / 2, top: U(r), rate: A.at[c].rate }; at += w;
    }
    out.level = U(A.level); out.zero = U(0); out.U = U; const step = [.01, .02, .05, .1, .2, .25, .5, 1, 2, 2.5, 5, 10, 20].find((s) => max / s <= 5) ?? 50; for (let t = 0; t <= max + 1e-9; t += step) out.ticks.push({ v: t, at: U(t), step });
  } else {
    const was = v.was, ys = [was, v.year], group = Object.fromEntries(ORDER.map((c) => [c, D.held(c, ys)])), whole = (c) => group[c].length > 0 && group[c].every((p) => parts.includes(p)), gap = F.mini ? 2 : F.phone ? 9 : F.tight ? 10 : 16, hidden = F.mini ? 2 : 26, size = (c) => sum(parts.filter((p) => !group[c].includes(p)).map((p) => len(c, p, was))) + (whole(c) ? D.rest(c, was, ys) : 0), blank = ORDER.filter((c) => !size(c)).length;
    const k = (along1 - along0 - F.river - gap * 7 - blank * hidden) / sum(ORDER.map(size)), rows = [];
    for (const c of ORDER) for (const p of PARTS) { const g = group[c], m = g[0] === p, shown = m ? whole(c) : parts.includes(p) && !g.includes(p), a = m ? D.rest(c, was, ys) : len(c, p, was), b = m ? D.rest(c, v.year, ys) : len(c, p, v.year); rows.push({ c, p, m, g, shown: shown && a != null && b != null, a, b, d: b - a, pc: a ? 100 * (b / a - 1) : 0 }); }
    const live = rows.filter((r) => r.shown), hi = Math.max(5, ...live.map((r) => r.pc)), low = Math.min(0, ...live.map((r) => r.pc)), lo = F.mini ? Math.max(low, -hi) : low, pad = F.mini ? 0 : F.phone ? 4 : F.tight ? 70 : 58, s = F.phone ? (F.x1 - F.x0 - 14) / (hi - lo) : (F.y1 - F.y0 - pad - (F.mini ? 0 : lo < 0 ? 58 : 6)) / (hi - lo), U = (x) => (F.phone ? F.x0 + 4 + (x - lo) * s : F.y0 + pad + (hi - x) * s);
    let at = along0; for (const c of ORDER) {
      if (c === BANKS.nj[0]) { at += -gap; out.river = at; at += F.river; } const from = at;
      for (const r of rows.filter((r) => r.c === c)) { const w = r.shown ? r.a * k : 0, a = U(0), b = U(r.pc), i = w ? inset(w) / 2 : 0; blocks[`${c}|${r.p}`] = { ...box(at + i, Math.max(0, w - 2 * i), Math.min(a, r.shown ? b : a), Math.max(a, r.shown ? b : a)), on: r.shown ? 1 : 0, mix: r.m, held: false, g: r.g, row: r }; at += w; }
      if (!size(c)) at += hidden; counties[c] = { at: from, w: at - from, mid: (from + at) / 2, top: U(hi), blank: !size(c) }; at += gap;
    }
    out.rows = live; out.zero = out.level = U(0); out.U = U; out.was = was; const step = [2, 5, 10, 20, 25, 50, 100].find((s) => (hi - lo) / s <= 6) ?? 200; for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.ticks.push({ v: t, at: U(t), step });
  }
  if (!F.phone) { const names = spread(ORDER.map((c) => ({ c, at: counties[c].mid, w: wide(c) })), F.x0 - 4, F.x1 + 2, F.tight ? 9 : 12); for (const n of names) counties[n.c].name = n.x; } else {
    // the river and the names share the left edge; a chosen county has a second line, its distance from an even share
    const tall = (c) => (!change && (c === v.county || c === v.with) ? 33 : 17), rows = ORDER.map((c) => ({ c, at: counties[c].mid, w: tall(c) })); rows.splice(BANKS.pa.length, 0, { c: "river", at: out.river + F.river / 2, w: 17 });
    for (const n of spread(rows, F.y0 - 6, F.y1 + 14, 0)) if (n.c === "river") out.riverName = n.x; else counties[n.c].name = n.x;
  }
  return out;
}
