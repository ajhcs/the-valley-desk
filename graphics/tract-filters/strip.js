// One limit: its words, and the tracts it lets through and holds back, one square each.
import { h, s, announce } from "../shared/page.js";
import { one, meets } from "./data.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), f1 = (v) => one(v).toFixed(1);
export function strip(m, on) {
  const id = m.key, name = h("button", { type: "button", class: "k-word", id: `m-${id}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => on.onmeasure(name) }, m.name), way = h("button", { type: "button", class: "k-word", id: `w-${id}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: () => on.onway(way) });
  const said = m.unit.replace("–", "\u2060–\u2060"), unit = h("p", { class: "unit" }, said);
  const input = h("input", { type: "text", inputmode: "decimal", id: `at-${id}`, "aria-label": `Limit for ${m.name}, percent`, autocomplete: "off" });
  const pic = s("svg", { class: "pic", "aria-hidden": "true" }), top = s("svg", { class: "over-pic", "aria-hidden": "true" }), handle = h("div", { class: "handle", id: `h-${id}`, role: "slider", tabindex: "0", "aria-label": `Limit for ${m.name}`, "aria-valuemin": m.min, "aria-valuemax": m.max }, h("i"));
  const alone = h("button", { type: "button", class: "alone", id: `a-${id}`, onclick: () => on.onalone() }), box = h("div", { class: "field" }, pic, handle, top), el = h("div", { class: "row", "data-measure": id }, h("div", { class: "words" }, h("p", { class: "name" }, name, " ", way, " ", h("span", { class: "num-in" }, input, "%")), alone), box, unit);
  let lead = false, H = 62, L = null, M = null, W = 0, cells = [], held = null, marked = null;
  const X = (v) => 12 + ((W - 24) * (clamp(v, m.min, m.max) - m.min)) / (m.max - m.min), V = (x) => clamp(m.min + ((x - 12) * (m.max - m.min)) / (W - 24), m.min, m.max);
  const g = Object.fromEntries(["tk", "axis", "kept", "m1", "soft", "firm", "stem", "one", "ends", "mark"].map((k) => [k, (k === "mark" ? top : pic).appendChild(s(k === "ends" || k === "mark" || k === "one" ? "g" : "path", { class: k }))]));

  function draw() {
    W = box.clientWidth; if (!W) return; H = on.tall(); el.style.setProperty("--h", `${H}px`); for (const p of [pic, top]) { p.setAttribute("width", W); p.setAttribute("height", H + 40); } const mine = M.tracts.filter((t) => t.kind !== "none" && t.misses.every((k) => k === id)), bins = Math.floor((W - 24) / 7), bw = (W - 24) / bins, by = Array.from({ length: bins }, () => []);
    for (const t of mine) by[Math.min(bins - 1, Math.floor(((t.f[id].v - m.min) / (m.max - m.min)) * bins))].push(t);
    const most = Math.max(1, ...by.map((b) => b.length)), st = Math.min(bw, H / most), gapY = st > 3.5 ? 1 : 0, d = { m1: "", soft: "", firm: "" }; cells = [];
    by.forEach((b, i) => b.sort((p, q) => p.f[id].v - q.f[id].v).forEach((t, j) => { const x = 12 + i * bw, y = H - (j + 1) * st; d[t.kind] += `M${(x + .5).toFixed(1)} ${(y + gapY / 2).toFixed(1)}h${(bw - 1).toFixed(1)}v${(st - gapY).toFixed(1)}h${(1 - bw).toFixed(1)}z`; cells.push({ t, x: x + bw / 2, y: y + st / 2, w: bw, h: st }); }));
    for (const k of ["m1", "soft", "firm"]) g[k].setAttribute("d", d[k]);
    g.tk.setAttribute("d", M.tracts.filter((t) => t.f[id]).map((t) => `M${X(t.f[id].v).toFixed(1)} ${H + 5}v6`).join("")); g.axis.setAttribute("d", `M12 ${H + 1}H${W - 12}`);
    /* on the first strip only, a square says what it is, over whichever end has room */
    g.one.replaceChildren(); if (lead && H >= 30) { const w9 = 118, clear = (a, b) => by.every((c, i) => { const x = 12 + i * bw; return x + bw < a || x > b || H - c.length * st > 18; }), at = clear(W - 12 - w9, W) && X(L.at) < W - 12 - w9 ? [W - 12, "end"] : clear(0, 12 + w9) && X(L.at) > 12 + w9 ? [12, "start"] : null; if (at) g.one.append(s("text", { x: at[0], y: 13, "text-anchor": at[1] }, "1 square is 1 tract")); }
    const x = X(L.at); g.kept.setAttribute("d", L.way === "min" ? `M${x} ${H + 1}H${W - 12}` : `M12 ${H + 1}H${x}`); g.stem.setAttribute("d", `M${x} 0V${H}`); handle.style.left = `${x}px`; mark(marked);
  }
  function mark(t) {
    marked = t; g.tk.style.opacity = t ? 0 : ""; unit.classList.toggle("away", !!t); const f = t?.f[id]; g.mark.replaceChildren(); let hide = [];
    if (f) {
      const x = X(f.v), a = X(f.lo), b = X(f.hi), text = `${f1(f.v)}%, ${m.sure}% range ${f1(f.lo)}–${f1(f.hi)}`, tw = text.length * 6.9, tx = clamp(x - 24, 12, W - 12 - tw), cell = cells.find((c) => c.t === t);
      g.mark.append(s("path", { class: "span", d: `M${a} ${H + 11}H${b}M${a} ${H + 7}v8M${b} ${H + 7}v8` }), s("circle", { cx: x, cy: H + 11, r: 5 }), s("text", { x: tx, y: H + 34 }, text)); if (cell) g.mark.append(s("rect", { class: "here", x: cell.x - cell.w / 2 - .5, y: cell.y - cell.h / 2 - .5, width: cell.w + 1, height: cell.h + 1 })); hide = [tx, tx + tw];
    } else if (t) { g.mark.append(s("text", { x: W / 2 - 28, y: H + 34 }, "no figure")); hide = [W / 2 - 34, W / 2 + 34]; }
    g.ends.replaceChildren(...[[m.min, 12, "start", 46], [m.max, W - 12, "end", 46]].filter(([, x, a, w]) => !hide.length || (a === "start" ? hide[0] > w : hide[1] < W - w)).map(([v, x, a]) => s("text", { x, y: H + 34, "text-anchor": a }, `${v}%`)));
  }
  function set(l, model) {
    if (L && (L.at !== l.at || L.way !== l.way)) unit.textContent = said; L = l; M = model; way.textContent = l.way === "min" ? "at least" : "at most"; if (document.activeElement !== input || held !== null) input.value = String(l.at); input.style.width = `${Math.max(2, String(l.at).length) + .4}ch`; handle.setAttribute("aria-valuenow", l.at); handle.setAttribute("aria-valuetext", `${way.textContent} ${l.at}%`);
    draw(); const n = M.alone(id).length; alone.replaceChildren(h("b", {}, n.toLocaleString("en-US")), ` ${n === 1 ? "misses" : "miss"} ${M.limits.length > 1 ? "only this" : "it"}`); alone.disabled = !n; alone.setAttribute("aria-pressed", String(M.v.show === `only.${id}`));
  }
  /** The map's own view, small: where a new limit's sheet of paper leaves the strip. */
  const frame = () => { const v = on.view(); if (!v) return null; const q = Math.min(96 / v.W, 118 / v.H); return { q, w: v.W * q, h: v.H * q }; };

  /* the handle */
  handle.addEventListener("pointerdown", (e) => { e.preventDefault(); handle.focus({ preventScroll: true }); handle.setPointerCapture(e.pointerId); held = e.clientX - box.getBoundingClientRect().left - X(L.at); handle.classList.add("on"); });
  handle.addEventListener("pointermove", (e) => { if (held === null) return; const v = Math.round(V(e.clientX - box.getBoundingClientRect().left - held)); if (v !== L.at) on.ondraft(v); });
  const drop = () => { if (held === null) return; held = null; handle.classList.remove("on"); on.oncommit(L.at); }; handle.addEventListener("pointerup", drop); handle.addEventListener("pointercancel", drop);
  handle.addEventListener("keydown", (e) => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5 }[e.key], v = d ? L.at + d : e.key === "Home" ? m.min : e.key === "End" ? m.max : null; if (v === null) return; e.preventDefault(); on.oncommit(clamp(Math.round(v), m.min, m.max)); });
  const typed = () => { const v = parseFloat(input.value.replace(/[^\d.]/g, "")); if (!Number.isFinite(v)) { input.value = String(L.at); return; } const a = one(v); if (a < m.min || a > m.max) { input.value = String(L.at); unit.textContent = `The scale runs from ${m.min}% to ${m.max}%, so the limit is still ${L.at}%`; announce(unit.textContent); return; } unit.textContent = said; input.value = String(a); if (a !== L.at) on.oncommit(a); };
  input.addEventListener("change", typed); input.addEventListener("focus", () => input.select()); input.addEventListener("keydown", (e) => { if (e.key === "Enter") typed(); else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); const a = clamp(L.at + (e.key === "ArrowUp" ? 1 : -1), m.min, m.max); input.value = String(a); on.oncommit(a); } });
  /* the squares: the nearest one answers */
  const near = (e) => { const r = pic.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, d = 16 ** 2; if (y > H + 14) return null; for (const c of cells) { const q = (c.x - x) ** 2 + (c.y - y) ** 2; if (q < d) { d = q; best = c.t.id; } } return best; };
  pic.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") on.onpoint(near(e)); }); pic.addEventListener("pointerleave", () => on.onpoint(null)); pic.addEventListener("click", (e) => { const t = near(e); if (t) on.onpick(t); });
  const me = { el, box, draw, set, mark, frame, first: (is) => { lead = is; return me; } }; return me;
}
