// Hospital leaders who moved between health systems: each system a line through the months, each person a way from one to another.
import { q, createState, h, s, announce, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, link, links, mend } from "../shared/corner.js";
import { list as listOf, download } from "../shared/evidence.js";
import { show } from "../shared/names.js";

const $ = (x) => document.querySelector(x), page = $("#page"), stage = $("#stage"), state = createState({ person: "", list: false }), V = () => state.value;
const full = (id) => show(id).replaceAll("'", "’"), LEAD = [2022, 2025], at = (iso) => +iso.slice(0, 4) + (+iso.slice(5, 7) - 1) / 12;
const r1 = (v) => Math.round(v * 10) / 10; let D, table, acts, opened = "", drawn = 0;

/* ---------- drawing ---------- */
let grads = 0;
const says = (m) => `${m.brief}, ${full(m.from)} to ${full(m.to)}`;
const mark = (m, cls, ...kids) => s("g", { class: `move ${cls}${m.lab ? " lab" : ""}`, role: "button", tabindex: "-1", "data-move": m.id, "data-key": m.id, "aria-label": says(m) }, ...kids);
/** From one road here to another: rust where the person leaves, blue where the person arrives. */
function crossing(m, x, y0, y1, bend, wide) {
  const id = `g${++grads}`, w = y1 > y0 ? 1 : -1, c = Math.min(bend, 7), d = wide > 3 ? `M${r1(x - bend)} ${y0}C${r1(x + bend * .3)} ${y0} ${r1(x - bend * .3)} ${y1} ${r1(x + bend)} ${y1}` : `M${r1(x - bend)} ${y0}H${r1(x - c)}Q${r1(x)} ${y0} ${r1(x)} ${r1(y0 + w * 7)}V${r1(y1 - w * 7)}Q${r1(x)} ${y1} ${r1(x + c)} ${y1}H${r1(x + bend)}`;
  return mark(m, "within", s("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: y0, y2: y1 }, s("stop", { offset: ".2", class: "from" }), s("stop", { offset: ".8", class: "to" })),
    s("path", { class: "halo", d }), s("path", { class: "strand", d, stroke: `url(#${id})`, style: `stroke-width:${wide}px` }), s("path", { class: "hit", d }), s("circle", { class: "end", cx: r1(x + bend), cy: y1, r: wide > 3 ? 6 : 3.6 }));
}
const years = ([a, b], X, top, foot, phone) => { const g = s("g", { class: "years", "aria-hidden": "true" }); for (let y = Math.floor(a); y <= b; y++) { if (y < b) g.append(s("text", { x: r1((X(Math.max(a, y)) + X(y + 1)) / 2), y: top, "text-anchor": "middle" }, phone ? `’${String(y).slice(2)}` : String(y))); if (y >= a) g.append(s("line", { x1: r1(X(y)), x2: r1(X(y)), y1: top + 10, y2: foot })); } return g; };

/** On a phone a system's name stands on its line, except where someone's path would run through it. */
const PHONE = { "temple-health": (y) => ({ top: `${y + 3}px` }), "trinity-health-mid-atlantic": (y) => ({ top: `${y - 45}px`, width: "116px", "line-height": "20px" }) };
/** Hospital leaders: few enough that each has a name and both roles on the drawing. */
function leaders(moves, W, H, { phone }) {
  const order = ["inspira-health", "temple-health", "tower-health", "trinity-health-mid-atlantic", "jefferson-health", "virtua-health", "penn-medicine"], names = phone ? 0 : W < 1000 ? 190 : 250;
  const x0 = names + 12, x1 = W - 12, X = (t) => x0 + (t - LEAD[0]) / (LEAD[1] - LEAD[0]) * (x1 - x0), lane = phone ? 104 : Math.max(80, Math.min(112, (H - 60) / 6)), Yof = (id) => 52 + (phone ? 14 : 0) + order.indexOf(id) * lane, foot = Yof("penn-medicine") + 16;
  const svg = s("svg", { id: "roads", class: "roads few", width: W, height: foot + 6, viewBox: `0 0 ${W} ${foot + 6}` }), box = h("div", { id: "said" });
  svg.append(years(LEAD, X, 14, foot, false));
  for (const id of order) { svg.append(s("path", { class: "road", d: `M${x0} ${Yof(id)}H${x1}` })); box.append(h("p", { class: "system", style: phone ? { left: "12px", ...PHONE[id]?.(Yof(id)) ?? { top: `${Yof(id) - 30}px` } } : { left: "0", top: `${Yof(id) - 13}px` } }, full(id))); }
  const roles = { "Chief medical officer": "CMO", "Chief nursing officer": "CNO", "Chief quality and safety officer": "Quality & safety chief", "President and chief executive": "President & CEO", "Chief operating officer": "COO" };
  for (const m of moves) {
    const x = X(at(m.date) + 1 / 24), a = Yof(m.from), b = Yof(m.to), up = b < a, right = x1 - x > (phone ? 150 : 400), top = Math.min(a, b);
    svg.append(crossing(m, x, a, b, phone ? 16 : 26, 4));
    const was = h("span", {}, `${m.was}, ${m.fromPlace}`), now = h("span", {}, `${m.now}, ${m.toPlace}`), name = h("b", {}, phone ? m.brief : `${m.brief} · ${m.when}`), gap = phone ? 22 : 34;
    box.append(h("button", { type: "button", class: `leader${right ? "" : " before"}`, "data-move": m.id, "data-key": `said-${m.id}`, "aria-label": `${m.brief}, ${m.when}: ${m.was}, ${m.fromPlace}, to ${m.now}, ${m.toPlace}`, style: { top: `${top + 5}px`, height: `${lane - 10 - (phone ? 26 : 0)}px`, ...(right ? { left: `${x + gap}px` } : { right: `${W - x + gap}px` }) } }, ...(phone ? [name, h("span", {}, m.when), h("span", { class: "move-role" }, m.was === m.now ? m.was : `${roles[m.was] ?? m.was} → ${roles[m.now] ?? m.now}`)] : up ? [now, name, was] : [was, name, now])));
  }
  return [svg, box];
}

function draw() {
  const W0 = page.clientWidth, phone = W0 < 700; page.classList.toggle("phone", phone); page.classList.toggle("tight", !phone && W0 < 1100); page.classList.toggle("low", !phone && innerHeight < 740);
  stage.replaceChildren(...leaders(D, stage.clientWidth, Math.max(440, innerHeight - stage.getBoundingClientRect().top - scrollY - 66), { phone })); light(V().person || null); drawn = W0;
}

/* ---------- a person ---------- */
const byId = (id) => D.find((m) => m.id === id);
function card(m) {
  return h("div", { id: "mover", role: "dialog", "aria-label": m.name }, h("h2", {}, m.name), h("p", { class: "when" }, m.when), h("dl", {}, h("dt", {}, "From"), h("dd", {}, h("b", { class: "out" }, full(m.from)), `${m.was}, ${m.fromPlace}`), h("dt", {}, "To"), h("dd", {}, h("b", { class: "in" }, full(m.to)), `${m.now}, ${m.toPlace}`)),
    h("p", {}, "Roles and timing from ", link(m.news[0], m.news[1]), "."),
    h("p", {}, "Names matched on tax returns. Titles as filed"),
    ...[m.a, m.b].map(r => h("p", {}, h("b", {}, r.title), " · ", link(`${r.filer}, ${r.year} · ${r.ret}`, r.url))));
}
function light(id) { stage.classList.toggle("has-on", !!id); for (const n of stage.querySelectorAll(".is-on")) n.classList.remove("is-on"); if (id) for (const n of stage.querySelectorAll(`[data-move="${id}"]`)) n.classList.add("is-on"); }
function person() {
  const id = V().person; if (id === opened) return; if (opened) { opened = ""; closeSheet(); } light(id || null); if (!id || table.isOpen) return;
  opened = id; openSheet(stage.querySelector(`button[data-move="${id}"]`), card(byId(id)), { dock: true, onclose: () => { if (opened !== id) return; opened = ""; if (V().person === id) state.set({ person: "" }, { replace: true }); } });
}
for (const t of ["pointerover", "pointerout"]) stage.addEventListener(t, (e) => { const g = e.pointerType !== "touch" && t === "pointerover" && e.target.closest?.("[data-move]"); if (!V().person) light(g ? g.dataset.move : null); });
stage.addEventListener("click", (e) => { const id = e.target.closest?.("[data-move]")?.dataset.move; if (!id) return; if (table.isOpen) table.choose(id); state.set({ person: V().person === id && !table.isOpen ? "" : id }); });

/* ---------- list, source, download ---------- */
const columns = [{ id: "name", head: "Name", value: (r) => r.name }, { id: "from", head: "From", value: (r) => r.fromPlace }, { id: "to", head: "To", value: (r) => r.toPlace }, { id: "date", head: "Month", value: (r) => r.date, show: (x, r) => r.when, order: ["earliest first", "latest first"] }, { id: "how", head: "Role", value: (r) => `${r.was} to ${r.now.toLowerCase()}`, record: true }];
const counted = ["Public announcements establish the roles and timing shown here. The names also appear on the two organizations’ tax returns, which can list different titles, including board seats.", "A name match alone does not establish a job change. These five announcements are a selection of moves in the region.", "Christopher Cullom’s month is the last one in the old role."];
const source = () => ({ cite: "Five hospital leaders moved between health systems around Philadelphia from August 2022 to April 2024, according to public announcements. Their names appear on hospital tax returns.", from: [links([["Form 990, Part VII, tax years ending 2019 to 2025", "https://www.irs.gov/charities-non-profits/form-990-series-downloads", "Internal Revenue Service"]]), links(D.map((m) => [m.brief, m.news[1], m.news[0]]))], counted });
const save = () => download({ file: "hospital-leaders-who-moved", what: "Hospital leaders who moved between health systems", rows: table.rows, shown: table.says, choices: {}, dates: "August 2022 to April 2024", snapshot: "December 24, 2026", definitions: counted, source: ["Internal Revenue Service, Form 990, and public announcements", "https://www.irs.gov/charities-non-profits/form-990-series-downloads"], columns: [...columns, ...["a", "b"].flatMap((key, i) => [
    { id: key + "id", head: `${i ? "To" : "From"} return ID`, value: r => r[key].ret },
    { id: key + "title", head: `${i ? "To" : "From"} title as filed`, value: r => r[key].title }
  ]), { id: "link", head: "Announcement", value: (r) => r.news[1] }] });

try {
  await Promise.all(["400 13px", "600 16px", "600 38px"].map((f) => document.fonts.load(`${f} "IBM Plex Sans"`)));
  D = (await q("leaders")).map(row => ({ ...row, kind: "within" }));
  mend(state, (v) => ({ person: byId(v.person) ? v.person : "" }));
  table = listOf({ name: "Moves", things: ["move", "moves"], columns, sort: ["date", "down"], needs: 720, width: 600, search: (r) => `${r.was} ${r.now}`, record: (r) => ({ ids: [["Return", r.a.ret], ["Return", r.b.ret]], facts: [["Announced move from", `${r.was}, ${r.fromPlace}`], ["Announced move to", `${r.now}, ${r.toPlace}`], [r.a.filer, r.a.title], [r.b.filer, r.b.title]], links: [[r.news[0], r.news[1]]] }), where: (id) => stage.querySelector(`[data-move="${id}"]`), onchoose: (id) => state.set({ person: id ?? "" }), onpoint: (id) => light(id ?? (V().person || null)) });
  acts = corner({ reset: () => { state.reset(); announce("Reset"); }, source, download: save, list: table, held: true }); page.append(acts.el); table.set({ rows: D, chosen: V().person || null, columns });
  table.onopen = (is) => { if (is !== V().list) state.set({ list: is }, { replace: true }); if (is && opened) { const id = opened; opened = ""; closeSheet(); state.set({ person: id }, { replace: true }); } };
  draw(); if (V().list) table.open(acts.list, { quiet: true }); const render = (c) => { if (c?.length === 1 && c[0] === "list") return; table.choose(V().person || null); person(); acts.changed(!state.isDefault()); }; render(); state.subscribe((_, c) => render(c));
  let wait; new ResizeObserver(() => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { if (drawn !== page.clientWidth) draw(); }); }).observe(page); ready();
} catch (e) { fail(e); }
