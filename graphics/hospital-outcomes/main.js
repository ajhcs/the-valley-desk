import { createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, links, mend } from "../shared/corner.js";
import { list as table, gap, gapMark, download as save, round } from "../shared/evidence.js";
import { M, USES, useOf, H, SOURCES, byId, load, rate, val, standing, whyCell, whyNot, doubted, periodOf, datesOf, span, nth, place, AREA } from "./data.js";
import { put, run, get } from "./scene.js";

/* Colored lines on a hospital's floor lead from the door to each department. Here five of them leave the door under the hospital's name, turn off one
   by one, and stop at the rating for that reason. Press a reason and its line branches into the figures it is made of. "All hospitals" is the same
   lettered marks again: every one goes from its reason's line to its own hospital's line, and its place from 0 to 100 never changes. */

const ONE = "facility:390223", DEFAULT = ["emergency", "joint", "heart", "comfort"];
const state = createState({ hospital: ONE, with: "", open: "heart", view: "one", reasons: DEFAULT, order: "gap", weights: [], list: false });
const app = document.querySelector("#app"), coarse = matchMedia("(pointer: coarse)"), dark = matchMedia("(prefers-color-scheme: dark)"), pale = () => (dark.matches ? .72 : .5);
const f1 = (v) => round(v, 1).toFixed(1), apart = (a, b) => (Math.abs(Math.round(round(a, 1) * 10) - Math.round(round(b, 1) * 10)) / 10).toFixed(1), clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- the parts that stay ---------- */
const name = h("button", { type: "button", class: "k-word", id: "hospital", "aria-haspopup": "dialog", "aria-expanded": "false" }), rest = h("span", {}), title = h("h1", {}, name, rest);
const other = h("button", { type: "button", class: "k-word", id: "with", "aria-haspopup": "dialog", "aria-expanded": "false" }), alone = h("button", { type: "button", class: "ev-act", id: "alone", onclick: () => state.set({ with: "" }) }, "Remove"), pair = h("p", { class: "pair" });
const views = ["one", "all"].map((v) => h("button", { type: "button", class: "view", "data-view": v, onclick: () => state.set({ view: v }) }));
const keys = h("div", { class: "keys", role: "group", "aria-label": "Show hospitals rated for all of these" }), order = h("button", { type: "button", class: "k-word", id: "order", "aria-haspopup": "dialog", "aria-expanded": "false" });
const scale = h("p", { class: "scale" });
const head = h("header", {}, h("div", { class: "top" }, title, h("div", { class: "views", role: "group", "aria-label": "Picture" }, views)), h("div", { class: "beside" }, pair), h("div", { class: "rowhead" }, keys), scale);
const ground = s("g"), lines = s("g"), dots = s("g"), svg = s("svg", { "aria-hidden": "true" }, ground, lines, dots), over = h("div", { class: "over" }), stage = h("div", { class: "stage" });
let R = [], G = {}, lit = null, spots = [], acts, listing, drawn = {};

/* ---------- weights ---------- */
const weightsOf = (u) => { const w = state.value.weights.find((x) => x.startsWith(`${u.id}.`))?.split(".").slice(1).map(Number); return w?.length === u.recipe.length && w.every((x) => Number.isInteger(x) && x >= 0) && w.reduce((a, b) => a + b, 0) === 100 ? w : u.recipe.map((r) => r[1]); };
const own = (u) => u.recipe.map((r) => r[1]), changed = (u) => weightsOf(u).some((x, i) => x !== own(u)[i]);
function weigh(u, w) { state.set({ weights: USES.flatMap((x) => { const v = x === u ? w : weightsOf(x); return v.some((n, i) => n !== own(x)[i]) ? [[x.id, ...v].join(".")] : []; }) }); }

/* ---------- making marks ---------- */
const pathLine = () => { const el = s("path", { fill: "none" }); lines.append(el); return { el, set(n) { const r = clamp(Math.min(n.r, n.x1 - n.x0, n.y - n.y0), 0, 40); el.setAttribute("d", `M${n.x0} ${n.y0}V${n.y - r}Q${n.x0} ${n.y} ${n.x0 + r} ${n.y}H${n.x1}`); el.style.stroke = n.c; el.setAttribute("stroke-width", Math.max(0, n.w)); el.style.opacity = n.o; } }; };
const bar = (parent, cls) => () => { const el = s("rect", { class: cls }); parent.append(el); return { el, set(n) { el.setAttribute("x", n.x); el.setAttribute("y", n.y - n.t / 2); el.setAttribute("width", Math.max(0, n.x1 - n.x)); el.setAttribute("height", Math.max(0, n.t)); if (n.c) el.style.setProperty("--c", n.c); el.style.opacity = n.o; } }; };
const disc = (letter, id, c) => () => {
  const odd = letter === "B" && id && doubted(byId.get(id), "PC_02"), base = s("circle", { class: `base${odd ? " doubt" : ""}` }), full = s("circle", { class: "full" }), text = s("text", { "text-anchor": "middle" }, letter), el = s("g", { class: "disc", style: { "--c": c } }, base, full, text); dots.append(el);
  return { el, set(n) { el.setAttribute("transform", `translate(${n.x} ${n.y})`); base.setAttribute("r", n.r); full.setAttribute("r", n.r); full.style.fillOpacity = odd ? 0 : n.f; base.style.strokeOpacity = odd ? 1 : n.s; text.style.opacity = n.t; const px = Math.max(12, n.r * 1.2); text.style.fontSize = `${px}px`; text.setAttribute("dy", px * .355); text.style.fill = n.f > .55 && !odd ? "var(--paper)" : "var(--c)"; el.style.opacity = n.o; } };
};
/* a label placed by one point: ax 0 left, 1 right */
const html = (make) => () => { const el = make(); el.classList.add("at"); over.append(el); return { el, set(n) { el.style.transform = `translate(${n.x}px, ${n.y}px) translate(${-(n.ax ?? 0) * 100}%, -50%)`; el.style.opacity = n.o; el.style.visibility = n.o < .02 ? "hidden" : ""; } }; };
const label = (key, cls, to, content, tag = "span") => { const el = put(key, html(() => h(tag, { class: cls })), { ax: 0, ...to }); el.className = `at ${cls}`; if (el.dataset.t !== content.key) { el.dataset.t = content.key; el.replaceChildren(...content.nodes); } return el; };
const words = (...some) => { const nodes = some.filter(Boolean); return { nodes, key: nodes.map((n) => (n instanceof Node ? n.outerHTML : n)).join("") }; };
const vline = () => { const el = s("line"); ground.append(el); return { el, set(n) { el.setAttribute("x1", n.x); el.setAttribute("x2", n.x); el.setAttribute("y1", n.y); el.setAttribute("y2", n.y1); el.style.opacity = n.o; } }; };

/** Marks that would touch go one under another. If the pile is too deep every mark in it gets smaller, so that they never run together. */
function swarm(points, r, deep) {
  points.sort((a, b) => a.x - b.x);
  for (;; r -= .2) {
    const rows = []; for (const p of points) { let j = rows.findIndex((x) => p.x - x >= 2 * r + .8); if (j < 0) { j = rows.length; rows.push(0); } rows[j] = p.x; p.j = j; }
    const step = 2 * r + .8, fits = rows.length * step <= deep; if (!fits && r > 1.8) continue;
    const by = fits ? step : (deep - 2 * r) / (rows.length - 1); for (const p of points) { p.dy = r + p.j * by; p.r = r; } return points;
  }
}

