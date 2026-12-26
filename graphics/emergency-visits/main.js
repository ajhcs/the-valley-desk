import { createState, h, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, gap, download } from "../shared/evidence.js";
import { matches } from "../shared/names.js";
import { load, groups, COMPANY, VISITS, FEW, time, say1, gapOf, signed, day } from "./data.js";

/* A wristband is put on at the door and cut off on the way out. Here each hospital's band is as long as its typical visit, with the time printed on it.
   Bands hang with the hospitals they are fairly compared with; the line through a group is its median hospital. */

const HUP = "facility:390111", COOPER = "facility:310014";
const state = createState({ hospital: HUP, against: COOPER, visit: "b", with: "busy", list: false, sort: "v.up", find: "", only: "" });
const $ = (s) => document.querySelector(s), main = $("#app"), stage = $("#stage");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), pen = document.createElement("canvas").getContext("2d"), wide = (t, w = 500) => { pen.font = `${w} 13px "IBM Plex Sans"`; return pen.measureText(t).width; };
let H = [], OPEN = [], by = new Map(), sources = [], G = new Map(), hot = null, order = [], acts, release = "";
const V = () => state.value, val = (x, k = V().visit) => x.m[k].v, groupOf = (x, c = V().with) => { const g = (c === V().with ? G : all4[c])?.get(COMPANY[c].key(x)); return g && val(x) !== null && x.open ? g : null; };
let all4 = {};
const off = (x, c = V().with) => { const g = groupOf(x, c); return g && g.mid !== null ? val(x) - g.mid : null; };
const role = (id) => (id === V().hospital ? "a" : id === V().against ? "b" : ""), thin = (x) => VISITS[V().visit].mins && (x.m[V().visit].n ?? 99) < 25;

/* ---------- the bands ---------- */
const bands = new Map(), parts = new Map();
function band(x) {
  if (bands.has(x.id)) return bands.get(x.id);
  const el = h("button", { type: "button", class: "band", "data-id": x.id, tabindex: "-1" }, h("span", { class: "nm" }, x.short), h("span", { class: "strap" }), h("span", { class: "strap on" }), h("span", { class: "val" }));
  el.onclick = () => press(x.id); el.onpointerenter = (e) => { if (e.pointerType === "mouse") light(x.id); }; el.onpointerleave = () => light(null); el.onfocus = () => { if (el.matches(":focus-visible")) light(x.id); }; el.onblur = () => light(null);
  bands.set(x.id, el); stage.append(el); return el;
}
const part = (key, make) => { if (!parts.has(key)) { const el = make(); parts.set(key, el); stage.append(el); el.dataset.new = "1"; } const el = parts.get(key); el.dataset.live = "1"; return el; };
const position = (el, x, y) => { if (el.dataset.new) { el.style.transition = "none"; } el.style.transform = `translate(${x}px, ${y}px)`; if (el.dataset.new) { void el.offsetWidth; el.style.transition = ""; delete el.dataset.new; } };

