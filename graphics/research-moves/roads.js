// One institution is a road through the years that people join and leave. All of them together are rows of people, in and out.
import { s, h } from "../shared/page.js";
import { brief, full } from "./data.js";

const r1 = (v) => Math.round(v * 10) / 10;
let grads = 0;
const says = (m) => `${m.brief}, ${full(m.from)} to ${full(m.to)}`;
const mark = (m, cls, ...kids) => s("g", { class: `move ${cls}${m.lab ? " lab" : ""}`, role: "button", tabindex: "-1", "data-move": m.id, "data-key": m.id, "aria-label": says(m) }, ...kids);
/** Every institution, its name in the middle: incoming transitions on the left and outgoing transitions on the right. Each dot represents a transition. */
export function region(places, W, H, { phone, onplace }) {
  const high = phone ? 4 : 2, middle = phone ? 8 : W < 1000 ? 210 : 330, most = Math.max(...places.flatMap((p) => [p.in.length, p.out.length])), count = phone ? 0 : 58, half = (W - middle) / 2;
  const step = Math.min(phone ? 8.5 : 11, (half - count - 8) / Math.ceil(most / high)), R = Math.min(step * .41, 4.4), title = phone ? 25 : 0, body = high * step, gap = phone ? 13 : Math.max(5, Math.min(15, (H - 8) / places.length - body)), mid = W / 2;
  const svg = s("svg", { id: "region", class: "roads", width: W }), ways = s("g", { id: "ways" }), list = h("div", { id: "places" }), spot = new Map(); let y = phone ? 0 : 6;
  /* neighbors stand nearest the name, then those with a running grant, then those starting a lab */
  const order = (l) => [...l].sort((a, b) => (b.kind === "within") - (a.kind === "within") || a.lab - b.lab || a.date.localeCompare(b.date));
  for (const p of places) {
    const top = y + title, cy = top + body / 2;
    for (const way of ["in", "out"]) order(p[way]).forEach((m, k) => {
      const q = way === "in" ? -1 : 1, x = mid + q * (middle / 2 + (Math.floor(k / high) + .5) * step), yy = p[way].length <= high / 2 ? cy : top + (k % high + .5) * step, near = m.kind === "within"; spot.set(`${way}${m.id}`, [x, yy]);
      svg.append(mark(m, `${way}${near ? " near" : ""}`, s("circle", { class: "dot", cx: r1(x), cy: r1(yy), r: r1(R) }), s("rect", { class: "hit", x: r1(x - step / 2), y: r1(yy - step / 2), width: r1(step), height: r1(step) })));
    });
    const n = (k) => p[k].length, reach = (k) => Math.ceil(n(k) / high) * step, tall = body + title + gap;
    list.append(h("button", { type: "button", class: "place", "data-place": p.id, "data-key": `place-${p.id}`, "aria-label": `${full(p.id)}: ${n("in")} incoming, ${n("out")} outgoing. Open.`, style: { top: `${r1(phone ? y - 4 : cy - tall / 2)}px`, height: `${r1(tall)}px`, "--middle": `${middle}px` }, onclick: () => onplace(p.id) },
      h("span", { class: "n in", style: phone ? {} : { right: `${r1(W / 2 + middle / 2 + reach("in") + 9)}px` } }, String(n("in"))), h("span", { class: "who" }, W < 1000 && !phone || full(p.id).length > 40 ? brief(p.id) : full(p.id)), h("span", { class: "n out", style: phone ? {} : { left: `${r1(W / 2 + middle / 2 + reach("out") + 9)}px` } }, String(n("out")))));
    y += tall;
  }
  /* someone who moved between two of these stands in both rows; the way between shows when they are pointed at */
  for (const p of places) for (const m of p.out) { const a = spot.get(`out${m.id}`), b = spot.get(`in${m.id}`); if (m.kind !== "within" || !a || !b) continue; const id = `g${++grads}`, bow = 46;
    const d = `M${r1(a[0])} ${r1(a[1])}C${r1(a[0] + bow)} ${r1(a[1] + (b[1] - a[1]) * .5)} ${r1(b[0] - bow)} ${r1(b[1] - (b[1] - a[1]) * .5)} ${r1(b[0])} ${r1(b[1])}`;
    ways.append(s("g", { class: "way", "data-of": m.id }, s("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: a[0], x2: b[0], y1: a[1], y2: b[1] + .01 }, s("stop", { offset: ".3", class: "from" }), s("stop", { offset: ".7", class: "to" })), s("path", { class: "halo", d }), s("path", { class: "strand", d, stroke: `url(#${id})` }))); }
  svg.prepend(ways); svg.setAttribute("height", Math.ceil(y)); svg.setAttribute("viewBox", `0 0 ${W} ${Math.ceil(y)}`);
  return [svg, list];
}

/** One institution: the road runs up the page, the latest year first; every ramp has its name. */
export function one(p, W, { phone, order }) {
  const pitch = phone ? 70 : 30, mid = Math.round(W / 2), arm = phone ? 22 : W < 1000 ? 44 : 58, el = h("div", { id: "one", style: { "--mid": `${mid}px`, "--arm": `${arm}px` } }), svg = s("svg", { class: "roads tall", width: W }), marks = s("g");
  const ys = [...new Set([...p.in, ...p.out].map((m) => m.date.slice(0, 4)))].sort().reverse(); let y = 34;
  const signs = [];
  for (const yr of ys) {
    signs.push([yr, y]); y += 32; const start = y; let used = 0;
    for (const way of ["in", "out"]) { const l = p[way].filter((m) => m.date.startsWith(yr)).sort((a, b) => b.date.localeCompare(a.date) || a.brief.localeCompare(b.brief)); used = Math.max(used, l.length);
      l.forEach((m, k) => { const Yk = start + k * pitch + pitch / 2, q = way === "in" ? -1 : 1, tip = Yk + (way === "in" ? -11 : 11), dx = mid + q * arm;
        const d = way === "in" ? `M${dx} ${Yk}H${mid - 12}Q${mid} ${Yk} ${mid} ${tip}` : `M${mid} ${tip}Q${mid} ${Yk} ${mid + 12} ${Yk}H${dx}`;
        marks.append(s("g", { class: `move ${way}${m.lab ? " lab" : ""}`, "data-of": m.id }, s("path", { class: "strand", d }), s("circle", { class: "dot", cx: dx, cy: Yk, r: 5 })));
        el.append(order(m, way, Yk - pitch / 2, pitch)); }); }
    y = start + used * pitch + 12;
  }
  svg.append(marks, s("path", { class: "road", d: `M${mid} 12V${y}` }), s("path", { class: "ahead", d: `M${mid - 7} 14L${mid} 4L${mid + 7} 14` })); svg.setAttribute("height", y + 10); svg.setAttribute("viewBox", `0 0 ${W} ${y + 10}`);
  for (const [yr, t] of signs) el.append(h("h2", { class: "sign", style: { top: `${t}px` } }, yr));
  el.prepend(svg); el.style.height = `${y + 10}px`; return [el];
}