/* ---------- the picture ---------- */
function draw(quick) {
  app.classList.toggle("tight", app.clientWidth < 1100 && app.clientWidth >= 640);
  drawn = { w: app.clientWidth, h: innerHeight };
  const v = state.value, me = byId.get(v.hospital), you = byId.get(v.with), all = v.view === "all"; R = USES.map((u) => rate(u, weightsOf(u))); spots = [];
  heading(me, you, all);
  const W = app.clientWidth, phone = W < 640, narrow = W < 1100, pad = parseFloat(getComputedStyle(app).paddingLeft), th = phone ? 7 : 11, gapX = phone ? 3 : 5, bundle = 5 * th + 4 * gapX;
  const X0 = phone ? pad + (all ? 12 : bundle + 16) : pad + bundle + (narrow ? 138 : 152), X1 = W - (phone ? pad + 12 : pad + (narrow ? 146 : 180)), X = (t) => X0 + (X1 - X0) * t / 100; scaleLine(all, X0, X1, W, pad, phone, !!you, me);
  const box = app.getBoundingClientRect(), top = stage.getBoundingClientRect().top - box.top, titleFoot = title.getBoundingClientRect().bottom - box.top + 16; G = { X0, X1, X, top, pad, phone, all };
  let y = top + (phone ? (all ? 74 : 30) : 40), named = phone; const first = y, base = innerHeight - 62; let foot;

  if (!all) {
    const open = useOf(v.open), n = open ? open.recipe.length : 0;
    const stack = phone && W < 430;
    const detailWidth = W - X0 - (phone ? pad + 7 : 32);
    over.style.setProperty("--detail-width", `${detailWidth}px`);
    const pitch = phone ? (open ? 54 : 96) + (stack ? 30 : 0) : open ? 38 : clamp((base - first - 24 - 50) / 4, 61, 134);
    const crowd = !you || (!phone && !open && pitch >= 84), yo = phone ? 21 : open ? 24 : 28;
    const ys = []; y += phone ? (stack ? 64 : 34) : 24;
    const layout = { X0, X1, X, W, pad, phone, narrow, detailWidth, yy: y + (open?.i ?? 0) * pitch };
    const figures = open && phone ? phoneFigures(open, me, you, layout) : null;
    const desktop = open && !phone ? desktopFigures(open, me, you, layout) : null;
    const front = desktop?.front ?? 0;
    const sub = desktop ? clamp((base - first - 24 - 4 * pitch - front + 16 + 20) / n, desktop.min, Math.max(100, desktop.min)) : 0;
    const expanded = figures ? figures.at(-1).bottom + pitch + 34 : front - 16 + n * sub;
    USES.forEach((u) => { ys.push(y); y += u === open ? expanded : pitch; });
    foot = open ? y - 20 : phone ? y - 34 : ys[4] + 50;
    /* one size for every pile: a smaller mark must not look like a smaller hospital */
    const under = (my) => (you ? yo + 16 : phone ? (my ? 13 : 18) : my ? clamp(pitch * .24, 20, 26) : 16), deepOf = (u, my) => Math.max(8, u === open ? (phone ? 24 : 25) : phone ? 28 : Math.min(34, pitch - under(my) - 16));
    const othersOf = (i) => R[i].list.filter((g) => g.x !== me && g.x !== you).map((g) => ({ id: g.x.id, g, x: X(g.score) })), size = Math.min(phone ? 3 : 3.6, ...USES.filter((u) => crowd && (!open || u === open)).map((u) => swarm(othersOf(u.i), phone ? 3 : 3.6, deepOf(u, R[u.i].rows.get(me.id)))[0]?.r ?? 3));
    put("sill", bar(lines, "sill"), { x: pad - 3, x1: pad + bundle + 3, y: titleFoot, t: 4 });
    USES.forEach((u, i) => {
      const my = R[i].rows.get(me.id), yr = you && R[i].rows.get(you.id), yy = ys[i], isOpen = u === open, shut = open && !isOpen, x0 = pad + th / 2 + (4 - i) * (th + gapX);
      put(`line-${u.id}`, pathLine, { x0, y0: titleFoot, y: yy, x1: my ? X0 : X0 - 10, w: phone ? 3 : 4, r: phone ? 10 : 16, c: u.c });
      if (my) put(`bar-${u.id}`, bar(lines, "arm"), { x: X0, x1: X(my.score), y: yy, t: th, c: u.c }, { x1: X0, o: 1 });
      if (!my) put(`stop-${u.id}`, bar(lines, "stop"), { x: X0 - 12, x1: X0 - 9, y: yy, t: 15, c: u.c });
      const b = label(`why-${u.id}`, "why", { x: X0 - (phone ? -7 : 136), y: yy - (phone ? (stack ? 56 : 26) : 20) }, words(h("span", { class: "k-word" }, u.name)), "button"); b.type = "button"; b.dataset.use = u.id; b.style.setProperty("--c", u.c); b.setAttribute("aria-expanded", String(isOpen)); b.setAttribute("aria-label", `${u.name}, ${my ? `${f1(my.score)}, ${place(my, R[i].count, " hospitals")}` : "no rating"}. ${isOpen ? "Close" : "Open"} the figures behind it`); b.onclick = () => state.set({ open: isOpen ? "" : u.id });
      if (my) {
        const right = X(my.score) + (phone ? 0 : 24), t = words(h("b", {}, f1(my.score)), h("span", {}, (u.id === "birth" && doubted(me, "PC_02") ? "in doubt, " : "") + place(my, R[i].count, phone || shut || open && you || my.score > 60 && narrow ? "" : " hospitals")));
        label(`val-${u.id}`, `val${shut || phone || open && you ? " small" : ""}`, phone ? { x: W - pad, ax: 1, y: yy - 26 } : { x: right, y: yy }, t).dataset.use = u.id;
      } else { const g = whyNot(me, u, weightsOf(u)); label(`val-${u.id}`, "none", { x: X0 + 7, y: yy + (phone ? (stack ? -22 : 1) : 0) }, words(gapMark(g), h("span", {}, noWords(me, g, shut || phone)))).dataset.use = u.id; }
      const mates = !shut && crowd, y0 = yy + under(my), deep = deepOf(u, my);
      if (yr && !shut) {
        put(`pair-${u.id}`, bar(lines, "hollow"), { x: X0, x1: X(yr.score), y: yy + yo, t: phone ? 7 : 9, c: u.c }, { x1: X0, o: 1 });
        const doubt = u.id === "birth" && doubted(you, "PC_02") ? "in doubt, " : "", far = my ? `${apart(my.score, yr.score)} apart` : "", at = narrow && !phone && yr.score > 60 ? `${doubt}${yr.tied ? "tied " : ""}${nth(yr.place)}` : `${doubt}${place(yr, R[i].count)}`;
        label(`your-${u.id}`, "your", phone ? { x: X0 + 4, y: yy + 36 } : { x: X(yr.score) + 12, y: yy + yo + 1 }, words(h("b", {}, f1(yr.score)), h("span", {}, at), far && !phone ? h("b", { class: "far" }, far) : null)).dataset.use = u.id; if (far && phone) label(`far-${u.id}`, "your", { x: W - pad, ax: 1, y: yy + (stack ? 56 : 36) }, words(h("b", { class: "far" }, far)));
      } else if (you && !shut) label(`your-${u.id}`, "none your", { x: X0 + 7, y: yy + (phone ? 34 : yo + 1) }, words(gapMark(whyNot(you, u, weightsOf(u))), h("span", {}, `${you.short}: ${phone ? whyNot(you, u, weightsOf(u)).word.replace(/ for .*/, "") : whyNot(you, u, weightsOf(u)).word}`)));
      const pts = swarm(othersOf(i), size, deep);
      for (const p of pts) { const key = `${u.id}:${p.id}`, on = mates && p.id === lit; put(key, disc(u.letter, p.id, u.c), { x: p.x, y: mates ? y0 + p.dy : yy, r: mates ? (on ? 5.5 : p.r) : 0, f: on ? 1 : pale(), s: 0, t: 0, o: mates ? 1 : 0 }, { x: p.x, y: yy }); if (mates) spots.push({ key, r: p.r, x: p.x, y: y0 + p.dy, id: p.id, u, i, says: () => `${p.g.x.short} ${f1(p.g.score)}${u.id === "birth" && doubted(p.g.x, "PC_02") ? ", in doubt" : ""}`, long: () => `${p.g.x.full}: ${f1(p.g.score)} for ${u.what}, ${place(p.g, R[i].count)}` }); }
      if (mates && !phone) { const both = !named; if (!named) { named = true; label(`dotkey-${u.id}`, "dotkey", { x: X1 + 14, y: y0 + (open ? 14 : 5) }, words(dot(false), "one other hospital")); } if (u.id === "birth" && pts.some((p) => doubted(byId.get(p.id), "PC_02"))) label("doubtkey", "dotkey", { x: X1 + 14, y: y0 + (both ? (open ? 35 : 26) : 5) }, words(dot(true), "rating in doubt")); }
      if (my) { const k = put(`${u.id}:${me.id}`, disc(u.letter, me.id, u.c), { x: X(my.score), y: yy, r: phone ? 11 : shut ? 11 : 16, f: 1, s: 0, t: 1 }); dots.append(k); }
      if (mates) others(u, i, { x: X0 - 7, y: y0 - 2, w: X1 - X0 + 14, h: deep + 4 });
      if (isOpen) branch(u, i, me, you, yy + front, sub, { x0, X0, X1, X, W, pad, phone, narrow, th, yy, figures, desktop });
    });
  } else foot = everyone(first, base, me, X, { X0, X1, W, pad, phone, narrow, titleFoot, th, gapX });

  axis(first - (phone ? 20 : 24), foot, phone, all);
  const tall = foot + (phone ? 66 : 62); stage.style.height = `${Math.max(tall, innerHeight - 4) - top}px`; svg.setAttribute("width", W); svg.setAttribute("height", Math.max(tall, innerHeight - 4)); svg.setAttribute("viewBox", `0 0 ${W} ${Math.max(tall, innerHeight - 4)}`);
  tag(); run({ instant: quick }); over.querySelectorAll(".others").forEach((b) => { if (!b.dataset.live) b.remove(); delete b.dataset.live; });
  sync();
}
const noWords = (x, g, brief) => { if (g.word === "no births at this hospital") return "No rating, no births at this hospital"; const n = g.lost.length; return brief || g.whole ? `No rating, ${g.word}` : `No rating, ${g.word} for ${n === 1 ? M[g.lost[0].m].name.toLowerCase() : `${n} of ${g.lost.length + USES.find((u) => u.recipe.some(([m]) => m === g.lost[0].m)).recipe.filter(([m]) => val(x, m) !== null).length} figures`}`; };

