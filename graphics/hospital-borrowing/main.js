import { createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, link, mend, openSheet, closeSheet } from "../shared/corner.js";
import { list, download, agree, figure, UNREPORTED, gapMark } from "../shared/evidence.js";
import { textWidth, fontsReady } from "../shared/reading.js";
import { load, peaks, period, month, stamp, mon, full, day, FIRST, LAST, UNI, UNIS, isUni } from "./bonds.js";
import { stage } from "./motion.js";

/*
 * A bond is a strip of paper as long as its dollars. It stands on the day it was issued.
 * The strips of two periods are laid down end to end, so the longer line is the period that borrowed more.
 * A bond in both periods wears both colors. A bond that is not counted is an outline, and lies outlined past the end of the line.
 */
const $ = (x) => document.querySelector(x), page = $("#page"), draw = $("#draw"), M = 1e6, MOVE = 620, QUICK = 200, TALL = 1600, TOP = TALL * M;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), YEARS = { 1: "1 year", 2: "2 years", 3: "3 years" }, many = (n) => `${n} bond ${n === 1 ? "issue" : "issues"}`, usd = (v) => figure(v, "$M", 1);
const SIDES = [["a", "end"], ["b", "with"]];
let stood = null, data, state, table, acts, hot = null, fold = false, stroke = null, dragging = false, first = true, G, N, scene = stage(), layers = {}, wait = 0;

/* ---- what is counted ---- */
const len = () => state.value.len, fit = (m) => clamp(m, FIRST + len() * 12 - 1, LAST), ends = { a: () => fit(month(state.value.end)), b: () => fit(month(state.value.with)) };
const omitted = b => b.uni && !(b.uphs && state.value.uphs);
const scope = () => state.value.penn ? "both returns" : state.value.uphs ? "UPHS lines only" : "neither return";
const scopeLabel = u => u === "with" ? "both universities" : state.value.uphs ? "Penn UPHS only" : "neither university";
const every = () => state.value.filer === "all", pool = () => data.bonds.filter((b) => (every() ? state.value.penn || !omitted(b) : b.who === state.value.filer)), away = (b) => every() && !state.value.penn && omitted(b), big = (b) => b.p >= state.value.cut * M;
const floor = () => (state.value.cut ? `$${state.value.cut.toLocaleString("en-US")}M` : ""), borrower = () => (state.value.filer === "all" ? null : data.bonds.find((b) => b.who === state.value.filer));
const which = (b) => ({ a: N.a.list.includes(b), b: N.b.list.includes(b) });
function count() {
  const mine = pool(), over = mine.filter(big), top = peaks(over, len()); N = { mine, over, ...top, a: period(over, ends.a(), len()), b: period(over, ends.b(), len()), out: data.bonds.filter((b) => away(b) && big(b)) };
  for (const [k] of SIDES) N[k].out = N.out.filter((b) => b.m >= N[k].start && b.m <= N[k].end); N.both = N.a.list.filter((b) => N.b.list.includes(b));
  // the two universities can turn the comparison round, so both answers are always at hand, whichever is laid down
  for (const [k] of SIDES) for (const u of ["without", "with"]) { const l = data.bonds.filter((b) => big(b) && b.m >= N[k].start && b.m <= N[k].end && (u === "with" || !omitted(b))); N[k][u] = { v: sum(l), n: l.length }; }
  N.alike = SIDES.every(([k]) => N[k].with.n === N[k].without.n);
}
const sum = (l) => l.reduce((t, b) => t + b.p, 0), counted = () => (state.value.penn ? "with" : "without"), ANSWERS = ["without", "with"];
/** How far the second period is from the first, counted one way. */
const apart = (x, y) => { const g = agree(y, x, { unit: "$M", least: 1, most: 1 }); return g.same === "exactly" ? "the same amount" : `${g.apart.replace("−", "")} ${y < x ? "less" : "more"}`; };
/** Two sums to read at a glance, with as many decimals as their difference needs to follow from them. The exact millions are in the list. */
function brief(v) { const near = ([x, y]) => x < 1e9 || y < 1e9 || Math.round((x - y) / 1e7) === Math.round(x / 1e7) - Math.round(y / 1e7), d = (borrower() ? [[N.a.total, N.b.total]] : ANSWERS.map((u) => [N.a[u].v, N.b[u].v])).every(near) ? 2 : 3; return v >= 999.95 * M ? `$${(v / 1e9).toFixed(d)}${G.phone ? "B" : " billion"}` : usd(v); }
/** One sum on its own, read at a glance: billions from a billion up. The list, the download and the citation have the exact millions. */
const grand = (v) => (v >= 999.95 * M ? `$${(v / 1e9).toFixed(2)}${G.phone ? "B" : " billion"}` : usd(v));
const dates = (p, f = mon) => `${f(p.start)} to ${f(p.end)}`;

/* ---- the room ---- */
function measure() {
  const W = page.clientWidth, H = innerHeight, phone = W < 620, most = data.most[len()] / M, low = !phone && H < 780;
  const ml = phone ? 82 : Math.round(Math.max(96, W * .075)), mr = phone ? 18 : Math.round(Math.max(40, W * .055)), tx = phone ? 20 : ml, tw = W - tx - (phone ? 20 : mr);
  G = { W, H, phone, low, ml, x1: W - mr, tx, tw, row: phone ? (W < 480 ? 40 : 28) : 24 };
  page.classList.toggle("phone", phone); page.classList.toggle("low", low); heads(); page.style.setProperty("--k-margin", `${phone ? 20 : mr}px`); page.style.setProperty("--left", `${tx}px`);
  G.px = (G.x1 - ml) / (LAST + 1 - FIRST); G.x = (t) => ml + (t - FIRST) * G.px;
  // the words and the key stand over the earlier, shorter strips
  const say = $("#say"), key = $("#key"), three = !phone && tx + 575 < G.x(month("2017-04")), room = phone ? tw : three ? 575 : clamp(tw - 40, 230, 480);
  say.style.width = `${tw}px`; key.classList.toggle("three", three); key.style.width = `${room}px`; const top = (phone ? 74 : low ? 63 : 84) + (phone ? 2 : 1) * 22 + (low ? 6 : 12); G.key = top; key.style.top = `${top}px`; const foot = top + key.offsetHeight, early = Math.max(...data.bonds.filter((b) => G.x(b.t) < tx + room + 8).map((b) => b.p)) / M;
  const under = low && tw > 1000 ? 20 : 38, tape = phone ? 30 : low ? 26 : 36, rest = 54 + G.row * 2 + (low ? 6 : 14) + 2 * (36 + (G.fold ? 34 : 0) + tape + 10 + under) + (low ? 6 : 14) + 44;
  const k = phone ? Math.min(tw / 1500, .24) : Math.max(.12, Math.min(tw / most, (H - rest - foot - 24) / early, (H - rest - (low ? 40 : 60)) / TALL)), base = phone ? foot + 34 + TALL * k : Math.max(foot + 24 + early * k, (low ? 40 : 60) + TALL * k), spare = phone ? 0 : clamp(H - rest - base, 0, 240);
  G.k = k / M; G.kt = phone ? tw / most / M : G.k; // on a phone the lines have a scale of their own, so that each total is one length
  G.tape = Math.round(tape + spare * .06); G.base = Math.round(base + spare * .34); G.top = G.base - TOP * G.k; G.busy = G.base + 38; G.bar = { a: G.busy + 16, b: G.busy + 16 + G.row };
  G.under = G.bar.b + G.row + (phone ? 24 : (low ? 6 : 14) + spare * .22); G.between = phone ? 26 : (low ? 6 : 14) + spare * .2;
  // as wide as the fullest year allows, and on a phone the fullest two years, so that no strip leaves its period
  const span = phone ? 24 : 12, full = Math.max(...Array.from({ length: Math.floor((LAST - FIRST) / span) + 1 }, (_, i) => { const a = Math.ceil(FIRST / 12) * 12 + i * (phone ? 12 : span); return data.bonds.filter((b) => b.m >= a && b.m < a + span).length; }));
  G.step = Math.min(11, (G.px * span - 2) / full); G.pw = G.step * .8; page.classList.toggle("thin", G.pw < 3);
}
/** Strips issued close together stand side by side, as near to their days as they can, each in its own year and on its own side of a period's edge. */
function stand(list) {
  const step = G.step, gap = step - G.pw, own = SIDES.flatMap(([k]) => [N[k].start, N[k].end + 1]), keep = new Set(own), out = new Map();
  let walls = [...new Set([FIRST, LAST + 1, ...own, ...Array.from({ length: 16 }, (_, i) => (2010 + i) * 12)])].filter((m) => m >= FIRST && m <= LAST + 1).sort((a, b) => a - b);
  const within = (a, b) => list.filter((x) => x.m >= a && x.m < b), tight = (i) => within(walls[i], walls[i + 1]).length * step - gap > G.x(walls[i + 1]) - G.x(walls[i]) - 1;
  for (let i = 0; i < walls.length - 1;) { if (!tight(i) || walls.length === 2) { i++; continue; } const near = [i, i + 1].filter((j) => j > 0 && j < walls.length - 1).sort((a, b) => keep.has(walls[a]) - keep.has(walls[b])); walls.splice(near[0], 1); i = 0; }
  walls.slice(1).forEach((end, w) => {
    const here = within(walls[w], end), sets = [], lo = G.x(walls[w]) + .75, hi = G.x(end) - .75 - G.pw - (here.length - 1) * step;
    here.forEach((b, i) => { let g = { sum: G.x(b.t) - i * step, n: 1 }; while (sets.length && sets.at(-1).sum / sets.at(-1).n > g.sum / g.n) { const p = sets.pop(); g = { sum: p.sum + g.sum, n: p.n + g.n }; } sets.push(g); });
    let i = 0; for (const g of sets) for (let j = 0; j < g.n; j++, i++) out.set(here[i].id, clamp(g.sum / g.n, lo, Math.max(lo, hi)) + i * step);
  });
  return out;
}

