// The Data Commons icon set. icon("bars") returns an inline SVG in currentColor.
//
// One grid: 16 units, one unit of clear space at the edge.
// One logic, the same as the charts: LINE is the frame or the place, SOLID is the thing itself, TINT is the rest of it.
// Ends and corners are cut square, like IBM Plex Sans. Only things that are round are round.
import { SILHOUETTES } from "./silhouettes.js";

const n = (v) => String(+v.toFixed(3));
const R = (x, y, w, h) => `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
const C = (x, y, r) => `M${n(x - r)} ${n(y)}A${n(r)} ${n(r)} 0 1 1 ${n(x + r)} ${n(y)}A${n(r)} ${n(r)} 0 1 1 ${n(x - r)} ${n(y)}Z`;
const AXES = "M1.75 1V14.25H15";
const TRAY = "M1.75 10V14.25H14.25V10";

// l: line, f: solid, t: tint, b: a stroke with nothing around it, drawn a little heavier so it looks as heavy as the rest.
const DRAWN = {
  chart: {
    bars: { f: R(1, 2, 14, 3) + R(1, 7, 9, 3) + R(1, 12, 5, 3) },
    columns: { f: R(1, 9, 2, 6) + R(5, 5, 2, 10) + R(9, 7, 2, 8) + R(13, 1, 2, 14) },
    grouped: { f: R(1, 6, 3, 9) + R(9, 1, 3, 14), t: R(4, 10, 3, 5) + R(12, 7, 3, 8) },
    stacked: { f: R(1, 10, 4, 5) + R(6, 7, 4, 8) + R(11, 11, 4, 4), t: R(1, 6, 4, 4) + R(6, 1, 4, 6) + R(11, 4, 4, 7) },
    parts: { f: R(1, 2, 10, 3) + R(1, 7, 6, 3) + R(1, 12, 3, 3), t: R(12, 2, 3, 3) + R(8, 7, 7, 3) + R(5, 12, 10, 3) },
    diverging: { l: "M8 1V15", f: R(8, 2, 6, 3) + R(8, 7, 3, 3), t: R(5, 7, 3, 3) + R(1, 12, 7, 3) },
    waterfall: { f: R(1, 9, 3, 6) + R(12, 1, 3, 14), t: R(5, 5, 3, 5) + R(8.5, 1, 3, 5) },
    line: { l: "M1 12L5 7L9 9.5L13 3.5", f: C(13, 3.5, 2) },
    area: { f: "M1 15V10L5.5 5L9.5 8L15 1V15Z" },
    slope: { l: "M3 4L13 12M3 12L13 6", f: C(3, 4, 1.75) + C(3, 12, 1.75) + C(13, 12, 1.75) + C(13, 6, 1.75) },
    bump: { l: "M1 2.75H5L11 8H15M1 8H5L11 2.75H15M1 13.25H15" },
    parallel: { l: "M1.75 1V15M8 1V15M14.25 1V15M1.75 4L8 11.5L14.25 6M1.75 12L8 5L14.25 11" },
    lollipop: { l: "M1.75 1V15M1.75 3H12M1.75 8H8M1.75 13H5", f: C(13, 3, 1.9) + C(9, 8, 1.9) + C(6, 13, 1.9) },
    range: { l: "M5 4H10M7 12H11" + C(3.25, 4, 1.7) + C(5.25, 12, 1.7), f: C(11.75, 4, 2.4) + C(12.75, 12, 2.4) },
    interval: { l: "M3 4V14M8 1V9M13 6V15", f: C(3, 9, 2) + C(8, 5, 2) + C(13, 10.5, 2) },
    scatter: { l: AXES, f: C(5, 10.5, 1.4) + C(7, 6.5, 1.4) + C(10, 8.5, 1.4) + C(13.5, 5.5, 1.4) + C(11, 3, 1.4) },
    bubble: { f: C(4, 11.5, 2.5) + C(13, 13, 1.5), t: C(9.5, 5.5, 4.5) },
    swarm: { f: [[2, 1], [5, 3], [8, 5], [11, 2], [14, 1]].map(([x, k]) => Array.from({ length: k }, (_, i) => C(x, 8 + (i - (k - 1) / 2) * 2.9, 1.25)).join("")).join("") },
    histogram: { f: "M1 15V12H4V6H7V1H10V8H13V11H15V15Z" },
    box: { l: "M1 8H4M12 8H15M1.75 5V11M14.25 5V11M4.75 3.75H11.25V12.25H4.75Z", f: R(7, 3, 2, 10) },
    pyramid: { f: R(5, 1, 2, 2.5) + R(3, 5, 4, 2.5) + R(1, 9, 6, 2.5) + R(2, 13, 5, 2), t: R(9, 1, 3, 2.5) + R(9, 5, 5, 2.5) + R(9, 9, 5, 2.5) + R(9, 13, 6, 2) },
    heatmap: { f: R(1, 1, 4, 4) + R(6, 6, 4, 4) + R(11, 6, 4, 4) + R(6, 11, 4, 4), t: R(6, 1, 4, 4) + R(11, 1, 4, 4) + R(1, 6, 4, 4) + R(1, 11, 4, 4) + R(11, 11, 4, 4) },
    waffle: { f: [0, 1, 2, 3, 4, 5].map((i) => R(1 + 4 * (i % 4), 13 - 4 * Math.floor(i / 4), 2, 2)).join(""), t: [6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map((i) => R(1 + 4 * (i % 4), 13 - 4 * Math.floor(i / 4), 2, 2)).join("") },
    treemap: { f: R(1, 1, 8, 14), t: R(10, 1, 5, 8) + R(10, 10, 5, 5) },
    map: { f: SILHOUETTES["region-west"], t: SILHOUETTES["region-east"] },
    "symbol-map": { t: SILHOUETTES.region, f: C(7.4, 8, 2.6) + C(12, 7, 1.3) + C(4, 10.2, 1.3) + C(11.8, 11, 1.3) },
    network: { l: "M4 4L12 6L7 13Z", f: C(4, 4, 2.75) + C(12.75, 6, 2) + C(7, 13, 2) },
    flow: { f: R(1, 2, 2, 12) + R(13, 1, 2, 6) + R(13, 10, 2, 5), t: "M3 2C8 2 8 1 13 1V7C8 7 8 8 3 8ZM3 8C8 8 8 10 13 10V15C8 15 8 14 3 14Z" },
    tree: { l: "M4 8H8M12 2.75H8V13.25H12M8 8H12", f: R(1, 6, 4, 4) + R(11, 1, 4, 3.5) + R(11, 6.25, 4, 3.5) + R(11, 11.5, 4, 3.5) },
    timeline: { f: R(1, 2, 7, 3) + R(5, 7, 6, 3) + R(9, 12, 6, 3) },
    calendar: { l: "M1.75 3.75H14.25V14.25H1.75ZM4.75 1V4M11.25 1V4", f: R(9, 9, 3, 3) },
    multiples: { l: "M1 5L6.5 1.5M9.5 1.5L15 5M1 9.5L3.75 12.5L6.5 9.5M9.5 12.5L12.25 9.5L15 12.5", t: R(1, 6, 6, 1) + R(9, 6, 6, 1) + R(1, 14, 6, 1) + R(9, 14, 6, 1) },
    table: { l: "M1 8.25H15M1 13.25H15M6 5V15", f: R(1, 1, 14, 3) },
    list: { l: "M6 3H15M6 8H15M6 13H15", f: R(1, 1.5, 3, 3) + R(1, 6.5, 3, 3) + R(1, 11.5, 3, 3) },
  },
  subject: {
    hospital: { l: "M1.75 14.25V7.75H4.75V1.75H11.25V7.75H14.25V14.25M0 14.25H16", f: R(7, 3.5, 2, 6) + R(5, 5.5, 6, 2) },
    campus: { l: "M9.5 14.25H14.25V1.75H1.75V14.25H6.5", f: "M4 4H8V7H7V11H4Z" + R(9.5, 8, 2.5, 4) },
    "health-system": { l: C(8, 8.5, 5.75), f: R(7, 6, 2, 5) + R(5.5, 7.5, 5, 2) + C(8, 2.75, 1.9) + C(13, 11.4, 1.9) + C(3, 11.4, 1.9) },
    university: { l: "M3.75 7V12M8 7V12M12.25 7V12", f: "M8 1L15 5V7H1V5Z" + R(1, 12, 14, 3) },
    school: { l: "M4 8V12.25C6 13.75 10 13.75 12 12.25V8M14.25 6V12", f: "M8 2L16 6L8 10L0 6Z" },
    institute: { l: "M5 1.75H11M6.25 1.75V6L2 14.25H14L9.75 6V1.75", f: "M5 9.5H11L13 14H3Z" },
    county: { f: SILHOUETTES[42101] },
    region: { l: SILHOUETTES.region },
    tract: { f: "M7 5.5L12 6.5L11 11L6 10Z", t: "M1 3L6 1V5.5L5.5 9.5L1 8.5ZM7 1L15 2.5L13 6L7 4.5ZM13 7L15 4.5V13L12 12ZM1 9.5L5 10.5L10.5 12L9.5 15L1 13Z" },
    zip: { l: "M1.75 3.75H14.25V12.25H1.75ZM1.75 4L8 9L14.25 4" },
    pharmacy: { l: "M9 6L14 1", f: "M1 6H15V8H14C14 10.5 12.5 12 11 12.5V13H12V15H4V13H5V12.5C3.5 12 2 10.5 2 8H1Z" },
    payer: { l: "M1.75 2.75H14.25V13.25H1.75ZM9 7H12.5M9 10H12.5", f: R(5, 5.5, 1.5, 5) + R(3.25, 7.25, 5, 1.5) },
    drug: { l: "M4 14.2A3.3 3.3 0 0 1 1.8 8.6L8.6 1.8A3.9 3.9 0 0 1 14.2 7.4L7.4 14.2A3.9 3.9 0 0 1 4 14.2Z", f: "M4.8 5.6L10.4 11.2L7.4 14.2A3.9 3.9 0 0 1 1.8 8.6Z" },
    paper: { l: "M2.75 1.75H9.5L13.25 5.5V14.25H2.75ZM5 8.5H11M5 11.25H11", f: "M9 1L14 6H9Z" },
    trial: { l: "M5 8H5.5V3.75H7M5.5 8V12.25H7M9 10.25H12.5A2 2 0 0 1 12.5 14.25H9A2 2 0 0 1 9 10.25Z", f: C(3, 8, 2.2) + "M9 1H12.5A2.75 2.75 0 0 1 12.5 6.5H9A2.75 2.75 0 0 1 9 1Z" },
    journal: { l: "M2.75 1.75H13.25V14.25H2.75Z", f: R(2, 1, 3, 14) + R(7, 4, 4, 3) },
    person: { f: C(8, 4.5, 3.5) + "M1 15C1 11 4 9 8 9C12 9 15 11 15 15Z" },
    people: { f: C(5.5, 5, 3) + "M0 15C0 11 2.5 9 5.5 9C8.5 9 11 11 11 15Z", t: C(11.5, 4, 2.5) + "M10.5 8C14 7.5 16 9.5 16 13H12.3C12 11 11.5 9.5 10 8.5Z" },
    bed: { l: "M1.75 2V14M1 11.25H15M14.25 7V14", f: C(4.5, 7.5, 1.5) + R(7, 6, 7, 4) },
    filing: { l: "M2.75 1.75H13.25V14.25H2.75ZM5 4.75H11M5 7.25H11", f: R(5, 9.5, 6, 2.5) },
  },
  measure: {
    money: { l: "M0.75 3.75H15.25V12.25H0.75Z", f: C(8, 8, 2.25) + R(2.5, 7.25, 1.5, 1.5) + R(12, 7.25, 1.5, 1.5) },
    price: { l: "M1.75 1.75H8L14.5 8.25L8.25 14.5L1.75 8Z", f: C(5, 5, 1.5) },
    quality: { l: "M8 1.5L10 5.9L14.7 6.4L11.2 9.6L12.2 14.3L8 11.9L3.8 14.3L4.8 9.6L1.3 6.4L6 5.9Z", f: "M8 1.5V11.9L3.8 14.3L4.8 9.6L1.3 6.4L6 5.9Z" },
    time: { l: C(8, 8, 6.25) + "M8 4V8.5L11 10.5" },
    distance: { l: "M3 13H8V9H12V7", f: C(3, 13, 2) + "M12 9L8.8 5A3.7 3.7 0 1 1 15.2 5Z" },
  },
  action: {
    reset: { l: "M3.4 4.4A5.9 5.9 0 1 1 2.1 8.6", f: "M1 1V6.5H6.5Z" + C(8, 8, 1.75) },
    share: { l: "M6.5 9.5L9.5 6.5M7 4.5L9 2.5A3.2 3.2 0 0 1 13.5 7L11.5 9M9 11.5L7 13.5A3.2 3.2 0 0 1 2.5 9L4.5 7" },
    download: { l: TRAY + "M8 1V9", f: "M3.5 6.5H12.5L8 11.5Z" },
    compare: { l: "M10.75 3.75H14.25V12.25H10.75ZM8 1V15", f: R(1, 3, 5, 10) },
    pin: { l: "M5.75 1.75H10.25V6.5L12.25 9.25H3.75L5.75 6.5ZM8 9.5V15" },
    pinned: { l: "M8 9.5V15", f: "M5 1H11V6.25L13.5 10H2.5L5 6.25Z" },
    source: { l: "M8 3.5C6 2 4 1.75 1.75 1.75V12.25C4 12.25 6 12.5 8 14C10 12.5 12 12.25 14.25 12.25V1.75C12 1.75 10 2 8 3.5V14" },
    copy: { l: R(5.75, 5.75, 8.5, 8.5) + "M3.5 10.25H1.75V1.75H10.25V3.5" },
    dataset: { l: "M2.75 4V12C2.75 15 13.25 15 13.25 12V4M2.75 8C2.75 11 13.25 11 13.25 8", f: "M2 4C2 0 14 0 14 4C14 7.5 2 7.5 2 4Z" },
    external: { l: "M7 2.75H2.75V13.25H13.25V9M7 9L13 3", f: "M9 1H15V7Z" },
    search: { l: C(6.75, 6.75, 5) + "M10.5 10.5L14.75 14.75" },
    filter: { l: "M1.75 2.75H14.25L9.75 8V14L6.25 12V8Z" },
    adjust: { l: "M1 8H15", f: R(8, 2, 4, 12) },
    sort: { l: "M4.5 14V4M11.5 2V12", f: "M1 6L4.5 1L8 6ZM8 10L11.5 15L15 10Z" },
    swap: { l: "M1 5H11M15 11H5", f: "M10 1.5L15 5L10 8.5ZM6 7.5L1 11L6 14.5Z" },
    edit: { l: "M2 14L3 10L11 2L14 5L6 13Z", f: "M2 14L2.8 10.6L5.4 13.2Z" },
    add: { b: 1, l: "M8 1.5V14.5M1.5 8H14.5" },
    less: { b: 1, l: "M1.5 8H14.5" },
    remove: { b: 1, l: "M2.75 2.75L13.25 13.25M13.25 2.75L2.75 13.25" },
    check: { b: 1, l: "M1.75 8.5L6 12.75L14.25 3.5" },
    down: { b: 1, l: "M2.5 5L8 10.5L13.5 5" },
    up: { b: 1, l: "M2.5 11L8 5.5L13.5 11" },
    left: { b: 1, l: "M10.5 2.5L5 8L10.5 13.5" },
    right: { b: 1, l: "M5.5 2.5L11 8L5.5 13.5" },
    play: { f: "M3 1L14 8L3 15Z" },
    pause: { f: R(3, 2, 3.5, 12) + R(9.5, 2, 3.5, 12) },
    more: { f: C(3, 8, 1.6) + C(8, 8, 1.6) + C(13, 8, 1.6) },
    expand: { l: "M9 1.75H14.25V7M7 14.25H1.75V9M14 2L9.5 6.5M2 14L6.5 9.5" },
  },
  state: {
    withheld: { l: R(1.75, 1.75, 12.5, 12.5), f: "M2 9L9 2H13L2 13ZM7 14L14 7V11L11 14Z" },
    missing: { l: "M1.75 5V1.75H5M11 1.75H14.25V5M14.25 11V14.25H11M5 14.25H1.75V11" },
    estimated: { l: C(8, 8, 6.25) },
    preliminary: { l: C(8, 8, 6.25), f: "M1.75 8H14.25A6.25 6.25 0 0 1 1.75 8Z" },
    unconfirmed: { l: "M5.6 2.2A6.25 6.25 0 0 1 10.4 2.2M13.8 5.6A6.25 6.25 0 0 1 13.8 10.4M10.4 13.8A6.25 6.25 0 0 1 5.6 13.8M2.2 10.4A6.25 6.25 0 0 1 2.2 5.6" },
    old: { l: C(8, 8, 6.25) + "M8 4V8.5H11.5" },
    uncertain: { l: "M8 1V15M5 1.75H11M5 14.25H11", f: C(8, 8, 3) },
    "not-applicable": { f: R(3, 7, 10, 2) },
  },
};

export const ICONS = Object.fromEntries(Object.values(DRAWN).flatMap((g) => Object.entries(g)));
for (const [k, d] of Object.entries(SILHOUETTES)) if (/^\d+$/.test(k)) ICONS[`county:${k}`] = { f: d }; else if (k.startsWith("district:")) ICONS[k] = { f: d };
export const ICON_GROUPS = Object.fromEntries(Object.entries(DRAWN).map(([g, v]) => [g, Object.keys(v)]));
export const hasIcon = (name) => name in ICONS;

/**
 * Sharp edges at every size: straight horizontal and vertical edges move to the nearest whole screen pixel, mirrored
 * about the middle so symmetrical drawings stay symmetrical. Curves and slopes are left alone.
 */
function sharpen(path, size, dpr, w) {
  const k = (size * dpr) / 16, half = (w * dpr) / 2;
  const snap = (v) => {
    if (Math.abs(v - 8) < 0.01) return (Math.round(v * k - half) + half) / k;
    const far = v > 8, a = (far ? 16 - v : v) * k, b = (Math.round(a - half) + half) / k;
    return far ? 16 - b : b;
  };
  const cmds = path.match(/[MLHVCAZ][^MLHVCAZ]*/g).flatMap((c) => {
    const nums = (c.slice(1).match(/-?(?:\d*\.\d+|\d+)/g) ?? []).map(Number), per = { M: 2, L: 2, H: 1, V: 1, C: 6, A: 7, Z: 0 }[c[0]];
    return per ? Array.from({ length: nums.length / per }, (_, i) => [i && c[0] === "M" ? "L" : c[0], nums.slice(i * per, (i + 1) * per)]) : [["Z", []]];
  });
  // Every point, with whether a vertical (fx) or horizontal (fy) edge meets it.
  const pts = []; let x = 0, y = 0, start = null;
  for (const [c, a] of cmds) {
    const from = pts.at(-1);
    if (c === "Z") { if (start && from && Math.hypot(from.x - start.x, from.y - start.y) > 0.01) { if (Math.abs(from.x - start.x) < 0.01) from.fx = start.fx = true; if (Math.abs(from.y - start.y) < 0.01) from.fy = start.fy = true; } if (start) { pts.push({ ...start, z: true }); x = start.x; y = start.y; } continue; }
    if (c === "H") x = a[0]; else if (c === "V") y = a[0]; else { x = a.at(-2); y = a.at(-1); }
    const p = { x, y, c, a }; pts.push(p);
    if (c === "M") start = p;
    else if (c !== "C" && c !== "A") { if (Math.abs(from.x - x) < 0.01) from.fx = p.fx = true; if (Math.abs(from.y - y) < 0.01) from.fy = p.fy = true; }
  }
  return pts.map((p) => {
    if (p.z) return "Z";
    const at = `${n(p.fx ? snap(p.x) : p.x)} ${n(p.fy ? snap(p.y) : p.y)}`;
    return p.c === "M" ? `M${at}` : p.c === "C" ? `C${p.a.slice(0, 4).map(n).join(" ")} ${at}` : p.c === "A" ? `A${p.a.slice(0, 5).map(n).join(" ")} ${at}` : `L${at}`;
  }).join("");
}

const NS = "http://www.w3.org/2000/svg";
/** Line weight in screen pixels. Lighter when small so counters stay open. */
const weight = (size) => (size <= 17 ? 1.25 : size <= 28 ? 1.5 : size / 16);

/** icon(name, { size: 20, label, className }). Decorative unless it has a label. */
export function icon(name, { size = 20, label, className } = {}) {
  let d = ICONS[name];
  if (!d) { console.warn(`icon: no drawing called "${name}"`); d = ICONS.missing; }
  const svg = document.createElementNS(NS, "svg");
  const set = (node, attrs) => { for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); return node; };
  set(svg, { width: size, height: size, viewBox: "0 0 16 16", class: `k-icon${className ? ` ${className}` : ""}`, "data-icon": name, focusable: "false", style: "display:inline-block;flex:none;overflow:visible;vertical-align:-.2em" });
  if (label) set(svg, { role: "img", "aria-label": label }); else svg.setAttribute("aria-hidden", "true");
  const add = (path, attrs) => svg.append(set(document.createElementNS(NS, "path"), { d: path, ...attrs }));
  const dpr = Math.max(1, Math.round(globalThis.devicePixelRatio || 1)), w = weight(size) + (d.b ? 0.25 : 0);
  if (d.t) add(sharpen(d.t, size, dpr, 0), { fill: "currentColor", "fill-opacity": ".38" });
  if (d.l) add(sharpen(d.l, size, dpr, w), { fill: "none", stroke: "currentColor", "stroke-width": n(w * 16 / size), "stroke-miterlimit": 8 });
  if (d.f) add(sharpen(d.f, size, dpr, 0), { fill: "currentColor" });
  return svg;
}

const el = (tag, attrs, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v !== undefined) e.setAttribute(k, v); e.append(...kids); return e; };

/**
 * How sure we are, drawn where the value would be. ROUND means there is a value; SQUARE means there is not.
 * "known" is a plain solid dot, so a chart can pass every record through these three functions.
 */
export const STATES = ["known", "estimated", "preliminary", "uncertain", "withheld", "missing", "not-applicable"];

/** A point in a chart, centered on x, y. Set color on the group or its parent. Paper fills the inside so lines stop at the edge. */
export function stateMark(state, { x = 0, y = 0, size = 12 } = {}) {
  const g = el("g", { class: `k-i-mark k-i-mark-${state}` }), s = size / 16;
  if (state === "known") { g.append(el("circle", { cx: x, cy: y, r: size * 0.36, fill: "currentColor" })); return g; }
  if (["estimated", "preliminary", "unconfirmed", "old"].includes(state)) g.append(el("circle", { cx: x, cy: y, r: 6.25 * s, fill: "var(--paper)" }));
  if (state === "withheld") g.append(el("rect", { x: x - 6 * s, y: y - 6 * s, width: 12 * s, height: 12 * s, fill: "var(--paper)" }));
  const i = icon(state, { size }); i.setAttribute("x", x - size / 2); i.setAttribute("y", y - size / 2); g.append(i);
  return g;
}

/** The round mark in text color on a paper disc, for sitting on any fill: a grid cell or a place on a map. */
export function areaMark(state, x, y, size = 12) {
  return el("g", { style: "color:var(--text)" }, el("circle", { cx: x, cy: y, r: size * 0.56, fill: "var(--paper)" }), stateMark(state, { x, y, size }));
}

/** A cell in a grid, or a hatch to clip to a place on a map. fill is the color of the value; it is not used when there is no value. */
export function stateCell(state, { x, y, w, h, fill = "currentColor" }) {
  const g = el("g", { class: `k-i-cell k-i-cell-${state}` }), box = (dx, dy, dw, dh, a = {}) => el("rect", { x: x + dx, y: y + dy, width: Math.max(0, dw), height: Math.max(0, dh), fill, ...a });
  // An area keeps its full color, so it can still be compared; the round mark sits on it.
  if (["known", "estimated", "preliminary", "uncertain"].includes(state)) {
    g.append(box(0, 0, w, h));
    if (state !== "known") g.append(areaMark(state, x + w / 2, y + h / 2, Math.min(12, h * 0.7, w * 0.7)));
  }
  if (state === "withheld") {
    const gap = 5; let d = "";
    for (let c = gap / 2; c < w + h; c += gap) d += `M${n(x + Math.max(0, c - h))} ${n(y + Math.min(c, h))}L${n(x + Math.min(c, w))} ${n(y + Math.max(0, c - w))}`;
    g.append(el("path", { d, stroke: "var(--muted)", "stroke-width": 1.25, fill: "none" }));
  }
  if (state === "missing") {
    const t = Math.min(4, w / 4, h / 4), a = x + 0.5, b = y + 0.5, c = x + w - 0.5, e = y + h - 0.5;
    g.append(el("path", { d: `M${n(a)} ${n(b + t)}V${n(b)}H${n(a + t)}M${n(c - t)} ${n(b)}H${n(c)}V${n(b + t)}M${n(c)} ${n(e - t)}V${n(e)}H${n(c - t)}M${n(a + t)} ${n(e)}H${n(a)}V${n(e - t)}`, stroke: "var(--field)", "stroke-width": 1, fill: "none" }));
  }
  if (state === "not-applicable") g.append(box(w / 2 - 4, h / 2 - 1, 8, 2, { fill: "var(--muted)" }));
  return g;
}

/** A horizontal bar from x0. x1, low and high are pixel positions. Withheld and missing have no length, so they take a fixed square. */
export function stateBar(state, { x0 = 0, x1, y, h, low, high, fill = "currentColor" }) {
  if (state === "withheld" || state === "missing" || state === "not-applicable") return stateCell(state, { x: x0, y, w: h, h });
  if (state === "uncertain") return el("g", { class: "k-i-cell k-i-cell-uncertain" }, el("rect", { x: x0, y, width: Math.max(0, low - x0), height: h, fill }), el("rect", { x: low, y, width: Math.max(0, high - low), height: h, fill, "fill-opacity": 0.38 }), el("rect", { x: x1 - 1, y: y - 2, width: 2, height: h + 4, fill: "var(--text)" }));
  const w = Math.max(2, x1 - x0), g = el("g", { class: `k-i-cell k-i-cell-${state}` });
  if (state === "known") g.append(el("rect", { x: x0, y, width: w, height: h, fill }));
  else g.append(el("rect", { x: x0 + 1, y: y + 1, width: Math.max(0, w - 2), height: h - 2, fill: "none", stroke: fill, "stroke-width": 2 }));
  if (state === "preliminary") g.append(el("rect", { x: x0, y: y + h / 2, width: w, height: h / 2, fill }));
  return g;
}