// A phone can need multiple lines for the measure, the missing-data reason
// and the count and dates. Measure the actual labels before laying out the bars.
function phoneFigures(u, me, you, g) {
  const w = weightsOf(u), { X0 } = g;
  const note = branchNote(u, me, you, g);
  const rows = u.recipe.map(([m], k) => {
    const d = M[m], a = standing(m).rows.get(me.id), c = me.cells.get(m);
    const value = a ? d.unit(val(me, m)).replace(" deliveries", "") + (doubted(me, m) ? ", in doubt" : "") : whyCell(me, m).word;
    const count = a && c?.n != null ? `${c.n.toLocaleString("en-US")} ${d.n}, ` : "";
    const content = words(h("span", {}, d.name), a ? null : gapMark(whyCell(me, m)), h("b", {}, value), h("span", { class: "last" }, count, h("span", {}, periodOf(m))));
    const el = label(`fig-${m}`, "fig", { x: X0 + 7, y: 0 }, content);
    el.dataset.m = m;
    return { el, content, half: Math.max(1.5, w[k] * .3) / 2 };
  });
  let top = (you ? 78 : 52) + (note ? note.offsetHeight + 16 : 0);
  for (const row of rows) {
    row.center = top + row.el.offsetHeight / 2;
    row.weight = top + row.el.querySelector("b").offsetTop + 10;
    row.y = top + row.el.offsetHeight + 6 + row.half;
    row.bottom = row.y + row.half;
    // Reserve the dot cloud or second hospital, then the 40px weight controls.
    row.step = row.bottom + 56;
    top = row.step + 24;
  }
  return rows;
}

// Measure any wrapped text before spacing the branches. The weight controls
// and the second hospital both need room between adjacent bars.
function desktopFigures(u, me, you, g) {
  const { X0, narrow, W } = g, w = weightsOf(u), note = branchNote(u, me, you, g);
  const rows = u.recipe.map(([m]) => {
    const d = M[m], st = standing(m), a = st.rows.get(me.id), c = me.cells.get(m);
    const mark = doubted(me, m) ? ", as published, in doubt" : "", value = a ? `${d.unit(val(me, m))}${mark}` : whyCell(me, m).word;
    const eligible = a && c?.n != null ? `${c.n.toLocaleString("en-US")} ${d.n}` : "";
    const of = (a && !narrow ? d.of : "") + ", " + (eligible ? eligible + ", " : "");
    const content = words(h("span", {}, d.name), a ? null : gapMark(whyCell(me, m)), h("b", {}, value), h("span", { class: a && !narrow ? "of" : "of comma" }, of, h("span", {}, periodOf(m))), a && !narrow ? h("span", {}, place(a, st.count)) : null);
    const el = label(`fig-${m}`, "fig", { x: X0 + 8, y: 0 }, content);
    el.dataset.m = m;
    el.removeAttribute("data-wrap");
    return { el, content };
  });
  // The existing phone grid extends to 699px and already splits these labels.
  const wide = W < 700 ? rows : rows.filter(({ el }) => el.offsetWidth > g.detailWidth);
  for (const { el } of wide) el.setAttribute("data-wrap", "");
  const line = Math.round(parseFloat(getComputedStyle(rows[0].el).lineHeight));
  for (const row of rows) {
    row.extra = Math.max(0, row.el.offsetHeight - line);
    row.lift = row.extra ? Math.max(0, row.extra - row.el.querySelector("b").offsetTop) : 0;
  }
  const extra = Math.max(...rows.map((row) => row.extra));
  const halfPair = .2 * Math.max(...w.slice(1).map((x, k) => x + w[k]));
  // The 40px tablet buttons and 26px desktop buttons sit just above the next weight.
  const buttonHalf = W < 700 ? 20 : 13;
  const gap = Math.max(you ? 62 : 56, 32 + 2 * buttonHalf);
  const front = (you ? 92 : 100) + (note ? note.offsetHeight + 7 : 0) + Math.max(0, w[0] - 40) * .2 + rows[0].extra;
  return {
    rows, extra, front, min: extra + Math.max(66, gap + halfPair),
    step(k, sub) {
      const next = sub - Math.max(.75, w[k + 1] * .2) - 15 - rows[k + 1].lift;
      return Math.min((sub - 14) / 2 + 2, next - buttonHalf - 12);
    },
  };
}

