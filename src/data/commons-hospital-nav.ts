import { sectionChoices } from "./commons-nav";
import { html } from "../ingest/public-directory-ui";
import { countyNames } from "./commons-query";

// A location on the site roster is not a CMS ID, a price file, or a filer.
// Only carry the county to views with a facility geography.
export function hospitalNavigation(view: string, input = "") {
  const county = Object.keys(countyNames).find((id) => id === input || countyNames[id]!.toLowerCase() === input.toLowerCase());
  const links = [
    ["hospital-index", "Hospitals"],
    ["hospital-coverage", "Coverage"],
    ["finances", "Finances"],
    ["infections", "Quality"],
    ["prices", "Prices"],
    ["hospitals", "Reporting"],
    ["history", "History"],
  ] as const;
  const choices = links.map(([destination, label]) => {
    const params = new URLSearchParams({ view: destination });
    if (county && destination !== "hospitals") params.set(destination === "finances" ? "cms_county" : "county", county);
    return `<a href="/discover/data?${html(params.toString())}"${destination === view ? ' aria-current="page"' : ""}>${label}</a>`;
  }).join("");
  const label = links.find(([destination]) => destination === view)?.[1] ?? "";
  return `<nav class="hospital-nav" aria-label="Hospital data">${sectionChoices("Hospital data", label, choices)}</nav>`;
}
