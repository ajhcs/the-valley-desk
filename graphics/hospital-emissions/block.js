// One hospital's emissions as area: each fuel is a block as wide as the energy used and as tall as the carbon counted for each unit of it.
// Between two years the electricity block is widened from its side while it is cut down from its top. Both cuts are named where they fall.
import { s, fmt } from "../shared/page.js";
import { FUELS, KEYS, YEARS, good } from "./data.js";

export const TOP = 133.87, signed = (n, d = 0) => fmt.signed(n, d).replace("-", "−");
export const still = matchMedia("(prefers-reduced-motion: reduce)"), ease = (t) => 1 - (1 - t) ** 3; const ctx = document.createElement("canvas").getContext("2d");
export const wide = (t, size = 13, weight = 400) => { ctx.font = `${weight} ${size}px "IBM Plex Sans"`; return ctx.measureText(t).width; };
const pts = (list) => `M${list.map((p) => p.map((n) => n.toFixed(2)).join(" ")).join("L")}Z`, both = (t) => (t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);

/** The widest each fuel gets in any year that can be drawn, so nothing shifts sideways as the year moves. */
export const slots = (site) => { const has = YEARS.filter((y) => good(site, y)).map((y) => site.years.get(y)); return Object.fromEntries(KEYS.map((k) => [k, Math.max(0, ...has.map((r) => r[k]))])); };
export const room = (site) => KEYS.reduce((n, k) => n + slots(site)[k], 0);
/** What was done to the electricity block, in the words that go on it. */
export const deed = { e: (c) => (c.b.e >= c.a.e ? "More electricity" : "Less electricity"), f: (c) => (c.b.kg <= c.a.kg ? "Cleaner electricity" : "More carbon per unit") };

