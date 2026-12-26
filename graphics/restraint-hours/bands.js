// Every hospital a band. Pulled out to its minutes, a band is as thick as the hospital's patient days, so its area is its hours.
// Shown by hours, all bands take one thickness and keep their area: the same pieces of ten hours, laid end to end.
import { s, fmt } from "../shared/page.js";
import { gapMark } from "../shared/evidence.js";

export const THICK = .00055;                         // px of thickness for one patient day
const MOST = 2.5, TOP = 38, MOVE = 620, ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const still = matchMedia("(prefers-reduced-motion: reduce)"), pen = document.createElement("canvas").getContext("2d");
const width = (t, bold) => { pen.font = `${bold ? 600 : 400} 13px "IBM Plex Sans"`; return pen.measureText(t).width; };
export const two = (v) => (v === 0 ? "0" : v > 0 && v < .01 ? "<0.01" : fmt.n(v, 2));
export const hoursOf = (v, n = 2) => (v === 0 ? "0" : fmt.n(v, n));
const daysOf = (d) => `${fmt.n(d)} patient days`, put = (e, o) => { for (const [k, v] of Object.entries(o)) e.setAttribute(k, typeof v === "number" ? v.toFixed(2) : v); };

/** Hours run along each lane in turn; a cut falls every ten of them. */
const lanesOf = (th, area) => Math.max(1, Math.floor(.85 * th / Math.sqrt(area)));
function cuts(hours, ten, area, x0, top, len, th) {
  if (len < 1 || !hours) return ""; const lanes = lanesOf(th, area), lane = th / lanes, per = hours / lanes; let d = "";
  for (let i = 1; i < lanes; i++) d += `M${x0} ${(top + lane * i).toFixed(2)}h${len.toFixed(2)}`;
  for (let h = ten; h < hours - .01; h += ten) { const i = Math.min(lanes - 1, Math.floor(h / per + 1e-9)); if (h - i * per > .01) d += `M${(x0 + ((h - i * per) / per) * len).toFixed(2)} ${(top + lane * i).toFixed(2)}v${lane.toFixed(2)}`; }
  return d;
}

