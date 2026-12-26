// Where every wall, path and name goes. Nothing here touches the page: plain numbers in, plain numbers out.
export const month = (d) => +d.slice(0, 4) * 12 + +d.slice(5, 7) - 1;
const HOW = { else: 0, none: 1, paid: 2, role: 3 }, days = (k) => new Date(Math.floor(k / 12), k % 12 + 1, 0).getDate();
/** By month; then by day where the return gives one, or blue before rust and by where they came from. */
export const inOrder = (a, b) => month(a.date) - month(b.date) || (a.day && b.day ? a.date.localeCompare(b.date) : 0) || (a.kind === "out") - (b.kind === "out") || HOW[a.how] - HOW[b.how] || a.p.name.localeCompare(b.p.name);

/** The months a wall must reach, and the part of it the return covers. */
export function reach(org, events) {
  const fy = [month(org.fy0), month(org.fy1) + 1], m = events.map((e) => month(e.date)), after = org.owner && org.owner.at >= fy[1];
  return { fy, a: Math.min(fy[0], ...m), b: Math.max(fy[1], ...m.map((x) => x + 1), after ? org.owner.at + 1 : 0), change: org.owner?.at ?? null };
}
/** Where people stand inside their month, in pixels from its start. A day stands on its day. A month alone has a door as wide as the month has room for, and its people share it evenly.
 *  lead is what the month's name takes. Returns { at: id -> { dx, u }, doors: month -> [from, to] in pixels, slits: month -> [pixels] }. */
export function places(list, sl, lead, most = 8) {
  const by = new Map(), at = new Map(), doors = new Map(), slits = new Map(); for (const e of [...list].sort(inOrder)) { const k = month(e.date); by.set(k, [...(by.get(k) ?? []), e]); }
  for (const [k, l] of by) {
    if (l.every((e) => e.day)) {
      const n = days(k), u = Math.min(3.4, (sl - 3) / l.length), pools = []; // people on one day, or days closer than a line is wide, stand side by side around their days
      for (const e of l) { pools.push({ c: (+e.date.slice(8) - .5) / n * sl, n: 1, its: [e] }); while (pools.length > 1 && pools.at(-1).c - pools.at(-2).c < (pools.at(-1).n + pools.at(-2).n) * u / 2) { const q = pools.pop(), p = pools.at(-1); p.c = (p.c * p.n + q.c * q.n) / (p.n + q.n); p.n += q.n; p.its.push(...q.its); } }
      for (const p of pools) { const c = Math.max(p.n * u / 2 + .5, Math.min(sl - p.n * u / 2 - .5, p.c)); p.its.forEach((e, i) => at.set(e.id, { dx: c + (i - (p.n - 1) / 2) * u, u })); }
      slits.set(k, l.filter((e) => !within(e)).map((e) => at.get(e.id).dx));
    } else {
      let w = 0, last = null; const lane = l.map((e) => { if (last && last !== e.kind) w += 1; last = e.kind; return w++; }), room = sl - lead - 3, u = Math.min(most, room / w);
      l.forEach((e, i) => at.set(e.id, { dx: lead + (room - u * w) / 2 + u * (lane[i] + .5), u })); if (l.some((e) => !within(e))) doors.set(k, [lead, sl - 2]);
    }
  }
  return { at, doors, slits };
}
/** Someone who held another role here before, or keeps one after, never crosses. */
const within = (e) => e.how === "role";
/** Openings in months from the start of time, so that a wall can move and keep them. */
const holes = ({ doors, slits }, sl) => [...[...doors].map(([k, [p, q]]) => [k + p / sl, k + q / sl]), ...[...slits].flatMap(([k, l]) => l.map((x) => [k + (x - 3) / sl, k + (x + 3) / sl]))].sort((p, q) => p[0] - q[0]);
/** Which months need a bracket, and on which sides: those whose people have no day. */
const brackets = (list) => [...new Set(list.filter((e) => !e.day).map((e) => `${month(e.date)}|${e.up}`))].map((x) => x.split("|")).map(([k, up]) => ({ k: +k, up: up === "true" }));
/** The month's name, clear of anyone who passes (under a wall that runs across, only those who go down): { dx, long }. size is what the whole word and one letter need along the wall. Every month has one: where nobody leaves room, it takes the widest opening. */
function names(sp, list, sl, first, size) {
  const out = new Map(), by = new Map(); for (const e of list) if (size[0] === size[1] ? e.day : !e.up) { const k = month(e.date); by.set(k, [...(by.get(k) ?? []), sp.at.get(e.id).dx]); }
  for (const [k, xs] of [...by].sort((a, b) => a[0] - b[0])) { const cuts = [-2, ...xs.sort((a, b) => a - b), sl + 1]; let best = null, open = 0; for (let i = 1; i < cuts.length - 1; i++) if (cuts[i + 1] - cuts[i] > cuts[open + 1] - cuts[open]) open = i; for (let i = 0; i < cuts.length - 1; i++) for (const long of [true, false]) { const w = size[long ? 0 : 1]; if (cuts[i + 1] - cuts[i] >= w + 8 && (!best || long && !best.long)) best = { dx: i ? cuts[i] + first : Math.min(first, Math.max(3, cuts[1] - w - 5)), long }; } const back = cuts[1] - size[0] - 5; if (best && !best.long && back >= first + size[0] + 5 - sl && (out.get(k - 1)?.dx ?? first) <= first) best = { dx: back, long: true }; // a few pixels early, where the month before leaves room, sooner than one letter
    out.set(k, best ?? { dx: open ? cuts[open] + first : first, long: size[0] === size[1], tight: true }); }
  return out;
}

