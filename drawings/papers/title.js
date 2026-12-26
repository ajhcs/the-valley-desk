// The words at the top: the two institutions, the years, and the figures in columns. Every name is a word that can be changed.
import { h, s, fmt } from "../shared/page.js";
import { openSheet, closeSheet, find } from "../shared/corner.js";
import { answer, say, figure } from "../shared/evidence.js";
import { short, full } from "./publishers.js";

const plain = (t) => String(t).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export const papers = (n, more = "") => (n ? `${fmt.n(n)} ${more}${n === 1 ? "paper" : "papers"}` : `no ${more}papers`);
/** A ratio, to two decimals wherever it is written: the title, the drawing and the list say the same. */
export const ratio = (v) => `${fmt.n(v, 2)}×`;
/** An expected count is written in whole papers from 20 up; under that a decimal is kept, so that the ratio beside it still follows. The sum behind it is exact. */
export const usual = (v) => (v > 0 && v < .05 ? "<0.1" : fmt.n(v, v >= 20 ? 0 : 1));
export const exact = (v) => (v > 0 && v < .005 ? "<0.01" : fmt.n(v, 2));

/**
 * title({ choose, swap, clear, read, compare, open, rows, years, sum }) -> { el, set(view), box() }
 * sum() gives the numbers an expected count is made of: [[sign, name, value], ...].
 * rows(which) gives what the sheet of the first, second or compared institution lists: [{ id, note, off, by }], by the units that count with it.
 */
