import { graphicPath } from "../shared/edition.js";
import { createState, h, s, fmt, announce, ready, fail, embedded } from "../shared/page.js";
import { corner, openSheet, closeSheet, find as typing, link, links, mend } from "../shared/corner.js";
import { list as listOf, download } from "../shared/evidence.js";
import { search } from "../shared/names.js";
import { load, byPlace, full, brief, here, monthOf, mon } from "./data.js";
import { region, one } from "./roads.js";

const $ = (x) => document.querySelector(x), page = $("#page"), stage = $("#stage");
const state = createState({ who: "all", institution: "temple-university", person: "", list: false }), V = () => state.value, EVERY = "all", whole = () => V().institution === EVERY;
const WHO = [["all", "NIH grant transitions", "All grant transitions"], ["grant", "NIH grant transfers", "Grant transfers"], ["lab", "K99 to R00 transitions", "K99 to R00 transitions"]];
let D, places, some, table, acts, drawn = "";
const num = (n) => n.toLocaleString("en-US"), RUN = "September 2021 to December 2026";
const pick = (w) => D.moves.filter((m) => w === "all" || m.lab === (w === "lab")), byId = (id) => D.moves.find((m) => m.id === id);

/* ---------- marks ---------- */
const pic = (d, extra) => { const e = s("svg", { width: 44, height: 26, viewBox: "0 0 44 26", class: "roads pic", "aria-hidden": "true" }); e.append(...d.map(([c, ...p]) => s("path", { class: c, d: p.join("") })), ...(extra ?? [])); return e; }, spots = (l) => l.map(([c, x, y]) => s("circle", { class: `spot ${c}`, cx: x, cy: y, r: 1.9 }));
const PICS = { one: () => pic([["road", "M22 1V25"], ["thin in", "M6 7H20M10 14H20"], ["thin out", "M24 11H38M24 19H33"]], spots([["in", 6, 7], ["in", 10, 14], ["out", 38, 11], ["out", 33, 19]])),
  all: () => pic([["name", "M17 5H27M17 13H27M17 21H27"]], spots([...[13, 8, 3].map((x) => ["in", x, 5]), ...[31, 36, 41].map((x) => ["out", x, 5]), ...[13, 8].map((x) => ["in", x, 13]), ["out", 31, 13], ["in", 13, 21], ...[31, 36].map((x) => ["out", x, 21])])) };
const dot = (open) => s("svg", { width: 14, height: 14, viewBox: "0 0 14 14", class: "roads", "aria-hidden": "true" }, s("circle", { class: `keydot${open ? " open" : ""}`, cx: 7, cy: 7, r: 5 }));

