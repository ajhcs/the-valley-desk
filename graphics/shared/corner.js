import { selectionUrl } from "./edition.js";
// The corner icons, the changeable word, the sheet both open on, and the address that puts itself right.
import { h, announce } from "./page.js";
import { icon } from "./icons.js";

/* ---------- the sheet ---------- */
let now = null;
/* A page that draws its words anew puts another button where the one that was pressed stood. The sheet belongs to the word, so it follows: the button with the same id or data-key, or the one under the hand when a copy passes its press on to the button it was copied from. */
const heir = (by) => { if (by.isConnected) return by; const { id } = by, key = by.dataset?.key; return (id && document.getElementById(id)) || (key && document.querySelector(`:is(button, [role="button"])[data-key="${CSS.escape(key)}"]:not(.k-sheet *)`)) || null; };
let hand = null; // the control a real press has just gone to
addEventListener("click", (e) => { if (e.isTrusted) hand = e.target.closest?.("button, a, [role=button], [tabindex]") ?? null; }, true);
/** The word the open sheet stands at, as it is in the page now. */
const tied = () => { if (now && !now.by.isConnected) { const next = heir(now.by); if (next) { now.by = next; next.setAttribute("aria-expanded", "true"); } } return now?.by; };
/* One press of a key does one thing. A choice made on keydown gives the word its focus back while the key is still down, and the rest of that press would then open the sheet again. */
let down = null, spent = 0; const over = () => { down = null; spent = 0; }, stop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, isSpent = () => spent && performance.now() - spent < 1500; // the time limit is for a release that never arrives
addEventListener("keydown", (e) => { if (e.key !== "Enter" && e.key !== " ") return; if (!e.repeat) { down = e; spent = 0; } else if (isSpent()) { spent = performance.now(); stop(e); } }, true);
addEventListener("keyup", (e) => { if (e.key === "Enter" || e.key === " ") setTimeout(over); }, true); addEventListener("blur", over); addEventListener("pointerdown", over, true);
addEventListener("click", (e) => { if (isSpent() && e.isTrusted && e.detail === 0) stop(e); }, true);
const spend = () => { if (!down) return; spent = performance.now(); if (down.eventPhase) down.preventDefault(); };
/** A choice often makes the page draw the word anew a moment after it got the focus. The focus then goes to its successor, unless it has gone elsewhere. */
let watch = null, tired;
function mind(by, ring) {
  watch?.disconnect(); clearTimeout(tired); const lost = () => document.activeElement === document.body || !document.activeElement, end = () => { watch?.disconnect(); watch = null; };
  watch = new MutationObserver(() => { if (by.isConnected) return; if (!lost()) return end(); const next = heir(by); if (next) { by = next; by.focus({ preventScroll: true, focusVisible: ring }); } });
  watch.observe(document.body, { childList: true, subtree: true }); tired = setTimeout(end, 2000);
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), quiet = { preventScroll: true, focusVisible: false };
export const sheetOpen = (by) => !!now && (!by || tied() === (heir(by) ?? by));
/** back: focus goes to the control that opened the sheet, with its ring when a key did it. */
export function closeSheet(back = false, ring = false) {
  if (!now) return; const by = tied(), { el, made, onclose, eye } = now, inside = el.contains(document.activeElement); eye.disconnect(); now.size?.disconnect(); now = null;
  if (made) el.remove(); else el.hidden = true; by.setAttribute("aria-expanded", "false"); spend(); if (back || inside) { by.focus({ preventScroll: true, focusVisible: ring }); mind(by, ring); } onclose?.();
}
/**
 * openSheet(button, element, { align: "start" | "middle" | "end", below, clear, over, dock, focus, keys, onclose })
 * Under the word (or under below), its rows in line with the word, and left of clear. over: above the corner, its right edge on the page margin. dock: along the foot of a phone, so the drawing stays in view.
 * A second press closes it. Returns whether it is open. A button that is no longer in the page is replaced by its successor, see heir above.
 */
