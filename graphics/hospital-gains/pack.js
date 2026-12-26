// Where each hospital stands: inside a ring where it gained, outside where it did not, touching the line where it hardly changed.
const hyp = Math.hypot, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Three equal rings in a box, with room above for two names and below for one. */
export function rings(W, H, { top = 0, foot = 0, spare = Infinity, beside = 0 } = {}) {
  const d_ = .78, R = Math.min(W / (2.02 + d_ + beside), (H - top - foot) / (2.01 + d_ * .866)), d = R * d_, wide_ = 2 * R + d, cx = W - wide_ > spare ? wide_ / 2 + 2 : W / 2, y = top + R;
  return { R, c: [[cx - d / 2, y], [cx + d / 2, y], [cx, y + d * .866]] };
}
const regionOf = (up) => up.map((u) => (u ? 1 : 0)).join("");
/** Points of each of the eight regions, and the middle of each: where a disc of size 0 is farthest from every line. */
export function regions({ R, c }, W, H, step) {
  const out = new Map();
  for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
    const d = c.map((q) => R - hyp(x - q[0], y - q[1])), k = regionOf(d.map((v) => v > 0)), deep = Math.min(...d.map(Math.abs));
    if (!out.has(k)) out.set(k, { pts: [], mid: null, deep: 0 }); const g = out.get(k); g.pts.push([x, y, deep]); if (deep > g.deep) { g.deep = deep; g.mid = [x, y]; }
  }
  return out;
}

/**
 * things: [{ id, r, up: [bool × 3], near: [bool × 3] }], biggest first. stops: boxes to keep clear, [l, t, r, b].
 * Returns Map(id -> [x, y]) with the widest even gap that fits, or null when they do not fit at this size.
 */