/* ---- the strips laid down ---- */
const parts = (b) => (b.built === null ? [["none", b.p]] : [["built", b.built], ["other", b.p - b.built]]).filter((x) => x[1] > 0);
const ORDER = ["built", "none", "other"], USE = { built: "Buildings and equipment", none: "Use not reported", other: "Other uses or unspent" };
function lay(p) {
  const size = new Map(); for (const b of p.list) size.set(b.who, (size.get(b.who) ?? 0) + b.p);
  const pieces = p.list.flatMap((b) => parts(b).map(([part, v]) => [b, part, v])).sort((x, y) => size.get(y[0].who) - size.get(x[0].who) || (x[0].who < y[0].who ? -1 : x[0].who > y[0].who ? 1 : 0) || ORDER.indexOf(x[1]) - ORDER.indexOf(y[1]) || y[2] - x[2]), groups = [], run = [], spans = [], use = state.value.by === "use";
  for (const id of use ? ORDER : [...new Set(pieces.map((x) => x[0].who))]) { const g = pieces.filter((x) => (use ? x[1] : x[0].who) === id); if (g.length) groups.push({ id, name: use ? USE[id] : g[0][0].short, v: g.reduce((s, x) => s + x[2], 0), g }); }
  let at = 0; for (const g of groups) { g.at = at; for (const [b, part, v] of g.g) { const last = spans.at(-1); if (last?.who === b.who && last.part === part) { last.v += v; if (v > last.most) { last.most = v; last.mid = at + v / 2; } } else spans.push({ who: b.who, part, name: b.short, at, v, most: v, mid: at + v / 2 }); run.push({ b, part, x: G.tx + at * G.kt, len: v * G.kt }); at += v; } }
  for (const g of groups) g.says = grand(g.v);
  // no return gives the last part: it is the rest, so it is taken from the figures shown
  const tenth = (n) => Math.round(n / 1e5), rest = use && groups.find((g) => g.id === "other"); if (rest) rest.says = grand((tenth(p.total) - groups.reduce((s, g) => s + (g === rest ? 0 : tenth(g.v)), 0)) * 1e5);
  if (p.out.length) { const v = p.out.reduce((s, b) => s + b.p, 0); groups.push({ id: "out", name: "University returns", v, at, says: grand(v) }); for (const b of p.out) for (const [part, x] of parts(b)) { run.push({ b, part, x: G.tx + at * G.kt, len: x * G.kt, out: true }); at += x; } }
  return { run, groups, spans, leads: [] };
}
const GAP = 14, LEAD = () => (G.phone ? 8 : 10), BAND = () => Math.round(G.tape * .26);
const box = ({ x, y, a, len, t, o = 1 }, el) => { el.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${a.toFixed(2)})`); el.setAttribute("width", Math.max(0, len).toFixed(2)); el.setAttribute("height", Math.max(0, t).toFixed(2)); el.style.opacity = o; };
const at = ({ x, y, o = 1 }, el) => { el.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)})`); el.style.opacity = o; };