/* ---------- head ---------- */
const word = (id, text, onclick) => h("button", { type: "button", class: "k-word", id, "aria-expanded": "false", "aria-haspopup": "true", onclick }, text);
function chooseWho() {
  openSheet($("#who"), h("div", { id: "whos", role: "group", "aria-label": "Who" }, WHO.map(([id, , t]) => h("button", { type: "button", class: "k-row", "data-who": id, "aria-pressed": String(id === V().who), onclick: () => { closeSheet(true); state.set({ who: id, person: "" }); } }, h("span", { class: "grow" }, t), h("span", {}, num(pick(id).length))))));
}
function chooseWhere() {
  const f = typing({ placeholder: "Find an institution", "aria-label": "Find an institution" }), box = h("div", { role: "group", "aria-label": "Institutions" }), known = byPlace(D.moves).map((p) => places.find((x) => x.id === p.id) ?? { id: p.id, in: [], out: [] });
  const go = (id) => { closeSheet(true); if (id !== EVERY) last = id; state.set({ institution: id, person: "" }); }, row = (p) => h("button", { type: "button", class: "k-row where", "data-inst": p.id, "aria-pressed": String(V().institution === p.id), onclick: () => go(p.id) }, h("span", { class: "grow" }, full(p.id)), h("span", { class: "in" }, `${p.in.length} arrived`), h("span", { class: "out" }, `${p.out.length} left`));
  const fill = () => { const t = f.input.value.trim(), low = t.toLowerCase(), hits = !t ? known : [...new Set([...search(t, known.map((p) => p.id)).map((x) => x.id ?? x), ...known.filter((p) => full(p.id).toLowerCase().includes(low)).map((p) => p.id)])].map((id) => known.find((p) => p.id === id)).filter(Boolean);
    box.replaceChildren(...(t ? [] : [h("button", { type: "button", class: "k-row where", "data-inst": EVERY, "aria-pressed": String(whole()), onclick: () => go(EVERY) }, h("span", { class: "grow" }, "Every institution"))]), ...hits.map(row), ...(hits.length ? [] : [h("p", { class: "none" }, "No institution with that name")])); };
  f.input.addEventListener("input", fill); fill(); openSheet($("#where"), h("div", { id: "wheres", role: "dialog", "aria-label": "Choose an institution" }, f.el, box), { focus: matchMedia("(pointer: fine)").matches ? f.input : undefined });
}
let last = "temple-university"; // the institution to go back to from the view of all
/** The people who moved between two institutions here, by name: the drawing has each of them twice. */
function neighbors() {
  const l = some.filter((m) => m.kind === "within").sort((a, b) => b.date.localeCompare(a.date));
  openSheet($("#within"), h("div", { id: "neighbors", role: "group", "aria-label": "Moved within the region" }, l.map((m) => h("button", { type: "button", class: "k-row", "data-pair": m.id, onpointerenter: () => light(m.id), onpointerleave: () => light(V().person || null), onclick: () => { closeSheet(true); state.set({ person: m.id }); } }, h("b", {}, m.brief), h("span", { class: "pair" }, `${brief(m.from)} to ${brief(m.to)}`), h("span", { class: "m" }, `${mon(m.date)} ${m.date.slice(0, 4)}`)))));
}
function head() {
  const v = V(), w = WHO.find((x) => x[0] === v.who), p = places.find((x) => x.id === v.institution), n = (k) => some.filter((m) => m.kind === k).length;
  $("#title").replaceChildren(h("span", {}, word("who", w[1], chooseWho)), h("span", { class: "place-line" }, word("where", whole() ? "Every institution" : full(v.institution), chooseWhere)));
  $("#scope").textContent = `${RUN} · ${whole() ? "Nine counties around Philadelphia" : "Read each column separately by month"}. Award records alone cannot establish a job change or lab opening.`;
  const fig = (way, k, t) => h("p", { class: `fig ${way}`, "data-fig": way }, h("b", {}, num(k)), ` ${t}`), within = n("within");
  $("#figures").replaceChildren(...(whole() ? [fig("in", n("in"), "came from elsewhere"), h("p", { class: "fig within", "data-fig": "within" }, within ? h("button", { type: "button", class: "k-word", id: "within", "aria-haspopup": "true", "aria-expanded": "false", onclick: neighbors }, h("b", {}, num(within)), " moved within the region") : [h("b", {}, "0"), " moved within the region"]), fig("out", n("out"), "left the region")]
    : [fig("in", p?.in.length ?? 0, "incoming"), fig("out", p?.out.length ?? 0, "outgoing")]));
  $("#keys").replaceChildren(...(v.who === "all" ? [h("span", {}, dot(), "Grant transfer"), h("span", {}, dot(true), "K99 to R00 transition")] : []));
  $("#views").replaceChildren(...[["one", "One institution"], ["all", "Every institution"]].map(([id, t]) => { const on = (id === "all") === whole(); return h("button", { type: "button", "data-view": id, "aria-pressed": String(on), onclick: () => { if (!on) state.set({ institution: id === "all" ? EVERY : last, person: "" }); $(`#views [data-view="${id}"]`)?.focus({ preventScroll: true, focusVisible: false }); } }, PICS[id](), h("span", {}, t)); }));
  document.title = `${w[1]}, ${whole() ? "every institution" : full(v.institution)}`;
}

