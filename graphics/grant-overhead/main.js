// Overhead on a research dollar: each recipient is one dollar note. Its projects lie across it as deep as their share of its research money, and each one's overhead runs on past the note's edge.
import { q, createState, h, fmt, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, mend } from "../shared/corner.js";
import { list as things, download } from "../shared/evidence.js";
import { show, short, search } from "../shared/names.js";
import { IC, KINDS, FEW, SETS, SAY, ROWAN, kindOf, typeOf, notes, reach, cents, sum, one, c1 } from "./model.js";
import { rosette } from "./engrave.js";

const HOME = { kind: "r01", set: "universities", year: 2025, order: "", against: "", without: [], joined: "", award: "", list: "" };
const app = document.querySelector("#app"), state = createState(HOME), still = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), smooth = (u) => u * u * (3 - 2 * u), esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const held = new Map(); // the projects of each year that has been opened
let rows = [], byYear, noticed, survey, landed, st, N = [], L = { rows: [] }, over = "", anim = 0, first = true, uni = "", asked = 0;

/* ---------- what is on the page ---------- */
const word = (id) => h("button", { id, type: "button", class: "k-word", "aria-haspopup": "dialog", "aria-expanded": "false" });
const kindWord = word("kind"), setWord = word("set"), orderWord = word("order"), when = h("span", {}), art = document.createElementNS("http://www.w3.org/2000/svg", "svg"); art.setAttribute("aria-hidden", "true");
const heads = h("div", { id: "heads" }), sides = h("div", { id: "sides" }), hits = h("div", { id: "hits", role: "group", "aria-label": "Projects" }), fig = h("div", { id: "fig" }, art, heads, sides, hits), docket = h("div", { id: "docket" }), foot = h("div", { id: "foot" });
app.append(h("header", {}, h("h1", {}, h("span", { class: "over" }, "Indirect costs"), " per ", h("span", { class: "work" }, "direct dollar")), h("p", { id: "what" }, "NIH ", kindWord, " at Philadelphia-area ", setWord, when, orderWord)), fig, docket, foot);
const nameOf = (id) => (id === "limr" ? "Lankenau Institute" : short(id)), fullOf = (id) => (st.joined && id === ROWAN[0] ? "Rowan University with its School of Osteopathic Medicine" : show(id));
const projects = (n) => `${fmt.n(n)} ${n === 1 ? "project" : "projects"}`, usd = (v) => fmt.usd(v), M = (v) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`), ORDER = { "": "highest ratio first", projects: "most projects first" };
const last = () => noticed.at(-1).year, soFar = (y) => (y === last() ? " so far" : ""), fiscal = (y) => `fiscal ${y}${soFar(y)}`;
/** The difference between two ratios, from the figures as they are shown. */
const apart = (a, b) => (a === null || b === null || b === undefined ? null : (Math.round(one(a) * 10) - Math.round(one(b) * 10)) / 10);
const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${one(Math.abs(v))}¢`;
const base = () => SETS[st.set][0], against = () => (N.some((n) => n.id === st.against) ? st.against : base());
/** An ratio of fewer than ten projects is not set, or ranked, as one of hundreds is. */
const few = (n) => n.kept.length < FEW;
const ranked = (l) => l.sort((a, b) => few(a) - few(b) || (st.order === "projects" ? b.kept.length - a.kept.length : (b.avg ?? -1) - (a.avg ?? -1)));

/* ---------- where everything stands ---------- */
const BILL = 34; // the note is a dollar long, 100 cents: a third of it is drawn, with a break across it
let FAR = 66; // cents past the edge that the scale holds, more for hospitals and institutes, whose rates run higher; the few projects above it end in a point
function lay() {
  FAR = st.set === "institutes" ? 90 : 66;
  const W = app.clientWidth - 2 * parseFloat(getComputedStyle(app).paddingLeft), phone = app.clientWidth < 840, tight = !phone && app.clientWidth < 1160;
  const names = phone ? 0 : tight ? 182 : 250, figs = phone ? 0 : tight ? 322 : 452, c = Math.max(.5, (W - names - figs - (phone ? 2 : 4)) / (BILL + FAR)), x0 = names, x1 = names + BILL * c;
  const top = phone ? 108 : 66, head = phone ? 66 : 0, n = N.length, first_ = N.findIndex(few), apart_ = first_ > 0 ? (phone ? 30 : tight ? 22 : 26) : 0, fixed = fig.offsetTop + 44 + 10 + 44 + 14, H = phone ? 0 : Math.max(tight ? 356 : 380, innerHeight - fixed), pitch = phone ? head + 46 + 20 : (H - top - 4 - apart_) / n, d = phone ? 46 : Math.min(84, pitch - clamp(pitch * .17, 7, 16));
  const out = { W, phone, tight, names, figs, c, x0, x1, top, d, lead: apart_, rows: N.map((o, i) => { const y = top + i * pitch + (apart_ && i >= first_ ? apart_ : 0); return { n: o, y, y0: y + head, d, first: apart_ > 0 && i === first_ }; }) };
  out.H = top + n * pitch + apart_ - (phone ? 20 : pitch - d) + 6; return out;
}