export function block(svg, { id, onyear, onpart, onpress, onstep }) {
  const at = (name, cls, more = {}) => svg.appendChild(s(name, { class: cls, ...more })), put = (n, o) => { for (const k in o) n.setAttribute(k, o[k]); };
  svg.append(s("defs", {}, [...KEYS, "f"].map((k) => s("pattern", { id: `gone-${id}-${k}`, width: 7, height: 7, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { width: 7, height: 7, class: `wash c-${k}` }), s("rect", { width: 1.8, height: 7, class: `c-${k}` })))));
  const fuels = {}; for (const k of KEYS) { const g = at("g", "fuel", { "data-part": k }); fuels[k] = { g, base: g.appendChild(s("path", { class: `kept c-${k}` })), delta: g.appendChild(s("path", { class: "delta" })) }; }
  const lift = at("path", "delta lift", { "data-part": "f" }), was = at("path", "was"), edge = at("path", "edge"), ground = at("path", "ground"), gapTrail = at("path", "trail far"), outTrail = at("path", "trail out"), trail = at("path", "trail"), dots = at("g", "dots"), reach = at("rect", "reach");
  const words = Object.fromEntries([...KEYS, "f"].map((k) => { const g = at("g", `word t-${k}`, { "data-part": k, role: "button", tabindex: 0 }); return [k, { g, hit: g.appendChild(s("rect", { class: "hit" })), lead: g.appendChild(s("path", { class: "lead" })), text: g.appendChild(s("text")) }]; })), eName = at("text", "fuelname t-e");
  const from = at("text", "year"), knob = at("g", "knob", { role: "slider", tabindex: 0, "aria-valuemin": YEARS[0], "aria-valuemax": YEARS.at(-1) });
  knob.append(s("rect", { class: "hit", x: -20, y: -20, width: 40, height: 40 }), s("path", { class: "grip", d: "M-10 -9H10V9H-10Z" }), s("path", { class: "ridge", d: "M-2.5 -3.5L-6 0L-2.5 3.5M2.5 -3.5L6 0L2.5 3.5" })); const to = at("text", "year now");
  let v = null, now = null, frame = 0, drag = false, held = null;

  /* touch */
  for (const n of svg.querySelectorAll("[data-part]")) {
    const k = n.dataset.part; n.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !drag) onpart(k); }); n.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !drag) onpart(null); }); n.addEventListener("click", () => onpress(k));
    if (n.matches(".word")) { n.addEventListener("focus", () => { if (n.matches(":focus-visible")) onpart(k); }); n.addEventListener("blur", () => onpart(null)); n.addEventListener("keydown", (e) => { if (["Enter", " "].includes(e.key)) { e.preventDefault(); onpress(k); } }); }
  }
  const spot = (y) => { const r = v.site.years.get(y); return [v.x.e + r.e * v.kx, v.base - r.kg * v.ky]; };
  const near = (e) => { const b = svg.getBoundingClientRect(), p = [e.clientX - b.left, e.clientY - b.top], able = v.years.filter((y) => y > v.from); return able.reduce((a, y) => { const [x, z] = spot(y), d = Math.hypot(x - p[0], z - p[1]); return !a || d < a.d ? { y, d } : a; }, null)?.y; };
  const label = (y) => { const p = spot(y); to.textContent = y; put(to, { x: p[0] + (y === v.to ? 17 : 10), y: p[1] + (y === v.to ? 5 : -6) }); };
  /** The road the corner took, a stop for each yearly report: out of the way until the corner is reached for. */
  const hint = (y) => { svg.classList.toggle("aiming", y !== null); for (const d of dots.children) d.classList.toggle("at", +d.dataset.year === y); label(y ?? v.to); };
  for (const n of [reach, knob]) {
    n.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); drag = true; try { n.setPointerCapture(e.pointerId); } catch {} const y = near(e); if (y && y !== v.to) onyear(y, true); svg.classList.add("dragging"); });
    n.addEventListener("pointermove", (e) => { const y = near(e); if (drag) { if (y && y !== v.to) onyear(y, true); } else if (e.pointerType === "mouse") hint(y ?? null); });
    const end = () => { if (drag) { drag = false; svg.classList.remove("dragging"); onyear(v.to, false); } }; n.addEventListener("pointerup", end); n.addEventListener("pointercancel", end); n.addEventListener("pointerleave", () => { if (!drag && v) hint(null); });
  }
  knob.addEventListener("keydown", (e) => { const able = v.years.filter((y) => y > v.from), i = able.indexOf(v.to), j = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i - 1, ArrowDown: i - 1, Home: 0, End: able.length - 1 }[e.key]; if (j === undefined) return; e.preventDefault(); const y = able[Math.max(0, Math.min(able.length - 1, j))]; if (y !== v.to) onyear(y, false); });

  /** Everything that moves, in pixels, so that any two states can be joined and no block crosses another on the way. */
  function paint(m) {
    const { base, ky } = m, line = [];
    for (const k of KEYS) {
      const f = fuels[k], x = m[`x${k}`], a = m[`a${k}`], b = m[`b${k}`], fa = (k === "e" ? m.fa : FUELS[k].kg) * ky, fb = (k === "e" ? m.fb : FUELS[k].kg) * ky, low = Math.min(fa, fb), thin = Math.min(a, b);
      f.g.style.display = Math.max(a, b) > .15 ? "" : "none"; f.base.setAttribute("d", pts([[x, base], [x, base - low], [x + thin, base - low], [x + thin, base]]));
      f.delta.setAttribute("d", pts([[x + a, base], [x + a, base - fa], [x + b, base - fb], [x + b, base]])); f.delta.style.fill = b >= a ? FUELS[k].color : `url(#gone-${id}-${k})`; f.delta.classList.toggle("less", b < a);
      if (b > 2) line.push(`M${x} ${base - fb}H${x + b}V${base}`);
    }
    const x = m.xe, a = m.ae, b = m.be; lift.setAttribute("d", pts([[x, base - m.fb * ky], [x, base - m.fa * ky], [x + a, base - m.fa * ky], [x + b, base - m.fb * ky]])); lift.style.fill = m.fb <= m.fa ? `url(#gone-${id}-f)` : "var(--cat-6)"; edge.setAttribute("d", line.join(""));
    was.setAttribute("d", KEYS.map((k) => { const w = m[`a${k}`], t = (k === "e" ? m.fa : FUELS[k].kg) * ky; return w < 3 ? "" : `M${m[`x${k}`]} ${base}V${base - t}h${w}V${base}`; }).join(""));
    knob.setAttribute("transform", `translate(${x + b} ${base - m.fb * ky})`);
  }
  /** What the drawing amounts to at any moment, as change from the first year: [energy %, emissions %]. */
  const worth = (m) => { let a = 0, b = 0, p = 0, q = 0; for (const k of KEYS) { const fa = k === "e" ? m.fa : FUELS[k].kg, fb = k === "e" ? m.fb : FUELS[k].kg; a += m[`a${k}`]; b += m[`b${k}`]; p += m[`a${k}`] * fa; q += m[`b${k}`] * fb; } return [(b / a - 1) * 100, (q / p - 1) * 100]; };
  function run(old, m, ms, wait, curve, tell) {
    cancelAnimationFrame(frame); const t0 = performance.now() + wait; now = old; paint(old); if (tell) onstep(...worth(old));
    const go = (t) => { const p = Math.max(0, Math.min(1, (t - t0) / ms)), q = curve(p); now = Object.fromEntries(Object.keys(m).map((k) => [k, old[k] + (m[k] - old[k]) * q])); paint(now); if (tell && p < 1) onstep(...worth(now)); if (p < 1) frame = requestAnimationFrame(go); else { now = m; svg.classList.remove("moving"); onstep(); } }; frame = requestAnimationFrame(go);
  }
  function go(m, { travel, quick, arrive }) {
    cancelAnimationFrame(frame); if (still.matches || (!arrive && (!now || !travel))) { now = m; paint(m); svg.classList.remove("moving"); onstep(); return; }
    if (arrive) { svg.classList.add("moving"); const start = { ...m, fb: m.fa }; for (const k of KEYS) start[`b${k}`] = m[`a${k}`]; return run(start, m, 1500, 450, both, true); } // the first year's blocks, then what was done to them
    if (!quick) svg.classList.add("moving"); run(now, m, quick ? 140 : 560, 0, ease, false);
  }

  /** The fullest wording that fits inside a part, or null. */
  function inside(lines, w, high) { for (const px of [16, 13]) for (const set of lines) { const lead = Math.round(px * 1.25); if (Math.max(...set.map((t) => wide(t, px, 600))) <= w - 9 && set.length * lead <= high - 8) return { set, px, lead, w: Math.max(...set.map((t) => wide(t, px, 600))) }; } return null; }
  function write(n, set, x, y, { px = 13, lead = 17, anchor = "start", on = "" } = {}) {
    n.text.replaceChildren(...set.map((t, i) => s("tspan", { x, y: y + i * lead }, t))); n.text.style.fontSize = `${px}px`; n.text.setAttribute("text-anchor", anchor); n.text.setAttribute("class", on); n.lead.setAttribute("d", "");
    const w = Math.max(...set.map((t) => wide(t, px, 600))), l = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x; put(n.hit, { x: l - 5, y: y - px - 3, width: w + 10, height: set.length * lead + 8 });
  }

  function draw(o) { // { site, x: change, from, to, width, high, kx, ky, phone, travel, quick, arrive }
    const { site, x: c, width, high, kx, ky, phone } = o, w = slots(site), left = {}, space = phone ? 8 : 16, base = 24 + high; let x = .75;
    for (const k of KEYS) { left[k] = x; if (w[k] * kx > .15) x += w[k] * kx + space; }
    v = { site, from: o.from, to: o.to, kx, ky, base, x: left, years: YEARS.filter((y) => good(site, y)) };
    const H = base + (phone ? 46 : 44); put(svg, { width, height: H, viewBox: `0 0 ${width} ${H}` });
    const m = { base, ky, fa: c.a.kg, fb: c.b.kg }; for (const k of KEYS) { m[`x${k}`] = left[k]; m[`a${k}`] = c.a[k] * kx; m[`b${k}`] = c.b[k] * kx; } go(m, o);
    ground.setAttribute("d", `M0 ${base}H${x - space}`); svg.classList.remove("aiming");

    /* the road of the corner, year by year; broken where a year has no usable report */
    const solid = [], far = [], out = []; v.years.forEach((y, i) => { if (!i) return; const p = v.years[i - 1]; (p < o.from || y > o.to ? out : y - p === 1 ? solid : far).push(`M${spot(p)}L${spot(y)}`); }); trail.setAttribute("d", solid.join("")); gapTrail.setAttribute("d", far.join("")); outTrail.setAttribute("d", out.join(""));
    const all = v.years.filter((y) => y >= o.from).map(spot), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), pad = 14; put(reach, { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, width: Math.max(...xs) - Math.min(...xs) + pad * 2, height: Math.max(...ys) - Math.min(...ys) + pad * 2 });
    dots.replaceChildren(...v.years.filter((y) => y !== o.to).map((y) => { const p = spot(y); return s("circle", { class: y < o.from || y > o.to ? "out" : null, cx: p[0], cy: p[1], r: 3.2, "data-year": y }); }));
    const A = spot(o.from), B = spot(o.to); from.textContent = o.from; put(from, { x: left.e, y: A[1] - 9 }); label(o.to);
    put(knob, { "aria-valuenow": o.to, "aria-valuetext": `${o.to}: ${fmt.n(c.b.e, 1)} billion Btu of electricity at ${fmt.n(c.b.fig, 2)} kilograms per million Btu`, "aria-label": `Later year, ${site.name}` });

    /* electricity: what was added is named on what was added, what was cut away on what was cut away */
    const tons = (k) => `${signed(c.t[k])} tons`, more = c.b.e >= c.a.e, a = c.a.e * kx, b = c.b.e * kx, top = base - Math.min(c.a.kg, c.b.kg) * ky, does = deed.e(c), say = does.split(" ");
    const slab = inside([[does, tons("e")], [...say, tons("e")], [...say, ...tons("e").split(" ")]], Math.abs(b - a), base - top - 12), e = words.e; e.g.style.display = slab ? "" : "none";
    if (slab) write(e, slab.set, left.e + (a + b) / 2, top + (base - top - 12 - slab.set.length * slab.lead) / 2 + 12 + slab.px * .85, { ...slab, anchor: "middle", on: more ? "on-solid" : "on-hatch" });
    const names = [], cleaner = deed.f(c), rises = c.b.kg > c.a.kg, cutHigh = Math.abs(c.a.kg - c.b.kg) * ky, cut = inside([[cleaner, tons("f")], [...cleaner.split(" "), tons("f")]], Math.min(a, b), cutHigh), f = words.f, flat = Math.abs(c.t.f) < 1; f.g.style.display = flat ? "none" : "";
    if (cut) write(f, cut.set, left.e + Math.min(a, b) / 2, top - cutHigh + (cutHigh - cut.set.length * cut.lead) / 2 + cut.px * .95, { ...cut, anchor: "middle", on: rises ? "on-solid" : "on-hatch" });
    else if (!flat) { // no room on it: beside it, on a line that starts in it
      const px = phone ? 13 : 16, set = phone ? [...cleaner.split(" "), tons("f")] : [cleaner, tons("f")], W = Math.max(...set.map((t) => wide(t, px, 600))), y = base - Math.max(c.a.kg, c.b.kg) * ky + Math.min(9, cutHigh / 2), lead = Math.round(px * 1.25), y1 = Math.max(px, y + px * .35), by = [B[1] - 14, B[1] + 12], meets = y1 + (set.length - 1) * lead + 5 > by[0] && y1 - px < by[1], fx = Math.min(Math.max(left.e + Math.max(w.e * kx, a, b) + (phone ? 20 : 34), meets ? B[0] + 74 : 0), width - W); write(f, set, fx, y1, { px, lead }); f.lead.setAttribute("d", `M${left.e + Math.min(a, b) * .5} ${y}H${fx - 6}`);
    }
    /* the fuels, named under their blocks, pushed apart where a block is narrower than its words */
    const show = KEYS.filter((k) => Math.max(c.a[k], c.b[k]) > .049); for (const k of show) { const bare = k === "e" && slab, set = bare ? [FUELS[k].name] : phone ? [FUELS[k].name, tons(k)] : [`${FUELS[k].name}  ${tons(k)}`]; names.push({ k, set, x: left[k], w: Math.max(...set.map((t) => wide(t, phone ? 13 : 16, 600))) + (bare || phone ? 0 : 4) }); }
    const apart = phone ? 10 : 24; names.forEach((t, i) => { if (i) t.x = Math.max(t.x, names[i - 1].x + names[i - 1].w + apart); }); for (let i = names.length - 1, end = width; i >= 0; i--) { names[i].x = Math.max(0, Math.min(names[i].x, end - names[i].w)); end = names[i].x - apart; }
    eName.textContent = slab ? FUELS.e.name : ""; const px = phone ? 13 : 16; eName.style.fontSize = `${px}px`;
    for (const k of KEYS) { const t = names.find((q) => q.k === k), n = words[k]; if (k === "e" && slab) { put(eName, { x: t.x, y: base + 8 + px }); continue; } n.g.style.display = t ? "" : "none"; if (!t) continue; write(n, t.set, t.x, base + 8 + px, { px, lead: 17, on: `under c-${k}` }); const W = Math.max(c.a[k], c.b[k]) * kx, mid = left[k] + W / 2; if (left[k] + W < t.x || left[k] > t.x + t.w) n.lead.setAttribute("d", `M${mid} ${base + 2}V${base + 5}H${Math.max(t.x + 5, Math.min(t.x + t.w - 5, mid))}V${base + 9}`); }
    for (const k of [...KEYS, "f"]) words[k].g.setAttribute("aria-label", `${k === "f" ? cleaner : FUELS[k].name}, ${site.short}: ${signed(c.t[k])} metric tons`);
  }
  return { draw, light: (k) => { svg.classList.toggle("part", !!k); for (const n of svg.querySelectorAll("[data-part]")) n.classList.toggle("on", n.dataset.part === k); }, press: (k) => { for (const n of Object.values(words)) n.g.setAttribute("aria-pressed", String(n.g.dataset.part === k)); }, clear: () => { cancelAnimationFrame(frame); now = null; }, grip: knob };
}
