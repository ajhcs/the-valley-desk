// The drawing. Each water is one level line through the years, with a mark on every day sampled, as large as the number of places sampled that day.
// Nothing on it stands for a level of anything. Time without a sample is the only thing with depth: a hollow, as deep as it is long.
// Folding brings every year onto one line of twelve months, and the days stack up from it.
import { s } from "../shared/page.js";
import * as D from "./data.js";

const FROM = 120, TO = 273, lerp = (a, b, t) => a + (b - a) * t, jan = (y) => Date.UTC(y, 0, 1) / 864e5, lenOf = (y) => jan(y + 1) - jan(y);
const pen = document.createElement("canvas").getContext("2d");
export const wide = (t, px = 13, w = 400) => { pen.font = `${w} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const still = matchMedia("(prefers-reduced-motion: reduce)"), ease = (t) => 1 - (1 - t) ** 3, set = (n, o) => { for (const k in o) n.setAttribute(k, typeof o[k] === "number" ? +o[k].toFixed(1) : o[k]); };
/** The hollows that are drawn: the longest two of a water. The line stays empty through the others. */
export const hollows = (rec) => [...rec.gaps].sort((a, b) => b.b - b.a - (a.b - a.a)).slice(0, 2);

export function sea(svg, on) {
  let G = null, goalG = null, M = null, cur = null, raf = 0, near = null, sides = [], axis, over = null;
  const layer = { back: s("g", { "aria-hidden": "true" }), sides: s("g"), axis: s("g") }; svg.append(layer.back, layer.sides, layer.axis);

  /* ---------- where everything belongs ---------- */
  const placeX = (c, d) => { const y = D.yearOf(d), p = c.years.get(y); return p ? p.x + (d - jan(y)) / lenOf(y) * p.w : null; };
  function layout(m, g) {
    const n = m.to - m.from + 1, W = g.w, open = m.year ? Math.max(Math.min(W * (g.phone ? .4 : .28), 330), W / n) : W / n, one = m.year ? (W - open) / (n - 1) : W / n, years = new Map(), spots = new Map(), c = { years, spots, k: m.fold ? 1 : 0 }; let x = g.x;
    for (let y = m.from; y <= m.to; y++) { const w = y === m.year ? open : one; years.set(y, { x, w }); x += w; }
    const most = Math.max(1, ...m.recs.flatMap((r, i) => r.days.map((d) => m.places(i, d) ?? 1))), unit = Math.min(g.phone ? 2.1 : 3, (g.band * .5) / Math.sqrt(most)); c.unit = Math.max(1.5, unit);
    m.recs.forEach((rec, i) => {
      const at = g.sides[i]; if (!m.fold) { for (const d of rec.days) spots.set(`${i}.${d}`, { x: placeX(c, d), y: at.line, r: c.unit * Math.sqrt(m.places(i, d) ?? 1) }); return; }
      // as many side by side as it takes for the fullest month to fit, so that every stack is a true height
      const mw = W / 12, full = Math.max(1, ...m.recs.flatMap((r) => r.months)), high = g.band - 34; let q = 0, across = 1; for (let k = 1; k < 30; k++) { const size = Math.min(g.phone ? 6 : 13, (mw * .74) / (2 * k), high / (2 * Math.ceil(full / k))); if (size > q * 1.7) { q = size; across = k; } } c.q = q;
      const seen = Array(12).fill(0); for (const d of rec.days) { const k = D.monthOf(d), j = seen[k]++; spots.set(`${i}.${d}`, { x: g.x + (k + .5) * mw + ((j % across) - (across - 1) / 2) * 2 * q, y: at.line - 3 - q - Math.floor(j / across) * 2 * q, r: q * .88 }); }
    });
    return c;
  }

  /* ---------- parts ---------- */
  function build() {
    layer.back.replaceChildren(); layer.sides.replaceChildren(); layer.axis.replaceChildren();
    sides = M.recs.map((rec, i) => {
      const own = `is-${"ab"[i]}`, name = rec.w.full, bands = new Map(), back = s("g", { class: `w-water ${own}` }); for (let y = M.from; y <= M.to; y++) bands.set(y, s("rect", { class: "w-band" })); const fold = s("rect", { class: "w-band" }); back.append(...bands.values(), fold); layer.back.append(back);
      const pits = hollows(rec).map((g) => ({ g, el: s("path", { class: `w-pit${g.open ? " is-open" : ""}` }), text: s("text", { class: `w-gap${g === rec.longest ? " is-long" : ""}` }) }));
      const floats = rec.days.map((d) => ({ d, el: s("circle", { class: "w-float", "data-day": D.isoOf(d) }) })), vague = rec.vague.map((y) => ({ y, el: s("rect", { class: "w-vague", height: 8 }) }));
      const months = D.MONTHS.map((m, k) => s("g", { class: `w-count${rec.months[k] ? "" : " is-none"}`, role: "button", tabindex: "-1", "data-month": k, "aria-label": `${name}, ${m}: ${rec.months[k]} sampling day${rec.months[k] === 1 ? "" : "s"}`, onclick: (e) => { e.stopPropagation(); if (rec.months[k]) on.month(i, k); }, onkeydown: (e) => { if ((e.key === "Enter" || e.key === " ") && rec.months[k]) { e.preventDefault(); on.month(i, k); } } }, s("rect", {}), s("text", { "text-anchor": "middle" }, rec.months[k])));
      const per = new Map(); for (const d of rec.days) per.set(D.yearOf(d), (per.get(D.yearOf(d)) ?? 0) + 1);
      const tally = new Map(); for (let y = M.from; y <= M.to; y++) { if (rec.vague.includes(y) && !per.has(y)) continue; const n = per.get(y) ?? 0, yes = (e) => { if (!n) return; e.preventDefault?.(); e.stopPropagation(); on.tally(i, y); }; tally.set(y, { n, w: wide(String(n), G.phone ? 12 : 13, 600), g: s("g", { class: `w-tally${n ? "" : " is-none"}`, role: "button", tabindex: "-1", "data-year": y, "aria-disabled": n ? null : "true", "aria-label": `${name}, ${y}: ${n} sampling day${n === 1 ? "" : "s"}`, onclick: yes, onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") yes(e); } }, s("rect", { height: 24 }), s("text", { "text-anchor": "middle" }, n)) }); }
      const head = s("text", { class: "w-scale", "text-anchor": "end" }, "Days"), season = s("text", { class: "w-season", "text-anchor": "middle" }, "Swimming season"), none = s("text", { class: "w-none", "text-anchor": "middle" }, rec.days.length + rec.vague.length ? "" : "No state sample recorded here");
      const before = s("path", { class: "w-level is-before" }), level = s("path", { class: "w-level" }), start = rec.first !== null && !rec.vague.length && D.yearOf(rec.first) - M.from >= 3 ? s("text", { class: "w-start", "text-anchor": "end" }, `First sample ${D.nice(rec.first)}`) : null, lead = s("path", { class: "w-lead" }), date = s("text", { class: "w-date", "text-anchor": "middle" }), ring = s("circle", { class: "w-ring" }), focus = s("rect", { class: "w-focus" }), hit = s("rect", { class: "w-hit" });
      const g = s("g", { class: `w-side ${own}`, "data-side": i, tabindex: "0", role: "slider", "aria-label": `${name}, sampling days` }, focus, hit, season, s("g", {}, pits.map((r) => r.el)), before, level, s("g", {}, vague.map((v) => v.el)), none, start, head, lead, s("g", {}, floats.map((f) => f.el)), ring, s("g", {}, pits.map((r) => r.text)), date), counts = s("g", { class: `w-months ${own}` }, months), tallies = s("g", { class: `w-tallies ${own}` }, [...tally.values()].map((q) => q.g));
      layer.sides.append(g, counts, tallies); listen(g, i, rec);
      return { rec, bands, fold, pits, floats, vague, months, season, none, lead, date, ring, focus, hit, start, before, level, g, counts, tally, tallies, head };
    });
    const ticks = new Map(); for (let y = M.from; y <= M.to; y++) ticks.set(y, s("text", { class: "w-year", "text-anchor": "middle" }));
    const letters = D.MONTHS.map((m) => s("text", { class: "w-letter", "text-anchor": "middle" }, m)), focus = s("rect", { class: "w-focus" }), hit = s("rect", { class: "w-hit" });
    axis = { ticks, letters, focus, hit, g: s("g", { class: "w-axis", role: "slider", tabindex: "0", "aria-label": "Year drawn wide", "aria-valuemin": M.from, "aria-valuemax": M.to }, focus, hit, [...ticks.values()], letters) };
    layer.axis.append(axis.g); wheel(axis.g);
  }

  /* ---------- the hollows and their words ---------- */
  const longestOf = () => Math.max(1, ...M.recs.flatMap((r) => r.gaps.map((g) => g.b - g.a)));
  const shape = (c, i, g) => { const x1 = placeX(c, g.a), x2 = placeX(c, g.b); return { x1, x2, w: x2 - x1, y: G.sides[i].line, deep: G.deep * (g.b - g.a) / longestOf(), open: !!g.open }; };
  /** Half an ellipse; one that has not ended is still going down where the file stops. */
  const bowl = (h) => (h.open ? `M${h.x1} ${h.y}A${h.w} ${h.deep} 0 0 0 ${h.x2} ${h.y + h.deep}V${h.y}Z` : `M${h.x1} ${h.y}A${h.w / 2} ${h.deep} 0 0 0 ${h.x2} ${h.y}Z`);
  const line = (t, px, w, cls = "") => ({ t, px, w: wide(t, px, w), cls, lead: Math.round(px * 1.28) });
  function wordings(g) {
    const span = (g.sure ? "" : "at least ") + D.span(g.a, g.b), none = "gap in state records", dates = !g.sure ? "" : g.open ? `since ${D.nice(g.a)}` : `${D.nice(g.a)} to ${D.nice(g.b)}`, d = (px) => (dates ? [line(dates, px, 400, "is-dates")] : []), two = !g.sure || g.open ? d(13) : [line(`${D.nice(g.a)} to`, 13, 400, "is-dates"), line(D.nice(g.b), 13, 400, "is-dates")];
    const big = (px, q) => [line(span, px, 600, "is-span"), line(none, q, 600)]; return { inside: [[...big(38, 22), ...d(16)], [...big(38, 16), ...d(13)], [...big(22, 16), ...d(13)], [...big(22, 13), ...d(13)], [...big(16, 13), ...two], big(16, 13), [line(span, 13, 600, "is-span"), line(none, 13, 600)], ...(/ year.* month/.test(span) ? [span.split(/(?<=years?) /).map((x) => line(x, 13, 600, "is-span"))] : [])], under: G.phone ? [...big(13, 13), ...d(13)] : [line(`${span} ${none}`, 16, 600), ...d(13)] };
  }
  /** Each hollow says its length inside itself; one too small for the words has them just under it, clear of the others. */
  function place(c) {
    if (M.fold) return; sides.forEach((S, i) => {
      const taken = [], first9 = S.start ? wide(S.start.textContent, 13, 600) : 0; if (S.start) { const x = placeX(c, S.rec.first), end = x - first9 > G.x + 8 ? x : G.x + first9 + 8; taken.push([end - first9, G.sides[i].line + 8, end, G.sides[i].line + 27]); }
      const shapes = S.pits.map((p) => shape(c, i, p.g)); S.pits.forEach((p, k) => {
        const h = shapes[k], W = wordings(p.g), tallOf = (L) => L.reduce((n, l) => n + l.lead, 0); p.put = null;
        for (const L of W.inside) { const tall = tallOf(L), y0 = Math.max(8, (h.deep - tall) * (h.open ? .62 : .36)); let y = y0, ok = y0 + tall < h.deep - 5; for (const l of L) { y += l.lead; const f = Math.min(1, y / h.deep), room = h.w * Math.sqrt(1 - f * f) - 22; if (l.w > room) ok = false; } if (ok) { p.put = { L, y: h.y + y0, x: h.open ? h.x2 - 14 : (h.x1 + h.x2) / 2, anchor: h.open ? "end" : "middle", inside: true }; break; } }
        if (p.put) return; const low = G.sides[i].floor, short = W.under.filter((l) => l.cls !== "is-dates");
        for (const L of short.length < W.under.length ? [W.under, short] : [short]) { // with its dates, or, where they have no room, the length alone
          const w = Math.max(...L.map((l) => l.w)), tall = tallOf(L), right = G.x + G.w - w / 2; let x = Math.max(G.x + w / 2, Math.min(right, (h.x1 + h.x2) / 2)), y = h.y + h.deep + 5;
          const meets = () => taken.some((b) => x - w / 2 < b[2] + 12 && x + w / 2 > b[0] - 12 && y < b[3] + 3 && y + tall > b[1]) || shapes.some((o, j) => { if (j === k || y >= o.y + o.deep + 3) return false; const half = o.open ? o.w : o.w / 2 * Math.sqrt(Math.max(0, 1 - ((y - o.y) / o.deep) ** 2)), mid = o.open ? o.x2 : (o.x1 + o.x2) / 2; return x - w / 2 < mid + half + 5 && x + w / 2 > mid - half - 5; }); if (meets()) { const was = x; x = right; if (meets()) x = was; } while (meets() && y + tall < low + 2) y += 4; if (k && (meets() || y + tall > low + 2)) continue; p.put = { L, y, x, anchor: "middle" }; taken.push([x - w / 2, y, x + w / 2, y + tall]); break;
        }
      });
      for (const p of S.pits) { p.text.replaceChildren(...(p.put?.L ?? []).map((l) => s("tspan", { class: l.cls }, l.t))); p.text.classList.toggle("is-in", !!p.put?.inside); if (p.put) p.text.setAttribute("text-anchor", p.put.anchor); }
      if (S.start) { const x = placeX(c, S.rec.first), w = wide(S.start.textContent, 13, 600), right = x - w > G.x + 8 ? x : G.x + w + 8; S.right = right - x; }
    });
  }

  /* ---------- one frame ---------- */
  function paint(c) {
    const unfolded = Math.max(0, 1 - c.k * 3), folded = Math.max(0, c.k * 4 - 3), narrow = Math.min(...[...c.years].filter(([y]) => y !== M.year).map(([, p]) => p.w)), fade = (el, v) => { el.style.opacity = v; el.style.display = v ? "" : "none"; };
    sides.forEach((S, i) => {
      const at = G.sides[i], y0 = at.line, rec = S.rec, top = y0 - G.band, end = placeX(c, D.END), first = Math.min(rec.first ?? Infinity, rec.vague.length ? jan(Math.min(...rec.vague)) : Infinity), x1 = first === Infinity ? G.x + G.w : placeX(c, first);
      for (const [y, el] of S.bands) { const p = c.years.get(y), len = lenOf(y), a = p.x + FROM / len * p.w, b = p.x + Math.min(TO, len) / len * p.w; set(el, { x: a, y: top, width: b - a, height: G.band }); fade(el, unfolded); }
      set(S.fold, { x: G.x + G.w * 4 / 12, y: top, width: G.w * 5 / 12, height: G.band }); fade(S.fold, c.k); set(S.season, { x: G.x + G.w * 6.5 / 12, y: top + 20 }); fade(S.season, folded);
      set(S.before, { d: `M${G.x} ${y0}H${lerp(x1, G.x, c.k)}` }); set(S.level, { d: `M${lerp(x1, G.x, c.k)} ${y0}H${lerp(end, G.x + G.w, c.k)}` }); if (first === Infinity) S.level.setAttribute("d", "");
      for (const f of S.floats) { const q = c.spots.get(`${i}.${f.d}`); f.x = q.x; f.y = q.y; f.r = q.r; set(f.el, { cx: q.x, cy: q.y, r: +q.r.toFixed(2) }); }
      for (const v of S.vague) { const p = c.years.get(v.y); set(v.el, { x: p.x + 2, width: Math.max(2, p.w - 4), y: y0 - 4 }); fade(v.el, unfolded); }
      for (const p of S.pits) { set(p.el, { d: bowl(shape(c, i, p.g)) }); fade(p.el, unfolded); fade(p.text, p.put ? unfolded : 0); if (!p.put) continue; let y = p.put.y; p.put.L.forEach((l, k) => { y += l.lead; const e = p.text.children[k]; e.style.fontSize = `${l.px}px`; set(e, { x: p.put.x, y: y - l.lead * .24 }); }); }
      if (S.start) { set(S.start, { x: placeX(c, rec.first) + (S.right ?? 0), y: y0 + 22 }); fade(S.start, unfolded); }
      set(S.none, { x: G.x + G.w / 2, y: y0 + 28 });
      const mw = G.w / 12; S.months.forEach((m, k) => { const [box, text] = m.children, x = G.x + k * mw; set(box, { x, y: y0 + 3, width: mw, height: 40 }); set(text, { x: x + mw / 2, y: y0 + 30 }); }); fade(S.counts, folded);
      // Days in each year, over its season. Where two figures would meet, every second one stands higher.
      const size = G.phone ? 12 : 13, room = (q, gap) => [...S.tally].every(([y, a]) => { const b = S.tally.get(y + q); return !b || (a.w + b.w) / 2 + gap <= (c.years.get(y + q).x + c.years.get(y + q).w / 2) - (c.years.get(y).x + c.years.get(y).w / 2); }), step = room(1, 5) ? 0 : room(2, 4) ? 12 : null, shown = c.k ? unfolded : 1, base = M.year || M.to; S.step = step; S.over = top - 10 - (step ?? 0) - size;
      for (const [y, q] of S.tally) { const p = c.years.get(y), [box, text] = q.g.children, x = p.x + p.w / 2, up = step && (M.to - y) % 2 ? step : 0, w = Math.max(p.w, q.w); q.x = x; q.on = step !== null || y === M.year; q.g.style.display = q.on ? "" : "none"; set(box, { x: x - w / 2, y: top - 26 - up, width: w }); set(text, { x, y: top - 9 - up }); text.style.fontSize = `${size}px`; q.g.setAttribute("tabindex", q.on && q.n && y === base && !M.fold ? "0" : "-1"); } fade(S.tallies, shown);
      set(S.head, { x: G.x - 9, y: M.fold ? y0 + 28 : top - 9 }); S.head.style.display = (M.fold ? c.k === 1 : !c.k && step !== null) ? "" : "none"; if (!rec.days.length) S.head.style.display = "none", S.tallies.style.display = "none", S.counts.style.display = "none";
      const g9 = S.g.dataset; g9.heights = new Set(S.floats.map((f) => f.y.toFixed(1))).size; g9.sizes = M.fold ? "" : [S.floats[0], S.floats.at(-1)].filter(Boolean).map((f) => `${D.isoOf(f.d)} ${((f.r / c.unit) ** 2).toFixed(1)}`).join(", "); g9.stacks = M.fold && c.k === 1 ? D.MONTHS.map((_, k) => S.floats.filter((f) => D.monthOf(f.d) === k && f.y < y0 && f.x > G.x + k * G.w / 12 && f.x < G.x + (k + 1) * G.w / 12).length).join(" ") : "";
      for (const q of [S.hit, S.focus]) set(q, { x: G.x - 6, y: at.top, width: G.w + 12, height: at.floor - at.top });
    });
    const y0 = G.axis, every = narrow >= 26 ? 1 : narrow >= 14 ? 2 : narrow >= 10 ? 3 : 5, w = M.fold ? { x: G.x, w: G.w } : c.years.get(M.year || M.to), months = M.year || M.fold;
    for (const [y, t] of axis.ticks) { const p = c.years.get(y), big = y === M.year; t.classList.toggle("is-wide", big); set(t, { x: p.x + p.w / 2, y: y0 + (big ? 37 : 21) }); t.textContent = big || narrow >= 38 ? y : (M.to - y) % every === 0 || y === over ? `’${String(y).slice(2)}` : ""; t.style.opacity = unfolded; }
    axis.letters.forEach((t, k) => { const slot = w.w / 12, long = slot > 34; t.textContent = !months ? "" : long ? D.MONTHS[k].slice(0, 3) : slot > 15 ? D.MONTHS[k][0] : k === 0 || k === 6 ? D.MONTHS[k].slice(0, 3) : ""; t.classList.toggle("is-in", k >= 4 && k <= 8); set(t, { x: w.x + Math.max((k + .5) / 12 * w.w, slot > 15 && !long ? 0 : 15), y: y0 + (M.fold ? 24 : 17) }); t.style.opacity = M.fold ? folded : unfolded; });
    for (const q of [axis.hit, axis.focus]) set(q, { x: G.x - 6, y: y0 + 2, width: G.w + 12, height: 42 });
    axis.g.setAttribute("tabindex", M.fold ? "-1" : "0"); axis.g.style.pointerEvents = M.fold ? "none" : "";
    label();
  }
  /** The date over a mark: the one pointed at, else the one chosen, else the latest. It says how many places the mark's size stands for. */
  function label() {
    sides.forEach((S, i) => {
      const chosen = M.day?.side === i ? M.day.d : null, d = near?.side === i ? near.d : chosen ?? (M.fold ? null : S.rec.last), f = S.floats.find((x) => x.d === d), own = near?.side === i || chosen !== null;
      for (const x of [S.lead, S.date, S.ring]) x.style.display = f ? "" : "none"; if (!f) return;
      const n = M.places(i, d), words = `${own ? "" : "Last sample "}${D.nice(d)}${n ? `, ${n} place${n === 1 ? "" : "s"}` : ""}`, w = wide(words, 13, 600), y = G.sides[i].top + 13, x = Math.max(G.x + w / 2, Math.min(G.x + G.w - w / 2 + (G.phone ? 0 : 20), f.x)), top = G.sides[i].line - G.band;
      S.date.textContent = words; set(S.date, { x, y }); const under = M.fold ? y + 6 : top - 4, from = Math.max(under, y + 6); S.lead.setAttribute("d", f.y - f.r - 1 > from ? `M${f.x} ${from}V${f.y - f.r - 1}` : ""); set(S.ring, { cx: f.x, cy: f.y, r: f.r + 3 }); S.ring.style.display = own ? "" : "none";
    });
  }

  /* ---------- travel ---------- */
  const mix = (a, b, t) => { const years = new Map(), spots = new Map(); for (const [y, p] of b.years) { const q = a.years.get(y) ?? p; years.set(y, { x: lerp(q.x, p.x, t), w: lerp(q.w, p.w, t) }); } for (const [k, p] of b.spots) { const q = a.spots.get(k) ?? p; spots.set(k, { x: lerp(q.x, p.x, t), y: lerp(q.y, p.y, t), r: lerp(q.r, p.r, t) }); } return { ...b, years, spots, k: lerp(a.k, b.k, t) }; };
  const between = (a, b, t) => { const o = { ...b }; for (const k of ["band", "deep", "axis"]) o[k] = lerp(a[k], b[k], t); o.sides = b.sides.map((q, i) => ({ top: lerp(a.sides[i].top, q.top, t), line: lerp(a.sides[i].line, q.line, t), floor: lerp(a.sides[i].floor, q.floor, t) })); return o; };
  function go(quick) {
    cancelAnimationFrame(raf); const was = G; G = goalG; const goal = layout(M, G), from = cur; place(goal); if (!from || quick || still.matches) { cur = goal; paint(cur); return; }
    const t0 = performance.now(), ms = M.fold !== (from.k > .5) ? 700 : 480;
    const step = (now) => { const t = Math.min(1, Math.max(0, (now - t0) / ms)); G = t < 1 ? between(was, goalG, ease(t)) : goalG; cur = t < 1 ? mix(from, goal, ease(t)) : goal; paint(cur); if (t < 1) raf = requestAnimationFrame(step); }; raf = requestAnimationFrame(step);
  }

  /* ---------- hand and keys ---------- */
  const yearAt = (x) => { for (const [y, p] of cur.years) if (x >= p.x && x < p.x + p.w) return y; return x < G.x ? M.from : M.to; };
  /** The mark under the pointer; of marks that lie on each other, the one whose middle is nearest. */
  function closest(i, e) { const b = svg.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, reach = e.pointerType === "mouse" ? 14 : 24; let best = null, m = Infinity; for (const f of sides[i].floats) { const q = Math.hypot(f.x - x, f.y - y); if (q < m && q < Math.max(reach, f.r + 4)) { m = q; best = f; } } return { f: best, year: yearAt(x) }; }
  const point = (v) => { if (near?.side === v?.side && near?.d === v?.d) return; near = v; label(); on.point(v); };
  const hint = (y) => { if (y === over) return; over = y; for (const [k, t] of axis.ticks) t.classList.toggle("is-over", k === y); if (cur) paint(cur); };
  function listen(g, i, rec) {
    g.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; const { f, year } = closest(i, e); point(f ? { side: i, d: f.d } : null); hint(f || M.fold ? null : year); });
    g.addEventListener("pointerleave", () => { point(null); hint(null); });
    g.addEventListener("click", (e) => { const { f, year } = closest(i, e); near = null; if (f) on.day(i, f.d); else if (!M.fold) on.year(year); });
    g.addEventListener("keydown", (e) => { const L = rec.days; if (!L.length) return; const now = M.day?.side === i ? L.indexOf(M.day.d) : L.length, step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 10, PageDown: -10 }[e.key], to = e.key === "Home" ? 0 : e.key === "End" ? L.length - 1 : step ? now + step : null; if (to !== null) { e.preventDefault(); on.day(i, L[Math.max(0, Math.min(L.length - 1, to))], true); } else if (e.key === "Enter" && M.day?.side === i) { e.preventDefault(); on.open(); } });
  }
  function wheel(g) {
    const at = (e) => yearAt(e.clientX - svg.getBoundingClientRect().left);
    g.addEventListener("click", (e) => { if (!M.fold) on.year(at(e)); }); g.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") hint(at(e)); }); g.addEventListener("pointerleave", () => hint(null));
    g.addEventListener("keydown", (e) => { const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 5, PageDown: -5 }[e.key], to = e.key === "Home" ? M.from : e.key === "End" ? M.to : e.key === "Escape" && M.year ? 0 : step ? (M.year || M.to + (step < 0 ? 1 : 0)) + step : null; if (to === null) return; e.preventDefault(); on.year(to && Math.max(M.from, Math.min(M.to, to)), true); });
  }
  let sign = "";
  return {
    /** model: { recs, from, to, year, fold, day, places }, geometry: { x, w, band, deep, axis, sides: [{ top, line, floor }], phone } */
    set(model, geometry, { quick = false } = {}) {
      M = model; goalG = geometry; G ??= geometry; const k = `${M.recs.map((r) => r.w.id).join()}|${M.test}|${M.from}|${M.to}|${geometry.phone}`; if (k !== sign) { G = geometry; build(); sign = k; near = null; quick = true; }
      sides.forEach((S, i) => { const L = S.rec.days, d = M.day?.side === i ? M.day.d : S.rec.last; S.g.setAttribute("aria-valuemin", 0); S.g.setAttribute("aria-valuemax", Math.max(0, L.length)); S.g.setAttribute("aria-valuenow", d === null ? 0 : L.indexOf(d) + 1); S.g.setAttribute("aria-valuetext", d === null ? "No day" : `${D.long(d)}, day ${L.indexOf(d) + 1} of ${L.length}`); S.months.forEach((m) => { m.setAttribute("tabindex", M.fold && !m.classList.contains("is-none") ? "0" : "-1"); m.classList.toggle("is-on", M.only === `${"ab"[i]}:${+m.dataset.month + 1}`); }); for (const [y, q] of S.tally) q.g.classList.toggle("is-on", M.only === `${"ab"[i]}:y${y}`); for (const f of S.floats) f.el.classList.toggle("is-on", M.day?.side === i && M.day.d === f.d); });
      axis.g.setAttribute("aria-valuenow", M.year || M.to); axis.g.setAttribute("aria-valuetext", M.year ? String(M.year) : "No year wide"); go(quick);
    },
    point: (v) => { near = v; if (cur) label(); }, at: (side, d) => sides[side]?.floats.find((f) => f.d === d)?.el ?? null,
    /** The samples are here, and with them the places of each day: the marks take their sizes, small ones over large ones. */
    relabel: () => { if (!cur) return; sides.forEach((S, i) => { const box = S.floats[0]?.el.parentNode; box?.append(...[...S.floats].sort((a, b) => (M.places(i, b.d) ?? 1) - (M.places(i, a.d) ?? 1)).map((f) => f.el)); }); go(false); },
  };
}