function draw(still) {
  const v = V(), d = VISITS[v.visit], W0 = main.clientWidth, phone = W0 < 640; main.classList.toggle("phone", phone); main.classList.toggle("tight", !phone && W0 < 1180);
  main.classList.toggle("still", !!still); G = all4[v.with];
  words(); company();
  const W = stage.clientWidth, stacked = W0 <= 430, gapX = phone ? 0 : W0 < 1180 ? 18 : 34, single = v.with === "all", list_ = [...G.values()], top = Math.max(...list_.flatMap((g) => g.has.map((x) => val(x))));
  /* Names stand in their own column, so that every band starts at one edge and the median line is never cut. The time is printed on the band, or before it where bands are too short to hold it. */
  const shown = list_.flatMap((g) => g.has), big = Math.max(...shown.map((x) => 9 + wide(x.short, role(x.id) ? 600 : 500))) + 11, valW = Math.ceil(Math.max(...shown.map((x) => wide(say1(val(x), v.visit), 600)))) + 12, least = Math.min(...shown.map((x) => val(x)));
  let n = phone ? 1 : (W - gapX * 2) / 3 - big >= 150 ? 3 : 2; const col = (W - gapX * (n - 1)) / n; let x0 = big, k = (col - x0 - 2) / top; const inside = !stacked && least * k >= valW + 4; if (!inside && !stacked) { x0 = big + valW; k = (col - x0 - 2) / top; }
  main.classList.toggle("inside", inside); const HEAD = stacked ? 76 : 62, rowsMost = single ? Math.ceil(shown.length / n) : Math.max(...list_.map((g) => g.has.length));
  const y0 = stage.getBoundingClientRect().top + scrollY, pitch = stacked ? 50 : phone ? 40 : clamp(Math.floor((innerHeight - y0 - HEAD - 94 - 40 * [v.hospital, v.against].filter((id) => val(by.get(id)) === null).length) / rowsMost), 25, 36), bh = stacked ? 42 : phone ? 30 : pitch - (pitch > 33 ? 7 : pitch > 28 ? 6 : 4);
  for (const [a, b] of Object.entries({ "--bh": `${bh}px`, "--pitch": `${pitch}px`, "--x0": `${x0}px`, "--vx": `${inside ? x0 + 9 : big}px` })) stage.style.setProperty(a, b);

  /* Where each group stands. */
  const spots = []; if (single) { const g = list_[0]; for (let c = 0; c < n; c++) spots.push({ g, c, y: 0, has: g.has.slice(c * rowsMost, (c + 1) * rowsMost), part: c }); }
  else { const pair = [v.hospital, v.against].map((id) => COMPANY[v.with].key(by.get(id))), rank = (g) => (pair.indexOf(g.k) + 3) % 3, gs = n < 3 ? [...list_].sort((a, b) => rank(a) - rank(b)) : list_, foot = Array(n).fill(0); gs.forEach((g, i) => { const c = i < n ? i : foot.indexOf(Math.min(...foot)); spots.push({ g, c, y: foot[c], has: g.has, part: 0 }); foot[c] += HEAD + g.has.length * pitch + 26; }); }
  for (const el of parts.values()) delete el.dataset.live; const seen = new Set(), firstMid = spots.find((s) => s.g.mid !== null)?.g; order = []; let low = 0;
  const reading = [];
  const at = (el, x, y) => { position(el, x, y); reading.push(el); };
  for (const [si, s] of spots.entries()) {
    const x = s.c * (col + gapX), id = si, mx = s.g.mid === null ? null : x + x0 + s.g.mid * k;
    if (!s.part) { const t = part(`head-${id}`, () => h("div", { class: "g-head" })), says = `${s.g.head}|${s.g.has.length}`; if (t.dataset.t !== says) { t.dataset.t = says; t.replaceChildren(h("b", {}, s.g.head), single ? "" : `${s.g.sub ? `${s.g.sub}, ` : ""}${s.g.has.length} hospital${s.g.has.length === 1 ? "" : "s"}`); } at(t, x, s.y); }
    if (!s.part) {
      const m = part(`mid-${id}`, () => h("div", { class: "g-mid" }, h("span", {}))), says = mx === null ? `no median under ${FEW} hospitals` : `${s.g === firstMid ? "median hospital" : "median"} ${say1(s.g.mid, v.visit)}`; m.firstChild.textContent = says; m.dataset.group = s.g.k; const half = wide(says, 600) / 2; at(m, clamp(mx ?? x + x0 + half, x + half, x + col - half), s.y + HEAD - 27);
    }
    if (mx !== null) { const l = part(`line-${id}`, () => h("div", { class: "g-line" })); l.style.height = `${s.has.length * pitch + 9}px`; at(l, mx, s.y + HEAD - 9); }
    s.has.forEach((o, i) => {
      const el = band(o), v1 = val(o), r = role(o.id), diff = off(o), y = s.y + HEAD + i * pitch; seen.add(o.id); el.style.width = `${col}px`;
      el.style.setProperty("--w", `${v1 * k}px`); el.style.setProperty("--mid", `${s.g.mid === null ? 9999 : s.g.mid * k}px`);
      el.className = `band${r ? ` is-${r}` : ""}${o.id === hot ? " is-hot" : ""}${thin(o) ? " is-thin" : ""}`; el.querySelector(".val").textContent = say1(v1, v.visit); if (el.hidden) { el.hidden = false; el.dataset.new = "1"; }
      if (r) el.style.setProperty("--c", `var(--${r})`);
      el.setAttribute("aria-label", `${o.name}${o.sites ? `, ${o.sites.length} campuses` : ""}: ${say1(v1, v.visit)}${diff === null ? "" : `, ${apartWords(diff)} ${s.g.of}`}. ${r ? "Open its record" : `Compare with ${by.get(v.hospital).short}`}`);
      at(el, x, y); order.push({ id: o.id, c: s.c, y }); low = Math.max(low, y + pitch);
    });
  }
  for (const [id, el] of bands) if (!seen.has(id)) el.hidden = true;
  for (const [id, r] of [[v.hospital, "a"], [v.against, "b"]]) { const o = by.get(id); if (o && val(o) === null) { const g = part(`gone-${r}`, () => h("div", { class: `gone is-${r}` })); g.textContent = `${o.short}: ${o.m[v.visit].why}`; at(g, 0, low + 8); low += pitch + 4; } }
  for (const [key, el] of parts) if (!el.dataset.live) { el.remove(); parts.delete(key); }
  // Absolute positions change when the comparison changes. Keep each
  // group heading and its hospitals in the same order for screen readers.
  const focused = document.activeElement;
  reading.forEach((el, i) => {
    const before = stage.children[i];
    if (el === before) return;
    if (stage.moveBefore) stage.moveBefore(el, before);
    else stage.insertBefore(el, before);
  });
  if (reading.includes(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
  stage.style.height = `${low}px`; const stop = order.find((o) => o.id === document.activeElement?.dataset?.id) ?? order.find((o) => o.id === v.hospital) ?? order[0]; for (const [id, el] of bands) el.tabIndex = id === stop.id ? 0 : -1;
  foot(); if (still) { void stage.offsetWidth; requestAnimationFrame(() => main.classList.remove("still")); }
}
const apartWords = (d) => (d === 0 ? "the same as" : `${gapOf(d, V().visit)} ${VISITS[V().visit].mins ? (d > 0 ? "longer" : "shorter") : d > 0 ? "higher" : "lower"} than`);

/* ---------- words ---------- */
/* The pair as figures: name, time, and the difference on a bracket between the two. */
const row2 = (r) => { const nm = h("b", { class: `w-${r}` }), sub = h("span", { class: "l-sub" }), v = h("strong", {}); return { nm, sub, v, el: h("div", { class: "l-row", id: `line-${r}` }, h("span", { class: "l-name" }, nm, sub), v) }; };
const rowA = row2("a"), rowB = row2("b"), apart = h("div", { class: "l-apart" }), lineHead = h("div", { class: "l-head" });
$("#line").append(lineHead, rowA.el, rowB.el, apart);
for (const [id, r] of [["hospital", "a"], ["against", "b"]]) $(`#${id}`).onclick = (e) => choose(e.currentTarget, r);
const put = (el, t) => { if (el.textContent !== t) el.textContent = t; };
function words() {
  const v = V(), d = VISITS[v.visit], a = by.get(v.hospital), b = by.get(v.against), va = val(a), vb = val(b);
  put($("#what"), d.title); put($("#visit"), d.name); put($("#when"), `, ${d.mins ? "historical median from arrival to departure" : "share of visits"}, nine Philadelphia-area counties, ${d.year}`); put(lineHead, d.mins ? "Visit duration" : "Left unseen");
  for (const [x, w, r] of [[a, $("#hospital"), rowA], [b, $("#against"), rowB]]) {
    put(w, x.short); w.setAttribute("aria-label", `${x.name}. Change hospital`); put(r.nm, x.short);
    put(r.sub, [x.sites ? `${x.sites.length}\u00a0campuses` : "", thin(x) && val(x) !== null ? `${x.m[v.visit].n}\u00a0sampled visits` : ""].filter(Boolean).join(", "));
    put(r.v, val(x) === null ? x.m[v.visit].why : say1(val(x), v.visit)); r.v.classList.toggle("is-none", val(x) === null);
  }
  const both = va !== null && vb !== null; apart.hidden = !both; if (both) apart.replaceChildren(h("span", {}, va === vb ? "same" : h("b", {}, gapOf(va - vb, v.visit)), va === vb ? null : " apart"));
}

/* The figure to cite, from the state of the page. */
const both = (l) => l.join(" and ");
function citation() {
  const v = V(), d = VISITS[v.visit], pair = [by.get(v.hospital), by.get(v.against)], has = pair.filter((x) => val(x) !== null), none = pair.filter((x) => val(x) === null), what = d.mins ? { b: "patients sent home, psychiatric patients not counted", a: "all patients who left, psychiatric visits and transfers included", c: "psychiatric patients", d: "patients moved to another hospital" }[v.visit] : "";
  const its = (x) => `${say1(val(x), v.visit)} at ${x.name}${x.sites || thin(x) ? ` (${[x.sites ? `${x.sites.length} campuses under one Medicare number` : "", thin(x) ? `from only ${x.m[v.visit].n} sampled visits` : ""].filter(Boolean).join(", ")})` : ""}`;
  const when = d.dates, dif = has.length === 2 ? val(pair[0]) - val(pair[1]) : null;
  const first = has.length ? `${d.mins ? `The median emergency visit, arrival to leaving, for ${what},` : "The share of emergency patients who left before being seen"} was ${both(has.map(its))}${dif === null ? "" : dif === 0 ? ", no difference" : `, ${gapOf(dif, v.visit)} apart`}, ${when}.` : `${d.mins ? `Median emergency visit, arrival to leaving, for ${what}` : "Emergency patients who left before being seen"}, ${when}.`;
  const kind = { busy: (g) => `with ${g.head.toLowerCase()} ${COMPANY.busy.sub}`, area: (g) => `in ${g.k === "pa" ? "the Pennsylvania suburbs" : g.head}`, beds: (g) => `with ${g.head.toLowerCase()} in the 2024 cost reports`, all: () => "in nine Philadelphia-area counties" }[v.with];
  const of = (g) => `the median of the ${g.has.length} open hospitals ${kind(g)}, ${say1(g.mid, v.visit)}`, way = (x) => { const o = off(x); return o === 0 ? "the same" : `${gapOf(o, v.visit)} ${d.mins ? (o > 0 ? "longer" : "shorter") : o > 0 ? "higher" : "lower"}`; }, gs = has.map((x) => groupOf(x));
  const against = has.length === 2 && gs[0] === gs[1] && gs[0].mid !== null ? [`Against ${of(gs[0])}: ${has.map((x) => `${x.short} ${way(x)}`).join(", ")}.`]
    : has.map((x, i) => (gs[i].mid === null ? `${x.short}: no median, fewer than ${FEW} hospitals ${kind(gs[i])}.` : `${x.short}: ${way(x)}${off(x) === 0 ? " as" : " than"} ${of(gs[i])}.`));
  const lack = H.filter((x) => x.open && val(x) === null).length, shut = H.filter((x) => !x.open).length;
  return [first, ...none.map((x) => `${x.name}: ${x.m[v.visit].why}.`), ...against, `${v.with === "all" ? "" : "Hospitals are in nine Philadelphia-area counties. "}${lack} open hospitals in Medicare’s file with no figure and ${shut} closed are left out.${d.mins ? " Times come from sampled visits, with no published margin of error." : ""} Centers for Medicare & Medicaid Services, Timely and Effective Care, ${release} release; group medians by The Valley Desk.`].join(" ").replaceAll("\u00a0", " ");
}

/* The switch: both hospitals, each from the median of its own group, in all four kinds of company. */
const rows4 = Object.fromEntries(Object.entries(COMPANY).map(([k, c]) => { const ax = h("span", { class: "c-axis" }, h("i", { class: "a" }), h("i", { class: "b" })), a = h("em", { class: "w-a" }), b = h("em", { class: "w-b" }), el = h("button", { type: "button", class: "c-row", role: "radio", "data-with": k, onclick: () => state.set({ with: k }) }, h("b", {}, c.name), ax, a, b); return [k, { el, ax, a, b }]; }));
const ends = h("div", { class: "c-ends", "aria-hidden": "true" }, h("span", {}, "From the median"), h("span", {}, h("span", {}), h("span", {})), h("span", {})); $("#company").append(ends, ...Object.values(rows4).map((r) => r.el));
$("#company").onkeydown = (e) => { const ks = Object.keys(COMPANY), i = ks.indexOf(V().with), j = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!j) return; e.preventDefault(); const to = ks[(i + j + ks.length) % ks.length]; state.set({ with: to }); rows4[to].el.focus(); };
function company() {
  const v = V(), d = VISITS[v.visit]; ends.children[1].firstChild.textContent = d.mins ? "shorter" : "lower"; ends.children[1].lastChild.textContent = d.mins ? "longer" : "higher";
  const far = Math.max(1, ...Object.keys(COMPANY).flatMap((c) => H.map((x) => Math.abs(off(x, c) ?? 0)))), pct = (x) => 50 + x / far * 48;
  for (const [c, r] of Object.entries(rows4)) {
    const on = c === v.with; r.el.setAttribute("aria-checked", String(on)); r.el.tabIndex = on ? 0 : -1; const says = [];
    for (const [cls, id] of [["a", v.hospital], ["b", v.against]]) {
      const x = id && by.get(id), o = x ? off(x, c) : null, i = r.ax.querySelector(`.${cls}`), z = o ?? 0; i.style.left = `${Math.min(50, pct(z))}%`; i.style.width = `${Math.abs(pct(z) - 50)}%`;
      r[cls].textContent = o === null ? (val(x) === null ? "no figure" : "too few") : signed(o, v.visit).replace(/\u00a0points?/, "\u00a0pt"); const area = c === "area" ? COMPANY.area.head(x.area) : "";
      if (area) r[cls].append(h("small", {}, area === "Pennsylvania suburbs" ? "Pa. suburbs" : area));
      says.push(`${x.short}${area ? " vs. " + area : ""} ${o === null ? "no comparison" : signed(o, v.visit)}`);
    }
    put(r.el.querySelector("b"), c === "all" ? `All ${H.filter((x) => x.open && val(x) !== null).length} hospitals` : COMPANY[c].name); r.el.setAttribute("aria-label", `${c === "all" ? "All hospitals" : COMPANY[c].name}: ${says.join(", ")}, from the median`);
  }
}
function foot() {
  const few = H.filter((x) => x.open && val(x) !== null && thin(x)).length; $("#few").hidden = !few; $("#few").replaceChildren(h("span", { class: "sw is-thin", "aria-hidden": "true" }, h("span", { class: "strap" })), "outline: fewer than 25 sampled visits");
  const none = H.filter((x) => x.open && val(x) === null).length; $("#none").hidden = !none; $("#none").textContent = `${none} open hospitals in Medicare’s file with no figure`;
}
$("#none").onclick = () => { state.set({ only: "none", list: true }); };

/* ---------- acts ---------- */
function light(id) { if (id === hot) return; hot = id; for (const [k, el] of bands) el.classList.toggle("is-hot", k === id); table.point(id); }
function press(id) { if (role(id)) { table.open(acts.list); table.choose(id); state.set({ list: true }); } else state.set({ against: id }); }
function pick(id, r) { const v = V(), other = r === "a" ? v.against : v.hospital, key = r === "a" ? "hospital" : "against"; state.set(id === other ? { hospital: v.against, against: v.hospital } : { [key]: id }); }
stage.addEventListener("keydown", (e) => {
  const id = e.target.dataset?.id; if (!id) return; const me = order.find((o) => o.id === id), i = order.indexOf(me); let to;
  if (e.key === "ArrowDown") to = order[i + 1]; else if (e.key === "ArrowUp") to = order[i - 1]; else if (e.key === "Home") to = order[0]; else if (e.key === "End") to = order.at(-1);
  else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const c = me.c + (e.key === "ArrowRight" ? 1 : -1); to = order.filter((o) => o.c === c).sort((a, b) => Math.abs(a.y - me.y) - Math.abs(b.y - me.y))[0]; } else return;
  e.preventDefault(); if (!to) return; for (const [k, el] of bands) el.tabIndex = k === to.id ? 0 : -1; bands.get(to.id).focus();
});
function choose(word, r) {
  const v = V(), now = r === "a" ? v.hospital : v.against, open = H.filter((x) => x.open).sort((a, b) => (val(a) === null) - (val(b) === null) || a.name.localeCompare(b.name)), box = h("div", {});
  const fill = (text) => { const got = matches(text, open.map((x) => x.id)); if (!got.length) { box.replaceChildren(h("p", { class: "s-none", role: "status" }, `No hospital with an emergency record matches “${text.trim()}”`)); return; } box.replaceChildren(...got.map(({ id, by: why }) => { const x = by.get(id); return h("button", { type: "button", class: "k-row s-pick", "data-id": id, "aria-pressed": String(id === now), onclick: () => { closeSheet(true); pick(id, r); } }, h("span", {}, x.name, why ? h("small", {}, why) : null), h("span", {}, val(x) === null ? x.m[v.visit].why : say1(val(x), v.visit))); })); };
  const f = find({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => fill(f.input.value) }); fill(""); openSheet(word, h("div", { role: "dialog", "aria-label": "Hospital", style: `--k-on: var(--${r})` }, f.el, box), { focus: f.input });
}
$("#visit").onclick = (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "What is measured" }, Object.entries(VISITS).map(([k, d]) => h("button", { type: "button", class: "k-row s-pick", "data-visit": k, "aria-pressed": String(k === V().visit), onclick: () => { closeSheet(true); state.set({ visit: k }); } }, h("span", {}, d.name, d.rest ? h("small", {}, d.rest) : null), h("span", { class: "s-two" }, ...["hospital", "against"].map((key, i) => { const x = by.get(V()[key]); return h("b", { class: i ? "w-b" : "w-a", "aria-label": `${x.short}: ` + (x.m[k].v === null ? "no figure" : say1(x.m[k].v, k)) }, x.m[k].v === null ? "no figure" : say1(x.m[k].v, k)); }))))));

