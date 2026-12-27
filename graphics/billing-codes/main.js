import { createState, h, q, fmt, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, gap, download, SNAPSHOT } from "../shared/evidence.js";
import { load, whatIs, wordsOf, pct, NONE, TWIN, LEFT } from "./data.js";
import { ink, bands, shade } from "./sheet.js";

/* A price list is a page of code numbers. Here is the page all 75 lists would make if they were printed over each other: a code on many lists prints dark, a code on few prints pale. */
const HALF = 38, MOST = 75, HEAD_CT = "70450", KNEE = "27447";
const state = createState({ code: HEAD_CT, against: KNEE, need: HALF, at: "", list: "", of: "", which: "", pick: "", sort: "n.down", find: "" });
const $ = (s) => document.querySelector(s), main = $("#app"), V = () => state.value, n1 = (v) => fmt.n(v), codes = (n) => `${n1(n)} ${n === 1 ? "code" : "codes"}`;
let D, sheet, laid = null, leafAt = null, shownAt = null, acts, size = "", words = false, ink0 = "", pale = 1;
/* A code asked for that is not counted here keeps its place and says what it is. */
const lost = new Map(), codeOf = (c) => D.by.get(c) ?? lost.get(c) ?? (lost.set(c, { code: c, lost: true, left: undefined, n: null }), q("left", { code: c }).then((r) => { lost.get(c).left = r.find((x) => x.code === c) ?? null; if ([V().code, V().against].includes(c)) pair(); }).catch(fail), lost.get(c));
/* The same operation, billed as a hospital stay. */
const twins = () => { const v = V(), out = []; for (const [k, who] of [["code", "a"], ["against", "b"]]) { const t = TWIN[v[k]]; if (t && ![v.code, v.against].includes(t[0]) && !out.some((x) => x.o.code === t[0])) out.push({ k, who, o: D.by.get(t[0]), says: t[1] }); } return out; };
/* How many of a code's lists the records name: those with a price for a drug, and those kept for a few other codes. */
const named = (o) => (o.lost ? 0 : D.priced.get(o.code)?.n ?? 0), isDrug = (o) => !!D.priced.get(o.code)?.drug;
const which = (os) => { const no = os.filter((o) => !o.lost && !named(o)).map((o) => o.code), and = (a) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a.at(-1)}` : a[0]); return [...os.filter(named).map((o) => (isDrug(o) ? `The records name ${named(o)} lists that price ${o.code} by code, successor code or package.` : `The records name ${named(o)} of the ${o.n} lists with ${o.code}.`)), no.length ? `Which lists carry ${and(no)} is not recorded.` : ""].filter(Boolean).join(" "); };
const listsOf = (o) => (o.lost ? o.left ? o.left.n : o.left === null ? "none" : "" : o.n);
const here = () => D.at.get(V().at), scope = () => D.at.get(V().of || V().at), over = (g, need = V().need) => g.over[need], isLeaf = (g) => !g.kids.length;

/* ---------- the drawing ---------- */
function look() { const st = getComputedStyle(main), c = document.createElement("canvas").getContext("2d"), read = (v) => { const e = h("i", { style: `color: var(${v})` }); main.append(e); const x = getComputedStyle(e).color; e.remove(); c.fillStyle = x; return c.fillStyle; }; sheet.look({ ink: read("--text"), paper: read("--paper"), a: read("--a"), b: read("--b"), pale: (pale = Number(st.getPropertyValue("--pale")) || 1) }); }
function roomFor() { const y = $("#sheet").getBoundingClientRect().top + scrollY; return Math.max(280, innerHeight - y - (main.classList.contains("low") ? 54 : 64)); }
function draw({ jump = false, only = "" } = {}) {
  const g = here(), W0 = main.clientWidth, phone = W0 < 640; main.classList.toggle("phone", phone); main.classList.toggle("tight", !phone && W0 < 1180); main.classList.toggle("low", !phone && innerHeight <= 800);
  pair(); key(); path();
  if (only === "need" && laid) return retone();
  const moved = shownAt !== g.key; if (moved) { shownAt = g.key; if (!jump && $("#sheet").getBoundingClientRect().top < 0) scrollTo({ top: $("#top").getBoundingClientRect().top + scrollY - 12 }); }
  if (isLeaf(g)) leaf(g, phone, jump || !moved, moved); else field(g, phone, jump || !moved);
}
const flags = (list) => [...[["a", V().code], ["b", V().against]].map(([who, c]) => ({ who, o: D.by.get(c) })), ...twins()].filter((p) => p.o && list.includes(p.o));

/* Codes on the same number of lists have no order of their own, so a held one takes the topmost place among them: next to its number, with no marks between. */
function upright(all, held, rows, cw, ch, edge) {
  if (!held.length || rows < 2) return all; const list = [...all], taken = new Set();
  /* Two rings never touch, and neither stands on the line to the other's number. */
  const cost = (j, at) => { const x = Math.floor(j / rows) * cw, y = (j % rows) * ch; let c = y / ch * 1e6 + (x < edge ? 5e5 : 0) + Math.abs(j - at); for (const k of taken) { const dx = Math.abs(Math.floor(k / rows) * cw - x), dy = Math.abs((k % rows) * ch - y); c += dx < 8 ? 2e9 : dx < 16 && dy < 16 ? 1e9 : dx < 58 ? 4e5 : 0; } return c; };
  for (const o of held) { const at = list.indexOf(o); let best = at; for (let j = list.findIndex((x) => x.n === o.n); list[j]?.n === o.n; j++) if (!taken.has(j) && cost(j, at) < cost(best, at)) best = j; [list[at], list[best]] = [list[best], list[at]]; taken.add(best); }
  return list;
}
/* A service: one band for each part of it. */
function field(g, phone, jump) {
  const box = $("#rows"), v = V(); box.replaceChildren(); box.className = "field"; leafAt = null;
  const W = $("#sheet").clientWidth, name = phone ? 0 : main.classList.contains("tight") ? 206 : 228, side = phone ? 0 : 166, bw = W - name - side;
  const pinned = new Map(g.kids.map((k) => [k, flags(k.codes)])), rows = g.kids.map((k) => row(k)); box.append(...rows.map((r) => r.el));
  for (const r of rows) r.el.style.setProperty("--name", `${name}px`);
  const kids = rows.map((r) => r.k), flagged = (k, print) => (!print && pinned.get(k).length ? 23 : 0), tall = new Map(rows.map((r) => [r.k, r.name.firstChild.offsetHeight + (phone ? 10 : main.classList.contains("low") ? 3 : 6)])), top = (k, print) => (phone ? tall.get(k) : 0) + flagged(k, print), room = roomFor(), gapY = phone ? 14 : kids.length > 14 || room < 440 ? 6 : 11;
  const lay = bands(kids, { W: bw, room, pad: (k, print) => top(k, print) + gapY, least: (k, print) => (phone ? 56 : Math.max(main.classList.contains("low") ? 21 : 25, flagged(k, print) + tall.get(k))), phone }), height = lay.height;
  $("#sheet").style.height = `${height}px`; laid = { ...lay, x0: name, bw, top, g, rows };
  const spots = new Map(), pins = [];
  lay.bands.forEach((b, i) => {
    const el = rows[i].el, t = b.y + top(b.g, b.print); b.t = t; el.classList.toggle("print", b.print); el.style.top = `${b.y}px`; el.style.height = `${b.H}px`; el.style.setProperty("--in", `${phone ? 0 : flagged(b.g, b.print)}px`);
    b.list = b.print ? b.g.codes : upright(b.g.codes, pinned.get(b.g).map((p) => p.o), b.rows, b.cw, b.ch, phone ? 7 : 0);
    b.list.forEach((o, j) => { const c = Math.floor(j / b.rows); spots.set(o.i, [name + c * b.cw, t + (j - c * b.rows) * b.ch, Math.max(.8, b.cw - Math.min(1, b.cw * .22)), b.ch - 1]); });
    const ps = pinned.get(b.g).map((p) => ({ ...p, x: spots.get(p.o.i)[0] + spots.get(p.o.i)[2] / 2 })).sort((p, r) => p.x - r.x); let edge = -1e9;
    for (const p of ps) { const w = 46, x = Math.max(edge, name, Math.min(p.x - 1.5, name + bw - w)); edge = x + w + 8; pins.push({ i: p.o.i, who: p.who, top: b.print ? null : t - 9, cell: b.cw >= 10, band: t, lead: x + 3 }); if (!b.print) el.append(h("span", { class: `flag is-${p.who}`, style: `left:${x}px; top:${t - b.y - 25}px` }, p.o.code)); }
  });
  sheet.size(W, height); sheet.need(v.need); sheet.pins(pins); $("#ink").hidden = false; Object.assign($("#ink").dataset, { drawn: spots.size, held: pins.length });
  /* Each name and figure starts where its own marks stand, and travels with them. */
  let off = null; const step = (e, stems) => { off ??= rows.map((r, i) => { const y = sheet.from(lay.bands[i].list[0].i); return y === null ? 0 : y - lay.bands[i].t; }); rows.forEach((r, i) => { r.el.style.transform = e < 1 ? `translateY(${off[i] * (1 - e)}px)` : ""; r.el.style.opacity = e < 1 ? e * e : ""; for (const f of r.el.querySelectorAll(".flag")) f.style.opacity = stems < 1 ? stems : ""; }); };
  sheet.set((put) => { for (const [i, p] of spots) put(i, ...p); }, { jump, step }); read(null);
}
/* The limit moved: the marks change tone where they stand, and every figure counts along. */
function retone() { for (const r of laid.rows) count(r); sheet.need(V().need); if (!sheet.moving) sheet.paint(); }
function row(k) {
  const name = h("button", { type: "button", class: "name", id: `g-${k.key}`, "data-at": k.key, onclick: () => go(k.key), onfocus: (e) => { if (e.currentTarget.matches(":focus-visible")) histogram(k); }, onblur: () => histogram() }, h("span", {}, k.name)), share = h("button", { type: "button", class: "share", "data-of": k.key, onclick: () => openCodes(k.key, "yes") }), r = { k, name, share, el: h("div", { class: "row" }, name, share) };
  count(r); return r;
}
function count({ k, share }) { const n = over(k); share.disabled = !n; share.setAttribute("aria-label", `${pct(n, k.codes.length)}: ${n1(n)} of ${codes(k.codes.length)} of ${k.name} on ${V().need} or more lists. Open them`); share.replaceChildren(h("b", {}, pct(n, k.codes.length)), h("span", {}, h("u", {}, n1(n)), ` of ${n1(k.codes.length)}`)); }

const tile = (o) => h("button", { type: "button", class: "num", tabindex: "-1", "data-code": o.code, "data-i": o.i, onclick: () => pick(o.code) }, o.code);
/* A long row shows its first codes, the held ones among them, and opens where it stands. */
function stem(os, most) {
  if (os.length <= most * 1.3) return os.map(tile); const v = V(), held = (o) => [v.code, v.against, v.pick].includes(o.code), some = [...os.filter(held), ...os.filter((o) => !held(o))].slice(0, most);
  return [...some.map(tile), h("button", { type: "button", class: "ev-act rest", onclick: (e) => { const box = e.currentTarget.parentElement; box.replaceChildren(...os.map(tile)); mark(); $("#sheet").style.height = `${$("#rows").offsetHeight}px`; const next = box.children[most]; next.tabIndex = 0; next.focus({ preventScroll: true }); } }, `${n1(os.length - most)} more`)];
}
function mark() { const v = V(), also = new Map(twins().map((t) => [t.o.code, t.who])); let stop = null; for (const b of $("#rows").querySelectorAll(".num")) { const c = b.dataset.code, who = c === v.code ? "a" : c === v.against ? "b" : (also.get(c) ?? ""); b.classList.toggle("is-a", who === "a"); b.classList.toggle("is-b", who === "b"); b.classList.toggle("is-pick", c === v.pick); b.tabIndex = -1; if (who && !stop) stop = b; } (stop ?? $("#rows .num")).tabIndex = 0; }
/* A family: every number printed, in rows by how many lists it is on. */
function leaf(g, phone, jump, moved) {
  const box = $("#rows"), v = V(); read(null); laid = null;
  if (leafAt !== g.key || !box.classList.contains("leaf") || [v.code, v.against, v.pick].some((c) => g.codes.includes(D.by.get(c)) && !box.querySelector(`[data-code="${c}"]`))) {
    leafAt = g.key; box.className = "leaf"; const by = new Map(); for (const o of g.codes) by.set(o.n, [...(by.get(o.n) ?? []), o]);
    box.replaceChildren(...[...by].map(([n, os]) => h("div", { class: "stem", "data-n": n }, h("span", { class: "n" }, h("b", {}, n), n === 1 ? " list" : " lists"), h("div", { class: "codes" }, stem(os, phone ? 24 : 57)), os.length > 15 ? h("span", { class: "c" }, codes(os.length)) : null)));
  }
  let cut = null; for (const s of box.children) { const n = Number(s.dataset.n), yes = n >= v.need; s.classList.toggle("yes", yes); if (!yes && !cut) cut = s; } for (const s of box.children) s.classList.toggle("cut", s === cut && s !== box.firstChild);
  mark();
  $("#sheet").style.height = `${box.offsetHeight}px`;
  if (!moved && !jump) return; if (!moved) { $("#ink").hidden = true; sheet.pins([]); return; }
  const at = $("#sheet").getBoundingClientRect(), H = Math.min(box.offsetHeight, innerHeight + 60), spots = []; for (const b of box.querySelectorAll(".num")) { const r = b.getBoundingClientRect(); if (r.top - at.top > H) break; spots.push([Number(b.dataset.i), r.left - at.left, r.top - at.top, r.width, r.height]); }
  $("#ink").hidden = false; sheet.size($("#sheet").clientWidth, H); sheet.need(v.need); sheet.pins([]); box.classList.add("is-new");
  sheet.set((put) => spots.forEach((s) => put(...s)), { jump, step: (e) => box.style.setProperty("--e", e), then: () => { box.classList.remove("is-new"); setTimeout(() => { if (leafAt) $("#ink").hidden = true; }, jump ? 0 : 160); } });
}

/* ---------- what is pointed at ---------- */
function nearest(e) {
  if (!laid) return null; const r = $("#sheet").getBoundingClientRect(), x = e.clientX - r.left - laid.x0, y = e.clientY - r.top, b = laid.bands.find((k) => y >= k.y && y < k.y + k.H); if (!b) return null; if (x < -4 || x > laid.bw + 4) return { b };
  const c = Math.max(0, Math.min(b.cols - 1, Math.floor(x / b.cw))), j = Math.max(0, Math.min(b.rows - 1, Math.floor((y - b.t) / b.ch))); return { b, o: b.list[Math.min(b.list.length - 1, c * b.rows + j)] };
}
function read(o) { $("#read").replaceChildren(...(o ? [h("b", {}, o.code), ` ${whatIs(o)}, `, h("b", {}, `${o.n} ${o.n === 1 ? "list" : "lists"}`)] : laid && !laid.bands.every((b) => b.print) ? ["Each mark is one code"] : [])); const p = o ?? D.by.get(V().pick); sheet.hot(p && laid && here().codes.includes(p) ? p.i : -1); }
$("#sheet").addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" || sheet?.moving) return; if (leafAt) { const b = e.target.closest(".num"); return read(b ? D.by.get(b.dataset.code) : null); } const at = nearest(e); $("#sheet").style.cursor = at?.o && at.b.print ? "pointer" : ""; for (const r of $("#rows").children) r.classList.toggle("is-hot", !!at?.b && !(at.b.print && at.o) && r.querySelector(".name").dataset.at === at.b.g.key); if (e.buttons === 0) histogram(at?.b?.g ?? null); if (e.target.closest(".share")) return read(null); read(at?.o ?? null); });
$("#sheet").addEventListener("click", (e) => { if (!laid || sheet.moving || e.target.closest("button")) return; const at = nearest(e); if (at?.o && at.b.print) pick(at.o.code); });
$("#sheet").addEventListener("pointerleave", () => { read(null); histogram(); for (const r of $("#rows").children) r.classList.remove("is-hot"); });
$("#sheet").addEventListener("focusin", (e) => { const b = e.target.closest(".num"); if (b && b.matches(":focus-visible")) read(D.by.get(b.dataset.code)); });
$("#rows").addEventListener("keydown", (e) => {
  const b = e.target.closest(".num"); if (b) { const all = [...$("#rows").querySelectorAll(".num")], i = all.indexOf(b); let to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key]; if (e.key === "ArrowDown" || e.key === "ArrowUp") { const r = b.getBoundingClientRect(), way = e.key === "ArrowDown" ? 1 : -1; let best = 1e9, line = null; for (let j = i + way; all[j]; j += way) { const t = all[j].getBoundingClientRect(); if (Math.abs(t.top - r.top) < 4) continue; line ??= t.top; if (Math.abs(t.top - line) > 4) break; const d = Math.abs(t.left - r.left); if (d < best) { best = d; to = j; } } } if (to === undefined || !all[to]) return; e.preventDefault(); b.tabIndex = -1; all[to].tabIndex = 0; all[to].focus(); return; }
  const n = e.target.closest(".name"); if (!n) return; const all = [...$("#rows").querySelectorAll(".name")], i = all.indexOf(n), to = { ArrowDown: i + 1, ArrowUp: i - 1 }[e.key]; if (all[to]) { e.preventDefault(); all[to].focus(); }
});
function go(at, focus = true) { state.set({ at, of: "", pick: "", which: "", find: "" }); announce(`${here().name}, ${codes(here().codes.length)}`); if (focus) requestAnimationFrame(() => ($("#rows .name") ?? $("#rows .num[tabindex='0']"))?.focus({ preventScroll: true, focusVisible: false })); }

/* ---------- words ---------- */
function path() {
  const g = here(), up = []; for (let n = g; n; n = n.up) up.unshift(n);
  $("#path").replaceChildren(...up.flatMap((n) => [n === g ? h("b", { "aria-current": "page" }, n.name) : h("button", { type: "button", class: "ev-act", "data-back": n.key, onclick: () => go(n.key) }, n.name), n === g ? null : h("span", { class: "sep", "aria-hidden": "true" }), " "]).filter(Boolean));
  main.classList.toggle("is-leaf", isLeaf(g)); main.classList.toggle("deep", !!g.key);
  document.title = `Billing codes on most hospital price lists${g.key ? `: ${g.name}` : ""}`;
}
function pair() {
  const v = V(), both = [["code", "a"], ["against", "b"]], also = twins(), had = document.activeElement?.closest("#pair") ? document.activeElement.id : "";
  const cells = (o) => { const n = listsOf(o), some = typeof n === "number"; return [h("td", { class: "fig" }, some ? [h("b", {}, o.lost ? n : h("button", { type: "button", class: "opens", "data-pick": o.code, "aria-label": `${n} of ${MOST} price lists carry ${o.code}. Open its record`, onclick: () => pick(o.code) }, n)), ` of ${MOST}`] : n), h("td", { class: "fig" }, some ? `${D.ownersFor(n)} of ${D.owners}` : "")]; };
  const words = (o, says) => h("td", { class: "what" }, o.lost ? h("span", {}, says) : h("button", { type: "button", class: "where", "data-find": o.code, "aria-label": `Show ${o.code} among ${o.leaf.name}`, onclick: () => go(o.leaf.key) }, says.replaceAll("/", "/\u200b")));
  const rows = both.flatMap(([k, who]) => { const o = codeOf(v[k]), t = also.find((x) => x.k === k); return [h("tr", { class: `is-${who}`, "data-row": k }, h("th", { scope: "row" }, h("button", { type: "button", class: "k-word", id: k, "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `${o.code}, ${whatIs(o)}. Change code`, onclick: (e) => choose(e.currentTarget, k, who) }, o.code)), words(o, whatIs(o)), ...cells(o)), t && h("tr", { class: `is-${who} is-twin`, "data-twin": t.o.code }, h("th", { scope: "row" }, t.o.code), words(t.o, t.says), ...cells(t.o))]; }).filter(Boolean);
  $("#pair").replaceChildren(h("thead", {}, h("tr", {}, h("td", { colspan: 2 }), h("th", { scope: "col" }, "Price lists"), h("th", { scope: "col" }, "Owners, at least"))), h("tbody", {}, rows));
  const selected = [codeOf(v.code), codeOf(v.against), ...also.map(x => x.o)].filter(o => !o.lost);
  const links = selected.map(o => {
    const system = o.system;
    return link(`${system} ${o.code}`, `/discover/data?view=codes&system=${system}&code=${encodeURIComponent(o.code)}`);
  });
  $("#records").replaceChildren(links.length ? "Check each code " : "Neither code is in the comparison", ...links.flatMap((x,i) => i ? [" · ", x] : [x]),
    ". Procedure codes and inpatient stays cover different services. Check the filing date, site, reporting organization, billing unit and rate type before comparing prices.");
  if (had) document.getElementById(had)?.focus({ preventScroll: true });
}
/* The key is the count of codes on each number of lists, in the tones of the marks. A service that is pointed at shows its own. */
let drawn = null;
function histogram(of = null) {
  const g = of ?? here(), v = V(), at = `${g.key}|${v.need}|${$("#scale").clientWidth}|${pale}|${devicePixelRatio}|${!!of}|${ink0 = getComputedStyle(main).color}`; if (at === drawn) return; drawn = at;
  const cv = $("#bars"), W = $("#scale").clientWidth, H = 40, r = Math.min(3, devicePixelRatio || 1), cw = W / MOST, big = Math.max(...g.hist), top = g.hist.indexOf(big); cv.width = W * r; cv.height = H * r; cv.style.width = `${W}px`; cv.style.height = `${H}px`; const c = cv.getContext("2d"); c.setTransform(r, 0, 0, r, 0, 0); c.fillStyle = ink0;
  for (let i = 1; i <= MOST; i++) if (g.hist[i]) { const t = Math.max(1.5, g.hist[i] / big * H); c.globalAlpha = Math.min(1, shade(i, v.need, pale) * (i < v.need ? 1.35 : 1)); c.fillRect((i - 1) * cw, H - t, Math.max(1, cw - 1), t); }
  c.globalAlpha = 1; c.fillRect(0, H - .75, W, .75);
  const peak = $("#peak"); peak.textContent = `${of ? `${g.name}: ` : ""}${codes(big)} on ${top} ${top === 1 ? "list" : "lists"}`; peak.style.left = `${Math.max(0, Math.min((top - .5) * cw - peak.offsetWidth / 2, W - peak.offsetWidth))}px`;
  $("#first").classList.toggle("hid", v.need * cw < 56); $("#last").classList.toggle("hid", (MOST - v.need) * cw < 66);
}
function key() {
  const g = here(), v = V(), yes = over(g), cw = $("#scale").clientWidth / MOST; histogram();
  const need = $("#need"); need.style.width = `${cw * (MOST - 1) + 16}px`; need.value = v.need; need.setAttribute("aria-valuetext", `${v.need} of ${MOST} price lists`);
  const el = $("#more"), had = el.contains(document.activeElement); el.replaceChildren(h("p", {}, h("i", { class: "sw", "aria-hidden": "true" }), `Codes on ${v.need}`, h("br"), `or more lists`), h("button", { type: "button", class: "share", id: "k-yes", disabled: !yes, "aria-label": `${pct(yes, g.codes.length)}: ${n1(yes)} of ${codes(g.codes.length)} on ${v.need} or more lists. Open them`, onclick: () => openCodes("", "yes") }, h("b", {}, pct(yes, g.codes.length)), h("span", {}, h("u", {}, n1(yes)), ` of ${n1(g.codes.length)}`))); if (had) $("#k-yes").focus({ preventScroll: true });
}
let tick = 0; $("#need").addEventListener("input", (e) => { const need = Number(e.target.value); cancelAnimationFrame(tick); tick = requestAnimationFrame(() => state.set({ need }, { replace: true })); });

/* ---------- choosing a code ---------- */
async function learn() { if (words) return; const [said, brands] = await Promise.all([q("words"), q("brands")]); for (const r of brands) { const o = D.by.get(r.code); if (o) o.brand = r.brand; } for (const r of said) { const o = D.by.get(r.code); if (o) o.d = r.d.replace(/\s+/g, " ").trim(); } words = true; for (const o of D.C) o.w = wordsOf(o); }
function choose(word, k, who) {
  const v = V(), box = h("div", {}), other = k === "code" ? v.against : v.code, set = (c) => { closeSheet(true); state.set(c === other ? { code: v.against, against: v.code } : { [k]: c }); };
  let asked = 0; const fill = async (text) => {
    const turn = ++asked, t = text.trim().toLowerCase(), bits = t.split(/[\s,]+/).filter(Boolean); let got;
    if (!t) { const pool = here().codes, seen = new Set(); got = [D.by.get(v[k]), ...twins().map((x) => x.o)]; for (const g of here().kids.length ? here().kids : [here()]) for (const o of g.codes.slice(0, here().kids.length ? 2 : 24)) got.push(o); got = got.filter((o) => o && pool && !seen.has(o.code) && seen.add(o.code)); }
    else { const starts = D.C.filter((o) => o.code.toLowerCase().startsWith(t)); got = starts.length ? starts.sort((a, b) => (a.code < b.code ? -1 : 1)) : D.C.filter((o) => bits.every((b) => (o.w ?? "").includes(b))).sort((a, b) => b.n - a.n || (a.code < b.code ? -1 : 1)); }
    /* A number that belongs to another kind of code is told, with its count, and cannot be chosen. */
    const typed = t.replace(/(?<=\d)-(?=\d)/g, "").toUpperCase(), show = (left) => box.replaceChildren(...got.slice(0, 80).map((o) => h("button", { type: "button", class: "k-row s-pick", "data-code": o.code, "aria-pressed": String(o.code === v[k]), onclick: () => set(o.code) }, h("span", { class: "s-what" }, h("b", {}, o.code), " ", whatIs(o, true)), h("span", { class: "s-n" }, `${o.n} of ${MOST}`))), ...left.map((r) => h("div", { class: "s-out" }, h("span", {}, h("b", {}, r.code), ` ${LEFT[r.system] ?? "another kind of code"}, left out`), h("span", { class: "s-n" }, `${r.n} of ${MOST}`))), ...(got.length > 80 ? [h("p", { class: "s-none" }, `80 of ${n1(got.length)} matches`)] : []), ...(got.length || left.length ? [] : [h("p", { class: "s-none", role: "status" }, words || /^\w?\d/.test(t) ? `No match for “${text.trim()}”` : "Reading the names of codes")]));
    if (!/^[A-Z]{0,2}\d[\dA-Z]*$/.test(typed) || typed.length < 3) return show([]);
    if (got.length) show([]); const left = await q("left", { code: typed }).catch(() => []); if (turn === asked && f.input.isConnected) show(left);
  };
  const f = find({ placeholder: "Code, service or drug", "aria-label": "Find a code by number, service or drug", oninput: () => fill(f.input.value) }); fill(""); openSheet(word, h("div", { role: "dialog", "aria-label": "Billing code", class: "s-box", style: `--k-on: var(--${who})` }, f.el, box), { focus: f.input }); learn().then(() => { if (f.input.isConnected) fill(f.input.value); }).catch(fail);
}

/* ---------- lists ---------- */
function openCodes(of, which) { state.set({ of: of === V().at ? "" : of, which, list: "codes", pick: "", find: "" }); }
function pick(code) { const o = D.by.get(code), v = V(), s = scope(); state.set({ pick: code, list: "codes", ...(s.codes.includes(o) ? {} : { of: "" }), ...(v.which && (o.n >= v.need) !== (v.which === "yes") ? { which: "" } : {}), find: "" }); }
const cols = (file) => [
  { id: "code", head: "Code", value: (o) => (file ? o.code : `${o.code}  ${whatIs(o)}`), width: 300 },
  { id: "n", head: "Price lists", unit: `of ${MOST}`, value: (o) => o.n, always: true, means: `hospital price lists that carry the code, of the ${MOST} read; a code counts once for each list` },
  ...(file ? [{ id: "what", head: "What it is", value: (o) => whatIs(o, true), means: "Medicare’s descriptions of HCPCS codes and stays where available, and service categories for CPT codes" }] : []),
  { id: "groups", head: "Owners, at least", unit: `of ${D?.owners ?? 29}`, value: (o) => D.ownersFor(o.n), record: true, means: "the fewest hospital owners that could account for that many lists" },
  ...(file ? [{ id: "type", head: "Type of service", value: (o) => o.top.name }, { id: "sub", head: "Part", value: (o) => o.sub?.name ?? gap("na", "no type") }, { id: "yes", head: `On ${V().need} or more lists`, value: (o) => (o.n >= V().need ? "yes" : "no") }] : [])];
const facts = new Map(); async function learnCode(code) { if (facts.has(code)) return; facts.set(code, null); const [[r], named] = await Promise.all([q("code", { code }), q("named", { code })]); facts.set(code, { ...r, named: named.map((x) => D.lists.find((l) => l.id === x.id)?.name).filter(Boolean).sort() }); if (V().pick === code) table.set({}); if ([V().code, V().against].includes(code)) pair(); }
const record = (o) => {
  const f = facts.get(o.code); if (!f) learnCode(o.code).catch(fail); const v = V(), put = (k, who) => (v[k] === o.code ? null : h("button", { type: "button", class: `ev-act w-${who}`, "data-put": k, onclick: () => state.set({ [k]: o.code }) }, `Compare in place of ${v[k]}`));
  const left = f ? o.n - f.named.length : 0, stay = TWIN[o.code] && D.by.get(TWIN[o.code][0]);
  return { ids: [["Billing code", o.code]], facts: [...(o.d && !o.stay ? [["What it is", o.d]] : []), ...(o.stay ? [["What it is", o.d]] : []), ...(stay ? [["As a hospital stay", `${stay.code}, on ${stay.n} of ${MOST} lists`]] : []), ...(f ? [...(f.added ? [["In use since", fmt.date(f.added)]] : []), ...(f.ended ? [["Ended", fmt.date(f.ended)]] : []), ...(f.named.length ? [[isDrug(o) ? "Lists with a price for the drug, by code, successor code or package number" : `${f.named.length} of the ${o.n} lists are named here`, isDrug(o) ? `${f.named.length}: ${f.named.join("; ")}` : f.named.join("; ")], ...(left > 0 ? [["Other lists", gap("unreported", `${isDrug(o) ? "at least " : ""}${left}, names not recorded`)]] : [])] : [["Which lists", gap("unreported", "not recorded, only how many")]])] : [["Which lists", "reading"]])], links: [["Code record", `/discover/data?view=codes&system=${o.system}&code=${encodeURIComponent(o.code)}`]], more: v.code === o.code || v.against === o.code ? null : h("p", { class: "puts" }, put("code", "a"), put("against", "b")) };
};
const shut = { list: "", of: "", which: "", pick: "", find: "" };
const table = list({ name: "Codes", things: ["code", "codes"], columns: cols(), needs: 780, record, search: (o) => o.w ?? "", where: (c) => { const n = $(`.num[data-code="${c}"]`), o = D.by.get(c); if (n || !laid || !here().codes.includes(o)) return n; const y = $("#sheet").getBoundingClientRect().top, [, t, , hh] = sheet.at(o.i); return { top: y + t - 24, bottom: y + t + hh + 6 }; }, onchoose: (c) => state.set({ pick: c ?? "" }, { replace: true }), onpoint: (c) => read(c ? D.by.get(c) : null), onorder: ([a, b]) => state.set({ sort: `${a}.${b}` }, { replace: true }), onsearch: (t) => state.set({ find: t }, { replace: true }) });
const lists = list({ name: "Price lists", things: ["price list", "price lists"], needs: 780, search: (l) => l.words, sort: ["valid", "down"], columns: [
  { id: "name", head: "Price list", value: (l) => l.name, width: 240 }, { id: "valid", head: "Entries", of: "that passed", decimals: 0, value: (l) => l.valid, always: true, means: "code and code system pairs that passed the audit, including drug packages and stays. Different entries can refer to the same code" }, { id: "owner", head: "Owner", value: (l) => l.owner }, { id: "sized", head: "Lists from this owner", value: (l) => l.sized, record: true }, { id: "updated", head: "Dated", unit: "date", value: (l) => l.updated ?? gap("unreported", "no date"), record: true }],
  record: (l) => ({ ids: l.ccn ? [["Medicare number", l.ccn]] : [], facts: [["Found", l.checked, "date"], ...(l.dated_by?.startsWith("year and month") ? [["Date taken from", "the file’s web address; its name says February 2023, so the prices may be older"]] : [])], links: l.url ? [["The hospital’s price page", l.url]] : [] }) });
let mute = false; table.onopen = (is) => { if (!mute) state.set(is ? { list: "codes" } : shut, { replace: true }); }; lists.onopen = (is) => { if (!mute) state.set(is ? { ...shut, list: "lists" } : shut, { replace: true }); };
let filled = ""; function fillList() {
  const v = V(); mute = true;
  if (v.list === "codes") {
    const g = scope(), rows = v.which ? g.codes.filter((o) => (o.n >= v.need) === (v.which === "yes")) : g.codes, now = [g.key, v.which, v.which ? v.need : "", v.code, v.against].join("~"), [s, w] = v.sort.split(".");
    if (now !== filled || !table.isOpen) { filled = now; const inn = g.key ? g.name : "", side = v.which === "yes" ? `on ${v.need} or more lists` : v.which ? `on fewer than ${v.need} lists` : ""; table.set({ columns: cols(), rows, total: rows.length === D.C.length ? null : D.C.length, only: inn || side ? { says: [inn, side].filter(Boolean).join(", "), clear: () => state.set({ which: "", of: "", ...(v.which ? {} : { at: "" }) }) } : null, sort: [s, w], search: v.find }); }
    if (!table.isOpen) table.open(acts.list, { quiet: true }); table.choose(v.pick || null); if (v.pick) learnCode(v.pick).catch(fail); if (!words) learn().then(() => { filled = ""; if (V().list === "codes") fillList(); }).catch(fail);
  } else if (table.isOpen) table.close();
  if (v.list === "lists") { if (!lists.isOpen) lists.open(acts.list, { quiet: true }); } else if (lists.isOpen) lists.close();
  mute = false;
}

/* ---------- source, download ---------- */
const PRICES = "https://thevalleydesk.org/discover/data?view=prices", RBCS = "https://data.cms.gov/provider-summary-by-type-of-service/provider-service-classifications/restructured-betos-classification-system";
const undated = (n) => (n ? `; ${n} ${n === 1 ? "gives" : "give"} no date` : "");
const span = () => { const d = D.lists.filter((l) => l.updated).map((l) => l.updated).sort(); return { from: fmt.date(d[0]), to: fmt.date(d.at(-1)), none: D.lists.length - d.length }; };
const lineOf = (o, says = whatIs(o)) => (o.lost ? `${o.code} (${says})${o.left ? ` is on ${o.left.n} of ${MOST}` : ""}` : `${o.code} (${says}) is on ${o.n} of ${MOST}, from at least ${D.ownersFor(o.n)} of ${D.owners} owners`);
const source = () => {
  const v = V(), g = here(), a = codeOf(v.code), b = codeOf(v.against), d = span(), also = twins(), share = (x) => `${x.name} ${pct(over(x), x.codes.length)} (${n1(over(x))} of ${n1(x.codes.length)} codes)`, tops = [...new Set([a, ...also.map((t) => t.o), b].filter((o) => !o.lost).map((o) => o.top))], fifty = D.ownersFor(v.need);
  return {
    cite: `Of ${MOST} hospital price lists in the Philadelphia region, code ${[lineOf(a), lineOf(b), ...also.map((t) => lineOf(t.o, t.says))].join("; ")}. On ${v.need} or more lists: ${[...tops.map(share), ...(g.key && !tops.includes(g) ? [share(g)] : []), `all procedure, service and Medicare hospital-stay codes ${pct(over(D.root), D.root.codes.length)} (${n1(over(D.root))} of ${n1(D.root.codes.length)})`].join(", ")}. ${which([a, b, ...also.map((t) => t.o)])} Lists read December 2026 and dated ${d.from} to ${d.to}${d.none ? `, ${d.none} without a date` : ""}; data as of ${SNAPSHOT}. Drug package, dental, revenue and other codes are left out. The Valley Desk Data Commons, ${location.href}`,
    from: [[link("Hospital price files", PRICES), `, ${MOST} lists dated ${d.from} to ${d.to}${undated(d.none)}`], [link("Types of service", RBCS), ", Medicare, 2026 release"], "Hospital stays: Medicare’s MS-DRG titles, versions 42 to 44"],
    counted: [`A code counts once for each list that carries it. Health systems post a list for each hospital, often the same one, so ${v.need} lists can come from as few as ${fifty} ${fifty === 1 ? "owner" : "owners"}.`, "A code can appear without a usable price. Its presence alone does not tell us whether the hospital offers the service. Some lists are from psychiatric or rehabilitation hospitals and hold almost no codes.", ...(D.later.length ? [`The count leaves out ${D.later.join(" and ").replaceAll("'", "’")}, whose ${D.later.length === 1 ? "file was" : "files were"} added after it was made.`] : []), ...(D.unread ? [`${D.unread} more posted lists were not read, because their terms or their files did not allow it.`] : []), ...(also.length ? ["The desk matched the operation to its plainest hospital stay from Medicare’s titles. Stay 470 covers hips as well as knees."].map((t) => (also.some((x) => x.o.code === "470") ? t : t.split(". ")[0] + ".")) : [])],
    credit: "CPT codes belong to the American Medical Association. For CPT, we show Medicare’s service categories in place of licensed descriptions.",
  };
};
async function save() {
  await learn(); const v = V(); if (v.list === "lists") return download({ file: "hospital-price-lists", what: "Hospital price lists read for this count", shown: lists.says, dates: "Read December 2026", definitions: ["The owner is the health system or company the hospital belonged to when the list was read."], source: ["Hospital price files, The Valley Desk Data Commons", PRICES], columns: [{ id: "name", head: "Price list", value: (l) => l.name }, { id: "g", head: "Owner", value: (l) => l.owner }, { id: "valid", head: "Code entries that passed the audit", means: "Code and system pairs. More than one entry can refer to the same code.", value: (l) => l.valid }, { id: "d", head: "Dated", value: (l) => l.updated ?? gap("unreported", "no date") }, { id: "ccn", head: "Medicare number", value: (l) => l.ccn ?? gap("unreported") }, { id: "u", head: "Address", value: (l) => l.url ?? gap("unreported") }], rows: lists.rows });
  const open = table.isOpen, rows = open ? table.rows : here().codes; download({ file: `codes-on-price-lists${here().key ? `-${here().name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : ""}`, what: "Number of hospital price lists that carry each procedure, service or hospital-stay code", choices: { Service: scope().name, "Least number of lists": v.need, "Codes compared": [codeOf(v.code), codeOf(v.against)].map((o) => lineOf(o)).join("; "), ...(twins().length ? { "The same as a hospital stay": twins().map((t) => lineOf(t.o, t.says)).join("; ") } : {}) }, shown: open ? table.says : `${codes(rows.length)}, most lists first`, dates: `Lists read December 2026, dated ${span().from} to ${span().to}${undated(span().none)}`, definitions: [`${MOST} price lists from ${D.owners} hospital owners, Philadelphia region.`, which([codeOf(v.code), codeOf(v.against), ...twins().map((t) => t.o)]), "Dental, drug package, revenue, outpatient group, APR and TRICARE stay codes are left out."], source: ["Hospital price files, The Valley Desk Data Commons; types of service and hospital stays from Medicare", PRICES], columns: cols(true), rows });
}
acts = corner({ reset: () => state.reset(), source, download: () => save().catch(fail), list: [table, lists] }); main.append(acts.el);

