// Reading a chart: names on marks, values on axes, one way to point at a thing. ES module, no dependencies.
// Everything takes plain values and gives plain values back. See decisions.md for the reasons.
const NS = "http://www.w3.org/2000/svg", MINUS = "\u2212";
const el = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v); n.append(...kids.flat().filter((k) => k !== null && k !== undefined)); return n; };

/* ---------- numbers ---------- */
const nf = (d, o = {}) => new Intl.NumberFormat("en-US", { signDisplay: "negative", minimumFractionDigits: d, maximumFractionDigits: d, ...o });
const none = (v) => v === null || v === undefined || Number.isNaN(v), minus = (t) => t.replace("-", MINUS);
const span = (m) => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`; };
const money = (v) => { const a = Math.abs(v); return minus(a >= 1e6 ? nf(1, { style: "currency", currency: "USD", notation: "compact", minimumFractionDigits: 0 }).format(v) : nf(a > 0 && a < 100 ? (a < .1 ? 3 : 2) : 0, { style: "currency", currency: "USD" }).format(v)); };
/** A unit knows four ways to write a number: on a tick, on the one tick that names the unit, in full, and as a gap between two. */
export const units = {
  count: { tick: (v) => minus(nf(0).format(v)), value: (v) => minus(nf(0).format(v)), gap: (a, b) => nf(0).format(Math.abs(a - b)) },
  percent: { tick: (v) => minus(nf(0).format(v)), last: (v) => `${minus(nf(0).format(v))}%`, value: (v, d = 0) => `${minus(nf(d).format(v))}%`, gap: (a, b, d = 0) => { const g = nf(d).format(Math.abs(a - b)); return `${g} ${g === "1" ? "point" : "points"}`; } },
  minutes: { tick: (v) => nf(0).format(v / 60), last: (v) => `${nf(0).format(v / 60)} hours`, value: span, gap: (a, b) => span(Math.abs(a - b)), cell: (v) => `${Math.floor(Math.round(v) / 60)} h ${String(Math.round(v) % 60).padStart(2, "0")} min` },
  rate: { tick: (v) => nf(0).format(v), last: (v) => `${nf(0).format(v)} per 100,000`, value: (v) => nf(1).format(v), gap: (a, b) => nf(1).format(Math.abs(a - b)) },
  usd: { tick: (v) => money(v).replace(/\.00?0?$/, ""), value: money, gap: (a, b) => money(Math.abs(a - b)) },
  times: { tick: (v) => (v >= 1 ? nf(0).format(v) : String(v)), last: (v) => `${nf(0).format(v)}×`, value: (v) => `${nf(v < .1 ? 3 : 2).format(v)}×`, gap: (a, b) => `${nf(1).format(Math.max(a, b) / Math.min(a, b))} times` },
};

/* ---------- text ---------- */
const pen = document.createElement("canvas").getContext("2d"), widths = new Map();
/** Resolve before the first placement: a name measured in the fallback font lands in the wrong place. */
export const fontsReady = () => Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 12px "IBM Plex Sans"`)));
export function textWidth(text, size = 12, weight = 400) {
  const key = `${size}|${weight}|${text}`; let w = widths.get(key);
  if (w === undefined) { pen.font = `${weight} ${size}px "IBM Plex Sans"`; widths.set(key, w = pen.measureText(text).width * 1.02 + 1); }
  return w;
}
/** Break a long name at the space that leaves the two lines most even. Never cut, never "…". */
export function twoLines(name, size = 12, weight = 400) {
  const words = name.split(" "); if (words.length < 2) return [name];
  let best = null;
  for (let i = 1; i < words.length; i++) { const a = words.slice(0, i).join(" "), b = words.slice(i).join(" "), w = Math.max(textWidth(a, size, weight), textWidth(b, size, weight)) + (/^[–-]/.test(b) ? 30 : 0); if (!best || w < best.w) best = { w, lines: [a, b] }; }
  return best.lines;
}

