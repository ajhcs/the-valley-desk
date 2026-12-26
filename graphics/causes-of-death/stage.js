// Where everything stands, and how it travels there. A column is a year; its height is its deaths; the chosen cause is its first layer, and is also set down on the lower floor.
import { s } from "../shared/page.js";
import { layers, partsOf } from "./data.js";
const pen = document.createElement("canvas").getContext("2d");
export const wide = (t, px = 13, bold = false) => { pen.font = `${bold ? 600 : 400} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };

/** The page's measures. Columns on a desk, rows on a phone. */
export function plan({ W, H, years, open, total, top, titleH = 26, askH = 72, split = false }) {
  const L = { W, phone: W < 820, col: {}, open };
  if (L.phone) {
    Object.assign(L, { M: 20, title: 22, sub: 32 + titleH, ask: 66 + titleH, askW: W - 40, big: false, w: 18 });
    L.x0 = 64; L.strip = Math.round((W - 40) * .3); L.bx = L.x0 + L.strip + 10; L.numX = W - 20; L.cityX = W - 80; L.barMax = (split ? L.cityX : L.numX) - 46 - L.bx;
    L.S = 1; let y = L.ask + askH + 62; L.heads = y - 14;
    for (const v of years) {
      L.col[v] = { y: y + 6, x: L.x0, w: L.strip * total(v) / top, h: 19, top: y };
      y += 46;
    }
    L.detail = { x: 20, y: y + 50, w: W - 40, h: 340 };
    L.noteY = L.detail.y + L.detail.h + 12;
    y = L.noteY + (split ? 54 : 6);
    L.end = y; L.keyY = y + 12; L.height = y + 170; return L;
  }
  const tall = H >= 800; H = Math.max(H, 620);
  L.M = W >= 1200 ? 112 : W >= 1000 ? 64 : 28; L.gap = W >= 1200 ? 12 : 8; L.height = H; L.big = tall && W >= 1080;
  const CW = W - 2 * L.M; L.OW = Math.round(CW * (W >= 1000 ? .385 : .38)); L.w = (CW - L.OW - 14 * L.gap) / 14;
  L.title = tall ? 48 : 26; L.sub = L.title + (tall ? 56 : 51); L.ask = L.sub + (tall ? 38 : 30); L.askW = Math.min(490, CW - L.OW - 32);
  L.low = W < 1200 ? 24 : 0; L.F = H - (tall ? 278 : 222) - L.low - (split ? 38 : 0); L.barMax = tall ? 108 : 70; L.B = L.F + 64 + L.barMax; L.keyY = H - 50 - L.low;
  const air = W >= 1200 ? 24 : 14; L.bw = (CW - 13 * air) / 14; L.step = L.bw + air; L.low1 = {}; years.forEach((v, i) => (L.low1[v] = L.M + i * L.step)); // the lower bars keep their own even steps, whichever year is open above
  const under = L.ask + (L.big ? 118 : W >= 1000 ? 98 : 88) + 26, first = Math.max(...years.slice(0, 8).map(total));
  L.S = Math.min((L.F - L.title - (tall ? 96 : 70)) / top, (L.F - under) / first);
  let x = L.M; for (const v of years) { const w = L.w; L.col[v] = { x, w, h: total(v) * L.S, y: L.F - total(v) * L.S }; x += w + L.gap; }
  L.detail = { x, w: L.OW, y: L.sub + 72, h: L.F - L.sub - 72 };
  return L;
}
/** One year's causes: layers from the floor up, the chosen cause first, each split from left to right. On a phone a closed year lies on its side. */
export function cells(L, y, count, sel, detail = false) {
  const c = detail ? L.detail : L.col[y], side = L.phone && !detail, out = {}, stack = layers(sel), all = stack.reduce((t, b) => t + b.reduce((u, k) => u + count(y, k.id).n, 0), 0) || 1; let at = 0;
  for (const b of stack) {
    const sum = b.reduce((t, k) => t + count(y, k.id).n, 0), part = sum / all; let along = 0;
    for (const k of b) { const f = sum ? count(y, k.id).n / sum : 0; out[k.id] = side ? { x: c.x + at * c.w, w: part * c.w, y: c.y + along * c.h, h: f * c.h } : { x: c.x + along * c.w, w: f * c.w, y: c.y + c.h - (at + part) * c.h, h: part * c.h }; along += f; }
    at += part;
  }
  return out;
}
export function around(boxes, id) { const p = partsOf(id).map((k) => boxes[k]), x = Math.min(...p.map((b) => b.x)), y = Math.min(...p.map((b) => b.y)); return { x, y, w: Math.max(...p.map((b) => b.x + b.w)) - x, h: Math.max(...p.map((b) => b.y + b.h)) - y }; }

/** Marks keep their identity: a mark that is asked for again travels, a new one starts where it is told to, one no longer asked for leaves. */
export function stage(svg) {
  const all = new Map(), layers = {}; let frame = 0, asked = new Set();
  for (const n of ["cells", "veils", "bars", "words"]) svg.append(layers[n] = s("g"));
  const show = (m) => {
    const { x, y, w, h, o } = m.at, e = m.el;
    if (e.tagName === "text") { e.setAttribute("x", x); e.setAttribute("y", y); } else if (e.tagName === "g") e.setAttribute("transform", `translate(${x} ${y})`);
    else { e.setAttribute("x", x); e.setAttribute("y", y); e.setAttribute("width", Math.max(0, w)); e.setAttribute("height", Math.max(0, h)); }
    e.style.opacity = o;
  };
  /** Words go before the marks move and come once they stand, so none crosses another year. A word that goes far is out of sight on the way. */
  const fade = (m, t) => (m.to.o < m.from.o ? Math.min(1, t * 5) : Math.max(0, Math.min(1, (t - .6) / .4)));
  const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  return {
    /** A tint only: the class is changed in place. */
    light(k, on) { const m = all.get(k); if (!m || m.cls.includes(" hit")) return; m.cls = `cell${on ? " at" : ""}`; m.el.setAttribute("class", m.cls); },
    say(k, text) { const m = all.get(k); if (m) m.el.textContent = text; },
    put(key, layer, to, { cls = "", text, node, from, leave, hue } = {}) {
      asked.add(key); to = { w: 0, h: 0, o: 1, ...to }; let m = all.get(key);
      if (!m) { const el = node ? s("g", {}, node()) : text !== undefined ? s("text") : s("rect"); layers[layer].append(el); m = { el, at: { ...to, ...(from ?? { o: 0 }) } }; all.set(key, m); }
      if (text !== undefined && m.el.textContent !== text) m.el.textContent = text;
      if (m.cls !== cls) m.el.setAttribute("class", m.cls = cls); if (hue !== undefined) m.el.style.setProperty("--c", `var(--g${hue})`);
      m.to = to; m.leave = leave;
    },
    run(ms) {
      cancelAnimationFrame(frame);
      for (const [k, m] of all) { if (!asked.has(k)) { m.gone = true; m.to = { ...m.at, ...(m.leave?.() ?? {}), o: 0 }; } else m.gone = false; m.from = { ...m.at }; m.far = m.el.tagName !== "rect" && Math.hypot(m.to.x - m.at.x, m.to.y - m.at.y) > 60; } asked = new Set();
      const t0 = performance.now(), step = (now) => {
        const t = ms ? Math.min(1, Math.max(0, (now - t0) / ms)) : 1, e = ease(t);
        for (const [k, m] of all) { for (const a of ["x", "y", "w", "h", "o"]) m.at[a] = m.from[a] + (m.to[a] - m.from[a]) * (a === "o" && !m.leave ? fade(m, t) : e); if (m.far && !m.gone) m.at.o = Math.min(m.at.o, Math.max(1 - t * 5, (t - .6) / .4, 0)); if (m.leave && m.gone) m.at.o = 1 - .75 * e; if (t === 1 && m.gone) { m.el.remove(); all.delete(k); } else show(m); }
        if (t < 1) frame = requestAnimationFrame(step);
      };
      step(t0);
    },
  };
}
