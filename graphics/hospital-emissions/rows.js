// Every site in one row. What it used moves its emissions one way; the carbon counted for each unit of energy moves them back.
import { h, fmt } from "../shared/page.js";
import { openSheet, closeSheet } from "../shared/corner.js";
import { FUELS } from "./data.js";
import { signed, wide } from "./block.js";

const part = (k) => (r) => (r.b[k] / r.b.sum) * 100;
export const ORDERS = {
  why: { net: ["Largest fall in emissions first", (r, u) => (u === "pct" ? r.x.pct : r.x.net)], energy: ["Largest fall in energy used first", (r) => (r.x.split ? r.x.energy : 1e9)], size: ["Most emissions first", (r) => -r.b.tons], name: ["A to Z", (r) => r.site.short] },
  mix: { gas: ["Largest share from gas first", (r) => -part("g")(r)], steam: ["Largest share from steam first", (r) => -part("s")(r)], total: ["Most energy first", (r) => -r.b.sum], name: ["A to Z", (r) => r.site.short] },
};
const MIX = ["g", "o", "e", "s"], pcOf = (n) => (n === 0 ? "0%" : n < .05 ? "<0.1%" : `${fmt.n(n, 1)}%`);
/** Carbon for each unit of energy used, all fuels together: energy used × this = emissions. */
export const perUnit = (x) => ((1 + x.pct / 100) / (1 + x.energy / 100) - 1) * 100;