/* ---------- the drawing ---------- */
const STEPS = 180, f1 = (v) => v.toFixed(1), least = (v) => Math.min(v, FAR);
/** A note as numbers: where it is, how far overhead runs at each of 180 depths, and its ratio. */
const target = () => new Map(L.rows.map((o) => [o.n.id, { n: o.n, y: o.y0, h: o.n.l.length ? o.d : 0, avg: o.n.avg ?? 0, edge: Array.from({ length: STEPS }, (_, i) => (o.n.l.length ? least(reach(o.n, (i + .5) / STEPS).r.rate) : 0)) }]));
let shown = new Map();
function travel(jump) {
  cancelAnimationFrame(anim); const to = target(), from = new Map([...to].map(([k, v]) => [k, shown.get(k) ?? { ...v, avg: 0, edge: v.edge.map(() => 0) }]));
  const set = (u) => { shown = new Map([...to].map(([k, v]) => { const f = from.get(k), m = (a, b) => a + (b - a) * u; return [k, u >= 1 ? v : { n: v.n, y: m(f.y, v.y), h: m(f.h, v.h), avg: m(f.avg, v.avg), edge: v.edge.map((e, i) => m(f.edge[i], e)) }]; })); paint(u >= 1); };
  if (jump || still.matches) { fig.dataset.moving = ""; first = false; return set(1), landed?.(); }
  const time = first ? 700 : 560, t0 = performance.now(), step = () => { const u = clamp((performance.now() - t0) / time, 0, 1); fig.dataset.moving = u < 1 ? "1" : ""; set(smooth(u)); if (u < 1) anim = requestAnimationFrame(step); else landed?.(); }; first = false; step();
}
function paint(rest) {
  const { c, x0, x1, phone } = L, w = BILL * c, lit = over || st.award, out = [], strips = [], breaks = [], lines = [], says = [], refAt = shown.get(against());
  for (const o of shown.values()) {
    if (o.h < 1) continue; const { n } = o, at = (t) => o.y + t * o.h, some = n.parts.some((p) => !p.on);
    out.push(`<rect class="note" x="${f1(x0)}" y="${f1(o.y)}" width="${f1(w)}" height="${f1(o.h)}"/>`);
    const size = Math.min(o.h * .4, 76); if (size > 14) out.push(`<path class="rose" transform="translate(${f1(x0 + w * .34)} ${f1(o.y + o.h / 2)}) scale(${(size / 100).toFixed(4)})" d="${rosette}"/>`);
    if (o.h > 30) out.push(`<rect class="inner" x="${f1(x0 + 4)}" y="${f1(o.y + 4)}" width="${f1(w - 8)}" height="${f1(o.h - 8)}"/>`);
    // The break: the rest of the dollar is not drawn.
    { const bx = x0 + w * .7, n_ = Math.max(4, Math.round(o.h / 9)), side = (dx) => Array.from({ length: n_ + 1 }, (_, i) => `${f1(bx + dx + (i % 2 ? 3 : -3))} ${f1(o.y - 1 + ((o.h + 2) * i) / n_)}`); breaks.push(`<path class="torn" d="M${side(-4).join("L")}L${side(4).reverse().join("L")}Z"/><path class="tear" d="M${side(-4).join("L")}M${side(4).join("L")}"/>`); }
    // Moving, the edge is read at 180 depths; at rest every project has its own step.
    const steps = rest ? n.parts.filter((p) => p.on).map((p) => [p.a, p.b, least(p.r.rate)]) : o.edge.map((e, i) => [i / STEPS, (i + 1) / STEPS, e]);
    strips.push(`<path class="strip" d="${steps.map(([a, b, e]) => `M${f1(x1 + .8)} ${at(a).toFixed(2)}H${f1(Math.max(x1 + .8, x1 + e * c))}V${at(b).toFixed(2)}H${f1(x1 + .8)}Z`).join("")}"/>`);
    if (!rest) continue;
    for (const p of n.parts) {
      const y = at(p.a), tall = (p.b - p.a) * o.h, x = x1 + least(p.r.rate) * c, hot = p.r.id === lit;
      if (!p.on) out.push(`<rect class="gone" x="${f1(x0 + 1)}" y="${f1(y)}" width="${f1(w - 2)}" height="${f1(tall)}"/>`), tall > 2 && strips.push(`<rect class="away" x="${f1(x1 + .5)}" y="${f1(y + .5)}" width="${f1(Math.max(1, x - x1 - 1))}" height="${f1(Math.max(1, tall - 1))}"/>`);
      if (hot) { const t = Math.max(3, tall), y2 = clamp(y + tall / 2 - t / 2, o.y, o.y + o.h - t); if (p.on) out.push(`<rect class="lit" x="${f1(x0)}" y="${f1(y2)}" width="${f1(w)}" height="${f1(t)}"/>`), strips.push(`<rect class="strip hot" x="${f1(x1 + .8)}" y="${f1(y2)}" width="${f1(Math.max(1.5, x - x1 - .8))}" height="${f1(t)}"/>`); }
      if (p.a > 0 && tall > 2 && n.parts.length < 13) strips.push(`<path class="cut" d="M${f1(x0)} ${f1(y)}H${f1(x1)}"/><path class="seam" d="M${f1(x1 + .8)} ${f1(y)}H${f1(x)}"/>`);
      if (p.r.rate > FAR && tall > 1) strips.push(`<path class="tip" d="M${f1(x)} ${f1(y)}l6 ${f1(tall / 2)}l-6 ${f1(tall / 2)}Z"/>`);
    }
    // A shelf deep enough carries its rate: past its end where there is room, or else on it, always clear of the ratio lines.
    const near = [o.avg, refAt?.avg].map((v) => x1 + v * c), edge = x1 + FAR * c + (phone ? 0 : L.tight ? 6 : 34);
    if (!some) for (const s of n.shelves) { const tall = (s.b - s.a) * o.h, mid = at((s.a + s.b) / 2), end = x1 + least(s.rate) * c; if (tall < 14) continue; const x = [end + 43, end - 8].find((v) => v <= edge && v - 40 > x1 && near.every((l) => l < v - 42 || l > v + 5)); if (x) says.push(`<text class="rate" x="${f1(x)}" y="${f1(mid + 4.5)}" text-anchor="end">${c1(s.rate)}</text>`); }
  }
  // The ratio of each note, and the one the rest are read against, carried through all of them.
  const ref = L.rows.find((o) => o.n.id === against());
  if (refAt?.h > 1 && ref.n.avg !== null) { const x = f1(x1 + refAt.avg * c), z = L.rows.at(-1), d = phone ? L.rows.filter((o) => o.n.l.length).map((o) => `M${x} ${f1(o.y0 - 4)}V${f1(o.y0 + o.d + 4)}`).join("") : `M${x} ${f1(L.rows[0].y0 - 4)}V${f1(z.y0 + z.d + 4)}`; lines.push(`<path class="halo thin" d="${d}"/><path class="against" d="${d}"/>`); }
  for (const o of shown.values()) if (o.h > 1 && o.n.avg !== null) { const x = f1(x1 + o.avg * c), d = `M${x} ${f1(o.y - 3)}V${f1(o.y + o.h + 3)}`; lines.push(`<path class="halo" d="${d}"/><path class="avg" d="${d}"/>${few(o.n) ? `<path class="hollow" d="M${x} ${f1(o.y - 1.5)}V${f1(o.y + o.h + 1.5)}"/>` : ""}`); }
  const y = L.top - 14, bx = x0 + w * .7, ticks = [...(phone || L.tight ? [] : [25]), 50, ...(FAR > 80 ? [75] : [])];
  const scale = `<path class="rule" d="M${f1(x0 + .5)} ${y - 1}v7M${f1(x0)} ${y + 2}H${f1(bx - 6)}M${f1(bx + 6)} ${y + 2}H${f1(x1 + FAR * c)}M${f1(bx - 8)} ${y + 6}l4 -8M${f1(bx + 4)} ${y + 6}l4 -8${ticks.map((t) => `M${f1(x1 + t * c)} ${y - 1}v7`).join("")}"/><path class="rule edge" d="M${f1(x1)} ${y - 5}V${f1(y + 8)}"/><text class="dollar" x="${f1(x0)}" y="${y - 9}">${w > 146 ? "$1.00 of research" : "$1.00"}</text><text class="more" x="${f1(x1 + 1)}" y="${y - 9}">Overhead</text>${ticks.map((t) => (t * c < 104 ? "" : `<text x="${f1(x1 + t * c + (phone ? 12 : 0))}" y="${y - 9}" text-anchor="middle">${t}¢</text>`)).join("")}`;
  art.innerHTML = out.join("") + strips.join("") + breaks.join("") + lines.join("") + says.join("") + scale;
}