/* ---------- names on marks ---------- */
const hits = (a, b, pad = 0) => a[0] < b[2] + pad && a[2] > b[0] - pad && a[1] < b[3] + pad && a[3] > b[1] - pad;
const cuts = (x1, y1, x2, y2, b) => { for (let i = 1; i < 8; i++) { const x = x1 + (x2 - x1) * i / 8, y = y1 + (y2 - y1) * i / 8; if (x > b[0] && x < b[2] && y > b[1] && y < b[3]) return true; } return false; };
// right, left, above, below, then corners: the eye finds a name on the right of a dot first
const SIDES = [[1, 0, 0], [-1, 0, 2], [0, -1, 3], [0, 1, 4], [1, -1, 3], [1, 1, 3.5], [-1, -1, 5], [-1, 1, 5.5]];
/**
 * items: [{ id, x, y, r, names: ["Full name", "Short"], first }]. A name may be an array of lines.
 * Returns a Map of id to { lines, x, y, anchor, box, leader }. An item that finds no clear place is left out, never drawn over another.
 * `shorten` is the price of falling back to the next name: high keeps the full one. `soft` marks may be covered but are avoided. Loneliest marks go first, so the outliers are always named. `first` puts an item ahead of all others.
 */
export function placeNames(items, { box, size = 12, weight = 400, lead = 1.25, taken = [], marks = items, reach = [0, 14, 26], gap = 4, sides = SIDES, soft = [], shorten = 7 } = {}) {
  const cell = 32, grid = new Map(), key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const m of marks) { const k = key(m.x, m.y); grid.has(k) ? grid.get(k).push(m) : grid.set(k, [m]); }
  const near = (b, f) => { for (let i = Math.floor((b[0] - 8) / cell); i <= Math.floor((b[2] + 8) / cell); i++) for (let j = Math.floor((b[1] - 8) / cell); j <= Math.floor((b[3] + 8) / cell); j++) for (const m of grid.get(`${i},${j}`) ?? []) if (f(m)) return true; return false; };
  const passes = ([x1, y1, x2, y2], p) => { const L = Math.hypot(x2 - x1, y2 - y1) || 1; return near([Math.min(x1, x2) - 5, Math.min(y1, y2) - 5, Math.max(x1, x2) + 5, Math.max(y1, y2) + 5], (m) => { if (m === p || m.id === p.id) return false; const t = Math.max(0, Math.min(1, ((m.x - x1) * (x2 - x1) + (m.y - y1) * (y2 - y1)) / L / L)); return Math.hypot(m.x - x1 - t * (x2 - x1), m.y - y1 - t * (y2 - y1)) < (m.r ?? 4) + 2; }); };
  const alone = (p) => { let d = 1e9; for (const m of marks) if (m !== p) { const q = (m.x - p.x) ** 2 + (m.y - p.y) ** 2; if (q < d) d = q; } return d; };
  const queue = items.map((p) => ({ p, k: (p.first ? 1e12 : 0) + (p.rank ?? 0) * 1e6 + alone(p) })).sort((a, b) => b.k - a.k).map((q) => q.p);
  const options = (p) => {
    const out = [], r = p.r ?? 4;
    p.names.forEach((name, n) => {
      const lines = Array.isArray(name) ? name : [name], w = Math.max(...lines.map((t, i) => textWidth(t, size, i ? 400 : weight))), hh = lines.length * size * lead;
      for (const d of reach) for (const [sx, sy, c] of sides) {
        const diag = sx && sy, off = r + gap + d, ax = p.x + sx * off * (diag ? .72 : 1), ay = p.y + sy * off * (diag ? .72 : 1);
        const x0 = sx > 0 ? ax : sx < 0 ? ax - w : ax - w / 2, y0 = sy > 0 ? ay : sy < 0 ? ay - hh : ay - hh / 2, b = [x0, y0, x0 + w, y0 + hh];
        if (b[0] < box[0] || b[1] < box[1] || b[2] > box[2] || b[3] > box[3]) continue;
        if (near(b, (m) => m !== p && m.id !== p.id && hits(b, [m.x - (m.r ?? 4), m.y - (m.r ?? 4), m.x + (m.r ?? 4), m.y + (m.r ?? 4)], 1))) continue;
        const leader = d ? [p.x + sx * (r + 1) * (diag ? .72 : 1), p.y + sy * (r + 1) * (diag ? .72 : 1), ax - sx * 2, ay - sy * (sx ? 0 : 1)] : null;
        if (leader && passes(leader, p)) continue;
        out.push({ id: p.id, lines, leader, box: b, anchor: sx > 0 ? "start" : sx < 0 ? "end" : "middle", x: sx > 0 ? x0 : sx < 0 ? x0 + w : ax, y: y0 + size * (lead + .72) / 2, step: size * lead, cost: c + d * .45 + n * shorten + soft.reduce((t, m) => t + (m.id !== p.id && hits(b, [m.x - 4, m.y - 4, m.x + 4, m.y + 4]) ? 5 : 0), 0) });
      }
    });
    return out.sort((a, b) => a.cost - b.cost);
  };
  const put = new Map(), all = new Map(queue.map((p) => [p.id, options(p)]));
  const blockers = (o) => { const list = []; for (const t of taken) if (hits(o.box, t, 2) || (o.leader && cuts(...o.leader, t))) return null; for (const q of put.values()) if (q.id !== o.id && (hits(o.box, q.box, 2) || (o.leader && cuts(...o.leader, q.box)) || (q.leader && cuts(...q.leader, o.box)))) list.push(q); return list; };
  const free = (id) => all.get(id).find((o) => blockers(o)?.length === 0);
  for (const p of queue) { const o = free(p.id); if (o) put.set(p.id, o); }
  // second chance: ask one neighbor to move over
  for (const p of queue) if (!put.has(p.id)) for (const o of all.get(p.id)) {
    const b = blockers(o); if (!b || b.length > 1) continue;
    if (!b.length) { put.set(p.id, o); break; }
    put.set(p.id, o); put.delete(b[0].id); const moved = free(b[0].id);
    if (moved) { put.set(moved.id, moved); break; }
    put.delete(p.id); put.set(b[0].id, b[0]);
  }
  return put;
}
/** Draws one placed name. `back` gives it a plain ground, so a gridline or a guide stops at the name instead of striking through it. */
export function nameMark(o, { cls = "", size = 12, tone, back = false } = {}) {
  return el("g", { class: `k-r-name ${cls}`, "data-id": o.id, "data-tone": tone }, o.leader ? el("line", { x1: o.leader[0], y1: o.leader[1], x2: o.leader[2], y2: o.leader[3] }) : null, back ? el("rect", { x: o.box[0] - 2, y: o.box[1], width: o.box[2] - o.box[0] + 4, height: o.box[3] - o.box[1] }) : null,
    el("text", { "text-anchor": o.anchor, "font-size": size }, o.lines.map((t, i) => { const s = el("tspan", { x: o.x.toFixed(1), y: (o.y + i * o.step).toFixed(1) }); s.textContent = t; return s; })));
}