/* ---- drawing ---- */
function render(ms = MOVE) {
  if (page.clientWidth < 240) return;
  count(); measure(); const v = state.value, me = borrower(); if (first) ms = 0;
  $("#who").textContent = me ? (isUni(v.filer) ? me.name : me.short) : "Hospital"; fitTitle(); $("#who").setAttribute("aria-label", `${$("#who").textContent}, change the borrower`);
  const T = {}; let y = G.under;
  for (const [k] of SIDES) { const el = $(k === "a" ? "#tapeA" : "#tapeB"), names = () => el.lastChild; T[k] = lay(N[k]); groups(el, k, T[k]); el.style.top = `${Math.round(y)}px`; el.style.width = `${G.tw}px`; const hh = el.firstChild.offsetHeight; T[k].y = Math.round(y) + hh; names().style.top = `${hh + G.tape + LEAD()}px`; if (G.phone) names().style.height = ""; else spread(names(), T[k]); y += hh + G.tape + LEAD() + names().offsetHeight + G.between; }
  G.tall = Math.max(y - G.between + 50, G.phone ? 0 : G.H); page.style.height = `${G.tall}px`; draw.setAttribute("viewBox", `0 0 ${G.W} ${G.tall}`); draw.style.height = `${G.tall}px`;
  // the strips stand
  scene.begin(ms); const sky = data.bonds, X = dragging && G.W === stood?.W ? stood.X : stand(sky); stood = { X, W: G.W }; G.X = X; G.sky = sky;
  for (const k of ["posts", "names", "laid", "lead", "inside", "bars", "frame", "cut"]) if (!layers[k]) draw.append(layers[k] = s("g", { class: k }));
  const post = (b, off, l) => ({ x: X.get(b.id), y: G.base - off * G.k, a: -90, len: l * G.k, t: G.pw, o: 1 });
  for (const b of sky) {
    const mine = N.mine.includes(b), on = mine && big(b), w = which(b), side = w.a ? "a" : w.b ? "b" : "n", early = N.a.start <= N.b.start ? "a" : "b", late = early === "a" ? "b" : "a";
    const g = scene.put(`g:${b.id}`, { make: () => layers.posts.appendChild(s("g", { role: "option", id: `s-${b.id}`, "data-bond": b.id })), to: { o: 1 }, leave: { o: 0 }, draw: (q, e) => { e.style.opacity = q.o; } });
    g.setAttribute("class", `strip ${side}${on ? "" : mine || away(b) ? " under" : " else"}`); g.setAttribute("aria-label", aloud(b)); g.setAttribute("aria-selected", String(v.bond === b.id));
    let off = 0; for (const [part, val] of parts(b)) { const o = off; scene.put(`p:${b.id}:${part}`, { make: () => g.insertBefore(s("rect", { class: part, "data-bond": b.id }), g.querySelector(".edge")), to: post(b, o, val), draw: box });
      if (w.a && w.b) for (const [h, k] of [[0, early], [1, late]]) { const at = post(b, o, val); scene.put(`h:${b.id}:${part}:${h}`, { make: () => g.insertBefore(s("rect"), g.querySelector(".edge")), to: { ...at, x: at.x + h * G.pw / 2, t: G.pw / 2 }, draw: box }).setAttribute("class", `half ${k} ${part}`); } off += val; }
    scene.put(`e:${b.id}`, { make: () => g.appendChild(s("rect", { class: "edge", "data-bond": b.id })), to: post(b, 0, b.p), draw: box });
  }
  // the strips are laid down, each from where it stands
  for (const [k] of SIDES) for (const [i, r] of T[k].run.entries()) {
    const up = post(r.b, r.part === "other" ? r.b.built : 0, r.len / G.kt), down = { x: r.x, y: T[k].y, a: 0, len: 0, t: G.tape, o: 1 }, id = `${k}:${r.b.id}:${r.part}`, next = T[k].run[i + 1], one = next && !r.out && !next.out && next.b.who === r.b.who && next.part === r.part, len = one ? r.len + .8 : Math.max(1, r.len - (r.len > 4 ? 1.5 : .5));
    // a whole line parts two borrowers or two uses; a notch in the foot parts two bonds of one borrower, so nothing runs through its name
    if (one && r.len > 3) scene.put(`v:${id}`, { make: () => layers.inside.insertBefore(s("rect", { class: "notch", width: 1.5, height: 7 }), layers.inside.firstChild), from: { x: r.x + r.len - 1.5, y: T[k].y + G.tape - 7, o: 0 }, to: { x: r.x + r.len - 1.5, y: T[k].y + G.tape - 7, o: 1 }, draw: (m, e) => at({ ...m, o: m.o ** 6 }, e) });
    scene.put(`l:${id}`, { make: () => layers.laid.appendChild(s("rect", { "data-bond": r.b.id })), from: dragging ? down : up, leave: dragging ? down : { ...up, o: 0 }, to: { ...down, len }, draw: box }).setAttribute("class", `${k} ${r.part}${r.out ? " out" : ""}`);
    // a bond in both periods has a band of the other's color, here as on its strip
    if (N.both.includes(r.b)) scene.put(`m:${id}`, { make: () => layers.laid.appendChild(s("rect")), from: { ...down, y: T[k].y + G.tape - BAND(), t: BAND() }, to: { ...down, y: T[k].y + G.tape - BAND(), t: BAND(), len }, draw: box }).setAttribute("class", `band ${k === "a" ? "b" : "a"} ${r.part}`);
  }
  for (const [k] of SIDES) for (const q of T[k].leads) if (!q.far) scene.put(`d:${k}:${q.id}`, { make: () => layers.lead.appendChild(s("path")), to: { x: q.x, to: q.to, y: T[k].y + G.tape }, draw: (m, e) => e.setAttribute("d", `M${m.x} ${m.y}v2L${m.to} ${m.y + 9}v2`) });
  if (!G.phone && state.value.by === "use") for (const [k] of SIDES) for (const q of T[k].spans) if (q.v * G.kt > textWidth(q.name, 13, 500) + 14) { const to = { x: G.tx + (q.most * G.kt > textWidth(q.name, 13, 500) + 14 ? q.mid : q.at + q.v / 2) * G.kt, y: T[k].y + G.tape / 2 + (N.both.length ? 1 : 4.5), o: 1 }, el = scene.put(`i:${k}:${q.who}:${q.part}`, { make: () => layers.inside.appendChild(s("text", { "text-anchor": "middle" })), from: { ...to, o: 0 }, to, draw: (m, e) => at({ ...m, o: m.o ** 6 }, e) }); el.textContent = q.name; el.setAttribute("class", `${k} ${q.part}`); }
  frame(); bars(ms); cutter(); light(); label(); scene.end(); light();
  words(T); both(); if (table) feed(); acts?.changed(!state.isDefault());
  clearTimeout(wait); if (!first) wait = setTimeout(() => announce(["a", "b"].map((k) => `${dates(N[k], full)}: ${N[k].total ? `${usd(N[k].total)} borrowed in ${many(N[k].list.length)}` : "no bond issues listed"}.`).join(" ") + turn()), 600);
  first = false;
}
function fitTitle() { const h1 = $("main h1"), w = textWidth(h1.textContent, 38, 600); h1.classList.toggle("slim", w > G.W - G.tx * 1.4 || (!G.phone && w > G.W * .52)); }