/* ---------- names and figures beside the notes ---------- */
const lineMark = (kind, tall) => { const e = h("i", { class: "mark" }); e.innerHTML = `<svg width="4" height="${tall}"><path class="${kind}" d="M2 0V${tall}"/></svg>`; return e; };
/** One step of the edge, between its neighbors. */
const stepMark = () => { const e = h("i", { class: "mark steps" }); e.innerHTML = `<svg width="26" height="18"><path class="strip faint" d="M0 0H26V5H0ZM0 13H12V18H0Z"/><path class="strip" d="M0 6H19V12H0Z"/></svg>`; return e; };
function words() {
  const some = st.without.length > 0, ref = N.find((n) => n.id === against()), Y = noticed.map((o) => o.year), wide = L.phone ? (L.W < 330 ? [33, 60, 46] : [38, 74, 58]) : L.tight ? [40, 74, 60] : [52, 106, 78];
  fig.style.setProperty("--cols", `${Y.map((y) => `${wide[+(y === st.year)]}px`).join(" ")} ${wide[2]}px`);
  heads.replaceChildren(h("span", { class: "says" }, L.W < 330 || (L.phone && some) ? null : stepMark(), L.W < 330 || (L.phone && some) ? null : h("span", { class: "step" }, "One project"), lineMark("avg", 18), h("span", {}, `Ratio, cents per $1.00${some ? `, some left out${L.W < 330 ? "" : ` in ${st.year}`}` : ""}`)), ...Y.map((y) => h("button", { type: "button", class: `year${y === last() ? " early" : ""}`, "data-key": `y-${y}`, "data-year": y, "aria-pressed": String(y === st.year), "aria-label": `Fiscal ${y}${soFar(y)}`, onclick: () => state.set({ year: y }) }, y === last() ? h("small", {}, "so far") : null, h("span", {}, y))), h("span", {}));
  heads.style.top = `${L.phone ? 0 : L.top - 70}px`;
  sides.replaceChildren(...L.rows.map((o) => {
    const { n } = o, gone = n.l.length - n.kept.length;
    const count = n.l.length ? h("button", { type: "button", class: "ev-act count", "data-key": `n-${n.id}`, "aria-label": `${projects(n.kept.length)} at ${fullOf(n.id)}, open the list`, onclick: () => openUni(n.id) }, gone ? `${fmt.n(n.kept.length)} of ${projects(n.l.length)}` : projects(n.l.length)) : h("span", {}, "No award of this kind");
    const d = apart(n.avg, ref.avg), vs = n === ref ? h("span", { class: "gap ref" }, lineMark("against", 18), h("button", { id: "against", type: "button", class: "k-word", "aria-label": `Reference: ${fullOf(n.id)}`, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: chooseAgainst }, L.phone || L.tight ? "ref." : "reference")) : h("span", { class: "gap" }, d === null ? "" : signed(d));
    return h("div", { class: `side${few(n) ? " thin" : ""}`, "data-uni": n.id, style: { top: `${o.y}px`, "--deep": `${o.y0 - o.y + o.d}px` } },
      o.first ? h("p", { class: "fewer", style: { top: `${-L.lead + (L.phone ? 2 : 3)}px` } }, `Fewer than ${FEW} projects`) : null,
      h("div", { class: "who" }, h("h2", { "aria-label": fullOf(n.id) }, nameOf(n.id), st.joined && n.id === ROWAN[0] ? h("small", {}, " and Rowan-Virtua") : null), h("p", {}, count, n.kept.length && L.W >= 330 ? h("span", { class: "sum" }, `${M(n.direct)}${L.phone || L.tight || gone ? "" : " of research"}`) : null)),
      h("div", { class: "figs" }, Y.map((y) => { const v = y === st.year ? n.avg : n.years.get(y) ?? null; const of = y === st.year ? n.kept.length : n.counts.get(y) ?? 0, thin = v !== null && of < FEW; return h(y === st.year ? "b" : "span", { class: `${y === st.year ? "mean" : "then"}${y === last() ? " early" : ""}${thin ? " few" : ""}`, "data-y": y }, h("span", {}, v === null ? "–" : y === st.year ? c1(v) : one(v)), thin ? h("small", {}, y === st.year && !L.phone && !L.tight ? `of ${projects(of)}` : `of ${of}`) : null); }), vs));
  }));
  kindWord.textContent = KINDS[st.kind]; setWord.textContent = SAY[st.set]; when.textContent = `, ${fiscal(st.year)}, `; orderWord.textContent = ORDER[st.order];
}
const find = (id) => { for (const n of N) { const p = n.parts.find((x) => x.r.id === id); if (p) return { n, p }; } return null; };
function reading() {
  const b = find(over || st.award), some = st.without.length > 0, cell = (head, v, k = "") => h("div", { class: k }, h("span", { class: "head" }, head), h("span", { class: "v" }, v));
  docket.replaceChildren(...(b ? [cell(nameOf(b.p.r.org), link(b.p.r.core, `https://reporter.nih.gov/project-details/${b.p.r.application}`), "id"), cell("Direct", usd(b.p.r.direct)), cell("Overhead", usd(b.p.r.overhead)), cell("Per $1.00", c1(b.p.r.rate)), cell("Project", b.p.r.title, "title")] : [])); docket.hidden = L.phone && !b;
  const act = (id, on, text, go) => h("button", { type: "button", id, class: "ev-act", "aria-pressed": String(!!on), onclick: go }, text), mine = find(st.award);
  foot.replaceChildren(...[mine ? act("leave", !mine.p.on, mine.p.on ? "Leave out this project" : "Put this project back", () => leave(mine.p.r.id)) : null, act("without", some, some ? "Put all back" : "Leave out each largest project", () => state.set({ without: some ? [] : ["largest"] })), st.set === "universities" ? act("join", st.joined, st.joined ? "Separate Rowan-Virtua" : "Join Rowan-Virtua to Rowan", () => state.set({ joined: st.joined ? "" : "1" })) : null].filter(Boolean));
}
/** Leaves one project out, or puts it back. "The largest" becomes the projects it stood for. */
function leave(id) { const gone = new Set(st.without.includes("largest") ? N.flatMap((n) => [...n.gone]) : st.without); if (!gone.delete(id)) gone.add(id); state.set({ without: [...gone] }); }

