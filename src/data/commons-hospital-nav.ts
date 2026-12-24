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

/**
 * One definition of each word a count can use, shown beside the counts on the hospital list and coverage pages.
 * A hospital is one Medicare number; a campus is one address; a price file is one posted file.
 */
export function hospitalDefinitions() {
  const terms: [string, string][] = [
    ["Hospital", "One Medicare number. Medicare reports quality, finances and beds once for the whole number. The Hospitals list counts these."],
    ["Campus", "One street address. A hospital can have several; the coverage pages count them as inpatient sites."],
    ["Unit", "A distinct part or program filed under another hospital’s number (letters in the number, such as 39T111). It is counted with its hospital."],
    ["Price file", "One standard-charge file a hospital posts. A system can post one per campus, so files outnumber hospitals."],
    ["Licensed facility", "One state licence. New Jersey’s licensed acute care facilities include 13 general hospitals and their off-site clinics."],
  ];
  return `<details class="figure-source hospital-definitions"><summary>What is counted</summary><dl>${terms.map(([term, text]) => `<dt>${html(term)}</dt><dd>${html(text)}</dd>`).join("")}</dl></details>`;
}