/** Names at the ends of lines: least total movement that keeps `gap` between them. items: [{ id, y }]. Returns a Map id to y. */
export function placeEnds(items, { lo = -Infinity, hi = Infinity, gap = 17 } = {}) {
  const s = [...items].sort((a, b) => a.y - b.y), blocks = [];
  s.forEach((p, i) => { blocks.push({ sum: p.y - i * gap, n: 1 }); while (blocks.length > 1 && blocks.at(-2).sum / blocks.at(-2).n > blocks.at(-1).sum / blocks.at(-1).n) { const b = blocks.pop(), a = blocks.at(-1); a.sum += b.sum; a.n += b.n; } });
  const out = new Map(), top = hi - (s.length - 1) * gap; let i = 0;
  for (const b of blocks) for (let k = 0; k < b.n; k++, i++) out.set(s[i].id, Math.max(lo, Math.min(top, b.sum / b.n)) + i * gap);
  return out;
}

/* ---------- axes that answer ---------- */
/**
 * side: "bottom" | "left" | "top". The unit is written once, on the last tick.
 * flags([{ v, tone }]) writes the value of the thing being read on the axis itself. With two, a bar on the axis line joins them and says how far
 * apart they are ("43 min apart"); the scale values stay. gap: false leaves the bar and the difference out.
 */