/* ---------- touch and keys: one stop for each note, and the arrow keys go through its projects ---------- */
function touch() {
  const mine = find(st.award), was = hits.contains(document.activeElement) ? document.activeElement.dataset.note : null;
  hits.replaceChildren(...L.rows.filter((o) => o.n.l.length).map((o) => { const p = mine?.n === o.n ? mine.p : null; return h("button", { type: "button", "data-note": o.n.id, "data-award": p?.r.id ?? "", "aria-label": `${fullOf(o.n.id)}, ${projects(o.n.l.length)} by overhead, highest first. ${p ? tell(p.r) : `Ratio ${c1(o.n.every)}`}`, style: { left: `${L.x0}px`, top: `${o.y0}px`, width: `${(BILL + FAR) * L.c}px`, height: `${o.d}px` } }); }));
  if (was) hits.querySelector(`[data-note="${was}"]`)?.focus({ preventScroll: true });
}
const tell = (r) => `${r.core}: ${usd(r.direct)} research, ${usd(r.overhead)} overhead, ${c1(r.rate)} per dollar`;
hits.addEventListener("keydown", (e) => {
  const n = N.find((o) => o.id === e.target.dataset.note); if (!n) return; const i = n.parts.findIndex((p) => p.r.id === (over || st.award)), end = n.parts.length - 1, by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1, PageDown: 25, PageUp: -25 }[e.key];
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (over) pick(over); return; } if (e.key === "Escape") { light(""); if (st.award) pick(""); return; }
  if (!by && !["Home", "End"].includes(e.key)) return; e.preventDefault(); const p = n.parts[e.key === "Home" ? 0 : e.key === "End" ? end : i < 0 ? 0 : clamp(i + by, 0, end)]; light(p.r.id); announce(tell(p.r));
});
hits.addEventListener("focusout", () => light(""));
/** The project at a depth of the nearest note. */
function near(e) { const r = fig.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; if (x < L.x0 - 4 || x > L.x1 + FAR * L.c + 6) return null; const off = (o) => Math.max(o.y0 - y, y - o.y0 - o.d, 0), o = L.rows.filter((k) => k.n.l.length).sort((a, b) => off(a) - off(b))[0]; return o && off(o) < 9 ? reach(o.n, clamp((y - o.y0) / o.d, 0, 1))?.r : null; }
const light = (k) => { if (over === k) return; over = k; if (!fig.dataset.moving) paint(true); reading(); table.point(k || null); };
const pick = (id) => state.set({ award: id });
fig.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") return; const r = e.target.closest("button:not([data-note]), a") ? null : near(e); fig.style.cursor = r ? "pointer" : ""; light(r?.id ?? ""); });
fig.addEventListener("pointerleave", () => light(""));
fig.addEventListener("click", (e) => { if (e.target.closest("button:not([data-note]), a") || e.detail === 0) return; const r = near(e); if (r) pick(r.id === st.award ? "" : r.id); });

