import { h, s } from "../shared/page.js";

/* Each drug is a vial. Its width is what Medicare spent; its height says nothing. Its paper label has one line for each condition on the FDA label.
   On a phone the vials lie on their sides and width becomes height. u runs along the bench, v across it, from the caps to the base. */

const pen = document.createElement("canvas").getContext("2d");
export const wide = (t, size = 13, w = 400) => { pen.font = `${w} ${size}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), mix = (a, b, t) => a + (b - a) * t, n1 = (v) => v.toFixed(2);
const calm = matchMedia("(prefers-reduced-motion: reduce)");

const LEAD = 16, thin = (v, w) => w < (v.sole ? 7.5 : 18); /* a thin vial is a plain silhouette: its lines could not be told from its neighbor's */

export function createBench(host, { onpoint, onpress, nameOf, money }) {
  const svg = s("svg", { role: "group", "aria-label": "Drugs, from those only on one side to those on the other" }), defs = s("defs", {}, s("pattern", { id: "mesh", width: 6, height: 6, patternUnits: "userSpaceOnUse" }, s("path", { d: "M0 0H6M0 0V6", class: "mesh" })));
  const shelf = s("path", { class: "shelf" }), layer = s("g"), span = s("path", { class: "span" }), both = h("div", { class: "both" });
  svg.append(defs, shelf, layer, span); host.append(svg, both);
  const vials = new Map(); let L = null, raf = 0, hot = null, chosen = null, order = [], bracket = null;

  function make(r) {
    const back = s("path", { class: "back" }), lead = s("path", { class: "lead" }), cap = s("path", { class: "cap" }), glass = s("path", { class: "glass" }), fill = s("path", { class: "fill" }), paper = s("path", { class: "paper" }), print = s("g", { class: "print" }), ba = s("path", { class: "bar a" }), bb = s("path", { class: "bar b" }), name = s("text", { class: "vname" });
    const g = s("g", { class: "vial", role: "button", tabindex: "-1", "data-id": r.d.id }, ba, bb, s("g", { class: "body" }, back, fill, paper, print, glass), cap, lead, name);
    g.onfocus = () => { if (g.matches(":focus-visible")) onpoint(r.d.id); }; g.onblur = () => onpoint(null);
    const v = { id: r.d.id, d: r.d, g, back, lead, cap, glass, fill, paper, print, ba, bb, name, now: null, sign: "" }; vials.set(r.d.id, v); layer.append(g); return v;
  }
  const P = (u, v) => (L.phone ? `${n1(v)} ${n1(u)}` : `${n1(u)} ${n1(v)}`);
  const box = (u, w, v0, v1) => `M${P(u, v0)}L${P(u + w, v0)}L${P(u + w, v1)}L${P(u, v1)}Z`;

  /* One vial between u and u + w: cap, neck, shoulders, straight glass. Shoulders keep one curve, so a wide vial becomes a jar and not a tent. */
  function shape(v, u, w) {
    const { top, base, neck, sh } = L, i = Math.min(1.25, w * .12), x0 = u + i, x1 = u + w - i, ww = x1 - x0, inset = Math.min(ww * .2, L.phone ? 20 : 34), a = x0 + inset, b = x1 - inset, foot = Math.min(5, ww * .2), lip = Math.min(3, ww * .06);
    if (v.d.labeled) {
      const out = `M${P(x0, base - foot)}L${P(x0, sh)}C${P(x0, mix(sh, neck, .62))} ${P(a, mix(sh, neck, .5))} ${P(a, neck)}L${P(b, neck)}C${P(b, mix(sh, neck, .5))} ${P(x1, mix(sh, neck, .62))} ${P(x1, sh)}L${P(x1, base - foot)}Q${P(x1, base)} ${P(x1 - foot, base)}L${P(x0 + foot, base)}Q${P(x0, base)} ${P(x0, base - foot)}Z`;
      v.glass.setAttribute("d", out); v.back.setAttribute("d", out); const f = sh - 3; v.fill.setAttribute("d", `M${P(x0, f)}L${P(x1, f)}L${P(x1, base - foot)}Q${P(x1, base)} ${P(x1 - foot, base)}L${P(x0 + foot, base)}Q${P(x0, base)} ${P(x0, base - foot)}Z`);
      v.cap.setAttribute("d", box(a - lip, b - a + lip * 2, top, neck - 5) + box(a, b - a, neck - 4, neck)); const pi = Math.min(L.phone ? 2.5 : 6, ww * .12); v.paper.setAttribute("d", thin(v, w) ? "" : box(x0 + pi, ww - pi * 2, L.paper0, L.paper1));
    } else { const flat = box(x0, ww, sh, base); v.glass.setAttribute("d", flat); v.back.setAttribute("d", flat); v.fill.setAttribute("d", flat); v.cap.setAttribute("d", ""); v.paper.setAttribute("d", ""); }
    const sc = v.printed || !v.half ? 1 : Math.max(.001, w / (v.half * 2)); v.print.setAttribute("transform", L.phone ? `translate(0 ${n1(u + w / 2 - v.half * sc)}) scale(1 ${sc.toFixed(4)})` : `translate(${n1(u + w / 2 - v.half * sc)} 0) scale(${sc.toFixed(4)} 1)`);
    v.ba.setAttribute("d", v.a ? box(u - .2, w + .4, L.barA, L.barA + L.bar) : ""); v.bb.setAttribute("d", v.b ? box(u - .2, w + .4, L.barB, L.barB + L.bar) : "");
    if (!L.phone) hang(v, u + w / 2, v.now?.dx ?? 0);
  }

  /* A name hangs under its vial, or beside that place with a line to it. */
  function hang(v, c, dx) { v.name.setAttribute("transform", `translate(${n1(c + dx)} ${L.base + LEAD + 17})`); v.lead.setAttribute("d", Math.abs(dx) > Math.max(5, v.w / 2 - 4) ? `M${n1(c)} ${L.base + 3}L${n1(c + dx)} ${L.base + LEAD + 2}` : ""); }

  /* What is printed: the conditions by name where the vial is wide enough to hold them, otherwise one line each. */
  function label(v, r, w, tone) {
    const names = r.d.on.map(nameOf), phone = L.phone, n = names.length, roomU = w - (phone ? 14 : 40), roomV = L.paper1 - L.paper0; let fit = null;
    if (!r.d.labeled) { v.sign = ""; v.print.replaceChildren(); v.half = w / 2; if (phone) nameAcross(v, r, w); return; }
    for (const [size, line] of phone ? [[13, 17], [12, 14], [12, 13]] : [[16, 23], [13, 18], [13, 16], [13, 15], [12, 14.5]]) for (const cols of phone ? [1] : [1, 2, 3]) {
      if (fit) break; const head = size === 16 ? 36 : phone ? 18 : 26, rows = Math.ceil(n / cols), most = Math.max(...names.map((t) => wide(t, size, 600))) + 13, W = phone ? roomV - 20 : roomU, H = phone ? roomU : roomV - 14;
      if (cols * most + (cols - 1) * 22 <= W && head + rows * line <= H && wide(`${r.d.name} ${money(r.d.usd)}`, size === 16 ? 22 : phone ? 13 : 16, 600) + 8 <= W) fit = { size, line, cols, head, rows, most };
    }
    const sign = `${fit ? [fit.size, fit.cols, fit.line] : "lines"}|${Math.round(w)}|${phone}|${L.paper0}|${L.paper1}`; v.half = w / 2;
    if (sign !== v.sign) {
      const first = !v.sign; v.sign = sign; const out = [];
      if (fit) {
        const { size, line, cols, head, rows, most } = fit, hs = size === 16 ? 22 : phone ? 13 : 16, x0 = phone ? L.paper0 + 12 : 20, tall = head + rows * line, y0 = phone ? (w - tall) / 2 : L.paper0 + (tall + 22 <= roomV ? 13 : 7), step = cols > 1 ? Math.max(most + 22, (roomU - most) / (cols - 1) * .62) : 0;
        out.push(s("text", { class: "head", x: x0, y: y0 + hs * .95, "font-size": hs }, r.d.name, s("tspan", { class: "amt", dx: hs * .4 }, `${money(r.d.usd)}${wide(`${r.d.name} ${money(r.d.usd)} for any use`, hs, 600) + 8 <= (phone ? roomV - 20 : roomU) ? " for any use" : ""}`)));
        names.forEach((t, i) => { const x = x0 + Math.floor(i / rows) * step, y = y0 + head + (i % rows) * line; out.push(s("g", { class: "ln", "data-on": r.d.on[i] }, s("path", { class: "tick", d: `M${x} ${y + line / 2 - 1}h7` }), s("text", { x: x + 12, y: y + line / 2 + size * .33, "font-size": size }, t))); });
      } else if (!thin(v, w)) {
        const pitch = phone ? 7.5 : L.pitch, t = Math.max(2.5, w * .2), z = Math.max(2, w - t * 2);
        r.d.on.forEach((k, i) => { const at = L.paper0 + (phone ? 10 : 14) + i * pitch; out.push(s("g", { class: "ln", "data-on": k }, s("path", { class: "tick", d: phone ? `M${at} ${t}v${z}` : `M${t} ${at}h${z}` }))); });
      }
      v.print.replaceChildren(...out); const mode = fit ? `${fit.size}|${fit.cols}` : "lines"; if (!first && !calm.matches && mode !== v.mode) v.print.animate([{ opacity: 0 }, { opacity: 0, offset: .45 }, { opacity: 1 }], { duration: 640 }); v.mode = mode;
    }
    v.printed = !!fit; if (phone) nameAcross(v, r, w);
    for (const el of v.print.querySelectorAll(".ln")) el.setAttribute("class", `ln ${tone(el.dataset.on)}`);
  }
  function nameAcross(v, r, w) { const t = `${r.d.name} ${money(r.d.usd)}`, on = !v.printed && w >= 19 && r.d.labeled || (!r.d.labeled && w >= 15), x = r.d.labeled ? L.paper0 + 10 + r.d.on.length * 7.5 + 6 : L.sh + 10, fits = on && wide(t) + x <= L.base - 6; v.name.textContent = ""; v.print.querySelectorAll(".across").forEach((k) => k.remove()); if (fits) v.print.append(...(r.d.labeled ? [] : [s("rect", { class: "plate across", x: x - 5, y: w / 2 - 8, width: wide(t) + 10, height: 16 })]), s("text", { class: "across", x, y: w / 2 + 4.5 }, t)); }

  /** view: { rows, both, total }, tone(condition) gives the class of a printed line. */
  function set(view, { tone, W, H, phone, still, bothWords }) {
    cancelAnimationFrame(raf); const bar = phone ? 9 : 12;
    L = phone ? { phone, bar, barA: 0, top: 17, neck: 32, sh: 48, paper0: 58, base: W - 17, barB: W - bar } : { phone, bar, barA: 0, barB: 16, top: 66, neck: 86, sh: 116, paper0: 132, base: 66 + H };
    L.paper1 = L.base - (phone ? 8 : 14); L.pitch = Math.min(17, (L.paper1 - L.paper0 - 22) / Math.max(...view.rows.map((r) => r.d.on.length), 1)); const long = phone ? H : W, split = view.both.length ? 0 : phone ? 34 : 64, k = (long - split) / view.total, low = phone ? H : L.base + LEAD + 38;
    svg.setAttribute("width", W); svg.setAttribute("height", low); svg.setAttribute("viewBox", `0 0 ${W} ${low}`); host.style.height = `${low}px`;
    let u = 0, was = null; const here = new Set(); order = [];
    for (const r of view.rows) {
      if (split && was !== null && r.zone !== was) u += split; was = r.zone;
      const w = r.d.usd * k, v = vials.get(r.d.id) ?? make(r); here.add(v.id); order.push(v.id); v.a = r.a; v.b = r.b; v.gone = false; v.sole = r.zone === 0 && r.sa || r.zone === 2 && r.sb; v.u = u; v.w = w;
      v.g.setAttribute("class", `vial z${r.zone}${r.d.labeled ? "" : " skin"}${(r.zone === 0 && r.sa) || (r.zone === 2 && r.sb) ? " sole" : ""}`); v.ba.setAttribute("class", `bar a ${!r.d.labeled ? "none" : r.sa ? "full" : "part"}`); v.bb.setAttribute("class", `bar b ${!r.d.labeled ? "none" : r.sb ? "full" : "part"}`);
      v.printed = false; label(v, r, w, tone); v.short = !phone && !v.printed; v.name.replaceChildren(...(phone ? [] : [s("tspan", { x: 0 }, r.d.short), s("tspan", { x: 0, dy: 15, class: "amt" }, money(r.d.usd))]));
      v.fresh = !v.now; v.was = !v.fresh && !v.name.classList.contains("off"); v.from = v.now ?? { u: u + w / 2, w: 0, lift: 0, op: 0, dx: 0 }; v.to = { u, w, lift: 0, op: 1, dx: 0 }; layer.append(v.g); u += w;
    }
    for (const v of vials.values()) if (!here.has(v.id)) { v.fresh = !v.now; v.from = v.now ?? { u: v.u, w: v.w, lift: 0, op: 1, dx: 0 }; v.to = { ...v.from, lift: 26, op: 0 }; v.gone = true; v.a = v.b = false; v.name.classList.add("off"); v.lead.classList.add("off"); v.g.tabIndex = -1; v.g.setAttribute("aria-hidden", "true"); layer.prepend(v.g); } else v.g.removeAttribute("aria-hidden");
    layNames(); names(); const mid = view.rows.filter((r) => r.zone === 1), s0 = mid.length ? vials.get(mid[0].d.id).u : null, s1 = mid.length ? vials.get(mid.at(-1).d.id).u + vials.get(mid.at(-1).d.id).w : null, gapAt = split ? view.rows.filter((r) => r.zone === 0).reduce((t, r) => t + r.d.usd * k, 0) + split / 2 : 0;
    shelf.setAttribute("d", phone ? "" : `M0 ${L.base + .5}H${W}`);
    both.hidden = phone; both.replaceChildren(...(phone ? [] : [bothWords].flat())); const bw = both.offsetWidth;
    /* The bracket travels from where it stood to where it goes, with its words on it. */
    const old = L.phone || !bracket ? null : bracket, goal = { s0, s1, at: gapAt }; if (!mid.length || !old || old.s0 === null) bracket = goal;
    const brace = (t) => {
      if (phone) return span.setAttribute("d", ""); const move = old && old.s0 !== null && s0 !== null; if (move) bracket = { s0: mix(old.s0, s0, t), s1: mix(old.s1, s1, t) }; else both.style.opacity = span.style.opacity = t < 1 ? Math.max(0, t * 3 - 2) : ""; const { s0: p, s1: q } = bracket;
      if (p === null) { both.style.transform = `translate(${Math.max(0, Math.min(W - bw, gapAt - bw / 2))}px, 34px)`; return span.setAttribute("d", ""); }
      const tight = q - p < bw + 40, bx = tight ? (q + 12 + bw <= W ? q + 12 : p - 12 - bw) : (p + q - bw) / 2, y = 47, l = bx - 8, r = bx + bw + 8, x0 = n1(p + 1), x1 = n1(q - 1); both.style.transform = `translate(${n1(bx)}px, 34px)`;
      span.setAttribute("d", tight ? `M${x0} ${y - 6}v12M${x0} ${y}H${x1}M${x1} ${y - 6}v12` : `M${x0} ${y - 6}v12M${x0} ${y}H${n1(l)}M${x1} ${y - 6}v12M${n1(r)} ${y}H${x1}`);
    };
    const end = () => { for (const [id, v] of vials) if (v.gone) { v.g.remove(); vials.delete(id); } else v.now = v.to; };
    const put = (t) => {
      brace(t);
      for (const v of vials.values()) {
        const a = v.from, b = v.to; v.now = { u: mix(a.u, b.u, t), w: mix(a.w, b.w, t), lift: mix(a.lift, b.lift, t), dx: mix(a.dx, b.dx, t), op: v.gone ? Math.max(0, 1 - t * 4) * a.op : mix(a.op, b.op, Math.min(1, t * 1.6)) };
        shape(v, v.now.u, Math.max(.01, v.now.w)); v.name.style.opacity = v.lead.style.opacity = t === 1 ? "" : t < .5 ? (v.was ? Math.max(0, 1 - t * 4) : 0) : Math.max(0, t * 4 - 3); v.g.style.opacity = v.now.op === 1 ? "" : v.now.op;
        v.g.style.transform = v.now.lift ? (phone ? `translateX(${v.now.lift}px)` : `translateY(${v.now.lift}px)`) : "";
      }
    };
    if (still || calm.matches) { put(1); end(); svg.dataset.at = "rest"; } else { svg.dataset.at = "moving"; const t0 = performance.now(), go = (t) => { const p = Math.min(1, Math.max(0, (t - t0) / 620)); put(ease(p)); if (p < 1) raf = requestAnimationFrame(go); else { end(); svg.dataset.at = "rest"; } }; put(0); raf = requestAnimationFrame(go); }
    const stop = order.includes(document.activeElement?.dataset?.id) ? document.activeElement.dataset.id : order[0]; for (const id of order) vials.get(id).g.tabIndex = id === stop ? 0 : -1;
    return { px: k };
  }

  /* Names stand under the vials, moved aside where a neighbor needs the room. When few drugs are labeled for nothing else, each of those is named; the rest are named from the widest down.
     The one pointed at is always named, and what it covers makes way. */
  const size = (v) => Math.max(wide(v.d.short, 13, 600), wide(money(v.d.usd))) + 12;
  function spread(vs, W) { // the least movement that keeps them apart and in order
    const off = [], y = []; vs.forEach((v, i) => off.push(i ? off[i - 1] + (size(vs[i - 1]) + size(v)) / 2 : 0));
    const lo = size(vs[0]) / 2 - 5, hi = W - size(vs.at(-1)) / 2 + 5 - off.at(-1); if (hi < lo) return null; const runs = [];
    vs.forEach((v, i) => { let r = { t: v.u + v.w / 2 - off[i], n: 1 }; while (runs.length && runs.at(-1).t / runs.at(-1).n > r.t / r.n) { const p = runs.pop(); r = { t: p.t + r.t, n: p.n + r.n }; } runs.push(r); });
    for (const r of runs) for (let i = 0; i < r.n; i++) y.push(Math.max(lo, Math.min(hi, r.t / r.n))); return y.map((p, i) => p + off[i] - vs[i].u - vs[i].w / 2);
  }
  let named = new Map();
  function layNames() {
    named = new Map(); if (L.phone) return; const W = svg.width.baseVal.value, all = order.map((id) => vals(id)).filter((v) => v.short), sole = all.filter((v) => v.g.classList.contains("sole")), few = sole.length <= 6 ? sole : []; let kept = [];
    const far = (v) => (few.includes(v) ? 210 : Math.max(44, v.w / 2 - 6));
    for (const v of [...few, ...all.filter((v) => !few.includes(v)).sort((a, b) => b.w - a.w)]) { if (v.w < 5 && !few.includes(v)) continue; const next = [...kept, v].sort((a, b) => a.u - b.u), dx = spread(next, W); if (dx && dx.every((d, i) => Math.abs(d) <= far(next[i]))) { kept = next; named = new Map(next.map((x, i) => [x.id, dx[i]])); } }
  }
  const vals = (id) => vials.get(id);
  function names() {
    if (L.phone) return; const W = svg.width.baseVal.value, keep = [hot, chosen].map((id) => vials.get(id)).filter((v, i, a) => v && v.short && !v.gone && !named.has(v.id) && a.indexOf(v) === i), at = keep.map((v) => { const n = size(v) / 2, c = v.u + v.w / 2, x = Math.max(n - 5, Math.min(W - n + 5, c)); return [x - n, x + n, x - c]; });
    if (at.length > 1 && at[0][0] < at[1][1] && at[0][1] > at[1][0]) { keep.pop(); at.pop(); }
    for (const id of order) { const v = vials.get(id), k = keep.indexOf(v), dx = k >= 0 ? at[k][2] : named.get(id), n = size(v) / 2, x = v.u + v.w / 2 + dx, on = k >= 0 || dx !== undefined && !at.some(([p, q]) => x - n < q && x + n > p); v.name.classList.toggle("off", !on); v.lead.classList.toggle("off", !on); v.to.dx = dx ?? 0; if (v.now === v.to) hang(v, v.u + v.w / 2, v.to.dx); }
  }
  const mark = () => { for (const [id, v] of vials) { v.g.classList.toggle("is-hot", id === hot); v.g.classList.toggle("is-chosen", id === chosen); } svg.classList.toggle("has-hot", !!hot); names(); };
  const near = (e) => { const on = e.target.closest?.(".vname"); if (on) return on.parentNode.dataset.id; const b = svg.getBoundingClientRect(), p = L.phone ? e.clientY - b.top : e.clientX - b.left; let best = null, far = 1e9; for (const id of order) { const v = vials.get(id), d = Math.max(v.u - p, p - v.u - v.w, 0) + Math.abs(p - v.u - v.w / 2) / 1e5; if (d < far) { far = d; best = id; } } return far < 14 ? best : null; };
  svg.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") onpoint(near(e)); }); svg.addEventListener("pointerleave", () => onpoint(null));
  svg.addEventListener("click", (e) => { const id = near(e); if (id) onpress(id); });
  svg.addEventListener("keydown", (e) => { const id = e.target.dataset?.id, i = order.indexOf(id); if (i < 0) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return onpress(id); } const j = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: order.length - 1 }[e.key]; if (j === undefined) return; e.preventDefault(); const to = vials.get(order[Math.max(0, Math.min(order.length - 1, j))]); for (const o of order) vials.get(o).g.tabIndex = o === to.id ? 0 : -1; to.g.focus(); });
  return { set, svg, point(id) { if (id === hot) return; hot = id; if (L) mark(); }, choose(id) { chosen = id; if (L) mark(); }, printed: (id) => !!vials.get(id)?.printed,
    named(id) {
      const v = vials.get(id);
      return !!v && (v.printed || (L.phone ? !!v.print.querySelector(".across") : !v.name.classList.contains("off")));
    }, where: (id) => { const v = vials.get(id); return v && !v.gone ? v.g.querySelector(".glass") : null; }, name: (id, text) => vials.get(id)?.g.setAttribute("aria-label", text), order: () => order };
}
