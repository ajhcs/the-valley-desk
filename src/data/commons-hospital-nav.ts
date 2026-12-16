import { icon } from "../ingest/public-directory-icons";
import { html } from "../ingest/public-directory-ui";
import { countyNames } from "./commons-query";

// These are destinations, not filters. A single row keeps prices, codes and
// comparisons in reach from any hospital page, including a deep link.
const tools = [
  ["hospital-index", "Hospitals", "institution"],
  ["drug-prices", "Drug prices", "hospital-drugs"],
  ["prices", "Price files", "hospital-prices"],
  ["rate-schedules", "Rate schedules", "schedules"],
  ["codes", "Codes", "software"],
  ["340b", "340B", "hospital-340b"],
  ["compare", "Compare", "hospital-finances"],
] as const;

export function hospitalTab(view: string) {
  if (view === "hospital") return "hospital-index";
  if (["hospital-sites", "finances", "infections", "hospitals", "history", "hospital-coverage"].includes(view)) return "compare";
  return tools.find(([id]) => id === view)?.[0];
}

export function hospitalToolLabel(view: string) {
  return tools.find(([id]) => id === hospitalTab(view))?.[1] ?? "Hospital data";
}

export function hospitalNavigation(view: string, input = "") {
  const county = Object.keys(countyNames).find((id) => id === input || countyNames[id]!.toLowerCase() === input.trim().toLowerCase().replace(/ county$/, ""));
  const current = hospitalTab(view);
  const links = tools.map(([id, label, glyph]) => {
    const params = new URLSearchParams({ view: id });
    if (county && id !== "rate-schedules" && id !== "codes") params.set("county", county);
    return `<a href="/discover/data?${html(params.toString())}"${id === current ? ' aria-current="page"' : ""}>${icon(glyph)}${label}</a>`;
  }).join("");
  return `<nav class="hospital-nav" aria-label="Hospital data">${links}</nav>`;
}