export function openSheet(by, el, o = {}) {
  if (!by.isConnected) by = heir(by) ?? (hand?.isConnected ? hand : by); if (!by.isConnected) console.warn("openSheet: the word is not in the page. Give it an id or data-key that stays when it is drawn anew."); if (now && tied() === by) { closeSheet(true); return false; } closeSheet();
  const made = !el.isConnected; if (made) document.body.append(el); el.hidden = false; el.classList.add("k-sheet"); el.tabIndex = -1; by.setAttribute("aria-expanded", "true"); now = { by, el, o, made, onclose: o.onclose, stated: !!el.querySelector(`button.k-row:is(${STATE})`), fresh: true }; const mine = now; mine.eye = new MutationObserver(() => { mine.fresh = true; }); mine.eye.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "disabled", "class", "style"] }); place();
  const first = o.focus === undefined ? el.querySelector('button:is([aria-selected="true"], [aria-checked="true"], [aria-pressed="true"], [aria-current="true"])') ?? el : o.focus; first?.focus({ preventScroll: true, focusVisible: by.matches(":focus-visible") }); return true;
}
function place() {
  const by = tied(), { el, o } = now, inList = !!by.closest(".ev-list"), all = document.documentElement.clientWidth, W = inList ? all : Math.min(all, document.body.clientWidth), H = innerHeight, phone = W < 700, b = by.getBoundingClientRect(), s = el.style;
  s.position = (phone && o.dock) || inList || by.closest(".k-held") ? "fixed" : "absolute"; s.left = s.top = "0"; s.maxHeight = ""; s.width = phone ? `${W - 24}px` : "";
  const size = parseFloat(getComputedStyle(by).fontSize), foot = (o.below ?? by).getBoundingClientRect().bottom + 8 + size * .16, w = el.offsetWidth, under = H - foot - 12; let x, room, up = !!o.over;
  if (o.over) { const e = (by.parentElement.lastElementChild ?? by).getBoundingClientRect(); x = e.right - (e.width - 20) / 2 + 1 - w; room = b.top - 20; }
  else if (phone && o.dock) { room = H * .72; }
  else { x = o.align === "middle" ? (b.left + b.right - w) / 2 : o.align === "end" ? b.right + 21 - w : b.left - 21; up = b.top - 20 > under && (under < 240 || (under < 380 && el.offsetHeight > under && b.top - 20 >= Math.min(el.offsetHeight, under * 1.4))); room = up ? b.top - 20 : under; if (o.clear) x = Math.min(x, o.clear - w - 10); }
  const rows = [...el.querySelectorAll(".k-row")]; // half a row says there is more
  if (el.offsetHeight > room) { const t = el.getBoundingClientRect().top, cut = rows.map((r) => r.getBoundingClientRect()).map((r) => r.top - t + r.height / 2).filter((y) => y <= room).at(-1); s.maxHeight = `${Math.max(140, cut ?? room)}px`; }
  const tall = el.offsetHeight, at = el.getBoundingClientRect(), y = phone && o.dock ? H - tall - 12 : up ? b.top - 8 - tall : foot;
  s.left = `${(phone ? 12 : clamp(x, 12, W - w - 12)) - at.left}px`; s.top = `${y - at.top}px`;
  // a sheet above its word stays on the word when a search makes it shorter or longer
  now.size?.disconnect(); if (up) { let had = tall; const mine = now; mine.size = new ResizeObserver(() => { const is = el.offsetHeight; if (now !== mine || is === had) return; s.top = `${parseFloat(s.top) + had - is}px`; had = is; }); mine.size.observe(el); }
}
const outside = (e) => now && !now.el.contains(e.target) && !tied().contains(e.target);
addEventListener("pointerdown", (e) => {
  if (!outside(e)) return; const by = now.by; closeSheet();
  addEventListener("pointerup", () => setTimeout(() => { if (!now && document.activeElement === document.body && by.isConnected) by.focus(quiet); }, 60), { once: true });
}, true);
addEventListener("keydown", (e) => {
  if (!now) return; if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); return closeSheet(true, true); }
  if (now.o.keys === false || !now.el.contains(document.activeElement)) return;
  const every = [...now.el.querySelectorAll("button:is(.k-row, .k-item):not(:disabled)")].filter((b) => b.checkVisibility()), all = typed(e.target) ? matching(every) : every, i = all.indexOf(document.activeElement), n = all.length, to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i < 0 ? n - 1 : i - 1, ArrowLeft: i < 0 ? n - 1 : i - 1, Home: 0, End: n - 1 }[e.key];
  if (n && to !== undefined) { e.preventDefault(); all[(to + n) % n].focus(); }
}, true);
/* While something is typed, Enter and the arrows go to what was found. A row that does something else ("Take out Cooper") is never among it: it has k-act, or it lacks the pressed, selected, checked or current state that the others carry. */
const typed = (n) => !!n?.matches?.(".k-find input") && !!n.value.trim(), STATE = "[aria-pressed], [aria-selected], [aria-checked], [aria-current]";
const matching = (all) => { now.stated ||= !!now.el.querySelector(`button.k-row:is(${STATE})`); return all.filter((b) => !b.matches(".k-act") && (!now.stated || b.matches(STATE))); };
addEventListener("keydown", (e) => { // after the page's own listeners: only where the page has left Enter alone
  if (!now || e.key !== "Enter" || e.defaultPrevented || e.repeat || e.isComposing || now.o.keys === false || !now.el.contains(e.target) || !typed(e.target)) return;
  e.preventDefault(); const sheet = now, line = e.target, asked = line.value, first = () => matching([...now.el.querySelectorAll("button:is(.k-row, .k-item):not(:disabled)")].filter((b) => b.checkVisibility()))[0], press = () => first()?.click();
  const says = (b) => { const t = b.textContent.toLowerCase(); return asked.toLowerCase().trim().split(/\s+/).every((w) => t.includes(w)); }; if (sheet.fresh || !first() || says(first())) return press();
  // the page has not answered these letters yet, so the rows are still those of the last ones: wait for it
  const until = performance.now() + 3000, wait = () => { if (now !== sheet || line.value !== asked || document.activeElement !== line) return; if (sheet.fresh) press(); else if (performance.now() < until) setTimeout(wait, 30); }; wait();
});
addEventListener("input", (e) => { if (now && now.el.contains(e.target) && e.target.matches(".k-find input")) now.fresh = false; }, true);
addEventListener("focusout", (e) => { if (now && e.relatedTarget && !now.el.contains(e.relatedTarget) && !tied().contains(e.relatedTarget)) closeSheet(); });
let wide = innerWidth; addEventListener("resize", () => { if (innerWidth !== wide) { wide = innerWidth; closeSheet(); } });