/** Both periods, both answers. Counting the universities changes which strips are laid down, never which figures are printed. */
function heads() {
  const ps = SIDES.map(([k]) => { const el = $(k === "a" ? "#tapeA" : "#tapeB"), p = head(k); if (!el.firstChild) el.append(h("p"), h("ul", { class: "groups" })); el.firstChild.replaceWith(p); el.style.width = "max-content"; return p; }), wide = (x) => Math.max(...ps.map((p) => p.querySelector(x)?.offsetWidth ?? 0));
  page.classList.remove("fold"); const last = () => { for (const p of ps) { const link = p.querySelector(".ev-act"); if (link) p.append(link); } }; const was = dragging ? fold : null; G.fold = fold = false; if (G.phone) return last(); // the same figure of both periods starts at the same place
  for (const x of ["b", ".without"]) { const w = Math.ceil(wide(x)); for (const p of ps) { const e = p.querySelector(x); if (e) e.style.minWidth = `${w}px`; } }
  G.fold = fold = was ?? ps.some((p) => p.scrollWidth > G.tw + (G.low ? 30 : 8)); // never while a handle is held, or the drawing would move under it
  page.classList.toggle("fold", G.fold); if (G.fold) last();
}
function head(k) {
  const p = N[k], o = N[k === "a" ? "b" : "a"], me = borrower(), gone = me && p.start > month(me_last(me)), of = floor() ? ` of ${floor()} or more` : "", late = k === "b" && p.end !== o.end;
  const open = () => h("button", { type: "button", class: "ev-act", "aria-label": `${many(p.list.length)}${of}, ${usd(p.total)}, ${dates(p, full)}, open the list`, onclick: () => show(k) }, floor() ? `${p.list.length} ${p.list.length === 1 ? "issue" : "issues"} of ${floor()}+` : many(p.list.length));
  const answer = (u, says) => { const v = u ? p[u].v : p.total, was = u ? o[u].v : o.total, on = !u || N.alike || u === counted(); return h("span", { class: `sum ${u ?? ""}` }, v ? [h("strong", {}, brief(v)), h("span", {}, says)] : h("span", { class: "none" }, gapMark(gone ? "unreported" : "na", 16), gone ? `No returns with bonds after ${mon(month(me_last(me)))}` : `No bond issues${of} ${u ? says : "listed"}`), late && v && was ? h("span", { class: "tag" }, Math.abs(v - was) >= 999.95 * M ? `${grand(Math.abs(v - was))} ${v < was ? "less" : "more"}` : apart(was, v)) : null, on && v ? open() : null); };
  return h("p", { class: "head" }, h("b", {}, dates(p)), me ? answer(null, "borrowed") : N.alike ? answer("without", "with or without universities") : ANSWERS.map((u) => answer(u, scopeLabel(u))));
}
function groups(el, k, t) {
  const p = N[k], mark = (part) => h("i", { class: `sw ${k} ${part}` });
  el.lastChild.replaceChildren(...t.groups.map((q) => h("li", { "data-g": q.id }, G.phone && (state.value.by === "use" || q.id === "out") ? mark(q.id) : null, h("span", {}, q.name), " ", h("b", {}, `${q.id === "built" && p.unknown ? "at least " : ""}${q.says}${q.id === "out" ? " not counted" : ""}`))));
}
/** The same comparison counted the other way, for whoever is listening. */
const turn = () => (borrower() || N.alike || N.a.end === N.b.end ? "" : ` ${ANSWERS.filter((u) => N.a[u].v && N.b[u].v).map((u) => `With ${scopeLabel(u)}, the second period is ${apart(N.a[u].v, N.b[u].v)}`).join(". ")}.`);
const me_last = (me) => data.bonds.filter((b) => b.who === me.who).map((b) => b.end).sort().at(-1);
/** Every name stands under the start of what it names. Where they crowd they move aside or down a row, and a line leads back. */
function spread(ul, t) {
  const max = G.W - G.tx - 8, sum = () => [...ul.children].reduce((s, li) => s + li.offsetWidth + GAP, -GAP); ul.classList.toggle("line", G.low); if (G.low && sum() > max) ul.classList.remove("line");
  const high = ul.classList.contains("line") ? 20 : 38, rows = [[]], spots = t.groups.map((q, i) => ({ id: q.id, li: ul.children[i], x: q.at * G.kt, w: ul.children[i].offsetWidth + GAP })), wide = (l) => l.reduce((s, q) => s + q.w, 0);
  for (const q of spots) { if (wide(rows.at(-1)) + q.w > max + GAP) rows.push([]); rows.at(-1).push(q); q.r = rows.length - 1; }
  rows.forEach((row, r) => {
    const next = rows[r + 1]?.[0].x ?? max, end = (wide(row) - GAP < next ? next : max) + GAP, sets = []; let before = 0;
    for (const q of row) { q.before = before; before += q.w; let g = { sum: q.x - q.before, n: 1 }; while (sets.length && sets.at(-1).sum / sets.at(-1).n > g.sum / g.n) { const p = sets.pop(); g = { sum: p.sum + g.sum, n: p.n + g.n }; } sets.push(g); }
    let i = 0; for (const g of sets) for (let n = 0; n < g.n; n++, i++) row[i].to = clamp(g.sum / g.n, 0, Math.max(0, end - before)) + row[i].before;
  });
  for (const q of spots) { q.li.style.visibility = ""; q.li.style.left = `${q.to}px`; q.li.style.top = `${q.r * high}px`; t.leads.push({ id: q.id, x: G.tx + q.x + .5, to: G.tx + q.to + .5, far: q.r > 0 }); }
  ul.style.height = `${Math.max(1, rows.length) * high}px`;
}
/** What the two periods share, said where they cross. */
function both() {
  const el = $("#both"), v = N.both.reduce((s, b) => s + b.p, 0), n = N.both.length; el.hidden = !n || N.a.end === N.b.end; if (el.hidden) return;
  el.lastChild.textContent = `${G.phone ? "Both" : "In both"}: ${grand(v)}, ${G.phone ? `${n} ${n === 1 ? "issue" : "issues"}` : many(n)}`; el.setAttribute("aria-label", `In both periods: ${usd(v)}, ${many(n)}, open the list`);
  const x = G.x(N.b.end + 1) + 12, w = el.offsetWidth, left = G.x(N.b.start) - 12 - w, mid = G.bar.b + (G.row - el.offsetHeight) / 2, right = x + w < G.W - 6, side = right || left > G.ml;
  el.style.left = `${right ? x : side ? left : clamp(x - w / 2, G.tx, G.W - 8 - w)}px`; el.style.top = `${side ? mid : G.bar.b + G.row - 2}px`;
}

function frame() {
  const make = (cls, text) => () => layers.frame.appendChild(s("g", { class: cls }, s("line", {}), s("text", {}, text))), held = state.value.cut;
  for (const v of [500, 1000, 1500]) { const near = Math.abs(v - held) * M * G.k < 27 && held; const el = scene.put(`y${v}`, { make: make("amount", ""), to: { x: G.ml, y: G.base - v * M * G.k, o: near ? 0 : 1 }, draw: at }); el.firstChild.setAttribute("x1", -14); el.firstChild.setAttribute("x2", -8); el.lastChild.textContent = v < 1000 ? `$${v}M` : `$${v / 1000}${G.phone ? "B" : " billion"}`; el.lastChild.setAttribute("x", G.phone ? -16 : -18); el.lastChild.setAttribute("y", 4); el.lastChild.setAttribute("text-anchor", "end"); }
  const w = G.px * 12, every = w > 38 ? 1 : w > 26 ? 2 : 3;
  for (let yr = 2010; yr <= 2025; yr++) { const el = scene.put(`x${yr}`, { make: make("year", yr), to: { x: G.x(yr * 12), y: G.base, o: 1 }, draw: at }); el.firstChild.setAttribute("y2", 5); el.lastChild.setAttribute("x", yr === 2025 ? w / 4 : w / 2); el.lastChild.setAttribute("y", 19); el.lastChild.setAttribute("text-anchor", "middle"); el.lastChild.style.display = (yr - 2010) % every || (every === 1 && yr === 2025 && w < 56) ? "none" : ""; }
  const g = scene.put("ground", { make: () => layers.frame.appendChild(s("line", { class: "ground" })), to: { x: 0, y: G.base }, draw: at }); g.setAttribute("x1", G.ml); g.setAttribute("x2", G.x1);
}