/* A line that branches: one arm for each figure, as thick as its weight, as long as its standing. */
function branch(u, i, me, you, y, sub, g) {
  const w = weightsOf(u), was0 = get(`line-${u.id}`)?.now.y ?? g.yy, my = R[i].rows.get(me.id), { X0, X1, X, phone, narrow, W, pad } = g, bx = phone ? X0 - 9 : X0 - 128, last = phone ? g.yy + g.figures.at(-1).y : y + (u.recipe.length - 1) * sub;
  put("trunk", bar(lines, "trunk"), { x: bx, x1: bx + (phone ? 3 : 4), y: (g.yy + last) / 2, t: last - g.yy + (phone ? 3 : 4), c: u.c }, { y: was0, t: 0, o: 1 });
  if (my && !phone) { const far = my.score > 78; label("avg", "avg", { x: X(my.score) + (far ? -8 : 8), ax: far ? 1 : 0, y: y - g.desktop.rows[0].extra - (you ? 42 : 47) - Math.max(0, w[0] - 50) * .2 }, words("average by weight")); }
  if (my && !phone) put("mean", bar(ground, "mean"), { x: X(my.score) - .75, x1: X(my.score) + .75, y: (g.yy + last + 14) / 2, t: last + 14 - g.yy, c: u.c }, { t: 0, y: g.yy });
  u.recipe.forEach(([m], k) => {
    const d = M[m], st = standing(m), a = st.rows.get(me.id), b = you && st.rows.get(you.id), row = g.figures?.[k], yy = phone ? g.yy + row.y : y + k * sub, t = Math.max(1.5, w[k] * (phone ? .3 : .4)), dim = w[k] ? 1 : .45;
    put(`lead-${m}`, bar(lines, "arm"), { x: bx, x1: a ? X0 : X0 - 8, y: yy, t: phone ? 3 : 4, c: u.c, o: dim }, { y: was0, x1: a ? X0 : X0 - 8, o: 1 }); if (a) put(`arm-${m}`, bar(lines, "arm"), { x: X0, x1: X(a.s), y: yy, t, c: u.c, o: dim }, { y: was0, x1: X0, o: 1 });
    if (phone) label(`fig-${m}`, "fig", { x: X0 + 7, y: g.yy + row.center, o: dim }, row.content);
    else {
      const { content, extra } = g.desktop.rows[k];
      label(`fig-${m}`, "fig", { x: X0 + 8, y: yy - t / 2 - 15 - extra / 2, o: dim }, content);
    }
    if (you) {
      if (b) put(`arm2-${m}`, bar(lines, "hollow"), { x: X0, x1: X(b.s), y: yy + t / 2 + 7, t: 7, c: u.c, o: dim }, { x1: X0 });
      const content = words(!b && !phone ? h("span", {}, you.short) : null, h("b", {}, b ? d.unit(val(you, m)).replace(" deliveries", "") : phone ? BRIEF[whyCell(you, m).word] ?? whyCell(you, m).word : whyCell(you, m).word), b ? h("span", {}, place(b, st.count)) : null);
      const key = `fig2-${m}`, y2 = yy + t / 2;
      const el = label(key, "fig2", phone ? { x: X0 + 4, y: y2 + 22 } : { x: b ? X(b.s) + 10 : X0, y: y2 + (b ? 8 : 9) }, content);
      el.dataset.m = m;
      // A long comparison such as births per 10,000 can cross either edge of a short scale.
      if (!phone && b && X(b.s) + el.offsetWidth + 10 > X1) {
        label(key, "fig2", { x: Math.max(X0 + el.offsetWidth, X(b.s)), ax: 1, y: y2 + 21 }, content);
      }
    } else { const pts = swarm([...st.rows].filter(([id]) => id !== me.id).map(([id, r]) => ({ id, r, x: X(r.s) })), 3, phone ? 28 : Math.max(8, sub - g.desktop.extra - 32 - t / 2 - (w[k + 1] ?? 0) * .2)); for (const p of pts) { const on = p.id === lit, py = yy + t / 2 + 4 + p.dy; put(`${m}:${p.id}`, disc("", p.id, u.c), { x: p.x, y: py, r: on ? 5.5 : p.r, f: on ? 1 : pale(), s: 0, t: 0, o: dim }, { y: g.yy }); spots.push({ key: `${m}:${p.id}`, r: p.r, x: p.x, y: py, id: p.id, u, m, says: () => `${byId.get(p.id).short} ${d.unit(val(byId.get(p.id), m))}`, long: () => `${byId.get(p.id).full}: ${d.unit(val(byId.get(p.id), m))}, ${d.name.toLowerCase()}, ${place(p.r, st.count)}` }); } }
    if (!phone) label(`end-${m}`, "end", { x: X1 + 12, y: yy + 8, o: dim }, words(h("span", {}, `${d.end} of ${st.count}`), h("b", {}, d.unit(st.best).replace(" deliveries", ""))));
    label(`w-${m}`, "weight", phone ? { x: W - pad, ax: 1, y: g.yy + row.weight, o: 1 } : { x: X0 - 12, ax: 1, y: yy - t / 2 - 15 - g.desktop.rows[k].lift }, words(h("b", {}, `${w[k]}%`), h("span", {}, "weight"))).dataset.m = m;
    if (k < u.recipe.length - 1) { // the boundary between two neighbors: what one gives, the other gets
      const n = u.recipe[k + 1][0], el = put(`step-${m}`, html(() => h("span", { class: "step", role: "group" })), phone ? { x: W - pad, ax: 1, y: g.yy + row.step } : { x: X0 - 12, ax: 1, y: yy + g.desktop.step(k, sub) });
      if (!el.firstChild) el.append(...[1, -1].flatMap((dir) => [h("button", { type: "button", "data-dir": dir }, s("svg", { viewBox: "0 0 12 8", width: 12, height: 8, "aria-hidden": "true" }, s("path", { d: dir > 0 ? "M1 7L6 1L11 7Z" : "M1 1L6 7L11 1Z" }))), el.lastChild === null && dir > 0 ? h("span", { "aria-hidden": "true" }, "move 5") : null].filter(Boolean)));
      el.setAttribute("aria-label", `Weight between ${d.name} and ${M[n].name}`);
      [...el.querySelectorAll('button')].forEach((btn, j) => { const dir = j ? -1 : 1, to = w.with(k, w[k] + 5 * dir).with(k + 1, w[k + 1] - 5 * dir), ok = to[k] >= 0 && to[k + 1] >= 0, says = `${d.name} ${w[k]}% to ${to[k]}%, ${M[n].name} ${w[k + 1]}% to ${to[k + 1]}%`; btn.disabled = !ok; btn.setAttribute("aria-label", says); btn.dataset.m = m; btn.onclick = () => weigh(u, to);
        const preview = (yes) => { for (const [id, z] of [[m, k], [n, k + 1]]) { const t = over.querySelector(`.weight[data-m="${id}"] b`); if (t) t.parentElement.classList.toggle("trial", yes && ok); if (t) t.textContent = yes && ok ? `${w[z]} → ${to[z]}%` : `${weightsOf(u)[z]}%`; } }; btn.onpointerenter = btn.onfocus = () => preview(true); btn.onpointerleave = btn.onblur = () => preview(false); });
    }
  });
}

function branchNote(u, me, you, g) {
  const { X0, X1, X, phone, W, pad } = g, my = R[u.i].rows.get(me.id);
  if (changed(u)) { const wasAll = rate(u, own(u)).rows, was = wasAll.get(me.id), was2 = you && wasAll.get(you.id); const el = label("undo", "undo", phone ? { x: X0 + 7, y: g.yy + (you ? 78 : 52) } : you ? { x: X0 + 8, y: g.yy + 50 } : my && my.score < 50 ? { x: X1, ax: 1, y: g.yy + 57 } : { x: X0 + 8, y: g.yy + 57 }, words(h("span", {}, was ? `${f1(was.score)}${was2 ? ` and ${f1(was2.score)}` : ""} with weights ${own(u).join(", ")}` : `No rating with weights ${own(u).join(", ")}`), h("button", { type: "button", class: "ev-act", id: "undo" }, "Undo"))); el.querySelector("button").onclick = () => weigh(u, own(u)); if (was && !phone) put("before", bar(lines, "before"), { x: X(was.score) - 1.5, x1: X(was.score) + 1.5, y: g.yy, t: 30, c: u.c }); return el; }
  else if (you) { const z = turn(u, me, you); if (z) {
    const el = label("turn", "turn", { x: X0 + (phone ? 7 : 8), y: g.yy + (phone ? 78 : 40) }, words(...(z.to ? ["Moving ", h("b", {}, `${z.n}% of the weight`), ` from ${z.says} puts `, h("b", {}, z.gains.short), " ahead ", h("button", { type: "button", class: "ev-act", id: "turn" }, "Move it")] : [h("b", {}, `${z.leads.short} ahead${z.level ? " or level" : ""} at any weights`)])));
    // The overlay has zero layout width. Give the short comparison note
    // its natural width up to the same right margin as the transfer prompt.
    el.style.maxWidth = `${W - pad - X0 - 8}px`;
    el.style.width = phone || z.to ? el.style.maxWidth : "max-content";
    const btn = el.querySelector("button"); if (btn) { btn.setAttribute("aria-label", `Move ${z.n}% of the weight: ${z.moved.map(([m, a, b]) => `${M[m].name} ${a}% to ${b}%`).join(", ")}`); btn.onclick = () => weigh(u, z.to);
      // Blur can follow a committed move. Restore the current weights, not the preview's starting values.
      const show = (yes) => { const current = weightsOf(u); for (const [m, a, b] of z.moved) { const t = over.querySelector(`.weight[data-m="${m}"] b`); if (t) { t.parentElement.classList.toggle("trial", yes); t.textContent = yes ? `${a} → ${b}%` : `${current[u.recipe.findIndex(([id]) => id === m)]}%`; } } }; btn.onpointerenter = btn.onfocus = () => show(true); btn.onpointerleave = btn.onblur = () => show(false); }
    return el;
  } }
}