/** The first line of a long list, to type into. Attributes and listeners go on the input. */
export function find(attrs) { const input = h("input", { type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", ...attrs }); return { input, el: h("div", { class: "k-find" }, icon("search", { size: 20 }), input) }; }

/* ---------- the source ---------- */
const TERMS = { cite: "Cite", from: "From", counted: "Counted", marks: "Marks", credit: "Credit" };
/** { cite, from, counted, marks, credit }: each a list of paragraphs. A paragraph is text, a node, a list of both, or { mark, text }.
 * cite: the answer as one or two plain sentences that stand alone, with the unit, the place, the dates, what is left out and the publisher. It gets a control that copies it. */
export function sourceSheet(parts) {
  const line = (x) => (x.mark ? h("p", { class: "k-marked" }, x.mark, h("span", {}, x.text)) : x instanceof Node && /^(UL|P)$/.test(x.tagName) ? x : h("p", {}, x));
  const quote = (t) => { const b = h("button", { type: "button", class: "k-cite-copy", "aria-label": "Copy the citation", onclick: async () => { const ok = await copy(t, b); announce(ok ? "Citation copied" : "The citation could not be copied"); if (ok) b.replaceChildren(icon("check", { size: 20 })); } }, icon("copy", { size: 20 })); return h("p", { class: "k-quote" }, h("span", {}, t), b); };
  return h("div", { class: "k-source", role: "dialog", "aria-label": "Source" }, h("dl", {}, Object.entries(TERMS).map(([k, term]) => { if (k === "cite") return parts.cite ? h("div", { class: "k-cite" }, h("dt", {}, term), h("dd", {}, quote([parts.cite].flat().filter(Boolean).join(" ")))) : null; const all = [parts[k]].flat().filter(Boolean); return all.length ? h("div", { class: `k-${k}` }, h("dt", {}, term), h("dd", {}, all.map(line))) : null; })));
}
export const link = (text, href) => h("a", { href, target: "_blank", rel: "noopener" }, text);
/** Several publications, one to a line: [[text, href, publisher], ...], the publisher only where it differs. */
export const links = (list) => h("ul", {}, list.map(([text, href, by]) => h("li", {}, link(text, href), by ? ` ${by}` : null)));

/* ---------- the corner ---------- */
/** Works over plain http on the local network too, where the clipboard is closed to scripts. */
async function copy(text, back) {
  try { await navigator.clipboard.writeText(text); return true; } catch { const t = h("textarea", { style: { position: "fixed", opacity: "0" } }); t.value = text; document.body.append(t); t.select(); const ok = document.execCommand("copy"); t.remove(); back.focus(quiet); return ok; }
}
/**
 * corner({ reset, source, download, held, list }) -> { el, reset, source, list, changed(yes) }
 * list is what list() in ../evidence/evidence.js returns, or several of them: [companies, plans]. With it a List icon stands before Source; with several the icon opens on their names. Without it the corner is as it was.
 * reset and download are functions, source gives the parts for sourceSheet when it is opened. changed says whether there is something to reset.
 */
export function corner({ reset, source, download, held = false, list }) {
  const act = (id, label, run) => h("button", { type: "button", "data-act": id, "data-tip": label, "aria-label": label, onclick: run }, icon(id, { size: 20 })); let timer;
  const undo = act("reset", "Reset", () => { closeSheet(); reset(); }), book = act("source", "Source", () => openSheet(book, sourceSheet(source()), { over: true, focus: undefined }));
  const share = act("share", "Share", async () => {
    const ok = await copy(selectionUrl(), share), text = ok ? "Link copied" : "The link could not be copied"; announce(text); clearTimeout(timer);
    share.classList.add("k-done"); share.dataset.tip = text; if (ok) share.replaceChildren(icon("check", { size: 20 })); timer = setTimeout(() => { share.classList.remove("k-done"); share.dataset.tip = "Share"; share.replaceChildren(icon("share", { size: 20 })); }, 1600);
  });
  const all = list ? [list].flat() : [], open = () => all.find((l) => l.isOpen);
  const name = (l) => h("button", { type: "button", class: "k-row", onclick: () => { closeSheet(true); l.open(rows); } }, l.name);
  const rows = all.length ? act("list", all.length > 1 ? "Lists" : "List", () => { if (sheetOpen(rows)) return closeSheet(true); closeSheet(); if (all.length === 1) list1.toggle(rows); else if (open()) open().toggle(rows); else openSheet(rows, h("div", { role: "dialog", "aria-label": "Lists" }, all.map(name)), { over: true }); }) : null, list1 = all[0];
  if (rows) { rows.setAttribute("aria-expanded", String(!!open())); if (all.length > 1) rows.setAttribute("aria-haspopup", "dialog"); for (const l of all) { l.opener = rows; l.attachDownload?.(download); } }
  book.setAttribute("aria-haspopup", "dialog"); book.setAttribute("aria-expanded", "false"); undo.hidden = true;
  // Several comparisons run to multiple screens. Keep the same CSV action
  // next to Source & data as well as at the end of the graphic.
  const nav = document.getElementById("graphic-nav");
  if (nav && !nav.querySelector(".graphic-csv")) {
    nav.append(h("button", {
      type: "button", class: "graphic-csv", "aria-label": "Download this selection as CSV",
      title: "Download this selection as CSV", onclick: download,
    }, icon("download", { size: 16 }), "CSV"));
  }
  const el = h("div", { class: `k-corner${held ? " k-held" : ""}`, role: "group", "aria-label": "This page" }, undo, rows, book, share, act("download", "Download", download));
  return { el, reset: undo, source: book, list: rows, changed(yes) { if (!yes && document.activeElement === undo) book.focus(quiet); undo.hidden = !yes; } };
}

/* ---------- the sign, for a word drawn in SVG ---------- */
/** The rule and notch of .k-word as one path, for a word from x to x + width on this baseline. open runs from 0 to 1 as the notch turns over. */
export function wordSign(x, width, baseline, size, open = 0) {
  const n = (v) => v.toFixed(2), rule = size * .03 + 1, cut = size * .14 + 7, y = baseline + size * .25, e = x + width, a = y + rule - .3, deep = cut * .55, base = a + deep * open, tip = a + deep * (1 - open);
  return `M${n(x)} ${n(y)}H${n(e)}V${n(y + rule)}H${n(x)}ZM${n(e - cut)} ${n(base)}H${n(e)}L${n(e - cut / 2)} ${n(tip)}Z`;
}

/* ---------- the address ---------- */
/** Call once the data is in, before the page listens. clean gets the state and returns what it should have been; the address is rewritten to match, so sharing it passes on what is shown. */
export const mend = (state, clean = () => ({})) => state.set(clean(state.value) ?? {}, { replace: true });