/** One hospital, months from left to right. text(e) gives the width of its name and role; heads(group) the headings of a crowded month. */
export function wide({ org, list, W, H, text, heads, head, undated, fresh, gone, flank }) {
  const { fy, a, b, change } = reach(org, list), n = b - a, m = W < 1000 ? 28 : Math.min(72, W * .05), x0 = m + (W < 1000 ? 126 : 132), low = H < 720, edge = W < 1000 ? 12 : m;
  let sl = Math.min(96, (W - edge - flank - x0) / n), lead, sp; const xOf = (e) => x0 + (month(e.date) - a) * sl + sp.at.get(e.id).dx;
  for (;; sl -= .5) { lead = sl < 58 ? 15 : 34; sp = places(list, sl, lead); if (sl <= 20 || list.every((e) => xOf(e) + text(e) + 14 <= W - edge)) break; }
  const items = [], sides = { up: list.filter((e) => e.up), down: list.filter((e) => !e.up) }, hd = heads(sides);
  for (const side of ["up", "down"]) { const placed = []; for (const e of [...sides[side]].sort((p, q) => xOf(q) - xOf(p))) {
    const x = xOf(e), put = (w, o) => { let L = 1; for (const q of placed) if (q.x < x + w + 10) L = Math.max(L, q.L + 1); placed.push({ x, L }); items.push({ ...o, x, w, L, side }); };
    const t = hd.get(e.id); if (side === "down" && t) put(t.w + 14, { head: t, e });
    put(text(e) + 14, { e }); if (side === "up" && t) put(t.w + 14, { head: t, e });
  } }
  const ups = items.filter((i) => i.side === "up"), U = Math.max(0, ...ups.map((i) => i.L)), D = Math.max(0, ...items.filter((i) => i.side === "down").map((i) => i.L)), wh = 26, near = 34, far = 42, side = 48;
  const free = Math.min(W * .4, ...ups.map((i) => i.x - 14)) - m - 16, cols = Math.max(Math.min(14, Math.max(8, Math.floor(free / 12))), Math.min(14, Math.floor((x0 - m - 14) / 12)), Math.min(Math.max(undated, gone) > 40 ? 40 : 14, Math.floor(free / 12))), block = undated || gone ? (undated ? Math.ceil(undated / cols) * 15 + 52 : 0) + (fresh ? 18 : 0) + (gone ? 24 + Math.ceil(gone / cols) * 15 : 0) : 0;
  let r = low ? 25 : H > 860 ? 36 : 32, y; for (;; r -= 1) {
    y = Math.max(head.answer.b + block + side + 22, ...ups.map((i) => (i.x - 12 < head.answer.r + 18 ? head.answer.b + 14 : i.x - 12 < head.title.r + 18 ? head.title.b + 10 : 18) + near + i.L * r + 6));
    if (r <= 23 || y + wh + far + D * r + 88 <= H) break;
  }
  const need = y + wh + far + Math.max(D * r, 40) + 88, spare = Math.max(0, H - need); y += Math.min(spare, Math.max(Math.min(spare * .6, 130), head.keep + block + side - y)); // room for a person’s facts, so that the drawing stays where it is when one is chosen
  const pos = new Map(), titles = []; for (const i of items) {
    const ly = i.side === "up" ? y - near - i.L * r + 4 : y + wh + far + i.L * r - r + 4;
    if (i.head) { titles.push({ ...i.head, x: i.x + 14, y: ly, id: i.e.id }); continue; }
    const e = i.e, inside = within(e), from = e.up ? (inside ? y - 1 : y + wh + 13) : y - 13;
    pos.set(e.id, { pts: [i.x, from, i.x, y, i.x, y, i.x, ly], mark: [i.x, ly], scale: 1, label: [i.x + 14, ly], show: 1, inside, width: Math.min(2.4, sp.at.get(e.id).u * .6), box: [i.x - 10, ly - r / 2, i.w + 6, r] });
  }
  return { dir: "h", m, pos, titles, wall: { x: x0, y, sl, th: wh, a, b, fy, change, lead, name: 1, holes: holes(sp, sl), brackets: brackets(list), names: names(sp, list, sl, 5, [23, 9]) }, block: { x: m, y: y - side, top: block ? y - side - block + 10 : y - side, cols, step: 12, tall: 15 }, height: Math.max(H, need) };
}

