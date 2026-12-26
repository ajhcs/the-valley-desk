// The pyramid. Every hospital has a place on the base; every pair stands where the lines from its two hospitals cross. All of it follows from the places.
import { s } from "../shared/page.js";
import { short } from "../shared/names.js";
const bez = (t) => { let u = t; for (let i = 0; i < 6; i++) { const x = 3 * u * (1 - u) ** 2 * .3 + 3 * u * u * (1 - u) * .1 + u ** 3 - t, d = .9 * (1 - u) ** 2 + 6 * u * (1 - u) * -.2 + 2.7 * u * u; u -= x / (d || 1); } return 3 * u * u * (1 - u) + u ** 3; };
const f = (v) => v.toFixed(1), mix = (a, b, e) => a + (b - a) * e;
const gem = (x, y, w, h) => `M${f(x)} ${f(y - h)}L${f(x + w)} ${f(y)}L${f(x)} ${f(y + h)}L${f(x - w)} ${f(y)}Z`;
const slim = (p) => Math.max(-.3, Math.min(-.3 + (p - 5) * .21, .35 + Math.max(0, p - 8) * .03, .9)); // no gaps in a pyramid so small that they would only be a grey texture
/** One still pyramid as paths, for the small ones. */
export function still(m, g, a, b, own) {
  const n = m.list.length, X = (i) => g.cx + (i - (n - 1) / 2) * g.p, out = { meet: `M${f(X(-.5))} ${f(g.base)}L${f(g.cx)} ${f(g.base - n * g.q)}L${f(X(n - .5))} ${f(g.base)}Z`, apart: "", a: "", b: "" };
  // so small, the pairs that meet are one pale ground, and those told apart close up into one dark shape
  m.list.forEach((x, i) => { for (let j = i + 1; j < n; j++) { const y = m.list[j], on = (own ? own.has(x.id) !== own.has(y.id) || (own.has(x.id) && x.id !== b && y.id !== b) : x.id === a || y.id === a) ? "a" : x.id === b || y.id === b ? "b" : ""; if (m.sure[i][j]) out[on || "apart"] += gem(X((i + j) / 2), g.base - (j - i) * g.q, Math.max(3, g.p / 2 + .3), Math.max(2.2, g.q + .3)); } });
  return Object.entries(out).filter(([, d]) => d).map(([c, d]) => s("path", { class: `c-${c}`, d }));
}
export function crossing(node, xa, xb, x, y, w, h, ap) { // left half in the color of the hospital on the left
  const l = xa <= xb ? "a" : "b", r = l === "a" ? "b" : "a"; node.replaceChildren(s("path", { class: "x-back", d: gem(x, y, w + 3, h + 3) }), s("path", { class: `${ap ? "fill" : "line"}-${l}`, d: `M${f(x)} ${f(y - h)}L${f(x - w)} ${f(y)}L${f(x)} ${f(y + h)}${ap ? "Z" : ""}` }), s("path", { class: `${ap ? "fill" : "line"}-${r}`, d: `M${f(x)} ${f(y - h)}L${f(x + w)} ${f(y)}L${f(x)} ${f(y + h)}${ap ? "Z" : ""}` }));
}
export function pyramid(svg) {
  const lay = Object.fromEntries(["band", "old", "new", "peek", "legs", "cross", "bars", "names"].map((k) => [k, svg.appendChild(s("g", { class: `y-${k}` }))]));
  let now = null, raf = 0; const nodes = new Map();
  const X = (st, slot) => st.g.cx + (slot - (st.n - 1) / 2) * st.g.p;
  // with a system in the first place its pairs with others are blue; the pairs inside it, and those with the second hospital, get marks of their own
  const own2 = (st, x, y) => st.own.has(x) !== st.own.has(y) || (st.own.has(x) && x !== st.b && y !== st.b);
  const cells = (st) => { const out = new Map(), L = st.m.list; L.forEach((x, i) => { for (let j = i + 1; j < L.length; j++) { const on = (st.own ? own2(st, x.id, L[j].id) : x.id === st.a || L[j].id === st.a) ? "a" : x.id === st.b || L[j].id === st.b ? "b" : "", ap = st.m.sure[i][j], c = ap ? on || "apart" : "meet"; if (!out.has(c)) out.set(c, []); out.get(c).push([x.id, L[j].id]); } }); return out; };
  function paint(st, e) {
    const { g } = st, k = slim(g.p), w = g.p / 2 - k, h = g.q - k * 2 * g.q / g.p, at = (id) => st.at.get(id);
    const body = (sets) => [...sets].map(([c, list]) => { let d = ""; for (const [x, y] of list) { const u = at(x), v = at(y); if (!u || !v) continue; const o = Math.abs(u.x - v.x); if (o < .4) continue; d += gem(X(st, (u.x + v.x) / 2), g.base - o * g.q, w, h); } return s("path", { class: `c-${c}`, d }); });
    lay.new.replaceChildren(...body(st.now)); lay.new.style.opacity = e < 1 && st.was ? Math.min(1, e * 1.5) : 1; lay.old.replaceChildren(...(e < 1 && st.was ? body(st.was) : [])); lay.old.style.opacity = e < 1 ? 1 - Math.max(0, e - .4) / .6 : 0;
    const a = at(st.a), b = at(st.b), ga = a && !a.out, gb = b && !b.out, z = st.full, foot = g.base + 2, y0 = g.y0, y = (v) => y0 + g.h * (1 - Math.min(1.04, v)); lay.legs.replaceChildren(); lay.cross.replaceChildren(); lay.band.replaceChildren();
    const reach = st.n * g.p / 2 + g.p * .3, bl = Math.max(g.left, g.cx - reach), br = Math.min(g.right, g.cx + reach);
    if (ga && z > .01) lay.band.append(s("rect", { x: f(bl), width: f(Math.max(0, br - bl)), y: f(y(a.hi)), height: f(Math.max(1, y(a.lo) - y(a.hi))), class: "band", opacity: z }));
    if (ga && gb) { const xa = X(st, a.x), xb = X(st, b.x), xc = (xa + xb) / 2, yc = g.base - Math.abs(a.x - b.x) * g.q, r = Math.max(1.3, g.min / (g.p / 2)); lay.legs.append(s("path", { class: "leg-a", d: `M${f(xa)} ${f(foot)}L${f(xc)} ${f(yc)}` }), s("path", { class: "leg-b", d: `M${f(xb)} ${f(foot)}L${f(xc)} ${f(yc)}` })); crossing(lay.cross, xa, xb, xc, yc, g.p / 2 * r, Math.min(g.q * r, g.p / 2 * r * 1.1), st.ap); st.xy = [xc, yc]; } else st.xy = null;
    if (st.own && z > .4) { const L = [...st.at].filter(([id, u]) => !u.out && (st.own.has(id) || id === st.b)).sort((p, q) => p[1].x - q[1].x), r = Math.max(1, g.min * .8 / (g.p / 2)), cw = g.p / 2 * r, chh = Math.min(g.q * r, cw * 1.1), hold = s("g", { opacity: st.sysIn ? e : 1 });
      L.forEach(([p, u], i) => { for (const [q, w2] of L.slice(i + 1)) { const n = s("g"), on = p === st.b || q === st.b, xa = X(st, u.x), xb = X(st, w2.x), full = st.m.sure[st.m.at.get(p)][st.m.at.get(q)]; crossing(n, on ? (p === st.b ? xb : xa) : xa, on ? (p === st.b ? xa : xb) : xb, (xa + xb) / 2, g.base - Math.abs(u.x - w2.x) * g.q, cw, chh, full); if (!on) for (const c of n.children) c.setAttribute("class", c.getAttribute("class").replace(/^(fill|line)-b/, "$1-a")); hold.append(n); } }); lay.cross.append(hold);
      for (const [id, u] of L) if (id !== st.b) { const x = X(st, u.x), z2 = Math.max(3.5, Math.min(6, g.p * .3)); lay.legs.append(s("rect", { class: "foot-a", x: f(x - z2), y: f(g.base + 14 - z2), width: f(2 * z2), height: f(2 * z2), opacity: z }), s("path", { class: "drop-a", opacity: z, d: `M${f(x)} ${f(foot + 20)}V${f(y(u.hi))}` })); } }
    if (z > .01) for (const [id, on] of [[st.a, "a"], [st.b, "b"]]) { const u = at(id); if (u && !u.out) lay.legs.append(s("path", { class: `drop-${on}`, opacity: z, d: `M${f(X(st, u.x))} ${f(foot + 24)}V${f(y(u.hi))}` })); }
    lay.bars.style.opacity = lay.names.style.opacity = z; lay.bars.style.display = lay.names.style.display = z > .01 ? "" : "none";
    for (const [id, u] of st.at) { let q = nodes.get(id); if (!q) { q = { l: s("path"), c: s("circle"), t: s("text", {}, short(id)) }; lay.bars.append(q.l, q.c); lay.names.append(q.t); nodes.set(id, q); }
      const x = X(st, u.x), on = id === st.b ? "b" : id === st.a || st.own?.has(id) ? "a" : u.ap ? "ap" : "", o = u.o, cut = u.hi > 1.0001, wide = Math.max(2, Math.min(on === "a" || on === "b" ? 9 : 6, g.p * (on === "a" || on === "b" ? .5 : .3)));
      q.l.setAttribute("d", `M${f(x)} ${f(y(u.lo) + .5)}V${f(cut ? y0 : y(u.hi))}${cut ? `m-4 5l4 -7l4 7` : ""}`); q.l.setAttribute("class", `bar ${on}`); q.l.style.strokeWidth = wide; q.c.setAttribute("cx", f(x)); q.c.setAttribute("cy", f(y(u.v))); q.c.setAttribute("r", f(Math.min(4.5, Math.max(2.2, g.p * .16 + (on === "a" || on === "b" ? 1 : 0))))); q.c.setAttribute("class", `dot ${on}`); q.l.style.opacity = q.c.style.opacity = o;
      q.t.style.display = st.g.names && o > .5 ? "" : "none"; q.t.setAttribute("transform", `translate(${f(x + 4.5)} ${f(y0 + g.h + 14)}) rotate(-90)`); q.t.setAttribute("class", `nm ${on === "ap" ? "" : on} ${id === st.point ? "pt" : ""}`); }
  }
  return {
    X: (slot) => X(now, slot), get state() { return now; }, lay, nodes,
    /** to: { m, a, b, g, full, top, names }. Everything that is in both the old and the new travels; what is new comes in where it belongs. */
    go(to, ms, landed) {
      cancelAnimationFrame(raf); const old = now, L = to.m.list, A = to.m.by.get(to.a), next = new Map(L.map((r, i) => [r.id, { x: i, v: r.v / to.top, lo: r.lo / to.top, hi: r.hi / to.top, o: 1, ap: !!A && r.id !== to.a && (r.lo > A.hi || A.lo > r.hi) }])), P = to.m.by.get(to.b);
      const start = new Map(), end = new Map(); for (const [id, u] of next) { const w = ms && old?.at.get(id); start.set(id, w && !w.out ? { ...w } : { ...u, o: ms ? 0 : 1 }); end.set(id, u); } if (ms && old) for (const [id, w] of old.at) if (!next.has(id) && !w.out) { start.set(id, { ...w }); end.set(id, { ...w, o: 0, out: true }); }
      const st = { m: to.m, a: to.a, b: to.b, own: to.own ?? null, sysIn: !!to.own && old?.own !== to.own, point: null, ap: !!A && !!P && to.m.sure[Math.min(to.m.at.get(to.a), to.m.at.get(to.b))][Math.max(to.m.at.get(to.a), to.m.at.get(to.b))], at: new Map() }; st.now = cells(st); st.was = ms && old ? old.now : null;
      // the two legs travel from where the last pair stood
      const legs = ms && old && old.m === to.m && !to.own && !old.own ? [[to.a, old.a], [to.b, old.b]] : []; const g0 = ms && old ? old.g : to.g, n0 = ms && old ? old.n : L.length, z0 = ms && old ? old.full : to.full, t0 = performance.now(); nodes.forEach((q, id) => { if (!end.has(id)) { q.l.remove(); q.c.remove(); q.t.remove(); nodes.delete(id); } });
      const step = (t) => { const p = ms ? Math.min(1, Math.max(0, (t - t0) / ms)) : 1, e = p === 1 ? 1 : bez(p); st.g = {}; for (const k in to.g) st.g[k] = typeof to.g[k] === "number" ? mix(g0[k] ?? to.g[k], to.g[k], e) : to.g[k]; st.n = mix(n0, L.length, e); st.full = mix(z0, to.full, e);
        for (const [id, u] of end) { const w = start.get(id); st.at.set(id, { ...u, x: mix(w.x, u.x, e), v: mix(w.v, u.v, e), lo: mix(w.lo, u.lo, e), hi: mix(w.hi, u.hi, e), o: mix(w.o, u.o, u.out ? Math.min(1, e * 2) : e), out: u.out }); }
        now = st; paint(st, e); if (p < 1 && legs.length) slide(st, legs, old, e); if (p < 1) raf = requestAnimationFrame(step); else { for (const [id, u] of end) if (u.out) { st.at.delete(id); const q = nodes.get(id); q?.l.remove(); q?.c.remove(); q?.t.remove(); nodes.delete(id); } st.was = null; landed?.(); } };
      if (ms) { step(t0); } else step(t0);
      function slide(st, legs, old, e) { const [[a, a0], [b, b0]] = legs, sa = to.m.at.get(a), sb = to.m.at.get(b), pa = to.m.at.get(a0) ?? sa, pb = to.m.at.get(b0) ?? sb; if (sa === undefined || sb === undefined) return; const g = st.g, u = mix(pa, sa, e), v = mix(pb, sb, e), xa = X(st, u), xb = X(st, v), xc = (xa + xb) / 2, yc = g.base - Math.abs(u - v) * g.q, r = Math.max(1.3, g.min / (g.p / 2)); lay.legs.replaceChildren(s("path", { class: "leg-a", d: `M${f(xa)} ${f(g.base + 2)}L${f(xc)} ${f(yc)}` }), s("path", { class: "leg-b", d: `M${f(xb)} ${f(g.base + 2)}L${f(xc)} ${f(yc)}` })); crossing(lay.cross, xa, xb, xc, yc, g.p / 2 * r, Math.min(g.q * r, g.p / 2 * r * 1.1), st.ap); }
    },
    /** What is under the pointer, for a mouse: its two lines and its two names. */
    peek(pair) { lay.peek.replaceChildren(); if (!now) return; for (const q of nodes.values()) { q.l.classList.remove("pt"); q.t.classList.remove("pt"); } if (!pair) return; const L = now.m.list, [i, j] = pair, g = now.g; for (const n of [i, j]) { const q = nodes.get(L[n]?.id); q?.l.classList.add("pt"); q?.t.classList.add("pt"); } if (i === j) return; const x = X(now, (i + j) / 2), y = g.base - (j - i) * g.q; lay.peek.append(s("path", { class: "leg-p", d: `M${f(X(now, i))} ${f(g.base + 2)}L${f(x)} ${f(y)}L${f(X(now, j))} ${f(g.base + 2)}` }), s("path", { class: "x-back", d: gem(x, y, g.p / 2 + 4, g.q + 3) }), s("path", { class: now.m.sure[i][j] ? "c-apart" : "gem-p", d: gem(x, y, g.p / 2, g.q) })); },
    /** The pair, or the hospital, nearest to a point. */
    near(x, y) { const g = now.g, n = now.m.list.length, slot = (x - g.cx) / g.p + (n - 1) / 2, c = (v) => Math.max(0, Math.min(n - 1, Math.round(v))); if (y > g.base) return Math.abs(slot - c(slot)) < 1.2 ? [c(slot), c(slot)] : null; const d = (g.base - y) / g.q, i = Math.round(slot - d / 2), j = Math.round(slot + d / 2); if (i < -1 || j > n || (d > n + 1)) return null; const a = c(i), b = c(j); return a === b ? (b < n - 1 ? [a, b + 1] : [a - 1, b]) : [a, b]; },
  };
}
