/* The canvas: beads and shells that travel from one arrangement to the next. */
const still = matchMedia("(prefers-reduced-motion: reduce)"), MOVE = 620;
const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), mix = (a, b, t) => a + (b - a) * t;
export function scene(canvas) {
  const ctx = canvas.getContext("2d"); let ink = {}, now = { beads: new Map(), shells: new Map(), W: 0, H: 0 }, from = null, start = 0, frame = 0, lit = { on: null, at: null };
  const probe = document.createElement("i"); probe.hidden = true; document.body.append(probe);
  const rgb = (v) => { probe.style.color = `var(${v})`; const c = document.createElement("canvas").getContext("2d"); c.fillStyle = getComputedStyle(probe).color; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const colors = () => { ink = { a: rgb("--viz-1"), b: rgb("--viz-2"), same: rgb("--text"), text: rgb("--text"), paper: rgb("--paper") }; };
  colors(); matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { colors(); draw(1); }); new MutationObserver(() => { colors(); draw(1); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`, blend = (a, b, t) => a.map((x, i) => mix(x, b[i], t));

  function shell(s, t) {
    const o = s.was ?? s, m = (k) => mix(o[k], s[k], t), a = mix(s.was ? 1 : 0, 1, t) * (s.gone ? 1 - t : 1); if (a <= 0.01) return;
    const x = m("x"), y = m("y"), r = m("r"), L = m("L"), R = m("R"), g = m("g"), w = m("line"); ctx.save(); ctx.translate(x, y); if (s.up) ctx.rotate(Math.PI / 2); ctx.globalAlpha = a; ctx.lineWidth = w;
    const side = (d, len) => { const rr = Math.max(0, r), rx = Math.max(0, Math.min(rr, len)); ctx.beginPath(); ctx.moveTo(d * g, -rr); ctx.lineTo(d * (g + len - rx), -rr); ctx.ellipse(d * (g + len - rx), 0, rx, rr, 0, d > 0 ? -Math.PI / 2 : -Math.PI / 2, d > 0 ? Math.PI / 2 : Math.PI / 2, d < 0); ctx.lineTo(d * g, rr); };
    side(1, R); ctx.fillStyle = css(ink.b, 0.12); ctx.fill(); ctx.setLineDash(s.dashB ? [w * 4, w * 3] : []); ctx.strokeStyle = css(ink.b, 0.9); ctx.stroke();
    side(-1, L); ctx.fillStyle = css(ink.a, 0.14); ctx.fill(); ctx.setLineDash(s.dashA ? [w * 4, w * 3] : []); ctx.strokeStyle = css(ink.a, 0.95); ctx.stroke(); ctx.setLineDash([]);
    ctx.lineWidth = w * 1.5; ctx.strokeStyle = css(ink.text); ctx.beginPath(); const tall = r; ctx.moveTo(-g, -tall); ctx.lineTo(-g, tall); if (g > 0.5) { ctx.moveTo(g, -tall); ctx.lineTo(g, tall); } ctx.stroke(); if (g > 0.5) { ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(-g, -r); ctx.lineTo(g, -r); ctx.moveTo(-g, r); ctx.lineTo(g, r); ctx.stroke(); } ctx.restore();
  }
  function bead(b, t, grow = 1) {
    const o = b.was ?? b, r = mix(b.was ? o.r : 0, b.gone ? 0 : b.r, b.gone ? Math.min(1, t * 2.2) : t) * grow; if (r < 0.15) return; const x = mix(o.x, b.x, t), y = mix(o.y, b.y, t), c = blend(ink[o.side], ink[b.side], t), f = mix(o.fill, b.fill, t), a = mix(o.show, b.show, t), w = Math.max(1, r * 0.17);
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.2, r - w / 2), 0, 7); ctx.fillStyle = f > 0.01 ? css(c, f * a) : css(ink.paper, a); ctx.fill(); ctx.lineWidth = w; ctx.strokeStyle = css(c, a); ctx.stroke();
  }
  function draw(t) {
    const d = devicePixelRatio || 1; ctx.setTransform(d, 0, 0, d, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const s of now.shells.values()) shell(s, t); for (const b of now.beads.values()) if (b.gone) bead(b, t); for (const b of now.beads.values()) if (!b.gone) bead(b, t);
    for (const k of now.marks ?? []) { ctx.globalAlpha = t; if (k.side) { ctx.fillStyle = css(ink[k.side]); ctx.beginPath(); k.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.fill(); ctx.globalAlpha = 1; continue; } ctx.strokeStyle = css(ink.text); ctx.lineWidth = 1.25; ctx.beginPath(); k.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.globalAlpha = 1; }
    if (t === 1) for (const [id, grow] of [[lit.on, 1.32], [lit.at, 1.32]]) { const b = id && now.beads.get(id); if (!b || b.gone) continue; const r = b.r * grow; ctx.beginPath(); ctx.arc(b.x, b.y, r + 3.2, 0, 7); ctx.fillStyle = css(ink.paper); ctx.fill(); bead({ ...b, was: null, show: 1 }, 1, grow); ctx.beginPath(); ctx.arc(b.x, b.y, r + 2.6, 0, 7); ctx.lineWidth = id === lit.on ? 2.6 : 1.4; ctx.strokeStyle = css(ink.text); ctx.stroke(); }
  }
  /** While things travel the canvas is as tall as both arrangements, so nothing is cut off on the way. */
  function size(W, H) { const d = devicePixelRatio || 1, w = Math.round(W * d), t = Math.round(H * d); if (canvas.width === w && canvas.height === t) return; canvas.width = w; canvas.height = t; canvas.style.width = `${W}px`; canvas.style.height = `${H}px`; }
  function tick(at) { const t = Math.min(1, (at - start) / MOVE); draw(ease(t)); if (t < 1) frame = requestAnimationFrame(tick); else settle(); }
  function settle() { frame = 0; for (const m of [now.beads, now.shells]) for (const [k, v] of m) { if (v.gone) m.delete(k); else v.was = null; } size(now.W, now.H); draw(1); canvas.dataset.beads = now.beads.size; canvas.dataset.still = "1"; }
  return {
    /** beads: [{ key, drug, x, y, r, side, fill, show }]; shells: [{ key, ... }]. A bead that is new comes out of the same drug's bead, if there is one. */
    set({ W, H, beads, shells, marks }, move = true) {
      cancelAnimationFrame(frame); size(W, move && !still.matches ? Math.max(H, now.H) : H);
      const old = now, first = !old.beads.size, by = new Map(); for (const b of old.beads.values()) if (!b.gone && !by.has(b.drug)) by.set(b.drug, b); const used = new Set(), part = (o) => { if (!o) return null; const { was, gone, ...x } = o; return x; };
      const B = new Map(); for (const b of beads) { let o = old.beads.get(b.key); if (o?.gone) o = null; o ??= by.get(b.drug); if (o) used.add(o.key); b.was = part(o) ?? (first && b.start ? { ...b, ...b.start } : null); B.set(b.key, b); }
      const S = new Map(), one = [...old.shells.values()].filter((s) => !s.gone); for (const s of shells) { const o = old.shells.get(s.key) ?? (one.length === 1 && shells.length === 1 ? one[0] : null); s.was = part(o); if (o) used.add(o); S.set(s.key, s); }
      canvas.dataset.still = "0"; if (move && !still.matches) { for (const [k, b] of old.beads) if (!b.gone && !B.has(k) && !used.has(k)) B.set(k, { ...b, was: part(b), gone: true }); for (const [k, s] of old.shells) if (!s.gone && !S.has(k) && !used.has(s)) S.set(k, { ...s, was: part(s), gone: true }); }
      now = { beads: B, shells: S, marks, W, H }; if (move && !still.matches) { start = performance.now(); draw(0); frame = requestAnimationFrame(tick); } else settle();
    },
    light(on, at) { if (lit.on === on && lit.at === at) return; lit = { on, at }; if (!frame) draw(1); },
    near(x, y, reach) { let best = null, d = reach * reach; for (const b of now.beads.values()) { if (b.gone) continue; const e = (b.x - x) ** 2 + (b.y - y) ** 2; if (e < d) { d = e; best = b; } } return best; },
    bead: (k) => now.beads.get(k), get moving() { return !!frame; },
  };
}
