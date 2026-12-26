/* The wards. Each count is a room: two rows of beds with their heads to the walls and an aisle between. A room is as long as its count.
   Between two walls stands a whole number of beds, each close to `unit` beds, so no bed is ever cut and the length stays exact. */
import { s } from "../shared/page.js";
const f1 = (v) => Math.round(v * 10) / 10, f = (v) => v.toLocaleString("en-US"), sum = (a) => a.reduce((x, y) => x + y, 0), clamp = (v) => Math.max(0, Math.min(1, v));
const box = (x, y, w, h, r) => { r = Math.max(0, Math.min(r, w / 2, h / 2)); const [a, b, c, d] = [f1(x), f1(y), f1(w - 2 * r), f1(h - 2 * r)], q = f1(r); return `M${f1(a + r)} ${b}h${c}q${q} 0 ${q} ${q}v${d}q0 ${q} ${-q} ${q}h${-c}q${-q} 0 ${-q} ${-q}v${-d}q0 ${-q} ${q} ${-q}Z`; };
export const STEPS = [1, 2, 5, 10, 25, 50, 100];
/** How far the number of beds drawn is from count / unit, once it is made whole. */
const off = (n, unit) => (n > 0 ? Math.max(1, n / unit < 3 ? Math.ceil(n / unit - .35) : Math.round(n / unit)) - n / unit : 0);
/** A row ready to draw: rooms are the counts between walls. */
export const row = ({ rooms, idle, cribs, ...rest }, unit) => ({ rooms, idle, cribs, dr: rooms.map((n) => off(n, unit)), di: off(idle, unit), dc: off(cribs, unit), ...rest });

/** Paths for `count` beds standing between two points, in px. up: heads at the top. */
export function beds(from, to, count, { y, h, up, kind = "bed" }) {
  const out = { body: "", pillow: "", fold: "" }, len = to - from; if (len < .3 || !(count > 0)) return out;
  const gap = Math.min(4, Math.max(1.5, (len / count) * .16)), p = (len + gap) / count, small = kind === "crib", hh = small ? h * .5 : h, top = up ? y : y + h - hh, ph = Math.max(3, hh * .17), py = up ? top + hh * .09 : top + hh * .91 - ph, inset = kind === "idle" ? .75 : 0;
  for (let i = 0; i < Math.min(count - 1e-6, 600); i++) {
    const l = from + i * p, whole = p - gap, w = Math.min(whole, to - l); if (w < .3) continue; const pw = whole * .68, px = l + (whole - pw) / 2, pr = Math.min(px + pw, l + w - .8);
    out.body += box(l + inset, top + inset, Math.max(.3, w - 2 * inset), hh - 2 * inset, Math.min(3, p * .14)); if (pr - px > .8) out.pillow += box(px, py, pr - px, ph, 2); if (!small && w > 1) out.fold += `M${f1(l)} ${f1(up ? top + hh * .36 : top + hh * .64)}h${f1(w)}`;
  }
  return out;
}
/** Whether the words for the smaller counts fit in the aisle, left of their line. */
export const inAisle = (u, k) => Math.min(u.x, u.y) * k > u.text.length * 7 + 14;
const text = (c) => s("text", { class: c }), PARTS = ["body", "idle", "crib", "fold", "pillow", "ipillow", "wall", "parts", "casing", "rule", "gone"];
function makeRow(c) { const g = s("g", { class: `row ${c}` }), e = { g }; for (const k of PARTS) g.append((e[k] = s("path", { class: k }))); g.append((e.hospital = text("hospital")), (e.num = text("num")), (e.sub = text("sub"))); return e; }

