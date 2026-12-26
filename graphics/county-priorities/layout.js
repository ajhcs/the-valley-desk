// Where each county stands: a row of its own, in order of the best place it can take and then the worst, with a bar across the places from one to the other.
/** box: { w, h, top, foot }; sizes: { w, h } of each outline; order: the counties from the top row down; label: width of a name. */
export function stand(box, sizes, order, places, label, tight) {
  const u = (box.h - box.top - box.foot) / 9, face = Math.min(u * .66, tight ? 26 : 44), names = Math.max(...order.map(label)), cx = names + (tight ? 7 : 14) + face * .6, lane = tight ? 3.8 : 6.5, g0 = cx + face * .6 + (tight ? 7 : 12), g1 = g0 + 7 * lane, x0 = g1 + (tight ? 10 : 16), cell = (box.w - x0) / 9, N = {};
  order.forEach((c, i) => { const z = sizes[c], k = Math.min(face / Math.sqrt(z.w * z.h), u * .84 / z.h, face * 1.2 / z.w), [best, worst] = places[c]; // every county is drawn about the same size: size says nothing here
    N[c] = { i, k, w: z.w * k, y: box.top + (i + .5) * u, from: x0 + (best - 1) * cell + 1.5, to: x0 + worst * cell - 1.5 }; });
  return { N, u, cx, lane, g1, x0, cell, thick: Math.min(tight ? 18 : 26, u * .5) };
}
/** One string: from the outline of the county in question, down or up its own lane, then along the row of the other to the start of its bar. nth: 1 for the nearest row, so that no two cross.
    Its stem and its run come apart: what bears a lead out is drawn on the run. */
export function string(x, y, to, toY, nth, st) {
  const way = toY < y ? -1 : 1, lane = st.g1 - (nth - 1) * st.lane, y0 = y + way * (nth - 1) * Math.min(2, st.u * .03), r = Math.min(st.lane * 1.4, Math.abs(toY - y0) / 2, Math.max(0, lane - x)), end = to - 5;
  return [`M${x.toFixed(1)} ${y0.toFixed(1)}H${(lane - r).toFixed(1)}Q${lane.toFixed(1)} ${y0.toFixed(1)} ${lane.toFixed(1)} ${(y0 + way * r).toFixed(1)}V${(toY - way * r).toFixed(1)}Q${lane.toFixed(1)} ${toY.toFixed(1)} ${Math.min(lane + r, end).toFixed(1)} ${toY.toFixed(1)}`, `H${end.toFixed(1)}`, `M${Math.min(lane + r, end).toFixed(1)} ${toY.toFixed(1)}`];
}
