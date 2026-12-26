import { createState, h, s, fmt, ready, fail } from "../shared/page.js";
import { corner, openSheet, closeSheet, find, link, mend } from "../shared/corner.js";
import { list, gap, download, SNAPSHOT } from "../shared/evidence.js";
import { load, arrange, lower, SKIN } from "./data.js";
import { createBench } from "./vials.js";

const A = "lung_cancer", B = "breast_cancer", $ = (q) => document.querySelector(q), main = $("#app");
const state = createState({ condition: A, against: B, list: "", only: "", drug: "", sort: "usd.down", order: "all.down", find: "" }), V = () => state.value;
/* One rounding rule everywhere: billions to one place, millions whole. */
const money = (v, long) => (v === 0 ? "$0" : v >= 999.5e6 ? `$${fmt.n(v / 1e9, 1)}${long ? "\u00a0billion" : "B"}` : `$${fmt.n(v / 1e6)}${long ? "\u00a0million" : "M"}`);
const drugsOf = (n) => `${n} drug${n === 1 ? "" : "s"}`, day = (t) => (t ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : null);
let D, a, b, view, bench, acts, drugs, conds, size = "";

/* the drugs of one side whose labels name other conditions too, but not the condition across from it */
const part = (zone, sole) => view.rows.filter((r) => r.zone === zone && r.d.labeled && !r[sole]).map((r) => r.d);

/* ---------- the two sides: a condition, its dollars, and how much of it is on labels that name nothing else ---------- */
const act = (id, text, only, label) => h("button", { type: "button", class: "ev-act fig", id, "aria-label": label, onclick: () => { state.set({ list: "drugs", only: V().only === only && V().list === "drugs" ? "" : only, drug: "" }); } }, text);
function side(el, i, r) {
  const other = r === "a" ? b : a, rest = r === "a" ? part(0, "sa") : part(2, "sb"), more = rest.reduce((t, d) => t + d.usd, 0);
  const skin = i.id === SKIN, word = el.querySelector(".k-word") ?? h("button", { type: "button", class: "k-word", id: r === "a" ? "condition" : "against", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => choose(e.currentTarget, r) });
  word.textContent = lower(i.name); word.setAttribute("aria-label", `${i.name}. Change condition`);
  const held = document.activeElement === word;
  el.replaceChildren(
    h("p", { class: "s1" }, act(`${r}-all`, money(i.all, true), r, `${money(i.all, true)}: open the ${drugsOf(i.has.length)}`), h("span", {}, skin ? " on " : " on drugs labeled for "), word),
    h("p", { class: "s2" }, h("i", { class: `sw ${skin ? "none" : "full"}`, "aria-hidden": "true" }), skin ? h("span", {}, "no drug label") : [i.alone.length ? act(`${r}-only`, money(i.only, true), `${r}-only`, `${money(i.only, true)}: open the ${drugsOf(i.alone.length)} labeled for nothing else`) : h("b", { id: `${r}-only` }, "$0"), h("span", {}, " labeled for nothing else")]),
    ...(more ? [h("p", { class: "s2" }, h("i", { class: "sw part", "aria-hidden": "true" }), act(`${r}-part`, money(more, true), `${r}-part`, `${money(more, true)}: open the ${drugsOf(rest.length)}`), h("span", {}, ` labeled for other conditions too${other.id === SKIN ? "" : `, not ${lower(other.name)}`}`))] : []));
  if (held) word.focus({ preventScroll: true });
}

