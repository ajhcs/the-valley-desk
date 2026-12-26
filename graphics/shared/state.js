import { resourceBase } from "./edition.js";
/**
 * State that lives in the URL, so every view can be shared, restored and stepped through with Back.
 * defaults: { county: "42101", pins: [] }. Arrays are stored comma-separated. Defaults are left out of the URL.
 */
export function createState(defaults) {
  const read = () => {
    const p = new URLSearchParams(location.search), out = {};
    for (const [k, d] of Object.entries(defaults)) {
      const raw = p.get(k);
      out[k] = raw === null ? structuredClone(d) : Array.isArray(d) ? raw.split(",").filter(Boolean)
        : typeof d === "number" ? (Number.isFinite(Number(raw)) && raw !== "" ? Number(raw) : d) : typeof d === "boolean" ? raw === "1" : raw;
    }
    return out;
  };
  let now = read();
  const subs = new Set();
  const search = () => {
    const p = new URLSearchParams(location.search);
    for (const [k, d] of Object.entries(defaults)) {
      const v = now[k], s = Array.isArray(v) ? v.join(",") : typeof v === "boolean" ? (v ? "1" : "0") : String(v ?? "");
      const ds = Array.isArray(d) ? d.join(",") : typeof d === "boolean" ? (d ? "1" : "0") : String(d ?? "");
      if (s === ds) p.delete(k); else p.set(k, s);
    }
    const s = p.toString().replaceAll("%2C", ",").replaceAll("%3A", ":");
    return s ? `?${s}` : location.pathname;
  };
  const emit = (changed) => { for (const f of subs) f(now, changed); };
  addEventListener("popstate", () => { now = read(); emit(null); });
  const api = {
    get value() { return now; },
    /** replace: true while dragging, so Back does not step through every pixel. */
    set(next, { replace = false } = {}) {
      now = { ...now, ...next };
      history[replace ? "replaceState" : "pushState"](null, "", search());
      emit(Object.keys(next));
    },
    reset() { now = structuredClone(defaults); history.pushState(null, "", search()); emit(null); },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    isDefault: () => JSON.stringify(now) === JSON.stringify(defaults),
  };

  return api;
}

// Keep a detached copy for later failures, for example a requested year
// that cannot load after the first comparison has already drawn.
let opening;
/** Keep the initial server answer visible until the drawing and its data are ready. */
export function ready() {
  document.documentElement.dataset.ready = "1";
  const fallback = document.getElementById("graphic-opening");
  if (fallback) { opening = fallback; fallback.remove(); }
}
export function fail(error) {
  console.error(error);
  document.documentElement.dataset.ready = "error";
  const message = "The interactive view could not load. The figures below show the opening comparison. You can retry or follow the source links.";
  if (opening && !opening.isConnected) document.body.append(opening);
  const box = document.getElementById("graphic-warning");
  if (box) { box.textContent = message; box.hidden = false; }
}

/** h("button", { class: "x", onclick }, "text", child). Text is always escaped. */
export function h(tag, attrs = {}, ...children) { return build(document.createElement(tag), attrs, children); }
export function s(tag, attrs = {}, ...children) { return build(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, children); }
function build(node, attrs, children) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") for (const [a, b] of Object.entries(v)) node.style.setProperty(a, b);
    else if (["value", "checked", "selected", "disabled"].includes(k) && k in node) node[k] = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return node;
}