export function axis(parent, { scale, side = "bottom", at, unit, ticks, grid = null, size = 12, line = false, limit = null, gap = true }) {
  const flat = side !== "left", g = parent.appendChild(el("g", { class: "k-r-axis" })), marks = g.appendChild(el("g")), over = g.appendChild(el("g", { class: "k-r-flags" }));
  const [a, b] = scale.range(), lo = Math.min(a, b), hi = Math.max(a, b), ty = side === "top" ? at - 9 : at + 17, last = ticks.at(-1);
  if (line) marks.append(el("line", { class: "k-r-base", ...(flat ? { x1: lo, x2: hi, y1: at, y2: at } : { x1: at, x2: at, y1: lo, y2: hi }) }));
  const drawn = ticks.map((v) => {
    const p = scale(v), t = v === last && unit.last ? unit.last(v) : unit.tick(v), w = textWidth(t, size);
    if (grid) marks.append(el("line", { class: "k-r-grid", ...(flat ? { x1: p, x2: p, y1: grid[0], y2: grid[1] } : { x1: grid[0], x2: grid[1], y1: p, y2: p }) }));
    // a named unit on the left axis sits on its gridline, inside the plot, so it never widens the margin
    const inside = !flat && t !== unit.tick(v) && w > 34, n = el("text", { "font-size": size, ...(flat ? { x: p, y: ty, "text-anchor": "middle" } : inside ? { x: at, y: p - 5, class: "k-r-unit" } : { x: at - 8, y: p + 4, "text-anchor": "end" }) }); n.textContent = t; marks.append(n);
    return { n, p, half: inside ? -99 : flat ? w / 2 : size * .6 };
  });
  return {
    g,
    flags(list = []) {
      over.replaceChildren(); for (const t of drawn) t.n.removeAttribute("data-away");
      const f = list.filter((x) => !none(x.v)).map((x) => { const t = unit.value(x.v), w = textWidth(t, 13, 600); return { ...x, t, w, p: scale(x.v), half: flat ? w / 2 : 8 }; });
      if (f.length === 2 && f[0].t === f[1].t) f.pop();
      for (const x of f) x.q = flat ? Math.max(lo - 30 + x.half, Math.min((limit ?? hi + 20) - x.half, x.p)) : x.p;
      if (f.length === 2) {
        const [m, n] = f[0].p <= f[1].p ? f : [f[1], f[0]], need = m.half + n.half + (flat ? 10 : 1), have = n.q - m.q;
        if (gap) {
          const gt = unit.gap(m.v, n.v), room = n.p - m.p, mid = (m.p + n.p) / 2, say = [/times$/.test(gt) ? gt : `${gt} apart`, flat ? null : gt].find((s) => s && textWidth(s, 12) + 20 <= room), half = say ? textWidth(say, 12) / 2 + 5 : 0;
          for (const [p, q] of say ? [[m.p, mid - half], [mid + half, n.p]] : [[m.p, n.p]]) over.append(el("line", { class: "k-r-gap", ...(flat ? { x1: p, x2: q, y1: at, y2: at } : { x1: at, x2: at, y1: p, y2: q }) }));
          if (say) { const t = el("text", { class: "k-r-gap-text", "font-size": 12, "text-anchor": "middle", ...(flat ? { x: mid, y: at + 4 } : { x: at, y: mid + 4, transform: `rotate(-90 ${at} ${mid})` }) }); t.textContent = say; over.append(t); }
        }
        if (have < need) { m.q -= (need - have) / 2; n.q += (need - have) / 2; }
        const past = flat ? Math.max(0, n.q + n.half - (limit ?? hi + 20)) : 0; m.q -= past; n.q -= past;
      }
      for (const x of f) {
        for (const t of drawn) if (Math.abs(t.p - x.q) < t.half + x.half + 5) t.n.setAttribute("data-away", "");
        const t = el("text", { class: "k-r-flag", "data-tone": x.tone, "font-size": 13, ...(flat ? { x: x.q, y: ty, "text-anchor": "middle" } : { x: at - 8, y: x.q + 4.5, "text-anchor": "end" }) }); t.textContent = x.t; over.append(t);
      }
    },
  };
}

