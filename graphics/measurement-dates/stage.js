// The calendar of wristbands. A band is ink: its dates are the same for both hospitals. It takes a hospital's color only where that hospital alone has a figure.
import { h, s as S } from "../shared/page.js";
const NS = "http://www.w3.org/2000/svg", calm = matchMedia("(prefers-reduced-motion: reduce)"), ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2), n1 = (v) => Math.round(v * 100) / 100;
const pen = document.createElement("canvas").getContext("2d");
export const wide = (t, f = "600 13px") => { pen.font = `${f} "IBM Plex Sans"`; return pen.measureText(t).width; };

export function stage({ svg, over, press }) {
  const ground = S("g", { class: "ground" }), both = S("g", { class: "both" }, S("rect", {}), S("path", {})), told = S("text", { class: "told", "text-anchor": "middle" }), bands = S("g"), front = S("g"), thread = S("line", { class: "stay" }), studs = S("g");
  svg.append(S("defs", {}, S("pattern", { id: "none-yet", width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, S("line", { x1: 0, y1: 0, x2: 0, y2: 7, class: "hatch" }))), ground, both, bands, thread, told, front, studs);
  const things = new Map(); let D, run = 0, zone = null, zoneNow = null, tall = 0, stayAt = null;
  const put = (id, make, goal) => { let t = things.get(id); if (!t) { t = { ...make(), now: { ...goal, a: 0, ...(goal.o ? { o: 0, h: 1 } : {}) } }; things.set(id, t); } t.goal = goal; t.keep = true; return t; };

  function band(b, open, g) {
    const { r } = b, { G } = D, w = open ? 1.5 : 0, X0 = G.x(r.a) - w, X1 = G.x(r.b + 1) + w; // an open band's line stands outside its months, so its inner edges are the first and last day
    const t = put(`r.${r.id}`, () => { const el = S("g", { class: "band", "data-id": r.id }), p = { body: S("rect"), ea: S("path", { class: "ea" }), eb: S("path", { class: "eb" }), holes: S("g", { class: "holes" }), text: S("text", { class: "print" }), stud: S("rect", { class: "stud" }) }; el.append(p.body, p.ea, p.eb, p.holes, p.text); bands.append(el); studs.append(p.stud);
      return { el, ...p, write(v, k = 1) { const hh = v.h, x0 = v.x0, x1 = v.x1; el.setAttribute("transform", `translate(0 ${n1(v.y)})`); el.style.opacity = v.a; const rr = Math.min(hh, 13), e = (d) => `M${n1(x0)} 0V${n1(d * (hh - rr))}A${n1(rr)} ${n1(rr)} 0 0 ${d < 0 ? 1 : 0} ${n1(x0 + rr)} ${n1(d * hh)}H${n1(x1 - rr)}A${n1(rr)} ${n1(rr)} 0 0 ${d < 0 ? 1 : 0} ${n1(x1)} ${n1(d * (hh - rr))}V0`;
        p.ea.setAttribute("d", e(-1)); p.eb.setAttribute("d", e(1)); p.ea.setAttribute("stroke-width", 2 + v.o); p.eb.setAttribute("stroke-width", 2 + v.o); for (const [q, z] of [["x", x0], ["width", x1 - x0], ["y", -hh], ["height", 2 * hh], ["rx", rr]]) p.body.setAttribute(q, n1(z)); const o = Math.max(0, (v.o - .55) / .45), still = t_still(r.id) ? 1 : late(k); p.holes.style.opacity = o; p.text.style.opacity = o * still; p.stud.style.transform = `translateY(${n1(v.y)}px)`; p.stud.style.opacity = o * v.a; p.body.style.opacity = v.o; },
        gone() { el.remove(); p.stud.remove(); } }; }, { y: b.y, h: b.h, x0: X0, x1: X1, o: open ? 1 : 0, a: 1 });
    t.still = t.open === open; t.r = r; t.open = open; const layer = open ? front : bands; if (t.el.parentNode !== layer) layer.append(t.el); t.el.classList.toggle("shut", !open); t.el.classList.toggle("noA", !D.has(r.A)); t.el.classList.toggle("noB", !D.has(r.B)); t.el.classList.toggle("chosen", r.id === D.chosen);
    if (!open) return; const at = b.spot, over_ = at === "above" && X0 + wide(r.name) > G.x(D.last + 1), end = at === "before" || over_;
    t.text.textContent = at === "row" ? "" : r.name; t.text.setAttribute("x", at === "in" ? X0 + 13 : at === "before" ? X0 - 11 : over_ ? X1 : X0); t.text.setAttribute("text-anchor", end ? "end" : "start"); t.text.setAttribute("y", at === "in" ? -4 : at === "above" ? -b.h - 9 : 4.5); t.text.classList.toggle("out", at !== "in");
    const cell = G.x(1) - G.x(0), R = Math.min(2.6, cell * .3), hy = at === "in" ? 10 : 0, s = g.both; t.hy = hy;
    t.holes.replaceChildren(...Array.from({ length: r.b - r.a + 1 }, (_, i) => { const m = r.a + i; return S("circle", { class: s && m >= s.a && m <= s.b ? "hole all" : "hole", cx: n1(G.x(m + .5)), cy: hy, r: n1(R) }); })); // one for every month
    // the pin of the stay is no wider than its month, so the holes beside it stay whole
    t.sw = Math.max(3, Math.min(9, cell - R * .9)); t.sh = at === "in" ? 17 : Math.min(17, b.bh - 9);
  }
  const late = (k) => Math.max(0, (k - .72) / .28), t_still = (id) => things.get(`r.${id}`)?.still;
  // words that have far to go leave, and come back in their new place, so that no two lie on each other
  const slot = (id, el, x, y, w, tall_) => { const t = put(id, () => { const e = el(); over.append(e); return { el: e, write(v, k = 1, f = v, to = v) { const far = Math.abs(to.y - f.y) > 30; e.style.transform = `translate(${n1(far ? (k < .5 ? f.x : to.x) : v.x)}px, ${n1(far ? (k < .5 ? f.y : to.y) : v.y)}px)`; e.style.opacity = far ? v.a * (k < .5 ? Math.max(0, 1 - k * 4) : late(k)) : v.a; }, gone() { e.remove(); } }; }, { x, y, a: 1 }); t.el.style.width = `${w}px`; if (tall_) t.el.style.height = `${tall_}px`; return t.el; };

  /** On a phone words and figures lie on clear paper, so the calendar shows only along each band. */
  const strip = (id, y, tall_) => { const e = slot(`s.${id}`, () => h("div", { class: "strip" }), 0, y, D.G.W, tall_); if (e !== over.firstChild) over.prepend(e); };

  function draw(d, ms) {
    D = d; const { G } = d; for (const t of things.values()) t.keep = false;
    for (const g of d.out) {
      const { id } = g.g, label = slot(`g.${id}`, () => h("button", { type: "button", class: "group", id: `group-${id}`, onclick: () => press.group(id) }, h("span", {})), G.phone ? 8 : G.mx - 12, g.y - 3, G.phone ? G.W - 16 : G.X1 - G.mx + 20, g.on ? 30 : g.tall + 6);
      label.firstChild.textContent = !G.phone && !G.wide && !g.on ? g.g.slim ?? g.g.name : g.g.name; label.classList.toggle("open", g.on); label.setAttribute("aria-expanded", String(g.on)); label.style.setProperty("--lab", `${G.phone ? G.W - 40 : G.lab - 8}px`); if (g.on) label.style.width = `${G.phone ? G.W - 40 : G.X1 - G.mx}px`;
      for (const [k] of d.colors) {
        const x = G.countRow ? G.cell(k) : G.phone ? G.countX(k) : G.cell(k) - 8;
        const y = g.y + G.countRow + (g.on ? -2 : G.phone ? -3 : (g.tall - 24) / 2);
        const w = G.countRow ? G.col - 8 : G.phone ? G.countWidth : G.col - 4;
        const e = slot(`n.${id}.${k}`, () => h("button", { type: "button", class: `count ${k}`, "data-count": `${k}.${id}`, onclick: () => press.count(k, id) }), x, y, w, G.phone ? 30 : 24);
        e.classList.toggle("below", !!G.countRow); e.dataset.g = id; e.dataset.k = k;
      }
      if (G.phone) strip(`top.${id}`, g.y - 6, g.on ? g.bands[0].top + g.bands[0].head - g.y + 4 : g.up + 2);
      for (const [i, b] of g.bands.entries()) {
        band(b, g.on, g); if (!g.on) continue; const { r } = b, facts = (k) => `${d.show[k]}: ${d.has(r[k]) ? [d.say(r.id, r[k]), d.adjusted(r.id) && "risk-adjusted", d.counted(r, r[k])?.join(" ").trim()].filter(Boolean).join(", ") : d.lack(r[k]).word}`;
        const hit = slot(`h.${r.id}`, () => h("button", { type: "button", class: "hit", "data-hit": r.id, onclick: () => press.band(r.id), onpointerenter: () => light(r.id), onpointerleave: () => light(null), onfocus: (e) => e.currentTarget.matches(":focus-visible") && light(r.id), onblur: () => light(null) }), G.phone ? 12 : G.mx - 8, b.top - 2, G.phone ? G.W - 24 : G.X1 - G.mx + 8, b.tall + 4); hit.setAttribute("aria-label", `${r.name}, ${d.span(r.a, r.b)}. ${facts("A")}. ${facts("B")}. Open the record`); hit.replaceChildren(G.phone ? h("span", {}, r.name) : "", h("time", { style: G.phone ? {} : { top: `${b.head + 2}px`, height: `${b.bh}px` } }, ...(([p, q]) => (q ? [h("span", {}, `${p} to `), h("span", {}, q)] : [p]))(d.brief(r.a, r.b, G.phone).split(" to ")))); hit.classList.toggle("two", !!b.two);
        if (G.phone) { const nx = g.bands[i + 1], top = b.top + b.head + 26; strip(r.id, top, (nx ? nx.top + nx.head - 2 : b.top + b.tall + 4) - top); }
        for (const [k] of d.colors) { const f = r[k], e = slot(`c.${r.id}.${k}`, () => h("div", { class: `cell ${k}`, "aria-hidden": "true" }), G.cell(k), b.top + b.head + (G.phone ? 27 : 0), G.col - 8, G.phone ? b.cells : b.bh); e.dataset.cell = `${r.id}.${k}`;
          if (!d.has(f)) { e.replaceChildren(h("span", { class: "lack" }, d.lack(f).word)); continue; }
          const v = d.say(r.id, f), n = d.counted(r, f), of = ((m) => (m ? h("p", {}, h("b", {}, m[1]), `${m[2]}${d.adjusted(r.id) ? (G.col < 172 ? ", adj." : ", adjusted") : ""}`) : h("p", {}, h("b", {}, v), d.adjusted(r.id) ? " risk-adjusted" : "")))(/^([\d.]+×?)( .+)$/.exec(v));
          e.replaceChildren(of, ...(n ? [h("p", {}, n[0] ? h("b", {}, n[0]) : "", ...(n[0] ? [` ${n[1]}`] : [n[1].replace(/, .*/, (q) => `, ${q.slice(2).replaceAll(" ", "\u00a0")}`)]))] : [])); }
      }
      if (g.on) zone = g.both && { ...g.both, n: g.l.length };
    }
    // the ground: years, and the months nobody's stay can be in yet
    const end = G.x(d.last + 1), right = G.x(D_LAST + 1), words = right - end > 70 && right - end <= 108 ? ["No stays", "after", `${MON3[d.last % 12]} ${Math.floor(d.last / 12)}`, "", "Published", "Nov 12,", "2026"] : right - end > 108 ? ["No stays", `after ${MON3[d.last % 12]} ${Math.floor(d.last / 12)}`, "", "Published", "Nov 12, 2026"] : ["No stays", "after", `${MON3[d.last % 12]} ’${Math.floor(d.last / 12) % 100}`, "", "Out", "Nov 12,", "2026"], ty = 26;
    const told = !G.phone; ground.replaceChildren(...[...[2022, 2023, 2024, 2025, 2026].map((y) => S("line", { class: "year", x1: G.x(y * 12), x2: G.x(y * 12), y1: 0, y2: d.H })), S("rect", { class: "empty", x: end, y: 0, width: right - end, height: d.H, fill: "url(#none-yet)" }), S("line", { class: "out", x1: right, x2: right, y1: 0, y2: d.H }), told && S("rect", { class: "clear", x: end + 1, y: ty - 16, width: right - end - 3, height: words.length * 16 + 12 }), ...(told ? words : []).map((w, i) => S("text", { x: end + (right - end > 108 ? 10 : Math.max(5, Math.min(8, (right - end - 52) / 2))), y: ty + i * 16 }, w))].filter(Boolean));
    go(ms); return d.H;
  }
  function go(ms) {
    const mine = ++run, from = [...things].map(([id, t]) => ({ id, t, f: { ...t.now }, to: t.keep ? t.goal : { ...t.now, a: 0 } })), z0 = zoneNow, z1 = zone && { x: D.G.x(zone.a), w: D.G.x(zone.b + 1) - D.G.x(zone.a), y: zone.top - 6, h: zone.foot - zone.top + 6, a: 1 }, H0 = tall || D.H, t0 = performance.now(), quick = !ms || calm.matches;
    told.textContent = zone && !D.G.phone ? `In all ${zone.n}: ${zone.b - zone.a + 1} ${zone.b === zone.a ? "month" : "months"}, ${D.brief(zone.a, zone.b)}` : "";
    const frame = (now) => {
      if (mine !== run) return; const k = quick ? 1 : Math.min(1, Math.max(0, now - t0) / ms), e = ease(k);
      for (const { t, f, to } of from) { for (const p in to) t.now[p] = f[p] + (to[p] - f[p]) * e; if (!t.keep) t.now.a = f.a * Math.max(0, 1 - k * 4); else if (f.a < 1) t.now.a = f.a + (1 - f.a) * late(k); t.write(t.now, k, f, to); }
      if (z1) { const f = z0 ?? { ...z1, h: 0, a: 0 }; zoneNow = Object.fromEntries(Object.keys(z1).map((p) => [p, f[p] + (z1[p] - f[p]) * e])); } else zoneNow = z0 && { ...z0, a: z0.a * (1 - e) };
      if (zoneNow) { const [rect, path] = both.children, t = told, z = zoneNow, y = z.y + z.h; for (const [p, v] of [["x", z.x], ["width", z.w], ["y", z.y], ["height", z.h]]) rect.setAttribute(p, n1(v)); path.setAttribute("d", D.G.phone ? "" : `M${n1(z.x + .5)} ${n1(y)}v6H${n1(z.x + z.w - .5)}v-6`); const half = wide(t.textContent) / 2 + 4; t.setAttribute("x", n1(Math.max(D.G.X0 + half - 40, Math.min(D.G.x(D.last + 1) - half, z.x + z.w / 2)))); t.setAttribute("y", n1(y + 21)); both.style.opacity = z.a; t.style.opacity = zone ? late(k) : 0; } else both.style.opacity = told.style.opacity = 0;
      tall = H0 + (D.H - H0) * e; svg.setAttribute("height", n1(tall)); over.style.height = `${n1(tall)}px`; thread.setAttribute("y2", n1(tall));
      if (k < 1) requestAnimationFrame(frame); else for (const { id, t } of from) if (!t.keep) { t.gone(); things.delete(id); }
    };
    svg.setAttribute("width", D.G.W); if (quick) frame(t0); else { frame(t0); requestAnimationFrame(frame); }
  }
  function mark({ m, covers, tally, none, name }) {
    const X = D.G.x((m ?? 0) + .5), held = m !== null; thread.style.opacity = held ? 1 : 0; thread.setAttribute("x1", X); thread.setAttribute("x2", X); thread.setAttribute("y1", 0); stayAt = m;
    for (const [id, t] of things) if (t.r && t.keep) { const on = covers(t.r, m); t.el.classList.toggle("on", on); for (const [p, v] of [["x", X - t.sw / 2], ["y", (t.hy ?? 0) - t.sh / 2], ["width", t.sw], ["height", t.sh], ["rx", t.sw / 2]]) if (t.open) t.stud.setAttribute(p, n1(v)); t.stud.classList.toggle("in", held && on && t.open); }
    for (const e of over.querySelectorAll(".count")) { const { k, g } = e.dataset, c = tally(k, g), unit = c.all === 1 ? "result" : "results"; e.textContent = !c.all ? none(k, g) : !held ? `${c.all} ${unit}` : D.G.phone ? `${c.on} of ${c.all}` : `${c.on} of ${c.all} ${unit}`; e.disabled = !c.on; e.classList.toggle("zero", !c.on); e.setAttribute("aria-label", !c.all ? `${none(k, g)} at ${name[k]}` : `${held ? `${c.on} of ` : ""}${c.all} ${unit} at ${name[k]}`); }
  }
  function light(id) { for (const t of things.values()) if (t.r) t.el.classList.toggle("lit", t.r.id === id); for (const e of over.querySelectorAll(".hit")) e.classList.toggle("lit", e.dataset.hit === id); }
  return { draw, mark, light, where: (id) => over.querySelector(`[data-hit="${CSS.escape(id)}"]`) };
}
const D_LAST = 2026 * 12 + 10, MON3 = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
