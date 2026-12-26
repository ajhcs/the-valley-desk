// The measure and the ages under it. The panel stays open while the page changes beside it, so ages can be walked through like rungs.
import { h, announce } from "../shared/page.js";
import { gapText, reason, status } from "./people.js";
import { count, give } from "./tell.js";
import { openSheet, closeSheet, sheetOpen } from "../shared/corner.js";

let sync = null;
export const follow = (now) => sync?.(now);
/** Moves focus to the nearest control in the direction of an arrow key. */
export function towards(key, all) {
  const go = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[key], now = document.activeElement; if (!go) return false;
  const mid = (n) => { const q = n.getBoundingClientRect(); return [q.left + Math.min(q.width, 80) / 2, q.top + q.height / 2]; }, [x, y] = mid(now);
  const best = all.filter((n) => n !== now).map((n) => { const [a, b] = mid(n), dx = a - x, dy = b - y; return { n, on: dx * go[0] + dy * go[1], off: Math.abs(dx * go[1]) + Math.abs(dy * go[0]) }; }).filter((q) => q.on > 6).sort((a, b) => a.on + a.off * 2 - b.on - b.off * 2)[0]; best?.n.focus(); return true;
}
/** panel(button, { measures, now: { what, age }, pair: the names of the two tracts, walls(what) -> Promise<{ [age]: the pair at that age }>, pick(what, age), clear: the x it keeps left of }) */
export function panel(btn, { measures, now, pair, first, walls, pick, clear, below }) {
  if (sheetOpen(btn)) return closeSheet(true); const ages = h("div", { class: "b-ages", role: "group", "aria-label": "Age" }), names = Object.entries(measures).map(([w, m]) => h("button", { type: "button", class: "k-row", "data-what": w, onclick: () => pick(w, now.age in m.ages ? now.age : "all") }, m.name)), box = h("div", { class: "b-panel", role: "dialog", "aria-label": "Measure and age" }, h("div", { class: "b-what", role: "group", "aria-label": "Measure" }, names), pair ? h("p", { class: "b-pair" }, h("b", {}, "Gap ± survey error, in points"), h("small", {}, `${pair}: affected of estimated population (± rate margin)`)) : null, ages);
  let drawn = "", run = 0;
  function fill() {
    names.forEach((n) => n.setAttribute("aria-pressed", String(n.dataset.what === now.what))); const mark = () => ages.childNodes.forEach((n) => n.setAttribute("aria-pressed", String(n.dataset.id === `${now.what}|${now.age}`)));
    if (drawn === now.what) return mark(); drawn = now.what; const mine = ++run, old = [...ages.querySelectorAll("i")].map((i) => i.style.width), held = ages.contains(document.activeElement);
    ages.replaceChildren(...Object.entries(measures[now.what].ages).map(([a, t], i) => h("button", { type: "button", class: "k-row", "data-id": `${now.what}|${a}`, "aria-label": t, onclick: () => pick(drawn, a) }, h("span", {}, t), h("i", { style: { width: old[i] ?? 0 } }), h("b", {}), h("small", {})))); mark(); if (held) ages.querySelector('[aria-pressed="true"]')?.focus();
    walls(now.what).then((all) => {
      if (mine !== run) return;
      for (const n of ages.childNodes) {
        const x = all[n.dataset.id.split("|")[1]], bar = n.children[1];
        if (!x) continue;
        const none = x.gap === null, says = none ? status(x) : `${gapText(x)} ${give(x.m)}`;
        const people = (first === x.hi ? [x.H, x.L] : [x.L, x.H]).map((r) => `${count(r.n)} of ${count(r.d)}${r.moe === null ? "" : " (" + give(r.moe) + ")"}`);
        const reasons = [...new Set([reason(x.H), reason(x.L)].filter(Boolean))];
        bar.style.width = `${none ? 11 : x.d * .7}px`;
        bar.className = none ? "b-no" : x.test === "99" ? "" : x.test === "90" ? "b-open" : "b-loose";
        n.children[2].textContent = says;
        n.lastChild.textContent = [people.join(" | "), ...reasons].join(" · ");
        n.setAttribute("aria-label", `${n.firstChild.textContent}, ${says}${none ? "" : " percentage points"}. Affected of estimated population and rate margins in points. ${n.lastChild.textContent}`);
      }
    }).catch(() => { if (mine === run) announce("Age comparisons unavailable"); });
  }
  fill(); sync = (v) => { now = v; fill(); }; openSheet(btn, box, { below: below ?? btn.closest("h1"), clear, dock: true, keys: false, focus: ages.querySelector('[aria-pressed="true"]'), onclose: () => { sync = null; } });
  box.addEventListener("keydown", (e) => {
    const r = [...box.querySelectorAll("button:not(:disabled)")];
    if (e.key === "Tab") { const i = r.indexOf(document.activeElement); e.preventDefault(); r[(i + (e.shiftKey ? -1 : 1) + r.length) % r.length].focus(); } else if (towards(e.key, r)) e.preventDefault();
  });
}
