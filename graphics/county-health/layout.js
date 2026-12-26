// Where everything stands. Two banks and the space between them.
export const LABEL = 172;
const ends = (r) => (r.up ? [r.b, r.a] : [r.a, r.b]);
/** What stands beside a row whose gap is too narrow to hold its number. */
export const beside = (r) => `${r.gap.toFixed(1)} between`;
/** wide(text, size, bold) measures letters. Every row gives numbers only, so that any two layouts can be moved between. */
export function lay({ rows, view, chosen, W, H, phone, wide, order = [0, 1, 2] }) {
  const stack = W < 640, inner = stack ? W : W - LABEL - 28, head = stack ? (phone ? 28 : 24) : 0, sets = order.map((g) => [g, rows.filter((r) => r.group === g)]), out = [], marks = [];
  const top = view === "counties" ? 52 : 44, heads = head ? sets.filter(([, x]) => x.length).length * (head + 8) : 0, tall = phone ? 38 : 32;
  if (view === "counties") {
    const names = Math.max(...rows.map((r) => wide(r.name, 16, true)), 60);
    const lo = Math.min(...rows.flatMap((r) => [r.a.lo, r.b.lo])), hi = Math.max(...rows.flatMap((r) => [r.a.hi, r.b.hi])), size = phone ? 13 : 16, short = (r) => wide(r.gap.toFixed(1), size, r.id === chosen) + (phone ? 4 : 8), long = (r) => wide(beside(r), size, r.id === chosen);
    // A number that has no room in its gap stands past the far end of the county's range: the scale leaves the width it needs.
    let left = names + 62, right = 24, k, x; const scale = () => { k = (inner - left - right) / (hi - lo || 1); x = (v) => left + (v - lo) * k; }; scale();
    for (let i = 0; i < 6; i++) { let l = 0, q = 0; for (const r of rows) if (r.clear && short(r) >= r.gap * k && (!phone || r.id === chosen)) { if (r.up) l = Math.max(l, names + 60 + 9 + long(r) - x(r.b.lo)); else q = Math.max(q, x(r.b.hi) + 9 + long(r) - inner); } if (l <= 0 && q <= 0) break; left += Math.max(0, l); right += Math.max(0, q); scale(); }
    const pitch = Math.max(phone ? 44 : 40, Math.min(84, (H - top - heads) / Math.max(rows.length, 1))); let y = top;
    for (const [g, set] of sets) { if (!set.length) continue; if (head) { marks.push({ g, y: y + 4, x: 0 }); y += head + 8; } const y0 = y;
      for (const r of set) {
        const own = r.id === chosen, bh = Math.min(26, pitch - 20), fits = r.clear && short(r) < r.gap * k, outer = r.up ? x(r.b.lo) - 8 : x(r.b.hi) + 8, need = long(r), free = r.up ? outer - need > names + 60 : outer + need < inner;
        out.push({ r, y: y + pitch / 2, pitch, ha: pitch + .6, hb: own ? Math.min(44, pitch - 6) : bh, x, ax0: x(r.a.lo), ax1: x(r.a.hi), av: x(r.a.v), bx0: x(r.b.lo), bx1: x(r.b.hi), bv: x(r.b.v), nameX: names, valB: names + 54, valA: x(r.a.v), big: true, inside: fits, say: !r.clear ? "" : fits ? r.gap.toFixed(1) : free ? beside(r) : "", gx: fits || !r.clear ? (Math.min(x(r.a.hi), x(r.b.hi)) + Math.max(x(r.a.lo), x(r.b.lo))) / 2 : outer, gapEnd: fits ? "middle" : r.up ? "end" : "start" }); y += pitch; }
      if (!head) marks.push({ g, y0, y1: y }); }
    // The chosen row, or the first with the room, says what its number counts.
    for (const t of [" points between", " points"]) { const p = [...out].sort((a, b) => (b.r.id === chosen) - (a.r.id === chosen)).find((p) => p.inside && wide(p.say + t, phone ? 13 : 16, true) + 14 < p.r.gap * k); if (p) { p.say += t; break; } }
    const step = [1, 2, 5, 10, 20].find((s) => (inner - left) / ((hi - lo) / s) > 54) ?? 20, ticks = []; for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push({ t, x: x(t) });
    return { rows: out, marks: spread(marks), ticks, x, height: y, k, inner, stack, top, left };
  }
  // Each measure stands with the middle of its gap, or of its overlap, on one line.
  const side = rows.map((r) => { const [l, h] = ends(r), p = r.clear ? l.hi : Math.max(l.lo, h.lo), q = r.clear ? h.lo : Math.min(l.hi, h.hi), mid = (p + q) / 2, own = r.id === chosen, size = own ? 16 : 13, bold = own || r.clear; return { r, l, h, mid, own, size, name: phone ? 0 : wide(r.name, size, own) + 8, val: wide(`${l.v.toFixed(1)}%`, size, bold) + 7, valR: wide(`${h.v.toFixed(1)}%`, size, bold) + 7, num: r.clear ? wide(r.gap.toFixed(1), phone ? 13 : size, false) + 8 : 0, out: r.clear ? wide(beside(r), phone ? 13 : size, false) + 10 : 0, L: mid - Math.min(l.lo, h.lo), R: Math.max(l.hi, h.hi) - mid }; });
  // Every narrow gap has its number beside it, unless that would squeeze the drawing: then only the chosen row has.
  const need = (k, all) => [Math.max(0, ...side.map((s) => s.name + s.val + s.L * k)), Math.max(0, ...side.map((s) => s.valR + s.R * k + ((all || s.own) && s.num > s.r.gap * k ? s.out : 0)))];
  const widest = (all) => { let k = 60; for (; k > 1; k -= .1) { const [p, q] = need(k, all); if (p + q <= inner) break; } return k; }, most = widest(false), whole = widest(true), all = whole > most * .8, k = all ? whole : most;
  const [nl, nr] = need(k, all), zero = nl + Math.max(0, (inner - nl - nr) / 2);
  const pitch = phone ? 42 : Math.max(15.2, Math.min(23, (H - top - heads - tall) / Math.max(rows.length - 1, 1))); let y = top;
  for (const [g, set] of sets) { if (!set.length) continue; if (head) { marks.push({ g, y: y + 4, x: 0 }); y += head + 8; } const y0 = y;
    for (const r of set) { const s = side[rows.indexOf(r)], { own } = s, p = own ? tall + (phone ? 14 : 0) : pitch, x = (v) => zero + (v - s.mid) * k, h = own ? tall - (phone ? 16 : 6) : phone ? 14 : Math.min(17, pitch - 2.6), x0 = Math.min(x(s.l.lo), x(s.h.lo)), x1 = Math.max(x(s.l.hi), x(s.h.hi)), lx = x0 - 7, rx = x1 + 7, inside = r.clear && s.num <= r.gap * k;
      out.push({ r, y: y + p / 2 + (phone ? 9 : 0), mid: y + p / 2, over: phone ? (own ? 23 : 17) : undefined, pitch: p, ha: h, hb: h, x, ax0: x(r.a.lo), ax1: x(r.a.hi), av: x(r.a.v), bx0: x(r.b.lo), bx1: x(r.b.hi), bv: x(r.b.v), nameX: phone ? 0 : x0 - s.val - 8, valA: r.up ? rx : lx, valB: r.up ? lx : rx, big: own, inside, say: !r.clear ? "" : inside ? r.gap.toFixed(1) : all || own ? beside(r) : "", gx: inside || !r.clear ? zero : rx + s.valR + 3, gapEnd: inside || !r.clear ? "middle" : "start" }); y += p; }
    if (!head) marks.push({ g, y0, y1: y }); }
  return { rows: out, marks: spread(marks), ticks: [], height: y, k, inner, stack, top, zero };
}
/** Labels beside short groups move apart until none touches the next. */
function spread(marks) { const tall = 62, l = marks.filter((m) => m.y0 !== undefined); for (const m of l) m.at = (m.y0 + m.y1) / 2; for (let n = 0; n < 40; n++) for (let i = 1; i < l.length; i++) { const over = tall - (l[i].at - l[i - 1].at); if (over > .1) { l[i - 1].at -= over / 2; l[i].at += over / 2; } } const up = l[0] && l[0].at < tall / 2 ? tall / 2 - l[0].at : 0; for (const m of l) m.at += up; return marks; }