export function bands(svg, { onpick, onpoint }) {
  const marks = new Map(), back = s("g", { class: "scale", "aria-hidden": "true" }), rowsG = s("g"), front = s("g", { class: "scale", "aria-hidden": "true" }); svg.append(back, rowsG, front);
  let frame = 0, focus = null, order = [], first = true, was = "";

  function make(r) {
    const g = s("g", { class: "row", tabindex: "-1", role: "button", "data-id": r.id }), p = { g, hit: s("rect", { class: "hit" }), name: s("text", { class: "name" }), days: s("text", { class: "days" }), open: s("text", { class: "open" }, "Open record"), band: s("rect", { class: "band" }), cuts: s("path", { class: "cuts" }), edge: s("rect", { class: "edge" }), end: s("text", { class: "end" }), value: s("tspan", { class: "value" }), act: s("tspan", { class: "act", dx: 8 }, "Compare"), none: s("g", { class: "none" }), now: null };
    p.end.append(p.value, p.act); g.append(p.hit, p.band, p.cuts, p.edge, p.name, p.days, p.open, p.end, p.none); rowsG.append(g);
    g.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") onpoint(r.id); }); g.addEventListener("pointerleave", () => onpoint(null));
    g.addEventListener("focus", () => { focus = r.id; if (g.matches(":focus-visible")) onpoint(r.id); }); g.addEventListener("blur", () => onpoint(null));
    g.addEventListener("click", () => onpick(r.id));
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return onpick(r.id); }
      const i = order.indexOf(r.id), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: order.length - 1 }[e.key];
      if (to === undefined) return; e.preventDefault(); const next = marks.get(order[Math.max(0, Math.min(order.length - 1, to))]); g.setAttribute("tabindex", "-1"); next.g.setAttribute("tabindex", "0"); next.g.focus();
    });
    marks.set(r.id, p); return p;
  }

  /** The place of every row in one arrangement. The two chosen rows have room for a second line.
      A hospital with nothing to draw has no row of its own: those at zero share one line of names, and those not published another. */
  function lay(rows, kind, shape, box, chosen = []) {
    const k = (box.right - box.left) / MOST, longest = Math.max(...rows.map((r) => r.restraint.hours ?? 0)), th0 = (60 * THICK * longest) / (MOST * .94), scale = shape === "hours" ? (60 * k * THICK) / th0 : k;
    const v = (r) => r[kind][shape], sorted = [...rows].sort((a, b) => (v(a) === null) - (v(b) === null) || v(b) - v(a) || b[kind].days - a[kind].days || a.name.localeCompare(b.name));
    let y = TOP; const at = new Map();
    for (const r of sorted.filter((r) => r[kind].hours)) {
      const d = r[kind], known = d.hours !== null, th = known ? (shape === "hours" ? th0 : d.days * THICK) : 0, high = box.phone ? Math.max(42, th + 30) : Math.max(chosen.includes(r.id) && known ? 42 : 19, th + 6);
      at.set(r.id, { y, high, th, len: known ? v(r) * scale : 0, mid: box.phone ? y + 23 + Math.max(th, 8) / 2 : y + high / 2 }); y += high;
    }
    const heads = []; for (const [id, some] of [["zero", sorted.filter((r) => r[kind].hours === 0)], ["lost", sorted.filter((r) => r[kind].hours === null)]]) {
      if (!some.length) continue; const high = box.phone ? 40 : 24, end = box.wall && y < (box.low ?? 0) + 12 ? box.wall : box.width - (box.phone ? 12 : 40), gap = box.phone ? 22 : 26; y += heads.length ? (box.phone ? 6 : 0) : box.phone ? 14 : 12; heads.push({ id, y, mid: y + high / 2 }); if (box.phone) y += 26;
      let x = box.left; for (const r of some) { const wide = width(r.short, true); if (x > box.left && x + wide > end) { x = box.left; y += high; } at.set(r.id, { y, high, th: 0, len: 0, mid: y + high / 2, run: true, x, wide }); x += wide + gap; } y += high;
    }
    return { at, sorted, heads, foot: y, scale, k, th0 };
  }
  const areaOf = (ten, k) => 60 * ten * k * THICK;

  function draw({ rows, kind, shape, box, chosen, lit, travel, places }) {
    const plan = lay(rows, kind, shape, box, chosen), area = areaOf(box.ten, plan.k), { left, phone, pooled } = box; order = plan.sorted.map((r) => r.id); if (!order.includes(focus)) focus = order[0];
    const byHours = shape === "hours", turn = `${kind}.${shape}.${order}`; svg.setAttribute("aria-label", `${order.length} hospitals, ${byHours ? "most hours" : "most minutes per patient day"} first`);
    // the scale: a line goes down as far as the last band that reaches it
    const ticks = byHours ? [0, 500, 1000] : [0, 1, 2], unit = byHours ? "hours" : "minutes", above = plan.sorted.filter((r) => (r[kind].minutes ?? 0) > pooled).at(-1);
    back.replaceChildren(...ticks.map((t, i) => {
      const x = left + t * plan.scale, reach = plan.sorted.filter((r) => plan.at.get(r.id).len >= x - left - .5).at(-1), end = reach ? plan.at.get(reach.id) : null;
      return s("g", {}, i ? s("line", { class: "tick", x1: x, x2: x, y1: TOP - 5, y2: end && !phone ? end.y + end.high : TOP + 1 }) : null, s("text", { class: "tickname", x, y: TOP - 10, "text-anchor": i ? "middle" : "start" }, !i && !byHours && pooled * plan.scale < 14 ? "" : i === ticks.length - 1 ? `${fmt.n(t)} ${unit}` : fmt.n(t)));
    }));
    front.replaceChildren(...plan.heads.map((a) => s("text", { class: "runhead", "data-run": a.id, x: phone ? left : left - 12, y: a.mid + 4.5, "text-anchor": phone ? "start" : "end" }, box.none[a.id])));
    if (!byHours && above) { const x = left + pooled * plan.scale, a = plan.at.get(above.id); front.append(s("path", { class: "mean", d: phone ? `M${x} 4V${TOP - 4}${plan.sorted.slice(0, plan.sorted.indexOf(above) + 1).map((r) => { const p = plan.at.get(r.id); return `M${x} ${p.mid - p.th / 2 - 3}v${p.th + 6}`; }).join("")}` : `M${x} 4V${a.y + a.high}` }), s("text", { class: "meanname", x: x + 6, y: 13 }, `${two(pooled)}, ${box.whose} together`)); }
    // rows
    const from = new Map(), held = rowsG.contains(document.activeElement) ? document.activeElement : null;
    for (const r of plan.sorted) {
      const p = marks.get(r.id) ?? make(r), t = plan.at.get(r.id), d = r[kind], known = d.hours !== null, slot = r.id === chosen[0] ? "a" : r.id === chosen[1] ? "b" : null;
      p.g.setAttribute("class", `row${slot ? ` ${slot}` : ""}${known ? "" : " lost"}${t.run ? " run" : ""}${lit ? (lit(r) ? " lit" : slot ? "" : " dim") : ""}`); p.g.setAttribute("tabindex", r.id === focus ? "0" : "-1"); rowsG.append(p.g);
      p.name.textContent = phone || !box.full || t.run ? r.short : r.name; p.days.textContent = slot && known && !t.run ? daysOf(d.days) : ""; for (const e of [p.name, p.days, p.open]) e.setAttribute("text-anchor", phone || (t.run && e === p.name) ? "start" : "end"); p.gap = slot ? width(p.name.textContent, true) + 12 : 0; p.two = !!slot && known && !phone && !t.run; p.run = t.run ? t : null;
      p.value.textContent = !known ? "not published" : byHours ? hoursOf(d.hours, slot ? places : 1) : slot && places > 2 && d.minutes ? fmt.n(d.minutes, places) : two(d.minutes);
      p.g.setAttribute("aria-label", `${r.name}: ${known ? `${two(d.minutes)} minutes per patient day, ${hoursOf(d.hours)} hours over ${daysOf(d.days)}` : "not published"}. ${slot ? "Open its record" : "Compare"}`);
      p.none.replaceChildren(...(known ? [] : [gapMark("unreported", 13)]));
      const goal = { y: t.y, high: t.high, th: t.th, len: t.len, mid: t.mid }; from.set(r.id, p.now ?? { ...goal, len: 0 }); p.goal = goal; p.hours = d.hours ?? 0;
    }
    if (held && document.activeElement !== held) held.focus({ preventScroll: true });
    const tall = Math.max(plan.foot, box.low ?? 0) + 8; svg.setAttribute("width", box.width); svg.setAttribute("height", Math.max(+svg.getAttribute("height") || 0, tall));
    cancelAnimationFrame(frame);
    const step = (f) => {
      for (const r of plan.sorted) {
        const p = marks.get(r.id), a = from.get(r.id), b = p.goal, n = {}; for (const k of ["y", "high", "mid", "th", "len"]) n[k] = a[k] + (b[k] - a[k]) * f;
        // the same hours in a new shape: the area holds all the way
        const full = b.th * b.len; if (f < 1 && a.len > 0 && full > 0 && Math.abs(a.th * a.len / full - 1) < .02) { n.len = a.len ** (1 - f) * b.len ** f; n.th = full / n.len; }
        p.now = n; place(p, n, box, area);
      }
    };
    const settle = () => { svg.classList.remove("moving"); svg.setAttribute("height", tall); };
    if (still.matches || !travel || first) { step(1); settle(); }
    else { const t0 = performance.now(); svg.classList.toggle("moving", !first && turn !== was); const go = (now) => { const t = Math.min(1, Math.max(0, (now - t0) / MOVE)); step(ease(t)); if (t < 1) frame = requestAnimationFrame(go); else settle(); }; step(0); frame = requestAnimationFrame(go); }
    first = false; was = turn; return plan;
  }

  function place(p, n, box, area) {
    const { left, phone } = box, top = n.mid - n.th / 2, nx = p.run ? p.run.x : phone ? left : left - 12, ny = p.run ? n.mid + 4.5 : phone ? n.y + 16 : p.two ? n.mid - 3 : n.mid + 4.5, x2 = phone ? left + p.gap : nx, y2 = phone ? ny : n.mid + 14, a = phone ? 4 : 16;
    if (p.run) put(p.hit, { x: p.run.x - 8, y: n.y, width: p.run.wide + 16, height: n.high }); else put(p.hit, { x: a, y: n.y, width: (box.wall && n.y >= box.wallY ? box.wall : box.width - a) - a, height: n.high }); put(p.band, { x: left, y: top, width: n.len, height: n.th }); put(p.edge, { x: left - 1.5, y: top, width: n.len >= 1 || p.g.classList.contains("lost") ? 0 : 1.5, height: n.th });
    put(p.name, { x: nx, y: ny }); put(p.days, { x: x2, y: y2 }); put(p.open, { x: x2, y: p.g.classList.contains("lost") && !phone ? -99 : y2 }); put(p.end, { x: left + n.len + (p.g.classList.contains("lost") ? 20 : 8), y: n.mid + 4.5 }); p.none.setAttribute("transform", `translate(${left},${(n.mid - 6.5).toFixed(1)})`);
    p.cuts.setAttribute("d", cuts(p.hours, box.ten, area, left, top, n.len, n.th));
  }

  /** One band to scale, with a name on its length, its thickness and one of its pieces. */
  function key(el, { shape, box, held }) {
    const plan = box.plan, area = areaOf(box.ten, plan.k), hours = shape === "hours", side = Math.sqrt(area), days = 50000, { full, phone } = box, th = hours ? plan.th0 : days * THICK, x = 1, y = 24, len = 9 * area / side, all = len * th / area * box.ten, d = cuts(all, box.ten, area, x, y, len, th), lanes = lanesOf(th, area), pw = area / (th / lanes), ph = th / lanes, mid = y + th / 2, foot = y + th + 21;
    const inline = full || (phone && box.width >= 380);
    const say = (o, t, b) => s("text", o, s("tspan", { class: "k" }, t), ` ${b}`);
    el.replaceChildren(s("path", { class: "dim", d: `M${x} 16.5h${len}M${x} 13v7M${x + len} 13v7` }), s("rect", { class: "band", x, y, width: len, height: th }), s("path", { class: "cuts", d }), s("rect", { class: "piece", x, y: y + th - ph, width: pw, height: ph }), s("path", { class: "dim", d: `M${x + pw / 2} ${y + th}v11h9` }),
      say({ x: 0, y: 9 }, "Length", hours ? "hours in the year" : "minutes per patient day"), say({ x: x + pw / 2 + 13, y: foot - 5 }, "Piece", `${box.ten} hours ${held}`),
      ...(hours ? [] : [s("path", { class: "dim", d: `M${x + len + 9.5} ${y}v${th}M${x + len + 6} ${y}h7M${x + len + 6} ${y + th}h7` }), ...(inline ? [say({ x: x + len + 20, y: mid + 4.5 }, "Thickness", `${fmt.n(days)} patient days`)] : [say({ x: x + len + 20, y: mid - (phone ? 9 : 3) }, "Thickness", ""), s("text", { x: x + len + 20, y: mid + (phone ? 10 : 13) }, `${fmt.n(days)} patient days`)])]));
    put(el, { width: hours ? 200 : Math.ceil(x + len + 24 + width(` ${fmt.n(days)} patient days`) + (inline ? width("Thickness", true) : 0)), height: Math.ceil(foot + 2), "aria-label": hours ? `Length is hours in the year. Each piece is ${box.ten} hours ${held}.` : `Length is minutes per patient day. Thickness is patient days. Each piece is ${box.ten} hours ${held}.` });
  }
  return { draw, lay, key, node: (id) => marks.get(id)?.g, light(id) { for (const [k, p] of marks) p.g.classList.toggle("at", k === id); }, nameWidth: (rows, full) => Math.max(width("104,091 patient days"), ...rows.map((r) => width(full ? r.name : r.short, true))) };
}