/* ---------- a person ---------- */
const grantLink = (g, prior = false) => `https://reporter.nih.gov/project-details/${prior ? g.pappl : g.appl}`;
function card(m) {
  const el = h("div", { id: "card", role: "dialog", "aria-label": m.name }), way = (id, c) => h("dd", { class: c }, full(id));
  el.append(h("h2", {}, m.name), h("p", { class: "when" }, monthOf(m.date)));
  el.append(h("dl", {}, h("dt", {}, "From"), way(m.from, "out"), h("dt", {}, "To"), way(m.to, "in")), h("p", { class: "how" }, m.lab ? "K99 to R00 transition" : m.grants.length > 1 ? `${m.grants.length} grant transfers` : "Grant transfer"),
    ...m.grants.map((g) => h("p", { class: "grant" }, link(g.title, grantLink(g)), " · ", link(`Earlier award ${g.pcore}`, grantLink(g, true)), h("span", {}, `NIH ${g.core}${g.paid?.usd ? `, ${fmt.usd(g.paid.usd)} in fiscal ${g.paid.fy}` : ""}`))));
  const others = D.moves.filter((x) => x.id !== m.id && x.id.split("-")[0] === m.id.split("-")[0]); if (others.length) el.append(h("p", { class: "also" }, ...others.map((x) => h("span", {}, `Also ${monthOf(x.date)}: ${full(x.from)} to ${full(x.to)}`))));
  const go = [m.from, m.to].filter((id) => here(id) && id !== V().institution); if (go.length) el.append(h("p", { class: "go" }, ...go.map((id) => h("button", { type: "button", "data-go": id, onclick: () => { closeSheet(); state.set({ institution: id, person: "" }); } }, `All at ${brief(id)}`))));
  return el;
}
let opened = "";
function person() {
  const id = V().person; if (id === opened) return; if (opened) { opened = ""; closeSheet(); } light(id || null); if (!id || table?.isOpen) return;
  const m = byId(id), by = stage.querySelector(`button[data-move="${id}"]`) ?? stage.querySelector(`[data-move="${id}"]`); if (!m || !by) return;
  const r = by.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight - 60) scrollBy({ top: r.top - innerHeight * .35, behavior: "instant" });
  opened = id; openSheet(by, card(m), { dock: true, onclose: () => { if (opened !== id) return; opened = ""; if (V().person === id) state.set({ person: "" }, { replace: true }); } });
}
function light(id) { stage.classList.toggle("has-on", !!id); for (const n of stage.querySelectorAll(".is-on")) n.classList.remove("is-on"); if (id) for (const n of stage.querySelectorAll(`[data-move="${id}"], [data-of="${id}"]`)) n.classList.add("is-on"); }
const press = (id) => { if (table?.isOpen) { table.choose(id); state.set({ person: id }); return; } state.set({ person: V().person === id ? "" : id }); };

/* ---------- pointing ---------- */
const tag = h("p", { id: "tag", hidden: true, "aria-hidden": "true" });
stage.addEventListener("pointermove", (e) => { const g = e.pointerType === "touch" ? null : e.target.closest?.("svg [data-move]"); if (!g) { tag.hidden = true; if (!V().person) light(null); return; } const m = byId(g.dataset.move);
  if (tag.dataset.id !== m.id || tag.hidden) { tag.dataset.id = m.id; tag.replaceChildren(h("b", {}, m.brief), h("span", {}, `${brief(m.from)} to ${brief(m.to)}, ${monthOf(m.date)}`)); tag.hidden = false; if (!V().person) light(m.id); }
  const b = stage.getBoundingClientRect(), w = tag.offsetWidth; tag.style.left = `${Math.max(0, Math.min(b.width - w, e.clientX - b.left + 14))}px`; tag.style.top = `${e.clientY - b.top - tag.offsetHeight - 12}px`; });
stage.addEventListener("pointerleave", () => { tag.hidden = true; if (!V().person) light(null); });
stage.addEventListener("click", (e) => { const g = e.target.closest?.("[data-move]"); if (g) { tag.hidden = true; if (page.classList.contains("phone") && !g.matches("button")) return; press(g.dataset.move); } });