/* ---------- list, source, download ---------- */
const closed = gap("na", "closed"), why = (x, k) => (x.m[k].v === null ? gap(x.m[k].why === "too few cases" ? "withheld" : "unreported", { "not in Medicare’s quality reporting": "not reporting", "no result this period": "no result" }[x.m[k].why] ?? x.m[k].why) : x.m[k].v), whole = (v) => v ?? gap("unreported");
const place = (x) => { const g = groupOf(x); if (!g || g.mid === null) return x.open ? (g ? gap("na", "too few to compare") : gap("unreported", "no figure")) : closed; const less = g.has.filter((y) => val(y) < val(x)).length, same = g.has.filter((y) => val(y) === val(x)).length; return `${same > 1 ? "joint " : ""}${less + 1} of ${g.has.length}`; };
const cols = (file) => { const v = V(), d = VISITS[v.visit], c = COMPANY[v.with]; return [
  { id: "name", head: "Hospital", value: (x) => x.name, width: 280 },
  { id: "v", head: d.mins ? "Typical visit" : "Left unseen", unit: d.mins ? (file ? "minutes" : "") : "%", show: (_, x) => say1(x.m[v.visit].v, v.visit), value: (x) => why(x, v.visit), always: true, order: d.mins ? ["shortest first", "longest first"] : ["lowest first", "highest first"], means: d.mins ? `median minutes from arrival to leaving the emergency department, ${d.name.toLowerCase()}, ${d.year}` : `share of emergency visits, ${d.year}` },
  { id: "off", head: "From the median", unit: d.mins ? (file ? "minutes" : "") : "points", show: (o) => signed(o, v.visit), value: (x) => off(x) ?? (x.open ? gap("na", groupOf(x) ? "too few to compare" : "no figure") : closed), always: true, means: `difference from the median hospital of its group; groups: ${c.name.toLowerCase()}` },
  { id: "place", head: "Place", of: d.mins ? "shortest is 1" : "lowest is 1", value: place, record: true },
  { id: "group", head: "Compared with", value: (x) => groupOf(x)?.head ?? gap("na", x.open ? "no figure" : "closed"), record: true },
  { id: "visits", head: "Emergency visits", unit: "in 2024", value: (x) => whole(x.visits), record: true, means: "visits behind the share who left before being seen, all campuses under the Medicare number, 2024" },
  { id: "beds", head: "Beds", unit: "in the 2024 cost report", value: (x) => whole(x.beds), record: true, means: "beds in the 2024 Medicare cost report, whose year ended December 31, 2024 or June 30, 2025" },
  { id: "n", head: "Behind the figure", unit: "visits", value: (x) => whole(x.m[v.visit].n), record: true, means: "sampled visits, or all visits for the share who left before being seen" }]; };