/** One hospital on a phone, months from top to bottom: no listed role on the left, a listed role on the right. rows(e) gives the height of its name and role. */
export function tall({ org, list, W, top, rows, heads }) {
  const { fy, a, b, change } = reach(org, list), n = b - a, most = Math.max(1, ...[...list.reduce((q, e) => q.set(month(e.date), (q.get(month(e.date)) ?? 0) + 1), new Map()).values()]), th = 32, x = Math.round(W * .44), sl = Math.max(42, 26 + most * 3.6), lead = 21, sp = places(list, sl, lead, 6), y0 = top + 74;
  const at = (e) => y0 + (month(e.date) - a) * sl + sp.at.get(e.id).dx, sorted = [...list].sort((p, q) => at(p) - at(q)), sides = { up: sorted.filter((e) => e.up), down: sorted.filter((e) => !e.up) }, hd = heads(sides), pos = new Map(), titles = []; let foot = y0 + n * sl + 74;
  for (const side of ["up", "down"]) {
    const line = []; for (const e of sides[side]) { const t = hd.get(e.id); if (t) line.push({ head: t, e, t: at(e), h: t.h }); line.push({ e, t: at(e), h: rows(e) }); }
    let c = 0; const pools = []; for (const i of line) { i.c = c; c += i.h; pools.push({ v: i.t - i.h / 2 - i.c, n: 1, items: [i] }); while (pools.length > 1 && pools.at(-2).v > pools.at(-1).v) { const q = pools.pop(), p = pools.at(-1); p.v = (p.v * p.n + q.v * q.n) / (p.n + q.n); p.n += q.n; p.items.push(...q.items); } }
    for (const p of pools) for (const i of p.items) i.y = p.v + i.c; const up = Math.max(0, y0 - 16 - (line[0]?.y ?? 1e9)); if (up) { let last = -1e9; for (const i of line) { i.y = Math.max(i.y, last, y0 - 16); last = i.y + i.h; } }
    for (const i of line) { foot = Math.max(foot, i.y + i.h + (side === "down" ? 74 : 24)); const e = i.e, cy = i.y + 18; if (i.head) { titles.push({ ...i.head, x: side === "up" ? x + th + 38 : 16, y: i.y + i.h - 11, id: e.id }); continue; }
      const inside = within(e), s = side === "up" ? 1 : -1, edge = s > 0 ? x + th : x, back = s > 0 ? x : x + th, mx = edge + s * 42;
      pos.set(e.id, { pts: [inside ? edge + 1 : back - s * 12, i.t, edge + s * 11, i.t, edge + s * 26, cy, mx, cy], mark: [mx, cy], scale: 1, label: [mx + s * 13, cy], end: s < 0, show: 1, inside, width: Math.min(2.2, sp.at.get(e.id).u * .6), box: [s > 0 ? mx - 10 : 0, i.y, s > 0 ? W - mx + 10 : mx + 10, i.h] }); }
  }
  return { dir: "v", m: 16, pos, titles, wall: { x, y: y0, sl, th, a, b, fy, change, lead, name: 1, holes: holes(sp, sl), brackets: brackets(list), names: names(sp, list, sl, 15, [14, 14]) }, height: foot + 10 };
}