export function title({ count: countOf, choose, swap, clear, read, compare, open, rows, years, sum }) {
  const word = (which, label) => { const b = h("button", { type: "button", class: "k-word field", "data-field": which, "aria-haspopup": "dialog", "aria-expanded": "false" }); b.addEventListener("click", () => sheet(b, which, label)); return b; };
  const act = (id, label, path, run) => h("button", { type: "button", class: "small-act", "data-do": id, "aria-label": label, title: label, onclick: run }, s("svg", { width: 18, height: 18, viewBox: "0 0 18 18", "aria-hidden": "true" }, s("path", { d: path })));
  const one = word("institution", "Institution"), two = word("partner", "Partner"), three = word("vs", "Compare with");
  const turn = act("swap", "Swap the two institutions", "M3 6H15M11.5 2.5L15 6L11.5 9.5M15 12H3M6.5 8.5L3 12L6.5 15.5", swap), gone = act("clear", "Clear the partner", "M4 4L14 14M14 4L4 14", clear);
  const who = h("span", { class: "who" }, h("span", { class: "lead" }), h("span", {}, one), " ", h("span", {}, "and ", two), " ", h("span", { class: "acts" }, turn, gone));
  const col = (cls, attrs = {}) => h("button", { type: "button", class: `fig ${cls}`, ...attrs }, h("b", {}), " ", h("span", {}));
  const count = col("by", { "data-by": "papers" }), size = col("size", { "aria-haspopup": "dialog", "aria-expanded": "false" }), times = col("other", { "data-by": "size" }), bar = h("i", { class: "bar", "aria-hidden": "true" }), row = h("span", { class: "row-name" });
  for (const b of [count, times]) b.addEventListener("click", () => read(b.dataset.by));
  size.addEventListener("click", () => openSheet(size, h("div", { class: "sum", role: "dialog", "aria-label": "Expected papers" }, h("table", {}, sum().map(([sign, name, v]) => h("tr", {}, h("td", {}, sign), h("th", { scope: "row" }, name), h("td", {}, v)))))));
  /** What is counted between two institutions: papers or clinical studies. The word stands in the title, or in the line under it when a place is chosen. */
  const kind = h("button", { type: "button", class: "k-word kind", "data-field": "what", "aria-haspopup": "dialog", "aria-expanded": "false" });
  kind.addEventListener("click", () => openSheet(kind, h("div", { role: "dialog", "aria-label": "What is counted" }, countOf.rows().map(([id, name, on]) => h("button", { type: "button", class: "k-row", "data-what": id, "aria-pressed": String(on), onclick: () => { closeSheet(true); countOf.set(id); } }, name)))));
  const line = answer({ small: true }), list = h("button", { type: "button", class: "ev-act open-list", "aria-expanded": "false", onclick: (event) => { event.currentTarget.setAttribute("aria-expanded", "true"); open(event); } }), when = h("button", { type: "button", class: "k-word when", "data-field": "years", "aria-haspopup": "dialog", "aria-expanded": "false" }), region = h("span", { class: "region" }), what = h("span", { class: "what" });
  when.addEventListener("click", () => yearSheet());
  const end = act("unvs", "Stop comparing", "M4 4L14 14M14 4L4 14", () => compare("")), cells = [0, 1, 2].map(() => h("b", {})), part = h("div", { class: "part" }, h("span", {}, "of these"), " ", h("b", {}), " ", h("span", {}));
  const than = h("div", { class: "than" }, h("span", { class: "vs-name" }, s("svg", { width: 20, height: 14, viewBox: "0 0 20 14", "aria-hidden": "true" }, s("path", { d: "M3 7H17" }), s("rect", { x: 0, y: 0, width: 4, height: 14 }), s("rect", { x: 16, y: 0, width: 4, height: 14 })), h("span", { class: "with" }, "Compare with "), three, end), ...cells.flatMap((c) => [" ", c]));
  const figs = h("div", { class: "figs" }, row, count, " ", size, " ", times, bar, part, than), sub = h("p", { class: "sub" }, what, when);
  const el = h("header", { class: "top" }, h("h2", {}, region, who), " ", sub, figs, h("div", { class: "says" }, line.el, list));

  /** The first and the last year, each on its own line. The later follows the earlier, and the other way about. */
  function yearSheet() {
    const box = h("div", { class: "yearly", role: "dialog", "aria-label": "Years" });
    const draw = (focus) => { const { all, from, to, last } = years.now(); box.replaceChildren(...[["From", from, (y) => years.set(y, Math.max(y, to))], ["To", to, (y) => years.set(Math.min(y, from), y)]].map(([name, on, run]) => h("div", { class: "yr", role: "group", "aria-label": name }, h("span", {}, name), all.map((y) => h("button", { type: "button", class: "k-row", "data-key": `${name}${y}`, "aria-pressed": String(y === on), onclick: () => { run(y); draw(`${name}${y}`); } }, String(y))))), h("p", {}, `${all.at(-1)} runs to ${last}`)); if (focus) box.querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true }); };
    draw(); openSheet(when, box);
  }
  /** One institution out of all of them, found by its name, a former or shorter one, or a hospital or school that counts with it. */
  function sheet(by, which, label) {
    const all = rows(which), any = which === "vs" ? "No comparison" : which === "partner" ? "Any partner" : "Any institution", box = find({ placeholder: "Find an institution, hospital or school", "aria-label": label }), body = h("div", {});
    const go = (id) => { closeSheet(true); ({ institution: () => choose({ institution: id }), partner: () => choose({ partner: id }), vs: () => compare(id) })[which](); };
    const draw = () => {
      const ask = plain(box.input.value).split(" ").filter(Boolean), found = [];
      for (const r of all) {
        const own = ` ${plain(`${full(r.id)} ${short(r.id)} ${r.also}`)}`, unit = r.units.find((u) => ask.length && ask.every((w) => ` ${plain(u)}`.includes(` ${w}`)));
        const mine = ask.every((w) => own.includes(` ${w}`)); if (ask.length && !unit && !mine) continue;
        // its own name goes before a school or hospital that only counts with it
        found.push([!ask.length ? 0 : [full(r.id), short(r.id)].some((x) => plain(x).startsWith(ask.join(" "))) ? 0 : mine ? 1 : 2, h("button", { type: "button", class: "k-row inst-row", "data-id": r.id, "aria-pressed": String(!!r.on), disabled: r.off || null, onclick: () => go(r.id) }, h("span", {}, full(r.id), unit && !mine ? h("span", { class: "unit" }, `includes ${unit}`) : null), h("span", { class: "n" }, r.note))]);
      }
      const out = found.map((x, i) => [...x, i]).sort((a, b) => a[0] - b[0] || a[2] - b[2]).map((x) => x[1]);
      body.replaceChildren(...(ask.length ? [] : [h("button", { type: "button", class: "k-row", "data-id": "", "aria-pressed": String(!all.some((r) => r.on)), onclick: () => go("") }, any)]), ...(out.length ? out : [h("p", { class: "k-none" }, `No institution here matches “${box.input.value.trim()}”`)]));
    };
    box.input.addEventListener("input", draw); box.input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); body.querySelector(".inst-row:not(:disabled)")?.click(); } });
    draw(); openSheet(by, h("div", { class: "insts", role: "dialog", "aria-label": label }, box.el, body), { focus: box.input });
  }

  let used = "";
  return { el, box: () => el.getBoundingClientRect(), focus: () => one.focus({ preventScroll: true, focusVisible: false }),
    /** { title, one, two, what, when, by: "papers" | "size", shared: [n, label], size: [..], times: [..], row, sum, still, line, list, part, vs: { name, id, cells } | null } */
    set(v) {
      const put = (n, x) => { if (Array.isArray(x)) { const sign = x.map((y) => (y === kind ? v.kind : y)).join("|"); if (n.dataset.sign === sign && n.contains(kind)) return; n.dataset.sign = sign; kind.textContent = v.kind; kind.setAttribute("aria-label", `${v.kind}. Change what is counted`); const had = document.activeElement === kind; n.replaceChildren(...x); if (had) kind.focus({ preventScroll: true }); } else if (x instanceof Node) n.replaceChildren(x); else if (n.textContent !== x || n.firstElementChild) n.textContent = x; }, fill = (b, x) => { b.hidden = !x; if (x) { put(b.firstChild, x[0]); put(b.lastChild, x[1] ?? ""); b.classList.toggle("wordy", !/\d/.test(x[0])); } };
      put(who.firstChild, v.lead ?? "Naming "); put(one, v.one); put(two, v.two); const at = (x) => (Array.isArray(x) ? x.map((y) => (y === "*" ? kind : y)) : x ?? ""); put(region, at(v.title)); put(what, at(v.what)); put(row, v.row ?? "");
      one.setAttribute("aria-label", v.hasOne ? `First institution, ${v.one}. Change` : "Any institution. Choose one"); two.setAttribute("aria-label", v.hasTwo ? `Second institution, ${v.two}. Change` : "Any partner. Choose one");
      turn.hidden = !v.hasTwo; gone.hidden = !v.hasOne; const l = v.hasTwo ? `Clear ${v.two}` : `Clear ${v.one}`; gone.setAttribute("aria-label", l); gone.title = l;
      fill(count, v.shared); fill(size, v.size); fill(times, v.times); size.disabled = !v.sum; size.classList.toggle("opens", !!v.sum);
      times.classList.toggle("shaky", !!v.shaky); for (const b of [count, times]) { const on = b.dataset.by === v.by; b.disabled = !!v.still; if (v.still) { b.removeAttribute("aria-pressed"); b.removeAttribute("title"); } else { b.setAttribute("aria-pressed", String(on)); b.title = b === count ? "Band width: shared papers" : "Band width: times expected"; } }
      figs.classList.toggle("is-still", !!v.still); figs.classList.toggle("named", !!v.row); row.hidden = !v.row; region.hidden = !v.title; el.classList.toggle("at-rest", !!v.title); el.classList.toggle("counting", !!v.counting);
      part.hidden = !v.part; if (v.part) { put(part.children[1], v.part[0]); put(part.lastChild, v.part[1]); }
      than.hidden = !v.vs; if (v.vs) { put(three, v.vs.name); than.classList.toggle("on", !!v.vs.id); cells.forEach((c, i) => put(c, v.vs.cells?.[i] ?? "")); cells[2].classList.toggle("shaky", !!v.vs.shaky); end.hidden = !v.vs.id; }
      line.set(v.line ?? say``); line.el.hidden = !v.line; when.hidden = !v.when; if (v.when) put(when, v.when); when.setAttribute("aria-label", `${v.when}. Change the years`); sub.hidden = !v.what && !v.when; list.hidden = !v.list; if (v.list) put(list, v.list); list.parentElement.hidden = !v.line && !v.list;
      const on = v.by === "size" ? times : count; if (!v.still) { bar.style.left = `${on.offsetLeft}px`; bar.style.top = `${on.offsetTop + on.offsetHeight + 2}px`; bar.style.width = `${on.offsetWidth}px`; } if (!used) { bar.style.transition = "none"; void bar.offsetWidth; requestAnimationFrame(() => (bar.style.transition = "")); } used = v.by;
    } };
}
export { say, figure };
