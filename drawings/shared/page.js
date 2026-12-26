// What every drawing stands on: building nodes, the state in the address, words for a screen reader, numbers and dates.
// A drawing lives in <div class="drawing" data-drawing="NAME" data-from="URL">. Its data is one address, prepared by the server.

const hosts = new WeakMap();
/**
 * The place this drawing was given on the page: <div class="drawing" data-drawing="NAME">, with what the server put there to stand in for it.
 * app is the drawing's own element inside it, near() waits until the reader comes close to it or the address asks for it.
 */
export function mount(name) {
  const host = document.querySelector(`.drawing[data-drawing="${name}"]`), app = h("div", { class: "app" }); hosts.set(app, host);
  const near = (state) => (state?.asked() || host.getBoundingClientRect().top < innerHeight * 2 ? Promise.resolve() : new Promise((go) => { const eye = new IntersectionObserver((l) => { if (l.some((e) => e.isIntersecting)) { eye.disconnect(); go(); } }, { rootMargin: "100% 0px" }); eye.observe(host); addEventListener("hashchange", () => { if (state?.asked()) { eye.disconnect(); go(); } }); }));
  return { host, app, near };
}
/** A drawing reaches both edges of the window. Returns { width, left }, where left is where the page's own text begins. */
export function bleed(app) {
  const left = Math.round(app.closest(".drawing").getBoundingClientRect().left), width = document.body.clientWidth; app.style.marginLeft = `${-left}px`; app.style.width = `${width}px`; return { width, left };
}

/* A browser cancels what is still loading when a page is left. That is not a failure. */
let leaving = false, stays; const leave = () => { leaving = true; clearTimeout(stays); stays = setTimeout(() => { leaving = false; }, 3000); };
addEventListener("beforeunload", leave); addEventListener("pagehide", leave); addEventListener("pageshow", () => { leaving = false; });
/** JSON from this site. */
export async function get(url) {
  const res = await fetch(url).catch((e) => (leaving ? new Promise(() => {}) : Promise.reject(e)));
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url, location.href).pathname}`);
  return res.json();
}
/** The faces a drawing measures its words with. */
export async function faces(...weights) {
  if (!document.fonts?.load) return;
  // A missing face must not prevent the drawing from measuring the browser's fallback.
  await Promise.allSettled(weights.map(async (w) => document.fonts.load(`${w} 16px "Desk Plex"`)));
}

/** Sheets, lists and tips stand on the whole page, so they hang from one layer at its end, in the drawing's own style. */
let layer_;
export const layer = () => (layer_ ??= document.body.appendChild(h("div", { class: "drawing drawing-layer" })));

/**
 * State that lives after the # of the address: #finances?year=2023&view=balance. It never reaches the server, so every state of a page is one page to the cache and to a crawler,
 * and each can still be shared, restored and stepped through with Back. Defaults are left out.
 */
export function createState(at, defaults) {
  const own = () => { const [id, rest = ""] = location.hash.slice(1).split("?"); return id === at ? rest : null; };
  const read = () => {
    const p = new URLSearchParams(own() ?? ""), out = {};
    for (const [k, d] of Object.entries(defaults)) {
      const raw = p.get(k);
      out[k] = raw === null ? structuredClone(d) : Array.isArray(d) ? raw.split(",").filter(Boolean)
        : typeof d === "number" ? (Number.isFinite(Number(raw)) && raw !== "" ? Number(raw) : d) : typeof d === "boolean" ? raw === "1" : raw;
    }
    return out;
  };
  const text = (v) => (Array.isArray(v) ? v.join(",") : typeof v === "boolean" ? (v ? "1" : "0") : String(v ?? ""));
  let now = read(); const subs = new Set(), emit = (changed) => { for (const f of subs) f(now, changed); };
  const address = () => {
    const p = new URLSearchParams(); for (const [k, d] of Object.entries(defaults)) if (text(now[k]) !== text(d)) p.set(k, text(now[k]));
    const s = p.toString().replaceAll("%2C", ",").replaceAll("%3A", ":"); return `${location.pathname}${location.search}${s ? `#${at}?${s}` : own() !== null ? `#${at}` : location.hash}`;
  };
  const again = () => { const next = read(); if (JSON.stringify(next) === JSON.stringify(now)) return; now = next; emit(null); };
  addEventListener("popstate", again); addEventListener("hashchange", again);
  return {
    get value() { return now; },
    /** Whether the address asked for this drawing. */
    asked: () => own() !== null,
    /** replace: true while dragging, so Back does not step through every pixel. */
    set(next, { replace = false } = {}) { now = { ...now, ...next }; history[replace ? "replaceState" : "pushState"](history.state, "", address()); emit(Object.keys(next)); },
    reset() { now = structuredClone(defaults); history.pushState(history.state, "", address()); emit(null); },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    isDefault: () => JSON.stringify(now) === JSON.stringify(defaults),
  };
}

/** Once the first real picture is on the page, what the server put there to stand in for it goes. */
export function ready(app, state) {
  const host = app.closest(".drawing");
  for (const n of [...host.children]) {
    if (n === app) continue;
    // Preserve the fallback paragraph when a reader is using its links.
    if (host.matches('[data-drawing="studies"], [data-drawing="finances"]') && n.contains(document.activeElement)) continue;
    n.remove();
  }
  host.dataset.ready = "1";
  if (!state?.asked()) return;
  // An address that asks for the drawing leads to it. Safari may put an old position back a moment later, so that is turned off, and undone once.
  const go = () => (host.closest("section") ?? host).scrollIntoView({ block: "start", behavior: "instant" });
  history.scrollRestoration = "manual"; go(); const y = scrollY; let own = false; const mine = () => { own = true; };
  for (const e of ["wheel", "touchstart", "keydown", "pointerdown"]) addEventListener(e, mine, { once: true, passive: true });
  setTimeout(() => { if (!own && Math.abs(scrollY - y) > 1) go(); }, 250);
}
/** What the server put there stays. */
export function fail(app, error) { console.error(error); const host = hosts.get(app); if (host.dataset.ready !== "1") { app.remove(); host.dataset.ready = "error"; } }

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
  /** v is already a percentage (8.3 means 8.3%). */
  pct: (v, d = 1) => (missing(v) ? NA : `${nf({ signDisplay: "negative", minimumFractionDigits: d, maximumFractionDigits: d }).format(v)}%`),
  date: (v) => { if (missing(v)) return NA; const [y, m, d] = String(v).slice(0, 10).split("-"); return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1)).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", ...(m && { month: "short" }), ...(d && { day: "numeric" }) }); },
};
const small = new Set(["of", "and", "the", "at", "for", "in"]);
const caps = new Set(["LLC", "CHOP", "UPMC", "VA", "II", "III", "PA", "NJ", "MCES", "USA"]);
/** Names in all capitals, in title case. Mixed-case names pass through. */
export const properName = (name) => (!name || name !== name.toUpperCase() ? name ?? NA
  : name.toLowerCase().split(/(\s+|-|\/)/).map((w, i) => (caps.has(w.toUpperCase()) ? w.toUpperCase() : i && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(""));

/** One polite live region, for changes a screen reader would otherwise miss. */
let region;
export function announce(text) { region ??= layer().appendChild(h("p", { class: "sr-only", "aria-live": "polite" })); region.textContent = text; }

/** The Commons page a source line leads to. */
export const commons = (search = "") => `/discover/data${search}`;
