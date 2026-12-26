// What opens on a county: its record on the present measure, the swap, and its hospitals by system.
import { h, commons, COUNTIES } from "../shared/page.js";
import { icon } from "../shared/icons.js";
import { figure, gapMark, gap, download, round, UNREPORTED } from "../shared/evidence.js";
import { STATE } from "./data.js";

const NONE = gap("unreported", "none recorded");
let names = null;
/** The names system is large, so it is fetched once the page is up. */
export const warm = () => (names ??= import("../shared/names.js"));
const PARTS = [["campus of", ""], ["part of", ""], ["owned by", "Owned by "], ["majority owned by", "Owned by "], ["shared by", "Shared by "]];
/** The system a hospital belongs to, in the words of the names system. A hospital with none recorded says so. */
function parentOf(n, id) { const up = n.above(id); for (const [kind, lead] of PARTS) { const all = up.filter((r) => r.relation === kind); if (all.length) return lead + all.map((r) => n.show(r.to)).join(" and "); } return ""; }
const month = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });

const STAFF = { from: ["CMS, Hospital Provider Cost Report, 2024 file, https://data.cms.gov/sites/default/files/2026-10/46b1f5a0-a9dd-4431-beee-2ee7194b4135/CostReport_2024_Final.csv", "CMS, Hospital Provider Cost Report, 2023 file, for one hospital without a newer report, https://data.cms.gov/sites/default/files/2026-10/e48e1326-aeeb-4ad4-acf6-a506871b6d20/CostReport_2023_Final.csv"] };
/** The open hospitals of a county by who runs them, the largest first. A hospital with no system recorded stands in the same order under its own name. */
function groupsOf(n, all, c) {
  const groups = new Map();
  for (const r of all.filter((x) => x.county_fips === c)) { const id = n.find(r.id), by = id ? parentOf(n, id) : "", key = by || r.id, g = groups.get(key) ?? { by, sum: 0, rows: [] }; g.sum += round(r.staff ?? 0); g.rows.push({ ...r, show: id ? n.show(id) : r.name, by }); groups.set(key, g); }
  for (const g of groups.values()) g.rows.sort((a, b) => (b.staff ?? -1) - (a.staff ?? -1) || a.show.localeCompare(b.show));
  return [...groups.values()].sort((a, b) => b.sum - a.sum || (a.by || a.rows[0].show).localeCompare(b.by || b.rows[0].show));
}
/**
 * The hospitals of one county beside the drawing, or along the foot of a narrow window.
 * -> { el, isOpen, foot: its height when along the foot, show(county, trio) }
 */