/* ---- two trays, one for each period, and the busiest place to put them ---- */
function bars() {
  const w = len() * 12 * G.px, t = 16, most = borrower() ? "Most borrowed" : `Most${G.phone ? "" : " borrowed"}, ${scopeLabel(counted())}`, mw = Math.ceil(textWidth(most, 13, 400)) + 10;
  const best = scene.put("best", { make: () => { const g = layers.bars.appendChild(s("g", { id: "busiest", role: "button", tabindex: 0 }, s("rect", { class: "hit" }), s("path", {}), s("text", {}))), go = () => move("a", N.best[0]); g.addEventListener("click", go); g.addEventListener("keydown", (e) => { if (["Enter", " "].includes(e.key)) { e.preventDefault(); go(); } }); return g; }, to: { x: G.x(N.best[0] - len() * 12 + 1), y: G.busy, w, o: N.best[1] ? 1 : 0 },
    draw: (q, e) => { at(q, e); const wires = SIDES.flatMap(([k]) => [G.x(N[k].start), G.x(N[k].end + 1)]), cut = (a, b) => wires.some((x) => x > a && x < b), right = q.x + q.w + mw > G.x1 + 14 || (cut(q.x + q.w + 4, q.x + q.w + mw) && q.x - mw > 4 && !cut(q.x - mw, q.x - 4)); e.children[1].setAttribute("d", `M.75 9V3H${q.w - .75}V9`); e.children[2].setAttribute("x", right ? -6 : q.w + 6); e.children[2].setAttribute("text-anchor", right ? "end" : "start"); e.children[0].setAttribute("width", q.w + mw); e.children[0].setAttribute("x", right ? -mw : 0); } });
  best.children[0].setAttribute("height", 24); best.children[0].setAttribute("y", -9); best.children[2].setAttribute("y", 8); best.children[2].textContent = most; best.setAttribute("aria-label", `${most.replace("Most,", "Most borrowed,")}, in ${YEARS[len()]}: ${mon(N.best[0] - len() * 12 + 1)} to ${mon(N.best[0])}, ${usd(N.best[1])}. Move the first period here`); best.style.visibility = N.best[1] ? "" : "hidden"; best.style.pointerEvents = N.best[1] ? "" : "none";
  for (const [k] of SIDES) for (const side of [0, 1]) { const l = scene.put(`w${k}${side}`, { make: () => layers.bars.insertBefore(s("line", { class: `wire ${k}` }), layers.bars.firstChild), to: { x: G.x(ends[k]() - len() * 12 + 1) + side * w, y: G.base, h: G.bar[k] - G.base + 6 }, draw: (q, e) => { at(q, e); e.setAttribute("y2", q.h); } }); l.setAttribute("x1", side ? -.5 : .5); l.setAttribute("x2", side ? -.5 : .5); }
  for (const [k] of SIDES) {
    const e0 = ends[k](), track = scene.put(`t${k}`, { make: () => { const r = layers.bars.appendChild(s("rect", { class: "track" })); r.addEventListener("click", (e) => { const m = Math.round((e.clientX - draw.getBoundingClientRect().left - G.ml) / G.px + FIRST + len() * 6) - 1; move(k, m); }); return r; }, to: { x: 0, y: G.bar[k] }, draw: at }); track.setAttribute("x", G.ml); track.setAttribute("width", G.x1 - G.ml); track.setAttribute("height", G.row);
    const el = scene.put(`b${k}`, { make: () => grab(k), to: { x: G.x(e0 - len() * 12 + 1), y: G.bar[k], w }, draw: (q, e) => { at(q, e); const [hit, body, grip] = e.children, y = (G.row - t) / 2; hit.setAttribute("width", q.w); body.setAttribute("d", `M0 0H${q.w}V${t}H0Z`); body.setAttribute("transform", `translate(0 ${y})`); grip.setAttribute("d", q.w > 34 ? `M12 -4l-4 4 4 4M${q.w - 12} -4l4 4-4 4` : `M${q.w / 2 - 3} -4l-4 4 4 4M${q.w / 2 + 3} -4l4 4-4 4`); grip.setAttribute("transform", `translate(0 ${G.row / 2})`); } });
    el.children[0].setAttribute("height", G.row);
    for (const [a, b] of [["aria-valuemin", FIRST + len() * 12 - 1], ["aria-valuemax", LAST], ["aria-valuenow", e0], ["aria-valuetext", `${dates(N[k], full)}, ${borrower() || N.alike ? usd(N[k].total) : ANSWERS.map((u) => `${usd(N[k][u].v)} ${scopeLabel(u)}`).join(", ")}`]]) el.setAttribute(a, b);
  }
}
const move = (k, m, live = false) => { const to = stamp(fit(m)), key = k === "a" ? "end" : "with"; if (to !== state.value[key]) set({ [key]: to }, live); };
function grab(k) {
  const g = layers.bars.appendChild(s("g", { id: k === "a" ? "first" : "second", class: `bar ${k}`, role: "slider", tabindex: 0, "aria-label": k === "a" ? "First period, its last month" : "Second period, its last month" }, s("rect", { class: "hit" }), s("path", { class: "body" }), s("path", { class: "grip" })));
  g.addEventListener("keydown", (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -12, PageUp: 12, Home: -999, End: 999 }[e.key]; if (d) { e.preventDefault(); move(k, ends[k]() + d, true); } });
  drag(g, (e) => { const x0 = e.clientX, m0 = ends[k](); return { to: (ev) => move(k, m0 + Math.round((ev.clientX - x0) / G.px), true), tap: () => { const b = g.children[0].getBoundingClientRect(), side = b.width < 60 ? 0 : x0 < b.left + 24 ? -1 : x0 > b.right - 24 ? 1 : 0; if (side) move(k, m0 + side); } }; }); return g;
}
function drag(el, start) {
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return; el.classList.add("mouse"); stroke = {}; const act = start(e), x = e.clientX, y = e.clientY; let far = false, next = 0, last = e; el.addEventListener("keydown", () => el.classList.remove("mouse"), { once: true }); try { el.setPointerCapture(e.pointerId); } catch { /* a scripted pointer */ }
    const go = (ev) => { last = ev; if (!far && Math.hypot(ev.clientX - x, ev.clientY - y) < 3) return; far = dragging = true; page.classList.add("held"); next ||= requestAnimationFrame(() => { next = 0; act.to(last); }); };
    const stop = (ev) => { for (const [n, f] of [["pointermove", go], ["pointerup", stop], ["pointercancel", stop]]) el.removeEventListener(n, f); if (next) { cancelAnimationFrame(next); next = 0; act.to(last); } if (!far && ev.type === "pointerup") act.tap?.(); if (far) { dragging = false; page.classList.remove("held"); render(QUICK); } };
    el.addEventListener("pointermove", go); el.addEventListener("pointerup", stop); el.addEventListener("pointercancel", stop);
  });
}

/* ---- the smallest amount that counts, held on the scale it is read from ---- */
function cutter() {
  const c = state.value.cut, el = scene.put("cut", { make: () => {
    const g = layers.cut.appendChild(s("g", { id: "cut", role: "slider", tabindex: 0, "aria-label": "Smallest bond issue counted", "aria-valuemin": 0, "aria-valuemax": 1000 }, s("rect", { class: "hit wide" }), s("rect", { class: "hit" }), s("line", {}), s("path", {}), s("path", { class: "sign" }), s("text", {}, s("tspan", { y: -3 }, "Bonds of"), s("tspan", { y: 12 }))));
    const to = (v) => { v = clamp(Math.round(v / 10) * 10, 0, 1000); if (v !== state.value.cut) set({ cut: v }, true); };
    g.addEventListener("keydown", (e) => { const d = { ArrowLeft: -10, ArrowDown: -10, ArrowRight: 10, ArrowUp: 10, PageDown: -100, PageUp: 100, Home: -999, End: 999 }[e.key]; if (d) { e.preventDefault(); to(state.value.cut + d); } });
    drag(g, (e) => { const y0 = e.clientY, c0 = state.value.cut; return { to: (ev) => to(c0 + (y0 - ev.clientY) / (G.k * M)) }; }); return g;
  }, to: { x: 0, y: G.base - c * M * G.k }, draw: at }), [wide, hit, line, tab, sign, text] = el.children, says = c ? [`$${c.toLocaleString("en-US")}M`, "or more"] : ["Bonds of", "any size"], w = G.phone ? 70 : 80, x = G.ml - w - (G.phone ? 6 : 12), up = 18;
  el.setAttribute("aria-valuenow", c); el.setAttribute("aria-valuetext", c ? `$${c} million or more` : "any size"); el.classList.toggle("set", !!c);
  wide.setAttribute("x", G.ml); wide.setAttribute("width", G.x1 - G.ml); wide.setAttribute("y", -6); wide.setAttribute("height", c ? 12 : 0); hit.setAttribute("x", x); hit.setAttribute("width", w + 6); hit.setAttribute("y", -20); hit.setAttribute("height", 40);
  line.setAttribute("x1", G.ml - 6); line.setAttribute("x2", G.x1); tab.setAttribute("d", `M${x} ${-up}H${x + w}L${x + w + 6} 0H${G.ml}H${x + w + 6}L${x + w} ${up}H${x}Z`); sign.setAttribute("d", `M${x + 5} -2.5l3-3.5 3 3.5M${x + 5} 2.5l3 3.5 3-3.5`); for (const e of text.children) e.setAttribute("x", x + w / 2 + 6); [...text.children].forEach((e, i) => { e.textContent = says[i]; });
}