/* ---------- one way to point at a thing ---------- */
/**
 * The whole chart is one Tab stop. Mouse: move to read, click to keep. Touch: tap to keep, slide sideways to read. Keys: arrows walk, Home and End, letters jump to a name, Enter keeps, Escape lets go.
 * hit(x, y, pointerType) gives the id under a point in the element's own pixels, or null.
 * step(id, "left" | "right" | "up" | "down" | "home" | "end") gives the next id.
 * say(id, keptId) gives the sentence a screen reader hears. name(id) gives the text letters are matched with.
 * An SVG chart is announced as a slider. Real rows and cells keep their own meaning: pass role "listbox" or "grid" and part(id), the element for an id.
 * change({ visit, keep, by }) is called whenever either differs. Ids are strings.
 */
let parts = 0;
export function reader(node, { ids, label, hit, step, say, name, change, keep = null, crowd = null, role = "slider", part = null }) {
  let visit = null, kept = keep, typed = "", typedAt = 0, down = null, slid = false, by = "none", was = null;
  const order = () => (typeof ids === "function" ? ids() : ids), told = () => {
    const l = order(), id = visit ?? kept;
    if (part) { const n = id === null ? null : part(id); if (n) { n.id ||= `k-r-part-${++parts}`; node.setAttribute("aria-activedescendant", n.id); } else node.removeAttribute("aria-activedescendant"); if (was) was.setAttribute("aria-selected", "false"); was = kept === null ? null : part(kept); was?.setAttribute("aria-selected", "true"); return; }
    node.setAttribute("aria-valuemax", l.length); node.setAttribute("aria-valuenow", Math.max(0, l.indexOf(id)) + (id === null ? 0 : 1)); node.setAttribute("aria-valuetext", id === null ? "Nothing chosen" : `${say(id, kept !== id ? kept : null)}${id === kept ? ", kept" : ""}`);
  };
  const set = (v, k, how) => { if (v === visit && k === kept) return; visit = v; kept = k; by = how; told(); change({ visit, keep: kept, by }); };
  const at = (e) => { const r = node.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  for (const [k, v] of Object.entries({ tabindex: 0, role, "aria-label": label, "aria-valuemin": part ? null : 0 })) if (v !== null) node.setAttribute(k, v);
  node.classList.add("k-r-read"); told();
  const on = {
    pointerdown(e) { down = { x: e.clientX, y: e.clientY, id: e.pointerId }; slid = false; },
    pointermove(e) {
      if (e.pointerType === "mouse") return set(hit(...at(e), "mouse"), kept, "mouse");
      if (!down || (!slid && Math.abs(e.clientX - down.x) < 8)) return;
      if (!slid) { slid = true; node.setPointerCapture(e.pointerId); }
      set(hit(...at(e), "slide") ?? visit, kept, "touch");
    },
    pointerup(e) {
      const d = down; down = null; if (!d || slid || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return;
      const p = at(e), id = hit(...p, e.pointerType);
      if (e.pointerType !== "mouse" && crowd?.(...p)) return;
      set(e.pointerType === "mouse" ? id : null, id === kept ? null : id, e.pointerType);
    },
    pointercancel() { down = null; },
    pointerleave(e) { if (e.pointerType === "mouse") set(null, kept, "mouse"); },
    blur() { if (by === "keys") set(null, kept, "blur"); },
    focus() { if (node.matches(":focus-visible") && !down && visit === null) set(kept ?? step(null, "home"), kept, "keys"); },
    keydown(e) {
      const go = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: "home", End: "end" }[e.key], now = visit ?? kept;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (go) { e.preventDefault(); set((now === null ? step(null, "home") : step(now, go)) ?? now, kept, "keys"); }
      else if (e.key === "Enter" || (e.key === " " && !typed)) { e.preventDefault(); if (now !== null) set(now, now === kept ? null : now, "keys"); }
      else if (e.key === "Escape") { if (visit !== null && visit !== kept) set(kept, kept, "keys"); else set(null, null, "keys"); }
      else if (e.key.length === 1) {
        typed = e.timeStamp - typedAt > 900 ? e.key : typed + e.key; typedAt = e.timeStamp; const t = typed.toLowerCase(), l = order(), all = l.map((id) => [id, name(id).toLowerCase()]);
        const found = all.find(([, n]) => n.startsWith(t)) ?? all.find(([, n]) => n.includes(` ${t}`)); if (found) { e.preventDefault(); set(found[0], kept, "keys"); }
      }
    },
  };
  for (const [k, f] of Object.entries(on)) node.addEventListener(k, f);
  return { get value() { return { visit, keep: kept }; }, set: (next) => set("visit" in next ? next.visit : visit, "keep" in next ? next.keep : kept, "code"), refresh: told, destroy() { for (const [k, f] of Object.entries(on)) node.removeEventListener(k, f); } };
}
/** Left and right walk in the order of x, up and down in the order of y. The axis you press is the axis you walk, and no mark is out of reach. */
export function walkXY(points) {
  const xs = [...points].sort((a, b) => a.x - b.x || a.y - b.y).map((p) => p.id), ys = [...points].sort((a, b) => b.y - a.y || a.x - b.x).map((p) => p.id);
  const near = (l, id, d) => l[Math.max(0, Math.min(l.length - 1, l.indexOf(id) + d))];
  return (id, k) => (k === "home" ? ys.at(-1) : k === "end" ? ys[0] : k === "left" ? near(xs, id, -1) : k === "right" ? near(xs, id, 1) : k === "up" ? near(ys, id, 1) : near(ys, id, -1));
}
/** On a map: the closest place in the direction pressed. */
export function walkMap(points) {
  const by = new Map(points.map((p) => [p.id, p])), first = [...points].sort((a, b) => b.v - a.v), D = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  return (id, k) => { if (k === "home") return first[0].id; if (k === "end") return first.at(-1).id; const o = by.get(id), [dx, dy] = D[k]; let best = null, c = 1e9; for (const p of points) { if (p === o) continue; const x = p.x - o.x, y = p.y - o.y, f = x * dx + y * dy, s = Math.abs(x * dy - y * dx); if (f <= .5) continue; const w = f + s * 2.2; if (w < c) { c = w; best = p.id; } } return best; };
}
/** The nearest mark within reach. A tap reaches further than a mouse, and a sliding finger always has something under it. */
export function nearest(points, { mouse = 28, touch = 44 } = {}) {
  return (x, y, type) => { let b = null, d = type === "slide" ? Infinity : (type === "mouse" ? mouse : touch) ** 2; for (const p of points) { const q = (p.x - x) ** 2 + (p.y - y) ** 2; if (q < d) { d = q; b = p.id; } } return b; };
}
/** Which color each thing being read gets: blue for the kept one, rust for the one held against it. */
export const tones = ({ visit, keep }) => (keep === null ? (visit === null ? [] : [{ id: visit, tone: 1 }]) : visit === null || visit === keep ? [{ id: keep, tone: 1 }] : [{ id: keep, tone: 1 }, { id: visit, tone: 2 }]);
/** Ranks with ties: 1, 2=, 2=, 4. `same(a, b)` decides on what is shown, not on hidden decimals. */
export function ranks(values) { return values.map((v) => { const n = values.filter((w) => w === v).length, r = values.filter((w) => w < v).length + 1; return { rank: r, tied: n > 1, text: n > 1 ? `${r}=` : String(r) }; }); }
export { el as svg };