/** The least weight that has to change hands inside a reason before the other hospital has the higher rating: taken from the figure that helps the leader most, given to the one that helps the other most. */
function turn(u, me, you) {
  const w = weightsOf(u), at = rate(u, w).rows, a = at.get(me.id), b = at.get(you.id); if (!a || !b) return null;
  const up = a.score >= b.score, [leads, gains] = up ? [me, you] : [you, me], st = (x, m) => standing(m).rows.get(x.id)?.s; if (u.recipe.some(([m]) => st(me, m) === undefined || st(you, m) === undefined)) return null;
  const d = u.recipe.map(([m]) => st(leads, m) - st(gains, m)), k = d.indexOf(Math.min(...d)); if (d[k] >= 0) return { leads, level: d[k] === 0 };
  const to = [...w], of = (x) => round(u.recipe.reduce((s, [m], i) => s + to[i] * st(x, m), 0) / 100, 1); let n = 0;
  while (of(gains) <= of(leads)) { const from = d.map((v, i) => [v, i]).filter(([, i]) => i !== k && to[i] > 0).sort((p, q) => q[0] - p[0])[0]; if (!from) return { leads }; to[from[1]]--; to[k]++; n++; }
  const gave = w.map((x, i) => i).filter((i) => to[i] < w[i]).sort((p, q) => d[q] - d[p]), brief = (i) => `${M[u.recipe[i][0]].brief}${doubted(me, u.recipe[i][0]) || doubted(you, u.recipe[i][0]) ? " (in doubt)" : ""}`;
  return { leads, gains, to, n, says: `${gave.map(brief).join(" and ")} to ${brief(k)}`, moved: [...gave, k].map((i) => [u.recipe[i][0], w[i], to[i]]) };
}

/* Every hospital on its own line, the marks where they were from 0 to 100. */
const HEAD = { emergency: "Emergency", joint: "Hip or knee", birth: "Birth", heart: "Heart", comfort: "Comfort" };
const ORDERS = { gap: "Widest gap first", steady: "By lowest rating, high to low", name: "By name", ...Object.fromEntries(USES.map((u) => [u.id, `${HEAD[u.id]}, high to low`])) };
const chosen = () => USES.filter((u) => state.value.reasons.includes(u.id));
function ranked() {
  const us = chosen(), rows = H.map((x) => { const got = us.map((u) => ({ u, g: R[u.i].rows.get(x.id) })).filter((z) => z.g).sort((a, b) => a.g.score - b.g.score); return { x, got, lo: got[0], hi: got.at(-1), gap: got.length ? got.at(-1).g.score - got[0].g.score : 0 }; });
  const all = rows.filter((r) => r.got.length === us.length), o = state.value.order, by = o === "gap" ? (r) => -r.gap : o === "steady" ? (r) => -r.lo.g.score : useOf(o) ? (r) => -(R[useOf(o).i].rows.get(r.x.id)?.score ?? -1) : () => 0;
  all.sort((a, b) => by(a) - by(b) || a.x.short.localeCompare(b.x.short)); return { us, all, some: rows.filter((r) => r.got.length && r.got.length < us.length) };
}
function everyone(top, base, me, X, g) {
  const { all } = ranked(), { X0, X1, W, pad, phone } = g, pitch = phone ? 60 : clamp((base - top - 10) / Math.max(all.length, 1), 21, 38), r = phone ? 9.5 : pitch < 24 ? 7.5 : 8; let y = top + (phone ? 30 : 8);
  for (const row of all) {
    const id = row.x.id, on = id === me.id, hot = id === lit, yy = y + (phone ? 15 : 0);
    if (on) put("band", bar(ground, "band"), { x: 0, x1: W, y: y + (phone ? 2 : 0), t: phone ? 58 : pitch }); if (hot && !on) put("hot", bar(ground, "band"), { x: 0, x1: W, y: y + (phone ? 2 : 0), t: phone ? 58 : pitch });
    put(`rail-${id}`, bar(lines, "rail"), { x: X(row.lo.g.score), x1: X(row.hi.g.score), y: yy, t: on ? 3 : 1.25 }, { x: X(row.lo.g.score), x1: X(row.lo.g.score) });
    const b = label(`row-${id}`, `rowname${on ? " on" : ""}`, phone ? { x: pad, y: y - 14 } : { x: X0 - 18, ax: 1, y }, words(row.x.short), "button"); b.type = "button"; b.dataset.h = id; b.setAttribute("aria-pressed", String(on)); b.setAttribute("aria-label", `${row.x.full}. ${row.got.toReversed().map((z) => `${z.u.name} ${f1(z.g.score)}`).join(", ")}. ${apart(row.hi.g.score, row.lo.g.score)} apart`); b.onclick = () => state.set({ hospital: id }); b.onfocus = () => { if (b.matches(":focus-visible")) light(id); }; b.onblur = () => light(null);
    label(`gap-${id}`, `apart${on ? " on" : ""}`, phone ? { x: W - pad, ax: 1, y: y - 14 } : { x: X1 + 26, y }, words(`${apart(row.hi.g.score, row.lo.g.score)} apart`));
    const lane = row.got.map(() => 0), at = row.got.map((z) => X(z.g.score)); for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] < 2 * r) { if (!lane[i - 1]) lane[i - 1] = -1; lane[i] = -lane[i - 1]; }
    row.got.forEach((z, i) => { const el = put(`${z.u.id}:${id}`, disc(z.u.letter, id, z.u.c), { x: at[i], y: yy + lane[i] * (phone ? 8 : 6), r, f: on || hot ? 1 : 0, s: 1, t: 1 }); if (on) dots.append(el); });
    spots.push({ row: true, id, y: y, half: pitch / 2 }); y += pitch;
  }
  if (!all.length) label("empty", "none", { x: X0, y: y + 20 }, words("No hospital has a rating for all of these."));
  return y - (phone ? 20 : 4) + (all.length ? 0 : 60);
}

const dot = (odd) => s("svg", { width: 10, height: 10, viewBox: "0 0 10 10", "aria-hidden": "true" }, s("circle", { cx: 5, cy: 5, r: 4, class: odd ? "odd" : "" }));
/* what the numbers are, on top of the scale they are read from */
function scaleLine(all, X0, X1, W, pad, phone, you, me) {
  scale.style.marginLeft = `${X0 - pad}px`; scale.style.maxWidth = `${W - pad - X0}px`; const more = all && ranked().some.length;
  const out = all && ranked().some.some((r) => r.x === me); scale.replaceChildren(h("span", { id: "what" }, `Valley Desk rating from Medicare data, nine-county ${AREA}, ${datesFor(all ? chosen() : USES)}`), ...(more ? [h("span", { id: "lack" }, `${more} more rated for only some${out ? `, ${me.short} too` : ""}`)] : phone && !all && !you ? [h("span", { class: "dotkey" }, dot(false), "one other hospital"), ["", "birth"].includes(state.value.open) && R[2].list.some((g) => g.x !== me && doubted(g.x, "PC_02")) ? h("span", { class: "dotkey" }, dot(true), "rating in doubt") : null].filter(Boolean) : []));
}
function axis(y, foot, phone, all) {
  const { X0, X1, X, pad } = G; order.hidden = !all; order.style.left = `${pad}px`; order.style.top = `${y - (phone ? 44 : 11)}px`;
  for (const t of [0, 50, 100]) { put(`g${t}`, vline, { x: X(t), y: y + 12, y1: foot }).setAttribute("class", t ? "grid" : "zero"); }
  label("a0", "tick", { x: X0, y }, words(h("b", {}, "0"), h("span", {}, X1 - X0 < 540 ? "last on all" : "last on every figure"))); label("a100", "tick", { x: X1, ax: !phone && !all && X1 - X0 < 210 ? .9 : 1, y }, words(h("span", {}, X1 - X0 < 540 ? "first on all" : "first on every figure"), h("b", {}, "100"))); label("a50", "tick", { x: X(50) , ax: .5, y }, words(h("b", {}, "50")));
}