/** The largest issues have their borrower's name; the one that is touched always does. */
function label() {
  const v = state.value, taken = [], pick = v.bond, sky = G.sky.filter((b) => N.over.includes(b) || N.out.includes(b) || b.id === pick), rects = G.sky.map((b) => [G.X.get(b.id) - 1, G.base - b.p * G.k, G.X.get(b.id) + G.pw + 1, G.base]), h1 = $("main h1"), say = $("#say"), pad = page.getBoundingClientRect();
  for (const e of [h1, say, ...$("#key").children]) { const words = document.createRange(); if (say.firstChild) words.selectNodeContents(say.firstChild); const r = (e === say ? words : e).getBoundingClientRect(); taken.push([r.left - pad.left - 6, r.top - pad.top, r.right - pad.left + 10, r.bottom - pad.top + 2]); }
  if (v.cut) taken.push([G.ml, G.base - v.cut * M * G.k - 8, G.x1, G.base - v.cut * M * G.k + 8]);
  let n = 0; const order = [...sky].sort((a, b) => (b.id === pick) - (a.id === pick) || b.p - a.p);
  for (const b of order) {
    if (n >= (G.phone ? 8 : 14) || (b.p < 125 * M && b.id !== pick && every())) continue; const text = v.filer === "all" ? b.short : usd(b.p), w = textWidth(text, 13, 500), X = G.X.get(b.id) + G.pw / 2, y = G.base - b.p * G.k - 7;
    const spot = [X, X + w / 2 - G.pw / 2, X - w / 2 + G.pw / 2].map((c) => clamp(c, G.ml + w / 2, G.W - 6 - w / 2)).find((c) => { const q = [c - w / 2 - 3, y - 13, c + w / 2 + 3, y + 4]; return ![...taken, ...rects].some((r) => q[0] < r[2] && q[2] > r[0] && q[1] < r[3] && q[3] > r[1]); });
    if (spot === undefined) continue; n++; taken.push([spot - w / 2 - 3, y - 13, spot + w / 2 + 3, y + 4]);
    const el = scene.put(`n:${b.id}`, { make: () => layers.names.appendChild(s("text", { "text-anchor": "middle" })), from: { x: spot, y, o: 0 }, leave: { x: spot, y, o: 0 }, to: { x: spot, y, o: 1 }, draw: at }); el.textContent = text; el.setAttribute("class", v.filer !== "all" ? "" : N.both.includes(b) ? "" : which(b).a ? "a" : which(b).b ? "b" : away(b) ? "out" : "");
  }
}

