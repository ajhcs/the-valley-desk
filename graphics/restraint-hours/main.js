import { createState, h, s, fmt, announce, ready, fail } from "../shared/page.js";
import { corner, link, openSheet, closeSheet, find as finder, mend } from "../shared/corner.js";
import { list, agree, download, gap } from "../shared/evidence.js";
import { load, stranger, together, day, KINDS, KIND, GROUPS } from "./data.js";
import { bands, two, hoursOf } from "./bands.js";

const $ = (id) => document.getElementById(id), page = $("page"), A0 = "facility:390231", B0 = "facility:314005";
const state = createState({ kind: "restraint", hospital: A0, against: B0, show: "minutes", group: "", list: false, record: "", sort: "restraint.down" });
const NONE = gap("unreported", "not published"), byName = (a, b) => a.name.localeCompare(b.name), RATE = "minutes per patient day";
const val = (r, k, f) => (r[k][f] === null ? NONE : r[k][f]);
const columns = [
  { id: "name", head: "Hospital", value: (r) => r.name },
  { id: "restraint", head: "In restraints", of: RATE, unit: RATE, decimals: 2, value: (r) => val(r, "restraint", "minutes") },
  { id: "seclusion", head: "In seclusion", of: RATE, unit: RATE, decimals: 2, value: (r) => val(r, "seclusion", "minutes") },
  { id: "days", head: "Patient days", unit: "patient days", value: (r) => val(r, "restraint", "days") },
  { id: "rhours", head: "Restraints", of: "hours", unit: "hours", decimals: 1, value: (r) => val(r, "restraint", "hours") },
  { id: "shours", head: "Seclusion", of: "hours", unit: "hours", decimals: 1, value: (r) => val(r, "seclusion", "hours") },
  { id: "group", head: "Kind", value: (r) => KIND[r.group] },
  { id: "county", head: "County", value: (r) => r.county },
];
const printed = (r) => (r.restraint.rate === null ? NONE : `Restraints ${fmt.n(Number(r.restraint.rate), 2)}, seclusion ${fmt.n(Number(r.seclusion.rate), 2)} hours per 1,000 hours of care`);