/* ---------- touch ---------- */
function others(u, i, b) {
  let el = over.querySelector(`.others[data-use="${u.id}"]`); if (!el) { el = h("button", { type: "button", class: "others", "data-use": u.id }); over.append(el); let k = -1;
    const go = (n) => { const all = R[u.i].list.filter((g) => g.x.id !== state.value.hospital && g.x.id !== state.value.with).toReversed(); k = clamp(n, 0, all.length - 1); light(all[k].x.id, u); announce(spots.find((p) => p.id === all[k].x.id && p.u === u && !p.m)?.long() ?? ""); };
    el.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); go(k < 0 ? 0 : k + d); } if (e.key === "Home") { e.preventDefault(); go(0); } if (e.key === "End") { e.preventDefault(); go(1e4); } };
    el.onfocus = () => { if (el.matches(":focus-visible")) go(k < 0 ? 0 : k); }; el.onblur = () => light(null); el.onclick = (e) => { if (!e.detail && lit) compare(lit); }; }
  el.setAttribute("aria-label", `${R[i].count - [state.value.hospital, state.value.with].filter((id) => R[i].rows.has(id)).length} other hospitals rated for ${u.what}. Arrow keys go from one to the next, Enter compares`); Object.assign(el.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` }); el.dataset.live = "1";
}
let litAt = null;
function light(id, u = null, m = null) { if (id === lit && u === litAt?.u && m === litAt?.m) return; const was = lit; lit = id; litAt = id ? { u, m } : null; if (was !== lit) relight(was); tag(true); }
/* only the marks of one hospital change: no need to draw the page again */
function relight(was) { if (state.value.view === "all") { draw(true); return; } for (const [id, on] of [[was, false], [lit, true]]) for (const p of spots) if (p.id === id && !p.row) { const g = get(p.key)?.el; if (!g) continue; for (const c of g.querySelectorAll("circle")) c.setAttribute("r", on ? 5.5 : p.r); g.querySelector(".full").style.fillOpacity = on ? 1 : pale(); } }
let under = [];
/* the name of a mark takes the place of the marks it would cover */
function tag(now) {
  over.querySelectorAll(".tag").forEach((n) => n.remove()); for (const el of under) el.style.visibility = ""; under = []; if (!lit || state.value.view === "all") return;
  const width = app.clientWidth;
  for (const p of spots.filter((p) => p.id === lit && (litAt.m ? p.m : !p.m))) {
    const here = p.u === litAt.u && (p.m ?? null) === (litAt.m ?? null), el = h("span", { class: `tag${here ? " here" : ""}` }, here ? p.says() : p.m ? M[p.m].unit(val(byId.get(p.id), p.m)) : f1(R[p.u.i].rows.get(p.id).score));
    over.append(el);
    let left = p.x > G.X1 - 160;
    // Keep the mark visible. If the label would cross an edge, use the roomier side and wrap it there.
    if (el.offsetWidth + 16 > (left ? p.x : width - p.x)) {
      left = p.x > width / 2;
      Object.assign(el.style, { width: "max-content", maxWidth: `${Math.max(p.x, width - p.x) - 16}px`, whiteSpace: "normal", overflowWrap: "anywhere" });
    }
    el.style.transform = `translate(${p.x + (left ? -8 : 8)}px, ${p.y}px) translate(${left ? "-100%" : "0"}, -50%)`;
    const w = el.offsetWidth, hh = el.offsetHeight / 2, x0 = left ? p.x - 8 - w : p.x + 8; for (const q of spots) if (q !== p && q.u === p.u && q.m === p.m && q.x + q.r > x0 && q.x - q.r < x0 + w && Math.abs(q.y - p.y) < hh + q.r) { const g = get(q.key)?.el; if (g) { g.style.visibility = "hidden"; under.push(g); } }
  }
}
const near = (e) => { const b = app.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; if (state.value.view === "all") return spots.find((p) => Math.abs(p.y - y) <= p.half); let best = null, d = coarse.matches ? 24 : 16; for (const p of spots) { const n = Math.hypot(p.x - x, p.y - y); if (n < d) { d = n; best = p; } } return best; };
const compare = (id) => { light(null); state.set({ with: id === state.value.with ? "" : id }); };
app.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; const inside = !e.target.closest("header, .k-corner, .ev-list, .why, .step, .undo, .turn"), p = inside && near(e); app.classList.toggle("aim", !!p); light(p ? p.id : null, p?.u, p?.m ?? null); });
app.addEventListener("pointerleave", () => light(null));
app.addEventListener("click", (e) => { if (e.target.closest("header, .k-corner, .ev-list, .why, .step, .undo, .turn, .rowname") || !e.detail) return; const p = near(e); if (!p) return; if (p.row) state.set({ hospital: p.id }); else compare(p.id); });
addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented && state.value.view === "one" && state.value.open && !document.querySelector(".k-sheet:not([hidden])") && !e.target.closest?.(".ev-list")) state.set({ open: "" }); });

/* ---------- the words ---------- */
/* only the figures that count */
const datesFor = (us) => datesOf(us.flatMap((u) => u.recipe.filter((_, i) => weightsOf(u)[i]).map((r) => r[0])));
/** The sentence to cite, from what is chosen now. */
function cite() {
  const v = state.value, me = byId.get(v.hospital), you = byId.get(v.with), open = useOf(v.open), all = v.view === "all", us = all ? chosen() : open ? [open] : USES, low = (u) => u.name.toLowerCase(), and = (a) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`);
  const one = (x, u, brief) => { const g = R[u.i].rows.get(x.id); return g ? `${f1(g.score)}${u.id === "birth" && doubted(x, "PC_02") ? " (in doubt)" : ""}${brief ? "" : `, ${place(g, R[u.i].count)}`}` : noWords(x, whyNot(x, u, weightsOf(u))).replace("No", "no"); };
  const scaleSays = `Valley Desk rating among hospitals of the nine-county ${AREA}, from 0, last on every figure, to 100, first on every figure`; let body;
  if (all) {
    const { all: rows } = ranked(), mine = rows.find((r) => r.x === me), wide = rows.toSorted((a, b) => b.gap - a.gap)[0], best = rows.toSorted((a, b) => b.lo.g.score - a.lo.g.score)[0], says = (r) => `${r.x.full}: ${low(r.hi.u)} ${f1(r.hi.g.score)}, ${low(r.lo.u)} ${f1(r.lo.g.score)}, ${apart(r.hi.g.score, r.lo.g.score)} points apart`;
    body = `${scaleSays}, for ${and(us.map(low))}. ${rows.length} hospital${rows.length === 1 ? " has" : "s have"} every one of these ratings; ${ranked().some.length} with only some are left out.${rows.length ? ` ${mine ? `${says(mine)}${mine === wide ? ", the widest gap." : "."}` : `${me.full} is among those without every rating.`}${mine === wide ? "" : ` Widest gap: ${says(wide)}.`} ${best.x.full}’s lowest rating is ${f1(best.lo.g.score)}; no other hospital’s lowest is higher.` : ""}`;
  } else if (you) body = `${scaleSays}. ${us.map((u) => { const a = R[u.i].rows.get(me.id), b = R[u.i].rows.get(you.id); return `${u.name}: ${me.full} ${one(me, u)}; ${you.full} ${one(you, u)}${a && b ? `; ${apart(a.score, b.score)} points apart` : ""}.`; }).join(" ")}`;
  else { const got = us.map((u) => R[u.i].rows.get(me.id)).filter(Boolean).map((g) => g.score); body = `${me.full}, ${scaleSays}: ${us.map((u) => `${low(u)} ${one(me, u)}`).join("; ")}.${got.length > 1 ? ` Highest and lowest are ${apart(Math.max(...got), Math.min(...got))} points apart.` : ""}`; }
  if (open && !all) body += ` It averages ${and(open.recipe.map(([m], i) => [m, weightsOf(open)[i]]).filter(([, w]) => w).map(([m, w]) => `${M[m].name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())} (${w}%; ${[me, you].filter(Boolean).map((x) => `${you ? `${x.short} ` : ""}${val(x, m) === null ? whyCell(x, m).word : `${M[m].unit(val(x, m))}${doubted(x, m) ? " as published, in doubt" : ""}`}`).join(", ")}; ${periodOf(m)})`))}.`;
  if (open && !all && you && !changed(open)) { const z = turn(open, me, you); if (z?.to) body += ` ${z.gains.full} would rate higher if ${z.n}% of the weight moved from ${z.says}.`; else if (z) body += ` No weights would put the other hospital ahead of ${z.leads.full}.`; }
  const moved = us.filter(changed); return [body, moved.length ? `Weights changed by the reader: ${moved.map((u) => `${low(u)} ${weightsOf(u).join(", ")} in place of ${own(u).join(", ")}`).join("; ")}.` : "", "Small gaps may not be real: Medicare gives no margins for these figures.", `Source: Centers for Medicare & Medicaid Services, hospital quality files, November 2026 release, covering ${datesFor(us)}; the reasons, figures and weights are chosen by the Valley Desk.`].filter(Boolean);
}
/* a veterans hospital is ranked with the others, on its veterans */
const whereIs = (x) => `${x.county} County${x.type === "veterans" ? ", veterans only" : ""}`;
function heading(me, you, all) {
  const { all: rows, us } = all ? ranked() : { all: [], us: [] }; app.classList.toggle("everyone", all); name.hidden = all; name.textContent = me.full; rest.textContent = all ? `${rows.length} ${AREA} hospital${rows.length === 1 ? "" : "s"} by the reason you go` : " by the reason you go"; document.title = `${all ? `${AREA} hospitals` : me.full} by the reason you go`;
  other.textContent = you ? you.full : "Compare with another hospital"; other.classList.toggle("bare", !you); pair.hidden = all; const held = [other, alone].includes(document.activeElement); pair.replaceChildren(...(you ? [s("svg", { width: 30, height: 11, viewBox: "0 0 30 11", class: "hollowkey", "aria-hidden": "true" }, s("rect", { x: 1, y: 1.5, width: 28, height: 8 })), h("span", {}, other, h("span", { class: "in" }, whereIs(you))), alone] : [h("span", {}, whereIs(me)), other]));
  if (held && !all) other.focus({ preventScroll: true });
  views.forEach((b, i) => { b.setAttribute("aria-pressed", String((i === 1) === all)); b.replaceChildren(mini(i, me), h("span", {}, i ? "All hospitals" : "One hospital")); });
  const on = byId.get(lit) ?? me; if (all) {
    if (!keys.children.length) keys.append(h("span", {}, "Rated for all of"), ...USES.map((u) => h("button", { type: "button", "data-use": u.id, style: { "--c": u.c }, onclick: () => { const now = chosen(), has = now.includes(u); state.set({ reasons: USES.filter((x) => (x === u ? !has : now.includes(x))).map((x) => x.id) }); } }, h("i", {}, u.letter), h("span", {}, u.name), h("b", {}))));
    keys.querySelectorAll("button").forEach((b, i) => { const u = USES[i], isOn = us.includes(u), g = R[i].rows.get(on.id); b.setAttribute("aria-pressed", String(isOn)); b.disabled = isOn && us.length <= 2; b.lastChild.textContent = g ? f1(g.score) : app.clientWidth < 640 ? "none" : "no rating"; }); order.textContent = ORDERS[state.value.order];
  }
}
/* the two pictures, drawn small from what they hold now */
function mini(i, me) {
  const X = (t) => 12 + t * .4, g = s("svg", { width: 56, height: 34, viewBox: "0 0 56 34", "aria-hidden": "true" });
  if (!i) USES.forEach((u, k) => { const r = R[k].rows.get(me.id), y = 5 + k * 6, x = 9.5 - k * 2; g.append(s("path", { d: `M${x} 0V${y}H12`, style: { stroke: u.c }, "stroke-width": 1, fill: "none" })); if (r) g.append(s("path", { d: `M12 ${y}H${X(r.score)}`, style: { stroke: u.c }, "stroke-width": 2.25 }), s("circle", { cx: X(r.score), cy: y, r: 2.4, style: { fill: u.c } })); });
  else ranked().all.slice(0, 5).forEach((row, k) => { const y = 5 + k * 6; g.append(s("path", { d: `M${X(row.lo.g.score)} ${y}H${X(row.hi.g.score)}`, stroke: "currentColor", "stroke-width": .75 }), ...row.got.map((z) => s("circle", { cx: X(z.g.score), cy: y, r: 2.2, style: { fill: z.u.c } }))); }); return g;
}