export const COUNTIES = { 42017: "Bucks", 42029: "Chester", 42045: "Delaware", 42091: "Montgomery", 42101: "Philadelphia", 34005: "Burlington", 34007: "Camden", 34015: "Gloucester", 34021: "Mercer" };
export const NA = "—";
const missing = (v) => v === null || v === undefined || v === "" || Number.isNaN(v);
const nf = (o) => new Intl.NumberFormat("en-US", o);
export const fmt = {
  n: (v, d = 0) => (missing(v) ? NA : nf({ signDisplay: "negative", minimumFractionDigits: d, maximumFractionDigits: d }).format(v)),
  compact: (v) => (missing(v) ? NA : nf({ signDisplay: "negative", notation: "compact", maximumFractionDigits: 1 }).format(v)),
  usd: (v, d = 0) => (missing(v) ? NA : nf({ signDisplay: "negative", style: "currency", currency: "USD", minimumFractionDigits: d, maximumFractionDigits: d }).format(v)),
  usdCompact: (v) => (missing(v) ? NA : nf({ signDisplay: "negative", style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(v)),
  /** v is already a percentage (8.3 means 8.3%). */
  pct: (v, d = 1) => (missing(v) ? NA : `${nf({ signDisplay: "negative", minimumFractionDigits: d, maximumFractionDigits: d }).format(v)}%`),
  signed: (v, d = 1) => (missing(v) ? NA : nf({ signDisplay: "exceptZero", minimumFractionDigits: d, maximumFractionDigits: d }).format(v)),
  ratio: (v) => (missing(v) ? NA : `${nf({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)}×`),
  date: (v) => { if (missing(v)) return NA; const [y, m, d] = String(v).slice(0, 10).split("-"); return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", ...(m && { month: "short" }), ...(d && { day: "numeric" }) }); },
};
const small = new Set(["of", "and", "the", "at", "for", "in"]);
const caps = new Set(["LLC", "CHOP", "UPMC", "VA", "II", "III", "PA", "NJ", "MCES", "USA"]);
/** CMS names are all capitals; show them in title case. Mixed-case names pass through. */
export const properName = (name) => (!name || name !== name.toUpperCase() ? name ?? NA
  : name.toLowerCase().split(/(\s+|-|\/)/).map((w, i) => (caps.has(w.toUpperCase()) ? w.toUpperCase() : i && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(""));

/** One polite live region per page, for changes a screen reader would otherwise miss. */
let region;
export function announce(text) {
  region ??= document.body.appendChild(h("p", { class: "sr-only", "aria-live": "polite" }));
  region.textContent = text;
}

/** tip(node, () => "text" or Node). Works on hover, focus and touch. */
let bubble;
export function tip(node, content) {
  bubble ??= document.body.appendChild(h("div", { class: "lab-tip", role: "tooltip", hidden: true }));
  const place = (x, y) => {
    const r = bubble.getBoundingClientRect(), pad = 10;
    bubble.style.left = `${Math.max(pad, Math.min(innerWidth - r.width - pad, x + 14))}px`;
    bubble.style.top = `${y + 18 + r.height > innerHeight ? Math.max(pad, y - r.height - 12) : y + 18}px`;
  };
  const show = (x, y) => { const c = content(); bubble.replaceChildren(c instanceof Node ? c : String(c)); bubble.hidden = false; place(x, y); };
  const hide = () => { bubble.hidden = true; };
  node.addEventListener("pointerenter", (e) => show(e.clientX, e.clientY));
  node.addEventListener("pointermove", (e) => place(e.clientX, e.clientY));
  node.addEventListener("pointerleave", hide);
  node.addEventListener("focus", () => { if (!node.matches(":focus-visible")) return; const r = node.getBoundingClientRect(); show(r.left + r.width / 2, r.top + r.height / 2); });
  node.addEventListener("blur", hide);
  return node;
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && bubble) bubble.hidden = true; });

/** Official 2020 tract, county, planning district and Philadelphia ZIP outlines. property id equals geographies.id. */
export const loadGeo = async (name) => (await fetch(`${resourceBase}map/${name}.geojson`)).json();

/** Client-side CSV of exactly the rows on screen. */
export function downloadCsv(filename, rows, columns = Object.keys(rows[0] ?? {})) {
  const cell = (v) => (v === null || v === undefined ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
  const url = URL.createObjectURL(new Blob([[columns, ...rows.map((r) => columns.map((c) => r[c]))].map((r) => r.map(cell).join(",")).join("\r\n")], { type: "text/csv" }));
  h("a", { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Every source line links to the Commons or the publisher. */
export const commons = (search = "") => `/discover/data${search}`;