try {
  const [{ hospitals, source, year: YEAR, dates: DATES, release }] = await Promise.all([load(), document.fonts.load('600 16px "IBM Plex Sans"'), document.fonts.load('400 16px "IBM Plex Sans"')]), byId = new Map(hospitals.map((r) => [r.id, r]));
  const get = (id) => byId.get(id) ?? stranger(id), known = (id) => !!id && !!get(id);
  mend(state, (v) => {
    const o = {}; if (!KINDS[v.kind]) o.kind = "restraint"; if (!["minutes", "hours"].includes(v.show)) o.show = "minutes"; if (v.group && !GROUPS[v.group]) o.group = "";
    const a = known(v.hospital) ? v.hospital : A0; let b = known(v.against) ? v.against : B0; if (a === b) b = a === B0 ? A0 : B0;
    if (v.record && (!v.list || !byId.has(v.record) || ![a, b].includes(v.record))) o.record = "";
    const [c, way] = v.sort.split("."); if (!columns.some((x) => x.id === c) || !["up", "down"].includes(way)) o.sort = "restraint.down"; return { ...o, hospital: a, against: b };
  });
  const pairOf = (v) => [v.hospital, v.against];
  /** Every change of the reader's is one step back, and none is made twice. An open record belongs to the pair. */
  function go(next) {
    const v = { ...state.value, ...next }; if (v.record && (!v.list || !pairOf(v).includes(v.record))) next = { ...next, record: "" };
    if (Object.entries(next).some(([k, x]) => state.value[k] !== x)) state.set(next);
  }

  /* ---------- the list ---------- */
  const table = list({
    name: "Hospitals", things: ["hospital", "hospitals"], columns, sort: state.value.sort.split("."), keep: true, needs: 600,
    search: (r) => [r.short, r.reported, r.ccn, r.county, ...r.former],
    record: (r) => ({ ids: [["Medicare number", r.ccn]], facts: [["Period", DATES], ["Medicare’s own rates", printed(r)], ["Medicare’s release", release], ["Reported as", r.reported]], links: [["Medicare’s file", r.url]] }),
    where: (id) => art.node(id), onpoint: (id) => point(id, true),
    onchoose: (id) => { if (id) go({ record: state.value.record === id ? "" : id, ...(!pairOf(state.value).includes(id) && { against: id }) }); },
    onorder: ([id, way]) => state.set({ sort: `${id}.${way}` }, { replace: true }),
  });
  table.onopen = (is) => go({ list: is });
  const record = (id) => go({ list: true, record: id });
  /** The list as the address has it. Its last chosen row is the one that opens, so with no record asked for the last is no row at all. */
  function feed() {
    const v = state.value, g = GROUPS[v.group]; table.set({ rows: hospitals, chosen: [...pairOf(v).filter((x) => byId.has(x) && x !== v.record), v.record || "none"], sort: v.sort.split("."), lit: g ? { says: g.says, has: g.has } : null });
  }
  function shelf(quiet) {
    const v = state.value; if (v.list && !table.isOpen) table.open(acts.list, { quiet }); if (!v.list && table.isOpen) table.close(true);
    // on a phone half a screen cannot hold a record
    if (v.record && innerWidth < 700) table.el.querySelector(".ev-tool[aria-pressed=false]")?.click();
  }

  /* ---------- the parts ---------- */
  const art = bands($("bands"), { onpoint: point, onpick: (id) => (pairOf(state.value).includes(id) ? record(id) : go({ against: id })) });
  const parts = () => ({
    cite: cite(),
    from: [[link(source.title, source.url), `, ${source.publisher}. ${DATES}. Commons data of ${day(source.loaded)}.`]],
    counted: ["Hours × 60 ÷ patient days. A patient day is one patient for one day. Medicare prints the same rate per 1,000 hours of care.", "A psychiatric hospital has a Medicare number ending in 4000 to 4499. All others are counted as units in general hospitals."],
    credit: source.attribution,
  });
  const acts = corner({
    held: true, list: table, source: parts, reset: () => state.reset(),
    download: () => { const v = state.value; download({ file: `restraint-and-seclusion-delaware-valley-${YEAR}`, what: "Hours in restraints and seclusion in psychiatric units", choices: { Measure: KINDS[v.kind].word, "Shown by": v.show === "hours" ? "Hours in the year" : "Minutes per patient day", Compared: pairOf(v).map((id) => get(id)).map((r) => `${r.name}${r.absent ? " (not in Medicare’s psychiatric file)" : ""}`).join(" and "), ...(v.group && { Highlighted: GROUPS[v.group].says }) }, shown: table.says, dates: DATES, definitions: ["Minutes per patient day = hours × 60 ÷ patient days", "A patient day is one patient for one day", "A psychiatric hospital has a Medicare number ending in 4000 to 4499"], source: [`${source.publisher}, ${source.title}, ${release} release`, source.url], columns: [...columns, { id: "ccn", head: "Medicare number", value: (r) => r.ccn }], rows: table.rows }); },
  });
  page.append(acts.el);

  /* ---------- words that open ---------- */
  const choice = (by, name, rows, o) => openSheet(by, h("div", { role: "dialog", "aria-label": name }, rows.map(([id, on, words, side, next]) => h("button", { type: "button", class: "k-row", "data-pick": id, "aria-pressed": String(on), onclick: () => { closeSheet(true); go(next); } }, h("span", { class: "grow" }, words), h("span", {}, side)))), o);
  $("kind").onclick = () => { const v = state.value; choice($("kind"), "Measure", Object.entries(KINDS).map(([id, k]) => [id, v.kind === id, k.word, `${fmt.n(together(hospitals, id).hours)} hours`, { kind: id, ...(v.sort.startsWith(`${v.kind}.`) && { sort: `${id}.${v.sort.split(".")[1]}` }) }])); };
  function choose(slot, by) {
    const v = state.value, kind = v.kind, hours = v.show === "hours", other = slot === "hospital" ? v.against : v.hospital, rows = h("div"), fill = (t = "") => {
      const ask = t.toLowerCase().split(/\s+/).filter(Boolean), some = [...hospitals].sort(byName).filter((r) => { const x = [r.name, r.short, r.reported, r.county, ...r.former].join(" ").toLowerCase(); return ask.every((w) => x.includes(w)); });
      rows.replaceChildren(...(some.length ? some.map((r) => h("button", { type: "button", class: "k-row", "data-id": r.id, "aria-pressed": String(r.id === v[slot]), onclick: () => { closeSheet(); go(r.id === other ? { hospital: v.against, against: v.hospital } : { [slot]: r.id }); $("pair").querySelector(`[data-slot=${slot}]`)?.focus({ preventScroll: true }); } }, h("span", { class: "grow" }, r.name), h("span", {}, r[kind].hours === null ? "not published" : hours ? hoursOf(r[kind].hours) : two(r[kind].minutes)))) : [h("p", { class: "nohit" }, `No hospital matches “${t.trim()}”`)]));
    };
    const f = finder({ placeholder: "Find a hospital", "aria-label": "Find a hospital", oninput: () => fill(f.input.value) }); fill();
    // beside the two hospitals, so that their figures stay in sight; along the foot of a phone
    openSheet(by, h("div", { class: "pick", role: "dialog", "aria-label": "Choose a hospital", style: { "--k-on": slot === "hospital" ? "var(--viz-1)" : "var(--viz-2)" } }, f.el, h("p", { class: "unit" }, hours ? `Hours ${KINDS[kind].held}` : `Minutes ${KINDS[kind].held} per patient day`), rows), { dock: true, clear: $("pair").getBoundingClientRect().left, ...(innerWidth >= 700 && { focus: f.input }) });
  }

  /* ---------- the pair ---------- */
  let w = 0, places = 2, pointed = null;
  /** One line of figures under the same three heads: minutes, hours, patient days. The one the bands are drawn by is large, and the hours open the record they come from. */
  const line = (d, v, { main, id, slot } = {}) => {
    const big = v.show === "hours", cell = (is, cls, x) => (is ? h("div", { class: `r ${cls}` }, h("b", {}, x)) : h("p", { class: cls }, x)), time = big && main ? main : hoursOf(d.hours);
    return [cell(!big, "minutes", !big && main ? main : two(d.minutes)), cell(big, "hours", id ? h("button", { type: "button", class: "ev-act", "data-record": slot, "aria-label": `${time} hours ${KINDS[v.kind].held}, record for ${get(id).name}`, onclick: () => record(id) }, time) : time), h("p", { class: "days" }, fmt.n(d.days))];
  };
  /** The sentence to cite: both hospitals, how far apart, the chosen hospitals together, and what is left out. */
  function cite() {
    const v = state.value, A = get(v.hospital), B = get(v.against), t = whose(v), a = A[v.kind], b = B[v.kind], hours = v.show === "hours", both = a?.hours != null && b?.hours != null, fine = (d) => (!hours && d.minutes && places > 2 ? fmt.n(d.minutes, places) : two(d.minutes)), out = hospitals.length - together(hospitals, v.kind).count;
    const part = (r, d) => `${r.name}, ${d?.hours == null ? (r.absent ? "not in Medicare’s psychiatric file" : "nothing published") : `${fine(d)} minutes per patient day (${hoursOf(d.hours, hours ? places : 2)} hours over ${fmt.n(d.days)} patient days)`}`, apart = !both ? "" : ` The two were ${gapOf(a, b, hours)}.`;
    return `Time ${KINDS[v.kind].held} in inpatient psychiatric units, ${DATES}: ${part(A, a)}; ${part(B, b)}.${apart} ${t.name} together: ${two(t.minutes)} minutes per patient day (${hoursOf(t.hours)} hours over ${fmt.n(t.days)} patient days). ${out} of ${hospitals.length} Delaware Valley hospitals have nothing published and are left out. The file counts hours, not patients. ${source.publisher}, ${source.title}, ${release} release.`;
  }
  const gapOf = (a, b, hours) => (hours ? a.hours === b.hours : a.minutes === b.minutes) ? "the same" : `${fmt.n(Math.abs(hours ? a.hours - b.hours : a.minutes - b.minutes), places)} ${hours ? "hours" : RATE} apart`;
  const unitOf = (v) => (v.show === "hours" ? `hours ${KINDS[v.kind].held}` : RATE);
  const whose = (v) => { const n = together(GROUPS[v.group] ? hospitals.filter(GROUPS[v.group].has) : hospitals, v.kind); return { ...n, name: v.group ? `${n.count} ${GROUPS[v.group].says}` : `All ${n.count} hospitals` }; };
  function pair() {
    const v = state.value, hours = v.show === "hours", A = get(v.hospital), B = get(v.against), a = A[v.kind], b = B[v.kind], both = a?.hours != null && b?.hours != null, g = !both ? null : hours ? agree(a.hours, b.hours, { least: 2, most: 2 }) : agree(a.minutes, b.minutes, { least: 2, most: 3 });
    places = g?.decimals ?? (2);
    const shown = (d) => (d?.hours == null ? null : hours ? hoursOf(d.hours, places) : d.minutes && places > 2 ? fmt.n(d.minutes, places) : two(d.minutes)), held = document.activeElement?.closest?.("#pair button")?.dataset, had = held && (held.slot ? `[data-slot=${held.slot}]` : `[data-record=${held.record}]`);
    const block = (r, d, slot, cls) => h("div", { class: `one ${cls}` }, h("h2", {}, h("button", { type: "button", class: "k-word", "data-slot": slot, "aria-haspopup": "dialog", "aria-expanded": "false", onclick: (e) => choose(slot, e.currentTarget) }, r.name)), ...(d?.hours == null ? [h("p", { class: "lack" }, r.absent ? "Not in Medicare’s psychiatric file" : `Not published for ${YEAR}`, " ", r.absent ? null : h("button", { type: "button", class: "ev-act", "data-record": cls, "aria-label": `Record for ${r.name}`, onclick: () => record(r.id) }, "Record"))] : line(d, v, { main: shown(d), id: r.id, slot: cls })));
    const apart = !both ? "Cannot compare" : g.same === "exactly" ? "The same" : gapOf(a, b, hours), far = !both ? "unavailable" : g.same === "exactly" ? "the same" : fmt.n(Math.abs(hours ? a.hours - b.hours : a.minutes - b.minutes), places);
    $("pair").replaceChildren(h("div", { class: "one heads" }, h("span"), h("span", { class: "minutes" }, "Minutes per patient day"), h("span", { class: "hours" }, `Hours ${KINDS[v.kind].held}`), h("span", { class: "days" }, "Patient days")), block(A, a, "hospital", "a"), block(B, b, "against", "b"), h("div", { id: "apart", class: "one" }, h("h2", {}, "Apart"), h("b", { class: `${hours ? "hours" : "minutes"}${both && g.same !== "exactly" ? "" : " word"}` }, far)));
    if (had) $("pair").querySelector(had)?.focus({ preventScroll: true });
    return `${KINDS[v.kind].word} time. ${A.name}: ${shown(a) ?? "no figure"}. ${B.name}: ${shown(b) ?? "no figure"}. ${unitOf(v)}. ${apart}`;
  }
  /** Under the pair: all hospitals or a part of them, together. Its name is the word that chooses the part, and the bands show which it is. */
  const groupWord = h("button", { type: "button", id: "group", class: "k-word", "aria-haspopup": "dialog", "aria-expanded": "false" }), all = h("div", { class: "one all" }), at = h("div", { class: "one at", "aria-hidden": "true" }), allHead = h("h2", {}, groupWord); all.append(allHead); $("rest").append(all, at);
  groupWord.onclick = () => { const v = state.value; choice(groupWord, "Which hospitals together", ["", ...Object.keys(GROUPS)].map((id) => { const t = whose({ ...v, group: id }); return [id || "all", v.group === id, t.name, v.show === "hours" ? hoursOf(t.hours) : two(t.minutes), { group: id }]; }), { below: $("rest") }); };
  function rest() {
    const v = state.value, t = whose(v), r = pointed && !page.classList.contains("phone") && !pairOf(v).includes(pointed) ? byId.get(pointed) : null, d = r?.[v.kind]; groupWord.textContent = `${t.name} together`; all.replaceChildren(allHead, ...line(t, v));
    $("rest").classList.toggle("pointing", !!r); at.replaceChildren(...(r ? [h("h2", {}, r.name), ...(d.hours === null ? [h("p", { class: "lack" }, `Not published for ${YEAR}`)] : line(d, v))] : []));
  }
  function point(id, fromList) { pointed = id; art.light(id); rest(); if (!fromList) table.point(id); }

  /* ---------- the whole ---------- */
  /** The two shapes of the same hours: long and thin over short and thick, or the two in one thickness. Always the same picture. */
  const icon = (shape) => s("svg", { width: 30, height: 20, "aria-hidden": "true" }, (shape === "hours" ? [[0, 6, 6], [10, 30, 6]] : [[0, 30, 2], [6, 13, 14]]).map(([y, width, height]) => s("rect", { y, width, height })));
  $("shape").append(...[["minutes", "Minutes per patient day"], ["hours", "Hours in the year"]].map(([id, t]) => h("button", { type: "button", "data-show": id, onclick: () => go({ show: id }) }, icon(id), t)));
  function draw(travel) {
    w = page.clientWidth; if (w < 240) return ""; // not laid out yet: the observer below draws it
    const v = state.value, W = w, phone = W < 700, full = W >= 1240, side = phone ? 20 : W < 1000 ? 40 : Math.round(W * .07), left = phone ? side : side + Math.ceil(art.nameWidth(hospitals, full)) + 12, right = W - side - (phone ? 44 : 52), t = whose(v);
    page.className = `${v.show === "hours" ? "by-hours " : ""}${phone ? "phone" : !full ? "tight" : ""}${travel && w ? " glide" : ""}`; page.style.setProperty("--side", `${side}px`); page.style.setProperty("--left", `${left}px`);
    const box = { width: W, left, right, phone, full, pooled: t.minutes, whose: v.group ? `the ${t.count} highlighted` : `all ${t.count} hospitals`, ten: phone ? 50 : 10, none: { zero: `No ${KINDS[v.kind].noun} hours`, lost: "Not published" } };
    $("kind").textContent = KINDS[v.kind].word; $("title").textContent = "time in psychiatric units"; $("scope").textContent = `${together(hospitals, v.kind).count} of ${hospitals.length} Delaware Valley hospitals, ${YEAR}`; document.title = `${KINDS[v.kind].word} time in psychiatric units`;
    for (const b of $("shape").children) b.setAttribute("aria-pressed", String(b.dataset.show === v.show));
    box.plan = art.lay(hospitals, v.kind, v.show, box); art.key($("key"), { shape: v.show, box, held: KINDS[v.kind].held }); const said = pair(); rest();
    if (!phone) {
      const y0 = $("bands").getBoundingClientRect().top - page.getBoundingClientRect().top, pw = Math.min(W < 1100 ? 420 : full ? 560 : 500, W - side - left - 150), px = W - side - pw; page.style.setProperty("--pw", `${pw}px`); page.style.setProperty("--px", `${px}px`);
      // clear of every band with any pair. Where there is room it is clear in both shapes, and stands still when they change; where there is little it moves up to the short bands
      let top = 0; for (const kind of Object.keys(KINDS)) for (const shape of full ? ["minutes", "hours"] : [v.show]) { const p = art.lay(hospitals, kind, shape, box); for (const a of p.at.values()) if (left + a.len + 100 > px) top = Math.max(top, a.y + a.high); }
      const py = y0 + top + (full ? 58 : 26), my = py + $("pair").offsetHeight + 26; page.style.setProperty("--py", `${py}px`); page.style.setProperty("--my", `${my}px`); box.low = my + $("rest").offsetHeight - y0; box.wall = px - 24; box.wallY = top + 40;
    }
    art.draw({ rows: hospitals, kind: v.kind, shape: v.show, box, chosen: pairOf(v), lit: GROUPS[v.group]?.has, travel, places });
    acts.changed(!state.isDefault()); return said;
  }

  feed(); draw(true); if (state.value.list) shelf(true);
  state.subscribe((v, changed) => {
    if (changed?.length === 1 && changed[0] === "sort") return acts.changed(!state.isDefault());
    feed(); if (!changed || changed.some((c) => !["list", "sort", "record"].includes(c))) announce(draw(true)); else acts.changed(!state.isDefault()); shelf(!changed);
  });
  new ResizeObserver(() => requestAnimationFrame(() => { if (page.clientWidth !== w) draw(false); })).observe(page);
  ready();
} catch (e) { fail(e); }
