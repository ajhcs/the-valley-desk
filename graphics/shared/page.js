import { resourceBase, selectionUrl, setReview, reviewDate } from "./edition.js";
import { fail } from "./state.js";
export * from "./state.js";

// The prepared files belong to one published edition. Neither a URL parameter
// nor a chart control can select a file name, change editions or submit SQL.
export const embedded = false;
let graphic, date, parts, adapter, hashes;
const reads = new Map();

export function mount(options) {
  ({ graphic, date, parts, select: adapter, hashes } = options);
  setReview(!!hashes);
  const doc = document.documentElement;
  doc.dataset.ready = "pending";
  // Pin the edition for Share, browser bookmarks and CSV citations, without
  // pushing an extra entry onto the reader's Back stack.
  const dated = selectionUrl();
  if (dated !== location.href) history.replaceState(history.state, "", dated);
  const initialFailure = (event) => {
    if (doc.dataset.ready === "pending") fail(event.error || event.reason);
  };
  window.addEventListener("error", initialFailure);
  window.addEventListener("unhandledrejection", initialFailure);
  // The template is literal build input. Reader choices only reach the DOM via
  // the graphic's controls and text labels after its first data read.
  document.body.insertAdjacentHTML("beforeend", options.template);
}

function tables(payload, slug) {
  if (payload.graphic !== slug || payload.edition !== date || !payload.tables) {
    throw new Error("The graphic and the data have different editions.");
  }
  const decoded = new Map();
  function read(name) {
    if (!Object.hasOwn(payload.tables, name)) throw new Error("Missing table " + name);
    if (!decoded.has(name)) {
      const { columns, rows } = payload.tables[name];
      decoded.set(name, rows.map(row => Object.fromEntries(columns.map((k, i) => [k, row[i]]))));
    }
    return decoded.get(name);
  }
  return read;
}

export function secondary(slug, file = slug === "pricing" ? "plans" : "edition") {
  const expected = hashes?.[slug];
  const path = resourceBase + slug + "/" + file + (expected ? "-review-" + reviewDate : "") + ".json";
  if (!reads.has(path)) {
    reads.set(path, fetch(path).then(async response => {
      if (!response.ok) throw new Error("Data file unavailable");
      if (!expected) return response.json();
      const bytes = await response.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      if (actual !== expected) throw new Error("The price tables belong to a different review.");
      return JSON.parse(new TextDecoder().decode(bytes));
    }).then(payload => tables(payload, slug)).catch(error => {
      reads.delete(path);
      throw error;
    }));
  }
  return reads.get(path);
}

export async function q(name, params = {}, { full = false } = {}) {
  const read = await secondary(graphic, Object.hasOwn(parts, name) ? parts[name] : "edition");
  const selected = await adapter?.(name, params, read);
  if (selected === undefined && Object.keys(params).length) {
    throw new Error("No selection defined for " + name);
  }
  const rows = selected ?? read(name);
  if (!Array.isArray(rows)) throw new Error("Invalid table " + name);
  return full ? { columns: Object.keys(rows[0] ?? {}), rows, truncated: false } : rows;
}