/* ---------- drawing ---------- */
function draw() {
  const W0 = page.clientWidth, phone = W0 < 700, v = V(); page.classList.toggle("phone", phone); page.classList.toggle("tight", !phone && W0 < 1100); page.classList.toggle("low", !phone && innerHeight < 740); page.classList.toggle("single", !whole());
  head(); const W = stage.clientWidth, H = Math.max(440, innerHeight - stage.getBoundingClientRect().top - scrollY - 66); let kids;
  if (!whole()) { const p = places.find((x) => x.id === v.institution); kids = p ? one(p, W, { phone, order: (m, way, y, tall) => { const o = way === "in" ? m.from : m.to; return h("button", { type: "button", class: `named ${way}${!phone && m.brief.length + (W < 1000 ? brief(o) : full(o)).length > (W / 2 - 130) / 8.6 ? " tightly" : ""}`, "data-move": m.id, "data-key": `named-${way}-${m.id}`, "aria-label": `${m.brief}, ${way === "in" ? "from" : "to"} ${full(o)}, ${monthOf(m.date)}`, style: { top: `${y}px`, height: `${tall}px` } }, h("b", {}, m.brief), h("span", { class: "o" }, W < 1000 ? brief(o) : full(o)), h("span", { class: "m" }, mon(m.date))); } }) : [h("p", { class: "nobody" }, "Nobody here moved this way")]; }
  else kids = region(places, W, H, { phone, onplace: (id) => { last = id; state.set({ institution: id, person: "" }); scrollTo({ top: 0, behavior: "instant" }); announce(`${full(id)} opened`); $("#where").focus({ preventScroll: true, focusVisible: false }); } });
  stage.replaceChildren(...kids, tag); tag.hidden = true; light(v.person || null); drawn = `${W0}|${innerHeight}`;
}

/* ---------- list, source, download ---------- */
const columns = [
  { id: "name", head: "Name", value: (r) => r.name }, { id: "move", head: "From and to", value: (r) => `${brief(r.from)} to ${brief(r.to)}`, width: 230, record: false }, { id: "from", head: "From", value: (r) => full(r.from), record: true }, { id: "to", head: "To", value: (r) => full(r.to), record: true },
  { id: "date", head: "Month", value: (r) => r.date, show: (x, r) => `${mon(r.date)} ${r.date.slice(0, 4)}`, order: ["earliest first", "latest first"] },
  { id: "how", head: "How", value: (r) => (r.lab ? "K99 to R00" : "Grant transfer") },
];
const shownRows = () => { if (whole()) return some; const p = places.find((x) => x.id === V().institution); return p ? [...new Set([...p.in, ...p.out])] : []; };
const nameSource = "NIH RePORTER, awards of fiscal 2022 to 2026";
const source = () => {
  const v = V(), n = (k) => some.filter((m) => m.kind === k).length, p = places.find((x) => x.id === v.institution);
  return { cite: `${WHO.find(x => x[0] === v.who)[2]} recorded in NIH RePORTER, ${RUN}. ${!whole() ? `${full(v.institution)} was the new recipient in ${num(p?.in.length ?? 0)} transitions and the earlier recipient in ${num(p?.out.length ?? 0)}.` : `${n("in")} entered the nine counties around Philadelphia, ${n("out")} left and ${n("within")} changed institutions within the region.`} These counts describe awards grouped by investigator and transition, without confirming employment.`,
    from: [links([["RePORTER project records, read December 24, 2026", "https://reporter.nih.gov/", "National Institutes of Health"]])],
    counted: ["A transition follows the same grant, or the same person’s K99 and R00, at one institution and then at another, under the same lead researcher’s NIH number. The month is when the grant started at the new place.", "A researcher can have multiple transitions. Records can arrive months later, so late 2026 is incomplete.", "Left out: grants that changed lead researcher, grants that moved in a merger (Salus into Drexel, University of the Sciences into Saint Joseph’s), and one that left and came back within a year.", "Rowan includes its School of Osteopathic Medicine. Saint Joseph’s includes the former University of the Sciences. Two 2022 arrivals, at the University of Pennsylvania and Coriell, have no earlier institution on record and are not shown."],
    marks: [{ mark: dot(), text: "Grant transfer" }, { mark: dot(true), text: "K99 training award followed by an R00" }], credit: "Use of these data does not imply endorsement by the National Institutes of Health." };
};
const save = () => { const v = V(); download({ file: `moves-${whole() ? "every-institution" : v.institution}`, what: "NIH grant transitions", rows: table.rows, shown: table.says, choices: { Who: WHO.find((x) => x[0] === v.who)[2], Institution: whole() ? "every institution" : full(v.institution) }, dates: RUN, snapshot: "December 24, 2026", definitions: source().counted, source: [nameSource, "https://reporter.nih.gov/"],
  columns: [...columns, { id: "grants", head: "Grants", value: (r) => r.grants.map((g) => `${g.core} ${g.title}`).join("; ") }, { id: "prior", head: "Earlier records", value: r => r.grants.map(g => grantLink(g, true)).join("; ") }, { id: "link", head: "Later records", value: r => r.grants.map(g => grantLink(g)).join("; ") }] }); };