function choose(word, r) {
  const now = r === "a" ? V().condition : V().against, other = r === "a" ? V().against : V().condition, box = h("div", {}), top = Math.max(...[...D.items.values()].map((i) => i.all));
  const row = (i, kid, why) => h("button", { type: "button", class: `k-row c-row${kid ? " kid" : i.kids.length ? " ill" : ""}`, "data-item": i.id, "aria-pressed": String(i.id === now), onclick: () => { closeSheet(true); take(i.id, r); } },
    h("span", { class: "c-name" }, i.name, i.id === other ? h("small", {}, "trade places") : why ? h("small", {}, why) : null),
    h("span", { class: "c-bar", "aria-hidden": "true" }, h("i", { class: i.id === SKIN ? "none" : "part", style: { width: `${i.all / top * 100}%` } }), i.only ? h("i", { class: "full", style: { width: `${i.only / top * 100}%` } }) : null),
    h("span", { class: "c-n" }, h("span", { class: "sr-only" }, "labeled for nothing else "), i.only === null ? "no label" : money(i.only)), h("span", { class: "c-n" }, h("span", { class: "sr-only" }, ", in all "), money(i.all)));
  const tops = [...D.items.values()].filter((i) => !i.parent).sort((x, y) => y.all - x.all);
  const fill = (text) => {
    const t = text.trim().toLowerCase().replace(/[’']/g, ""), ws = t.split(/\s+/), hit = (x) => { const y = ` ${x.toLowerCase().replace(/[’']/g, "").replace(/[-()]/g, " ")}`; return ws.every((w) => y.includes(` ${w}`)); };
    if (!t) return box.replaceChildren(...tops.flatMap((i) => [row(i), ...i.kids.map((k) => row(k, true))]));
    const got = [...D.items.values()].map((i) => { const n = i.name.toLowerCase(), w = (i.words ?? []).find(hit), d = t.length > 3 ? i.has.find((x) => hit(x.name) || hit(x.generic ?? "")) : null; return hit(i.name) ? { i, at: n.startsWith(t) ? 0 : 1 } : w ? { i, at: 2, why: w } : d ? { i, at: 3, why: `on the label of ${d.name}` } : null; }).filter(Boolean).sort((x, y) => x.at - y.at || y.i.all - x.i.all);
    box.replaceChildren(...(got.length ? got.map((g) => row(g.i, false, g.why)) : [h("p", { class: "c-none", role: "status" }, `No label among these drugs names “${text.trim()}”`)]));
  };
  const f = find({ placeholder: "Find a condition or a drug", "aria-label": "Find a condition or a drug", oninput: () => fill(f.input.value) }); fill("");
  openSheet(word, h("div", { role: "dialog", "aria-label": "Condition", class: `c-sheet is-${r}`, style: `--k-on: var(--${r})` }, f.el, h("div", { class: "c-head", "aria-hidden": "true" }, h("span", {}), h("span", {}), h("span", {}, "nothing else"), h("span", {}, "in all")), box), { focus: f.input, align: r === "b" && main.clientWidth > 700 ? "end" : undefined });
}
const take = (id, r) => { const mine = r === "a" ? "condition" : "against", its = r === "a" ? "against" : "condition"; state.set(id === V()[its] ? { condition: V().against, against: V().condition, only: "", drug: "" } : { [mine]: id, only: "", drug: "" }); };

/* ---------- one drug, read in place ---------- */
const uses = (d) => (d.labeled ? `${d.on.length} condition${d.on.length === 1 ? "" : "s"} on its label` : "no drug label"), tone = (k) => { const x = a.set.has(k), y = b.set.has(k); return x && y ? "in-a in-b" : x ? "in-a" : y ? "in-b" : ""; };
let seen = null;
function read(id) {
  seen = id; const d = id && D.by.get(id), el = $("#read"); $("#key").style.visibility = ""; if (!d || bench.printed(id)) return el.replaceChildren();
  /* It stands under the names. In a short window a long label gives its chosen conditions first and the number left. */
  const box = $("#bench").getBoundingClientRect(), short = main.classList.contains("short"), most = short ? 6 : 99;
  const on = d.on.length > most ? [...d.on].sort((x, y) => tone(y).length - tone(x).length).slice(0, most) : d.on, rest = d.on.length - on.length;
  el.replaceChildren(h("p", {}, h("b", {}, d.name), ` ${money(d.usd, true)}, ${uses(d)}`), ...(d.labeled ? [h("p", { class: `r-on${on.length > 8 || short ? " many" : ""}` }, on.map((k, i) => [i ? ", " : "", h("span", { class: tone(k) }, lower(D.conditions.get(k).name))]), rest ? ` and ${rest} more` : null)] : []));
  const m = main.getBoundingClientRect(); el.style.top = `${box.bottom - m.top + (short ? 4 : 14)}px`; el.style.maxWidth = `${Math.min(box.width - 200, 860)}px`;
  if (el.getBoundingClientRect().bottom > $("#key").getBoundingClientRect().top) $("#key").style.visibility = "hidden";
}
const point = (id) => { bench.point(id); read(id); drugs.point(id); };
const press = (id) => { const shut = V().drug === id && V().list === "drugs"; state.set(shut ? { drug: "" } : { list: "drugs", drug: id, only: "" }); };

/* ---------- lists ---------- */
const place = (d, i, o) => (i.id === SKIN ? (d.labeled ? "no" : "yes, no drug label") : !d.on.some((k) => i.set.has(k)) ? (d.labeled ? "no" : gap("na", "no drug label")) : d.on.every((k) => i.set.has(k)) ? "yes, nothing else" : "yes, with others");
const drugCols = () => [
  { id: "name", head: "Drug", value: (d) => d.name, width: 210 },
  { id: "usd", head: "Spending", unit: "$M", decimals: 0, value: (d) => d.usd, always: true, means: "Medicare Part B spending on the billing code, United States, calendar year 2024; all of it, whatever the drug was used for" },
  { id: "on", head: "On the label", unit: "conditions", value: (d) => (d.labeled ? d.on.length : gap("na", "no label")), always: true, order: ["fewest first", "most first"], means: "conditions named in the Indications and Usage section of the FDA label" },
  { id: "a", head: a.name, value: (d) => place(d, a), record: true, means: `whether the label names it: ${a.name}` },
  { id: "b", head: b.name, value: (d) => place(d, b), record: true, means: `whether the label names it: ${b.name}` },
];
const drugExtra = [{ id: "code", head: "Billing code", value: (d) => d.code }, { id: "generic", head: "Generic name", value: (d) => d.generic || gap("unreported") }, { id: "names", head: "Conditions on the label", value: (d) => (d.labeled ? d.on.map((k) => D.conditions.get(k).name).join("; ") : gap("na", "no drug label")) }, { id: "date", head: "Label date", value: (d) => day(d.labels[0]?.effective_date) ?? gap("na", "no drug label") }];
const said = (d, i) => { const ks = d.on.filter((k) => i.set.has(k)); return ks.length ? [`Words that place it under ${lower(i.name)}`, [...new Set(ks.flatMap((k) => d.words[k] ?? []))].join(", ").replace(/\bn?sclc\b/g, (x) => x.toUpperCase())] : null; };
drugs = list({
  name: "Drugs", things: ["drug", "drugs"], columns: [{ id: "name", head: "Drug", value: (d) => d.name }], needs: 800, search: (d) => `${d.code} ${d.generic ?? ""} ${d.on.map((k) => D.conditions.get(k).name).join(" ")}`,
  record: (d) => ({ ids: [["Billing code", d.code]], facts: [d.generic && d.generic.toLowerCase() !== d.name.toLowerCase() ? ["Generic name", d.generic] : null, ["Conditions on the label", d.labeled ? d.on.map((k) => lower(D.conditions.get(k).name)).join(", ") : gap("na", "no drug label")], said(d, a), said(d, b), ...d.labels.map((l) => [d.labels.length > 1 ? `Label of ${l.name}` : "Label in force from", day(l.effective_date), "date"]), d.setting.length ? ["Named only as the setting, not counted", d.setting.map((k) => lower(D.conditions.get(k)?.name ?? k)).join(", ")] : null, d.note ? ["Also", d.note] : null].filter(Boolean), links: d.labels.map((l) => [`FDA label${d.labels.length > 1 ? ` of ${l.name}` : ""} at DailyMed`, l.dailymed_url]) }),
  where: (id) => bench?.where(id), onchoose: (id) => state.set({ drug: id ?? "" }), onpoint: (id) => { bench.point(id); read(id); },
  onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }), onsearch: (t) => state.set({ find: t }, { replace: true }),
});
const condCols = [
  { id: "name", head: "Condition", value: (i) => i.name, width: 230 },
  { id: "all", head: "Labeled for it", unit: "$M", decimals: 0, value: (i) => i.all, always: true, means: "Medicare Part B spending, 2024, on every drug whose label names it; a drug labeled for several conditions is counted in full under each, so conditions cannot be added" },
  { id: "only", head: "Nothing else", unit: "$M", decimals: 0, value: (i) => i.only ?? gap("na", "no drug label"), always: true, means: "the part of that spending on drugs whose label names nothing outside it" },
  { id: "pct", head: "Share for nothing else", unit: "%", value: (i) => (i.only === null ? gap("na", "no drug label") : i.only / i.all * 100) },
  { id: "n", head: "Drugs", unit: ["drug", "drugs"], value: (i) => i.has.length, record: true },
];
conds = list({
  name: "Conditions", things: ["condition or illness", "conditions and illnesses"], columns: condCols, needs: 800, search: (i) => (i.words ?? []).join(" "),
  record: (i) => ({ facts: [i.parent ? ["Part of", D.items.get(i.parent).name] : null, ["Drugs, largest first", i.has.map((d) => d.name).join(", ")]].filter(Boolean), more: h("p", { class: "swap" }, [["a", a], ["b", b]].filter(() => i.id !== a.id && i.id !== b.id).map(([r, was]) => h("button", { type: "button", class: "ev-act", "data-swap": r, onclick: () => take(i.id, r) }, `Put in place of ${lower(was.name)}`))) }),
  onorder: ([id, way]) => state.set({ order: `${id}.${way}` }, { replace: true }), onsearch: (t) => state.set({ find: t }, { replace: true }),
});
const LISTS = { drugs, conditions: conds };
for (const [k, l] of Object.entries(LISTS)) l.onopen = (is) => { if (is) { if (V().list !== k) state.set({ list: k, ...(k === "conditions" ? { only: "", drug: "" } : {}) }, { replace: true }); } else if (V().list === k) state.set({ list: "", only: "", drug: "" }, { replace: true }); };
const only = () => ({ a: [a.has, a.id === SKIN ? "skin substitutes" : `drugs labeled for ${lower(a.name)}`], b: [b.has, b.id === SKIN ? "skin substitutes" : `drugs labeled for ${lower(b.name)}`], "a-only": [a.alone, `drugs labeled for ${lower(a.name)} and nothing else`], "b-only": [b.alone, `drugs labeled for ${lower(b.name)} and nothing else`], "a-part": [part(0, "sa"), `drugs labeled for ${lower(a.name)} and other conditions, not ${lower(b.name)}`], "b-part": [part(2, "sb"), `drugs labeled for ${lower(b.name)} and other conditions, not ${lower(a.name)}`], both: [view.both, "drugs labeled for both"] })[V().only];
function fill() {
  const v = V(), f = only(), all = view.rows.map((r) => r.d), [s1, w1] = v.sort.split("."), [s2, w2] = v.order.split(".");
  drugs.set({ columns: drugCols(), rows: f ? f[0] : all, total: f ? all.length : null, only: f ? { says: f[1], clear: () => state.set({ only: "" }) } : null, chosen: v.drug || null, sort: [s1, w1], ...(v.list === "drugs" ? { search: v.find } : {}) });
  conds.set({ rows: [...D.items.values()], lit: null, sort: [s2, w2], ...(v.list === "conditions" ? { search: v.find } : {}) });
}

/* ---------- source, download ---------- */
const listed = (i) => (i.id === SKIN ? `${money(i.all, true)} on ${i.has.length} skin substitutes, which have no drug label` : `${money(i.all, true)} on ${drugsOf(i.has.length)} whose FDA labels name ${i.illness ? `a condition counted here as ${lower(i.name)}` : lower(i.name)}, ${i.only ? `${money(i.only, true)} of it on drugs labeled for nothing else` : "none of them labeled for that alone"}`);
const source = () => ({
  cite: `In 2024 fee-for-service Medicare Part B spending, patients’ share included, was ${listed(a)}, and ${listed(b)}. ${view.both.length ? `${money(view.shared, true)} of each amount is the same ${drugsOf(view.both.length)}, labeled for both.` : "No drug is in both amounts."} National figures for the ${D.drugs.length} drugs with the most Part B spending, ${fmt.n(D.share * 100)}% of the total. Medicare does not publish what a drug was used for, and labels may name uses approved after 2024. Centers for Medicare & Medicaid Services, Medicare Part B Spending by Drug; FDA labels from DailyMed, read December 2026. The Valley Desk Data Commons, data of ${SNAPSHOT}.`,
  from: [[link("Medicare Part B Spending by Drug", "https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-b-spending-by-drug"), ", Medicare, 2024"], [link("DailyMed", "https://dailymed.nlm.nih.gov/dailymed/"), `, National Library of Medicine, labels dated to ${fmt.date(day(D.latest))}`]],
  counted: [`A drug’s whole 2024 spending counts under every condition its label names, so conditions cannot be added together. Doctors also use drugs for conditions that are not on the label.`, "Conditions were found by fixed phrases in the Indications and Usage section of labels reviewed in December 2026.", `One billing code can cover several products. ${D.drugs.filter((d) => !d.labeled).length} skin substitutes have no drug label and stand apart.`],
  credit: "Use of these data does not imply endorsement by the FDA or the National Library of Medicine.",
});
const save = () => {
  const cl = V().list === "conditions", base = { choices: { First: a.name, Second: b.name }, dates: "January 1 to December 31, 2024", definitions: ["A drug’s whole spending counts under every condition its label names.", "Fee-for-service Medicare; the patient’s share of the payment is included.", "Medicare does not publish what a drug was used for.", `Only the ${D.drugs.length} drugs with the most Part B spending, ${fmt.n(D.share * 100)}% of the total.`, `Labels dated to ${fmt.date(day(D.latest))}; they may name uses approved after 2024.`], source: ["Medicare, Medicare Part B Spending by Drug; FDA labels, DailyMed", "https://data.cms.gov/summary-statistics-on-use-and-payments/medicare-medicaid-spending-by-drug/medicare-part-b-spending-by-drug"] };
  if (cl) download({ ...base, file: "part-b-spending-by-labeled-condition", what: "Medicare Part B drug spending by the conditions on drug labels", shown: conds.says, columns: condCols, rows: conds.rows });
  else download({ ...base, file: `part-b-drugs-${a.id}-${b.id}`.replaceAll("_", "-"), what: `Medicare Part B drugs labeled for ${lower(a.name)} or ${lower(b.name)}`, shown: drugs.says, columns: [...drugCols(), ...drugExtra], rows: drugs.rows });
};

/* ---------- key ---------- */
function key(px) {
  const nice = [1e9, 5e8, 2e8, 1e8, 5e7, 2e7, 1e7, 5e9, 2e9].sort((x, y) => x - y).filter((v) => v * px <= (main.clientWidth < 700 ? 27 : 120)).at(-1) ?? 1e7, w = nice * px, phone = main.clientWidth < 700;
  const vial = (c) => { const e = s("svg", { width: 14, height: 24, viewBox: "0 0 14 24", class: `kv ${c}`, "aria-hidden": "true" }); e.append(s("path", { class: "kg", d: "M1 23V10Q1 7 4 6V5H10V6Q13 7 13 10V23Z" }), s("path", { class: "kc", d: "M3 1H11V4H3Z" }), s("path", { class: "kt", d: c === "sole" ? "M4 13h6" : "M4 12h6M4 15h6M4 18h6" })); return e; };
  const rule = s("svg", phone ? { width: 9, height: w + 2, "aria-hidden": "true" } : { width: w + 2, height: 9, "aria-hidden": "true" }, s("path", { class: "rule", d: phone ? `M0 1H9M4.5 1V${w + 1}M0 ${w + 1}H9` : `M1 0V9M1 4.5H${w + 1}M${w + 1} 0V9` }));
  $("#ruler").replaceChildren(rule, h("span", {}, phone ? "Height" : "Width", ": ", h("b", {}, `$${nice >= 1e9 ? `${nice / 1e9} billion` : `${nice / 1e6} million`}`), " spent on the drug, ", h("b", {}, "for any use")));
  $("#key").replaceChildren(h("span", {}, vial("many"), "A line for each condition on the label"));
}

/* ---------- putting it together ---------- */
function draw(still) {
  const v = V(), W0 = main.clientWidth, phone = W0 < 700; main.classList.toggle("phone", phone); main.classList.toggle("tight", !phone && W0 < 1180); const low = !phone && innerHeight < 740; main.classList.toggle("short", low);
  a = D.items.get(v.condition); b = D.items.get(v.against); view = arrange(a, b); $("#scope").textContent = `${view.rows.length} of ${D.drugs.length} high-spending Medicare Part B drugs · U.S. spending for all uses in 2024 · labels reviewed Dec 2026 · actual uses unknown`; side($("#one"), a, "a"); side($("#two"), b, "b");
  const shared = view.both.length ? h("p", {}, phone ? h("i", { class: "sw both-sw", "aria-hidden": "true" }) : null, phone ? null : "Labeled for both ", act("both", money(view.shared, true), "both", `${money(view.shared, true)}: open the ${drugsOf(view.both.length)} labeled for both`), phone ? " labeled for both" : null) : h("p", { id: "both" }, "No drug labeled for both");
  if (phone) { $("#two").append(shared); shared.classList.add("s-both"); }
  const W = $("#bench").clientWidth, H = phone ? 548 : Math.max(low ? 200 : 236, Math.min(390, innerHeight - ($("#bench").getBoundingClientRect().top + scrollY) - (low ? 188 : 238))), got = bench.set(view, { tone, W, H, phone, still, bothWords: phone ? null : shared });
  for (const r of view.rows) bench.name(r.d.id, `${r.d.name}, ${money(r.d.usd, true)}, ${uses(r.d)}${r.d.labeled ? `: ${r.d.on.map((k) => lower(D.conditions.get(k).name)).join(", ")}` : ""}`);
  key(got.px);
  $(".all-uses").textContent = view.both.length
    ? "A drug’s full spending counts under each condition its label names. Adding these totals would count shared drugs twice."
    : "These groups share no drugs. Each amount includes spending for every use of the drugs in that group.";
  const small = view.rows.map(r => r.d).filter(d => !bench.named(d.id));
  const details = $("#small-bottles");
  details.hidden = !small.length;
  details.replaceChildren(h("summary", {}, `Bottles without printed names (${small.length})`),
    h("ul", {}, small.map(d => h("li", {}, h("button", { type: "button", class: "ev-act", onclick: () => press(d.id) }, `${d.name} (${d.id}) · ${money(d.usd, true)}`)))));
  read(null); size = `${main.clientWidth}|${innerHeight}`;
}
function render(changed) {
  const v = V(), quiet = changed?.every((c) => !["condition", "against"].includes(c)); if (!quiet || !view) draw(!changed && !view);
  for (const [k, l] of Object.entries(LISTS)) if (v.list !== k && l.isOpen) l.close();
  fill(); // before a list opens, so that it opens on the chosen drug and brings its vial into view
  if (LISTS[v.list] && !LISTS[v.list].isOpen) LISTS[v.list].open(acts.list, { quiet: true });
  bench.choose(v.drug || null); acts.changed(!state.isDefault());
}
try {
  await Promise.all(["400 13px", "600 13px", "600 16px", "600 22px"].map((f) => document.fonts.load(`${f} "IBM Plex Sans"`)));
  D = await load();
  bench = createBench($("#bench"), { onpoint: point, onpress: press, nameOf: (k) => D.conditions.get(k).name, money });
  const clean = (v) => { const ok = (id) => D.items.has(id), x = ok(v.condition) ? v.condition : A; let y = ok(v.against) ? v.against : B; if (x === y) y = x === B ? A : B; const way = (t, ids, d) => (new RegExp(`^(${ids})\\.(up|down)$`).test(t) ? t : d); const l = v.list in LISTS ? v.list : ""; return { condition: x, against: y, list: l, only: l === "drugs" && ["a", "b", "a-only", "b-only", "a-part", "b-part", "both"].includes(v.only) ? v.only : "", drug: l === "drugs" && D.by.has(v.drug) ? v.drug : "", sort: way(v.sort, "name|usd|on|a|b", "usd.down"), order: way(v.order, "name|all|only|pct|n", "all.down") }; };
  mend(state, clean); acts = corner({ reset: () => state.reset(), source, download: save, list: [drugs, conds] }); main.append(acts.el);
  let wait; const again = () => { cancelAnimationFrame(wait); wait = requestAnimationFrame(() => { if (`${main.clientWidth}|${innerHeight}` === size) return; draw(true); bench.choose(V().drug || null); }); }; addEventListener("resize", again);
  a = D.items.get(V().condition); b = D.items.get(V().against); render(null); state.subscribe((_, c) => render(c)); again();
  ready();
} catch (e) { fail(e); }