/* ---------- choices ---------- */
const chooser = (w, name, heading, options, chosen, go, extra) => openSheet(w, h("div", { role: "dialog", "aria-label": name }, heading ? h("p", { class: "pickhead" }, heading.map((t) => h("span", {}, t))) : null, options.map(([k, ...cells]) => h("button", { type: "button", class: "k-row", [`data-${extra}`]: k, "aria-pressed": String(k === chosen), onclick: () => { closeSheet(true); if (k !== chosen) go(k); } }, cells))));
kindWord.onclick = () => chooser(kindWord, "Kind of award", ["Projects", "Ratio"], Object.entries(KINDS).map(([k, t]) => { const l = rows.filter((r) => SETS[st.set].includes(r.org) && (k === "all" || kindOf(r.core) === k)); return [k, h("span", { class: "n" }, fmt.n(l.length)), h("span", { class: "who" }, t), h("span", { class: "n" }, l.length ? c1(cents(l)) : "–")]; }), st.kind, (kind) => state.set({ kind }), "kind");
setWord.onclick = () => chooser(setWord, "Recipients", null, Object.entries(SAY).map(([k, t]) => [k, h("span", { class: "who" }, t)]), st.set, (set) => state.set({ set, against: "", award: "", without: st.without.includes("largest") ? ["largest"] : [] }), "set");
orderWord.onclick = () => chooser(orderWord, "Order", null, Object.entries(ORDER).map(([k, t]) => [k, h("span", { class: "who" }, cap(t))]), st.order, (order) => state.set({ order }), "order");
function chooseAgainst(e) {
  chooser(e.currentTarget, "Compare against", null, N.map((n) => [n.id, h("span", { class: "who" }, fullOf(n.id)), h("span", { class: "n" }, n.avg === null ? "no award" : c1(n.avg))]), against(), (id) => state.set({ against: id === base() ? "" : id }), "ref");
  // A name typed over the rows goes to its row, and Enter takes it.
  const sheet = document.querySelector(".k-sheet"); let typed = "", at = 0;
  sheet.addEventListener("keydown", (k) => { if (k.key.length !== 1 || k.ctrlKey || k.metaKey || k.altKey || (k.key === " " && !typed)) return; k.preventDefault(); if (k.timeStamp - at > 1500) typed = ""; at = k.timeStamp; typed += k.key; const id = search(typed, N.map((n) => n.id))[0]; if (id) sheet.querySelector(`[data-ref="${id}"]`).focus(); });
}