export function rows(el, { state, sites, onpick, onpoint }) {
  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "Picture" }), tools = h("div", { class: "tools" }), pointed = h("p", { class: "pointed", "aria-hidden": "true", hidden: true }), axis = h("div", { class: "axis" }), wrap = h("div", { class: "wrap" }), ol = h("ol", { id: "rows" }), made = new Map(); wrap.append(ol); el.append(tabs, tools, axis, wrap);
  const pick = (by, label, opts, now, set) => openSheet(by, h("div", { role: "dialog", "aria-label": label }, opts.map(([id, t]) => h("button", { type: "button", class: "k-row", "data-pick": id, "aria-pressed": String(id === now), onclick: () => { closeSheet(true); set(id); } }, t))));
  let shown = "";
  function make(id) {
    const m = { i: {}, name: h("span", { class: "n" }, sites().get(id).short), plot: h("span", { class: "plot" }), band: h("i", { class: "band" }), used: h("i", { class: "used" }), net: h("i", { class: "net" }), vals: ["use", "per", "all"].map((c) => h("span", { class: `v ${c}` })) };
    for (const k of MIX) m.plot.append(m.i[k] = h("i", { class: `p ${k}`, style: { "--c": FUELS[k].color } })); m.plot.append(m.band, m.used, m.net);
    m.b = h("button", { type: "button", "data-site": id, onclick: () => onpick(id) }, m.name, m.plot, m.vals); m.li = h("li", {}, m.b);
    m.b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") onpoint(id); }); m.b.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") onpoint(null); }); m.b.addEventListener("focus", () => { if (m.b.matches(":focus-visible")) onpoint(id); }); m.b.addEventListener("blur", () => onpoint(null)); return m;
  }
  function draw({ rows: all, left, v, counted, width, high, phone, travel }) {
    const held = el.contains(document.activeElement) ? { ...document.activeElement.dataset } : null, why = v.view !== "mix", view = why ? "why" : "mix", order = ORDERS[view][v.order] ?? Object.values(ORDERS[view])[0], pct = v.unit === "pct", split = all.filter((r) => r.x?.split).length;
    const by = (r) => order[1](r, v.unit); all = [...all].sort((a, b) => { const p = by(a), q = by(b); return (typeof p === "string" ? p.localeCompare(q) : p - q) || a.site.short.localeCompare(b.site.short); });
    tabs.replaceChildren(...[["why", "Why emissions changed"], ["mix", `What each runs on, ${v.to}`]].map(([id, t]) => h("button", { type: "button", "data-view": id, "aria-pressed": String(view === id), onclick: () => state.set({ view: id, order: Object.keys(ORDERS[id])[0] }) }, t)));
    const more = all.filter((r) => r.b.g * 2 > r.b.sum).length, count = !why ? `Gas over half at ${more} of ${all.length}` : left ? `${all.length} of ${all.length + left} can be recounted` : split < all.length ? `Fuels incomplete, ${all.length - split} of ${all.length}` : `${all.length} sites`;
    tools.replaceChildren(...[h("button", { type: "button", class: "k-word", "data-tool": "order", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => pick(e.currentTarget, "Order", Object.entries(ORDERS[view]).map(([id, o]) => [id, o[0]]), v.order, (id) => state.set({ order: id })) }, order[0]), why ? counted : null, h("span", { class: "count" }, count), pointed].filter(Boolean));
    /* scale */
    const use = (r) => (pct ? r.x.energy : r.x.use), net = (r) => (pct ? r.x.pct : r.x.net), per = (r) => (pct ? perUnit(r.x) : r.x.t.f), say = (n) => (pct ? `${signed(n, 1)}%` : signed(n)); let lo = 0, hi = why ? 0 : 100; if (why) for (const r of all) for (const n of r.x.split ? [use(r), net(r)] : [net(r)]) { lo = Math.min(lo, n); hi = Math.max(hi, n); }
    const under = phone, nameW = Math.ceil(Math.max(...all.map((r) => wide(r.site.short, phone ? 13 : 16, 600)), 60)) + 8, valW = phone ? 56 : why ? 108 : 84, cols = phone || !why ? 1 : 3, gap = phone ? 7 : 16, plot = under ? width - 14 : width - nameW - valW * cols - gap * (cols + 1); if (why) { const pad = ((hi - lo) * 12) / plot || 1; lo -= pad; hi += pad; } const X = (n) => ((n - lo) / (hi - lo)) * plot;
    for (const [k, n] of [["nw", nameW], ["vw", valW], ["gp", gap], ["zero", why ? X(0) : 0]]) el.style.setProperty(`--${k}`, `${n}px`); el.classList.toggle("mix", !why); el.classList.toggle("under", under);
    const ticks = why ? round(lo, hi, plot) : [0, 50, 100], says = (n) => (why ? (n === 0 ? "0" : `${signed(n)}${pct ? "%" : ""}`) : `${n}%`), mark = (c) => h("i", { class: `mk ${c}` });
    axis.replaceChildren(why ? h("button", { type: "button", class: "k-word unit", "data-tool": "unit", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => pick(e.currentTarget, "Unit", [["pct", `Change since ${v.from}, %`], ["tons", "Change in metric tons"]], v.unit, (id) => state.set({ unit: id })) }, pct ? "Change, %" : "Metric tons") : h("span", { class: "unit" }, "% of energy"), h("div", { class: "ticks" }, ticks.map((n) => h("span", { style: { left: `${X(n)}px` } }, says(n)))),
      ...(why ? [h("span", { class: "vh use" }, mark("used"), "Energy used"), h("span", { class: "vh per" }, mark("band"), "Carbon per unit"), h("span", { class: "vh all" }, mark("net"), "Emissions")] : [h("span", { class: "vh all" }, v.order === "steam" ? "Steam" : v.order === "total" ? "Billion Btu" : "Gas")]));
    const top = axis.offsetTop + axis.offsetHeight, step = under ? 56 : Math.max(24, Math.min(36, Math.floor((high - top - 2) / Math.max(all.length, 1)))), long = !!high && step * all.length > high - top; ol.style.height = `${step * all.length}px`; el.style.setProperty("--step", `${step}px`); wrap.style.maxHeight = long ? `${Math.max(5, Math.floor((high - top - 2) / step)) * step + 2}px` : ""; wrap.classList.toggle("long", long); if (long) { wrap.tabIndex = 0; wrap.setAttribute("role", "region"); wrap.setAttribute("aria-label", "Hospital sites, scrolls"); } else for (const a of ["tabindex", "role", "aria-label"]) wrap.removeAttribute(a);
    ol.classList.toggle("fixed", !travel); const keep = new Set(all.map((r) => r.id)), named = new Set(); for (const [id, m] of made) if (!keep.has(id)) { m.li.remove(); made.delete(id); }
    all.forEach((r, n) => {
      let m = made.get(r.id); const fresh = !m; if (fresh) made.set(r.id, m = make(r.id)); if (ol.children[n] !== m.li) ol.insertBefore(m.li, ol.children[n] ?? null); m.li.classList.toggle("fresh", fresh); m.li.style.transform = `translateY(${n * step}px)`;
      const ok = why && r.x.split, put = (e, a, b) => { e.style.left = `${X(Math.min(a, b))}px`; e.style.width = `${Math.abs(X(b) - X(a))}px`; }; for (const e of [m.band, m.used]) e.hidden = !ok; m.net.hidden = !why; let sum = 0;
      if (ok) { put(m.band, use(r), net(r)); m.band.classList.toggle("more", net(r) > use(r)); m.used.style.left = `${X(use(r))}px`; } if (why) m.net.style.left = `${X(net(r))}px`;
      for (const k of MIX) { m.i[k].hidden = why; if (why) continue; const s = part(k)(r), w = X(s) - X(0), t = FUELS[k].name; put(m.i[k], sum, sum + s); sum += s; const say2 = !named.has(k) && w > wide(t, 13, 600) + 14; m.i[k].textContent = say2 ? t : ""; if (say2) named.add(k); } // each fuel is named on the first piece that has room for it
      const text = why ? say(net(r)) : v.order === "steam" ? pcOf(part("s")(r)) : v.order === "total" ? fmt.n(r.b.sum, 0) : pcOf(part("g")(r)); m.vals[0].textContent = !why || phone ? "" : ok ? say(use(r)) : ""; m.vals[1].textContent = !why || phone ? "" : ok ? say(per(r)) : "fuels incomplete"; m.vals[1].classList.toggle("na", why && !ok); m.vals[2].textContent = text; m.vals[0].hidden = m.vals[1].hidden = !why || phone;
      const at = v.site === r.id || v.against === r.id; m.b.classList.toggle("on", at); m.b.setAttribute("aria-label", `${r.site.name}: ${why ? `emissions ${text}${ok ? `, energy used ${signed(r.x.energy, 1)}%, carbon per unit ${signed(perUnit(r.x), 1)}%` : ", fuels incomplete"}` : `gas ${fmt.n(part("g")(r), 1)}%, electricity ${fmt.n(part("e")(r), 1)}%, steam ${fmt.n(part("s")(r), 1)}%`}. Opens its block`);
    });
    /* both chosen rows stay in sight when the rows need a scroll; a scroll of the reader's own is left alone until the choice or the order changes */
    const key = [v.site, v.against, v.view, v.order, v.unit, v.from, v.to, v.grid, step, wrap.style.maxHeight].join(); if (long && key !== shown) { const i = all.findIndex((r) => r.id === v.site), j = all.findIndex((r) => r.id === v.against), some = [i, j].filter((n) => n >= 0), seen = wrap.clientHeight; if (some.length) { let a = Math.min(...some) * step, b = (Math.max(...some) + 1) * step; if (b - a > seen) { a = some.at(-1) * step; b = a + step; } if (a < wrap.scrollTop || b > wrap.scrollTop + seen) wrap.scrollTop = b > wrap.scrollTop + seen ? Math.ceil((b - seen) / step) * step : a; } } shown = key;
    if (held) (held.site ? made.get(held.site)?.b : el.querySelector(Object.entries(held).filter(([k]) => ["view", "tool", "act"].includes(k)).map(([k, x]) => `[data-${k}=${x}]`)[0] ?? "none"))?.focus({ preventScroll: true });
  }
  const round = (lo, hi, room) => { const want = Math.max(2, Math.floor(room / 70)), raw = (hi - lo) / want, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].map((n) => n * p).find((n) => n >= raw), out = []; for (let n = Math.ceil(lo / st) * st; n <= hi; n += st) out.push(Math.round(n * 1e6) / 1e6 || 0); return out; };
  return { draw, tell: (nodes) => { pointed.hidden = !nodes; pointed.replaceChildren(...(nodes ?? [])); }, node: (id) => made.get(id)?.b, light: (id) => { for (const [k, m] of made) m.b.classList.toggle("at", k === id); onpoint(id, true); } };
}
