import { createState, h, s, fmt, announce, ready, fail } from "../shared/page.js";
import { corner, link, openSheet, closeSheet, find as finder, mend } from "../shared/corner.js";
import { list, answer, say, unavailable, nearest, download, gap } from "../shared/evidence.js";
import { load, change, good, mixed, reason, inside, FUELS, KEYS, YEARS, WHOLE, OLDER, PAVILION, PARTS } from "./data.js";
import { block, room, signed, TOP } from "./block.js";
import { rows as rowChart, ORDERS, perUnit } from "./rows.js";

const $ = (id) => document.getElementById(id), page = $("page"), CHOP = "1328441", SLOTS = ["site", "against"];
const state = createState({ site: WHOLE, against: CHOP, from: 2014, to: 2024, grid: "filed", view: "blocks", unit: "pct", order: "net", part: "", list: false });
const pc = (n) => `${signed(n, 1)}%`, n1 = (n) => (n === 0 ? "0" : fmt.n(n, 1)), NOSPLIT = gap("na", "fuels incomplete"), UNUSED = gap("na", "not used"), plus = (n, d = 0) => signed(n, d), NONE = gap("unreported");

try {
  const [{ filed, same, usual, source }] = await Promise.all([load(), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('400 16px "IBM Plex Sans"')]);
  let sites = filed; const count = (v) => { sites = v.grid === "same" ? same : filed; };
  const pairs = (a, b, from = sites) => [...from.values()].filter((x) => x.years.get(a)?.tons && x.years.get(b)?.tons).map((x) => ({ site: x, x: change(x, a, b) }));
  /** HUP is one hospital or two parts, never both: the parts take its place in the rows only when one of them is chosen. */
  const apart = () => { const v = state.value, two = SLOTS.map((k) => v[k]); return PARTS.some((id) => two.includes(id)) ? (two.includes(WHOLE) ? [] : [WHOLE]) : PARTS; };
  mend(state, (v) => {
    const o = {}; if (!YEARS.includes(v.from) || v.from === 2024) o.from = 2014; if (!YEARS.includes(v.to)) o.to = 2024; const f = o.from ?? v.from, t = o.to ?? v.to; if (t <= f) { o.from = 2014; o.to = 2024; }
    const a = sites.has(v.site) ? v.site : WHOLE; let b = sites.has(v.against) ? v.against : CHOP; if (a === b) b = a === CHOP ? WHOLE : CHOP;
    if (!["blocks", "why", "mix"].includes(v.view)) o.view = "blocks"; if (!["pct", "tons"].includes(v.unit)) o.unit = "pct"; const way = (o.view ?? v.view) === "mix" ? "mix" : "why"; if (!ORDERS[way][v.order]) o.order = Object.keys(ORDERS[way])[0]; if (!["filed", "same"].includes(v.grid)) o.grid = "filed"; if (v.part && !/^(site|against)\.[egsof]$/.test(v.part)) o.part = "";
    return { ...o, site: a, against: b };
  }); count(state.value);
  const site = (slot) => sites.get(state.value[slot]);

  /* ---------- the rows and the list hold the same sites ---------- */
  function present() {
    const v = state.value, off = apart(); if (v.view === "mix") return [...sites.values()].filter((x) => !off.includes(x.id) && mixed(x, v.to) && !inside(sites, x, v.to)).map((x) => ({ id: x.id, site: x, b: x.years.get(v.to), x: change(x, v.from, v.to) }));
    return pairs(v.from, v.to).filter((p) => p.x && !off.includes(p.site.id)).map((p) => ({ id: p.site.id, site: p.site, b: p.x.b, x: p.x }));
  }
  const part = (k) => (r) => (!r.x ? NONE : !r.x.split ? NOSPLIT : k !== "f" && !r.x.a[k] && !r.x.b[k] ? UNUSED : k !== "f" && Math.abs(r.x.raw[k]) < .5 ? gap("na", "under 1") : r.x.t[k]), share = (k) => (r) => (mixed(r.site, state.value.to) ? (r.b[k] ? (r.b[k] / r.b.sum) * 100 : UNUSED) : NONE);
  const rise = (d, u = "") => (n) => (typeof n === "number" ? `${plus(n, d)}${u}` : n.word);
  const columns = [
    { id: "name", head: "Hospital site", value: (r) => r.site.name },
    { id: "net", head: "Emissions change", order: ["largest fall first", "largest rise first"], unit: "%", decimals: 1, show: rise(1, "%"), value: (r) => r.x?.pct ?? NONE, means: "change in emissions from the first year to the second" },
    { id: "energy", head: "Energy used change", order: ["largest fall first", "largest rise first"], unit: "%", decimals: 1, show: rise(1, "%"), value: (r) => (r.x ? r.x.split ? r.x.energy : NOSPLIT : NONE), means: "change in electricity, gas, steam and oil added together" },
    { id: "per", head: "Carbon per unit of energy change", order: ["largest fall first", "largest rise first"], unit: "%", decimals: 1, show: rise(1, "%"), value: (r) => (r.x ? r.x.split ? perUnit(r.x) : NOSPLIT : NONE), means: "change in emissions for each unit of energy, all fuels together" },
    { id: "area", head: "Floor area change", order: ["largest fall first", "largest rise first"], unit: "%", decimals: 1, show: rise(1, "%"), value: (r) => (r.x ? r.x.area ?? NOSPLIT : NONE), means: "change in the floor area behind the published energy per square foot; a large change can mean the two reports cover different buildings" },
    { id: "a", head: "Emissions", unit: "metric tons", decimals: 0, value: (r) => r.x?.a.tons ?? NONE },
    { id: "b", head: "Emissions", unit: "metric tons", decimals: 0, value: (r) => r.b?.tons ?? NONE },
    { id: "f", head: "Metric tons from carbon per unit of electricity", decimals: 0, show: (n) => (typeof n === "number" ? `${plus(n)}` : n.word), value: part("f") },
    ...KEYS.map((k) => ({ id: `t${k}`, head: `Metric tons from ${FUELS[k].name.toLowerCase()} used`, decimals: 0, show: (n) => (typeof n === "number" ? `${plus(n)}` : n.word), value: part(k) })),
    ...KEYS.map((k) => ({ id: `m${k}`, head: `${FUELS[k].name} share`, unit: "%", decimals: 1, value: share(k) })),
  ];
  const heads = () => { const v = state.value; for (const c of columns) { if (c.id === "a") c.head = `Emissions, ${v.from}`; if (c.id === "b") c.head = `Emissions, ${v.to}`; if (/^m[egso]$/.test(c.id)) c.of = `of energy, ${v.to}`; } };
  const record = (r) => {
    const v = state.value, each = (x) => x?.parts ?? (x ? [x] : []), all = [...r.site.years.values()].sort((a, b) => b.year - a.year).flatMap(each), pair = [r.site.years.get(v.from), r.site.years.get(v.to)].filter(Boolean), two = pair.flatMap(each), amount = (x, k) => (k === "e" && x.blank ? "not reported" : n1(x[k])), of = (x) => (r.id === WHOLE && x.id === PAVILION ? ", Pavilion" : ""), was = (x) => filed.get(x.id).years.get(x.year);
    return {
      ids: [...new Set(all.map((x) => x.pm))].map((n) => ["City property number", n]),
      facts: [["Address", r.b.address], ...two.map((x) => [`Filed for ${x.year} as`, `“${x.filed}”`]), ...(r.id === WHOLE && v.from < 2022 ? [[`Pavilion, ${v.from}`, "no report before 2022"]] : []),
        ...pair.filter((x) => x.area).map((x) => [`Floor area, ${x.year}`, `${fmt.n(x.area, 2)} million square feet`]), ...pair.filter((x) => x.eui).map((x) => [`Energy per square foot, ${x.year}`, `${n1(x.eui)} thousand Btu`]), ...pair.filter((x) => x.kg).map((x) => [`Carbon per unit of electricity, ${x.year}`, `${fmt.n(x.fig, 2)} kg per million Btu`]),
        ...(r.site.recounted ? two.map((x) => [`Emissions as reported, ${x.year}${of(x)}`, `${fmt.n(was(x).tons)} metric tons`]) : []), ...(other(filed.get(r.id)) ? [[`Emissions change, ${v.from} to ${v.to}, with electricity at the figure most reports use`, `${signed(other(filed.get(r.id)).same)} metric tons`]] : []), ...two.filter((x) => x.also).map((x) => [`Second report, ${x.year}`, `${n1(x.also.tons)} metric tons`]), ...two.filter((x) => x.doubt).map((x) => [`Note, ${x.year}`, x.doubt]), ...two.filter((x) => x.state === "unlisted").map((x) => [`Fuels incomplete, ${x.year}`, "those listed do not explain the emissions"])],
      more: h("div", { class: "scroll", tabindex: 0, role: "region", "aria-label": "Every yearly report" }, h("table", { class: "reports" }, h("thead", {}, h("tr", {}, h("th", {}, "Report"), ...KEYS.map((k) => h("th", {}, FUELS[k].name)), h("th", {}, "Emissions")), h("tr", { class: "u" }, h("th", {}, ""), h("th", { colspan: 4 }, "billion Btu"), h("th", {}, "metric tons"))), h("tbody", {}, all.map((x) => h("tr", {}, h("th", { scope: "row" }, link(x.year, x.url), of(x)), ...KEYS.map((k) => h("td", {}, amount(x, k))), h("td", {}, was(x).tons ? fmt.n(was(x).tons) : "none")))))),
      links: two.map((x) => [`City record, ${x.year}${of(x)}`, x.url]),
    };
  };
  const table = list({
    name: "Hospital sites", things: ["hospital site", "hospital sites"], columns, sort: ["net", "up"], keep: true, needs: 760, record,
    search: (r) => [r.site.short, r.id === WHOLE ? "HUP Pavilion Clifton Center" : "", r.b.address, ...r.site.former.map((f) => f.name), ...[...r.site.years.values()].flatMap((x) => [x.filed, x.pm, x.parts?.[1]?.pm ?? ""])],
    where: (id) => (SLOTS.some((k) => state.value[k] === id) || state.value.view === "blocks" ? null : chart.node(id)), onchoose: (id) => { if (id && !SLOTS.some((k) => state.value[k] === id)) put(id); }, onpoint: (id) => chart.light(id),
  });
  table.onopen = (is) => state.set({ list: is }, { replace: true });
  const open = (id) => { if (!table.isOpen) table.open(acts.list); table.choose(SLOTS.map((k) => state.value[k]).filter((x) => x !== id && present().some((r) => r.id === x)).concat(id)); };
  const put = (id, slot = "against", more = {}) => { const v = state.value, other = SLOTS.find((k) => k !== slot); state.set({ ...(v[other] === id ? { [slot]: id, [other]: v[slot], part: "" } : { [slot]: id, part: "" }), ...more }); };

  /* ---------- parts ---------- */
  let settle = () => {}; // the figures read what the drawing is worth while it moves
  const line = answer(); // said aloud and cited; the page shows it as figures
  const panels = SLOTS.map((slot, i) => {
    const el = $(`p${i}`), head = h("div", { class: "head" }), svg = s("svg", { class: "block", role: "group" }), none = h("div", { class: "none", hidden: true }); el.append(head, svg, none);
    const art = block(svg, { id: i, onyear: (y, moving) => { const held = dragged; dragged = moving; if (y !== state.value.to) state.set({ to: y }, { replace: held }); }, onpart: (k) => read(k ? `${slot}.${k}` : null), onpress: (k) => state.set({ part: state.value.part === `${slot}.${k}` ? "" : `${slot}.${k}` }, { replace: true }), onstep: (use, net) => settle(slot, use, net) });
    return { slot, el, head, svg, none, art };
  }); let dragged = false, over = null;
  const chart = rowChart($("all"), { state, sites: () => sites, onpick: (id) => { if (!SLOTS.some((k) => state.value[k] === id)) put(id, "site", { view: "blocks" }); else state.set({ view: "blocks", part: "" }); scrollTo({ top: 0 }); $(`p${state.value.against === id ? 1 : 0}`).querySelector(".k-word")?.focus({ preventScroll: true }); }, onpoint: (id, quiet) => { over = id; tell(); if (!quiet) table.point(id); } });
  const acts = corner({
    list: table, reset: () => state.reset(),
    source: () => ({ cite: cite(),
      from: [[link(source.title, source.url), `, ${source.publisher}. Calendar years.`]],
      counted: ["Hospital sites in Philadelphia that report under the city’s energy law. A site may be a campus or one building.", "Metric tons = billion Btu used × kg of CO₂e counted per million Btu. Reported emissions are worked out this way, not measured.", [`Each report counts electricity at the figure in use when it was filed. For ${state.value.to}, ${usual.get(state.value.to).count} of ${usual.get(state.value.to).of} use ${fmt.n(usual.get(state.value.to).fig, 2)}.`], "Floor area is energy used over the published energy per square foot.", ["Gas 53.11, steam 66.40 and oil 74.20 are ", link("the EPA’s figures", "https://portfoliomanager.energystar.gov/pdf/reference/Emissions.pdf"), ". Electricity’s is worked out here from each report: emissions less the other fuels, over electricity used."]],
      marks: ["A change in energy used counts at the mean of the two years’ carbon figures, and a change in the figure at the mean of the two years’ electricity, so the parts add up to the change reported."], credit: source.attribution,
    }),
    download: () => { const v = state.value, even = v.grid === "same"; download({ file: `philadelphia-hospital-emissions-${v.from}-${v.to}`, what: "Emissions and energy used at Philadelphia hospital sites", choices: { Years: `${v.from} to ${v.to}`, Compared: `${site("site").name} and ${site("against").name}`, Electricity: even ? `counted at one figure a year for every hospital: ${fmt.n(usual.get(v.from).fig, 2)} for ${v.from}, ${fmt.n(usual.get(v.to).fig, 2)} for ${v.to}` : "counted at the figure in each report", Picture: v.view === "mix" ? `What they run on, ${v.to}` : "Why emissions changed" }, shown: table.says, dates: `January 1 to December 31, ${v.from}, and January 1 to December 31, ${v.to}`,
      definitions: ["Metric tons = billion Btu × kg of CO2e per million Btu", "Carbon per unit of electricity is worked out from each report", "Fuels incomplete: the listed fuels do not explain the emissions reported", "HUP reports as two properties, 2848103 and, from 2022, the Pavilion, 26661143; HUP with Pavilion adds them", "Energy is as reported, not adjusted for weather or floor area"], source: [`${source.publisher}, ${source.title}`, source.url],
      columns: [...columns, ...["from", "to"].flatMap((y) => [...KEYS.map((k) => ({ id: `${y}${k}`, head: `${FUELS[k].name}, ${v[y]}`, unit: "billion Btu", decimals: 1, value: (r) => { const x = r.site.years.get(v[y]); return !x || x.blank ? NONE : x[k]; } })), { id: `${y}kg`, head: `Carbon per unit of electricity, ${v[y]}`, unit: "kg per million Btu", decimals: 2, value: (r) => r.site.years.get(v[y])?.kg ?? NONE }, { id: `${y}area`, head: `Floor area, ${v[y]}`, unit: "million square feet", decimals: 2, value: (r) => r.site.years.get(v[y])?.area ?? NONE }, { id: `${y}filed`, head: `Emissions as reported, ${v[y]}`, unit: "metric tons", decimals: 1, value: (r) => filed.get(r.id).years.get(v[y])?.tons ?? NONE }, { id: `${y}url`, head: `City record, ${v[y]}`, value: (r) => { const x = r.site.years.get(v[y]); return x ? (x.parts ?? [x]).map((z) => z.url).join(" ") : NONE; } }])], rows: table.rows }); },
  });
  page.append(acts.el);
  /* a shared address names both hospitals and both years, so it shows the same comparison if the opening one ever changes */
  acts.el.addEventListener("click", (e) => { if (!e.target.closest("[data-act=share]")) return; const p = new URLSearchParams(location.search), v = state.value; for (const k of ["site", "against", "from", "to", "grid"]) p.set(k, v[k]); history.replaceState(history.state, "", `?${p}`); }, true);

  /* ---------- words ---------- */
  function yearSheet(end) {
    const by = $(end), v = state.value, other = end === "from" ? v.to : v.from;
    openSheet(by, h("div", { role: "dialog", "aria-label": end === "from" ? "First year" : "Last year", class: "years" }, h("p", { class: "cap" }, end === "from" ? `Sites with reports that year and in ${other}` : `Sites with reports in ${other} and that year`), end === "from" ? h("button", { type: "button", class: "k-row", disabled: true }, h("span", { class: "grow" }, 2013), h("span", {}, "electricity not reported")) : null, YEARS.filter((y) => (end === "from" ? y < other : y > other)).map((y) => h("button", { type: "button", class: "k-row", "data-year": y, "aria-pressed": String(v[end] === y), onclick: () => { closeSheet(true); state.set({ [end]: y, part: "" }); } }, h("span", { class: "grow" }, y), h("span", {}, pairs(...(end === "from" ? [y, other] : [other, y])).filter((p) => p.x).length)))));
  }
  $("from").onclick = () => yearSheet("from"); $("to").onclick = () => yearSheet("to");
  function choose(slot, by) {
    const v = state.value, body = h("div"), all = [...sites.values()].sort((a, b) => a.name.localeCompare(b.name)), fill = (t = "") => {
      const ask = t.toLowerCase().split(/\s+/).filter(Boolean), some = all.filter((x) => { const w = [x.name, x.short, ...x.former.map((f) => f.name), ...[...x.years.values()].map((y) => y.filed)].join(" ").toLowerCase(); return ask.every((q) => w.includes(q)); });
      body.replaceChildren(...(some.length ? some.map((x) => { const c = change(x, v.from, v.to), bad = [v.from, v.to].find((y) => !good(x, y)); return h("button", { type: "button", class: "k-row", "data-id": x.id, "aria-pressed": String(x.id === v[slot]), onclick: () => { closeSheet(); put(x.id, slot); panels[SLOTS.indexOf(slot)].head.querySelector(".k-word")?.focus({ preventScroll: true }); } }, h("span", { class: "grow" }, x.name), h("span", {}, c ? pc(c.pct) : reason(x, bad)?.startsWith("no report") ? `no ${bad} report` : `${bad} unusable`)); }) : [h("p", { class: "nohit" }, `No site matches “${t.trim()}”`)]));
    }, f = finder({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => fill(f.input.value) }); fill();
    openSheet(by, h("div", { class: "pick", role: "dialog", "aria-label": "Choose a hospital" }, f.el, h("p", { class: "cap" }, `Emissions, ${v.from} to ${v.to}`), body), { focus: f.input });
  }

  /* ---------- the answer ---------- */
  const tons = (n) => `${signed(n)} metric tons`;
  function sentence(p) {
    const [slot, k] = p.split("."), x = change(site(slot), state.value.from, state.value.to); if (!x?.split) return null; const { a, b, t } = x, nm = site(slot).short;
    if (k === "f") return say`${nm}, carbon counted per unit of electricity: ${fmt.n(a.fig, 2)} → ${fmt.n(b.fig, 2)} kg per million Btu × ${n1((a.e + b.e) / 2)} billion Btu, the mean of both years = ${tons(t.f)}.`;
    return k === "e" ? say`${nm}, electricity used: ${n1(a.e)} → ${n1(b.e)} billion Btu × ${fmt.n((a.fig + b.fig) / 2, 2)} kg per million Btu, the mean of both years = ${tons(t.e)}.` : say`${nm}, ${FUELS[k].name.toLowerCase()} used: ${n1(a[k])} → ${n1(b[k])} billion Btu × ${fmt.n(FUELS[k].kg, 2)} kg per million Btu = ${tons(t[k])}.`;
  }
  /** Where a report was worked out with another figure than most reports for its year, the change at the usual figures. */
  const peer = (z, y) => { const id = SLOTS.map((k) => state.value[k]).find((k) => k !== z.id), r = filed.get(id)?.years.get(y); return SLOTS.some((k) => state.value[k] === z.id) && r?.state === "good" && Math.abs(r.fig - usual.get(y).fig) < .005 ? filed.get(id).short.replace(/ with.*/, "") : null; };
  function other(z) {
    const v = state.value, x = change(filed.get(z.id), v.from, v.to); if (!x?.split) return null; const odd = [x.a, x.b].filter((r) => Math.abs(r.kg - usual.get(r.year).fig) > .05); if (!odd.length) return null;
    const y = change(same.get(z.id), v.from, v.to); return { filed: x.net, same: y.net, was: x.pct, is: y.pct, who: odd.length === 1 ? peer(z, odd[0].year) : null, says: odd.length === 1 && peer(z, odd[0].year) ? `At ${peer(z, odd[0].year)}’s ${odd[0].year} figure` : odd.length === 1 ? `At ${odd[0].year}’s most used figure, ${fmt.n(usual.get(odd[0].year).fig, 2)}` : "At the figures most reports use" };
  }
  function tell(part = null) { words(part); const p = part ?? (state.value.part || null); for (const q of panels) figures(q, p?.startsWith(`${q.slot}.`) ? p.split(".")[1] : null); const r = over && present().find((q) => q.id === over); chart.tell(r ? brief(r) : null); }
  const figure = (name, ...of) => h("div", {}, h("dt", {}, name), h("dd", {}, of));
  /** A hospital's two changes, or, for the part that is touched, its sum in their place. The place keeps its height, so nothing moves away from under the pointer. */
  function figures(p, k) {
    const box = p.head.querySelector("dl"); if (!box) return; const x = k && change(site(p.slot), state.value.from, state.value.to), key = x?.split ? k : ""; if (box.dataset.sum === key) return;
    box.style.minHeight = key ? `${box.offsetHeight}px` : ""; box.dataset.sum = key; if (!key) return box.replaceChildren(...p.rest()); const { a, b, t } = x, by = (kind) => h("span", { class: "by" }, `${kind}\u00a0`), mean = ", mean of both years";
    box.replaceChildren(...(k === "f" ? [figure("kg of carbon per million Btu of electricity", `${fmt.n(a.fig, 2)} → ${fmt.n(b.fig, 2)}`), figure(`billion Btu${mean}`, by("×"), n1((a.e + b.e) / 2))] : [figure(`billion Btu of ${FUELS[k].name.toLowerCase()} used`, `${n1(a[k])} → ${n1(b[k])}`), figure(`kg per million Btu${k === "e" ? mean : ""}`, by("×"), fmt.n(k === "e" ? (a.fig + b.fig) / 2 : FUELS[k].kg, 2))]), figure("metric tons CO₂e", by("="), h("b", { class: `t-${k}` }, signed(t[k]))));
  }
  /** The row that is pointed at, in tons, or in what it runs on. */
  function brief({ site: z, x, b }) {
    if (state.value.view === "mix") return [h("b", {}, `${n1(b.sum)} billion Btu`), ...shares(b).map((k) => h("span", { class: `t-${k}` }, `${FUELS[k].name} ${n1((b[k] / b.sum) * 100)}%`))];
    return [h("b", {}, `${signed(x.net)} tons`), ...(x.split ? [h("span", {}, `Energy used ${signed(x.use)}`), h("span", { class: "t-f" }, `Carbon per unit ${signed(x.t.f)}`)] : [h("span", {}, "Fuels incomplete")])];
  }
  const shares = (b) => KEYS.filter((k) => b[k] / b.sum >= .0005).sort((i, j) => b[j] - b[i]);
  /** The sentence to cite, from the present choice. */
  function cite() {
    const v = state.value, full = (slot) => { const z = site(slot); return said(z).replace(z.short, z.name); }, even = v.grid === "same", hup = SLOTS.some((k) => v[k] === WHOLE) && v.from < 2022 && v.to >= 2022, sum = v.part && sentence(v.part);
    return [v.view === "mix" ? `What Philadelphia hospital sites run on, ${v.to}.` : `Emissions counted from the energy used at Philadelphia hospital sites, ${v.from} to ${v.to}, in metric tons of CO₂e.`, ...SLOTS.map(full), sum ? sum.text : "", v.view === "mix" ? "" : even ? `Electricity is counted at one figure a year for every hospital: ${fmt.n(usual.get(v.from).fig, 2)} kg per million Btu for ${v.from}, ${fmt.n(usual.get(v.to).fig, 2)} for ${v.to}.` : "Electricity is counted at the figure in each report.",
      hup && v.view !== "mix" ? `The HUP Pavilion has reports from 2022 only, so ${v.from} is the older buildings alone.` : "", v.view === "mix" ? "Energy is as reported." : "Not adjusted for weather or floor area.", `${source.publisher}, ${source.title}, calendar year${v.view === "mix" ? ` ${v.to}` : `s ${v.from} and ${v.to}`}, as of December 24, 2026.`].filter(Boolean).join(" ");
  }
  function words(part) {
    const v = state.value, p = part ?? (v.part || null); for (const q of panels) q.art.light(p?.startsWith(`${q.slot}.`) ? p.split(".")[1] : null);
    const r = over && sites.get(over), one = p && !r && sentence(p); if (one) return line.set(one);
    line.set(say`${r ? said(r) : `${said(site("site"))} ${said(site("against"))}`}`);
  }
  /** One hospital in a sentence. */
  function said(z) {
    const v = state.value; if (v.view === "mix") {
      const b = z.years.get(v.to); return mixed(z, v.to) ? `${z.short}, ${v.to}: ${n1(b.sum)} billion Btu, ${shares(b).map((k) => `${n1((b[k] / b.sum) * 100)}% ${FUELS[k].name.toLowerCase()}`).join(", ")}.` : `${z.short}, ${v.to}: ${reason(z, v.to)}.`;
    }
    const x = change(z, v.from, v.to); if (!x) return `${z.short}: ${z.recounted && change(filed.get(z.id), v.from, v.to) ? "cannot be recounted, fuels incomplete" : `no comparison for ${v.from} to ${v.to}`}.`;
    const all = `${z.short}: ${fmt.n(Math.round(x.a.tons))} to ${fmt.n(Math.round(x.b.tons))}, ${tons(x.net)}, ${pc(x.pct)}.`; if (!x.split) return `${all} Fuels incomplete, so no split.`;
    const o = other(z); return `${all} Energy used ${signed(x.use)}, carbon per unit of electricity ${signed(x.t.f)}.${!o ? "" : v.grid === "same" ? ` As reported: ${signed(o.filed)}.` : ` With electricity counted a${o.says.slice(1)}: ${signed(o.same)}.`}`;
  }
  const read = (p) => tell(p);

  /* ---------- the whole ---------- */
  let W = 0, H = 0, seen = ["", ""];
  settle = (slot, use, net) => { const box = $(`p${SLOTS.indexOf(slot)}`).querySelector("dl"); if (!box || box.dataset.sum) return; for (const [k, n] of [["use", use], ["net", net]]) { const e = box.querySelector(`[data-fig=${k}]`); if (e) e.textContent = n === undefined ? e.dataset.is : pc(n); } box.classList.toggle("going", use !== undefined); };
  function draw(travel, quick) {
    const v = state.value; W = page.clientWidth; H = innerHeight;
    // The page can briefly lose its layout box during navigation. ResizeObserver resumes drawing.
    if (W <= 66) return;
    const phone = W < 720, side = phone ? 20 : W < 1000 ? 36 : Math.round(W * .066), low = H < 800, blocks = v.view === "blocks", across = W - side * 2;
    page.classList.toggle("phone", phone); page.classList.toggle("low", low && !phone); page.classList.toggle("every", !blocks); page.style.setProperty("--side", `${side}px`);
    const col = phone ? across : Math.round(Math.max(low ? 262 : 292, Math.min(368, across * .29))), gap = phone ? 0 : W < 1100 ? 28 : 52, stage = phone ? across : across - col - gap; page.style.setProperty("--col", `${col}px`); page.style.setProperty("--gap", `${gap}px`); page.classList.toggle("slim", !phone && col < 350);
    const summary = $("reading"), common = v.grid === "same";
    const scope = common ? "Scenario using each year’s most common electricity factor" : "As filed";
    summary.replaceChildren(h("b", {}, `${scope} · ${v.from} to ${v.to} · metric tons of CO₂e`));
    if (SLOTS.some(key => [WHOLE, OLDER, PAVILION].includes(v[key]))) {
      const amount = (id, year) => sites.get(id).years.get(year)?.tons;
      const left = amount(OLDER, v.from), right = amount(OLDER, v.to);
      const a = amount(PAVILION, v.from), b = amount(PAVILION, v.to);
      if (Number.isFinite(left) && Number.isFinite(right)) {
        summary.append(h("p", {}, `HUP without Pavilion · ${n1(left)} to ${n1(right)} (${signed(right - left, 1)})`));
        if (Number.isFinite(b)) {
          const start = a == null ? left : left + a;
          summary.append(h("p", {}, `HUP including Pavilion · ${n1(start)} to ${n1(right)} + ${n1(b)} = ${n1(right + b)} (${signed(right + b - start, 1)})`,
            a == null ? `. Only the older property reported in ${v.from}.` : ""));
        }
      }
    }
    $("from").textContent = v.from; $("to").textContent = v.to; $("stage").hidden = !blocks; $("all").hidden = blocks; tabs(); tell();
    const xs = SLOTS.map((k) => change(site(k), v.from, v.to)), can = SLOTS.map((k, i) => !!xs[i]?.split), most = Math.max(...SLOTS.map((k, i) => (YEARS.some((y) => good(site(k), y)) ? room(site(k)) : 0)), 1), kx = (stage - (phone ? 26 : 64)) / most;
    if (blocks) {
      panels.forEach((p, i) => heading(p, xs[i], phone)); const used = $("stage").getBoundingClientRect().top + scrollY, high = phone ? 150 : Math.max(104, Math.min(330, (H - used - (low ? 66 : 92) - 2 * 68 - (low ? 14 : 40)) / 2)), ky = high / (TOP + 1);
      panels.forEach((p, i) => {
        p.svg.style.display = can[i] ? "" : "none"; p.none.hidden = can[i];
        if (can[i]) { const id = `${v[p.slot]}`, arrive = !quick && seen[i] !== id; seen[i] = id; p.none.replaceChildren(); p.art.draw({ site: site(p.slot), x: xs[i], from: v.from, to: v.to, width: stage, high, kx, ky, phone, travel, quick, arrive }); p.art.press(v.part.startsWith(`${p.slot}.`) ? v.part.split(".")[1] : null); return; }
        seen[i] = ""; p.art.clear(); const z = site(p.slot), bad = good(z, v.to) ? "from" : "to", able = YEARS.filter((y) => good(z, y) && (bad === "to" ? y > v.from : y < v.to)), near = able.length ? nearest(able, v[bad]) : null; p.none.style.minHeight = `${high + 60}px`;
        p.none.replaceChildren(unavailable({ ...(z.years.has(v[bad]) ? { what: reason(z, v[bad]).replace(/^./, (c) => c.toUpperCase()), word: "cannot be drawn" } : { what: "Energy report", word: "not in the city’s file" }), when: v[bad], ...(near && { near, go: () => state.set({ [bad]: near }) }) }));
      }); scale(kx, ky);
    } else { for (const p of panels) p.art.clear(); seen = ["", ""]; $("key").hidden = true; const shown = present(), left = v.grid === "same" && v.view === "why" ? pairs(v.from, v.to, filed).filter((p) => p.x && !apart().includes(p.site.id)).length - shown.length : 0, used = $("all").getBoundingClientRect().top + scrollY; chart.draw({ rows: shown, left, v, counted: counted(), width: across, high: phone ? null : H - used - 62, phone, travel }); }
    acts.changed(!state.isDefault());
  }
  function heading(p, x, phone) {
    const z = site(p.slot), v = state.value, held = p.el.contains(document.activeElement) && document.activeElement.dataset.act, a = z.years.get(v.from), old = z.former.find((f) => f.name === a?.filed && !(Number(String(f.until ?? 0).slice(0, 4)) < v.from) && f.until), big = (k, n, name, more) => h("div", { class: "big" }, h("dd", {}, h("b", { "data-fig": k, "data-is": pc(n) }, pc(n))), h("dt", {}, name, more)), o = x?.split ? other(z) : null, even = v.grid === "same";
    p.rest = () => (!x ? [] : [x.split ? big("use", x.energy, "energy used") : null, big("net", x.pct, "emissions", h("span", { class: "net" }, `${signed(x.net)} tons`))].filter(Boolean));
    const word = h("button", { type: "button", class: "k-word", "data-act": "name", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => choose(p.slot, e.currentTarget) }, phone && z.base.length > 34 ? (z.id === WHOLE || z.id === OLDER ? "HUP" : z.short) : z.base);
    const both = z.id === WHOLE || z.id === OLDER, extra = both ? h("button", { type: "button", class: "k-word pav", "data-act": "pav", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => wholeSheet(p.slot, e.currentTarget) }, z.id === OLDER ? "without its Pavilion" : v.to < 2022 ? "with its Pavilion, first report 2022" : "with its Pavilion, reported since 2022") : null;
    p.head.replaceChildren(...[h("div", { class: "nm" }, h("h2", {}, word), extra, old ? h("span", { class: "old" }, `${old.name} in ${v.from}`) : null, x?.b.doubt && z.id === "2848414" ? h("span", { class: "old" }, "Steam doubtful") : null), h("dl", { "data-sum": "" }, p.rest()),
      o ? h("p", { class: "recount" }, even ? "As reported, " : `Counted like ${o.who ?? "most reports"}, `, h("button", { type: "button", class: "ev-act", "data-act": "grid", "aria-label": even ? `Emissions as reported: ${pc(o.was)}` : `Emissions with electricity counted a${o.says.slice(1)}: ${pc(o.is)}`, onclick: () => state.set({ grid: even ? "filed" : "same" }) }, `emissions ${pc(even ? o.was : o.is)}`)) : null,
      h("button", { type: "button", class: "ev-act", "data-act": "open", "aria-label": `Reports from ${z.name}`, onclick: () => (present().some((r) => r.id === z.id) ? open(z.id) : table.open(acts.list)) }, "Reports")].filter(Boolean)); if (v.part.startsWith(`${p.slot}.`)) figures(p, v.part.split(".")[1]);
    if (held) p.head.querySelector(`[data-act=${held}]`)?.focus({ preventScroll: true });
  }
  function wholeSheet(slot, by) {
    const v = state.value, says = (id) => { const z = sites.get(id), c = change(z, v.from, v.to); return c ? `${fmt.n(Math.round(c.a.tons))} → ${fmt.n(Math.round(c.b.tons))}, ${pc(c.pct)}` : reason(z, [v.from, v.to].find((y) => !good(z, y))); };
    openSheet(by, h("div", { role: "dialog", "aria-label": "Which reports count as HUP", class: "years" }, h("p", { class: "cap" }, `Metric tons, ${v.from} → ${v.to}`), [[WHOLE, "With its Pavilion"], [OLDER, "Without its Pavilion"]].map(([id, t]) => h("button", { type: "button", class: "k-row", "data-whole": id, "aria-pressed": String(z0(slot) === id), onclick: () => { closeSheet(true); put(id, slot); } }, h("span", { class: "grow" }, t), h("span", {}, says(id))))));
  }
  const z0 = (slot) => state.value[slot];
  /** How electricity is counted, in the rows. In the blocks the same choice is made on the figure it changes. */
  function counted() {
    const v = state.value, u = usual.get(v.to), even = v.grid === "same";
    return h("button", { type: "button", class: "k-word", "data-act": "count", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => openSheet(e.currentTarget, h("div", { role: "dialog", "aria-label": "How electricity is counted", class: "years" }, [["filed", "At each report’s own figure", `${v.to}: ${[...new Set([...filed.values()].map((z) => z.years.get(v.to)?.fig).filter(Boolean).map((n) => fmt.n(n, 2)))].slice(0, 3).join(", ")}`], ["same", "At one figure a year for all", `${v.to}: ${fmt.n(u.fig, 2)}, used by ${u.count} of ${u.of} reports`]].map(([id, t, n]) => h("button", { type: "button", class: "k-row", "data-count": id, "aria-pressed": String(v.grid === id), onclick: () => { closeSheet(true); state.set({ grid: id }); } }, h("span", { class: "grow" }, t), h("span", {}, n))))) }, even ? "Electricity at one figure a year for all" : "Electricity at each report’s figure");
  }
  /** The two pictures, drawn small: a block being cut down, and a row for each hospital. */
  const sketch = (id) => s("svg", { width: 44, height: 26, viewBox: "0 0 44 26", "aria-hidden": "true" }, id === "blocks" ? [s("path", { class: "sk-gone", d: "M3 2H25L37 12H3Z" }), s("rect", { class: "sk-kept", x: 3, y: 12, width: 22, height: 13 }), s("rect", { class: "sk-more", x: 25, y: 12, width: 12, height: 13 })] : [[3, 26, 9], [9, 20, 17], [15, 34, 25]].map(([a, b, y]) => s("g", {}, s("path", { class: "sk-line", d: `M${a} ${y - 5}H${b}` }), s("circle", { class: "sk-dot", cx: a, cy: y - 5, r: 2.6 }))));
  function tabs() {
    const el = $("views"), on = state.value.view === "blocks" ? "blocks" : "all", held = el.contains(document.activeElement); el.replaceChildren(...[["blocks", "Two hospitals"], ["all", "Every hospital"]].map(([id, t]) => h("button", { type: "button", "data-show": id, "aria-pressed": String(on === id), onclick: () => { if (on !== id) state.set({ view: id === "all" ? "why" : "blocks", order: "net", part: "" }); } }, sketch(id), h("span", {}, t)))); if (held) el.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
  }
  /** The scale is a block of its own: how wide, how tall, how many tons. */
  function scale(kx, ky) {
    const size = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000].find((t) => Math.sqrt(t * kx * ky) >= 34) ?? 10000, d = Math.sqrt(size * kx * ky), el = $("key"); el.hidden = !SLOTS.some((k) => change(site(k), state.value.from, state.value.to)?.split);
    el.replaceChildren(s("svg", { width: d + 2, height: d + 2, "aria-hidden": "true" }, s("rect", { class: "area", x: 1, y: 1, width: d, height: d })), h("p", {}, h("b", {}, `${fmt.n(size)} metric ton${size === 1 ? "" : "s"} CO₂e`), h("span", {}, "Width: energy used"), h("span", {}, "Height: carbon per unit")));
  }

  const feed = () => { count(state.value); heads(); const v = state.value, r = present(); table.set({ rows: r, chosen: SLOTS.map((k) => v[k]).filter((x) => r.some((q) => q.id === x)) }); };
  feed(); draw(false); if (state.value.list) table.open(acts.list, { quiet: true });
  state.subscribe((v, changed) => { if (changed?.length === 1 && changed[0] === "list") return acts.changed(!state.isDefault()); over = null; feed(); draw(true, dragged); if (!changed) { if (v.list && !table.isOpen) table.open(acts.list, { quiet: true }); if (!v.list && table.isOpen) table.close(); } });
  const again = () => { if (page.clientWidth !== W || innerHeight !== H) draw(false); }; new ResizeObserver(again).observe(page); addEventListener("resize", again);
  addEventListener("keydown", (e) => { if (e.key === "Escape" && state.value.part && !e.defaultPrevented) state.set({ part: "" }, { replace: true }); });
  ready();
} catch (e) { fail(e); }
