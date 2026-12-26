import { icon } from "../ingest/public-directory-icons";
import { hospitalNavigation } from "./commons-hospital-nav";
import { html } from "../ingest/public-directory-ui";

const path = "/discover/data";

/** The tools of the workspace. The first opens at the commons address itself. */
const tools = [
  ["explore", "County explorer", path, "regional"],
  ["graphics", "Graphics", path + "/graphics", "compare-counties"],
  ["answers", "Research questions", path + "/answers", "dataset"],
  ["comparisons", "Two counties", `${path}?view=comparisons`, "compare-counties"],
  ["neighborhoods", "Neighborhoods", `${path}?view=neighborhoods`, "public-health"],
  ["measures", "Measures", `${path}?view=measures`, "hospital-finances"],
  ["sites", "Service sites", `${path}?view=sites`, "place"],
  ["research", "Research activity", `${path}?view=research`, "study"],
] as const;

const evidence = [
  ["coverage", "Coverage overview", `${path}?view=coverage`, "dataset"],
  ["hospital-coverage", "Hospital checklist", `${path}?view=hospital-coverage`, "institution"],
  ["records", "Source records", `${path}?view=records`, "research-data"],
] as const;

/** Every commons page carries its tools, so a reader can move between them without going back. */
export function commonsNavigation(section: string, hospital = false, research = true, county = "") {
  const current = section === "measure" || section === "catalog" ? "measures" : section;
  const isEvidence = evidence.some(([id]) => id === current);
  const area = isEvidence ? "coverage" : hospital ? "hospital-index" : "explore";
  const areas = [["explore", "Regional data", path], ["hospital-index", "Hospital care", path + "?view=hospital-index"],
    ["coverage", "Data coverage", path + "?view=coverage"]] as const;
  const links = (isEvidence ? evidence : tools).filter(([id]) => research || id !== "research")
    .map(([id, name, href, glyph]) =>
      `<a href="${html(href)}"${id === current ? ' aria-current="page"' : ""}>${icon(glyph)}${name}</a>`).join("");
  const selected = (isEvidence ? evidence : tools).find(([id]) => id === current)?.[1] ?? "";
  const navigation = isEvidence ? links : sectionChoices("Data tools", selected, links);
  return `<div class="commons-navigation">
    <nav class="commons-sections" aria-label="Data Commons">${areas.map(([id, name, href]) =>
      `<a href="${href}"${area === id ? ' aria-current="location"' : ""}>${name}</a>`).join("")}</nav>
    ${hospital && !isEvidence ? hospitalNavigation(section, county)
      : `<nav class="commons-tabs" aria-label="${isEvidence ? "Data coverage" : "Regional data"}">${navigation}</nav>`}
  </div>`;
}

/** A short, keyboard-accessible switcher for a second level of tools on narrow screens. */
export function sectionChoices(label: string, current: string, links: string) {
  return `<details class="section-choices"><summary><span>${html(current)}</span>${html(label)}</summary><div>${links}</div></details>${links}`;
}
