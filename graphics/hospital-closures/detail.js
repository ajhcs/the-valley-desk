// The opened hospital: who it was, both notices side by side, why a day is uncertain on its own figure, and where else births were on record.
import { h } from "../shared/page.js";
import { say, gapMark } from "../shared/evidence.js";
import { link, openSheet } from "../shared/corner.js";
import { SERVICES, LABEL, when } from "./data.js";

export const span = (c) => (c.lo === c.hi ? `${c.hi}` : `${c.lo}–${c.hi}`), unit = (c) => (c.lo === c.hi && c.hi === 1 ? "day" : "days"), days = (c) => `${span(c)} ${unit(c)}`;
const ENDED = { inpatient: "Inpatient care", emergency: "Emergency care", maternity: "Births" };

/** The service with the most to say first: births if they ended with the hospital, then the one the two counts change least. */
export function sentence(v) {
  const ls = v.slots.filter((l) => l.data), moved = (l) => l.data.again > 0, lead = ls.find((l) => l.s === "maternity") ?? ls.find(moved) ?? ls[0], other = ls.filter((l) => l !== lead).sort((a, b) => moved(a) - moved(b) || b.data.last.hi - a.data.last.hi)[0];
  const tail = (l) => (moved(l) ? say`${days(l.data.first)} after the first public notice and ${days(l.data.last)} after the last` : say`${days(l.data.last)} after the one dated notice`);
  if (other && days(other.data.first) === days(lead.data.first) && days(other.data.last) === days(lead.data.last)) return say`${ls.length === 3 ? "Births, emergency and inpatient care" : "Emergency and inpatient care"} at ${document.createTextNode(v.name)} ended ${tail(lead)}.`;
  const p = (l, at) => say`${ENDED[l.s]}${at ? document.createTextNode(` at ${v.name}`) : null} ended ${!at && moved(l) && moved(lead) ? say`${days(l.data.first)} after the first, ${days(l.data.last)} after the last` : tail(l)}.`;
  return other ? say`${p(lead, true)} ${p(other)}` : p(lead, true);
}

/** The table in one passage, for Source: every service, both notices, the last day, each with its year. */
export function quote(v) {
  const full = { inpatient: "Beds", emergency: "Emergency care", maternity: "Births" }, on = (c) => when(c, true);
  const parts = v.slots.map((l) => (l.none ? `${full[l.s]}: not in the record` : l.gone ? `${full[l.s]}: ended before the notice, ${l.gone}` : `${full[l.s]}: ${l.data.again ? `${days(l.data.first)} after the first public notice (${on(l.data.first.word)}) and ${days(l.data.last)} after the last (${on(l.data.last.word)})` : `${days(l.data.last)} after the one dated notice (${on(l.data.last.word)})`}, last day ${on(l.data.day)}`));
  return `Warning before services ended at ${v.full}, closed ${v.year}. ${parts.join(". ")}.${v.slots.some((l) => l.data && (l.data.last.lo !== l.data.last.hi || l.data.first.lo !== l.data.first.hi)) ? " Two figures are the fewest and the most days, where a date is uncertain." : ""}`;
}

/** Fills the section. more is called by the button that shows births elsewhere. */
export function fill(box, v, more) {
  const on = (text, from, year) => { const t = when(text, year); return from?.[0] ? h("a", { href: from[0].url, target: "_blank", rel: "noopener", title: `${from[0].title}, ${from[0].publisher}` }, t) : t; };
  const far = (c) => c.hi.slice(0, 4) !== v.year, cell = (c, l) => h("td", {}, l.data.why && c.lo !== c.hi ? h("button", { type: "button", class: "ev-act range", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-label": `${days(c)}. Why the day is uncertain`, onclick: (e) => openSheet(e.currentTarget, reason(v, l), { keys: false, focus: undefined }) }, h("b", {}, days(c))) : h("b", {}, days(c)), " ", on(c.word, c.from, far(c.word)));
  const rows = SERVICES.map((k) => {
    const l = v.slots.find((x) => x.s === k), head = h("th", { scope: "row" }, LABEL[k]);
    if (l?.data) return h("tr", { "data-row": k }, head, cell(l.data.first, l), cell(l.data.last, l), h("td", {}, on(l.data.day, l.data.end, far(l.data.day))));
    if (l?.gone && !l.none) return h("tr", { "data-row": k }, head, h("td", { colspan: 2 }, "ended before the notice"), h("td", {}, l.end[0] ? h("a", { href: l.end[0].url, target: "_blank", rel: "noopener", title: `${l.end[0].title}, ${l.end[0].publisher}` }, l.gone) : l.gone));
    return h("tr", { "data-row": k }, head, h("td", { colspan: 3 }, h("span", { class: "lost" }, gapMark("unreported", 14), "not in the record")));
  });
  const near = v.elsewhere ? h("button", { type: "button", id: "near", class: "k-word", "aria-haspopup": "dialog", "aria-expanded": "false", onclick: more }, `Births elsewhere, ${v.elsewhere.when}`) : null, e = v.elsewhere;
  box.replaceChildren(
    h("div", { class: "tale" }, h("header", { class: "who" }, h("h2", {}, `${v.full}, ${v.year}`), h("p", {}, `${v.ran.word}: ${v.ran.name.replace(/ \(.*\)$/, "")}${v.ran.also ? `, ${v.ran.also}` : ""}`))),
    h("div", { class: "facts" }, h("table", {}, h("thead", {}, h("tr", {}, ["Service", "First public notice", "Last notice", "Last day"].map((t) => h("th", { scope: "col" }, t)))), h("tbody", {}, rows)), near ? h("div", { class: "other" }, near, h("p", {}, `on record at ${e.on.length} hospitals${e.unknown.length ? `, not at ${e.unknown.length}` : ""}`)) : null));
}

/** Why a figure has two ends: opened from the figure itself. */
const reason = (v, l) => h("div", { class: "reason", role: "dialog", "aria-label": `${LABEL[l.s]}, ${v.name}: why the day is uncertain`, "data-why": l.s }, h("h2", {}, `${LABEL[l.s]}, last day ${when(l.data.day, true)}`), h("p", {}, l.data.why.map((x) => (x instanceof Node ? x.cloneNode(true) : x))));

/** Three lists, because the record knows three different things. */
export function elsewhere(v) {
  const e = v.elsewhere, part = (head, rows, cls) => (rows.length ? h("section", { class: cls }, h("h3", {}, head, h("span", {}, String(rows.length))), h("ul", {}, rows.map((r) => h("li", {}, h("span", {}, r.name), h("span", {}, r.county), r.url ? link(r.text, r.url) : r.text)))) : null);
  return h("div", { id: "elsewhere", role: "dialog", "aria-label": `Births at other hospitals, ${e.when}` }, h("h2", {}, `Births at other hospitals, ${e.when}`), part(`On record in ${e.year}, or until later`, e.on, "is-on"), part(`${e.year} not in the record`, e.unknown, "is-lost"), part("Stopped before", e.before, "is-out"), e.read ? h("p", { class: "read" }, link(e.read.title, e.read.url), ` ${e.read.publisher}, ${when({ lo: e.read.on, hi: e.read.on }, true)}`) : null);
}