/** Every hospital, one under another on the same months. tail: the names that stand under them. */
export function all({ tail, orgs, lists, W, H, top }) {
  const phone = W < 640, m = phone ? 16 : W < 1000 ? 28 : Math.min(72, W * .05), named = phone ? 0 : W < 1000 ? 172 : 208, x0 = m + named, right = phone ? 0 : 288; let a = 1e9, b = 0;
  const reaches = orgs.map((o) => { const q = reach(o, lists.get(o.ein)); a = Math.min(a, q.a); b = Math.max(b, q.b); return q; }), sl = (W - m - right - x0) / (b - a), y0 = top + (phone ? 40 : 34), under = tail.length ? tail.at(-1).y + 24 : 0, r = phone ? 64 : Math.max(25, Math.min(38, (H - y0 - 78 - under) / orgs.length)), th = 7, reachOut = r < 27 ? 7 : 9;
  const pos = new Map(), rows = orgs.map((o, i) => {
    const y = y0 + i * r + (phone ? 42 : r / 2 - th / 2), list = lists.get(o.ein), sp = places(list, sl, 1, 4);
    for (const e of list) { const { dx, u } = sp.at.get(e.id), x = x0 + (month(e.date) - a) * sl + dx, inside = within(e), end = e.up ? y - reachOut : y + th + reachOut, from = e.up ? (inside ? y - 1 : y + th + 2) : y - 2; pos.set(e.id, { pts: [x, from, x, y, x, y, x, end], mark: [x, end], scale: 0, label: [x + 4, end], show: 0, inside, width: u < 2.4 ? u * 1.04 : Math.min(2.4, u * .66) }); }
    const slit = new Map(); for (const e of list) if (!within(e)) { const k = month(e.date), p = sp.at.get(e.id); slit.set(k, [...(slit.get(k) ?? []), [k + (p.dx - p.u / 2 - .4) / sl, k + (p.dx + p.u / 2 + .4) / sl]]); }
    return { ein: o.ein, y: y0 + i * r, h: r, m, named, right: W - m, wall: { x: x0, y, sl, th, ...reaches[i], a, b: reaches[i].b, from: reaches[i].a, lead: 1, name: 0, holes: [...slit.values()].flat().sort((p, q) => p[0] - q[0]), brackets: [], names: new Map() } };
  });
  return { dir: "all", m, pos, rows, months: { a, b, x0, sl, y: y0 - 10 }, foot: y0 + orgs.length * r, tail, height: y0 + orgs.length * r + under + 78, phone };
}