/* ---------- together ---------- */
function render(changed) {
  if (changed?.length === 1 && changed[0] === "list") return;
  const v = V(), only = changed && changed.every((c) => c === "person" || c === "list");
  if (!only) { some = pick(v.who); places = byPlace(some); if (opened) { opened = ""; closeSheet(); } draw(); table.set({ rows: shownRows(), chosen: v.person || null, columns }); if (changed) announce(`${$("#title").textContent}: ${$("#figures").textContent}`); }
  if (!changed && v.list !== table.isOpen) v.list ? table.open(acts.list, { quiet: true }) : table.close();
  table.choose(v.person || null); person(); acts.changed(!state.isDefault());
}
if (new URLSearchParams(location.search).get("who") === "leaders") { location.replace(graphicPath("hospital-leaders")); await new Promise(() => {}); } // an old address: the five hospital leaders are beside the hospitals now
try {
  await Promise.all(["400 13px", "600 13px", "600 16px", "600 38px"].map((f) => document.fonts.load(`${f} "IBM Plex Sans"`)));
  D = await load(); some = pick("all"); places = byPlace(some);
  if (!whole()) last = V().institution; const spots = new Set(byPlace(D.moves).map((p) => p.id));
  mend(state, (v) => { const who = WHO.some((x) => x[0] === v.who) ? v.who : "all", institution = v.institution === EVERY || spots.has(v.institution) ? v.institution : "temple-university", m = byId(v.person); return { who, institution, person: m && pick(who).includes(m) && (institution === EVERY || [m.from, m.to].includes(institution)) ? v.person : "" }; });
  table = listOf({ name: "Award transitions", things: ["transition", "transitions"], columns, sort: ["date", "down"], needs: 720, width: 600, search: (r) => r.grants.map((g) => `${g.core} ${g.pcore} ${g.appl} ${g.pappl} ${g.title}`).join(" "),
    record: (r) => ({ ids: r.grants.map((g) => ["NIH grant", g.core]), facts: r.grants.map((g, i) => [r.grants.length > 1 ? `Grant ${i + 1}` : "Grant", g.title]), links: r.grants.flatMap(g => [[`Earlier NIH record ${g.pcore}`, grantLink(g, true)], [`Later NIH record ${g.core}`, grantLink(g)]]) }),
    where: (id) => stage.querySelector(`[data-move="${id}"]`), onchoose: (id) => state.set({ person: id ?? "" }), onpoint: (id) => light(id ?? (V().person || null)) });
  acts = corner({ reset: () => { state.reset(); scrollTo({ top: 0, behavior: "instant" }); announce("Reset"); }, source, download: save, list: table, held: true }); page.append(acts.el);
  table.onopen = (is) => { if (is !== V().list) state.set({ list: is }, { replace: true }); if (is && opened) { const id = opened; opened = ""; closeSheet(); state.set({ person: id }, { replace: true }); } };
  render(null); state.subscribe((_, c) => render(c));
  let wait; const again = () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { const [w, t] = drawn.split("|"); if (+w === page.clientWidth && (+t === innerHeight || page.clientWidth < 700)) return; draw(); }); };
  new ResizeObserver(again).observe(page); addEventListener("resize", again); ready();
} catch (e) { fail(e); }