/* ---------- the list ---------- */
const isOut = (r) => N.some((n) => n.gone.has(r.id));
const columns = [
  { id: "title", head: "Project", value: (r) => r.title },
  { id: "rate", head: "Overhead per direct dollar", unit: "cents", decimals: 1, width: 96, value: (r) => r.rate, show: (v) => one(v), means: "indirect cost ÷ direct cost × 100" },
  { id: "direct", head: "Direct cost", unit: "$", decimals: 0, value: (r) => r.direct, means: "direct cost in the fiscal year, all award notices of the project" },
  { id: "overhead", head: "Overhead", unit: "$", decimals: 0, value: (r) => r.overhead, means: "indirect cost in the fiscal year, all award notices of the project" },
  { id: "core", head: "Project number", width: 130, value: (r) => r.core },
  { id: "org", head: "Recipient", width: 130, value: (r) => show(r.org), search: true },
  { id: "amount", head: "Award amount", unit: "$", decimals: 0, record: true, value: (r) => r.amount, means: "the amount NIH reports for the fiscal year; for some shared awards it is not the sum of the two" },
  { id: "notices", head: "Award notices", decimals: 0, record: true, value: (r) => r.notices },
  { id: "kind", head: "Kind", record: true, value: (r) => typeOf(r.core) }, { id: "ic", head: "Institute", record: true, value: (r) => IC[r.ic] ?? "Other NIH institute" },
  { id: "noticed", head: "Latest notice", unit: "date", record: true, value: (r) => r.noticed }, { id: "start", head: "Project began", unit: "date", record: true, value: (r) => r.start }, { id: "finish", head: "Project ends", unit: "date", record: true, value: (r) => r.finish },
  { id: "counted", head: "In the ratio", record: true, value: (r) => (isOut(r) ? "left out" : "yes") },
];
const table = things({ name: "Projects", things: ["project", "projects"], columns, sort: ["direct", "down"], needs: 720, search: (r) => `${show(r.org)} ${short(r.org)} ${r.title} ${r.number} ${IC[r.ic] ?? ""} ${typeOf(r.core)} ${r.org === "upenn" ? "Penn" : ""}`,
  record: (r) => ({ ids: [["Latest award", r.number]], facts: [], links: [["Latest notice in NIH RePORTER", `https://reporter.nih.gov/project-details/${r.application}`]] }),
  where: (id) => { const b = find(id), o = b && L.rows.find((k) => k.n === b.n), t = fig.getBoundingClientRect().top; return o ? { top: t + o.y0 + b.p.a * o.d, bottom: t + o.y0 + b.p.b * o.d } : null; },
  onchoose: (id) => state.set({ award: id ?? "" }), onpoint: (id) => { if (over === (id ?? "")) return; over = id ?? ""; if (!fig.dataset.moving) paint(true); reading(); } });
