// The map, and the same tracts cut out of it: sorted by what they meet, each sized by its residents.
import { h, s, COUNTIES, fmt } from "../shared/page.js";
import { MEASURES, fits, inside, meets, placeName, total } from "./data.js";

const EASE = "cubic-bezier(.3, 0, .1, 1)", pen = document.createElement("canvas").getContext("2d"), wide = (t, px = 13, w = 600) => { pen.font = `${w} ${px}px "IBM Plex Sans"`; return pen.measureText(t).width; };
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], NONE = [1e9, 1e9, -1e9, -1e9], n0 = (v) => fmt.n(v);
export function stage(el, D, { still, onpick, onpoint, air }) {
  const svg = s("svg", { id: "ground", tabindex: "0", role: "group", "aria-label": "Census tracts. Arrow keys move from tract to tract, Enter chooses." }), G = Object.fromEntries(["land", "water", "lines", "ring", "names"].map((k) => [k, svg.appendChild(s("g", { class: `g-${k}` }))])); svg.prepend(s("defs", {}, s("pattern", { id: "hatch", width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("path", { d: "M0 0V5" })))); const roll = h("div", { id: "roll" }, svg); el.prepend(roll);
  const nodes = new Map(), slots = new Map(), towns = new Map(D.counties.map((c) => [c.id, c]));
  let F = null, M = null, W = 0, H = 0, room = null, view = "map", asked = "", heads = [], lit = null;
  const at = ([x, y], f = F) => [x * f.k + f.x, y * f.k + f.y], P = (rings, f = F) => rings.map((r) => `M${r.map((p) => { const [x, y] = at(p, f); return `${x.toFixed(1)} ${y.toFixed(1)}`; }).join("L")}Z`).join("");
  const phone = () => air.classList.contains("phone");

  /** The picture has what the window leaves it above the words under it, so nothing is ever laid over it. */
  function measure() {
    W = el.clientWidth; const root = document.documentElement, foot = root.classList.contains("k-foot"), free = innerHeight - (foot ? parseFloat(root.style.getPropertyValue("--k-list-high")) || 0 : 0), low = (el.querySelector("#foot") ?? el.querySelector("#now")).offsetHeight;
    room = { l: phone() ? 12 : 24, t: phone() && foot ? 14 : phone() ? 52 : 64, r: phone() ? 12 : 28, b: 14 }; H = Math.max(150, phone() ? (foot ? free - 34 : Math.max(350, innerHeight * .47)) - low : Math.max(foot ? 260 : 480, free) - low);
  }
  /** What the frame must hold: the tracts asked for, else those that meet every limit. In a low picture a chosen tract comes first. */
  const aim = () => (M.v.whole ? M.tracts : M.tracts.filter(M.v.show ? M.has : fits)), close = () => !!M.chosen && !M.v.whole && H < 330;
  function wanted() {
    const some = aim(); let b = (some.length ? some : M.tracts).reduce((a, t) => join(a, t.box), NONE); if (M.chosen) b = join(b, M.chosen.box); if (close() && Math.max(b[2] - b[0], b[3] - b[1]) > 100) b = M.chosen.box; const min = close() ? 70 : 60, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2; b = [Math.min(b[0], cx - min / 2), Math.min(b[1], cy - min / 2), Math.max(b[2], cx + min / 2), Math.max(b[3], cy + min / 2)];
    const iw = W - room.l - room.r, ih = H - room.t - room.b, k = Math.min(iw / (b[2] - b[0]), ih / (b[3] - b[1])); return { k, x: room.l + iw / 2 - (k * (b[0] + b[2])) / 2, y: room.t + ih / 2 - (k * (b[1] + b[3])) / 2 };
  }
  const seen = (t) => { const [x, y] = at(t.mid); return x > 4 && y > room.t - 30 && x < W - 4 && y < H - room.b + 4; };

  function paint(m) { M = m; for (const [id, n] of nodes) { const t = D.byId.get(id); n.setAttribute("class", `t ${t.kind}${M.v.show ? (M.has(t) ? " is" : " dim") : ""}`); if (t.kind === "none") n.setAttribute("fill", "url(#hatch)"); else n.removeAttribute("fill"); } }
  function ground() {
    const on = new Set(M.tracts.map((t) => t.id)); for (const [id, n] of nodes) if (!on.has(id)) { n.remove(); nodes.delete(id); }
    for (const t of M.tracts) { let n = nodes.get(t.id); if (!n) nodes.set(t.id, (n = G.land.appendChild(s("path", { "data-id": t.id })))); n.setAttribute("d", P(t.rings)); }
    const view = [-F.x / F.k, -F.y / F.k, (W - F.x) / F.k, (H - F.y) / F.k], hits = (b) => b[0] < view[2] && b[2] > view[0] && b[1] < view[3] && b[3] > view[1];
    G.water.replaceChildren(s("path", { d: D.water.filter((w) => hits(w.box) && Math.max(w.box[2] - w.box[0], w.box[3] - w.box[1]) * F.k > 14).map((w) => P(w.rings)).join("") }));
    G.lines.replaceChildren(...D.counties.filter((c) => hits(c.box)).map((c) => s("path", { class: M.v.county === "all" || M.places.includes(c.id) ? "in" : "", d: P(c.rings) })));
  }
  const halo = (x, y, text, cls = "", a = "middle") => s("text", { x, y, class: cls, "text-anchor": a }, text);
  function names() {
    G.names.replaceChildren(); G.ring.replaceChildren(); const taken = [], free = (b) => taken.every((c) => b[0] > c[2] || b[2] < c[0] || b[1] > c[3] || b[3] < c[1]), chosen = M.chosen && M.tracts.includes(M.chosen) ? M.chosen : null;
    if (view === "map") {
      const er = el.getBoundingClientRect(), vr = el.querySelector("#views").getBoundingClientRect(); if (vr.height) taken.push([vr.left - er.left - 4, 0, vr.right - er.left + 4, vr.bottom - er.top + 2]); const said = new Set(), firm = M.tracts.filter((t) => t.kind === "firm" && (!M.v.show || M.has(t)) && seen(t));
      // a name stands by its own tract and never on another dark one; where there is no room beside it, a line leads to it
      const dark = firm.map((t) => t.rings.map((r) => r.map((p) => at(p)))), on = (b, i) => { for (let u = 0; u < 7; u++) for (const y of [b[1] + 1, (b[1] + b[3]) / 2, b[3] - 1]) { const x = b[0] + ((b[2] - b[0]) * u) / 6; for (let j = 0; j < dark.length; j++) if (j !== i && inside(dark[j], x, y)) return true; } return false; };
      const abroad = (t, x, y) => M.places.some((c) => c !== "all" && c !== t.county && inside(towns.get(c).rings.map((r) => r.map((p) => at(p))), x, y));
      const put = (t, cls, must) => {
        const text = must ? t.name : t.town || t.name; if (!must && said.has(text)) return; const i = firm.indexOf(t), [mx, my] = at(t.mid), [bx0, by0] = at([t.box[0], t.box[1]]), [bx1, by1] = at([t.box[2], t.box[3]]), w = wide(text) / 2 + 3, tries = [];
        for (const [cx, y] of [[mx, by1 + 14], [mx, by0 - 6], [bx1 + w + 3, my + 4], [bx0 - w - 3, my + 4], [mx + w * .8, by1 + 14], [mx - w * .8, by1 + 14], [mx + w * .8, by0 - 6], [mx - w * .8, by0 - 6]]) tries.push([cx, y, 0]);
        for (const d of [26, 44]) for (let a = 0; a < 16; a++) { const c = Math.cos((a * Math.PI) / 8), q = Math.sin((a * Math.PI) / 8); tries.push([mx + c * ((bx1 - bx0) / 2 + d + w * Math.abs(c)), my + q * ((by1 - by0) / 2 + d) + 4, 1]); }
        for (const [cx, y, far] of tries) { const b = [cx - w, y - 12, cx + w, y + 4]; if (b[0] < 6 || b[2] > W - 6 || b[1] < room.t - 24 || b[3] > H - 6 || !free(b) || on(b, i) || abroad(t, cx, y - 4)) continue; const ex = Math.max(b[0], Math.min(b[2], mx)), ey = my < b[1] ? b[1] : my > b[3] ? b[3] : y - 4; if (far && [.2, .35, .5, .65, .8, .95].some((u) => { const px = mx + (ex - mx) * u, py = my + (ey - my) * u; return !free([px, py, px, py]); })) continue; taken.push(b); said.add(text); if (far) G.names.prepend(s("path", { class: "lead", d: `M${mx} ${my}L${ex} ${ey}` })); G.names.append(halo(cx, y, text, cls)); return; }
      };
      if (chosen) { put(chosen, "b on", true); said.add(chosen.town); } for (const t of firm) if (t !== chosen) put(t, "b");
      // each county's name where the map has the most room for it
      const pts = M.tracts.filter(fits).map((t) => at(t.mid));
      const own = (c) => M.v.county === "all" || M.places.includes(c.id); for (const c of [...D.counties].sort((a, b) => own(b) - own(a))) {
        const edge = c.rings.flat().map((p) => at(p)), mine = own(c), text = placeName(c.id), hw = wide(text, mine ? 16 : 13, 600) / 2; let best = null, far = 0;
        for (let i = 1; i < 26; i++) for (let j = 1; j < 26; j++) { const x = (W * i) / 26, y = room.t + ((H - room.b - room.t) * j) / 26; if (x < hw + 10 || x > W - hw - 10 || !inside([edge], x, y) || !free([x - hw - 3, y - 18, x + hw + 3, y + 10])) continue; let d = Math.min(x, W - x, 2 * (y - room.t) + 20, 2 * (H - room.b - y) + 20); const g = (q) => { const e = Math.max(0, Math.abs(q[0] - x) - hw) + Math.abs(q[1] - y) * 1.6; if (e < d) d = e; }; edge.forEach(g); if (mine) pts.forEach(g); if (d > far) { far = d; best = [x, y]; } }
        if (best && far > (mine && M.v.county !== "all" ? 0 : 12)) { taken.push([best[0] - hw, best[1] - 14, best[0] + hw, best[1] + 6]); G.names.append(halo(best[0], best[1] + 5, text, mine ? "place" : "near")); }
      }
    } else for (const g of heads) G.names.append(...g.map((x) => halo(x.x, x.y, x.t, x.c, x.a ?? "start")));
    light();
  }
  function light(id = lit, keep = M?.v.tract) { lit = id; G.ring.replaceChildren(...[...new Set([keep, id])].filter((i) => i && nodes.has(i) && (view === "map" || slots.has(i))).map((i) => { const p = s("path", { d: nodes.get(i).getAttribute("d"), class: i === id && i !== keep ? "over" : "" }); p.style.transform = nodes.get(i).style.transform; return p; })); if (M?.v.show === "none" && view === "map") G.ring.prepend(s("path", { class: "gap", d: M.tracts.filter((t) => M.has(t) && nodes.has(t.id)).map((t) => nodes.get(t.id).getAttribute("d")).join("") })); }

  /* ---------- cut out and sorted ---------- */
  function pack() {
    slots.clear(); heads = []; tall = 0; const sides = M.sides, gapX = 7, n = M.limits.length, res = (ts) => `${n0(total(ts).n)} residents`;
    const kinds = [["firm", n === 1 ? "Meet the limit, even with survey error" : `Meet ${n === 2 ? "both" : `all ${n}`}, even with survey error`, (t) => t.kind === "firm"], ["soft", n === 1 ? "Meet it, but not with survey error" : `Meet ${n === 2 ? "both" : `all ${n}`}, but not with survey error`, (t) => t.kind === "soft"], ...(n > 1 ? M.limits.map((l) => [l.k, `Miss only ${MEASURES[l.k].in}`, (t) => t.misses?.length === 1 && t.misses[0] === l.k]) : [])];
    const x0 = phone() ? 20 : 28, x1 = W - (phone() ? 20 : 36), top = phone() ? (sides.length > 1 ? 104 : 126) : 116, first = M.limits[0].k;
    const groups = kinds.map(([k, name, has]) => ({ k, name, by: sides.map((x) => x.known.filter(has).sort((a, b) => b.f[first].v - a.f[first].v || (a.id < b.id ? -1 : 1))) }));
    const dims = (t, q) => { const k = Math.sqrt((t.people * q) / t.area), w = (t.box[2] - t.box[0]) * k, hh = (t.box[3] - t.box[1]) * k; return { k, w, h: hh }; };
    const need = sides.map((_, i) => groups.reduce((a, g) => a + g.by[i].reduce((c, t) => c + t.people, 0), 0)), sum = need.reduce((a, b) => a + b, 0) || 1, gutter = 44, pile = phone() && sides.length > 1, least = Math.min(.5, Math.max(.3, 172 / (x1 - x0 - gutter))), share = sides.length > 1 ? Math.max(least, Math.min(1 - least, need[0] / sum)) : 1;
    const cols = pile ? [[x0, x1], [x0, x1]] : sides.length > 1 ? [[x0, x0 + (x1 - x0 - gutter) * share], [x0 + (x1 - x0 - gutter) * share + gutter, x1]] : [[x0, x1]];
    // where the window is low, a group's name and count share a line
    let flat = false; const head = () => (flat ? 10 : 28), sum2 = (ts) => (ts.length ? `${n0(ts.length)} ${ts.length === 1 ? "tract" : "tracts"}, ${res(ts)}` : "none"), fitsFlat = !phone() && groups.every((g) => !g.by.some((b) => b.length) || wide(g.name) + 12 + wide(sum2(g.by[0]), 13, 400) < cols[0][1] - cols[0][0] + 20);
    const run = (q, write) => {
      let y = flat ? top - 8 : top; for (const g of groups) {
        if (!g.by.some((b) => b.length)) continue; if (write) { const all = g.by.flat(); heads.push([{ x: x0, y, t: g.name, c: "b" }]); }
        let below = y; const ends = g.by.map((ts, i) => {
          const [a, b] = cols[i]; if (pile && i) y = below + 4; let x = a, yy = y + head(), shelf = [], tall = 0; if (write) heads.push([{ x: flat && !i ? a + wide(g.name) + 12 : a, y: flat ? y : y + 18, t: (pile ? `${placeName(sides[i].c)}: ` : "") + sum2(ts), c: "" }]);
          const land = () => { for (const [t, d, sx] of shelf) if (write) slots.set(t.id, { k: d.k, x: sx, y: yy + (tall - d.h) / 2, w: d.w, h: d.h }); yy += tall + 6; x = a; shelf = []; tall = 0; };
          for (const t of ts) { const d = dims(t, q); if (x + d.w > b && shelf.length) land(); shelf.push([t, d, x]); x += d.w + gapX; tall = Math.max(tall, d.h); } if (shelf.length) land(); return (below = ts.length ? yy : y + (flat ? 6 : 24));
        }); y = Math.max(...ends) + (flat ? 17 : 22);
      } return y;
    };
    let q; if (phone()) { q = .13; tall = Math.ceil(run(q)) + 10; } else { let lo = .001, hi = 1.2; const max = H - 10, most = () => { lo = .001; hi = 1.2; for (let i = 0; i < 22; i++) { q = (lo + hi) / 2; if (run(q) > max) hi = q; else lo = q; } }; most(); if (lo < .05 && fitsFlat) { flat = true; most(); } tall = lo < .036 ? Math.ceil(run(q = .036)) + 14 : 0; if (!tall) q = lo; }
    run(q, true); if (!pile) sides.forEach((x, i) => heads.push([{ x: cols[i][0], y: top - (phone() ? 26 : 32), t: placeName(x.c === "all" ? "all" : x.c).replace(/^the/, "The"), c: "place" }]));
    const people = [1000, 2000, 5000, 10000].find((p) => Math.sqrt(p * q) > 15) ?? 10000, sq = Math.sqrt(people * q); const ky = phone() ? 72 : 38; heads.push([{ x: x0 + sq + 8, y: ky + 4, t: `${n0(people)} residents`, c: "" }]); key = { x: x0, y: ky - sq / 2, sq };
  }
  let key = null, tall = 0, high = 0;
  const slotOf = (t) => { const o = slots.get(t.id); if (!o) return ""; const k = o.k / F.k, [x, y] = at([t.box[0], t.box[1]]); return `translate(${(o.x - x * k).toFixed(2)}px, ${(o.y - y * k).toFixed(2)}px) scale(${k.toFixed(4)})`; };

  /** Everything put where it belongs. move: the marks travel. */
  function place(m, { move, why }) {
    M = m; const was = view, sizeOnly = why?.includes("size"); view = M.v.view; el.classList.toggle("people", view === "people"); measure(); const now = `${M.places}|${M.v.whole}|${M.v.show}|${M.v.at}|${close() ? M.chosen.id : ""}`;
    const old = F, sized = !F || svg.W !== W || svg.H !== H, moved = sized || asked !== now || (view === "map" && !close() && [...aim(), ...(M.chosen ? [M.chosen] : [])].some((t) => !seen(t)));
    if (moved) { F = wanted(); high = H; asked = now; svg.W = W; svg.H = H; ground(); } else for (const t of M.tracts) if (!nodes.has(t.id)) ground();
    if (view === "people") { pack(); if (tall) H = tall; } else { tall = 0; slots.clear(); heads = []; key = null; } roll.style.height = `${H}px`;
    svg.setAttribute("width", W); G.water.parentNode.querySelector(".scale")?.remove(); if (key) svg.append(s("rect", { class: "scale", x: key.x, y: key.y, width: key.sq, height: key.sq }));
    paint(M); const go = move && !sizeOnly && (was !== view || (moved && old) || view === "people"); el.classList.toggle("go", go);
    if (go && moved && old && was === "map" && view === "map") { // the ground glides from the old frame to the new one
      const k = old.k / F.k, tf = `translate(${old.x - F.x * k}px, ${old.y - F.y * k}px) scale(${k})`; for (const g of [G.water, G.land, G.lines]) g.animate([{ transform: tf }, { transform: "none" }], { duration: 640, easing: EASE });
      G.names.animate([{ opacity: 0 }, { opacity: 0, offset: .7 }, { opacity: 1 }], { duration: 800 });
    }
    for (const t of M.tracts) { const n = nodes.get(t.id); n.style.transform = view === "people" ? slotOf(t) : ""; n.classList.toggle("away", view === "people" && !slots.has(t.id)); }
    if (was !== view && move) G.names.animate([{ opacity: 0 }, { opacity: 0, offset: .65 }, { opacity: 1 }], { duration: 860 }); names();
  }
  /** A new limit's sheet leaves its strip and lies down on the map. */
  function fly(m, rows, first) {
    if (first) el.classList.add("bare"); const base = air.getBoundingClientRect(), mr = el.getBoundingClientRect(), box = s("svg", { class: "air", width: base.width, height: base.height, "aria-hidden": "true" }), ox = mr.left - base.left, oy = mr.top - base.top; box.append(s("defs", {}, s("clipPath", { id: "sheet-edge" }, s("rect", { width: W, height: view_h() })))); const vr = el.querySelector("#views").getBoundingClientRect(), vx = vr.left - base.left, vy = vr.top - base.top; box.style.clipPath = `path(evenodd, "M0 0H${base.width}V${base.height}H0Z M${vx} ${vy}h${vr.width}v${vr.height}h${-vr.width}Z")`; air.prepend(box);
    const all = rows.map(([l, r], i) => {
      const f = r.frame(), b = r.box.getBoundingClientRect(), sx = b.left - base.left + (b.width - f.w) / 2, sy = b.top - base.top + (b.height - f.h) / 2;
      const p = s("path", { class: "paper", d: M.tracts.filter((t) => t.f[l.k] && !meets(l, t.f[l.k].v)).map((t) => P(t.rings)).join("") }), g = s("g", { "clip-path": "url(#sheet-edge)" }, p), hold = s("g", {}, g); box.append(hold);
      return hold.animate([{ transform: `translate(${sx}px, ${sy}px) scale(${f.q})`, opacity: .95 }, { transform: `translate(${ox}px, ${oy}px) scale(1)`, opacity: .42 }], { duration: 720, delay: i * 170, easing: EASE, fill: "both" }).finished;
    });
    return Promise.all(all).then(() => { el.classList.remove("bare"); box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220 }).finished.then(() => box.remove()); return new Promise((r) => setTimeout(r, first ? 260 : 0)); }).catch(() => { box.remove(); el.classList.remove("bare"); });
  }
  const view_h = () => H;
  const inView = () => !F ? 0 : M.tracts.filter((t) => { const [x, y] = at(t.mid); return x > 0 && y > 0 && x < W && y < H; }).length;
  /** The places in outline, with the frame of the map on them. */
  const locator = (px) => { if (!F || !M) return s("svg", { class: "loc", width: px, height: px }); const f = M.v.county === "all" ? D.counties : D.counties.filter((c) => M.places.includes(c.id)), b = f.reduce((a, c) => join(a, c.box), NONE), k = (px - 3) / Math.max(b[2] - b[0], b[3] - b[1]), g = { k, x: px / 2 - (k * (b[0] + b[2])) / 2, y: px / 2 - (k * (b[1] + b[3])) / 2 }, [x0, y0] = at([-F.x / F.k, -F.y / F.k], g).map((v) => Math.max(1, v)), [x1, y1] = at([(W - F.x) / F.k, (H - F.y) / F.k], g).map((v) => Math.min(px - 1, v)); return s("svg", { class: "loc", width: px, height: px, viewBox: `0 0 ${px} ${px}`, "aria-hidden": "true" }, s("path", { d: f.map((c) => P(c.rings, g)).join("") }), s("rect", { x: x0, y: y0, width: Math.max(4, x1 - x0), height: Math.max(4, y1 - y0) })); };
  const outline = (cs, px) => { const f = cs.includes("all") ? D.counties : D.counties.filter((c) => cs.includes(c.id)), b = f.reduce((a, c) => join(a, c.box), NONE), k = (px - 1) / Math.max(b[2] - b[0], b[3] - b[1]); return f.map((c) => P(c.rings, { k, x: px / 2 - (k * (b[0] + b[2])) / 2, y: px / 2 - (k * (b[1] + b[3])) / 2 })).join(""); };

  /* ---------- touch and keys ---------- */
  const spot = (t) => { if (view === "map") return at(t.mid); const o = slots.get(t.id); return o ? [o.x + o.w / 2, o.y + o.h / 2] : null; };
  function near(e) { const id = e.target.closest?.("[data-id]")?.dataset.id; if (id && (view === "map" || slots.has(id))) return id; const r = svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, d = 22; for (const t of M.tracts) { const p = spot(t); if (!p) continue; const q = Math.hypot(p[0] - x, p[1] - y); if (q < d) { d = q; best = t.id; } } return best; }
  svg.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") onpoint(near(e)); }); svg.addEventListener("pointerleave", () => onpoint(null)); svg.addEventListener("click", (e) => { const id = near(e); if (id) onpick(id); });
  svg.addEventListener("keydown", (e) => {
    const go = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key], now = D.byId.get(lit ?? M.v.tract); if ((e.key === "Enter" || e.key === " ") && lit) { e.preventDefault(); return onpick(lit); } if (!go) return; e.preventDefault();
    const from = now && spot(now), pool = M.tracts.filter((t) => t !== now && M.has(t) && (view === "people" ? slots.has(t.id) : seen(t))); if (!from) return onpoint((pool.find(fits) ?? pool[0])?.id ?? null);
    let best = null, d = 1e9; for (const t of pool) { const p = spot(t), dx = p[0] - from[0], dy = p[1] - from[1], on = dx * go[0] + dy * go[1], off = Math.abs(dx * go[1]) + Math.abs(dy * go[0]); if (on < 3) continue; const q = on + off * 2; if (q < d) { d = q; best = t.id; } } if (best) onpoint(best);
  });
  svg.addEventListener("blur", () => onpoint(null));
  return { paint, place, light, fly, outline, inView, locator, focus: () => svg.focus({ preventScroll: true }), node: (id) => nodes.get(id), view: () => (F && !phone() ? { F, W, H: high } : null) };
}