export function hospitalPanel({ all, colors, mark, pick, close }) {
  const el = h("section", { id: "care", "aria-label": "Hospitals", tabindex: "-1", hidden: true }), root = document.documentElement; let shown = "", mode = null, high = 0, turn = 0;
  document.body.append(el);
  function room() {
    const W = root.clientWidth, w = Math.round(Math.max(380, Math.min(480, W * .32))), was = `${mode}|${el.style.width}|${high}`; mode = !shown ? null : W - w >= 860 ? "beside" : "foot"; high = mode === "foot" ? Math.round(innerHeight * .5) : 0;
    root.classList.toggle("k-beside", mode === "beside"); root.classList.toggle("k-foot", mode === "foot"); el.dataset.mode = mode ?? ""; el.style.width = mode === "beside" ? `${w}px` : ""; el.style.height = high ? `${high}px` : "";
    if (mode === "beside") root.style.setProperty("--k-list", `${w}px`); else root.style.removeProperty("--k-list"); if (high) root.style.setProperty("--k-list-high", `${high}px`); else root.style.removeProperty("--k-list-high");
    if (`${mode}|${el.style.width}|${high}` !== was) dispatchEvent(new Event("resize"));
  }
  let own = false; addEventListener("resize", () => { if (!shown || own) return; own = true; room(); own = false; });
  el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close(); } });
  async function fill(c, trio) {
    const mine = ++turn, n = await warm(); if (mine !== turn || shown !== c) return; const held = el.contains(document.activeElement) ? document.activeElement.dataset?.c : null;
    const groups = groupsOf(n, all, c), most = Math.max(...Object.keys(COUNTIES).flatMap((k) => groupsOf(n, all, k).map((g) => g.sum))), i = trio.indexOf(c), count = groups.reduce((t, g) => t + g.rows.length, 0);
    const hospital = (r, lone) => h("li", {}, h("a", { href: commons(`?view=hospital&id=${r.id}`), target: "_blank", rel: "noopener" }, h("span", { class: `h-name${lone ? " h-lone" : ""}` }, r.show, r.government ? h("span", { class: "h-gov" }, "Government hospital, not in private jobs") : null), r.staff == null ? h("span", { class: "h-n" }, gapMark(UNREPORTED), " not reported") : h("span", { class: "h-n" }, figure(r.staff, "", 0), h("span", { class: "h-when" }, month(r.period_end)))));
    const bar = (g) => (g.sum ? h("i", { class: "h-bar", "aria-hidden": "true" }, g.rows.filter((r) => r.staff).map((r) => h("i", { style: { width: `${(r.staff / most) * 100}%` } }))) : null);
    const save = () => download({ file: `hospitals-${COUNTIES[c].toLowerCase()}`, what: `Open hospitals in ${COUNTIES[c]} County, ${STATE(c)}, by health system`, choices: { County: `${COUNTIES[c]} County, ${STATE(c)}` }, dates: "Each hospital\u2019s own reporting year, in the Year begins and Year ends columns", units: "Staff: full-time-equivalent employees on payroll", source: STAFF.from,
      definitions: ["Staff is not the job count behind the share of private jobs, and does not add up to it", "Run by government: a veterans hospital, a state psychiatric hospital, or governmental control in its cost report; its jobs are outside private jobs", "Health system: as recorded in the Valley Desk names list"], rows: groups.flatMap((g) => g.rows), columns: [{ head: "Hospital", value: (r) => r.show }, { head: "Health system", value: (r) => r.by || NONE }, { head: "CMS certification number", value: (r) => (r.id.startsWith("facility:") ? r.id.slice(9) : NONE) }, { head: "Staff", value: (r) => r.staff }, { head: "Year begins", value: (r) => (r.staff == null ? null : r.period_start) }, { head: "Year ends", value: (r) => (r.staff == null ? null : r.period_end) }, { head: "Run by government", value: (r) => (r.government ? "yes" : "no") }] });
    el.style.setProperty("--c", colors[i] ?? "var(--text)");
    el.replaceChildren(h("div", { class: "h-head" }, h("p", { class: "p-head" }, `${figure(count, ["open hospital", "open hospitals"])}, ${COUNTIES[c]} County`), h("button", { type: "button", class: "ev-tool", "aria-label": "Close the hospitals", onclick: close }, icon("remove", { size: 18 }))),
      h("div", { class: "h-tabs", role: "group", "aria-label": "County" }, trio.map((k, j) => h("button", { type: "button", "data-c": k, "aria-pressed": String(k === c), style: { "--c": colors[j] }, onclick: () => k !== c && pick(k) }, mark(j), COUNTIES[k]))),
      h("div", { class: "h-scroll" }, h("p", { class: "h-top" }, h("span", {}, "Health system, or hospital with none recorded"), h("span", {}, "Full-time-equivalent staff, year ending")),
        groups.map((g) => h("section", {}, g.by ? h("h3", {}, h("span", {}, g.by), g.rows.filter((r) => r.staff != null).length > 1 ? h("span", {}, figure(g.sum, "", 0)) : null) : null, g.by ? bar(g) : null, h("ul", {}, g.rows.map((r) => hospital(r, !g.by))), g.by ? null : bar(g))),
        h("p", { class: "p-link" }, h("a", { href: commons(`?view=hospital-index&county=${c}`), target: "_blank", rel: "noopener" }, `${COUNTIES[c]} County in the Commons hospital list`), h("button", { type: "button", class: "ev-act", onclick: save }, `Download these ${count}`))));
    if (held) el.querySelector(`.h-tabs [data-c="${held}"]`)?.focus({ preventScroll: true });
  }
  return { el, get isOpen() { return !!shown; }, get foot() { return high; }, show(c, trio) { const k = `${c}|${trio}`; if (el.dataset.k === k) return; el.dataset.k = k; const was = shown; shown = c; el.hidden = !c; if (!c && !was) return; room(); if (c) fill(c, trio); } };
}

/** What can be done with a county from here: said in full before it is done. */
export function countyActs(c, { v, mark, count, replace, forward, map, hospitals }, cls = "k-row") {
  const i = v.trio.indexOf(c), b = (text, run) => h("button", { type: "button", class: cls, onclick: run }, text), order = [v.front, ...[0, 1, 2].filter((k) => k !== v.front)];
  return [
    ...(i < 0 ? order.map((k) => b([cls === "k-row" ? mark(k) : null, `Replace ${COUNTIES[v.trio[k]]}`], () => replace(k, c))) : [i === v.front ? null : b(`Bring ${COUNTIES[c]} forward`, () => forward(i)), b(`Replace ${COUNTIES[c]}`, () => map(i))]),
    b(figure(count(c), ["hospital now", "hospitals now"]), (e) => hospitals(c, e.currentTarget)),
  ].filter(Boolean);
}
export function countyCard(c, o) {
  const { m, d, year, value, stands } = o;
  return h("div", { class: "card", role: "dialog", "aria-label": `${COUNTIES[c]} County` },
    h("p", { class: "p-head" }, `${COUNTIES[c]} County, ${STATE(c)}`),
    h("dl", {}, [[`${m.name}, ${year}`, d?.v == null ? "withheld" : `${value} ${m.unit}`], stands ? [m.count === "$B" ? "Total" : "Count", d.modeled ? "withheld; the rate is a CDC model" : stands] : null, m.count[0] === "death" ? ["Age-adjusted", "no"] : null].filter(Boolean).map(([a, b]) => h("div", {}, h("dt", {}, a), h("dd", {}, b)))),
    countyActs(c, o));
}