export function pack(things, geo, W, H, { stops = [], none, least = 3, most = 22 }) {
  const { R, c } = geo, step = Math.max(3.5, R / 46), all = regions(geo, W, H, step), line = 3;
  const clear = (x, y, r, box) => { const dx = Math.max(box[0] - x, 0, x - box[2]), dy = Math.max(box[1] - y, 0, y - box[3]); return hyp(dx, dy) >= r; };
  const spots = things.map((t) => {
    const key = regionOf(t.up), at = key === "000" ? none : all.get(key)?.mid; let list = [];
    const ok = (x, y) => x > t.r + 2 && y > t.r + 2 && x < W - t.r - 2 && y < H - t.r - 2 && c.every((q, i) => { const d = hyp(x - q[0], y - q[1]), edge = t.up[i] ? R - t.r - d : d - R - t.r; return edge >= (t.near[i] ? -1.2 : line); }) && stops.every((b) => clear(x, y, t.r + 4, b));
    // two lines at once: the spot that touches both first, then the nearest to it
    const slack = (x, y) => c.reduce((n, q, i) => n + (t.near[i] ? Math.max(0, (t.up[i] ? R - t.r - hyp(x - q[0], y - q[1]) : hyp(x - q[0], y - q[1]) - R - t.r) - 1.2) : 0), 0);
    const i = t.near.indexOf(true);
    if (i < 0) list = (all.get(key)?.pts ?? []).filter((p) => ok(p[0], p[1]));
    else { const q = c[i], far = t.up[i] ? R - t.r : R + t.r; for (let a = 0; a < 720; a++) { const x = q[0] + far * Math.cos(a * Math.PI / 360), y = q[1] + far * Math.sin(a * Math.PI / 360); if (ok(x, y)) list.push([x, y]); } }
    return { t, list: list.map(([x, y]) => [x, y, hyp(x - at[0], y - at[1]) + (i >= 0 ? 40 * slack(x, y) : 0)]).sort((a, b) => a[2] - b[2]), tied: i >= 0 };
  });
  if (spots.some((s) => !s.list.length)) return null;
  const set = [], groups = new Map(); for (const o of spots) { const k = regionOf(o.t.up); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
  const attempt = (group, gap) => {
    const mine = []; for (const { t, list } of group) { const p = list.find(([x, y]) => mine.every((o) => hyp(x - o[0], y - o[1]) >= t.r + o[2] + gap) && set.every((o) => hyp(x - o[0], y - o[1]) >= t.r + o[2] + least)); if (!p) return null; mine.push([p[0], p[1], t.r, t.id]); }
    return mine;
  };
  // each region spreads its own hospitals as far as its room allows
  for (const group of [...groups.values()].sort((a, b) => a.length - b.length)) {
    group.sort((a, b) => b.tied - a.tied || b.t.r - a.t.r); let got = null;
    for (let gap = most; gap >= least && !got; gap -= gap > 12 ? 3 : 1.5) got = attempt(group, gap);
    if (!got) return null; set.push(...got);
  }
  return new Map(set.map((o) => [o[3], [o[0], o[1]]]));
}

/** Each disc at its exact value across, as near the middle as the others let it. Returns Map(id -> [x, y]) or null when the pile is too tall. */
export function pile(things, mid, top, bottom, gap = 2) {
  const set = [], out = new Map();
  for (const t of [...things].sort((a, b) => b.r - a.r)) {
    const tries = [mid]; for (const o of set) { const dx = Math.abs(t.x - o.x), need = t.r + o.r + gap + (t.room && o.room ? 40 : 0); if (dx < need) { const dy = Math.sqrt(need * need - dx * dx) + .01; tries.push(o.y - dy, o.y + dy); } }
    const y = tries.filter((v) => v - t.r >= top && v + t.r <= bottom && set.every((o) => hyp(t.x - o.x, v - o.y) >= t.r + o.r + gap + (t.room && o.room ? 40 : 0))).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
    if (y === undefined) return null; set.push({ x: t.x, y, r: t.r, room: t.room }); out.set(t.id, [t.x, y]);
  }
  return out;
}

const pen = document.createElement("canvas").getContext("2d");
export const wide = (text, size, weight = 400) => { pen.font = `${weight} ${size}px "IBM Plex Sans"`; return pen.measureText(text).width; };
/** One line, or two of nearly equal length, or three of a long name. */
export const lines = (name, hyphen = true) => { const w = name.split(hyphen ? / |(?<=[/-])/ : / |(?<=\/)/); if (w.length < 2) return [[name]]; let best; for (let i = 1; i < w.length; i++) { const two = [w.slice(0, i).join(" "), w.slice(i).join(" ")], n = Math.max(two[0].length, two[1].length); if (!best || n < best.n) best = { two, n }; } if (w.length < 3 || name.length < 17) return [[name], best.two]; let deep; for (let i = 1; i < w.length - 1; i++) for (let j = i + 1; j < w.length; j++) { const l = [w.slice(0, i), w.slice(i, j), w.slice(j)].map((v) => v.join(" ")), n = Math.max(...l.map((v) => v.length)); if (!deep || n < deep.n) deep = { l, n }; } return [[name], best.two, deep.l]; };
/**
 * Names that touch nothing. discs: [{ id, x, y, r, name, must, weight }], most important first. blocks: boxes. crosses(box): whether a line runs through it. home(box, disc): whether it lies in the region of its own mark.
 * Returns Map(id -> { lines, x, y, anchor, inside }).
 */
export function label(discs, { W, H, blocks = [], crosses = () => false, home = () => true, size = 13 }) {
  const taken = [...blocks], out = new Map(), lead = size * 1.18;
  const hits = (b, own, loose) => b[0] < 2 || b[2] > W - 2 || b[1] < 0 || b[3] > H || taken.some((k) => b[0] < k[2] + 7 && b[2] > k[0] - 7 && b[1] < k[3] + 1 && b[3] > k[1] - 1) || discs.some((d) => d !== own && hyp(Math.max(b[0] - d.x, 0, d.x - b[2]), Math.max(b[1] - d.y, 0, d.y - b[3])) < d.r + 8.5) || (!loose && crosses(b));
  for (const d of discs.filter((x) => x.under)) { // off the scale: always named, under the mark, with its figure
    const w = Math.max(...d.under.map((t) => wide(t, size, d.weight))), h = d.under.length * lead, mid = clamp(d.x, w / 2 + 1, W - w / 2 - 1); out.set(d.id, { lines: d.under, x: mid - d.x, y: d.r + 3 + size * .92, anchor: "middle", inside: false, lead }); taken.push([mid - w / 2, d.y + d.r + 3, mid + w / 2, d.y + d.r + 3 + h]);
  }
  for (const [must, loose] of [[true, false], [false, false]]) for (const d of discs) { // the chosen ones first, over a line if they have to be
    if (out.has(d.id) || must !== !!d.must) continue; let done = false;
    for (const set of lines(d.name)) { // inside its own disc
      const w = Math.max(...set.map((t) => wide(t, size, d.weight))), h = set.length * lead; if (hyp(w / 2, h / 2 - 2) > d.r - 3) continue;
      const b = [d.x - w / 2, d.y - h / 2, d.x + w / 2, d.y + h / 2]; if (taken.some((k) => b[0] < k[2] && b[2] > k[0] && b[1] < k[3] && b[3] > k[1])) continue;
      out.set(d.id, { lines: set, x: 0, y: -h / 2 + size * .92, anchor: "middle", inside: true, lead }); taken.push(b); done = true; break;
    }
    if (done) continue;
    search: for (const set of lines(d.name)) {
      const w = Math.max(...set.map((t) => wide(t, size, d.weight))), h = set.length * lead, g = d.r + 4;
      for (const [x, y, anchor] of [[0, g, "middle"], [0, -g - h, "middle"], [g + 1, -h / 2, "start"], [-g - 1, -h / 2, "end"], [g * .7, g * .72, "start"], [-g * .7, g * .72, "end"], [g * .7, -g * .72 - h, "start"], [-g * .7, -g * .72 - h, "end"], [g, 0, "start"], [-g, 0, "end"], [g, -h, "start"], [-g, -h, "end"], [clamp(d.x, w / 2 + 3, W - w / 2 - 3) - d.x, g, "middle"], [clamp(d.x, w / 2 + 3, W - w / 2 - 3) - d.x, -g - h, "middle"]]) {
        const l = d.x + x - (anchor === "middle" ? w / 2 : anchor === "end" ? w : 0), b = [l, d.y + y, l + w, d.y + y + h]; if (hits(b, d, loose) || (!loose && !home(b, d))) continue;
        out.set(d.id, { lines: set, x, y: y + size * .92, anchor, inside: false, lead }); taken.push(b); break search;
      }
    }
  }
  return out;
}

/* ---------- rings: every disc and its name find their places together ---------- */
const gapTo = (b, x, y) => hyp(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]));
const over = (a, b, gx, gy) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + gx) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]) + gy);
/** Where a name of w by h may stand beside a disc of radius r, dearest last. */
const sides = (r, w, h) => { const g = r + 4, q = g * .72; return [[-w / 2, g, "middle"], [g + 1, -h / 2, "start"], [-g - 1 - w, -h / 2, "end"], [-w / 2, -g - h, "middle"], [q, q, "start"], [-q - w, q, "end"], [q, -q - h, "start"], [-q - w, -q - h, "end"]]; };
/**
 * start: Map(id -> [x, y]) from pack. things: [{ id, r, up, near, name, worth }]. counts: { region: [x, y, half width, half height] }.
 * fixed: things already placed, from an earlier call, that stay. Returns { spots, names, counts }: a name is nearer its own disc than any other, or it is left out.
 */