/* ---- one bond ---- */
const spent = (b) => (b.built === null ? "use not reported" : b.built >= b.p ? "all of it on buildings and equipment" : `${b.built ? usd(b.built) : "none"} of it on buildings and equipment`);
const aloud = (b) => `${b.name}, ${day(b.d, "long")}, ${usd(b.p)}, ${spent(b)}${away(b) ? ", not counted" : N.both.includes(b) ? ", in both periods" : ""}`;
function light() {
  if (!G) return;
  const id = hot ?? state.value.bond, b = id && G.sky.find((x) => x.id === id);
  for (const e of draw.querySelectorAll("[data-bond]")) e.classList.toggle("hot", !!b && e.dataset.bond === b.id); draw.classList.toggle("lit", !!b);
  const homePeriods = every() && !state.value.cut && len() === 2 && N.a.end === month("2017-12") && N.b.end === month("2024-12");
  const say = $("#say"), key = b ? `${b.id}${state.value.bond}${table?.isOpen}` : homePeriods ? "years" : "overall";
  // measure() resets the legend on every layout, even when the text stays the same.
  if (say.dataset.key !== key || !say.firstChild) {
    say.dataset.key = key;
    if (!b && homePeriods) {
      const difference = include => {
        const total = p => sum(data.bonds.filter(r => r.m >= p.start && r.m <= p.end && (!r.uni || (include && r.uphs))));
        const delta = total(N.b) - total(N.a);
        return `${usd(Math.abs(delta))} ${delta < 0 ? "less" : "more"}`;
      };
      say.replaceChildren(h("p", {}, "2023–24 vs. 2016–17. ", h("b", {}, difference(false)), " without universities, ", h("b", {}, difference(true)), " with Penn’s UPHS entries. Jefferson’s filing is mixed."));
    } else if (!b) say.replaceChildren(h("p", {}, "Tax-exempt issue prices, ", h("span", { class: "whole" }, "July 2009 to June 2025."), " Penn and Jefferson filings cover mixed activities."));
    else {
      const open = state.value.bond === b.id && !table?.isOpen ? h("button", { type: "button", class: "ev-act", id: "open", onclick: () => { state.set({ show: "" }, { replace: true }); if (!table.isOpen) table.open(acts.list); table.choose(b.id); } }, "Open its record") : null;
      say.replaceChildren(h("p", {}, h("b", {}, b.short), `, ${day(b.d)}, `, h("b", {}, grand(b.p)), `, ${spent(b)} `, open));
    }
  }
  $("#key").style.top = `${Math.max(G.key, say.offsetTop + say.offsetHeight + 4)}px`;
}
const near = (e) => { const r = draw.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; let best = null, d = e.pointerType === "touch" ? 26 : 18; for (const b of G.sky) { const q = Math.abs(G.X.get(b.id) + G.pw / 2 - x) + Math.max(0, G.base - b.p * G.k - 14 - y) * .5; if (q < d) { d = q; best = b.id; } } return best; };
const point = (id, from) => { if (dragging || hot === id) return; hot = id; light(); if (from !== "list") table?.point(id); };
const choose = (id) => { hot = null; const b = data.bonds.find((x) => x.id === id), v = state.value; if (b && !N.mine.includes(b) && !away(b)) return; set({ bond: id && id !== v.bond ? id : "", ...(v.show && b && !shown().includes(b) ? { show: "" } : {}) }); table?.choose(state.value.bond || null); };
function touch() {
  const field = layers.posts.insertBefore(s("rect", { class: "hit", y: 0 }), layers.posts.firstChild), over = (e) => (layers.laid.contains(e.target) ? e.target.dataset.bond : near(e)); layers.field = field;
  for (const g of [layers.posts, layers.laid]) { g.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch") point(over(e)); }); g.addEventListener("pointerleave", () => point(null)); g.addEventListener("click", (e) => { const id = over(e); if (id || state.value.bond) choose(id); }); }
  const g = layers.posts; for (const [a, b] of [["id", "strips"], ["role", "listbox"], ["tabindex", 0], ["aria-label", "Bond issues by date"]]) g.setAttribute(a, b); g.append();
  g.addEventListener("keydown", (e) => {
    const row = G.sky.filter((b) => N.over.includes(b)), i = row.findIndex((b) => b.id === (hot ?? state.value.bond)), to = { ArrowRight: i + 1, ArrowUp: i + 1, ArrowLeft: i < 0 ? row.length - 1 : i - 1, ArrowDown: i < 0 ? row.length - 1 : i - 1, Home: 0, End: row.length - 1 }[e.key];
    if (to !== undefined && row.length) { e.preventDefault(); const b = row[clamp(to, 0, row.length - 1)]; point(b.id); g.setAttribute("aria-activedescendant", `s-${b.id}`); } else if (["Enter", " "].includes(e.key) && hot) { e.preventDefault(); choose(hot); } else if (e.key === "Escape" && (hot || state.value.bond)) { hot = null; if (state.value.bond) choose(""); else light(); }
  }); g.addEventListener("blur", () => point(null));
}

/* ---- words that change something ---- */
function words(T) {
  const l = $("#len"), b = $("#by"); l.textContent = YEARS[len()]; l.setAttribute("aria-label", `Each period lasts ${YEARS[len()]}, change`); l.style.top = `${G.bar.a + G.row - 11}px`; l.style.right = `${G.W - G.ml + 12}px`;
  b.textContent = `by ${state.value.by}`; b.setAttribute("aria-label", `Each line is arranged by ${state.value.by}, change`); b.style.right = `${G.phone ? 20 : G.W - G.ml + 12}px`; b.style.top = `${G.phone ? parseFloat($("#tapeA").style.top) + 4 : T.a.y + G.tape / 2 - 11}px`;
  const uni = $("#uni"), penn = state.value.penn; uni.closest("li").hidden = !every(); uni.textContent = scope(); uni.setAttribute("aria-label", `Penn and Jefferson university returns, ${scope()}. Change selection`); uni.closest("li").classList.toggle("in", penn);
  layers.field.setAttribute("x", G.ml); layers.field.setAttribute("width", G.x1 - G.ml); layers.field.setAttribute("y", G.top - 20); layers.field.setAttribute("height", G.base - G.top + 20);
}
const pickOne = (by, items, now, go) => openSheet(by, h("div", { class: "k-across" }, items.map(([id, t]) => h("button", { type: "button", class: "k-item", "data-id": id, "aria-pressed": String(now === id), onclick: () => { closeSheet(true); go(id); } }, t))));
const uniName = (id) => (id === `${UNI}-penn` ? "University of Pennsylvania, remaining entries" : "Thomas Jefferson University, mixed filing");
function small(l) { const k = 26 / TOP, px = 150 / (LAST + 1 - FIRST); return s("svg", { class: "small", viewBox: "0 0 152 28", width: 152, height: 28, "aria-hidden": "true" }, s("path", { class: "floor", d: "M0 27.5H152" }), l.flatMap((b) => { let y = 27; const rise = Math.max(1, 2.5 / (b.p * k)); return parts(b).map(([part, v]) => { y -= v * k * rise; return s("rect", { class: part, x: (b.t - FIRST) * px, y, width: 2, height: v * k * rise }); }); })); }
function people() {
  const by = new Map(); for (const b of data.bonds) { if (!by.has(b.who)) by.set(b.who, []); by.get(b.who).push(b); }
  const all = data.bonds.filter((b) => state.value.penn || !omitted(b)), row = (id, name, l) => h("button", { type: "button", class: "k-row", "data-id": id, "aria-pressed": String(state.value.filer === id), onclick: () => { closeSheet(true); set({ filer: id, bond: "", show: "" }); } }, h("span", { class: "nm" }, name), small(l), h("span", { class: "ct" }, many(l.length)), h("b", {}, grand(l.reduce((t, b) => t + b.p, 0))));
  const rest = [...by].filter(([id]) => !isUni(id)).sort((a, b) => b[1].reduce((t, x) => t + x.p, 0) - a[1].reduce((t, x) => t + x.p, 0));
  return h("div", { class: "people" }, row("all", "All selected filers", all), ...Object.keys(UNIS).filter((id) => by.has(id)).map((id) => row(id, uniName(id), by.get(id))), h("hr"), rest.map(([id, l]) => row(id, l[0].name, l)));
}

/* ---- the same bonds as a list ---- */
const inside = (b) => { if (!N.over.includes(b)) return "not counted"; const w = which(b); return w.a && w.b ? "both periods" : w.a ? dates(N.a) : w.b ? dates(N.b) : "neither"; };
const columns = [
  { id: "name", head: "Filing group", value: (b) => b.name }, { id: "d", head: "Issued", unit: "date", value: (b) => b.d, first: "down", order: ["earliest first", "latest first"] },
  { id: "p", head: "Issue price", of: "", unit: "$M", decimals: 1, always: true, value: (b) => b.p, means: "Issue price of the bond, not adjusted for inflation" }, { id: "built", head: "Buildings, equipment", of: "", unit: "$M", decimals: 1, value: (b) => b.reported ?? UNREPORTED, means: "Spent on buildings and equipment so far, as last reported. Money earned on the proceeds can take it past the amount borrowed" },
  { id: "obj", head: "IRS return ID", record: true, value: b => b.object },
  { id: "locator", head: "Schedule line", record: true, value: b => b.locator },
  { id: "unspent", head: "Not yet spent", record: true, unit: "$M", value: b => b.unspent ?? UNREPORTED },
  { id: "in", head: "Period", value: inside }, { id: "end", head: "Last listed", unit: "date", record: true, value: (b) => b.end, means: "End of the last tax year whose return lists the bond" }, { id: "issuer", head: "Issued through", record: true, value: (b) => b.through ?? UNREPORTED }, { id: "raw", head: "Issuer as written on the return", record: true, value: (b) => b.issuer ?? UNREPORTED }, { id: "filer", head: "Return filed by", record: true, value: (b) => b.filer }, { id: "ein", head: "Filer’s tax number", record: true, value: (b) => `${b.by.slice(0, 2)}-${b.by.slice(2)}` },
];
/** What the list holds: a period, both, or all that is counted. A chosen strip that is not counted brings its own kind. */
const shown = () => { const v = state.value; return v.show === "both" ? N.both : v.show ? N[v.show].list : N.over; };
function feed() {
  const v = state.value, k = v.show, b = data.bonds.find((x) => x.id === v.bond), lost = b && !shown().includes(b), rows = !lost ? shown() : away(b) ? data.bonds.filter(away) : N.mine.filter((x) => !big(x));
  const says = lost ? (away(b) ? "University return outside selected scope" : `less than ${floor()}, not counted`) : [k === "both" ? "issued in both periods" : k ? `issued ${dates(N[k])}` : "", floor() ? `${floor()} or more` : ""].filter(Boolean).join(", ");
  table.set({ rows, total: lost && away(b) ? rows.length : N.mine.length, chosen: b ? v.bond : null, only: says ? { says, clear: () => set(lost ? { bond: "" } : k ? { show: "" } : { cut: 0 }) } : null });
}
function show(k) { set({ show: k }); if (!table.isOpen) table.open(acts.list); }
const record = (b) => ({
  facts: [...b.before.map((x) => [`On returns to ${mon(month(x.end))}`, `${day(x.d)}, ${usd(x.p)}`])],
  more: h("div", { class: "returns" }, h("p", {}, `Listed on ${b.on.length} ${b.on.length === 1 ? "return" : "returns"}, by the month the tax year ended`), h("ul", {}, b.on.map((r) => h("li", {}, link(`${mon(month(r.pe))} · ${r.obj}`, r.url))))),
});
const save = () => download({ file: "hospital-borrowing-delaware-valley", what: "Tax-exempt bond issues of hospitals and hospital systems", shown: table.says, columns, rows: table.rows, dates: "Bonds issued July 2009 to June 2025",
  choices: { Borrower: borrower() ? (isUni(state.value.filer) ? uniName(state.value.filer) : borrower().name) : `Hospital filings plus this university selection — ${scope()}`, ...Object.fromEntries([["First period", "a"], ["Second period", "b"]].map(([name, k]) => [name, `${dates(N[k], full)}, ${borrower() ? usd(N[k].total) : ANSWERS.map((u) => `${usd(N[k][u].v)} ${scopeLabel(u)}`).join(", ")}`])), ...(turn() ? { "Second period against first": turn().trim() } : {}), "In both periods": `${usd(N.both.reduce((t, b) => t + b.p, 0))}, ${many(N.both.length)}`, "Smallest issue counted": floor() || "any size" },
  definitions: ["One row per matched issue, using the latest listing. Distinct entries on one return can have the same price and date.",
    "An unreported use is unknown. Unspent proceeds appear separately when reported.",
    "Penn and Thomas Jefferson University report mixed activities. A UPHS tag describes an issuer line and does not identify who received the proceeds.",
    ...N.out.length ? [`University entries excluded by the current selection — ${SIDES.map(([k]) => `${usd(sum(N[k].out))} in ${dates(N[k])}`).join(", ")}.`] : []],
  source: ["Internal Revenue Service, Form 990 Schedule K, tax-exempt bonds", ...new Set(data.sources.map(s => s.url))] });
/** The sentence to cite: both periods, what they share, what they were spent on, and what is left out. */
function cite() {
  const v = state.value, me = borrower(), { a, b } = N, same = a.end === b.end, sides = same ? [a] : [a, b];
  const who = !me ? `Selected Delaware Valley filers (${scope()} from the two universities)` : v.filer === `${UNI}-penn` ? "The University of Pennsylvania, remaining entries," : me.name, size = v.cut ? ` of ${floor()} or more` : "", they = me ? "it" : "they";
  const told = (p, who, more = "") => (p.total ? `${who} reported ${usd(p.total)} through ${p.list.length} tax-exempt bond ${p.list.length === 1 ? "issue" : "issues"}${size}${more}` : me && p.start > month(me_last(me)) ? `${who} filed no returns that list bonds` : `${who} listed no tax-exempt bond issues${size}`), when = (p) => `${full(p.start)} to ${full(p.end)}`;
  const gone = (x, y) => (!same && x && y ? `, ${apart(x, y)}${apart(x, y).startsWith("the") ? "" : ` (${figure(Math.abs(x - y) / x * 100, "%", 1)})`}` : ""), change = gone(a.total, b.total), u = v.penn ? "without" : "with";
  // the other count, beside the first and as exact
  const other = () => (me || N.alike ? "" : `University selection — ${scope()}. With ${scopeLabel(u)}, ${usd(a[u].v)}${same ? "" : ` and ${usd(b[u].v)}${gone(a[u].v, b[u].v)}`}.`);
  const uses = sides.filter((p) => p.total).map((p) => `${p.unknown ? "at least " : ""}${usd(p.built)}${sides.length > 1 ? ` in ${dates(p)}` : ""}${p.unknown ? `, with the use of ${usd(p.unknown)} not reported` : ""}`), out = sides.filter((p) => p.out.length).map((p) => `${usd(p.out.reduce((s, x) => s + x.p, 0))} in ${dates(p)}`), pick = data.bonds.find((x) => x.id === v.bond);
  return [`${told(a, who)} from ${when(a)}.`, same ? "" : `From ${when(b)} ${told(b, they, change)}.`, other(),
    !same && N.both.length ? `Both periods include ${usd(N.both.reduce((s, x) => s + x.p, 0))} in ${many(N.both.length)}.` : "",
    uses.length ? `Spent on buildings and equipment, as last reported: ${uses.join("; ")}.` : "",
    pick ? `Chosen issue: ${pick.name}, ${day(pick.d, "long")}, ${usd(pick.p)}, ${spent(pick)}${away(pick) ? ", not counted" : ""}.` : "",
    "Issue prices, not adjusted for inflation. Internal Revenue Service, Form 990 Schedule K, returns for tax years ending June 2010 to December 2025, as of December 24, 2026."];
}
const source = () => ({ cite: cite(), from: data.sources.map(s => [link(s.title, s.url), ", Internal Revenue Service, tax years ending June 2010 to December 2025"]),
  counted: [`${data.used} listings on yearly returns are ${data.bonds.length + data.older} bonds: ${data.bonds.length - data.uni} of hospitals and their systems, ${data.uni} of the two universities, and ${data.older} issued before July 2009, not drawn. Matching them by date and amount is our rule.`, "A bond listed by a hospital and by its parent or university is counted once, for the hospital. Where the national parent lists a whole issue, each hospital’s own share is used.", "Penn files one university return. A UPHS tag means the issuer text on a matching line mentions UPHS. It does not identify who received the proceeds. Thomas Jefferson University reports mixed activities. Its hospitals file separately.", `${data.filers} organizations list these bonds. St. Luke’s, ChristianaCare, Prime Healthcare and Trinity Health’s national parent borrow mostly outside the region and are left out, with two issues of $120.5M that the parent alone lists through St. Mary Hospital Authority, in 2013 and 2019.`, "New bonds often replace old ones, so this is not added debt."],
  marks: [["built", "Spent on buildings and equipment, as last reported"], ["other", "Other uses, such as replacing older bonds, or not yet spent"], ["none", "The return gives no figure for buildings and equipment"], ["out", "Not counted"]].map(([part, text]) => ({ mark: h("i", { class: `sw n ${part}` }), text })), credit: data.source.attribution });

/** A drag, or a run of key presses on one control, is one step for Back. */
const set = (o, live = false) => {
  if (!live) { stroke = null; state.set(o); return; }
  const key = Object.keys(o)[0], now = performance.now(), same = stroke && stroke.key === key && (dragging || now - stroke.at < 1500); if (!same) stroke = { key }; stroke.at = now; state.set(o, { replace: !!same });
};
try {
  data = await load(); await fontsReady?.();
  const all = data.bonds.filter((b) => !b.uni), top = peaks(all, 2); data.uni = data.bonds.length - all.length; data.most = Object.fromEntries([1, 2, 3].map((n) => [n, peaks(data.bonds, n).best[1]]));
  state = createState({ filer: "all", end: "2017-12", with: "2024-12", len: 2, cut: 0, uphs: false, penn: false, by: "use", bond: "", show: "", list: false });
  mend(state, (v) => { const n = YEARS[v.len] ? v.len : 2, when = (t, d) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(t) ? stamp(clamp(month(t), FIRST + n * 12 - 1, LAST)) : d); if (v.filer === UNI) v.filer = `${UNI}-penn`; const filer = v.filer === "all" || data.bonds.some((b) => b.who === v.filer) ? v.filer : "all", seen = (b) => filer === "all" || b.who === filer; return { filer, end: when(v.end, stamp(top.best[0])), with: when(v.with, stamp(top.next[0])), len: n, cut: clamp(Math.round(v.cut / 10) * 10, 0, 1000), by: v.by === "borrower" ? "borrower" : "use", bond: data.bonds.some((b) => b.id === v.bond && seen(b)) ? v.bond : "", show: ["a", "b", "both"].includes(v.show) ? v.show : "" }; });
  draw.append(s("defs", {}, ["a", "b", "n"].map((k) => s("pattern", { id: `hatch-${k}`, width: 5, height: 5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, s("rect", { class: `ground-${k}`, width: 5, height: 5 }), s("rect", { class: `line-${k}`, width: 1.6, height: 5 })))));
  table = list({ name: "Bond issues", things: ["bond issue", "bond issues"], columns, sort: ["d", "up"], record, search: (b) => [b.short, b.issuer, b.through, ...b.former], needs: 560, width: 560, where: (id) => document.getElementById(`s-${id}`), onchoose: (id) => { hot = null; state.set({ bond: id ?? "" }); }, onpoint: (id) => point(id, "list") });
  acts = corner({ reset: () => { hot = null; state.reset(); }, source, download: save, list: table }); page.append(acts.el);
  table.onopen = (is) => state.set({ list: is, ...(is ? {} : { show: "" }) }, { replace: true });
  for (const k of ["posts", "names", "laid", "lead", "inside", "bars", "frame", "cut"]) draw.append(layers[k] = s("g", { class: k })); touch();
  $("#who").onclick = () => openSheet($("#who"), people()); $("#uni").onclick = () => set({ uphs: !state.value.uphs && !state.value.penn, penn: state.value.uphs && !state.value.penn, bond: "" }); $("#both").onclick = () => show("both"); $("#len").onclick = () => pickOne($("#len"), [1, 2, 3].map((n) => [n, YEARS[n]]), len(), (n) => set({ len: n })); $("#by").onclick = () => pickOne($("#by"), [["use", "by use"], ["borrower", "by borrower"]], state.value.by, (by) => set({ by }));
  render(); state.subscribe((v, changed) => { const only = changed && changed.every((k) => ["bond", "list"].includes(k)); render(only ? 260 : dragging ? QUICK : MOVE); });
  if (state.value.list) table.open(acts.list, { quiet: true });
  let w = page.clientWidth, hh = innerHeight; new ResizeObserver(() => { if (page.clientWidth !== w || innerHeight !== hh) { w = page.clientWidth; hh = innerHeight; $("#say").dataset.key = "?"; render(260); } }).observe(page); addEventListener("resize", () => { if (innerHeight !== hh && page.clientWidth > 620) { hh = innerHeight; render(0); } });
  document.documentElement.classList.add("ready"); ready();
} catch (e) { fail(e); }
