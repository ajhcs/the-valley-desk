// The area represents the published lump sum due. Annual lines determine its internal division.
import { s } from "../shared/page.js";
export const YEARS = ["2018", "2019", "2020", "2021", "2022"];
const ctx = document.createElement("canvas").getContext("2d");
export const wide = (t, px, weight = 600) => { ctx.font = `${weight} ${px}px "IBM Plex Sans"`; return ctx.measureText(t).width; };
const ease = (v) => (v < .5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2);

/** Use reported cents for the five annual weights. A rounding difference belongs in the record. */
export function split(r, x, y, w, h, { down = false } = {}) {
  const amounts = YEARS.map(k => Math.round(100 * r[`y${k}`]));
  const total = amounts.reduce((a, b) => a + b, 0) || 1;
  let at = 0;
  return amounts.map(value => {
    const length = (down ? h : w) * value / total;
    const part = down ? [x, y + at, w, length] : [x + at, y, length, h];
    at += length;
    return part;
  });
}
const whole = (r) => r.lump;
/** The payments under a thirtieth of the money in view, when there are enough of them to be worth a sheet of their own. */
export function smaller(rows) { const all = d3.sum(rows, whole), out = rows.filter((r) => whole(r) > 0 && whole(r) < all / 30); return out.length > 3 ? out : []; }
/** Payments too small to press even there. The limit is a share of the money, so the same ones are joined however wide the sheet is. */
export function smallest(rows, keep) { const all = d3.sum(rows, whole), tiny = rows.filter((r) => whole(r) > 0 && !keep.includes(r.id) && whole(r) < all * .0013); return tiny.length > 1 ? tiny : []; }
/** only: the sheet of the smaller payments. */
export function layout(rows, W, H, keep, { ratio, only = false }) {
  const few = smaller(rows), paid = only ? few : rows.filter((r) => whole(r) > 0), all = d3.sum(paid, whole), per = (W * H) / all, rest = only || !few.length ? smallest(rows, keep) : few.filter((r) => !keep.includes(r.id));
  const kids = paid.filter((r) => !rest.includes(r)).sort((a, b) => whole(b) - whole(a));
  if (rest.length) { const sum = { id: "rest", rows: rest, lump: d3.sum(rest, (r) => r.lump) }; for (const y of YEARS) sum[`y${y}`] = d3.sum(rest, (r) => r[`y${y}`]); kids.splice(kids.length - (only ? 0 : kids.filter((r) => few.includes(r)).length), 0, sum); } // a small chosen payment stands last, at the edge
  const t = d3.treemap().size([W, H]).tile(d3.treemapSquarify.ratio(ratio))(d3.hierarchy({ kids }, (d) => d.kids).sum((d) => (d.kids ? 0 : d.lump)));
  return { per, leaves: t.leaves().map((n) => ({ r: n.data, x: n.x0, y: n.y0, w: n.x1 - n.x0, h: n.y1 - n.y0 })), rest };
}
export const box = (P) => { const q = P.slice(0, 5), x = Math.min(...q.map((p) => p[0])), y = Math.min(...q.map((p) => p[1])); return [x, y, Math.max(...q.map((p) => p[0] + p[2])) - x, Math.max(...q.map((p) => p[1] + p[3])) - y]; };
export function drawing(svg) {
  const below = s("g", { class: "fans" }), marks = s("g"), have = new Map(); svg.append(below, marks); let raf = 0;
  const make = (id) => { const o = { parts: Array.from({ length: 5 }, (_, i) => s("rect", { class: `part p${i}` })), cuts: s("path", { class: "cuts" }), edge: s("rect", { class: "edge" }), text: s("g", { class: "text" }), on: 0, cut: .45, P: null }; o.g = s("g", { class: "pay", "data-id": id }, o.parts, o.cuts, o.edge, o.text); marks.append(o.g); have.set(id, o); return o; };
  const paint = (o) => {
    const b = box(o.P); o.g.style.opacity = o.on; o.parts.forEach((e, i) => { const [x, y, w, h] = o.P[i]; for (const [k, v] of [["x", x], ["y", y], ["width", w > 0 ? w + (i < 4 && !o.down && o.P[i + 1][2] > 0 ? 1.5 : 0) : 0], ["height", Math.max(0, h)]]) e.setAttribute(k, v.toFixed(2)); });
    const thin = Math.min(b[2], b[3]);
    o.cuts.setAttribute("d", o.P.slice(1, 5).map((p) => (p[2] < .4 || p[3] < .4 ? "" : o.down ? `M${p[0]} ${p[1]}h${p[2]}` : `M${p[0]} ${p[1] + p[3]}v${-p[3] * o.cut}`)).join(""));
    for (const [k, v] of [["x", b[0]], ["y", b[1]], ["width", b[2]], ["height", b[3]]]) o.edge.setAttribute(k, Math.max(0, v).toFixed(2)); o.edge.classList.toggle("fine", thin < 24); o.edge.classList.toggle("small", thin < 9);
    o.text.setAttribute("transform", `translate(${b[0].toFixed(1)} ${b[1].toFixed(1)})`);
  };
  /** goal: id -> { P, down, cut, kind }. What is not in it fades where it stands. */
  function set(goal, move, done) {
    cancelAnimationFrame(raf); const from = new Map();
    for (const [id, t] of goal) { let o = have.get(id); if (!o) { o = make(id); o.P = t.from ?? t.P; o.cut = t.cut; } o.down = t.down; o.g.setAttribute("class", `pay ${t.kind}`); marks.append(o.g); }
    for (const [id, o] of have) from.set(id, { P: o.P, on: o.on, cut: o.cut });
    const at = (f) => { for (const [id, o] of have) { const a = from.get(id), t = goal.get(id); o.on = a.on + ((t ? 1 : 0) - a.on) * Math.min(1, f * 1.6); if (t) { o.P = f === 1 ? t.P : a.P.map((p, i) => p.map((v, j) => v + (t.P[i][j] - v) * f)); o.cut = a.cut + (t.cut - a.cut) * f; } paint(o); } };
    const end = () => { at(1); for (const [id, o] of have) if (!goal.has(id)) { o.g.remove(); have.delete(id); } svg.classList.remove("moving"); done?.(); };
    const same = [...goal].every(([id, g]) => from.get(id).on === 1 && g.P.every((p, i) => p.every((v, k) => Math.abs(v - from.get(id).P[i][k]) < .5))) && [...have.keys()].every((id) => goal.has(id));
    if (!move || same) return end(); // only the choice changed: nothing travels, and no word goes out
    svg.classList.add("moving"); const t0 = performance.now(), step = (now) => { const v = Math.min(1, (now - t0) / 620); if (v < 1) { at(ease(v)); raf = requestAnimationFrame(step); } else end(); }; at(0); raf = requestAnimationFrame(step);
  }
  return { set, have, fans: below, box };
}