/* ---------- putting it together ---------- */
function render(changed) {
  const quiet = changed && changed.every((c) => ["list", "sort", "find", "of", "which"].includes(c)); fillList();
  if (!quiet) { size = `${main.clientWidth}|${innerHeight}`; draw({ only: changed?.length === 1 ? changed[0] : "" }); } acts.changed(!state.isDefault());
}
try {
  await Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 16px "IBM Plex Sans"`))); D = await load(); for (const o of D.C) o.id = o.code; sheet = ink($("#ink"), D.C); look();
  $("#scope").append(h("span", { class: "stay" }, h("button", { type: "button", class: "ev-act", id: "all-lists", onclick: () => state.set({ ...shut, list: "lists" }) }, `${D.lists.length} price lists`)), ` from ${D.owners} hospital owners, Philadelphia region, read December 2026`); lists.set({ rows: D.lists });
  if (Object.values(state.value).length) mend(state, (v) => { const asked = (c, or) => (/^[A-Z0-9]{3,11}$/i.test(c) ? c.toUpperCase() : or), a = asked(v.code, HEAD_CT); let b = asked(v.against, KNEE); if (a === b) b = a === KNEE ? HEAD_CT : KNEE; return { code: a, against: b, need: Math.max(1, Math.min(MOST, Math.round(v.need))), at: D.at.has(v.at) ? v.at : "", of: D.at.has(v.of) ? v.of : "", which: ["yes", "no"].includes(v.which) ? v.which : "", list: ["codes", "lists"].includes(v.list) ? v.list : "", pick: D.by.has(v.pick) ? v.pick : "", sort: /^(code|n|groups)\.(up|down)$/.test(v.sort) ? v.sort : "n.down" }; });
  if ([V().code, V().against].some((c) => /[A-Z]/.test(c[0]))) await learn();
  D.priced = new Map((await q("priced")).map((r) => [r.code, r]));
  state.subscribe((_, changed) => render(changed)); render(null);
  let wait; const again = () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { const now = `${main.clientWidth}|${innerHeight}`; if (now === size) return; const phoneScroll = main.classList.contains("phone") && now.split("|")[0] === size.split("|")[0]; size = now; if (!phoneScroll) draw({ jump: true }); }); }; addEventListener("resize", again);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { look(); draw({ jump: true }); }); new MutationObserver(() => { look(); draw({ jump: true }); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  ready();
} catch (e) { fail(e); }