const table = list({
  name: "Hospitals", things: ["hospital", "hospitals"], columns: [{ id: "name", head: "Hospital", value: (x) => x.name }], needs: 860, search: (x) => `${x.short} ${x.ccn}`,
  record: (x) => ({ ids: [["Medicare number", x.ccn]], facts: [["Period", VISITS[V().visit].dates], ...(x.bedsOn ? [["Beds counted at", x.bedsOn]] : []), ...(val(x) === null ? [["No figure because", x.m[V().visit].why]] : []), ...(x.sites ? [["Covers", x.sites.join(", ")]] : []), ...Object.entries(VISITS).filter(([k]) => k !== V().visit).map(([k, d]) => [`${d.name}, ${d.year}`, x.m[k].v === null ? why(x, k) : say1(x.m[k].v, k)]), ["Record in Medicare’s file", x.m[V().visit].rec ?? gap("unreported")]], links: [["Medicare’s page for this hospital", `https://www.medicare.gov/care-compare/details/hospital/${x.ccn}`], ["Medicare’s file", x.url]] }),
  where: (id) => { const el = bands.get(id); return el && !el.hidden ? el : null; }, onpoint: (id) => { if (id !== hot) { hot = id; for (const [k, el] of bands) el.classList.toggle("is-hot", k === id); } },
  onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (t) => state.set({ find: t }, { replace: true }),
});
table.onopen = (is) => state.set(is ? { list: true } : { list: false, only: "" }, { replace: true });
function fillList() { const v = V(), none = v.only === "none", cs = cols(), [s, way] = v.sort.split("."); table.set({ columns: cs, rows: none ? OPEN.filter((x) => val(x) === null) : OPEN, total: none ? OPEN.length : null, only: none ? { says: "open hospitals in Medicare’s file with no figure", clear: () => state.set({ only: "" }) } : null, sort: cs.some((c) => c.id === s) ? [s, way === "down" ? "down" : "up"] : ["v", "up"], search: v.find }); }
const source = () => ({
  cite: citation(),
  from: [[link(sources[0]?.title ?? "Timely and Effective Care, hospital", "https://data.cms.gov/provider-data/dataset/yv7e-xc69"), `, Medicare, ${release} release`], [link(sources[1]?.title ?? "Hospital cost reports", sources[1]?.url ?? "https://data.cms.gov"), ", for beds"], `Commons data of ${day(sources[0].loaded)}.`],
  counted: ["A time is the median from arrival to leaving, among visits the hospital sampled. Medicare gives no margin of error, so a few minutes may mean nothing.", `The median hospital is worked out here from the open hospitals of a group that have a figure, the chosen ones included. ${H.filter((x) => !x.open).map((x) => x.name.replace(" (closed)", "")).join(" and ")} have closed and are left out.`, "A figure covers every campus under one Medicare number. The groups by visits are Medicare’s own, from 2024, a year before the times."],
});
const save = () => { const v = V(), d = VISITS[v.visit]; download({ file: `emergency-visits-${v.visit}-${v.with}`, what: `${d.name}: ${d.mins ? "median time in the emergency department" : "share of emergency visits"}`, choices: { Hospitals: `${by.get(v.hospital).name} and ${by.get(v.against).name}`, "Compared with": COMPANY[v.with].name.toLowerCase() }, shown: table.says, dates: d.mins ? `${d.dates}; emergency visits, ${VISITS.l.year}; beds, 2024 cost reports` : `${d.dates}; beds, 2024 cost reports`, definitions: ["The median is that of the open hospitals in a group that have a figure; times are rounded to the minute.", `Groups of fewer than ${FEW} have no median.`, "A figure covers every campus under one Medicare number."], source: ["Medicare, Timely and Effective Care", "https://data.cms.gov/provider-data/dataset/yv7e-xc69"], columns: [...cols(true), { id: "middle", head: "Median of its group", unit: d.mins ? "minutes" : "%", value: (x) => groupOf(x)?.mid ?? gap("na") }, { id: "sites", head: "Campuses covered", value: (x) => x.sites?.join("; ") ?? "one" }, { id: "bedson", head: "Beds counted at", value: (x) => x.bedsOn ?? gap("unreported") }, { id: "ccn", head: "Medicare number", value: (x) => x.ccn }], rows: table.rows }); };
acts = corner({ reset: () => state.reset(), source, download: save, list: table }); main.append(acts.el);