function fill() { const l = uni ? N.find((n) => n.id === uni) : null, all = N.flatMap((n) => n.l); if (uni && !l) uni = ""; table.set({ rows: l ? l.l : all, total: all.length, chosen: all.some((r) => r.id === st.award) ? st.award : null, only: l ? { says: nameOf(uni), clear: () => { uni = ""; fill(); } } : null }); }
function openUni(id) { uni = id; fill(); table.open(acts.list); }

/* ---------- corner ---------- */
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l.at(-1)}` : l[0] ?? "");
const the = (id) => (/^University/.test(fullOf(id)) ? `the ${fullOf(id)}` : fullOf(id).replace(/^The /, "the "));
const more = (d) => (d === null ? "" : d === 0 ? ", the same" : `, ${one(Math.abs(d))}¢ ${d > 0 ? "more" : "less"}`), cap = (t) => t[0].toUpperCase() + t.slice(1);
const day = (y) => fmt.date(noticed.find((o) => o.year === y).day);
function cite() {
  const ref = N.find((n) => n.id === against()), rest = N.filter((n) => n !== ref), cut = N.flatMap((n) => n.l.filter((r) => n.gone.has(r.id)).map((r) => r.core)), empty = N.filter((n) => !n.kept.length);
  const all = [ref, ...rest].filter((n) => n.avg !== null).map((n) => `${c1(n.avg)} at ${the(n.id)} (${projects(n.kept.length)})${n === ref ? "" : more(apart(n.avg, ref.avg))}`);
  return `Total indirect cost per direct dollar on National Institutes of Health ${KINDS[st.kind]} at Philadelphia-area ${SAY[st.set]}, fiscal ${st.year}${st.year === last() ? `, award notices to ${day(st.year)}` : ""}: ${all.join("; ") || "no project left"}.${cut.length ? ` Left out: ${listed(cut)}.` : ""}${empty.map((n) => ` ${cap(the(n.id))}: ${n.l.length ? "every project left out" : "no award of this kind"}.`).join("")} National Institutes of Health, RePORTER, snapshot of December 24, 2026.`;
}
const source = () => {
  const all = held.get(st.year), penn = all.filter((r) => r.org === "upenn" && !r.bad), s = survey.find((o) => o.year === st.year) ?? survey.at(-1), bad = all.filter((r) => r.bad && SETS[st.set].includes(r.org) && (st.kind === "all" || kindOf(r.core) === st.kind)).length;
  return { cite: cite(), from: [[link("RePORTER Project API", "https://api.reporter.nih.gov/"), `, National Institutes of Health, fiscal ${noticed[0].year} to ${last()}; Data Commons, December 24, 2026`]],
    counted: ["Divide total indirect costs by total direct costs for the included projects. This is not the rate a recipient agreed with the government, which leaves out some direct costs.",
      `Each recipient counts a project once per fiscal year, combining its notices. The link opens the latest notice. Subprojects count within the parent award.${bad ? ` Left out: ${projects(bad)} with missing costs or direct costs of $1 or less.` : ""} Recipients with one or no R01 project in fiscal 2025 are not shown.`,
      ...(st.set === "universities" ? [["Across all grant types, Penn’s ", projects(penn.length), ` with usable cost data had ${fmt.usdCompact(sum(penn, "amount"))} in NIH awards in federal fiscal ${st.year}. Spending is a separate measure. Penn reported ${fmt.usdCompact(s.federal)} in research spending from all federal sources in its own fiscal ${s.year} (`, link("NCSES survey", s.url), ")."], "Rowan-Virtua School of Osteopathic Medicine is part of Rowan University. NIH lists it as its own recipient."] : ["Fox Chase belongs to Temple Health, and Lankenau Institute to Main Line Health; each receives its own awards."])] };
};
const save = () => download({ file: `nih-overhead-per-research-dollar-${st.set}-${st.kind}-${st.year}`, what: "Total indirect cost per direct dollar, NIH projects", choices: { Awards: KINDS[st.kind], Recipient: uni ? fullOf(uni) : `Philadelphia-area ${SAY[st.set]} shown`, "Left out of the ratios": listed(rows.filter(isOut).map((r) => r.core)) || "none", Ratios: listed(N.filter((n) => n.avg !== null).map((n) => `${fullOf(n.id)} ${c1(n.avg)}`)) }, shown: table.says, dates: `Federal fiscal year ${st.year} (October 1, ${st.year - 1} to September 30, ${st.year}); award notices to ${day(st.year)}`, definitions: ["Overhead is indirect cost. The ratio is cents per direct dollar.", "One row a project, with all its award notices of the year; parts of a larger award are counted in it"], source: ["National Institutes of Health, RePORTER Project API", "https://api.reporter.nih.gov/"], columns: [...columns, { id: "reporter", head: "Latest notice in NIH RePORTER", value: r => `https://reporter.nih.gov/project-details/${r.application}` }], rows: table.rows });
const acts = corner({ reset: () => { uni = ""; state.reset(); }, source, download: save, list: table }); app.append(acts.el);
table.onopen = (is) => { if (!is && uni) { uni = ""; fill(); } if ((state.value.list === "1") !== !!is) state.set({ list: is ? "1" : "" }, { replace: true }); };

/* ---------- all of it ---------- */
/** The projects of a year, each with a key of its own: its number, and its recipient too where two share one. */
async function load(year) {
  if (held.has(year)) return held.get(year); const got = await q("awards" + year), seen = new Set();
  for (const r of got) { r.id = seen.has(r.core) ? `${r.core}-${r.org}` : r.core; seen.add(r.core); r.bad = r.unsplit > 0 || !(r.direct > 1); // NIH enters $1 where a project was extended without money
    r.rate = r.bad ? null : (100 * r.overhead) / r.direct; }
  held.set(year, got); return got;
}
const clean = (v) => { const set = Object.hasOwn(SETS, v.set) ? v.set : HOME.set, joined = v.joined === "1" ? "1" : "", year = noticed.some((o) => o.year === v.year) ? v.year : HOME.year; return { kind: Object.hasOwn(KINDS, v.kind) ? v.kind : HOME.kind, order: v.order === "projects" ? "projects" : "", set, year, joined, against: !SETS[set].includes(v.against) || v.against === SETS[set][0] ? "" : joined && v.against === ROWAN[1] ? ROWAN[0] : v.against, without: v.without.includes("largest") ? ["largest"] : v.without.filter((c) => /^[A-Z0-9][\w-]+$/.test(c)), award: /^[\w-]*$/.test(v.award) ? v.award : "", list: v.list === "1" ? "1" : "" }; };
function draw(jump) {
  N = ranked(notes(rows, byYear, { kind: st.kind, set: st.set, year: st.year, joined: !!st.joined, out: st.without })); const kept = document.activeElement?.closest?.("#fig, #docket, #foot") ? document.activeElement : null, id = kept?.id, dk = kept?.dataset?.key;
  L = lay(); app.className = L.phone ? (L.W < 330 ? "phone slim" : "phone") : L.tight ? "tight" : ""; L = lay(); fig.style.height = `${L.H}px`; art.setAttribute("viewBox", `0 0 ${L.W} ${L.H}`); art.setAttribute("width", L.W); art.setAttribute("height", L.H); for (const [k, v] of [["--names", L.names], ["--figs", L.figs], ["--dollar", BILL * L.c]]) app.style.setProperty(k, `${v}px`);
  const was = new Map([...sides.children].map((e) => [e.dataset.uni, e.offsetTop])), slide = !jump && !still.matches; words(); travel(jump);
  if (slide) for (const e of sides.children) { const y = was.get(e.dataset.uni); if (y !== undefined && Math.abs(y - e.offsetTop) > 1) e.animate([{ transform: `translateY(${y - e.offsetTop}px)` }, { transform: "none" }], { duration: 560, easing: "ease-in-out" }); } touch(); reading(); fill(); acts.changed(!state.isDefault());
  if (kept && !kept.isConnected) (id ? document.getElementById(id) : dk ? app.querySelector(`[data-key="${dk}"]`) : null)?.focus({ preventScroll: true });
}
async function turn(jump) { const mine = ++asked, next = clean(state.value), got = await load(next.year); if (mine !== asked) return; st = next; rows = got.filter((r) => !r.bad); draw(jump); speak(); }
let said = ""; const speak = () => { const t = `${cap(fiscal(st.year))}: ${N.map((n) => `${nameOf(n.id)} ${n.avg === null ? "no award" : c1(n.avg)}`).join(", ")}`; if (t !== said && said) announce(t); said = t; };
try {
  [byYear, noticed, survey] = await Promise.all([q("years"), q("noticed"), q("survey")]); mend(state, clean); await document.fonts.ready; landed = () => { landed = null; ready(); };
  state.subscribe(async (v, changed) => { if (changed?.length === 1 && changed[0] === "list") return acts.changed(!state.isDefault()); over = ""; try { await turn(); } catch (e) { fail(e); return; } if (!changed && (state.value.list === "1") !== table.isOpen) (state.value.list === "1" ? table.open(acts.list, { quiet: true }) : table.close()); });
  await turn(); let w = app.clientWidth, t = innerHeight; addEventListener("resize", () => { if (app.clientWidth === w && (innerHeight === t || L.phone)) return; w = app.clientWidth; t = innerHeight; draw(true); }); if (state.value.list === "1") table.open(acts.list, { quiet: true });
} catch (e) { fail(e); }
