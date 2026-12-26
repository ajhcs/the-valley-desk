// A county as a street seen from above. Everything is measured in lots; one lot is 1,000 people, or 0.1% of the people of 2020.
const n1 = (v) => v.toFixed(1), rect = (x, y, w, h) => (w > .3 ? `M${n1(x)},${n1(y)}h${n1(w)}v${n1(h)}h${n1(-w)}z` : "");

/** row: { y, plan, got, last, need, hh, road, big }, g: { x0, pitch, left }. y is the middle of the road. Returns path data by class. */
export function street(row, g) {
  const X = (lot) => g.x0 + lot / 2 * g.pitch, { y, plan, got, hh, road } = row, r = road / 2, gap = Math.min(3, g.pitch * .16), up = y - r - 2 - hh, down = y + r + 2;
  const o = { here: "", gone: "", cross: "", added: "", empty: "", way: "", stake: "", flag: "", year: "", last: "" }, known = got !== null, now = known ? got : 0;
  const houses = (from, to, f) => { for (let c = Math.floor(from / 2); c * 2 < to; c++) { const a = Math.max(X(c * 2) + gap / 2, X(from)), b = Math.min(X(c * 2 + 2) - gap / 2, X(to)); if (b - a > .3) f(a, b - a, c); } };
  const both = (k) => (x, w) => { o[k] += rect(x, up, w, hh) + rect(x, down, w, hh); };
  const far = (g.left - g.x0) / g.pitch * 2;
  houses(far, Math.min(0, now), both("here"));
  if (now > 0) houses(0, now, both("added"));
  if (now < 0) houses(now, 0, (x, w) => { for (const t of [up, down]) { o.gone += rect(x, t, w, hh); if (w > 5) o.cross += `M${n1(x)},${n1(t)}l${n1(w)},${n1(hh)}M${n1(x + w)},${n1(t)}l${n1(-w)},${n1(hh)}`; } });
  const start = Math.max(0, now);
  o.way = rect(g.left, y - r, X(start) - g.left, road);
  if (plan !== null && plan > start) {
    const a = X(start), b = X(plan);
    for (const [near, off] of [[y - r - 2, -hh], [y + r + 2, hh]]) {
      o.empty += `M${n1(a)},${n1(near)}H${n1(b)}M${n1(a)},${n1(near + off)}H${n1(b)}`;
      for (let c = Math.ceil(start / 2 + .02); c * 2 < plan; c++) o.empty += `M${n1(X(c * 2))},${n1(near)}v${n1(off)}`;
    }
  }
  // the pace: a bar for last year, a tick for every year still to go at the pace that is needed
  if (row.last) { const a = X(now - Math.max(row.last, 0)), b = X(now - Math.min(row.last, 0)); o.last = rect(a, y - r, Math.max(1.5, b - a), road); }
  if (row.need > 0 && row.need / 2 * g.pitch > 5) for (let v = now + row.need; v < plan - row.need * .5; v += row.need) o.year += `M${n1(X(v))},${n1(y - r - 1.5)}v${n1(road + 3)}`;
  if (plan !== null) { const x = X(plan), t = up - row.rise; o.stake = `M${n1(x)},${n1(down + hh + 1)}V${n1(t)}`; o.flag = `M${n1(x)},${n1(t)}h11l-3.5,4l3.5,4h-11z`; }
  return { ...o, X, up, down };
}

/** The Delaware between its two banks, as wide as the page. */
export function river(W, y, h) {
  const step = Math.max(120, W / 9), top = [], low = []; let i = 0;
  for (let x = -step; x <= W + step; x += step, i++) { const a = (i % 2 ? 1 : -1) * h * .13; top.push([x, y + a + (i % 3) * 1.5]); low.push([x, y + h + a * .9 - (i % 4)]); }
  const curve = (p) => p.slice(1).map(([x, v], j) => { const [a, b] = p[j], m = (a + x) / 2; return `C${n1(m)},${n1(b)} ${n1(m)},${n1(v)} ${n1(x)},${n1(v)}`; }).join("");
  const back = low.slice().reverse();
  return `M${top[0].map(n1)}${curve(top)}L${back[0].map(n1)}${curve(back)}Z`;
}