/* ---------- choosing ---------- */
function choose(by, now, pick, skip) {
  const f = find({ placeholder: "Find a hospital or county", "aria-label": "Find a hospital or county" }), any = H.filter((x) => x.id !== skip && R.some((r) => r.rows.has(x.id))).sort((a, b) => a.full.localeCompare(b.full));
  const rows = any.map((x) => h("button", { type: "button", class: "k-row", "data-h": x.id, "aria-pressed": String(x.id === now), onclick: () => { closeSheet(true); pick(x.id); } }, h("span", { class: "n" }, x.full), h("span", { class: "county" }, x.county), rail(x))), none = h("p", { class: "nomatch", hidden: true }, "No rated hospital has that name or county");
  f.input.oninput = () => { const t = f.input.value.toLowerCase().replace(/[.'’]/g, "").trim(); let n = 0; rows.forEach((r, i) => { const x = any[i]; r.hidden = !`${x.full} ${x.short} ${x.old.join(" ")} ${x.ccn} ${x.county}`.toLowerCase().replace(/[.'’]/g, "").includes(t); if (!r.hidden) n++; }); none.hidden = n > 0; };
  f.input.onkeydown = (e) => { if (e.key !== "Enter") return; e.preventDefault(); /* or the key goes on to press the word that gets the focus back */ rows.find((r) => !r.hidden)?.click(); };
  openSheet(by, h("div", { class: "chooser" }, f.el, rows, none), { focus: f.input });
}
const rail = (x) => s("svg", { width: 112, height: 18, viewBox: "0 0 112 18", role: "img", "aria-label": USES.map((u) => { const r = R[u.i].rows.get(x.id); return `${u.name} ${r ? f1(r.score) : "no rating"}`; }).join(", ") }, s("path", { d: "M6 9H106", class: "r" }), USES.map((u) => { const r = R[u.i].rows.get(x.id); return r ? s("circle", { cx: 6 + r.score, cy: 9, r: 4, style: { fill: u.c } }) : null; }).filter(Boolean));
name.onclick = () => choose(name, state.value.hospital, (id) => state.set({ hospital: id, with: state.value.with === id ? "" : state.value.with }));
other.onclick = () => choose(other, state.value.with, (id) => state.set({ with: id }), state.value.hospital);
order.onclick = () => openSheet(order, h("div", {}, Object.entries(ORDERS).filter(([k]) => !useOf(k) || state.value.reasons.includes(k)).map(([k, t]) => h("button", { type: "button", class: "k-row", "aria-pressed": String(k === state.value.order), onclick: () => { closeSheet(true); state.set({ order: k }); } }, t))));

/* ---------- list, source, download ---------- */
const DEFS = () => [`Each rating runs from 0 to 100. For every figure in it, a hospital’s standing is the share of the other reporting hospitals in the nine counties that it is ahead of, a tie counting half; the rating is the average of those standings by the weights shown. Shorter, fewer or more ranks higher as each figure says.`,
  ...USES.map((u) => `${u.name}: ${u.recipe.map(([m], i) => `${weightsOf(u)[i]}% ${M[m].name.toLowerCase()}`).join(", ")}.`), "The figures are Medicare’s. The reasons, the choice of figures and the weights are the Valley Desk’s.", "A hospital is rated only if Medicare printed every figure that counts. Ratings compare hospitals with one another; Medicare gives no margin for these rates, so a small gap may not be a real one."];
