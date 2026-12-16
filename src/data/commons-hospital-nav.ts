import { sectionChoices } from "./commons-nav";
import { html } from "../ingest/public-directory-ui";
import { countyNames } from "./commons-query";

// Four tabs: find a hospital, its prices, the 340B program, and comparisons across hospitals.
// Finances, quality, reporting, history and coverage are comparisons; each hospital's own page
// shows all of them in one place.
// A tab can open on a view other than its key: Prices opens on the drug ledger, the first entry of its sub-row.
const targets: Record<string, string> = { prices: "drug-prices" };
const tabs = [
  ["hospital-index", "Hospitals"],
  ["prices", "Prices"],
  ["340b", "340B"],
  ["compare", "Compare"],
] as const;
const home: Record<string, (typeof tabs)[number][0]> = {
  "hospital-index": "hospital-index", hospital: "hospital-index",
  prices: "prices", "rate-schedules": "prices", "drug-prices": "prices", codes: "prices",
  "340b": "340b",
  compare: "compare", "hospital-sites": "compare", finances: "compare", infections: "compare", hospitals: "compare", history: "compare", "hospital-coverage": "compare",
};

/** The tab a hospital view sits under. */
export const hospitalTab = (view: string) => home[view];

// A location on the site roster is not a CMS ID, a price file, or a filer.
// Only carry the county to views with a facility geography.
export function hospitalNavigation(view: string, input = "") {
  const county = Object.keys(countyNames).find((id) => id === input || countyNames[id]!.toLowerCase() === input.toLowerCase());
  const current = home[view] ?? "hospital-index";
  const choices = tabs.map(([destination, label]) => {
    const params = new URLSearchParams({ view: targets[destination] ?? destination });
    if (county) params.set("county", county);
    return `<a href="/discover/data?${html(params.toString())}"${destination === current ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("");
  const label = tabs.find(([destination]) => destination === current)?.[1] ?? "";
  return `<nav class="hospital-nav" aria-label="Hospital data">${sectionChoices("Hospital data", label, choices)}</nav>`;
}