export function settle(start, things, geo, W, H, { stops = [], counts = {}, size = 13, room = 8, fixed = [], none, hyphen = false }) {
  const { R, c } = geo, lead = size * 1.18, spots = new Map(), named = new Map(), at = {}, done = [...fixed], groups = new Map(); let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), edge = (x, y, i) => R - hyp(x - c[i][0], y - c[i][1]);
  for (const t of things) { const k = regionOf(t.up); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  for (const [k, group] of [...groups].sort((a, b) => (b[0] === "111") - (a[0] === "111") || a[1].length - b[1].length)) {
    const up = [...k].map((v) => v === "1"), home = counts[k];
    const items = group.map((t) => { const [x, y] = start.get(t.id), tied = t.near.some(Boolean), sets = lines(t.name, hyphen).map((l) => { const w = Math.max(...l.map((v) => wide(v, size, 600))), h = l.length * lead; return { l, w, h, in: hyp(w / 2, h / 2 - 2) < t.r - 3, at: sides(t.r, w, h) }; }); return { t, r: t.r, x, y, tied, still: t.near.filter(Boolean).length > 1, sets, all: sets.length * 8, lab: -1 }; });
    const num0 = home ? { x: home[0], y: home[1], w: home[2], h: home[3], home } : null;
    const box = (o, n = o.lab) => { if (n < 0) return null; const v = o.sets[Math.floor(n / 8)]; if (v.in) return [o.x - v.w / 2, o.y - v.h / 2, o.x + v.w / 2, o.y + v.h / 2]; const [dx, dy] = v.at[n % 8]; return [o.x + dx, o.y + dy, o.x + dx + v.w, o.y + dy + v.h]; };
    const inside = (o) => o.lab >= 0 && o.sets[Math.floor(o.lab / 8)].in, nb = (q) => [q.x - q.w, q.y - q.h, q.x + q.w, q.y + q.h];
    const boxCost = (b) => { let e = 0; if (b[0] < 2) e += 90 * (2 - b[0]); if (b[2] > W - 2) e += 90 * (b[2] - W + 2); if (b[1] < 0 || b[3] > H) e += 900; for (let i = 0; i < 3; i++) { let far = 0; for (const x of [b[0], b[2]]) for (const y of [b[1], b[3]]) far = Math.max(far, hyp(x - c[i][0], y - c[i][1])); const close = gapTo(b, c[i][0], c[i][1]); const bad = up[i] ? far - (R - 4) : R + 4 - close; if (bad > 0) e += 300 + 40 * bad; } for (const s of stops) { const a = over(b, s, 8, 4); if (a) e += 300 + 4 * a; } return e; };
    const own = (o) => {
      let e = 0; for (let i = 0; i < 3; i++) if (!o.t.near[i]) { const d = (up[i] ? 1 : -1) * edge(o.x, o.y, i) - o.r; e += 150 / (Math.max(0, d) + 6); if (d < room) e += d < 3 ? 2000 + 200 * (3 - d) : 3 * (room - d) ** 2; }
      if (o.x < o.r + 3 || o.y < o.r + 3 || o.x > W - o.r - 3 || o.y > H - o.r - 3) e += 3000; for (const s of stops) { const g = gapTo(s, o.x, o.y) - o.r - 5; if (g < 0) e += 400 - 40 * g; }
      if (k === "000" && none) e += .5 * hyp(o.x - none[0], o.y - none[1]) + 4 * Math.max(0, none[1] - R * .75 - o.y);
      if (o.lab < 0) return e + o.t.worth; const b = box(o); return e + (inside(o) ? -20 : boxCost(b) + (o.lab % 8) * 2.5 + (o.lab > 7 ? 9 : 0));
    };
    const pair = (a, b) => {
      let e = 0; const d = hyp(a.x - b.x, a.y - b.y), g = d - a.r - b.r; if (g < 12) e += g < 4 ? 600 + 60 * (4 - g) : 2 * (12 - g); e += 260 / (d + 6); const A = box(a), B = box(b), ia = inside(a), ib = inside(b);
      if (A && !ia) { const v = gapTo(A, b.x, b.y) - b.r; if (v < 17) e += v < 11 ? 260 + 40 * (11 - v) : 6 * (17 - v); } if (B && !ib) { const v = gapTo(B, a.x, a.y) - a.r; if (v < 17) e += v < 11 ? 260 + 40 * (11 - v) : 6 * (17 - v); }
      if (A && B) { const v = over(A, B, 9, 5); if (v) e += 300 + 6 * v; } return e;
    };
    const tally = (q, o) => { const b = nb(q), A = box(o), g = gapTo(b, o.x, o.y) - o.r; let e = g < 8 ? 300 + 50 * (8 - g) : g < 14 ? 3 * (14 - g) : 0; if (A && !inside(o)) { const v = over(A, b, 10, 6); if (v) e += 300 + 6 * v; } return e; };
    const place = (q) => { let e = group.length < 3 ? 0 : .5 * hyp(q.x - q.home[0], q.y - q.home[1]); e += boxCost(nb(q)); for (const o of done) { const g = gapTo(nb(q), o.x, o.y) - o.r; if (g < 8) e += 300; if (o.box && over(nb(q), o.box, 8, 4)) e += 300; } if (group.length < 3) for (const o of items) e += .8 * Math.max(0, hyp(q.x - o.x, q.y - o.y) - o.r - 34); return e; };
    const past = done.map((o) => ({ r: o.r, x: o.x, y: o.y, lab: o.box ? 0 : -1, fixed: o.box, inn: o.inside }));
    const against = (a) => { let e = 0; const A = box(a), ia = inside(a); for (const b of past) { const g = hyp(a.x - b.x, a.y - b.y) - a.r - b.r; if (g < 6) e += 400 + 60 * (6 - g); if (A && !ia) { const v = gapTo(A, b.x, b.y) - b.r; if (v < 9) e += 260 + 40 * (9 - v); if (b.fixed) { const w = over(A, b.fixed, 9, 2); if (w) e += 300 + 6 * w; } } if (b.fixed && !b.inn) { const v = gapTo(b.fixed, a.x, a.y) - a.r; if (v < 9) e += 260 + 40 * (9 - v); } } return e; };
    const cost = (o) => { let e = own(o) + against(o); for (const p of items) if (p !== o) e += pair(o, p); if (num0) e += tally(num0, o); return e; };
    const turns = items.length ? 1900 * items.length + 2500 : 0;
    for (const o of items) { let best = cost(o); for (let n = 0; n < o.all; n++) { const old = o.lab; o.lab = n; const e = cost(o); if (e < best) best = e; else o.lab = old; } }
    const total = () => items.reduce((n, o, i) => n + own(o) + against(o) + items.slice(i + 1).reduce((q, p) => q + pair(o, p), 0) + (num0 ? tally(num0, o) : 0), 0) + (num0 ? place(num0) : 0);
    let now = total(), low = now, keep = null; const save = () => { keep = [items.map((o) => [o.x, o.y, o.lab]), num0 && [num0.x, num0.y]]; }; save();
    const settleOnce = () => { for (let i = 0; i < turns; i++) {
      const f = 1 - i / turns, T = 90 * f * f + .4, reach = 4 + R * .45 * f * f;
      if (num0 && rnd() < .06) { const x = num0.x, y = num0.y, all = () => place(num0) + items.reduce((n, o) => n + tally(num0, o), 0), was = all(); num0.x += (rnd() - .5) * reach; num0.y += (rnd() - .5) * reach; const e = all() - was; if (e <= 0 || rnd() < Math.exp(-e / T)) now += e; else { num0.x = x; num0.y = y; } }
      else {
        const o = items[Math.floor(rnd() * items.length)], x = o.x, y = o.y, lab = o.lab, was = cost(o), kind = rnd(); let swap = null, e;
        if (kind < .35) o.lab = Math.floor(rnd() * (o.all + (o.t.worth < 200 ? 1 : 0))) - (o.t.worth < 200 ? 1 : 0);
        else if (kind < .42 && !o.tied) { const p = items[Math.floor(rnd() * items.length)]; if (p === o || p.tied) continue; const w2 = cost(p), pq = pair(o, p); [o.x, o.y, p.x, p.y] = [p.x, p.y, o.x, o.y]; e = cost(o) + cost(p) - pair(o, p) - (was + w2 - pq); swap = p; }
        else if (o.still) continue;
        else if (o.tied) { const j = o.t.near.indexOf(true), d = up[j] ? R - o.r : R + o.r, a = Math.atan2(o.y - c[j][1], o.x - c[j][0]) + (rnd() - .5) * reach / R * 2; o.x = c[j][0] + d * Math.cos(a); o.y = c[j][1] + d * Math.sin(a); }
        else { o.x += (rnd() - .5) * 2 * reach; o.y += (rnd() - .5) * 2 * reach; }
        e ??= cost(o) - was; if (e <= 0 || rnd() < Math.exp(-e / T)) now += e; else { if (swap) { swap.x = o.x; swap.y = o.y; } o.x = x; o.y = y; o.lab = lab; }
      }
      if (now < low - .01) { low = now; save(); }
    } };
    const faults = () => items.filter((o) => o.t.worth > 200 && (o.lab < 0 || wrong(o))).length, bring = () => { keep[0].forEach(([x, y, l], i) => Object.assign(items[i], { x, y, lab: l })); if (num0) [num0.x, num0.y] = keep[1]; };
    // a name that still stands in the way of something is left out, the least wanted first
    const wrong = (o) => { const b = box(o); if (!b || inside(o)) return false; if (boxCost(b) > 0 || (num0 && over(b, nb(num0), 6, 3))) return true; return items.some((p) => p !== o && (gapTo(b, p.x, p.y) - p.r < 7 || (box(p) && over(b, box(p), 6, 3)))) || past.some((p) => gapTo(b, p.x, p.y) - p.r < 7 || (p.fixed && over(b, p.fixed, 6, 1))); };
    let best = null; for (let go = 0; go < (k === "111" ? 3 : 2); go++) { settleOnce(); bring(); const n = faults(); if (!best || n < best.n || (n === best.n && low < best.low)) best = { n, low, keep }; if (!n) break; low = Infinity; now = total(); } keep = best.keep; bring();
    for (const o of [...items].sort((a, b) => a.t.worth - b.t.worth)) if (wrong(o)) { const all = []; for (let n = 0; n < o.all; n++) { o.lab = n; if (!wrong(o)) all.push(n); } o.lab = all[0] ?? -1; }
    for (const o of items) {
      spots.set(o.t.id, [o.x, o.y]); const b = box(o); done.push({ id: o.t.id, x: o.x, y: o.y, r: o.r, box: b, inside: inside(o) }); if (!b) continue; const v = o.sets[Math.floor(o.lab / 8)];
      if (v.in) named.set(o.t.id, { lines: v.l, x: 0, y: -v.h / 2 + size * .92, anchor: "middle", inside: true, lead }); else { const [dx, dy, anchor] = v.at[o.lab % 8]; named.set(o.t.id, { lines: v.l, x: anchor === "middle" ? 0 : anchor === "start" ? dx : dx + v.w, y: dy + size * .92, anchor, inside: false, lead }); }
    }
    if (num0) at[k] = [num0.x, num0.y];
  }
  for (const k of Object.keys(counts)) at[k] ??= counts[k].slice(0, 2);
  return { spots, names: named, counts: at, done };
}
/** A place for the name of one mark that has none: beside it, or farther off with a line to it. Weighs what it would cover. */
export function spot(d, w, h, { W, H, discs, boxes, names, crosses }) {
  let best = null; for (const far of [4, 12, 22, 34, 48, 66, 88]) for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8 + Math.PI / 2, ux = Math.cos(a), uy = Math.sin(a), g = d.r + far, x = d.x + ux * (g + w / 2 * Math.abs(ux)), y = d.y + uy * (g + h / 2 * Math.abs(uy)), b = [x - w / 2, y - h / 2, x + w / 2, y + h / 2]; if (b[0] < 2 || b[2] > W - 2 || b[1] < 0 || b[3] > H) continue;
    let e = far * 1.1 + i * .05; for (const o of discs) if (o !== d) { const v = gapTo(b, o.x, o.y) - o.r; if (v < 5) e += v < 1 ? 420 : 70; else if (v < gapTo(b, d.x, d.y) - d.r + 4) e += 60; } for (const o of boxes) if (over(b, o, 6, 2)) e += 800; for (const o of names) if (over(b, o, 4, 1)) e += 22; if (crosses(b)) e += 280; if (gapTo(b, d.x, d.y) < d.r + 2) e += 200;
    if (!best || e < best.e) best = { e, x, y, b, far };
  }
  return best;
}