const cellText = (x, m) => { const c = x.cells.get(m), st = standing(m), r = st.rows.get(x.id); if (!r) return whyCell(x, m); return `${M[m].unit(c.v)}${doubted(x, m) ? " as published, in doubt" : ""} ${M[m].of}, ${place(r, st.count)}, ${c.n === null ? `number of ${M[m].n} not in the file` : `${c.n.toLocaleString("en-US")} ${M[m].n}`}, ${span(c.from, c.to)}`; };
function lists() {
  listing = table({ name: "Hospitals and their ratings", things: ["hospital", "hospitals"], sort: ["name", "up"],
    columns: [{ id: "name", head: "Hospital", value: (r) => r.x.full }, ...USES.map((u) => ({ id: u.id, head: HEAD[u.id], unit: "of 100", decimals: 1, value: (r) => r[u.id], means: `Valley Desk rating for ${u.what}, 0 to 100` })), { id: "county", head: "County", value: (r) => r.x.county, width: 110 }, { id: "stars", head: "Medicare’s overall rating", unit: "stars of 5", decimals: 0, value: (r) => r.x.stars ?? gap("unreported", "none given"), means: "Medicare’s overall hospital rating, November 2026 release" }],
    search: (r) => [r.x.short, r.x.ccn, ...r.x.old, r.x.city],
    record: (r) => ({ ids: r.x.ccn ? [["Medicare number", r.x.ccn]] : [], facts: USES.flatMap((u) => u.recipe.map(([m]) => [`${u.letter}. ${M[m].name}`, cellText(r.x, m)])), links: !r.x.ccn ? [] : [["Medicare Care Compare: this hospital", `https://www.medicare.gov/care-compare/details/hospital/${r.x.ccn}`], ...SOURCES.map((d) => [`${NAMES[d.id.replace("regional:", "")] ?? d.title}, this hospital’s rows`, rowsOf(d.url, r.x.ccn)])] }),
    onchoose: (id) => { if (id) state.set({ hospital: id, with: state.value.with === id ? "" : state.value.with }); }, onpoint: (id) => light(id, id ? useOf(state.value.open) ?? USES.find((u) => R[u.i].rows.has(id)) : null) });
  listing.onopen = (is) => state.set({ list: is }, { replace: true });
}
/* Medicare's own service gives one hospital's rows of a file */
const rowsOf = (url, ccn) => { const id = url.match(/dataset\/([a-z0-9]{4}-[a-z0-9]{4})/)?.[1]; return id ? `https://data.cms.gov/provider-data/api/1/datastore/query/${id}/0?${new URLSearchParams({ "conditions[0][property]": "facility_id", "conditions[0][value]": ccn, limit: "200" })}` : url; };
const BRIEF = { "not in Medicare’s file": "not in file", "cancer hospital, not ranked": "cancer hospital", "no Medicare number": "not in file", "not in this Medicare program": "not in program", "no patients qualified": "none qualified", "no births at this hospital": "no births" };
const NAMES = { "cms-hospital-timely-care-2026-11": "Medicare: timely and effective care", "cms-hospital-complications-deaths-2026-11": "Medicare: complications and deaths", "cms-hospital-maternal-health-2026-11": "Medicare: maternal health", "cms-hospital-patient-experience-2026-11": "Medicare: patient survey", "cms-hospital-overall-stars-2026-11": "Medicare: overall star ratings", "cms-hospital-readmissions-2026-11": "Medicare: returns to hospital" };
const sync = () => { if (!listing) return; const rows = H.map((x) => ({ id: x.id, x, ...Object.fromEntries(USES.map((u) => { const r = R[u.i].rows.get(x.id); const g = !r && whyNot(x, u, weightsOf(u)); return [u.id, r ? r.score : gap(g.gap, BRIEF[g.word] ?? g.word)]; })) })); listing.set({ rows, chosen: state.value.hospital }); acts?.changed(!state.isDefault()); };
const source = () => ({ cite: cite(), from: [links(SOURCES.map((d) => [NAMES[d.id.replace("regional:", "")] ?? d.title, d.url, "November 2026 release"]))],
  counted: [`${AREA}: Bucks, Chester, Delaware, Montgomery and Philadelphia counties in Pennsylvania; Burlington, Camden, Gloucester and Mercer in New Jersey.`, "Each figure is ranked among the open hospitals there that report it. A rating averages those ranks by the Valley Desk’s weights, from 0, last on every figure, to 100, first on every figure.", "One Medicare number can cover several campuses.", "Medicare keeps Fox Chase Cancer Center in a separate file for cancer hospitals, so it is not ranked here.", "Medicare gives no margins for these rates. Small gaps may not be real."] });
function download() {
  const v = state.value, figs = [...new Set(USES.flatMap((u) => u.recipe.map((r) => r[0])))];
  save({ file: `hospital-ratings-by-reason-${byId.get(v.hospital).ccn}`, what: "Valley Desk ratings of hospitals by the reason you go, with the Medicare figures behind them", shown: listing.says, dates: datesOf(figs), source: ["Medicare hospital quality files, November 2026 release", "https://data.cms.gov/provider-data/topics/hospitals"], definitions: DEFS(),
    choices: { Place: `${AREA}, nine counties: Bucks, Chester, Delaware, Montgomery and Philadelphia in Pennsylvania; Burlington, Camden, Gloucester and Mercer in New Jersey`, Hospital: byId.get(v.hospital).full, ...(v.with ? { "Compared with": byId.get(v.with).full } : {}), Weights: USES.map((u) => `${u.name} ${weightsOf(u).join("/")}`).join("; "), Address: location.href },
    columns: [{ id: "name", head: "Hospital", value: (r) => r.x.full }, { id: "ccn", head: "Medicare number", value: (r) => r.x.ccn || gap("na", "no Medicare number") }, { id: "county", head: "County", value: (r) => r.x.county }, { id: "chosen", head: "On the page", value: (r) => (r.id === v.hospital ? "chosen" : r.id === v.with ? "compared" : "listed") },
      ...USES.map((u) => ({ id: u.id, head: `${u.name}, Valley Desk rating`, unit: "of 100", value: (r) => r[u.id], means: `Valley Desk rating for ${u.what}` })), { id: "stars", head: "Medicare’s overall rating", unit: "stars of 5", value: (r) => r.x.stars ?? gap("unreported", "none given") }, { id: "remark", head: "Remark", value: (r) => (doubted(r.x, "PC_02") ? "Cesarean figure as published, in doubt; the birth rating rests on it" : "none") },
      ...figs.flatMap((m) => [{ id: m, head: M[m].name, unit: m === "OP_18b" ? "minutes" : m === "PC_07b" ? "per 10,000 deliveries" : "%", value: (r) => val(r.x, m) ?? whyCell(r.x, m), means: `${M[m].of}, ${periodOf(m)}` }, { id: `${m}-n`, head: `${M[m].name}, ${M[m].n}`, value: (r) => r.x.cells.get(m)?.n ?? gap("unreported", "not in the file") }])], rows: listing.rows });
}

/* ---------- start ---------- */
const right = (v) => { const has = (id) => byId.has(id) && R.some((r) => r.rows.has(id)), us = USES.filter((u) => v.reasons.includes(u.id)).map((u) => u.id); const mine = byId.has(v.hospital) ? v.hospital : ONE; return { hospital: mine, with: has(v.with) && v.with !== mine ? v.with : "", open: useOf(v.open) ? v.open : "", view: v.view === "all" ? "all" : "one", reasons: us.length > 1 ? us : DEFAULT, order: v.order in ORDERS ? v.order : "gap", weights: v.weights.filter((x) => { const u = useOf(x.split(".")[0]); return u && [u.id, ...weightsOf(u)].join(".") === x && changed(u); }) }; };
try {
  await load(); await document.fonts.load("600 38px 'IBM Plex Sans'"); await document.fonts.load("400 16px 'IBM Plex Sans'"); R = USES.map((u) => rate(u, weightsOf(u))); mend(state, right); R = USES.map((u) => rate(u, weightsOf(u))); lists();
  acts = corner({ reset: () => state.reset(), source, download, list: listing }); app.append(head, stage, svg, over, order, acts.el);
  draw(true); state.subscribe((v, what) => { if (what?.length === 1 && what[0] === "list") return acts.changed(!state.isDefault()); draw(false); });
  if (state.value.list) listing.open(acts.list, { quiet: true });
  const fit = () => { if (app.clientWidth !== drawn.w || innerHeight !== drawn.h) draw(true); }; dark.addEventListener("change", () => draw(true)); new ResizeObserver(fit).observe(app); addEventListener("resize", fit); fit();
  ready();
} catch (e) { fail(e); }