/** wards(svg, place): place(id, x, y, opacity) moves the page's own label with its room. */
export function wards(svg, place) {
  const live = new Map(); let now = null, frame = 0;
  const get = (id) => { let w = live.get(id); if (!w) { const g = s("g", { class: "ward", "data-ward": id }), rows = [makeRow("a"), makeRow("b")], more = text("more"), dim = s("path", { class: "dim" }), tline = s("path", { class: "dim" }), tmore = text("more"), touch = s("rect", { class: "touch" }), floor = s("path", { class: "floor" }); g.append(touch, floor, ...rows.map((r) => r.g), dim, tline, more, tmore); svg.append(g); live.set(id, (w = { id, g, rows, more, dim, tline, tmore, floor, touch, at: null })); } return w; };
  function paint(w, t, G) {
    const { x0, k, h, head, aisle, unit, right, small } = G, top = t.y + head, seen = clamp(t.f * 2.5); w.g.classList.toggle("is-on", !!t.on); w.g.classList.toggle("is-off", !!t.off); place(w.id, x0 - (G.side ?? 0), t.y + (G.drop ?? 0), seen);
    for (const [n, v] of Object.entries({ x: x0 - 8, y: t.y, width: right - x0 + 16, height: head + 2 * h + aisle + 10 })) w.touch.setAttribute(n, f1(v));
    const ends = t.rows.map((r) => (r.gone ? null : (sum(r.rooms) + r.idle + r.cribs) * t.f * k)), ya = top, yb = top + h + aisle;
    t.rows.forEach((r, i) => {
      const e = w.rows[i], up = i === 0, y = up ? ya : yb, o = { y, h, up }, put = (n, d) => e[n].setAttribute("d", d), x = ends[i] ?? 0, wall = up ? y - 5 : y + h + 5, all = { body: "", pillow: "", fold: "" }, cuts = []; e.g.setAttribute("transform", `translate(${f1(x0)} 0)`);
      e.hospital.textContent = r.hospital;
      e.hospital.setAttribute("y", f1(up ? y - (G.flat ? 5 : 12) : y + h + (G.flat ? 15 : 21)));
      e.hospital.style.opacity = seen;
      let at = 0; r.rooms.forEach((n, j) => { const a = at * t.f * k, z = (at + n) * t.f * k, next = sum(r.rooms.slice(j + 1)) > .5, room = Math.min(4.5, (z - a) / 5), b = beds(a + (j ? room : 0), z - (next ? room : 0), (n / unit + r.dr[j]) * t.f, o); for (const p in all) all[p] += b[p]; if (next && n > .5 && z > 9) cuts.push(z); at += n; });
      const s1 = at * t.f * k, s2 = s1 + r.idle * t.f * k, b = beds(s1 + 2, s2, (r.idle / unit + r.di) * t.f, { ...o, kind: "idle" }), c = beds(s2 + 2, s2 + r.cribs * t.f * k, (r.cribs / unit + r.dc) * t.f, { ...o, kind: "crib" });
      put("body", all.body); put("fold", all.fold); put("pillow", all.pillow + c.pillow); put("idle", b.body); put("ipillow", b.pillow); put("crib", c.body);
      put("wall", x > 1 && !G.flat ? `M-5.500 ${f1(up ? y + h : y)}V${f1(wall)}H${f1(x + 5.5)}V${f1(y + (up ? h * .35 : h * .65))}` : ""); put("parts", cuts.map((v) => `M${f1(v)} ${f1(G.flat ? (up ? y + 1 : y + h - 1) : wall)}V${f1(up ? y + h : y)}`).join(""));
      const has = r.ref !== null && !r.gone && t.f === 1, rx = has ? r.ref * k : 0, end = Math.max(x, rx); put("rule", has && Math.abs(rx - x) > 1 ? `M${f1(rx)} ${f1(y - 2)}V${f1(y + h + 2)}${x < rx ? `M${f1(x + 9)} ${f1(y + h / 2)}H${f1(rx)}` : ""}` : ""); put("casing", x > rx ? e.rule.getAttribute("d") : "");
      put("gone", r.gone && !G.flat ? `M0 ${f1(y + 8)}V${f1(y)}H8M${f1(h)} ${f1(y)}h8v8M0 ${f1(y + h - 8)}v8h8M${f1(h)} ${f1(y + h)}h8v-8` : "");
      const tx = r.gone ? (G.flat ? 0 : h + 20) : end + (G.flat ? 11 : 15), mid = y + h / 2, lines = !r.sub ? [] : G.beside || small ? [r.sub[0]] : [`${r.sub[0]} ${r.sub[1]}`, r.sub[2]], lift = G.beside ? 0 : lines.length * 8; e.num.style.opacity = e.sub.style.opacity = seen;
      e.num.replaceChildren(r.gone || f(r.n)); if (!r.gone && !(lines.length && G.beside) && !(G.flat && !t.unit)) e.num.append(s("tspan", { dx: 5, class: "u" }, r.n === 1 ? "bed" : "beds")); e.num.classList.toggle("is-word", !!r.gone); e.num.setAttribute("x", f1(tx)); e.num.setAttribute("y", f1(mid + (G.flat ? 4.5 : small ? 6 : 8) - lift));
      const sx = tx + (G.flat ? f(r.n ?? 0).length * 7.6 + 8 + (t.unit && !lines.length ? 34 : 0) : G.beside ? f(r.n ?? 0).length * 13 + 8 : 0); e.sub.replaceChildren(...lines.map((l, j) => s("tspan", { x: f1(sx), y: f1(G.flat ? mid + 4.5 : G.beside ? mid + 7 : mid + (small ? 14 : 9) + j * 16) }, l)));
    });
    const [p, q] = ends, both = p !== null && q !== null, lo = Math.min(p, q), hi = Math.max(p, q), my = (ya + h + yb) / 2, shown = both && !t.off && !G.flat, step = p >= q ? yb - 5 : ya + h + 5;
    w.floor.setAttribute("transform", `translate(${f1(x0)} 0)`); w.floor.setAttribute("d", both && hi > 1 ? `M-5.500 ${f1(ya - 5)}H${f1(p + 5.5)}V${f1(step)}H${f1(q + 5.5)}V${f1(yb + h + 5)}H-5.500Z` : ends.map((x, i) => (x > 1 ? `M-5.500 ${f1(i ? yb - 5 : ya - 5)}H${f1(x + 5.5)}V${f1(i ? yb + h + 5 : ya + h + 5)}H-5.500Z` : "")).join(""));
    w.dim.setAttribute("d", shown && hi - lo > 3 ? `M${f1(lo)} ${f1(my - 5)}v10M${f1(lo)} ${f1(my)}H${f1(hi)}M${f1(hi)} ${f1(my - 5)}v10` : ""); w.dim.setAttribute("transform", `translate(${f1(x0)} 0)`); w.dim.setAttribute("class", `dim ${p > q ? "a" : "b"}`);
    w.more.textContent = shown ? t.more : ""; w.more.style.opacity = seen; w.more.setAttribute("x", f1(x0 + hi + 15)); w.more.setAttribute("y", f1(my + 4.5)); w.more.setAttribute("class", `more ${p > q ? "a" : p < q ? "b" : ""}`);
    other(w, t, G, my, yb + h + 23, seen);
  }
  /** The smaller counts that put the other hospital ahead. They always lie left of the gap, so they stand in the same aisle; words that do not fit there go under the room. */
  function other(w, t, G, my, foot, seen) {
    const u = t.off || t.f < 1 ? null : t.turn, c = u ? (u.x > u.y ? "a" : u.y > u.x ? "b" : "") : ""; w.tline.style.opacity = w.tmore.style.opacity = seen; if (!u) { w.tline.setAttribute("d", ""); w.tmore.textContent = ""; return; }
    const lo = Math.min(u.x, u.y) * G.k, hi = Math.max(u.x, u.y) * G.k - 4; w.tline.setAttribute("transform", `translate(${f1(G.x0)} 0)`); w.tline.setAttribute("class", `dim ${c}`); w.tline.setAttribute("d", `M${f1(lo)} ${f1(my - 5)}v10${hi - lo > 3 ? `M${f1(lo)} ${f1(my)}H${f1(hi)}M${f1(hi)} ${f1(my - 5)}v10` : ""}`);
    w.tmore.textContent = u.text; w.tmore.setAttribute("class", `more ${c}`); const fits = inAisle(u, G.k); w.tmore.setAttribute("text-anchor", fits ? "end" : "start"); w.tmore.setAttribute("x", f1(fits ? G.x0 + lo - 10 : G.x0)); w.tmore.setAttribute("y", f1(fits ? my + 4.5 : foot + 20));
  }
  const mix = (a, b, t) => a + (b - a) * t, many = (a, b, t) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => mix(a[i] ?? 0, b[i] ?? 0, t)), ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2), part = (t, a, b) => ease(clamp((t - a) / (b - a)));
  const between = (a, b, t) => (t === 1 ? b : { ...b, rooms: many(a.rooms, b.rooms, t), dr: many(a.dr, b.dr, t), idle: mix(a.idle, b.idle, t), di: mix(a.di, b.di, t), cribs: mix(a.cribs, b.cribs, t), dc: mix(a.dc, b.dc, t) });
  /** target: { G, wards: [{ id, y, rows, more, on, off }], twin: { new id: the id it is the same room as } }. A room that leaves rolls its beds up to the wall, the shared room walks to its new place, and the new rooms roll theirs out. */
  function go(target, ms) {
    cancelAnimationFrame(frame); const from = new Map([...live].filter(([, w]) => w.at).map(([id, w]) => [id, w.at])), G0 = now ?? target.G, ids = new Set(target.wards.map((w) => w.id)), turn = target.wards.some((t) => !from.has(t.id)) && from.size > 0;
    const plan = target.wards.map((t, i) => { const w = get(t.id), a = from.get(t.id) ?? from.get(target.twin?.[t.id]); svg.append(w.g); return { w, a: a ?? { ...t, f: ms ? 0 : 1 }, b: { ...t, f: 1 }, how: a ? "move" : "come", i }; });
    const taken = new Set(target.wards.filter((t) => !from.has(t.id)).map((t) => target.twin?.[t.id]));
    for (const [id, w] of live) if (!ids.has(id)) { const a = from.get(id); if (!a || !ms || taken.has(id)) { w.g.remove(); live.delete(id); place(id, 0, 0, null); } else { svg.prepend(w.g); plan.push({ w, a, b: { ...a, f: 0 }, how: "go" }); } }
    const t0 = performance.now(), T = target.G;
    const step = (time) => {
      const raw = ms ? clamp((time - t0) / ms) : 1, t = turn ? part(raw, .2, .78) : ease(raw); now = raw === 1 ? T : { ...T, ...Object.fromEntries(["k", "h", "head", "aisle", "x0", "unit", "side", "drop"].map((n) => [n, mix(G0[n] ?? 0, T[n] ?? 0, t)])) };
      for (const { w, a, b, how, i } of plan) {
        const u = how === "come" ? part(raw, i ? .5 : .32, 1) : how === "go" ? part(raw, 0, .42) : t; w.at = { ...b, y: how === "move" ? mix(a.y, b.y, t) : b.y, f: mix(a.f, b.f, u), rows: how === "move" ? b.rows.map((r, j) => between(a.rows[j], r, t)) : b.rows }; paint(w, w.at, now);
        if (how === "go" && raw === 1) { w.g.remove(); live.delete(w.id); place(w.id, 0, 0, null); }
      }
      if (raw < 1) frame = requestAnimationFrame(step); else svg.dataset.still = "1";
    };
    delete svg.dataset.still; if (ms) frame = requestAnimationFrame(step); else step(t0);
  }
  return { go };
}