/* ---------- putting it together ---------- */
let size = "";
function render(changed) {
  const v = V(); all4 = Object.fromEntries(Object.keys(COMPANY).map((c) => [c, groups(H, c, v.visit)])); G = all4[v.with];
  if (v.list !== table.isOpen) v.list ? table.open(acts.list, { quiet: true }) : table.close();
  const now = `${main.clientWidth}`; draw(!changed || now !== size || changed.every((c) => ["list", "sort", "find", "only"].includes(c))); size = now; fillList(); acts.changed(!state.isDefault());
}
try {
  await document.fonts.load('600 16px "IBM Plex Sans"'); await document.fonts.load('500 16px "IBM Plex Sans"');
  const got = await load(); H = got.rows; OPEN = H.filter((x) => x.open); sources = got.sources; release = got.release; by = new Map(H.map((x) => [x.id, x]));
  const known = (id, d) => (by.get(id)?.open ? id : d);
  mend(state, (v) => { const a = known(v.hospital, HUP); let b = known(v.against, COOPER); if (a === b) b = a === COOPER ? HUP : COOPER; return { hospital: a, against: b, visit: VISITS[v.visit] ? v.visit : "b", with: COMPANY[v.with] ? v.with : "busy", only: v.only === "none" ? "none" : "", sort: /^(name|v|off|place|group|visits|beds|n)\.(up|down)$/.test(v.sort) ? v.sort : "v.up" }; });
  state.subscribe((_, changed) => render(changed)); if (!order.length) render(null);
  let wait; addEventListener("resize", () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { size = `${main.clientWidth}`; draw(true); }); });
  ready();
} catch (e) { fail(e); }
